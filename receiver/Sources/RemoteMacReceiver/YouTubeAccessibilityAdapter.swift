import AppKit
import ApplicationServices
import CoreGraphics
import OSLog

/// App-scoped native Accessibility; no injected scripts, browser debugging port, or cookie reads.
final class YouTubeAccessibilityAdapter {
    private static let selectionLog = Logger(subsystem: "com.remotemac.receiver", category: "youtube_selection")
    private enum HitOutcome: String { case matched, lookupFailure, parentMissing, depthLimit, deadline }
    private struct HitDiagnostic {
        let outcome: HitOutcome
        let status: Int32
        let chain: [AXUIElement]
    }
    private var token = ""
    private var application: AXUIElement?
    private var window: AXUIElement?
    private var webArea: AXUIElement?
    private var handles: [String: AXUIElement] = [:]
    private var readFailed = false
    private var enhancedAttempts: [String] = []

    func capture() throws -> YouTubeAXSnapshot {
        readFailed = false
        try allowed()
        guard let front = frontmost(), let service = registeredService(bundle: front.0) else { throw YouTubeNavigationFailure.wrongApplication }
        let app = AXUIElementCreateApplication(front.1)
        AXUIElementSetMessagingTimeout(app, 0.08)
        let applicationIdentity = "\(front.0):\(front.1):\(front.2)"
        if !enhancedAttempts.contains(applicationIdentity) {
            enhancedAttempts.append(applicationIdentity)
            if enhancedAttempts.count > 16 { enhancedAttempts.removeFirst() }
            _ = string(app, kAXRoleAttribute)
            var enhancedIsSettable = DarwinBoolean(false)
            let availability = AXUIElementIsAttributeSettable(app, "AXEnhancedUserInterface" as CFString, &enhancedIsSettable)
            let availabilityLog = "enhanced_settable ax_status=\(availability.rawValue) settable=\(enhancedIsSettable.boolValue)"
            Self.selectionLog.notice("\(availabilityLog, privacy: .public)")
            if availability == .success && enhancedIsSettable.boolValue {
                // Chrome's app shim starts a delayed enablement timer here. Repeated
                // writes during polling would keep restarting that timer. AXRole
                // requests partial mode, so reassert once even if the exposed
                // enhanced flag was already true.
                let written = AXUIElementSetAttributeValue(app, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue)
                let writtenLog = "enhanced_write ax_status=\(written.rawValue)"
                Self.selectionLog.notice("\(writtenLog, privacy: .public)")
            }
        }
        guard let focused = element(app, kAXFocusedWindowAttribute), bool(focused, kAXMinimizedAttribute) != true else { throw YouTubeNavigationFailure.unavailable }
        let limit = ProcessInfo.processInfo.systemUptime + 3
        var queue: [(AXUIElement, Int)] = [(focused, 0)], area: AXUIElement?, document: URL?
        var inspected = 0
        while !queue.isEmpty && inspected < 160 && ProcessInfo.processInfo.systemUptime < limit {
            let (item, depth) = queue.removeFirst(); inspected += 1
            AXUIElementSetMessagingTimeout(item, 0.08)
            if string(item, kAXRoleAttribute) == "AXWebArea", let url = url(item), url.scheme == "https",
               url.host == (service == .music ? "music.youtube.com" : "www.youtube.com"),
               [service.searchPath, "/watch"].contains(url.path) { area = item; document = url; break }
            if depth < 12 { queue += children(item).map { ($0, depth + 1) } }
        }
        guard let area, let document else { throw YouTubeNavigationFailure.unavailable }
        let viewport = frame(area).intersection(frame(focused))
        guard !viewport.isNull, viewport.width > 100, viewport.height > 100 else { throw YouTubeNavigationFailure.unavailable }
        var nodes: [YouTubeAXNode] = [], nextHandles: [String: AXUIElement] = [:]
        var stack: [(AXUIElement, String?, Int, Bool)] = [(area, nil, 0, true)]
        var seen: [CFHashCode: [AXUIElement]] = [:]
        while let (item, parent, depth, parentEnabled) = stack.popLast() {
            guard nodes.count < 3500, ProcessInfo.processInfo.systemUptime < limit else { throw YouTubeNavigationFailure.unavailable }
            let hash = CFHash(item)
            if seen[hash]?.contains(where: { CFEqual($0, item) }) == true { continue }
            seen[hash, default: []].append(item); AXUIElementSetMessagingTimeout(item, 0.08)
            guard let role = string(item, kAXRoleAttribute), !role.isEmpty else { throw YouTubeNavigationFailure.unavailable }
            if ["AXSheet", "AXDialog"].contains(role) { throw YouTubeNavigationFailure.unavailable }
            let id = String(nodes.count)
            let enabled = parentEnabled && bool(item, kAXEnabledAttribute) != false && bool(item, "AXHidden") != true
            let title = label(item)
            let actions: Set<String> = ["AXLink", "AXButton"].contains(role) ? actionNames(item) : []
            nodes.append(YouTubeAXNode(id: id, parent: parent, role: role, title: title,
                url: role == "AXLink" ? url(item) : nil, frame: frame(item), enabled: enabled, actions: actions))
            nextHandles[id] = item
            if depth < 45 { stack += children(item).reversed().map { ($0, id, depth + 1, enabled) } }
        }
        guard frontmost().map({ $0.0 == front.0 && $0.1 == front.1 }) == true,
              let stillFocused = element(app, kAXFocusedWindowAttribute), CFEqual(stillFocused, focused) else { throw YouTubeNavigationFailure.changed }
        token = UUID().uuidString; application = app; window = focused; webArea = area; handles = nextHandles
        var snapshot = YouTubeAXSnapshot(token: token,
            identity: .init(bundleID: front.0, pid: front.1, window: String(CFHash(focused))), service: service,
            documentURL: document, viewport: viewport,
            loaded: bool(area, "AXLoaded") != false && bool(area, "AXBusy") != true && nodes.count > 2, nodes: nodes)
        let parents = Dictionary(uniqueKeysWithValues: nodes.map { ($0.id, $0) })
        var watchCount = 0, enabledCount = 0, pressableCount = 0, framedCount = 0
        var visibleCount = 0, hitCount = 0, eligibleHitCount = 0
        var hitOutcomes: [String: Int] = [:]
        var failedHitSamples: [(AXUIElement, HitDiagnostic)] = []
        for index in snapshot.nodes.indices where snapshot.nodes[index].role == "AXLink" {
            let node = snapshot.nodes[index]
            guard let link = node.url, YouTubeVisibleResults.watchID(link, service: service) != nil else { continue }
            watchCount += 1
            if node.enabled { enabledCount += 1 }
            if node.enabled && node.actions.contains("AXPress") { pressableCount += 1 }
            if !node.frame.isNull && !node.frame.isEmpty { framedCount += 1 }
            var visible = node.frame.intersection(viewport), parent = node.parent
            for _ in 0..<45 {
                guard let id = parent, let ancestor = parents[id] else { break }
                if ["AXScrollArea", "AXScrollView"].contains(ancestor.role), !ancestor.frame.isEmpty { visible = visible.intersection(ancestor.frame) }
                parent = ancestor.parent
            }
            snapshot.nodes[index].hittable = false
            guard !visible.isNull, visible.width >= 24, visible.height >= 12, let item = handles[node.id] else { continue }
            visibleCount += 1
            guard ProcessInfo.processInfo.systemUptime < limit else { throw YouTubeNavigationFailure.unavailable }
            snapshot.nodes[index].hittable = hitBelongs(to: item, at: CGPoint(x: visible.midX, y: visible.midY), until: limit) { diagnostic in
                hitOutcomes[diagnostic.outcome.rawValue, default: 0] += 1
                if diagnostic.outcome != .matched && failedHitSamples.count < 3 { failedHitSamples.append((item, diagnostic)) }
            }
            if snapshot.nodes[index].hittable {
                hitCount += 1
                if node.enabled && node.actions.contains("AXPress") { eligibleHitCount += 1 }
            }
        }
        guard ProcessInfo.processInfo.systemUptime < limit,
              frontmost().map({ $0.0 == front.0 && $0.1 == front.1 }) == true,
              let focusedAgain = element(app, kAXFocusedWindowAttribute), CFEqual(focusedAgain, focused), url(area) == document else { throw YouTubeNavigationFailure.changed }
        snapshot.queryValue = nodes.first(where: { node in
            guard ["AXTextField", "AXSearchField", "AXComboBox"].contains(node.role) else { return false }
            let description = handles[node.id].flatMap { string($0, kAXDescriptionAttribute) } ?? ""
            return node.role == "AXSearchField" || node.title.lowercased().contains("search") || description.lowercased().contains("search")
        })
            .flatMap { handles[$0.id] }.flatMap { string($0, kAXValueAttribute) }
        fillPlayerState(&snapshot)
        guard !readFailed else { throw YouTubeNavigationFailure.unavailable }
        let candidateCount = (try? YouTubeVisibleResults.candidates(in: snapshot).count) ?? -1
        var withoutHitGate = snapshot
        for index in withoutHitGate.nodes.indices where withoutHitGate.nodes[index].role == "AXLink" {
            if let link = withoutHitGate.nodes[index].url, YouTubeVisibleResults.watchID(link, service: service) != nil {
                withoutHitGate.nodes[index].hittable = true
            }
        }
        let candidatesIgnoringHit = (try? YouTubeVisibleResults.candidates(in: withoutHitGate).count) ?? -1
        let outcomes = hitOutcomes.keys.sorted().map { "\($0)=\(hitOutcomes[$0]!)" }.joined(separator: ",")
        let playerBars = snapshot.nodes.filter { $0.title.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "player bar" }
        let openButtons = snapshot.nodes.filter { YouTubeVisibleResults.isOpenPlayerPageButton(role: $0.role, title: $0.title, enabled: $0.enabled) }
        let summary = "capture nodes=\(nodes.count) links=\(nodes.filter { $0.role == "AXLink" }.count) watch=\(watchCount) enabled_watch=\(enabledCount) enabled_pressable_watch=\(pressableCount) nonzero_frame_watch=\(framedCount) clipped_visible_watch=\(visibleCount) hit_watch=\(hitCount) eligible_hit_watch=\(eligibleHitCount) candidates=\(candidateCount) candidates_ignoring_hit=\(candidatesIgnoringHit) hit_outcomes=\(outcomes) player=\(snapshot.playerButtonID != nil) player_page_selected=\(snapshot.playerPageButtonID != nil) player_bars=\(playerBars.count) toolbar_bars=\(playerBars.filter { $0.role == "AXToolbar" }.count) group_bars=\(playerBars.filter { $0.role == "AXGroup" }.count) enabled_open_buttons=\(openButtons.count)"
        Self.selectionLog.notice("\(summary, privacy: .public)")
        for (target, diagnostic) in failedHitSamples {
            let sample = hitSample(diagnostic, target: target, frontPID: front.1)
            Self.selectionLog.notice("\(sample, privacy: .public)")
        }
        return snapshot
    }
    private func fillPlayerState(_ snapshot: inout YouTubeAXSnapshot) {
        let byID = Dictionary(uniqueKeysWithValues: snapshot.nodes.map { ($0.id, $0) })
        func playerAncestor(_ node: YouTubeAXNode) -> String? {
            var parent = node.parent
            for _ in 0..<20 {
                guard let id = parent, let ancestor = byID[id] else { break }
                if ["player bar", "video player", "player controls"].contains(ancestor.title.lowercased()) { return id }
                parent = ancestor.parent
            }
            return nil
        }
        let controls = snapshot.nodes.filter { node in
            guard node.enabled, node.role == "AXButton" else { return false }
            let label = node.title.lowercased()
            return ["play (k)", "pause (k)"].contains(label) || (playerAncestor(node) != nil && ["play", "pause"].contains(label))
        }
        if controls.count == 1, let button = controls.first {
            snapshot.playerState = button.title.lowercased().hasPrefix("pause") ? .playing : .paused
            snapshot.playerButtonID = button.id
            if let parent = playerAncestor(button) {
                let related = snapshot.nodes.filter { playerAncestor($0) == parent }
                let videos = Set(related.compactMap { node -> String? in
                    guard node.role == "AXLink", let link = node.url else { return nil }
                    return YouTubeVisibleResults.watchID(link, service: snapshot.service)
                })
                if videos.count == 1 { snapshot.playerVideoID = videos.first }
                snapshot.playerTitle = related.first(where: { $0.role == "AXHeading" && !$0.title.isEmpty })?.title
            }
        }
        snapshot.playingResultIDs = YouTubeVisibleResults.playingResultIDs(in: snapshot)
        snapshot.playerPageButtonID = YouTubeVisibleResults.playerPageButtonID(in: snapshot)
    }
    func press(_ snapshot: YouTubeAXSnapshot, _ result: YouTubeVisibleResult) throws {
        try verify(snapshot)
        guard let item = handles[result.elementID] else { throw YouTubeNavigationFailure.changed }
        try activate(snapshot, item: item, elementID: result.elementID, minimum: CGSize(width: 24, height: 12)) {
            guard let currentURL = self.url(item), currentURL == result.url,
                  YouTubeVisibleResults.watchID(currentURL, service: snapshot.service) == result.videoID,
                  self.bool(item, kAXEnabledAttribute) != false else { throw YouTubeNavigationFailure.changed }
            return true
        }
    }
    func pressPlay(_ snapshot: YouTubeAXSnapshot) throws {
        try verify(snapshot)
        guard let id = snapshot.playerButtonID, let button = handles[id] else { throw YouTubeNavigationFailure.notInteractive }
        try activate(snapshot, item: button, elementID: id, minimum: CGSize(width: 1, height: 1)) {
            let title = self.label(button).lowercased()
            if ["pause", "pause (k)"].contains(title) { return false }
            guard ["play", "play (k)"].contains(title), self.bool(button, kAXEnabledAttribute) != false else {
                throw YouTubeNavigationFailure.notInteractive
            }
            return true
        }
    }
    func openPlayerPage(_ snapshot: YouTubeAXSnapshot) throws {
        try verify(snapshot)
        let selected = YouTubeVisibleResults.playerPageButtonID(in: snapshot)
        let bars = snapshot.nodes.filter { $0.title.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "player bar" }
        let opens = snapshot.nodes.filter { YouTubeVisibleResults.isOpenPlayerPageButton(role: $0.role, title: $0.title, enabled: $0.enabled) }
        let summary = "player_page stage=snapshot selected=\(snapshot.playerPageButtonID != nil) selected_matches=\(selected != nil && selected == snapshot.playerPageButtonID) player=\(snapshot.playerButtonID != nil) bars=\(bars.count) toolbar_bars=\(bars.filter { $0.role == "AXToolbar" }.count) group_bars=\(bars.filter { $0.role == "AXGroup" }.count) enabled_open_buttons=\(opens.count)"
        Self.selectionLog.notice("\(summary, privacy: .public)")
        guard let id = snapshot.playerPageButtonID,
              selected == id,
              let button = handles[id], let playerID = snapshot.playerButtonID, let player = handles[playerID] else {
            Self.selectionLog.notice("player_page stage=missing_selection_or_handle")
            throw YouTubeNavigationFailure.notInteractive
        }
        guard let bar = try livePlayerBar(for: player, snapshot: snapshot) else {
            Self.selectionLog.notice("player_page stage=missing_live_player_bar")
            throw YouTubeNavigationFailure.notInteractive
        }
        Self.selectionLog.notice("player_page stage=live_player_bar_found")
        func validateButton() throws {
            try self.verify(snapshot)
            guard YouTubeVisibleResults.isOpenPlayerPageButton(role: self.string(button, kAXRoleAttribute) ?? "",
                    title: self.label(button), enabled: self.bool(button, kAXEnabledAttribute) != false),
                  self.string(player, kAXRoleAttribute) == "AXButton", self.bool(player, kAXEnabledAttribute) != false,
                  ["play", "pause", "play (k)", "pause (k)"].contains(self.label(player).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()),
                  let currentBar = try self.livePlayerBar(for: button, snapshot: snapshot), CFEqual(currentBar, bar),
                  let playerBar = try self.livePlayerBar(for: player, snapshot: snapshot), CFEqual(playerBar, bar) else {
                // In particular, never activate a button that has become the
                // "Close player page" toggle while these checks were running.
                Self.selectionLog.notice("player_page stage=live_control_or_ancestry_changed")
                throw YouTubeNavigationFailure.changed
            }
            try self.verify(snapshot)
            guard YouTubeVisibleResults.isOpenPlayerPageButton(role: self.string(button, kAXRoleAttribute) ?? "",
                    title: self.label(button), enabled: self.bool(button, kAXEnabledAttribute) != false) else {
                Self.selectionLog.notice("player_page stage=final_label_changed")
                throw YouTubeNavigationFailure.changed
            }
            let visible = self.clippedFrame(button, elementID: id, snapshot: snapshot)
            guard !visible.isNull, visible.width.isFinite, visible.height.isFinite,
                  visible.width >= 1, visible.height >= 1 else { throw YouTubeNavigationFailure.notInteractive }
            try self.checkDeadline(snapshot)
        }
        try validateButton()
        var settable = DarwinBoolean(false)
        let availability = AXUIElementIsAttributeSettable(button, kAXFocusedAttribute as CFString, &settable)
        let availabilityLog = "player_page stage=focus_available ax_status=\(availability.rawValue) settable=\(settable.boolValue)"
        Self.selectionLog.notice("\(availabilityLog, privacy: .public)")
        guard availability == .success, settable.boolValue,
              let app = application, let deadline = snapshot.actionDeadline,
              let source = CGEventSource(stateID: .privateState),
              let down = CGEvent(keyboardEventSource: source, virtualKey: 36, keyDown: true),
              let up = CGEvent(keyboardEventSource: source, virtualKey: 36, keyDown: false) else {
            throw YouTubeNavigationFailure.notInteractive
        }
        for event in [down, up] {
            event.flags = []
            event.setIntegerValueField(.keyboardEventAutorepeat, value: 0)
        }
        func exactlyFocused() throws -> Bool {
            try self.checkDeadline(snapshot)
            let focused = self.element(app, kAXFocusedUIElementAttribute)
            try self.checkDeadline(snapshot)
            return focused.map { CFEqual($0, button) } ?? false
        }
        // Chrome can hit-test this button as its entire web area. Do not relax
        // mouse admission: focus the exact verified button and bind one Return
        // pair to that exact focused element instead.
        try YouTubePlayerPageFocus.perform(deadline: deadline, now: { ProcessInfo.processInfo.systemUptime },
            wait: { Thread.sleep(forTimeInterval: $0) }, validate: validateButton, focus: {
                try validateButton()
                let result = AXUIElementSetAttributeValue(button, kAXFocusedAttribute as CFString, kCFBooleanTrue)
                let message = "player_page stage=focus_requested ax_status=\(result.rawValue)"
                Self.selectionLog.notice("\(message, privacy: .public)")
                guard result == .success else { throw YouTubeNavigationFailure.notInteractive }
            }, isFocused: exactlyFocused, pressReturn: {
                try validateButton()
                guard try exactlyFocused() else { throw YouTubeNavigationFailure.changed }
                try self.checkDeadline(snapshot)
                Self.selectionLog.notice("player_page stage=activate method=focused_return")
                // Allocate both keys before focus; always post the matching key
                // up, including if cancellation arrives between these events.
                down.post(tap: .cghidEventTap)
                up.post(tap: .cghidEventTap)
            })
    }
    private func livePlayerBar(for item: AXUIElement, snapshot: YouTubeAXSnapshot) throws -> AXUIElement? {
        var parent = element(item, kAXParentAttribute)
        for _ in 0..<20 {
            try checkDeadline(snapshot)
            guard let current = parent else { return nil }
            if string(current, kAXRoleAttribute) == "AXToolbar",
               label(current).trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "player bar",
               bool(current, kAXEnabledAttribute) != false { return current }
            parent = element(current, kAXParentAttribute)
        }
        try checkDeadline(snapshot)
        return nil
    }
    private func activate(_ snapshot: YouTubeAXSnapshot, item: AXUIElement, elementID: String,
                          minimum: CGSize, diagnostic: Bool = false, shouldActivate: () throws -> Bool) throws {
        try verify(snapshot)
        guard try shouldActivate() else { return }
        let visible = clippedFrame(item, elementID: elementID, snapshot: snapshot)
        if diagnostic {
            let summary = "player_page stage=frame null=\(visible.isNull) finite=\(visible.width.isFinite && visible.height.isFinite) width=\(visible.isNull ? 0 : visible.width) height=\(visible.isNull ? 0 : visible.height)"
            Self.selectionLog.notice("\(summary, privacy: .public)")
        }
        guard !visible.isNull, visible.width >= minimum.width, visible.height >= minimum.height else {
            throw YouTubeNavigationFailure.notInteractive
        }
        let point = CGPoint(x: visible.midX, y: visible.midY)
        guard hitBelongs(to: item, at: point, until: snapshot.actionDeadline ?? 0, diagnostic: diagnostic ? { hit in
            let summary = "player_page stage=hit outcome=\(hit.outcome.rawValue) ax_status=\(hit.status) steps=\(hit.chain.count)"
            Self.selectionLog.notice("\(summary, privacy: .public)")
            if hit.outcome != .matched {
                let sample = self.hitSample(hit, target: item, frontPID: snapshot.identity.pid)
                Self.selectionLog.notice("player_page \(sample, privacy: .public)")
                let chain = self.playerPageHitSample(hit, elementID: elementID, snapshot: snapshot)
                Self.selectionLog.notice("\(chain, privacy: .public)")
            }
        } : nil) else {
            throw YouTubeNavigationFailure.notInteractive
        }
        let actions = actionNames(item)
        if diagnostic { Self.selectionLog.notice("player_page stage=actions press=\(actions.contains("AXPress"), privacy: .public)") }
        try verify(snapshot)
        guard try shouldActivate() else { return }
        if actions.contains("AXPress") {
            Self.selectionLog.notice("activation_method=ax_press")
            try checkDeadline(snapshot)
            // An attempted AXPress may already have taken effect even if it
            // reports failure. Never follow it with a second activation method.
            guard AXUIElementPerformAction(item, kAXPressAction as CFString) == .success else {
                throw YouTubeNavigationFailure.notInteractive
            }
            return
        }
        guard let source = CGEventSource(stateID: .privateState),
              let down = CGEvent(mouseEventSource: source, mouseType: .leftMouseDown, mouseCursorPosition: point, mouseButton: .left),
              let up = CGEvent(mouseEventSource: source, mouseType: .leftMouseUp, mouseCursorPosition: point, mouseButton: .left) else {
            if diagnostic { Self.selectionLog.notice("player_page stage=event_allocation_failed") }
            throw YouTubeNavigationFailure.notInteractive
        }
        for event in [down, up] {
            event.flags = []
            event.setIntegerValueField(.mouseEventClickState, value: 1)
        }
        let freshVisible = clippedFrame(item, elementID: elementID, snapshot: snapshot)
        guard !freshVisible.isNull, freshVisible.width >= minimum.width, freshVisible.height >= minimum.height,
              freshVisible.contains(point), hitBelongs(to: item, at: point, until: snapshot.actionDeadline ?? 0) else {
            if diagnostic { Self.selectionLog.notice("player_page stage=fresh_frame_or_hit_failed") }
            throw YouTubeNavigationFailure.notInteractive
        }
        try verify(snapshot)
        guard try shouldActivate() else { return }
        Self.selectionLog.notice("activation_method=coordinate_click")
        try checkDeadline(snapshot)
        // Both events exist before either is posted. Always release the button,
        // including when cancellation arrives between these two paired events.
        down.post(tap: .cghidEventTap)
        up.post(tap: .cghidEventTap)
    }
    private func clippedFrame(_ item: AXUIElement, elementID: String, snapshot: YouTubeAXSnapshot) -> CGRect {
        var visible = frame(item).intersection(snapshot.viewport)
        let nodes = Dictionary(uniqueKeysWithValues: snapshot.nodes.map { ($0.id, $0) })
        var parent = nodes[elementID]?.parent
        for _ in 0..<45 {
            guard let id = parent, let ancestor = nodes[id] else { break }
            if ["AXScrollArea", "AXScrollView"].contains(ancestor.role), !ancestor.frame.isEmpty {
                guard let handle = handles[id] else { return .null }
                let clipping = frame(handle)
                if !clipping.isEmpty { visible = visible.intersection(clipping) }
            }
            parent = ancestor.parent
        }
        return visible
    }
    func scroll(_ snapshot: YouTubeAXSnapshot, _ direction: String) throws {
        try verify(snapshot)
        guard ["up", "down"].contains(direction), let area = webArea else { throw YouTubeNavigationFailure.wrongPage }
        let point = CGPoint(x: snapshot.viewport.midX, y: snapshot.viewport.midY)
        guard hitBelongs(to: area, at: point, until: snapshot.actionDeadline ?? 0), let event = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1,
            wheel1: direction == "up" ? 520 : -520, wheel2: 0, wheel3: 0) else { throw YouTubeNavigationFailure.notInteractive }
        event.location = point; event.setIntegerValueField(.scrollWheelEventIsContinuous, value: 1)
        try verify(snapshot); event.post(tap: .cghidEventTap)
    }
    private func verify(_ snapshot: YouTubeAXSnapshot) throws {
        try checkDeadline(snapshot)
        try allowed()
        guard snapshot.token == token, let app = application, let window, let area = webArea,
              frontmost().map({ $0.0 == snapshot.identity.bundleID && $0.1 == snapshot.identity.pid }) == true,
              let focused = element(app, kAXFocusedWindowAttribute), CFEqual(focused, window),
              url(area) == snapshot.documentURL, bool(window, kAXMinimizedAttribute) != true else { throw YouTubeNavigationFailure.changed }
        try checkDeadline(snapshot)
    }
    private func checkDeadline(_ snapshot: YouTubeAXSnapshot) throws {
        guard snapshot.actionIsCurrent?() == true else { throw YouTubeNavigationFailure.changed }
        guard !readFailed else { throw YouTubeNavigationFailure.unavailable }
        guard let deadline = snapshot.actionDeadline, ProcessInfo.processInfo.systemUptime < deadline else { throw YouTubeNavigationFailure.timedOut }
    }
    private func allowed() throws {
        guard AXIsProcessTrusted() else { throw YouTubeNavigationFailure.permission }
        guard MacScreenLockState.current() == .unlocked else { throw YouTubeNavigationFailure.wrongApplication }
    }
    private func frontmost() -> (String, Int32, TimeInterval)? {
        let read = { () -> (String, Int32, TimeInterval)? in
            guard let app = NSWorkspace.shared.frontmostApplication, let id = app.bundleIdentifier else { return nil }
            return (id, app.processIdentifier, app.launchDate?.timeIntervalSince1970 ?? 0)
        }
        return Thread.isMainThread ? read() : DispatchQueue.main.sync(execute: read)
    }
    private func hitBelongs(to ancestor: AXUIElement, at point: CGPoint, until deadline: TimeInterval,
                            diagnostic: ((HitDiagnostic) -> Void)? = nil) -> Bool {
        let system = AXUIElementCreateSystemWide(); AXUIElementSetMessagingTimeout(system, 0.08)
        var hit: AXUIElement?
        var chain: [AXUIElement] = []
        let status = AXUIElementCopyElementAtPosition(system, Float(point.x), Float(point.y), &hit)
        func finish(_ outcome: HitOutcome) -> Bool {
            diagnostic?(HitDiagnostic(outcome: outcome, status: status.rawValue, chain: chain))
            return outcome == .matched
        }
        guard status == .success else { return finish(.lookupFailure) }
        for _ in 0..<60 {
            guard ProcessInfo.processInfo.systemUptime < deadline else { return finish(.deadline) }
            guard let current = hit else { return finish(.parentMissing) }
            if diagnostic != nil { chain.append(current) }
            if CFEqual(current, ancestor) { return finish(.matched) }
            hit = element(current, kAXParentAttribute)
        }
        return finish(.depthLimit)
    }
    /// These optional diagnostic reads never use value(), so they cannot set
    /// readFailed or otherwise alter the already completed capture's admission.
    private func hitSample(_ diagnostic: HitDiagnostic, target: AXUIElement, frontPID: Int32) -> String {
        func pid(_ element: AXUIElement?) -> pid_t? {
            guard let element else { return nil }
            var result: pid_t = 0
            return AXUIElementGetPid(element, &result) == .success ? result : nil
        }
        func role(_ element: AXUIElement?) -> String {
            guard let element else { return "unavailable" }
            // Reading the shim application's AXRole downgrades Chrome to partial
            // mode. Its known application reference needs no diagnostic read.
            if let application, CFEqual(element, application) { return "AXApplication" }
            AXUIElementSetMessagingTimeout(element, 0.04)
            defer { AXUIElementSetMessagingTimeout(element, 0.08) }
            var raw: CFTypeRef?
            guard AXUIElementCopyAttributeValue(element, kAXRoleAttribute as CFString, &raw) == .success,
                  let value = raw as? String else { return "unavailable" }
            let allowed = ["AXApplication", "AXWindow", "AXWebArea", "AXLink", "AXButton", "AXStaticText", "AXGroup", "AXScrollArea", "AXScrollView", "AXToolbar", "AXUnknown"]
            return allowed.contains(value) ? value : "other"
        }
        func equal(_ first: pid_t?, _ second: pid_t?) -> String {
            guard let first, let second else { return "unavailable" }
            return first == second ? "true" : "false"
        }
        let targetPID = pid(target), firstPID = pid(diagnostic.chain.first)
        let chainPIDs = diagnostic.chain.compactMap { pid($0) }
        let includesTarget = targetPID.map { chainPIDs.contains($0) ? "true" : "false" } ?? "unavailable"
        return "hit_sample outcome=\(diagnostic.outcome.rawValue) ax_status=\(diagnostic.status) chain_steps=\(diagnostic.chain.count) first_role=\(role(diagnostic.chain.first)) last_role=\(role(diagnostic.chain.last)) target_pid_equals_front=\(equal(targetPID, frontPID)) first_pid_equals_target=\(equal(firstPID, targetPID)) chain_contains_target_pid=\(includesTarget)"
    }
    /// Failure-only metadata from the existing capture: no labels, page content,
    /// identifiers, or additional Accessibility reads are exposed by this log.
    private func playerPageHitSample(_ diagnostic: HitDiagnostic, elementID: String, snapshot: YouTubeAXSnapshot) -> String {
        let byID = Dictionary(uniqueKeysWithValues: snapshot.nodes.map { ($0.id, $0) })
        let target = byID[elementID]
        let parent = target?.parent.flatMap { handles[$0] }
        func contains(_ element: AXUIElement?) -> Bool {
            element.map { candidate in diagnostic.chain.contains { CFEqual($0, candidate) } } ?? false
        }
        let roles = Set(["AXWebArea", "AXLink", "AXButton", "AXStaticText", "AXGroup", "AXScrollArea", "AXScrollView", "AXToolbar", "AXUnknown"])
        let chain = diagnostic.chain.prefix(12).map { element -> String in
            if let window, CFEqual(element, window) { return "window" }
            if let application, CFEqual(element, application) { return "application" }
            guard let entry = handles.first(where: { CFEqual($0.value, element) }), let node = byID[entry.key] else { return "unmapped" }
            let role = roles.contains(node.role) ? node.role : "other"
            let openLabel = node.title.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "open player page"
            let finite = !node.frame.isNull && [node.frame.minX, node.frame.minY, node.frame.width, node.frame.height].allSatisfy(\.isFinite)
            let sameFrame = target.map { finite && node.frame == $0.frame } ?? false
            let containsTarget = target.map { finite && !$0.frame.isNull && node.frame.contains($0.frame) } ?? false
            return "\(role):open=\(openLabel):same_frame=\(sameFrame):contains_target=\(containsTarget):w=\(finite ? node.frame.width : 0):h=\(finite ? node.frame.height : 0)"
        }.joined(separator: ";")
        return "player_page stage=hit_chain parent=\(contains(parent)) window=\(contains(window)) web_area=\(contains(webArea)) chain=\(chain)"
    }
    private func value(_ item: AXUIElement, _ name: String) -> CFTypeRef? {
        var result: CFTypeRef?
        let error = AXUIElementCopyAttributeValue(item, name as CFString, &result)
        guard error == .success else {
            if ![AXError.attributeUnsupported, .noValue, .notImplemented].contains(error) {
                readFailed = true
                let allowed = ["AXRole", "AXEnhancedUserInterface", "AXFocusedWindow", "AXFocusedUIElement", "AXFocused", "AXMinimized", "AXURL", "AXChildren", "AXEnabled", "AXHidden", "AXTitle", "AXValue", "AXDescription", "AXPosition", "AXSize", "AXParent", "AXLoaded", "AXBusy"]
                let attribute = allowed.contains(name) ? name : "other"
                let message = "ax_read_failure attribute=\(attribute) ax_status=\(error.rawValue)"
                Self.selectionLog.notice("\(message, privacy: .public)")
            }
            return nil
        }
        return result
    }
    private func element(_ item: AXUIElement, _ name: String) -> AXUIElement? {
        guard let result = value(item, name), CFGetTypeID(result) == AXUIElementGetTypeID() else { return nil }
        return unsafeBitCast(result, to: AXUIElement.self)
    }
    private func children(_ item: AXUIElement) -> [AXUIElement] { value(item, kAXChildrenAttribute) as? [AXUIElement] ?? [] }
    private func string(_ item: AXUIElement, _ name: String) -> String? { value(item, name) as? String }
    private func label(_ item: AXUIElement) -> String {
        for name in [kAXTitleAttribute, kAXValueAttribute, kAXDescriptionAttribute] {
            if let text = string(item, name), !text.isEmpty { return text }
        }
        return ""
    }
    private func bool(_ item: AXUIElement, _ name: String) -> Bool? { value(item, name) as? Bool }
    private func url(_ item: AXUIElement) -> URL? {
        if let result = value(item, kAXURLAttribute) as? URL { return result }
        return string(item, kAXURLAttribute).flatMap(URL.init(string:))
    }
    private func frame(_ item: AXUIElement) -> CGRect {
        var point = CGPoint.zero, size = CGSize.zero
        guard let p = value(item, kAXPositionAttribute), CFGetTypeID(p) == AXValueGetTypeID(),
              let s = value(item, kAXSizeAttribute), CFGetTypeID(s) == AXValueGetTypeID(),
              AXValueGetValue(unsafeBitCast(p, to: AXValue.self), .cgPoint, &point),
              AXValueGetValue(unsafeBitCast(s, to: AXValue.self), .cgSize, &size) else { return .zero }
        return CGRect(origin: point, size: size)
    }
    private func actionNames(_ item: AXUIElement) -> Set<String> {
        var names: CFArray?
        let error = AXUIElementCopyActionNames(item, &names)
        guard error == .success else {
            if ![AXError.actionUnsupported, .attributeUnsupported, .noValue, .notImplemented].contains(error) { readFailed = true }
            return []
        }
        return Set(names as? [String] ?? [])
    }
    private func registeredService(bundle: String) -> YouTubeService? {
        for service in [YouTubeService.video, .music] {
            let target = YouTubeMediaTarget(application: service.application, url: URL(string: service.origin + service.searchPath + "?q=identity")!, origin: service.origin)
            if let app = try? YouTubeWebAppLauncher.discover(target, roots: YouTubeWebAppLauncher.applicationRoots()),
               bundle == "com.google.Chrome.app.\(app.appID)" { return service }
        }
        return nil
    }
}
