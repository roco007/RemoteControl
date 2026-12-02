import Foundation
import OSLog

/// Bounded navigation. Every press uses a fresh scoped snapshot and is issued only once.
final class YouTubeNavigationController {
    private static let selectionLog = Logger(subsystem: "com.remotemac.receiver", category: "youtube_selection")
    private static let resolvedMusicUnconfirmed = "Playback was requested, but YouTube did not confirm the requested media on its player page. No automatic retry was sent."
    typealias Completion = (Bool, String?) -> Void
    typealias LaunchCompletion = (Bool, String?, YouTubeWindowIdentity?) -> Void
    typealias GuardedLaunch = (YouTubeMediaTarget, TimeInterval, @escaping () -> Bool, @escaping LaunchCompletion) -> Void
    typealias ResolveMusic = (String, TimeInterval, @escaping () -> Bool, @escaping (Result<YouTubeMusicSelection, Error>) -> Void) -> () -> Void
    typealias BackgroundMusic = (YouTubeMusicSelection, TimeInterval, @escaping () -> Bool, @escaping (Result<MusicPlaybackConfirmation, Error>) -> Void) -> Void
    private final class Operation {
        let token = UUID(); let completion: Completion; let deadline: TimeInterval; let generation: UInt64
        var window: YouTubeWindowIdentity?
        var stable: String?; var stableSince: TimeInterval = 0
        var playPressed = false; var reachedWatchPage = false
        var searchDocument: URL?
        var resolvedMusic: YouTubeMusicSelection?
        var cancelResolver: (() -> Void)?
        var resolutionFinished = false; var launchFinished = false; var resolvedNavigationRequested = false
        var resultPressAttempted = false
        init(deadline: TimeInterval, generation: UInt64, completion: @escaping Completion) {
            self.deadline = deadline; self.generation = generation; self.completion = completion
        }
    }
    private let launch: GuardedLaunch
    private let resolveMusic: ResolveMusic?
    private let backgroundMusic: BackgroundMusic?
    private let resolveVideo: ResolveMusic?
    private let backgroundVideo: BackgroundMusic?
    private let capture: () throws -> YouTubeAXSnapshot
    private let press: (YouTubeAXSnapshot, YouTubeVisibleResult) throws -> Void
    private let pressPlay: (YouTubeAXSnapshot) throws -> Void
    private let scroll: (YouTubeAXSnapshot, String) throws -> Void
    private let now: () -> TimeInterval
    private let schedule: (TimeInterval, @escaping () -> Void) -> Void
    private var active: Operation?
    private let cancellationLock = NSLock()
    private var generation: UInt64 = 0
    private func currentGeneration() -> UInt64 {
        cancellationLock.lock(); defer { cancellationLock.unlock() }; return generation
    }
    init(launch: @escaping (YouTubeMediaTarget, @escaping Completion) -> Void,
         guardedLaunch: GuardedLaunch? = nil,
         resolveMusic: ResolveMusic? = nil,
         backgroundMusic: BackgroundMusic? = nil,
         resolveVideo: ResolveMusic? = nil,
         backgroundVideo: BackgroundMusic? = nil,
         capture: @escaping () throws -> YouTubeAXSnapshot,
         press: @escaping (YouTubeAXSnapshot, YouTubeVisibleResult) throws -> Void,
         pressPlay: @escaping (YouTubeAXSnapshot) throws -> Void,
         scroll: @escaping (YouTubeAXSnapshot, String) throws -> Void,
         now: @escaping () -> TimeInterval, schedule: @escaping (TimeInterval, @escaping () -> Void) -> Void) {
        self.launch = guardedLaunch ?? { target, _, isCurrent, completion in
            guard isCurrent() else { completion(false, "YouTube control was canceled.", nil); return }
            launch(target) { ok, message in completion(ok, message, nil) }
        }
        self.capture = capture; self.press = press; self.pressPlay = pressPlay
        self.resolveMusic = resolveMusic
        self.backgroundMusic = backgroundMusic
        self.resolveVideo = resolveVideo; self.backgroundVideo = backgroundVideo
        self.scroll = scroll; self.now = now; self.schedule = schedule
    }
    static let shared: YouTubeNavigationController = {
        let queue = DispatchQueue(label: "com.remotemac.youtube.accessibility", qos: .userInitiated)
        let adapter = YouTubeAccessibilityAdapter()
        return YouTubeNavigationController(launch: YouTubeWebAppLauncher.open,
            guardedLaunch: { target, deadline, isCurrent, completion in
                YouTubeWebAppLauncher.open(target, deadline: deadline, isCurrent: isCurrent, completion: completion)
            },
            resolveMusic: YouTubeMusicResolver.shared.resolve,
            backgroundMusic: YouTubeWebAppLauncher.playMusicInBackground,
            resolveVideo: YouTubeVideoResolver.shared.resolve,
            backgroundVideo: YouTubeWebAppLauncher.playVideoInBackground,
            capture: adapter.capture, press: adapter.press, pressPlay: adapter.pressPlay, scroll: adapter.scroll,
            now: { ProcessInfo.processInfo.systemUptime },
            schedule: { delay, next in queue.asyncAfter(deadline: .now() + delay, execute: next) })
    }()
    func perform(_ command: YouTubeNavigationCommand, completion: @escaping Completion) {
        let requestedGeneration = currentGeneration()
        schedule(0) { [self] in
            guard requestedGeneration == currentGeneration() else { completion(false, "YouTube control was canceled."); return }
            guard active == nil else { completion(false, "Another YouTube action is still running."); return }
            let operation = Operation(deadline: now() + 25, generation: requestedGeneration, completion: completion); active = operation
            switch command {
            case .search(let target), .searchAndPlay(let target):
                let autoplay: Bool
                if case .searchAndPlay = command { autoplay = true } else { autoplay = false }
                if autoplay, target.origin == YouTubeService.music.origin, let resolveMusic {
                    resolveAndPlay(target, service: .music, using: resolveMusic, background: backgroundMusic, operation: operation)
                } else if autoplay, target.origin == YouTubeService.video.origin, let resolveVideo {
                    resolveAndPlay(target, service: .video, using: resolveVideo, background: backgroundVideo, operation: operation)
                } else { beginNavigation(target, autoplay: autoplay, operation: operation) }
            case .playVisible(let ordinal):
                do { try select(ordinal, snapshot: capture(), operation: operation) }
                catch { fail(operation, error) }
            case .scroll(let direction):
                guard ["up", "down"].contains(direction) else { fail(operation, YouTubeNavigationFailure.wrongPage); return }
                do {
                    var snapshot = try capture(); try requireCurrent(operation)
                    _ = try YouTubeVisibleResults.candidates(in: snapshot)
                    snapshot.actionDeadline = operation.deadline; try requireCurrent(operation)
                    snapshot.actionIsCurrent = { [weak self] in self?.current(operation) == true }
                    try scroll(snapshot, direction)
                    schedule(0.4) { [self] in
                        guard current(operation) else { return }
                        do {
                            let fresh = try capture()
                            try requireCurrent(operation)
                            guard fresh.identity == snapshot.identity && fresh.documentURL == snapshot.documentURL else { throw YouTubeNavigationFailure.changed }
                            finish(operation, true, "Scrolled \(direction) in \(snapshot.service.application). Result numbers follow the current visible results.")
                        } catch { fail(operation, error) }
                    }
                } catch { fail(operation, error) }
            }
        }
    }
    func cancel() {
        cancellationLock.lock(); generation &+= 1; cancellationLock.unlock()
        schedule(0) { [self] in
            if let operation = active, operation.generation != currentGeneration() { finish(operation, false, "YouTube control was canceled.") }
        }
    }
    private func current(_ operation: Operation) -> Bool { active?.token == operation.token && operation.generation == currentGeneration() }
    private func requireCurrent(_ operation: Operation) throws {
        guard current(operation) else { throw YouTubeNavigationFailure.changed }
        guard now() < operation.deadline else { throw YouTubeNavigationFailure.timedOut }
    }
    private func finish(_ operation: Operation, _ ok: Bool, _ message: String) {
        guard active?.token == operation.token else { return }
        Self.selectionLog.notice("navigation_finished success=\(ok)")
        active = nil
        let cancelResolver = operation.cancelResolver; operation.cancelResolver = nil
        cancelResolver?()
        operation.completion(ok, message)
    }
    private func fail(_ operation: Operation, _ error: Error) {
        let kind = (error as? YouTubeNavigationFailure).map { String(describing: $0) } ?? "other"
        Self.selectionLog.notice("navigation_failed kind=\(kind, privacy: .public)")
        if operation.resolvedMusic != nil && operation.resolvedNavigationRequested {
            finish(operation, false, Self.resolvedMusicUnconfirmed)
            return
        }
        finish(operation, false, (error as? YouTubeNavigationFailure)?.localizedDescription
            ?? (error as? YouTubeMusicResolver.Failure)?.localizedDescription
            ?? (error as? YouTubeVideoResolver.Failure)?.localizedDescription
            ?? "YouTube control could not finish. No automatic retry was sent.")
    }
    private func beginNavigation(_ target: YouTubeMediaTarget, autoplay: Bool, operation: Operation) {
        do { try requireCurrent(operation) } catch { fail(operation, error); return }
        if operation.resolvedMusic != nil { operation.resolvedNavigationRequested = true }
        launch(target, operation.deadline, { [weak self] in
            guard let self else { return false }
            return operation.generation == self.currentGeneration() && self.now() < operation.deadline
        }) { [self] ok, message, window in schedule(0) { [self] in
            guard current(operation), !operation.launchFinished else { return }
            operation.launchFinished = true
            do {
                try requireCurrent(operation)
                guard ok else { finish(operation, false, message ?? "Could not open the installed YouTube app."); return }
                guard operation.resolvedMusic == nil || window != nil else { throw YouTubeNavigationFailure.unavailable }
                operation.window = window
                if let track = operation.resolvedMusic {
                    waitForResolvedMusic(track, operation: operation, until: min(operation.deadline, now() + 5))
                } else { waitForSearch(target, autoplay: autoplay, operation: operation) }
            } catch { fail(operation, error) }
        } }
    }
    private func resolveAndPlay(_ target: YouTubeMediaTarget, service: YouTubeService, using resolver: ResolveMusic,
                                background: BackgroundMusic?, operation: Operation) {
        do {
            try requireCurrent(operation)
            guard let canonical = try YouTubeMediaTarget.resolve(target.url), canonical.isSearch,
                  canonical.origin == service.origin, canonical.application == service.application,
                  var components = URLComponents(url: canonical.url, resolvingAgainstBaseURL: false) else {
                throw YouTubeNavigationFailure.wrongPage
            }
            components.percentEncodedQuery = components.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%20")
            let values = (components.queryItems ?? []).filter { $0.name == (service == .music ? "q" : "search_query") }
            guard values.count == 1, let query = values.first?.value else { throw YouTubeNavigationFailure.wrongPage }
            schedule(max(0, operation.deadline - now())) { [self] in
                guard current(operation) else { return }
                fail(operation, YouTubeNavigationFailure.timedOut)
            }
            let cancelResolver = resolver(query, operation.deadline, { [weak self] in
                guard let self else { return false }
                return operation.generation == self.currentGeneration() && self.now() < operation.deadline
            }) { [self] result in schedule(0) { [self] in
                guard current(operation), !operation.resolutionFinished else { return }
                operation.resolutionFinished = true
                do {
                    try requireCurrent(operation)
                    let track = try result.get()
                    guard track.isValid, track.service == service, track.isPlaylist == YouTubeMusicResolver.requestsPlaylist(query) else {
                        throw YouTubeNavigationFailure.noResults
                    }
                    // Route the selected playable endpoint, preserving playlist
                    // identity instead of substituting a nearby song result.
                    let watchTarget = YouTubeMediaTarget(application: service.application,
                        url: track.watchURL, origin: service.origin)
                    operation.resolvedMusic = track
                    if let background { beginBackgroundMusic(track, using: background, operation: operation) }
                    else {
                        guard service == .music, !track.isPlaylist else { throw YouTubeNavigationFailure.unavailable }
                        beginNavigation(watchTarget, autoplay: true, operation: operation)
                    }
                } catch { fail(operation, error) }
            } }
            // Also covers a synchronous injected callback finishing the operation.
            if current(operation) { operation.cancelResolver = cancelResolver }
            else { cancelResolver() }
        } catch { fail(operation, error) }
    }
    private func beginBackgroundMusic(_ track: YouTubeMusicSelection, using play: BackgroundMusic, operation: Operation) {
        do { try requireCurrent(operation) } catch { fail(operation, error); return }
        operation.resolvedNavigationRequested = true
        play(track, operation.deadline, { [weak self] in
            guard let self else { return false }
            return operation.generation == self.currentGeneration() && self.now() < operation.deadline
        }) { [self] result in schedule(0) { [self] in
            guard current(operation), !operation.launchFinished else { return }
            operation.launchFinished = true
            do {
                try requireCurrent(operation)
                let confirmed = try result.get()
                let matched: Bool
                switch track.target {
                case .track(let id): matched = confirmed.videoID == id
                case .playlist(let id): matched = confirmed.playlistID == id && MusicBridgeWire.matches(confirmed.videoID, #"^[A-Za-z0-9_-]{11}\z"#)
                case .playlistStartingAt(let playlistID, let videoID): matched = confirmed.playlistID == playlistID && confirmed.videoID == videoID
                }
                guard confirmed.service == track.service, confirmed.tabID >= 0, confirmed.windowID >= 0, matched else {
                    throw YouTubeMusicBackgroundPlayback.Failure.changed
                }
                finish(operation, true, "Playing \(track.title) in \(track.service.application).")
            } catch {
                let message = (error as? YouTubeMusicTabBridge.Failure)?.localizedDescription
                    ?? (error as? YouTubeMusicBackgroundPlayback.Failure)?.localizedDescription
                    ?? Self.resolvedMusicUnconfirmed
                finish(operation, false, message)
            }
        } }
    }
    private func waitForSearch(_ target: YouTubeMediaTarget, autoplay: Bool, operation: Operation) {
        guard current(operation) else { return }
        guard now() < operation.deadline - 5 else { fail(operation, YouTubeNavigationFailure.timedOut); return }
        do {
            let snapshot = try capture()
            try requireCurrent(operation)
            if let window = operation.window, snapshot.identity != window { throw YouTubeNavigationFailure.changed }
            if YouTubeVisibleResults.searchMatches(snapshot, target: target) {
                operation.window = snapshot.identity
                let candidates = try YouTubeVisibleResults.candidates(in: snapshot)
                // Chrome can mark the page loaded before asynchronous search
                // results appear. Empty autoplay snapshots are not readiness.
                if autoplay && candidates.isEmpty {
                    operation.stable = nil
                } else {
                    let signature = candidates.map { "\($0.videoID):\($0.orderingFrame.minX):\($0.orderingFrame.minY)" }.joined(separator: "|")
                    if operation.stable != signature { operation.stable = signature; operation.stableSince = now() }
                    else if now() - operation.stableSince >= 0.5 {
                        if autoplay { try select(1, snapshot: snapshot, operation: operation) }
                        else { finish(operation, true, "Search results ready in \(target.application).") }
                        return
                    }
                }
            } else { operation.stable = nil }
        } catch let failure as YouTubeNavigationFailure {
            if operation.resultPressAttempted { fail(operation, failure); return }
            // The replacement window is already known before its page finishes
            // loading. Retry unavailable reads, retaining that exact identity.
            if (operation.window != nil && failure != .unavailable) || failure == .permission {
                fail(operation, failure); return
            }
        } catch { fail(operation, error); return }
        schedule(0.25) { [self] in waitForSearch(target, autoplay: autoplay, operation: operation) }
    }
    private func waitForResolvedMusic(_ track: YouTubeMusicSelection, operation: Operation, until: TimeInterval) {
        guard current(operation) else { return }
        guard let expectedVideo = track.videoID else { finish(operation, false, Self.resolvedMusicUnconfirmed); return }
        guard now() < min(until, operation.deadline) else {
            finish(operation, false, Self.resolvedMusicUnconfirmed)
            return
        }
        var snapshot: YouTubeAXSnapshot
        do {
            snapshot = try capture()
            try requireCurrent(operation)
            guard now() < until else { throw YouTubeNavigationFailure.timedOut }
            guard snapshot.identity == operation.window, snapshot.service == .music else { throw YouTubeNavigationFailure.changed }
        } catch YouTubeNavigationFailure.unavailable {
            schedule(0.25) { [self] in waitForResolvedMusic(track, operation: operation, until: until) }
            return
        } catch { fail(operation, error); return }
        do {
            guard snapshot.documentURL.path == "/watch",
                  YouTubeVisibleResults.watchID(snapshot.documentURL, service: .music) == expectedVideo else {
                throw YouTubeNavigationFailure.changed
            }
            // A previous player can remain briefly during navigation. A known
            // different ID never becomes a match through an identical title.
            let playerMatches = snapshot.playerVideoID == expectedVideo ||
                (snapshot.playerVideoID == nil && YouTubeVisibleResults.titlesMatch(track.title, snapshot.playerTitle))
            if snapshot.loaded && playerMatches && snapshot.playerState == .playing {
                finish(operation, true, "Playing \(track.title) in \(track.service.application).")
                return
            }
            if snapshot.loaded && playerMatches && snapshot.playerState == .paused && !operation.playPressed {
                snapshot.actionDeadline = min(until, operation.deadline)
                snapshot.actionIsCurrent = { [weak self] in self?.current(operation) == true }
                try requireCurrent(operation)
                guard now() < until else { throw YouTubeNavigationFailure.timedOut }
                operation.playPressed = true
                try pressPlay(snapshot)
            }
        } catch { fail(operation, error); return }
        schedule(0.25) { [self] in waitForResolvedMusic(track, operation: operation, until: until) }
    }
    private func select(_ ordinal: Int, snapshot: YouTubeAXSnapshot, operation: Operation) throws {
        try requireCurrent(operation)
        let selected = try YouTubeVisibleResults.candidate(ordinal: ordinal, in: snapshot)
        var fresh = try capture(); try requireCurrent(operation)
        guard fresh.identity == snapshot.identity, fresh.documentURL == snapshot.documentURL,
              try YouTubeVisibleResults.candidate(ordinal: ordinal, in: fresh).videoID == selected.videoID else { throw YouTubeNavigationFailure.changed }
        let candidate = try YouTubeVisibleResults.candidate(ordinal: ordinal, in: fresh)
        operation.window = fresh.identity; operation.searchDocument = fresh.documentURL
        fresh.actionDeadline = operation.deadline; try requireCurrent(operation)
        fresh.actionIsCurrent = { [weak self] in self?.current(operation) == true }
        operation.resultPressAttempted = true
        try press(fresh, candidate); operation.reachedWatchPage = true
        waitForPlayback(candidate, service: fresh.service, operation: operation, until: min(operation.deadline, now() + 5))
    }
    private func waitForPlayback(_ candidate: YouTubeVisibleResult, service: YouTubeService, operation: Operation, until: TimeInterval) {
        guard current(operation) else { return }
        if now() >= until {
            if operation.reachedWatchPage { finish(operation, true, "Playback requested for \(candidate.title). YouTube has not confirmed playback.") }
            else { fail(operation, YouTubeNavigationFailure.timedOut) }
            return
        }
        do {
            var snapshot = try capture()
            guard current(operation) else { return }
            if now() >= min(until, operation.deadline) {
                finish(operation, true, "Playback requested for \(candidate.title). YouTube has not confirmed playback."); return
            }
            guard snapshot.identity == operation.window, snapshot.service == service else { throw YouTubeNavigationFailure.changed }
            let directMatch = YouTubeVisibleResults.watchID(snapshot.documentURL, service: service) == candidate.videoID
            let musicSearchMatch = service == .music && (snapshot.playerVideoID == nil || snapshot.playerVideoID == candidate.videoID) &&
                snapshot.documentURL == operation.searchDocument &&
                snapshot.playingResultIDs.contains(candidate.videoID) && YouTubeVisibleResults.titlesMatch(candidate.title, snapshot.playerTitle)
            if directMatch || musicSearchMatch {
                let directPlayerMatches = service == .music
                    ? (snapshot.playerVideoID.map { $0 == candidate.videoID } ?? YouTubeVisibleResults.titlesMatch(candidate.title, snapshot.playerTitle))
                    : (snapshot.playerVideoID == nil || snapshot.playerVideoID == candidate.videoID)
                let matchingPlayer = musicSearchMatch || (directMatch && directPlayerMatches)
                if matchingPlayer && snapshot.playerState == .playing { finish(operation, true, "Playing \(candidate.title) in \(service.application)."); return }
                if matchingPlayer && snapshot.playerState == .paused && !operation.playPressed {
                    snapshot.actionDeadline = min(until, operation.deadline)
                    snapshot.actionIsCurrent = { [weak self] in self?.current(operation) == true }
                    try requireCurrent(operation)
                    guard now() < until else { throw YouTubeNavigationFailure.timedOut }
                    operation.playPressed = true; try pressPlay(snapshot)
                }
            }
        } catch { fail(operation, error); return }
        schedule(0.25) { [self] in waitForPlayback(candidate, service: service, operation: operation, until: until) }
    }
}
