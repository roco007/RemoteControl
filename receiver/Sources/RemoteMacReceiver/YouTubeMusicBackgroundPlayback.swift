import Foundation

struct MusicTabSnapshot: Equatable {
    let tabID: Int
    let windowID: Int
    let url: URL
    let loaded: Bool
    let service: YouTubeService
    init(tabID: Int, windowID: Int, url: URL, loaded: Bool, service: YouTubeService = .music) {
        self.tabID = tabID; self.windowID = windowID; self.url = url; self.loaded = loaded; self.service = service
    }
}
struct MusicBackgroundNavigation: Equatable {
    let id: String
    let tabID: Int
    let windowID: Int
    let documentID: String
    let target: URL
    let service: YouTubeService
    init(id: String, tabID: Int, windowID: Int, documentID: String, target: URL, service: YouTubeService = .music) {
        self.id = id; self.tabID = tabID; self.windowID = windowID; self.documentID = documentID; self.target = target; self.service = service
    }
}
struct MusicPlaybackStatus {
    let tabID: Int
    let windowID: Int
    let documentID: String
    let url: URL
    let videoID: String?
    let playlistID: String?
    let ready: Bool
    let playing: Bool
    let positionSeconds: Double?
    let service: YouTubeService
    init(tabID: Int, windowID: Int, documentID: String, url: URL, videoID: String?, playlistID: String?, ready: Bool,
         playing: Bool, positionSeconds: Double?, service: YouTubeService = .music) {
        self.tabID = tabID; self.windowID = windowID; self.documentID = documentID; self.url = url
        self.videoID = videoID; self.playlistID = playlistID; self.ready = ready; self.playing = playing
        self.positionSeconds = positionSeconds; self.service = service
    }
}
struct MusicPlaybackConfirmation: Equatable {
    let tabID: Int
    let windowID: Int
    let videoID: String
    let playlistID: String?
    let service: YouTubeService
    init(tabID: Int, windowID: Int, videoID: String, playlistID: String? = nil, service: YouTubeService = .music) {
        self.tabID = tabID; self.windowID = windowID; self.videoID = videoID; self.playlistID = playlistID; self.service = service
    }
}

/// Runs on the launcher's serial worker. Existing-tab control has no AX or
/// foreground-app dependency; all post-dispatch retries are status reads.
final class YouTubeMusicBackgroundPlayback {
    typealias Application = YouTubeWebAppLauncher.InstalledApplication
    typealias Inspect = (Application, TimeInterval, () -> Bool) throws -> MusicTabSnapshot?
    typealias Navigate = (MusicTabSnapshot, YouTubeMediaTarget, Application, TimeInterval, () -> Bool) throws -> MusicBackgroundNavigation
    typealias Status = (MusicBackgroundNavigation, Application, TimeInterval, () -> Bool) throws -> MusicPlaybackStatus
    typealias Launch = (YouTubeMediaTarget, Application, TimeInterval) throws -> Void
    typealias Minimize = (MusicBackgroundNavigation, MusicPlaybackStatus, Application, TimeInterval, () -> Bool) throws -> Void
    enum Failure: Error, LocalizedError, Equatable {
        case changed, unconfirmed, canceled, invalidTarget, launchPending, minimizeUnconfirmed, playlistNeedsVideo
        var errorDescription: String? {
            switch self {
            case .changed: return "The YouTube tab changed during playback. No automatic retry was sent."
            case .unconfirmed: return "YouTube did not confirm the requested media playing. No automatic retry was sent."
            case .canceled: return "The YouTube command was canceled."
            case .invalidTarget: return "This YouTube link cannot be played in the background."
            case .launchPending: return "The previous app launch is still unconfirmed. Open the YouTube app once before retrying."
            case .minimizeUnconfirmed: return "The media is playing, but minimizing the YouTube app could not be confirmed. No automatic retry was sent."
            case .playlistNeedsVideo: return "This YouTube playlist link needs a starting video. Play the playlist by name or use a link containing both a video and playlist."
            }
        }
    }
    private let inspect: Inspect
    private let service: YouTubeService
    private let navigate: Navigate
    private let status: Status
    private let launch: Launch
    private let minimize: Minimize
    private let now: () -> TimeInterval
    private let wait: (TimeInterval) -> Void
    private var pendingLaunches: Set<String> = []
    init(service: YouTubeService = .music, inspect: @escaping Inspect, navigate: @escaping Navigate, status: @escaping Status,
         launch: @escaping Launch, minimize: @escaping Minimize, now: @escaping () -> TimeInterval, wait: @escaping (TimeInterval) -> Void) {
        self.service = service; self.inspect = inspect; self.navigate = navigate; self.status = status; self.launch = launch
        self.now = now; self.wait = wait
        self.minimize = minimize
    }
    static func permitsSession(_ state: ScreenLockState) -> Bool { state == .locked || state == .unlocked }
    static func validateTarget(_ target: YouTubeMediaTarget, service: YouTubeService) throws {
        guard target.origin == service.origin, target.application == service.application, !target.isSearch,
              MusicBridgeWire.isWatchURL(target.url.absoluteString, service: service) else { throw Failure.invalidTarget }
        let items = URLComponents(url: target.url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        if service == .video && !items.contains(where: { $0.name == "v" }) { throw Failure.playlistNeedsVideo }
    }
    func play(_ target: YouTubeMediaTarget, application: Application, deadline: TimeInterval,
              isCurrent: () -> Bool) throws -> MusicPlaybackConfirmation {
        func check() throws {
            guard isCurrent() else { throw Failure.canceled }
            guard deadline.isFinite, now() < deadline else { throw Failure.unconfirmed }
        }
        func pause() throws { try check(); wait(min(0.2, max(0, deadline - now()))); try check() }
        try check()
        try Self.validateTarget(target, service: service)
        let key = application.bundleIdentifier + "|" + application.userDataDirectory.standardizedFileURL.path + "|" + application.profile
        var didLaunch = false
        var tab = try inspect(application, deadline, isCurrent)
        try check()
        if tab == nil {
            guard !pendingLaunches.contains(key) else { throw Failure.launchPending }
            // Only two fresh, successful absence reads may start a cold app.
            // An uncertain previous launch remains a tombstone until a tab exists.
            tab = try inspect(application, deadline, isCurrent)
            try check()
            if tab == nil {
                guard pendingLaunches.count < 16 else { throw Failure.launchPending }
                pendingLaunches.insert(key)
                didLaunch = true
                try launch(target, application, max(0, deadline - now()))
                try check()
                while tab == nil {
                    try pause()
                    tab = try inspect(application, deadline, isCurrent)
                    try check()
                }
            }
        }
        guard var selected = tab else { throw Failure.unconfirmed }
        guard selected.service == service, MusicBridgeWire.isPageURL(selected.url.absoluteString, service: service) else { throw Failure.changed }
        pendingLaunches.remove(key)
        let selectedTab = selected.tabID, selectedWindow = selected.windowID
        while !selected.loaded {
            try pause()
            let fresh = try inspect(application, deadline, isCurrent)
            try check()
            guard let fresh, fresh.service == service, fresh.tabID == selectedTab, fresh.windowID == selectedWindow,
                  MusicBridgeWire.isPageURL(fresh.url.absoluteString, service: service) else { throw Failure.changed }
            selected = fresh
        }
        try check()
        let navigation = try navigate(selected, target, application, deadline, isCurrent)
        try check()
        guard navigation.service == service, navigation.tabID == selectedTab, navigation.windowID == selectedWindow,
              navigation.target == target.url else { throw Failure.changed }
        var previous: (video: String, position: Double)?
        while true {
            try check()
            let sample = try status(navigation, application, deadline, isCurrent)
            try check()
            guard sample.service == service, sample.tabID == navigation.tabID, sample.windowID == navigation.windowID,
                  sample.documentID == navigation.documentID,
                  MusicBridgeWire.isPageURL(sample.url.absoluteString, service: service) else { throw Failure.changed }
            if sample.ready {
                guard let video = sample.videoID,
                      MusicBridgeWire.playbackMatches(videoID: video, playlistID: sample.playlistID, target: target.url) else {
                    throw Failure.changed
                }
                if sample.playing, let position = sample.positionSeconds, position.isFinite, position >= 0 {
                    if let previous, previous.video == video, position > previous.position + 0.05 {
                        if didLaunch {
                            do {
                                try check()
                                try minimize(navigation, sample, application, deadline, isCurrent)
                                try check()
                            } catch {
                                if !isCurrent() { throw Failure.canceled }
                                throw Failure.minimizeUnconfirmed
                            }
                        }
                        return .init(tabID: sample.tabID, windowID: sample.windowID, videoID: video, playlistID: sample.playlistID, service: service)
                    }
                    previous = (video, position)
                } else { previous = nil }
            } else { previous = nil }
            try pause()
        }
    }
}
