import Foundation

struct YouTubePlaybackWindow: Equatable {
    let id: String
    let isFocused: Bool
    let documentURL: URL?
    var navigationIdentity: YouTubeWindowIdentity? = nil
}
struct YouTubeWindowSnapshot {
    let windows: [YouTubePlaybackWindow]
    let applicationRunning: Bool
}

/// A single replacement boundary shared by direct media links and voice searches.
final class YouTubePlaybackRouter {
    typealias Application = YouTubeWebAppLauncher.InstalledApplication
    typealias Snapshot = (Application, YouTubeMediaTarget, TimeInterval) throws -> YouTubeWindowSnapshot
    typealias Prepare = (Application, YouTubeMediaTarget, TimeInterval, () -> Bool) throws -> Void
    typealias Close = (String, TimeInterval, () -> Bool) throws -> Void
    typealias IsClosed = (String, TimeInterval) throws -> Bool
    typealias Launch = (YouTubeMediaTarget, Application, TimeInterval) throws -> Void
    typealias NavigateSearch = (String, YouTubeMediaTarget, TimeInterval, () -> Bool) throws -> Void
    typealias NavigateDirect = (String, Application, YouTubeMediaTarget, TimeInterval, () -> Bool) throws -> Void
    typealias BeforeDirectLaunch = (Application, YouTubeMediaTarget, TimeInterval, () -> Bool) throws -> Void
    enum TraceStage: String {
        case entry, closeRequested = "close_requested", closeReturned = "close_returned", closeConfirmed = "close_confirmed"
        case navigationRequested = "navigation_requested"
        case prelaunchRecheck = "prelaunch_recheck", launchRequested = "launch_requested"
        case launchReturned = "launch_returned", windowReady = "window_ready"
    }
    enum TraceFailure: String {
        case canceled, timedOut = "timed_out", ambiguous, unavailable, closeUnconfirmed = "close_unconfirmed"
        case launchUncertain = "launch_uncertain", permission, wrongApplication = "wrong_application"
        case wrongPage = "wrong_page", noResults = "no_results", ordinal, changed, notInteractive = "not_interactive"
        case processFailed = "process_failed", processTimedOut = "process_timed_out", bridgeRequired = "bridge_required", unexpected
    }
    struct TraceEvent {
        let stage: TraceStage
        let failure: TraceFailure?
        let cause: TraceFailure?
        let elapsedMilliseconds: Int
        let remainingMilliseconds: Int
        let windowCount: Int?
    }
    enum Failure: Error, LocalizedError, Equatable {
        case canceled, timedOut, ambiguous, unavailable, closeUnconfirmed, launchUncertain, bridgeRequired
        var errorDescription: String? {
            switch self {
            case .canceled: return "YouTube control was canceled."
            case .timedOut: return "YouTube did not finish opening in time. No automatic retry was sent."
            case .ambiguous: return "Choose one installed YouTube window in the intended Chrome profile, then try again."
            case .unavailable: return "The installed YouTube window could not be verified. No replacement was opened."
            case .closeUnconfirmed: return "The previous YouTube window could not be confirmed closed. No replacement was opened."
            case .launchUncertain: return "The YouTube launch outcome is unknown. Wait for the requested page, or close the app and restart the receiver before trying again."
            case .bridgeRequired: return "Connect the Remote Mac YouTube Music Chrome extension before opening a song in the installed app."
            }
        }
    }
    private let snapshot: Snapshot
    private let prepare: Prepare?
    private let close: Close
    private let isClosed: IsClosed
    private let launch: Launch
    private let navigateSearch: NavigateSearch?
    private let navigateDirect: NavigateDirect?
    private let beforeDirectLaunch: BeforeDirectLaunch?
    private let now: () -> TimeInterval
    private let wait: (TimeInterval) -> Void
    private let trace: (TraceEvent) -> Void
    private let lock = NSLock()
    private struct Key: Hashable {
        let appID: String, directory: String, profile: String, bundle: String, origin: String
        init(_ app: Application, _ target: YouTubeMediaTarget) {
            appID = app.appID; directory = app.userDataDirectory.resolvingSymlinksInPath().path
            profile = app.profile; bundle = app.bundleURL.resolvingSymlinksInPath().path; origin = target.origin
        }
    }
    private final class Pending {
        let baseline: Set<String>
        let target: YouTubeMediaTarget
        init(baseline: Set<String>, target: YouTubeMediaTarget) { self.baseline = baseline; self.target = target }
    }
    private var bindings: [Key: String] = [:]
    // No timeout eviction: an unobserved launch can still have reached Chrome.
    private var pending: [Key: Pending] = [:]
    init(snapshot: @escaping Snapshot, close: @escaping Close, isClosed: @escaping IsClosed,
         launch: @escaping Launch, now: @escaping () -> TimeInterval, wait: @escaping (TimeInterval) -> Void,
         prepare: Prepare? = nil,
         navigateSearch: NavigateSearch? = nil,
         navigateDirect: NavigateDirect? = nil, beforeDirectLaunch: BeforeDirectLaunch? = nil,
         trace: @escaping (TraceEvent) -> Void = { _ in }) {
        self.snapshot = snapshot; self.prepare = prepare; self.close = close; self.isClosed = isClosed
        self.launch = launch; self.navigateSearch = navigateSearch; self.now = now; self.wait = wait; self.trace = trace
        self.navigateDirect = navigateDirect; self.beforeDirectLaunch = beforeDirectLaunch
    }
    @discardableResult
    func route(target: YouTubeMediaTarget, app: Application, deadline: TimeInterval, isCurrent: () -> Bool) throws -> YouTubePlaybackWindow {
        lock.lock(); defer { lock.unlock() }
        let until = min(deadline, now() + 12)
        let started = now()
        var stage = TraceStage.entry
        var cause: TraceFailure?
        var observedWindowCount: Int?
        func milliseconds(_ duration: TimeInterval) -> Int {
            guard duration.isFinite else { return 0 }
            return Int(min(2_147_483_647, max(0, duration * 1_000)))
        }
        func emit(_ failure: TraceFailure? = nil) {
            trace(TraceEvent(stage: stage, failure: failure, cause: failure == nil ? nil : cause,
                elapsedMilliseconds: milliseconds(now() - started), remainingMilliseconds: milliseconds(until - now()),
                windowCount: observedWindowCount))
        }
        func phase(_ next: TraceStage, windows: Int? = nil) {
            stage = next; observedWindowCount = windows; cause = nil; emit()
        }
        phase(.entry)
        let key = Key(app, target)
        let directMusic = target.origin == "https://music.youtube.com" && !target.isSearch
        func check() throws {
            guard isCurrent() else { throw Failure.canceled }
            guard until.isFinite, now() < until else { throw Failure.timedOut }
        }
        func observe() throws -> YouTubeWindowSnapshot {
            try check()
            let result: YouTubeWindowSnapshot
            do { result = try snapshot(app, target, until) }
            catch let error as YouTubeNavigationFailure { try check(); throw error }
            catch { try check(); throw Failure.unavailable }
            try check()
            guard Set(result.windows.map(\.id)).count == result.windows.count,
                  result.windows.allSatisfy({ !$0.id.isEmpty }),
                  result.applicationRunning || result.windows.isEmpty else { throw Failure.unavailable }
            observedWindowCount = result.windows.count
            return result
        }
        func pause() throws { try check(); wait(min(0.1, max(0, until - now()))); try check() }
        func retryRead<T>(_ read: () throws -> T) throws -> T {
            while true {
                try check()
                do {
                    let value = try read()
                    try check()
                    return value
                } catch let failure as YouTubeNavigationFailure where failure == .unavailable || failure == .changed {
                    try pause()
                } catch Failure.unavailable {
                    try pause()
                }
            }
        }
        do {
        try check()
        if directMusic && (navigateDirect == nil || beforeDirectLaunch == nil) { throw Failure.bridgeRequired }
        try prepare?(app, target, until, isCurrent)
        try check()
        var state = try retryRead { try observe() }
        if let unresolved = pending[key] {
            switch reconcile(unresolved, key: key, snapshot: state) {
            case .adopted(_): break
            case .waiting: throw Failure.launchUncertain
            }
        }
        // A live shim can temporarily return an empty AX inventory even while
        // its bound window remains open. Keep the binding and retry only reads;
        // this admission check does not apply after our own confirmed close.
        while bindings[key] != nil && state.applicationRunning && state.windows.isEmpty {
            try pause()
            state = try retryRead { try observe() }
        }
        let owned = bindings[key].flatMap { id in state.windows.first { $0.id == id } }
        // Keep opaque windows in the inventory. An owned window losing its
        // verified page must never cause us to close a different window.
        if let owned, !sameOrigin(owned.documentURL, target.origin) { throw Failure.unavailable }
        let eligible = state.windows.filter { sameOrigin($0.documentURL, target.origin) }
        // App shims can represent several Chrome profiles. Only a window already
        // bound under single-profile registration may bypass this restriction.
        guard owned != nil || Set(app.registeredProfiles) == Set([app.profile]) else { throw Failure.ambiguous }
        let selected: YouTubePlaybackWindow?
        if let owned { selected = owned }
        else if state.windows.isEmpty { selected = nil }
        else {
            guard !eligible.isEmpty else { throw Failure.unavailable }
            let focused = eligible.filter(\.isFocused)
            if focused.count == 1 { selected = focused[0] }
            else if eligible.count == 1 { selected = eligible[0] }
            else { throw Failure.ambiguous }
        }
        if let selected, directMusic {
            guard let navigateDirect else { throw Failure.bridgeRequired }
            try check()
            if bindings[key] == nil && bindings.count >= 16, let oldest = bindings.keys.first {
                bindings.removeValue(forKey: oldest)
            }
            bindings[key] = selected.id
            phase(.navigationRequested, windows: state.windows.count)
            try check()
            // A failed or uncertain bridge request must never become a close or
            // launch fallback. Only this same native window may confirm success.
            try navigateDirect(selected.id, app, target, until, isCurrent)
            while true {
                state = try retryRead { try observe() }
                if let navigated = state.windows.first(where: { $0.id == selected.id }),
                   matches(navigated.documentURL, target: target) {
                    phase(.windowReady, windows: state.windows.count)
                    return navigated
                }
                try pause()
            }
        }
        if let selected, target.isSearch, let navigateSearch {
            // Keep the exact selected window bound even when submission or its
            // result is uncertain. Never recover by closing or opening a window.
            try check()
            if bindings[key] == nil && bindings.count >= 16, let oldest = bindings.keys.first {
                bindings.removeValue(forKey: oldest)
            }
            bindings[key] = selected.id
            phase(.navigationRequested, windows: state.windows.count)
            try check()
            try navigateSearch(selected.id, target, until, isCurrent)
            while true {
                state = try retryRead { try observe() }
                if let navigated = state.windows.first(where: { $0.id == selected.id }),
                   matches(navigated.documentURL, target: target) {
                    phase(.windowReady, windows: state.windows.count)
                    return navigated
                }
                try pause()
            }
        }
        var expected = Set(state.windows.map(\.id))
        if let selected {
            try check()
            phase(.closeRequested, windows: state.windows.count)
            do {
                try close(selected.id, until, isCurrent)
                phase(.closeReturned)
                while true {
                    let closed = try retryRead { try isClosed(selected.id, until) }
                    if closed { break }
                    try pause()
                }
            } catch {
                cause = Self.traceFailure(error)
                if !isCurrent() { throw Failure.canceled }
                if let failure = error as? YouTubeNavigationFailure, failure == .permission || failure == .wrongApplication { throw failure }
                throw Failure.closeUnconfirmed
            }
            phase(.closeConfirmed)
            bindings.removeValue(forKey: key)
            expected.remove(selected.id)
        }
        // Recheck even after definite absence: another window may have appeared
        // while closing or discovering the app. Existing windows may disappear,
        // but any newly appearing ID blocks launch, including opaque windows.
        phase(.prelaunchRecheck)
        state = try retryRead { try observe() }
        let baseline = Set(state.windows.map(\.id))
        guard baseline.isSubset(of: expected) else { throw Failure.unavailable }
        guard pending[key] != nil || pending.count < 16 else { throw Failure.unavailable }
        if directMusic {
            guard let beforeDirectLaunch else { throw Failure.bridgeRequired }
            try check()
            try beforeDirectLaunch(app, target, until, isCurrent)
            try check()
            // The bridge handshake can await a reconnect. Recheck native
            // absence after it, before recording or sending a first launch.
            state = try retryRead { try observe() }
            guard Set(state.windows.map(\.id)).isSubset(of: baseline) else { throw Failure.unavailable }
        }
        try check()
        let launched = Pending(baseline: baseline, target: target)
        pending[key] = launched
        phase(.launchRequested, windows: state.windows.count)
        do {
            try launch(target, app, min(10, until - now()))
        } catch {
            cause = Self.traceFailure(error)
            // A launch error cannot prove that Chrome did not receive the URL.
            throw Failure.launchUncertain
        }
        phase(.launchReturned)
        do {
            while true {
                state = try retryRead { try observe() }
                switch reconcile(launched, key: key, snapshot: state) {
                case .adopted(let window): phase(.windowReady, windows: state.windows.count); return window
                case .waiting: try pause()
                }
            }
        } catch {
            cause = Self.traceFailure(error)
            // Keep unresolved state across cancellation, failed AX reads and
            // timeout. A later explicit request may reconcile, never replay it.
            if !isCurrent() { throw Failure.canceled }
            if let failure = error as? YouTubeNavigationFailure, failure == .permission || failure == .wrongApplication { throw failure }
            throw Failure.launchUncertain
        }
        } catch {
            emit(Self.traceFailure(error)); throw error
        }
    }
    private static func traceFailure(_ error: Error) -> TraceFailure {
        if let failure = error as? Failure {
            switch failure {
            case .canceled: return .canceled
            case .timedOut: return .timedOut
            case .ambiguous: return .ambiguous
            case .unavailable: return .unavailable
            case .closeUnconfirmed: return .closeUnconfirmed
            case .launchUncertain: return .launchUncertain
            case .bridgeRequired: return .bridgeRequired
            }
        }
        if let failure = error as? YouTubeNavigationFailure {
            switch failure {
            case .permission: return .permission
            case .wrongApplication: return .wrongApplication
            case .wrongPage: return .wrongPage
            case .unavailable: return .unavailable
            case .noResults: return .noResults
            case .ordinal: return .ordinal
            case .changed: return .changed
            case .notInteractive: return .notInteractive
            case .timedOut: return .timedOut
            }
        }
        if let failure = error as? YouTubeWebAppLauncher.Failure {
            if failure == .launchTimedOut { return .processTimedOut }
            if failure == .launchFailed { return .processFailed }
        }
        return .unexpected
    }
    private enum Resolution { case adopted(YouTubePlaybackWindow), waiting }
    private func reconcile(_ launch: Pending, key: Key, snapshot: YouTubeWindowSnapshot) -> Resolution {
        // The old app shim can exit while Chrome still holds a queued new URL.
        // Generic process absence cannot prove that this handoff will not arrive.
        // Baselines retain opaque IDs: an existing unverified window becoming
        // readable is not proof that this launch created a replacement.
        let fresh = snapshot.windows.filter {
            !launch.baseline.contains($0.id) && matches($0.documentURL, target: launch.target)
        }
        // Chrome may restore other media pages when its app starts. The exact
        // requested query/media ID identifies our replacement among those pages.
        guard fresh.count == 1 else { return .waiting }
        if bindings[key] == nil && bindings.count >= 16, let oldest = bindings.keys.first { bindings.removeValue(forKey: oldest) }
        bindings[key] = fresh[0].id; pending.removeValue(forKey: key)
        return .adopted(fresh[0])
    }
    private func sameOrigin(_ url: URL?, _ origin: String) -> Bool {
        guard let url, let expected = URL(string: origin), url.scheme?.lowercased() == "https", url.user == nil, url.password == nil,
              url.port == nil || url.port == 443 else { return false }
        return url.host?.lowercased() == expected.host?.lowercased()
    }
    private func matches(_ url: URL?, target: YouTubeMediaTarget) -> Bool {
        guard let url, sameOrigin(url, target.origin), var actual = URLComponents(url: url, resolvingAgainstBaseURL: false),
              var desired = URLComponents(url: target.url, resolvingAgainstBaseURL: false) else { return false }
        // YouTube form-decodes '+', while URLComponents normally leaves it literal.
        actual.percentEncodedQuery = actual.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%20")
        desired.percentEncodedQuery = desired.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%20")
        func value(_ components: URLComponents, _ name: String) -> String? {
            let entries = (components.queryItems ?? []).filter { $0.name == name }
            return entries.count == 1 ? entries[0].value : nil
        }
        if target.isSearch {
            let key = target.origin == "https://music.youtube.com" ? "q" : "search_query"
            guard actual.path == desired.path, let query = value(desired, key) else { return false }
            return value(actual, key) == query
        }
        guard actual.path == "/watch", let canonical = try? YouTubeMediaTarget.resolve(url),
              let media = URLComponents(url: canonical.url, resolvingAgainstBaseURL: false) else { return false }
        return ["v", "list"].allSatisfy { name in
            guard let requested = value(desired, name) else { return true }
            return value(media, name) == requested
        }
    }
}
