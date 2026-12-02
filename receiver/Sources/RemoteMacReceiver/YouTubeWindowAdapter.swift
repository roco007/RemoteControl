import AppKit
import ApplicationServices

/// Used only on the launcher's serial worker queue. Window IDs are opaque local
/// references, never titles, URLs, or browser-wide keyboard shortcuts.
final class YouTubeWindowAdapter {
    private enum SnapshotPhase: String {
        case admission, processLookup, enableAccessibility, initialWindows, warmupWindows
        case emptyCorroboration, inspectWindow, processRevalidation, finalWindows, focusedWindow, finalCheck
    }
    private enum ClosePhase: String {
        case admission, restore, activate, raise, focus, button, actions, hitTest, finalCheck, press, click
    }
    private enum SearchPhase: String {
        case admission, activate, findField, focusField, setValue, verifyValue, submit
    }
    private enum DiagnosticSite: String {
        case processesFound, initialWindowCount, finalWindowCount, snapshotComplete
        case inspectionWindowMetadata, inspectionLimit, inspectionRoleOrDialog
        case inspectionWebAreaOrOrigin, inspectionDepth, inspectionMissingWebArea
        case axReadFailure, axArrayType, axElementType, axStringType, axBooleanType
        case emptyFocusedWindow, emptyMainWindow, emptyKnownWindow, emptyKnownReadFailure
    }
    private let trace: (String) -> Void

    init(trace: @escaping (String) -> Void = { _ in }) { self.trace = trace }

    private struct ProcessIdentity: Hashable {
        let bundle: String
        let bundleURL: URL
        let pid: Int32
        let launched: Date
        var key: String { "\(bundle):\(pid):\(launched.timeIntervalSince1970)" }
    }
    private final class Handle {
        let id = UUID().uuidString
        let process: ProcessIdentity
        let application: AXUIElement
        let window: AXUIElement
        let origin: String
        var area: AXUIElement?
        var document: URL?
        var closeRequested = false
        init(process: ProcessIdentity, application: AXUIElement, window: AXUIElement,
             origin: String, area: AXUIElement?, document: URL?) {
            self.process = process; self.application = application; self.window = window
            self.origin = origin; self.area = area; self.document = document
        }
    }
    private var handles: [String: Handle] = [:]
    private var applications: [ProcessIdentity: AXUIElement] = [:]
    private var enhancedUntil: [String: TimeInterval] = [:]
    private var now: TimeInterval { ProcessInfo.processInfo.systemUptime }

    /// Called once per router operation, before AX inventory discovery. A
    /// background PWA shim may not expose its windows until it is activated.
    func prepareApplication(_ app: YouTubeWebAppLauncher.InstalledApplication, _ target: YouTubeMediaTarget,
                            _ deadline: TimeInterval, _ isCurrent: () -> Bool) throws {
        try check(deadline, isCurrent)
        guard [YouTubeService.video.origin, YouTubeService.music.origin].contains(target.origin),
              matchesOrigin(target.url, target.origin) else { throw YouTubeNavigationFailure.wrongApplication }
        let processes = try running(app)
        try check(deadline, isCurrent)
        let front = onMain { NSWorkspace.shared.frontmostApplication?.processIdentifier }
        let isForeground = processes.contains { $0.pid == front }
        guard try Self.requiresBackgroundActivation(processCount: processes.count, hasForegroundProcess: isForeground,
                singleRegisteredProfile: Set(app.registeredProfiles) == Set([app.profile])) else {
            trace("adapter prepare_application activation=not_needed")
            return
        }
        guard let process = processes.first else { throw YouTubeNavigationFailure.changed }
        try check(deadline, isCurrent)
        let activation = onMain { () -> (requested: Bool, accepted: Bool)? in
            // This check is inside the main-thread handoff: cancellation, lock,
            // permission loss, or PID reuse while queued cannot activate an app.
            guard isCurrent(), self.now < deadline, AXIsProcessTrusted(), MacScreenLockState.current() == .unlocked,
                  let application = NSRunningApplication(processIdentifier: process.pid), !application.isTerminated,
                  application.launchDate == process.launched, application.bundleIdentifier == process.bundle,
                  let bundleURL = application.bundleURL,
                  bundleURL.resolvingSymlinksInPath().standardizedFileURL == process.bundleURL else { return nil }
            if NSWorkspace.shared.frontmostApplication?.processIdentifier == process.pid { return (false, true) }
            guard NSRunningApplication.runningApplications(withBundleIdentifier: process.bundle).filter({ !$0.isTerminated }).count == 1,
                  isCurrent(), self.now < deadline, AXIsProcessTrusted(), MacScreenLockState.current() == .unlocked else { return nil }
            let accepted = application.activate(options: [.activateIgnoringOtherApps])
            return (true, accepted || NSWorkspace.shared.frontmostApplication?.processIdentifier == process.pid)
        }
        try check(deadline, isCurrent)
        guard let activation else { throw YouTubeNavigationFailure.changed }
        trace("adapter prepare_application activation_requested=\(activation.requested) accepted=\(activation.accepted)")
        guard activation.accepted else { throw YouTubeNavigationFailure.notInteractive }
        // Readiness remains a separate bounded read path. Never repeat activation
        // from snapshot retries or the search-field readiness loop.
    }

    static func requiresBackgroundActivation(processCount: Int, hasForegroundProcess: Bool,
                                             singleRegisteredProfile: Bool) throws -> Bool {
        if processCount == 0 || hasForegroundProcess { return false }
        guard processCount == 1, singleRegisteredProfile else { throw YouTubeNavigationFailure.wrongApplication }
        return true
    }

    func snapshot(_ app: YouTubeWebAppLauncher.InstalledApplication, _ target: YouTubeMediaTarget,
                  _ deadline: TimeInterval) throws -> YouTubeWindowSnapshot {
        var phase = SnapshotPhase.admission
        do {
            try check(deadline)
            guard [YouTubeService.video.origin, YouTubeService.music.origin].contains(target.origin) else {
                throw YouTubeNavigationFailure.wrongApplication
            }
            phase = .processLookup
            let processes = try running(app)
            try check(deadline)
            guard !processes.isEmpty else {
                handles = handles.filter { $0.value.process.bundle != app.bundleIdentifier }
                applications = applications.filter { $0.key.bundle != app.bundleIdentifier }
                diagnostic(.snapshotComplete, count: 0)
                return YouTubeWindowSnapshot(windows: [], applicationRunning: false)
            }
            let liveProcesses = Set(processes)
            applications = applications.filter { $0.key.bundle != app.bundleIdentifier || liveProcesses.contains($0.key) }
            var result: [YouTubePlaybackWindow] = []
            var observed = Set<String>()
            for process in processes {
                try check(deadline)
                let application: AXUIElement
                if let existing = applications[process] { application = existing }
                else {
                    guard applications.count < 16 else { throw YouTubeNavigationFailure.unavailable }
                    application = AXUIElementCreateApplication(process.pid)
                    applications[process] = application
                }
                AXUIElementSetMessagingTimeout(application, 0.08)
                phase = .enableAccessibility
                try enableAccessibility(application, process: process, deadline: deadline)
                phase = .initialWindows
                var windows = try windowList(application)
                diagnostic(.initialWindowCount, count: windows.count)
                // A live shim can expose a temporarily empty bridge after its
                // initial enablement too. Another AX client can downgrade Chrome
                // by reading AXRole. Reassert once per empty recovery episode.
                if windows.isEmpty && now >= (enhancedUntil[process.key] ?? 0) {
                    trace("adapter enhanced_recovery reason=empty_inventory")
                    try requestEnhanced(application, process: process, deadline: deadline)
                }
                let emptyUntil = max(now + 2.1, enhancedUntil[process.key] ?? 0)
                let modeReady = windows.isEmpty ? (enhancedUntil[process.key] ?? 0) : 0
                while now < modeReady || (windows.isEmpty && now < emptyUntil) {
                    phase = .warmupWindows
                    try check(deadline)
                    Thread.sleep(forTimeInterval: min(0.05, max(0, min(deadline, emptyUntil) - now)))
                    windows = try windowList(application)
                }
                if windows.isEmpty {
                    phase = .emptyCorroboration
                    try corroborateEmpty(application, process: process, deadline: deadline)
                }
                guard windows.count <= 32 else { throw YouTubeNavigationFailure.unavailable }
                for window in windows { traceWindowMetadata(window, deadline: deadline) }
                let limit = min(deadline, now + 3)
                var current: [(Handle, AXUIElement, URL?)] = []
                for window in windows {
                    phase = .inspectWindow
                    let content = try inspect(window, origin: target.origin, deadline: limit)
                    let handle: Handle
                    if let previous = handles.values.first(where: { $0.process == process && CFEqual($0.window, window) }) {
                        handle = previous
                        // Do not mutate the evidence for an already requested close.
                        if !handle.closeRequested { handle.area = content?.0; handle.document = content?.1 }
                    } else {
                        guard handles.count < 128 else { throw YouTubeNavigationFailure.unavailable }
                        handle = Handle(process: process, application: application, window: window,
                                        origin: target.origin, area: content?.0, document: content?.1)
                        handles[handle.id] = handle
                    }
                    current.append((handle, window, content?.1))
                }
                phase = .processRevalidation
                try check(deadline)
                guard try stillRunning(process) else { throw YouTubeNavigationFailure.changed }
                phase = .finalWindows
                let fresh = try windowList(application)
                diagnostic(.finalWindowCount, count: fresh.count)
                guard sameWindows(windows, fresh) else { throw YouTubeNavigationFailure.changed }
                if fresh.isEmpty {
                    phase = .emptyCorroboration
                    try corroborateEmpty(application, process: process, deadline: deadline)
                }
                phase = .focusedWindow
                let focused = try element(application, kAXFocusedWindowAttribute)
                for (handle, window, document) in current {
                    observed.insert(handle.id)
                    var descriptor = YouTubePlaybackWindow(id: handle.id,
                        // Prefer this app's last focused window even when another
                        // app is in front. close() still raises and verifies it.
                        isFocused: focused.map { CFEqual($0, window) } == true,
                        documentURL: document)
                    descriptor.navigationIdentity = .init(bundleID: process.bundle, pid: process.pid, window: String(CFHash(window)))
                    result.append(descriptor)
                }
            }
            // A completed snapshot proves these missing references are gone. Calls
            // are serialized; the close-confirm loop does not take new snapshots.
            handles = handles.filter {
                $0.value.process.bundle != app.bundleIdentifier || observed.contains($0.key)
            }
            phase = .finalCheck
            try check(deadline)
            diagnostic(.snapshotComplete, count: result.count)
            return YouTubeWindowSnapshot(windows: result, applicationRunning: true)
        } catch {
            trace("adapter snapshot_failed phase=\(phase.rawValue) failure=\(failureLabel(error))")
            throw error
        }
    }

    /// Bind the bridge request to the exact installed app window and its current
    /// document. The router observes this same window after navigation.
    func navigateDirect(_ windowID: String, _ app: YouTubeWebAppLauncher.InstalledApplication,
                        _ target: YouTubeMediaTarget, _ deadline: TimeInterval, _ isCurrent: () -> Bool) throws {
        try check(deadline, isCurrent)
        guard target.origin == "https://music.youtube.com", !target.isSearch,
              matchesOrigin(target.url, target.origin),
              let handle = handles[windowID], !handle.closeRequested,
              handle.origin == target.origin, handle.process.bundle == app.bundleIdentifier,
              handle.process.bundleURL == app.bundleURL.resolvingSymlinksInPath().standardizedFileURL,
              let expectedURL = handle.document else { throw YouTubeNavigationFailure.changed }
        try YouTubeMusicTabBridge.shared.ensureReady(application: app, deadline: deadline, isCurrent: isCurrent)
        try verify(handle, deadline: deadline, isCurrent: isCurrent, requireFocus: false)
        let baseline = try musicNavigationBaseline(handle, deadline: deadline, isCurrent: isCurrent)
        if !baseline.hasModal, YouTubeMusicLeaveConfirmation.alreadyCurrent(expectedURL, target: target) {
            // No document navigation is needed for an already-open song. This
            // also avoids treating its old URL as proof of a new reload before
            // Chrome has created a pending before-unload dialog.
            try verify(handle, deadline: deadline, isCurrent: isCurrent, requireFocus: false)
            let fresh = try windowList(handle.application)
            guard sameWindows(baseline.windows, fresh),
                  try !fresh.contains(where: { try boolean($0, kAXModalAttribute) == true }) else {
                throw YouTubeNavigationFailure.changed
            }
            try check(deadline, isCurrent)
            trace("adapter direct_music_navigation already_current=true")
            return
        }
        try check(deadline, isCurrent)
        trace("adapter direct_music_navigation requested=true")
        try YouTubeMusicTabBridge.shared.navigate(from: expectedURL, to: target.url, application: app, deadline: deadline, isCurrent: isCurrent)
        try check(deadline, isCurrent)
        trace("adapter direct_music_navigation returned=true")
        // tabs.update is accepted before a native before-unload dialog resolves.
        // Only this live request may approve a new, exactly recognized prompt.
        // Generic snapshots remain read-only, including after timeout/cancel.
        try finishMusicNavigation(handle, target: target, baseline: baseline.windows,
            confirmationEligible: baseline.eligible, deadline: deadline, isCurrent: isCurrent)
    }

    private func musicNavigationBaseline(_ handle: Handle, deadline: TimeInterval,
                                         isCurrent: () -> Bool) throws -> (windows: [AXUIElement], eligible: Bool, hasModal: Bool) {
        try quickVerify(handle, deadline: deadline, isCurrent: isCurrent, requireFocus: false)
        let windows = try windowList(handle.application)
        guard !windows.isEmpty, windows.count <= 32,
              windows.filter({ CFEqual($0, handle.window) }).count == 1,
              let predecessor = handle.document else { throw YouTubeNavigationFailure.changed }
        var singleContent = true, hasModal = false
        for window in windows {
            try check(deadline, isCurrent)
            try verifyPID(window, expected: handle.process.pid)
            let modal = try boolean(window, kAXModalAttribute) == true
            hasModal = hasModal || modal
            if try !elements(window, "AXSheets").isEmpty { hasModal = true }
            if CFEqual(window, handle.window) {
                if try string(window, kAXSubroleAttribute) != "AXStandardWindow" {
                    trace("adapter music_leave_baseline source_standard=false")
                    singleContent = false
                }
            } else {
                // Chrome also exposes a small, inert tooltip window. Do not
                // mistake it for another content window, but an editor/control,
                // unknown role, or another standard window disables approval.
                let isDialog = try string(window, kAXSubroleAttribute) == "AXDialog"
                if !isDialog {
                    trace("adapter music_leave_baseline auxiliary_dialog=false")
                    singleContent = false
                } else if try !isNonContentAuxiliary(window, application: handle.application, deadline: deadline, isCurrent: isCurrent) {
                    singleContent = false
                }
            }
        }
        try quickVerify(handle, deadline: deadline, isCurrent: isCurrent, requireFocus: false)
        guard try sameWindows(windows, windowList(handle.application)) else { throw YouTubeNavigationFailure.changed }
        let eligible = YouTubeMusicLeaveConfirmation.eligible(predecessor: predecessor,
            singleContentWindow: singleContent, hasModal: hasModal)
        let watchURL = MusicBridgeWire.isWatchURL(predecessor.absoluteString)
        trace("adapter music_leave_baseline windows=\(windows.count) eligible=\(eligible) modal=\(hasModal) watch_url=\(watchURL) single_content=\(singleContent)")
        return (windows, eligible, hasModal)
    }

    private func isNonContentAuxiliary(_ window: AXUIElement, application: AXUIElement, deadline: TimeInterval,
                                       isCurrent: () -> Bool) throws -> Bool {
        var evidence = YouTubeMusicLeaveConfirmation.AuxiliaryWindow()
        evidence.role = try string(window, kAXRoleAttribute) ?? ""
        evidence.subrole = try string(window, kAXSubroleAttribute) ?? ""
        evidence.modal = try boolean(window, kAXModalAttribute)
        evidence.focused = try element(application, kAXFocusedWindowAttribute).map { CFEqual($0, window) }
        evidence.hasCloseButton = try element(window, kAXCloseButtonAttribute) != nil
        evidence.hasSheets = try !elements(window, "AXSheets").isEmpty
        do {
            let bounds = try frame(window)
            evidence.width = Double(bounds.width); evidence.height = Double(bounds.height)
        } catch let failure as YouTubeNavigationFailure where failure == .notInteractive {
            evidence.width = nil; evidence.height = nil
        }
        evidence.roles = []
        var pending = [window], seen: [AXUIElement] = []
        while let item = pending.popLast() {
            try check(deadline, isCurrent)
            if seen.contains(where: { CFEqual($0, item) }) { continue }
            guard seen.count < 128 else { throw YouTubeNavigationFailure.unavailable }
            seen.append(item)
            let role = try string(item, kAXRoleAttribute)
            guard let role, ["AXWindow", "AXGroup", "AXStaticText", "AXImage", "AXButton"].contains(role) else {
                let knownRoles = ["AXUnknown", "AXHelpTag", "AXPopover", "AXMenu", "AXMenuItem", "AXButton",
                    "AXTextField", "AXTextArea", "AXComboBox", "AXWebArea", "AXScrollArea", "AXToolbar", "AXHeading",
                    "AXGenericElement", "AXLayoutArea", "AXLayoutItem", "AXLink", "AXList", "AXListMarker", "AXRow",
                    "AXTable", "AXOutline", "AXCell", "AXTabGroup", "AXScrollBar", "AXCheckBox", "AXRadioButton",
                    "AXSlider", "AXProgressIndicator", "AXBusyIndicator", "AXSheet", "AXDialog", "AXSystemDialog"]
                let label = role.map { knownRoles.contains($0) ? $0 : "other" } ?? "missing"
                trace("adapter music_leave_auxiliary rejected_role=\(label) visited=\(seen.count)")
                return false
            }
            evidence.roles.append(role)
            pending += try elements(item, kAXChildrenAttribute)
        }
        try check(deadline, isCurrent)
        let accepted = YouTubeMusicLeaveConfirmation.isNonContentAuxiliary(evidence)
        trace("adapter music_leave_auxiliary accepted=\(accepted) visited=\(seen.count)")
        return accepted
    }

    private struct MusicLeavePrompt {
        let window: AXUIElement
        let leaveButton: AXUIElement?
        let evidence: YouTubeMusicLeaveConfirmation.Prompt
    }

    private func finishMusicNavigation(_ handle: Handle, target: YouTubeMediaTarget, baseline: [AXUIElement],
                                       confirmationEligible: Bool, deadline: TimeInterval,
                                       isCurrent: () -> Bool) throws {
        var references = baseline
        let baselineIDs = Set(baseline.indices.map(String.init))
        var pendingPrompt: MusicLeavePrompt?
        var consumedPrompt: AXUIElement?
        func identifier(_ window: AXUIElement) -> String {
            if let index = references.firstIndex(where: { CFEqual($0, window) }) { return String(index) }
            references.append(window)
            return String(references.count - 1)
        }
        func validateProcess() throws {
            try check(deadline, isCurrent)
            guard handles[handle.id] === handle, !handle.closeRequested,
                  try stillRunning(handle.process) else { throw YouTubeNavigationFailure.changed }
        }
        func read() throws -> YouTubeMusicLeaveConfirmation.Observation {
            try validateProcess()
            let windows = try windowList(handle.application)
            guard windows.count <= 32, windows.contains(where: { CFEqual($0, handle.window) }) else {
                throw YouTubeNavigationFailure.changed
            }
            let modals = try windows.filter { try boolean($0, kAXModalAttribute) == true }
            guard modals.count <= 1 else { throw YouTubeNavigationFailure.notInteractive }
            if let consumedPrompt {
                let waiting = try YouTubeMusicLeaveConfirmation.dismissalPending(
                    consumed: identifier(consumedPrompt), baseline: baselineIDs,
                    present: Set(windows.map(identifier)), modals: Set(modals.map(identifier)))
                // The exact alert can linger, become non-modal, or lose focus
                // while the underlying page commits. No old-URL check or second
                // approval applies here. Wait for its actual removal first.
                if waiting { return .waiting }
            }
            if let modal = modals.first {
                // App-modal NSAlert has no reliable parent-to-WebContents link.
                // The complete pre-update baseline and sole-content admission
                // are required in addition to the exact process and old page.
                guard windows.allSatisfy({ item in CFEqual(item, modal) || baseline.contains { CFEqual($0, item) } }) else {
                    throw YouTubeNavigationFailure.changed
                }
                try quickVerify(handle, deadline: deadline, isCurrent: isCurrent, requireFocus: false)
                let prompt = try musicLeavePrompt(modal, id: identifier(modal), handle: handle,
                                                  deadline: deadline, isCurrent: isCurrent)
                pendingPrompt = prompt
                return .prompt(prompt.evidence)
            }
            guard windows.allSatisfy({ item in baseline.contains { CFEqual($0, item) } }) else {
                throw YouTubeNavigationFailure.changed
            }
            guard let content = try inspect(handle.window, origin: handle.origin, deadline: min(deadline, now + 3)) else {
                return .waiting
            }
            try validateProcess()
            if YouTubeMusicLeaveConfirmation.matches(content.1, target: target) {
                trace("adapter music_leave_navigation target_confirmed=true")
                return .arrived
            }
            guard content.1 == handle.document else { throw YouTubeNavigationFailure.changed }
            return .waiting
        }
        try YouTubeMusicLeaveConfirmation.wait(eligible: confirmationEligible, baseline: baselineIDs,
            deadline: deadline, now: { self.now }, pause: { Thread.sleep(forTimeInterval: $0) },
            validate: validateProcess, observe: {
                do { return try read() }
                catch let failure as YouTubeNavigationFailure where failure == .unavailable {
                    // A reload invalidates old AX descendants. Failed reads
                    // authorize no action; only a fresh complete proof can.
                    try validateProcess()
                    return .waiting
                }
            }, revalidate: { evidence in
                guard let captured = pendingPrompt, captured.evidence == evidence,
                      let button = captured.leaveButton else { throw YouTubeNavigationFailure.notInteractive }
                guard case .prompt(let freshEvidence) = try read(), freshEvidence == evidence,
                      let fresh = pendingPrompt, let freshButton = fresh.leaveButton,
                      CFEqual(captured.window, fresh.window), CFEqual(button, freshButton) else {
                    throw YouTubeNavigationFailure.changed
                }
                try self.quickVerify(handle, deadline: deadline, isCurrent: isCurrent, requireFocus: false)
                guard try self.musicDialogIsFocused(captured.window, handle: handle) else {
                    throw YouTubeNavigationFailure.changed
                }
                try self.check(deadline, isCurrent)
            }, press: { _ in
                // The allowance was consumed before reaching this closure.
                // A failed AXPress may still have worked; never click/retry.
                guard let prompt = pendingPrompt, let button = prompt.leaveButton else { return }
                consumedPrompt = prompt.window
                let status = AXUIElementPerformAction(button, kAXPressAction as CFString)
                self.trace("adapter music_leave_press attempted=true ax_status=\(status.rawValue)")
            })
    }

    private func musicDialogIsFocused(_ dialog: AXUIElement, handle: Handle) throws -> Bool {
        guard onMain({ NSWorkspace.shared.frontmostApplication?.processIdentifier }) == handle.process.pid,
              let focused = try element(handle.application, kAXFocusedWindowAttribute) else { return false }
        return CFEqual(focused, dialog)
    }

    private func verifyPID(_ item: AXUIElement, expected: Int32) throws {
        var pid: pid_t = 0
        guard AXUIElementGetPid(item, &pid) == .success, pid == expected else { throw YouTubeNavigationFailure.changed }
    }

    private func musicLeavePrompt(_ dialog: AXUIElement, id: String, handle: Handle,
                                  deadline: TimeInterval, isCurrent: () -> Bool) throws -> MusicLeavePrompt {
        try check(deadline, isCurrent)
        try verifyPID(dialog, expected: handle.process.pid)
        guard try string(dialog, kAXRoleAttribute) == "AXWindow",
              try string(dialog, kAXSubroleAttribute) == "AXDialog",
              try boolean(dialog, kAXModalAttribute) == true,
              try elements(dialog, "AXSheets").isEmpty else { throw YouTubeNavigationFailure.notInteractive }
        var pending = [dialog], seen: [AXUIElement] = [], texts: [String] = []
        var buttons: [YouTubeMusicLeaveConfirmation.Button] = []
        var leave: AXUIElement?, otherControls = false
        while let item = pending.popLast() {
            try check(deadline, isCurrent)
            if seen.contains(where: { CFEqual($0, item) }) { continue }
            guard seen.count < 64 else { throw YouTubeNavigationFailure.notInteractive }
            seen.append(item)
            try verifyPID(item, expected: handle.process.pid)
            let role = try string(item, kAXRoleAttribute)
            switch role {
            case "AXWindow": if !CFEqual(item, dialog) { otherControls = true }
            case "AXGroup", "AXImage": break
            case "AXStaticText":
                let text = try string(item, kAXValueAttribute) ?? string(item, kAXTitleAttribute)
                if let text, !text.isEmpty { texts.append(text) } else { otherControls = true }
            case "AXButton":
                let title = try string(item, kAXTitleAttribute) ?? ""
                var actions: CFArray?
                let status = AXUIElementCopyActionNames(item, &actions)
                let pressable = status == .success && (actions as? [String])?.contains(kAXPressAction) == true
                buttons.append(.init(title: title, enabled: try boolean(item, kAXEnabledAttribute) == true, pressable: pressable))
                if title == "Leave" { leave = item }
            default: otherControls = true
            }
            pending += try elements(item, kAXChildrenAttribute).reversed()
        }
        let focused = try musicDialogIsFocused(dialog, handle: handle)
        let evidence = YouTubeMusicLeaveConfirmation.Prompt(id: id, texts: texts, buttons: buttons,
            modal: true, focused: focused, hasOtherControls: otherControls)
        trace("adapter music_leave_prompt texts=\(texts.count) buttons=\(buttons.count) focused=\(focused) shape=\(YouTubeMusicLeaveConfirmation.admits(evidence))")
        try check(deadline, isCurrent)
        return MusicLeavePrompt(window: dialog, leaveButton: leave, evidence: evidence)
    }

    func beforeDirectLaunch(_ app: YouTubeWebAppLauncher.InstalledApplication, _ target: YouTubeMediaTarget,
                            _ deadline: TimeInterval, _ isCurrent: () -> Bool) throws {
        try check(deadline, isCurrent)
        guard target.origin == "https://music.youtube.com", !target.isSearch,
              matchesOrigin(target.url, target.origin) else { throw YouTubeNavigationFailure.wrongPage }
        try YouTubeMusicTabBridge.shared.ensureReady(application: app, deadline: deadline, isCurrent: isCurrent)
        try check(deadline, isCurrent)
        try YouTubeMusicTabBridge.shared.requireNoMusicTabs(application: app, deadline: deadline, isCurrent: isCurrent)
        try check(deadline, isCurrent)
        trace("adapter direct_music_launch absence_confirmed=true")
    }

    /// Navigate through the installed app's own search control. Once any field
    /// interaction begins, the caller must never fall back to closing or launching.
    func navigateSearch(_ windowID: String, _ target: YouTubeMediaTarget,
                        _ deadline: TimeInterval, _ isCurrent: () -> Bool) throws {
        var phase = SearchPhase.admission
        do {
            try check(deadline, isCurrent)
            guard target.isSearch, let handle = handles[windowID], !handle.closeRequested,
                  handle.origin == target.origin, matchesOrigin(target.url, handle.origin),
                  let area = handle.area, handle.document != nil,
                  var parts = URLComponents(url: target.url, resolvingAgainstBaseURL: false) else {
                throw YouTubeNavigationFailure.changed
            }
            parts.percentEncodedQuery = parts.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%20")
            let key = target.origin == YouTubeService.music.origin ? "q" : "search_query"
            let queries = (parts.queryItems ?? []).filter { $0.name == key }
            guard target.url.path == (key == "q" ? "/search" : "/results"),
                  queries.count == 1, let query = queries[0].value,
                  !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, query.utf16.count <= 240,
                  !query.unicodeScalars.contains(where: { $0.value < 32 || $0.value == 127 }) else {
                throw YouTubeNavigationFailure.wrongPage
            }
            try verify(handle, deadline: deadline, isCurrent: isCurrent, requireFocus: false)
            phase = .activate
            try focusSearchWindow(handle, deadline: deadline, isCurrent: isCurrent)
            phase = .findField
            let field = try YouTubeSearchFieldReadiness.wait(deadline: deadline, now: { self.now }, pause: {
                Thread.sleep(forTimeInterval: $0)
            }, verify: {
                try self.verify(handle, deadline: deadline, isCurrent: isCurrent, requireFocus: true)
            }, probe: {
                try self.findSearchField(handle, area: area, deadline: deadline, isCurrent: isCurrent)
            })
            let visible = try searchFieldFrame(field, handle: handle, deadline: deadline, isCurrent: isCurrent)
            let point = CGPoint(x: visible.midX, y: visible.midY)
            var settable = DarwinBoolean(false)
            let availability = AXUIElementIsAttributeSettable(field, kAXValueAttribute as CFString, &settable)
            trace("adapter search_value_settable ax_status=\(availability.rawValue) settable=\(settable.boolValue)")
            guard availability == .success, settable.boolValue,
                  let source = CGEventSource(stateID: .privateState),
                  let down = CGEvent(mouseEventSource: source, mouseType: .leftMouseDown, mouseCursorPosition: point, mouseButton: .left),
                  let up = CGEvent(mouseEventSource: source, mouseType: .leftMouseUp, mouseCursorPosition: point, mouseButton: .left),
                  let enterDown = CGEvent(keyboardEventSource: source, virtualKey: 36, keyDown: true),
                  let enterUp = CGEvent(keyboardEventSource: source, virtualKey: 36, keyDown: false) else {
                throw YouTubeNavigationFailure.notInteractive
            }
            for event in [down, up, enterDown, enterUp] { event.flags = [] }
            for event in [down, up] { event.setIntegerValueField(.mouseEventClickState, value: 1) }
            for event in [enterDown, enterUp] { event.setIntegerValueField(.keyboardEventAutorepeat, value: 0) }
            phase = .focusField
            try verifySearchField(handle, field: field, point: point, deadline: deadline, isCurrent: isCurrent)
            trace("adapter search_focus method=coordinate_click")
            try check(deadline, isCurrent)
            down.post(tap: .cghidEventTap)
            up.post(tap: .cghidEventTap)
            let focusUntil = min(deadline, now + 0.8)
            while !(try fieldIsFocused(field, handle: handle, deadline: deadline, isCurrent: isCurrent)) && now < focusUntil {
                try check(deadline, isCurrent)
                Thread.sleep(forTimeInterval: min(0.025, max(0, focusUntil - now)))
            }
            phase = .setValue
            try verifySearchField(handle, field: field, point: point, deadline: deadline, isCurrent: isCurrent)
            guard try fieldIsFocused(field, handle: handle, deadline: deadline, isCurrent: isCurrent) else {
                throw YouTubeNavigationFailure.changed
            }
            try check(deadline, isCurrent)
            let written = AXUIElementSetAttributeValue(field, kAXValueAttribute as CFString, query as CFString)
            trace("adapter search_value_written ax_status=\(written.rawValue)")
            guard written == .success else { throw YouTubeNavigationFailure.notInteractive }
            phase = .verifyValue
            try verifySearchField(handle, field: field, point: point, deadline: deadline, isCurrent: isCurrent)
            guard try string(field, kAXValueAttribute) == query,
                  try fieldIsFocused(field, handle: handle, deadline: deadline, isCurrent: isCurrent) else {
                throw YouTubeNavigationFailure.changed
            }
            // The final identity/value/focus checks bind Return to this field.
            // Both key events exist before either is posted; never replay submit.
            try quickVerify(handle, deadline: deadline, isCurrent: isCurrent, requireFocus: true)
            guard try string(field, kAXValueAttribute) == query,
                  try fieldIsFocused(field, handle: handle, deadline: deadline, isCurrent: isCurrent) else {
                throw YouTubeNavigationFailure.changed
            }
            phase = .submit
            trace("adapter search_submit method=return_key")
            try check(deadline, isCurrent)
            enterDown.post(tap: .cghidEventTap)
            enterUp.post(tap: .cghidEventTap)
        } catch {
            trace("adapter search_failure phase=\(phase.rawValue) cause=\(failureLabel(error))")
            throw error
        }
    }

    private func focusSearchWindow(_ handle: Handle, deadline: TimeInterval, isCurrent: () -> Bool) throws {
        if try boolean(handle.window, kAXMinimizedAttribute) == true {
            try check(deadline, isCurrent)
            guard AXUIElementSetAttributeValue(handle.window, kAXMinimizedAttribute as CFString, kCFBooleanFalse) == .success else {
                throw YouTubeNavigationFailure.notInteractive
            }
        }
        if try !isFocused(handle) {
            try check(deadline, isCurrent)
            let activated = onMain { () -> Bool in
                guard isCurrent(), self.now < deadline, AXIsProcessTrusted(), MacScreenLockState.current() == .unlocked,
                      let application = NSRunningApplication(processIdentifier: handle.process.pid),
                      application.launchDate == handle.process.launched, !application.isTerminated else { return false }
                return application.activate(options: [.activateIgnoringOtherApps])
            }
            trace("adapter search_activate accepted=\(activated)")
            try check(deadline, isCurrent)
            if try !isFocused(handle) {
                try check(deadline, isCurrent)
                let raised = AXUIElementPerformAction(handle.window, kAXRaiseAction as CFString)
                trace("adapter search_raise ax_status=\(raised.rawValue)")
            }
        }
        let until = min(deadline, now + 0.8)
        while !(try isFocused(handle)) && now < until {
            try check(deadline, isCurrent)
            Thread.sleep(forTimeInterval: min(0.025, max(0, until - now)))
        }
        try quickVerify(handle, deadline: deadline, isCurrent: isCurrent, requireFocus: true)
    }
    private func isSearchField(_ item: AXUIElement) throws -> Bool {
        guard let role = try string(item, kAXRoleAttribute), ["AXComboBox", "AXTextField", "AXSearchField"].contains(role),
              try boolean(item, kAXEnabledAttribute) != false else { return false }
        return try searchFieldLabelMatches(item)
    }
    private func searchFieldLabelMatches(_ item: AXUIElement) throws -> Bool {
        let labels = [try string(item, "AXPlaceholderValue"), try string(item, kAXDescriptionAttribute)].compactMap { $0 }
        return labels.contains {
            let label = $0.lowercased().split(whereSeparator: \.isWhitespace).joined(separator: " ")
            return label == "search" || label.hasPrefix("search ") || label.hasPrefix("search…") || label.hasPrefix("search...")
        }
    }
    private func findSearchField(_ handle: Handle, area: AXUIElement,
                                 deadline: TimeInterval, isCurrent: () -> Bool) throws -> AXUIElement? {
        var pending: [(AXUIElement, Int)] = [(area, 0)]
        var seen: [CFHashCode: [AXUIElement]] = [:]
        var candidates: [AXUIElement] = []
        var count = 0
        var roleMatches = 0, enabledMatches = 0, labelMatches = 0, visibleFrames = 0
        while let (item, depth) = pending.popLast() {
            try check(deadline, isCurrent)
            guard count < 3500, depth <= 45 else { throw YouTubeNavigationFailure.unavailable }
            let hash = CFHash(item)
            if seen[hash]?.contains(where: { CFEqual($0, item) }) == true { continue }
            seen[hash, default: []].append(item); count += 1
            if let role = try string(item, kAXRoleAttribute), ["AXComboBox", "AXTextField", "AXSearchField"].contains(role) {
                roleMatches += 1
                if try boolean(item, kAXEnabledAttribute) != false {
                    enabledMatches += 1
                    if try searchFieldLabelMatches(item) {
                        labelMatches += 1
                        do {
                            let visible = try searchFieldFrame(item, handle: handle, deadline: deadline, isCurrent: isCurrent)
                            visibleFrames += 1
                            let point = CGPoint(x: visible.midX, y: visible.midY)
                            if try hitBelongs(to: item, at: point, deadline: deadline, isCurrent: isCurrent) { candidates.append(item) }
                        } catch let failure as YouTubeNavigationFailure where failure == .notInteractive {
                            // Responsive pages can retain a hidden search control.
                            // Only visible, hittable controls count as candidates.
                        }
                    }
                }
            }
            pending.append(contentsOf: try elements(item, kAXChildrenAttribute).map { ($0, depth + 1) })
        }
        trace("adapter search_fields count=\(candidates.count) nodes=\(count) role_matches=\(roleMatches) enabled_matches=\(enabledMatches) label_matches=\(labelMatches) visible_frames=\(visibleFrames) hit_matches=\(candidates.count)")
        return try YouTubeSearchFieldReadiness.unique(candidates)
    }
    private func searchFieldFrame(_ field: AXUIElement, handle: Handle,
                                  deadline: TimeInterval, isCurrent: () -> Bool) throws -> CGRect {
        guard let area = handle.area else { throw YouTubeNavigationFailure.changed }
        var visible = try frame(field).intersection(frame(area)).intersection(frame(handle.window))
        var parent: AXUIElement? = field
        for _ in 0..<60 {
            try check(deadline, isCurrent)
            guard let item = parent else { break }
            if CFEqual(item, area) {
                guard !visible.isNull, visible.width >= 24, visible.height >= 12 else { throw YouTubeNavigationFailure.notInteractive }
                return visible
            }
            if try string(item, kAXRoleAttribute) == "AXScrollArea" { visible = try visible.intersection(frame(item)) }
            parent = try element(item, kAXParentAttribute)
        }
        throw YouTubeNavigationFailure.changed
    }
    private func fieldIsFocused(_ field: AXUIElement, handle: Handle,
                                 deadline: TimeInterval, isCurrent: () -> Bool) throws -> Bool {
        try check(deadline, isCurrent)
        guard try isFocused(handle) else { return false }
        var focused = try element(handle.application, kAXFocusedUIElementAttribute)
        for _ in 0..<32 {
            try check(deadline, isCurrent)
            guard let item = focused else { return false }
            if CFEqual(item, field) { return try isFocused(handle) }
            focused = try element(item, kAXParentAttribute)
        }
        return false
    }
    private func verifySearchField(_ handle: Handle, field: AXUIElement, point: CGPoint,
                                   deadline: TimeInterval, isCurrent: () -> Bool) throws {
        try quickVerify(handle, deadline: deadline, isCurrent: isCurrent, requireFocus: true)
        guard try isSearchField(field),
              try searchFieldFrame(field, handle: handle, deadline: deadline, isCurrent: isCurrent).contains(point),
              try hitBelongs(to: field, at: point, deadline: deadline, isCurrent: isCurrent) else {
            throw YouTubeNavigationFailure.changed
        }
        try quickVerify(handle, deadline: deadline, isCurrent: isCurrent, requireFocus: true)
    }

    func close(_ windowID: String, _ deadline: TimeInterval, _ isCurrent: () -> Bool) throws {
        var phase = ClosePhase.admission
        do {
            try check(deadline, isCurrent)
            guard let handle = handles[windowID], !handle.closeRequested,
                  handle.area != nil, handle.document != nil else { throw YouTubeNavigationFailure.changed }
            try verify(handle, deadline: deadline, isCurrent: isCurrent, requireFocus: false)
            phase = .restore
            if try boolean(handle.window, kAXMinimizedAttribute) == true {
                try check(deadline, isCurrent)
                var settable = DarwinBoolean(false)
                guard AXUIElementIsAttributeSettable(handle.window, kAXMinimizedAttribute as CFString, &settable) == .success,
                      settable.boolValue else { throw YouTubeNavigationFailure.notInteractive }
                try check(deadline, isCurrent)
                let restored = AXUIElementSetAttributeValue(handle.window, kAXMinimizedAttribute as CFString, kCFBooleanFalse)
                trace("adapter close_restore ax_status=\(restored.rawValue)")
                guard restored == .success else { throw YouTubeNavigationFailure.notInteractive }
            }
            phase = .activate
            if try !isFocused(handle) {
                try check(deadline, isCurrent)
                let activated = onMain { () -> Bool in
                    guard isCurrent(), self.now < deadline,
                          AXIsProcessTrusted(), MacScreenLockState.current() == .unlocked,
                          let application = NSRunningApplication(processIdentifier: handle.process.pid),
                          application.launchDate == handle.process.launched, !application.isTerminated else { return false }
                    return application.activate(options: [.activateIgnoringOtherApps])
                }
                trace("adapter close_activate accepted=\(activated)")
                try check(deadline, isCurrent)
                if try !isFocused(handle) {
                    phase = .raise
                    try check(deadline, isCurrent)
                    let raised = AXUIElementPerformAction(handle.window, kAXRaiseAction as CFString)
                    trace("adapter close_raise ax_status=\(raised.rawValue)")
                    // Chrome may reject AXRaise after activation has already
                    // scheduled focus. Only the exact observed focus is decisive.
                } else { trace("adapter close_raise skipped=already_focused") }
            }
            phase = .focus
            let focusUntil = min(deadline, now + 0.8)
            while !(try isFocused(handle)) && now < focusUntil {
                try check(deadline, isCurrent)
                Thread.sleep(forTimeInterval: min(0.025, max(0, focusUntil - now)))
            }
            try verify(handle, deadline: deadline, isCurrent: isCurrent, requireFocus: true)
            phase = .button
            guard let button = try element(handle.window, kAXCloseButtonAttribute),
                  try string(button, kAXRoleAttribute) == kAXButtonRole,
                  try boolean(button, kAXEnabledAttribute) != false else { throw YouTubeNavigationFailure.notInteractive }
            phase = .actions
            var actions: CFArray?
            let actionStatus = AXUIElementCopyActionNames(button, &actions)
            let names: [String]
            if actionStatus == .success {
                guard let read = actions as? [String] else { throw YouTubeNavigationFailure.unavailable }
                names = read
            } else if [AXError.actionUnsupported, .attributeUnsupported, .noValue, .notImplemented].contains(actionStatus) {
                names = []
            } else {
                trace("adapter close_actions ax_status=\(actionStatus.rawValue)")
                throw YouTubeNavigationFailure.unavailable
            }
            let pressAvailable = names.contains(kAXPressAction)
            trace("adapter close_actions ax_status=\(actionStatus.rawValue) press_advertised=\(pressAvailable)")
            try Self.performCloseAction(semanticPressAvailable: pressAvailable, validate: {
                // The semantic action names the exact native close control; it
                // does not need a visible traffic-light pixel in fullscreen.
                if !handle.closeRequested {
                    phase = .finalCheck
                    try self.verifyCloseButton(handle, button: button, deadline: deadline, isCurrent: isCurrent)
                }
                // After the request the window may already be gone. Only the
                // operation/permission/lock guards apply before read-only proof.
                try self.check(deadline, isCurrent)
            }, prepareCoordinate: {
                phase = .hitTest
                let visible = try self.closeButtonFrame(button, window: handle.window)
                let point = CGPoint(x: visible.midX, y: visible.midY)
                guard try self.hitBelongs(to: button, at: point, deadline: deadline, isCurrent: isCurrent) else {
                    throw YouTubeNavigationFailure.notInteractive
                }
                // Both events exist before any click effect.
                guard let source = CGEventSource(stateID: .privateState),
                      let down = CGEvent(mouseEventSource: source, mouseType: .leftMouseDown, mouseCursorPosition: point, mouseButton: .left),
                      let up = CGEvent(mouseEventSource: source, mouseType: .leftMouseUp, mouseCursorPosition: point, mouseButton: .left) else {
                    throw YouTubeNavigationFailure.notInteractive
                }
                for event in [down, up] {
                    event.flags = []
                    event.setIntegerValueField(.mouseEventClickState, value: 1)
                }
                phase = .finalCheck
                try self.verifyCloseButton(handle, button: button, deadline: deadline, isCurrent: isCurrent)
                guard try self.closeButtonFrame(button, window: handle.window).contains(point),
                      try self.hitBelongs(to: button, at: point, deadline: deadline, isCurrent: isCurrent) else {
                    throw YouTubeNavigationFailure.notInteractive
                }
                return {
                    phase = .click
                    self.trace("adapter close_activation method=coordinate_click")
                    down.post(tap: .cghidEventTap)
                    up.post(tap: .cghidEventTap)
                }
            }, markRequested: {
                handle.closeRequested = true
            }, press: {
                phase = .press
                self.trace("adapter close_activation method=ax_press")
                let pressed = AXUIElementPerformAction(button, kAXPressAction as CFString)
                self.trace("adapter close_press ax_status=\(pressed.rawValue)")
                return pressed
            })
        } catch {
            trace("adapter close_failure phase=\(phase.rawValue) cause=\(failureLabel(error))")
            throw error
        }
    }

    private func verifyCloseButton(_ handle: Handle, button: AXUIElement,
                                   deadline: TimeInterval, isCurrent: () -> Bool) throws {
        try quickVerify(handle, deadline: deadline, isCurrent: isCurrent, requireFocus: true)
        guard let sameButton = try element(handle.window, kAXCloseButtonAttribute), CFEqual(button, sameButton),
              try string(button, kAXRoleAttribute) == kAXButtonRole,
              try boolean(button, kAXEnabledAttribute) != false else { throw YouTubeNavigationFailure.changed }
        try check(deadline, isCurrent)
    }
    /// Separates the close-request effect from the router's observed closure.
    static func requestClose(validate: () throws -> Void, markRequested: () -> Void,
                             press: () -> AXError) throws -> AXError {
        try validate()
        markRequested()
        let status = press()
        // Chrome can close its window/process and still return cannotComplete.
        // No AX status proves the outcome: the caller must observe exact closure
        // before launching. Never repeat this request or substitute a click.
        try validate()
        return status
    }
    static func performCloseAction(semanticPressAvailable: Bool, validate: () throws -> Void,
                                   prepareCoordinate: () throws -> (() -> Void), markRequested: () -> Void,
                                   press: () -> AXError) throws {
        if semanticPressAvailable {
            _ = try requestClose(validate: validate, markRequested: markRequested, press: press)
        } else {
            let click = try prepareCoordinate()
            try validate()
            markRequested()
            click()
            try validate()
        }
    }
    private func closeButtonFrame(_ button: AXUIElement, window: AXUIElement) throws -> CGRect {
        let visible = try frame(button).intersection(frame(window))
        guard !visible.isNull, visible.width >= 1, visible.height >= 1 else { throw YouTubeNavigationFailure.notInteractive }
        return visible
    }
    private func frame(_ item: AXUIElement) throws -> CGRect {
        var position = CGPoint.zero, size = CGSize.zero
        guard let p = try value(item, kAXPositionAttribute), CFGetTypeID(p) == AXValueGetTypeID(),
              let s = try value(item, kAXSizeAttribute), CFGetTypeID(s) == AXValueGetTypeID(),
              AXValueGetValue(unsafeBitCast(p, to: AXValue.self), .cgPoint, &position),
              AXValueGetValue(unsafeBitCast(s, to: AXValue.self), .cgSize, &size),
              position.x.isFinite, position.y.isFinite, size.width.isFinite, size.height.isFinite,
              size.width > 0, size.height > 0 else { throw YouTubeNavigationFailure.notInteractive }
        return CGRect(origin: position, size: size)
    }
    private func hitBelongs(to button: AXUIElement, at point: CGPoint,
                            deadline: TimeInterval, isCurrent: () -> Bool) throws -> Bool {
        try check(deadline, isCurrent)
        let system = AXUIElementCreateSystemWide()
        AXUIElementSetMessagingTimeout(system, 0.08)
        var hit: AXUIElement?
        let status = AXUIElementCopyElementAtPosition(system, Float(point.x), Float(point.y), &hit)
        guard status == .success else {
            trace("adapter close_hit ax_status=\(status.rawValue)")
            throw YouTubeNavigationFailure.unavailable
        }
        for _ in 0..<32 {
            try check(deadline, isCurrent)
            guard let current = hit else { return false }
            if CFEqual(current, button) { return true }
            hit = try element(current, kAXParentAttribute)
        }
        return false
    }

    func isClosed(_ windowID: String, _ deadline: TimeInterval) throws -> Bool {
        try check(deadline)
        guard let handle = handles[windowID] else { throw YouTubeNavigationFailure.changed }
        if try !stillRunning(handle.process) {
            handles.removeValue(forKey: windowID)
            return true
        }
        // Only a successful complete window-list read proves absence. In
        // particular noValue, permission failures and AX timeouts are unknown.
        let windows = try windowList(handle.application)
        try check(deadline)
        guard !windows.contains(where: { CFEqual($0, handle.window) }) else { return false }
        if windows.isEmpty {
            // A background shim can temporarily report no windows. Its exact
            // retained reference must become invalid before that proves closure.
            switch referenceState(handle.window) {
            case .present: return false
            case .unknown: throw YouTubeNavigationFailure.unavailable
            case .absent: break
            }
            try check(deadline)
        }
        handles.removeValue(forKey: windowID)
        return true
    }

    private func verify(_ handle: Handle, deadline: TimeInterval, isCurrent: () -> Bool, requireFocus: Bool) throws {
        try quickVerify(handle, deadline: deadline, isCurrent: isCurrent, requireFocus: requireFocus)
        guard let area = handle.area, let document = handle.document,
              let content = try inspect(handle.window, origin: handle.origin, deadline: min(deadline, now + 3)),
              CFEqual(content.0, area), content.1 == document else { throw YouTubeNavigationFailure.changed }
        try quickVerify(handle, deadline: deadline, isCurrent: isCurrent, requireFocus: requireFocus)
    }
    private func quickVerify(_ handle: Handle, deadline: TimeInterval, isCurrent: () -> Bool, requireFocus: Bool) throws {
        try check(deadline, isCurrent)
        guard let area = handle.area, let document = handle.document,
              try stillRunning(handle.process),
              try windowList(handle.application).contains(where: { CFEqual($0, handle.window) }),
              try documentURL(area) == document,
              try boolean(handle.window, kAXModalAttribute) != true,
              try elements(handle.window, "AXSheets").isEmpty else { throw YouTubeNavigationFailure.changed }
        if requireFocus {
            guard try isFocused(handle), try boolean(handle.window, kAXMinimizedAttribute) != true else {
                throw YouTubeNavigationFailure.changed
            }
        }
        try check(deadline, isCurrent)
    }
    private func isFocused(_ handle: Handle) throws -> Bool {
        let front = onMain { NSWorkspace.shared.frontmostApplication?.processIdentifier }
        guard front == handle.process.pid, let focused = try element(handle.application, kAXFocusedWindowAttribute) else { return false }
        return CFEqual(focused, handle.window)
    }
    /// A structurally non-media window remains opaque in the snapshot. AX read
    /// failures and traversal limits still throw; they cannot prove safe absence.
    private func inspect(_ window: AXUIElement, origin: String, deadline: TimeInterval) throws -> (AXUIElement, URL)? {
        try check(deadline)
        guard try string(window, kAXRoleAttribute) == kAXWindowRole,
              try boolean(window, kAXModalAttribute) != true,
              try elements(window, "AXSheets").isEmpty else {
            diagnostic(.inspectionWindowMetadata); return nil
        }
        var stack: [(AXUIElement, Int, Bool)] = [(window, 0, false)]
        var seen: [CFHashCode: [AXUIElement]] = [:]
        var content: (AXUIElement, URL)?
        var count = 0
        while let (element, depth, insideWebArea) = stack.popLast() {
            guard now < deadline else { throw YouTubeNavigationFailure.timedOut }
            if count.isMultiple(of: 64) { try check(deadline) }
            guard count < 3500 else {
                diagnostic(.inspectionLimit, count: count); throw YouTubeNavigationFailure.unavailable
            }
            let hash = CFHash(element)
            if seen[hash]?.contains(where: { CFEqual($0, element) }) == true { continue }
            seen[hash, default: []].append(element); count += 1
            guard let role = try string(element, kAXRoleAttribute), !role.isEmpty,
                  !["AXSheet", "AXDialog"].contains(role) else {
                diagnostic(.inspectionRoleOrDialog); return nil
            }
            let webArea = role == "AXWebArea"
            if webArea && !insideWebArea {
                guard content == nil, let document = try documentURL(element), matchesOrigin(document, origin) else {
                    diagnostic(.inspectionWebAreaOrOrigin)
                    return nil
                }
                content = (element, document)
            }
            let children = try elements(element, kAXChildrenAttribute)
            guard depth < 45 || children.isEmpty else {
                diagnostic(.inspectionDepth); throw YouTubeNavigationFailure.unavailable
            }
            stack += children.reversed().map { ($0, depth + 1, insideWebArea || webArea) }
        }
        guard let content else {
            diagnostic(.inspectionMissingWebArea, count: count); return nil
        }
        return content
    }

    private func running(_ app: YouTubeWebAppLauncher.InstalledApplication) throws -> [ProcessIdentity] {
        let identities = onMain {
            NSRunningApplication.runningApplications(withBundleIdentifier: app.bundleIdentifier)
                .filter { !$0.isTerminated }
                .map { ($0.processIdentifier, $0.bundleURL, $0.launchDate) }
        }
        diagnostic(.processesFound, count: identities.count)
        let expected = app.bundleURL.resolvingSymlinksInPath().standardizedFileURL
        return try identities.map { pid, bundle, launched in
            guard let bundle, let launched, pid > 0,
                  bundle.resolvingSymlinksInPath().standardizedFileURL == expected else {
                throw YouTubeNavigationFailure.wrongApplication
            }
            return ProcessIdentity(bundle: app.bundleIdentifier, bundleURL: expected, pid: pid, launched: launched)
        }
    }
    private func stillRunning(_ identity: ProcessIdentity) throws -> Bool {
        let value = onMain { () -> (String?, URL?, Date?)? in
            guard let app = NSRunningApplication(processIdentifier: identity.pid), !app.isTerminated else { return nil }
            return (app.bundleIdentifier, app.bundleURL, app.launchDate)
        }
        guard let value else { return false }
        guard let launched = value.2 else { throw YouTubeNavigationFailure.unavailable }
        // A reused PID with a different launch date proves the old process ended.
        guard launched == identity.launched else { return false }
        guard let bundleURL = value.1, value.0 == identity.bundle,
              bundleURL.resolvingSymlinksInPath().standardizedFileURL == identity.bundleURL else {
            throw YouTubeNavigationFailure.changed
        }
        return true
    }
    enum ReferenceState: Equatable { case present, absent, unknown }
    static func referenceState(status: AXError, hasValue: Bool) -> ReferenceState {
        if status == .invalidUIElement { return .absent }
        if status == .success && hasValue { return .present }
        return .unknown
    }
    private func referenceState(_ window: AXUIElement) -> ReferenceState {
        AXUIElementSetMessagingTimeout(window, 0.08)
        var role: CFTypeRef?
        let status = AXUIElementCopyAttributeValue(window, kAXRoleAttribute as CFString, &role)
        let state = Self.referenceState(status: status, hasValue: role != nil)
        if state == .unknown { diagnostic(.emptyKnownReadFailure, attribute: kAXRoleAttribute, status: status.rawValue) }
        return state
    }
    private func corroborateEmpty(_ application: AXUIElement, process: ProcessIdentity, deadline: TimeInterval) throws {
        try check(deadline)
        if try element(application, kAXFocusedWindowAttribute) != nil {
            diagnostic(.emptyFocusedWindow); throw YouTubeNavigationFailure.unavailable
        }
        if try element(application, kAXMainWindowAttribute) != nil {
            diagnostic(.emptyMainWindow); throw YouTubeNavigationFailure.unavailable
        }
        // Confirmed closes remove their handle. An attempted but unconfirmed
        // close remains uncertain and must not authorize another launch.
        for handle in handles.values where handle.process == process {
            try check(deadline)
            switch referenceState(handle.window) {
            case .absent: continue
            case .present:
                diagnostic(.emptyKnownWindow); throw YouTubeNavigationFailure.unavailable
            case .unknown: throw YouTubeNavigationFailure.unavailable
            }
        }
        try check(deadline)
    }
    private func enableAccessibility(_ application: AXUIElement, process: ProcessIdentity, deadline: TimeInterval) throws {
        guard enhancedUntil[process.key] == nil else { return }
        if enhancedUntil.count >= 16 { enhancedUntil.removeAll() }
        enhancedUntil[process.key] = 0
        _ = try string(application, kAXRoleAttribute)
        // AXRole asks Chrome for partial mode. Reassert complete mode once even
        // when its exposed enhanced flag was already true.
        try requestEnhanced(application, process: process, deadline: deadline)
    }
    private func requestEnhanced(_ application: AXUIElement, process: ProcessIdentity, deadline: TimeInterval) throws {
        var settable = DarwinBoolean(false)
        let availability = AXUIElementIsAttributeSettable(application, "AXEnhancedUserInterface" as CFString, &settable)
        trace("adapter enhanced_settable ax_status=\(availability.rawValue) settable=\(settable.boolValue)")
        if availability == .success && settable.boolValue {
            try check(deadline)
            let written = AXUIElementSetAttributeValue(application, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue)
            // Chrome's custom setter can schedule its two-second mode change
            // before its superclass reports unsupported. Retrying sooner would
            // reset that timer even though the write appeared to fail.
            enhancedUntil[process.key] = now + 2.1
            trace("adapter enhanced_write ax_status=\(written.rawValue)")
            guard written == .success else {
                throw YouTubeNavigationFailure.unavailable
            }
        }
    }
    private func check(_ deadline: TimeInterval, _ isCurrent: () -> Bool = { true }) throws {
        guard isCurrent() else { throw YouTubeNavigationFailure.changed }
        guard now < deadline else { throw YouTubeNavigationFailure.timedOut }
        guard AXIsProcessTrusted() else { throw YouTubeNavigationFailure.permission }
        guard MacScreenLockState.current() == .unlocked else { throw YouTubeNavigationFailure.wrongApplication }
    }
    private func windowList(_ application: AXUIElement) throws -> [AXUIElement] {
        try elements(application, kAXWindowsAttribute, required: true)
    }
    private func sameWindows(_ first: [AXUIElement], _ second: [AXUIElement]) -> Bool {
        first.count == second.count && first.allSatisfy { item in second.contains { CFEqual(item, $0) } }
    }
    private func value(_ element: AXUIElement, _ attribute: String, required: Bool = false) throws -> CFTypeRef? {
        AXUIElementSetMessagingTimeout(element, 0.08)
        var value: CFTypeRef?
        let error = AXUIElementCopyAttributeValue(element, attribute as CFString, &value)
        if error == .success, let value { return value }
        if !required && [AXError.attributeUnsupported, .noValue, .notImplemented].contains(error) { return nil }
        diagnostic(.axReadFailure, attribute: attribute, status: error.rawValue)
        throw YouTubeNavigationFailure.unavailable
    }
    private func elements(_ element: AXUIElement, _ attribute: String, required: Bool = false) throws -> [AXUIElement] {
        guard let raw = try value(element, attribute, required: required) else { return [] }
        guard let array = raw as? [AXUIElement], array.allSatisfy({ CFGetTypeID($0) == AXUIElementGetTypeID() }) else {
            diagnostic(.axArrayType, attribute: attribute)
            throw YouTubeNavigationFailure.unavailable
        }
        return array
    }
    private func element(_ item: AXUIElement, _ attribute: String) throws -> AXUIElement? {
        guard let raw = try value(item, attribute) else { return nil }
        guard CFGetTypeID(raw) == AXUIElementGetTypeID() else {
            diagnostic(.axElementType, attribute: attribute); throw YouTubeNavigationFailure.unavailable
        }
        return unsafeBitCast(raw, to: AXUIElement.self)
    }
    private func string(_ item: AXUIElement, _ attribute: String) throws -> String? {
        guard let raw = try value(item, attribute) else { return nil }
        guard let text = raw as? String else {
            diagnostic(.axStringType, attribute: attribute); throw YouTubeNavigationFailure.unavailable
        }
        return text
    }
    private func boolean(_ item: AXUIElement, _ attribute: String) throws -> Bool? {
        guard let raw = try value(item, attribute) else { return nil }
        guard let boolean = raw as? Bool else {
            diagnostic(.axBooleanType, attribute: attribute); throw YouTubeNavigationFailure.unavailable
        }
        return boolean
    }
    private func documentURL(_ area: AXUIElement) throws -> URL? {
        guard let raw = try value(area, kAXURLAttribute) else { return nil }
        if let url = raw as? URL { return url }
        return (raw as? String).flatMap(URL.init(string:))
    }
    private func matchesOrigin(_ url: URL, _ origin: String) -> Bool {
        guard let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              parts.scheme?.lowercased() == "https", parts.user == nil, parts.password == nil,
              parts.port == nil || parts.port == 443, let host = parts.host?.lowercased() else { return false }
        return "https://\(host)" == origin
    }
    private func onMain<T>(_ work: () -> T) -> T {
        Thread.isMainThread ? work() : DispatchQueue.main.sync(execute: work)
    }
    /// Diagnostic reads are deliberately separate from admission. Missing or
    /// unsupported metadata never changes which windows are inspected or closed.
    private func traceWindowMetadata(_ window: AXUIElement, deadline: TimeInterval) {
        guard now < deadline else { trace("adapter window_metadata skipped=deadline"); return }
        AXUIElementSetMessagingTimeout(window, 0.08)
        func read(_ attribute: String) -> (AXError, CFTypeRef?) {
            guard now < deadline else { return (.cannotComplete, nil) }
            var raw: CFTypeRef?
            let status = AXUIElementCopyAttributeValue(window, attribute as CFString, &raw)
            return (status, raw)
        }
        func label(_ value: (AXError, CFTypeRef?), allowed: [String]) -> String {
            guard value.0 == .success, let text = value.1 as? String else { return "unavailable" }
            return allowed.contains(text) ? text : "other"
        }
        func boolean(_ value: (AXError, CFTypeRef?)) -> String {
            guard value.0 == .success, let boolean = value.1 as? Bool else { return "unavailable" }
            return boolean ? "true" : "false"
        }
        let role = read(kAXRoleAttribute)
        let subrole = read(kAXSubroleAttribute)
        let minimized = read(kAXMinimizedAttribute)
        let modal = read(kAXModalAttribute)
        let sizeValue = read(kAXSizeAttribute)
        let close = read(kAXCloseButtonAttribute)
        var width = "unavailable", height = "unavailable"
        if sizeValue.0 == .success, let raw = sizeValue.1, CFGetTypeID(raw) == AXValueGetTypeID() {
            var size = CGSize.zero
            if AXValueGetValue(unsafeBitCast(raw, to: AXValue.self), .cgSize, &size) {
                func dimension(_ value: CGFloat) -> String {
                    guard value.isFinite, value >= 0, value <= 100_000 else { return "invalid" }
                    return String(format: "%.1f", Double(value))
                }
                width = dimension(size.width); height = dimension(size.height)
            }
        }
        let hasClose: String
        if close.0 == .success, let raw = close.1 {
            hasClose = CFGetTypeID(raw) == AXUIElementGetTypeID() ? "true" : "invalid"
        } else if close.0 == .noValue || (close.0 == .success && close.1 == nil) {
            hasClose = "false"
        } else if close.0 == .attributeUnsupported { hasClose = "unsupported" }
        else { hasClose = "unavailable" }
        let roleLabel = label(role, allowed: ["AXWindow", "AXDialog", "AXSheet", "AXPopover", "AXUnknown"])
        let subroleLabel = label(subrole, allowed: ["AXStandardWindow", "AXDialog", "AXSystemDialog", "AXFloatingWindow", "AXSystemFloatingWindow", "AXUnknown"])
        trace("adapter window_metadata role=\(roleLabel) subrole=\(subroleLabel) minimized=\(boolean(minimized)) modal=\(boolean(modal)) width=\(width) height=\(height) close_button=\(hasClose) role_status=\(role.0.rawValue) subrole_status=\(subrole.0.rawValue) size_status=\(sizeValue.0.rawValue) close_status=\(close.0.rawValue)")
    }
    private func diagnostic(_ site: DiagnosticSite, attribute: String? = nil, status: Int32? = nil, count: Int? = nil) {
        var text = "adapter site=\(site.rawValue)"
        if let attribute {
            let allowed = ["AXRole", "AXWindows", "AXChildren", "AXFocusedWindow", "AXMainWindow", "AXMinimized", "AXCloseButton",
                           "AXModal", "AXSheets", "AXURL", "AXEnabled", "AXEnhancedUserInterface", "AXPosition", "AXSize", "AXParent",
                           "AXFocusedUIElement", "AXPlaceholderValue", "AXDescription", "AXValue"]
            text += " attribute=\(allowed.contains(attribute) ? attribute : "other")"
        }
        if let status { text += " ax_status=\(status)" }
        if let count { text += " count=\(count)" }
        trace(text)
    }
    private func failureLabel(_ error: Error) -> String {
        switch error as? YouTubeNavigationFailure {
        case .permission: return "permission"
        case .wrongApplication: return "wrongApplication"
        case .wrongPage: return "wrongPage"
        case .unavailable: return "unavailable"
        case .noResults: return "noResults"
        case .ordinal: return "ordinal"
        case .changed: return "changed"
        case .notInteractive: return "notInteractive"
        case .timedOut: return "timedOut"
        case nil: return "other"
        }
    }
}
