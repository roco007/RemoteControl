import Foundation
import Darwin
import OSLog
import ReceiverCore

/// One authenticated extension connection. A dispatched navigation is never retried.
final class YouTubeMusicTabBridge {
    static let shared = YouTubeMusicTabBridge()
    enum Failure: Error, LocalizedError, Equatable {
        case unavailable, profileMismatch, ambiguous, changed, timedOut, canceled, notPaired, invalidResponse, navigationUncertain, playerNotReady, playerControlsUnavailable, noNextVideo, noPreviousVideo
        var errorDescription: String? {
            switch self {
            case .unavailable, .notPaired: return "Connect the Remote Mac extension in the installed YouTube app's Chrome profile, then retry."
            case .profileMismatch: return "The extension is paired with a different Chrome profile. Pair it with the installed app's profile."
            case .ambiguous: return "More than one app tab matches. Keep the YouTube window you want to control open, then retry."
            case .changed: return "The YouTube tab changed during this command. Wait for it to finish loading, then retry."
            case .timedOut: return "The YouTube extension did not respond in time. Check its connection, then retry."
            case .canceled: return "The YouTube command was canceled."
            case .invalidResponse: return "The YouTube extension returned an invalid response. Reconnect it, then retry."
            case .navigationUncertain: return "The YouTube tab update could not be confirmed. Check the app before sending another command."
            case .playerNotReady: return "The requested YouTube player is not ready. Start playback in that app, then retry the control."
            case .playerControlsUnavailable: return "The requested YouTube player controls are unavailable on this page. Wait for playback to load, then retry."
            case .noNextVideo: return "No next video is available in the current YouTube player."
            case .noPreviousVideo: return "No previous video is available in the current YouTube playlist."
            }
        }
    }
    private let configurationURL: URL
    private let state = NSCondition()
    private let serialRequests = NSLock()
    private let enrollment = NSLock()
    private var listener: Int32 = -1
    private var peer: Int32 = -1
    private var peerConfiguration: MusicBridgeConfiguration?
    private var pendingID: String?
    private var reply: [String: Any]?
    private let log = Logger(subsystem: "com.remotemac.receiver", category: "music_bridge")
    private var socketPath: String { configurationURL.deletingLastPathComponent().appendingPathComponent("music.sock").path }
    init(configurationURL: URL = MusicBridgeConfiguration.fileURL) { self.configurationURL = configurationURL }

    func start() throws {
        guard FileManager.default.fileExists(atPath: configurationURL.path) else { return }
        _ = try MusicBridgeConfiguration.load(from: configurationURL)
        state.lock(); defer { state.unlock() }
        guard listener < 0 else { return }
        let fd = try MusicBridgeSocket.listen(path: socketPath)
        listener = fd
        DispatchQueue.global(qos: .utility).async { [weak self] in self?.acceptConnections(fd) }
    }
    func stop() {
        state.lock()
        let fd = listener; listener = -1
        if peer >= 0 { Darwin.shutdown(peer, SHUT_RDWR) }
        peer = -1; peerConfiguration = nil
        state.broadcast(); state.unlock()
        if fd >= 0 { Darwin.shutdown(fd, SHUT_RDWR); Darwin.close(fd); Darwin.unlink(socketPath) }
    }
    private func acceptConnections(_ fd: Int32) {
        while true {
            state.lock(); let active = listener == fd; state.unlock()
            guard active, let incoming = try? MusicBridgeSocket.accept(listener: fd) else { return }
            DispatchQueue.global(qos: .utility).async { [weak self] in self?.serve(incoming) }
        }
    }
    private func serve(_ fd: Int32) {
        defer {
            state.lock()
            if peer == fd { peer = -1; peerConfiguration = nil; state.broadcast() }
            state.unlock(); Darwin.close(fd)
        }
        do {
            guard MusicBridgeSocket.sameUser(fd: fd) else { return }
            var timeout = timeval(tv_sec: 2, tv_usec: 0)
            setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &timeout, socklen_t(MemoryLayout<timeval>.size))
            let hello = try MusicBridgeSocket.read(from: fd)
            try admit(hello, fd: fd)
            timeout = timeval(tv_sec: 0, tv_usec: 0)
            setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &timeout, socklen_t(MemoryLayout<timeval>.size))
            while true {
                let message = try MusicBridgeSocket.read(from: fd)
                guard message["kind"] as? String == "reply", let id = message["id"] as? String else { throw Failure.invalidResponse }
                state.lock()
                if peer == fd, id == pendingID, reply == nil { reply = message; state.broadcast() }
                state.unlock()
            }
        } catch { /* Deliberately omit messages, URLs and local credentials from logs. */ }
    }
    private func admit(_ hello: [String: Any], fd: Int32) throws {
        enrollment.lock(); defer { enrollment.unlock() }
        var config = try MusicBridgeConfiguration.load(from: configurationURL)
        guard hello["kind"] as? String == "hello", hello["version"] as? Int == 1,
              hello["token"] as? String == config.pairingSecret, let instance = hello["instanceID"] as? String else { throw Failure.notPaired }
        let admitted = try MusicBridgeWire.admittedInstance(stored: config.instanceID, incoming: instance, expiresAt: config.enrollmentExpiresAt, now: Date().timeIntervalSince1970 * 1000)
        state.lock(); defer { state.unlock() }
        guard listener >= 0, peer < 0 else { throw Failure.notPaired }
        if config.instanceID == nil { config.instanceID = admitted; try config.save(to: configurationURL) }
        try MusicBridgeSocket.write(["kind": "ready", "version": 1], to: fd)
        peer = fd; peerConfiguration = config; state.broadcast()
        log.notice("extension connected")
    }
    func ensureReady(application: YouTubeWebAppLauncher.InstalledApplication, deadline: TimeInterval, isCurrent: () -> Bool) throws {
        guard let config = try? MusicBridgeConfiguration.load(from: configurationURL) else { throw Failure.unavailable }
        guard config.matches(profile: application.profile, directory: application.userDataDirectory) else { throw Failure.profileMismatch }
        try awaitPeer(deadline: min(deadline, ProcessInfo.processInfo.systemUptime + 2), isCurrent: isCurrent)
        guard let current = try? MusicBridgeConfiguration.load(from: configurationURL),
              current.matches(profile: application.profile, directory: application.userDataDirectory) else { throw Failure.profileMismatch }
    }
    private func awaitPeer(deadline: TimeInterval, isCurrent: () -> Bool) throws {
        state.lock(); defer { state.unlock() }
        while peer < 0 {
            guard isCurrent() else { throw Failure.canceled }
            guard listener >= 0, ProcessInfo.processInfo.systemUptime < deadline else { throw Failure.unavailable }
            _ = state.wait(until: Date().addingTimeInterval(0.05))
        }
        guard isCurrent() else { throw Failure.canceled }
    }
    func requireNoMusicTabs(application: YouTubeWebAppLauncher.InstalledApplication, deadline: TimeInterval, isCurrent: () -> Bool) throws {
        let result = try exchange(["operation": "inspect"], application: application, deadline: deadline, isCurrent: isCurrent)
        guard let count = result["tabCount"] as? Int, count >= 0 else { throw Failure.invalidResponse }
        guard count == 0 else { throw Failure.ambiguous }
    }
    func inspectMusicTab(service: YouTubeService = .music, application: YouTubeWebAppLauncher.InstalledApplication, deadline: TimeInterval,
                         isCurrent: () -> Bool) throws -> MusicTabSnapshot? {
        let result = try exchange(["operation": "inspect"], service: service, application: application, deadline: deadline, isCurrent: isCurrent)
        return try MusicPlaybackBridgeResponses.inspect(result, service: service)
    }
    func navigateBackground(from source: MusicTabSnapshot, to target: YouTubeMediaTarget,
                            application: YouTubeWebAppLauncher.InstalledApplication, deadline: TimeInterval,
                            isCurrent: () -> Bool) throws -> MusicBackgroundNavigation {
        guard target.origin == source.service.origin, target.application == source.service.application,
              MusicBridgeWire.isPageURL(source.url.absoluteString, service: source.service),
              MusicBridgeWire.isWatchURL(target.url.absoluteString, service: source.service) else { throw Failure.invalidResponse }
        let result = try exchange(["operation": "navigateBackground", "expectedTabID": source.tabID,
            "expectedWindowID": source.windowID, "expectedURL": source.url.absoluteString, "url": target.url.absoluteString],
            service: source.service, application: application, deadline: deadline, isCurrent: isCurrent)
        let accepted = try MusicPlaybackBridgeResponses.navigation(result, source: source, target: target.url)
        log.notice("background navigation accepted service=\(source.service.rawValue, privacy: .public) tab=\(accepted.tabID, privacy: .public) window=\(accepted.windowID, privacy: .public) document=\(accepted.documentID, privacy: .public)")
        return accepted
    }
    func playbackStatus(_ navigation: MusicBackgroundNavigation, application: YouTubeWebAppLauncher.InstalledApplication,
                        deadline: TimeInterval, isCurrent: () -> Bool) throws -> MusicPlaybackStatus {
        guard UUID(uuidString: navigation.id) != nil else { throw Failure.invalidResponse }
        let result = try exchange(["operation": "playbackStatus", "navigationID": navigation.id],
            service: navigation.service, application: application, deadline: deadline, isCurrent: isCurrent)
        return try MusicPlaybackBridgeResponses.status(result, navigation: navigation)
    }
    func minimizeWindow(_ navigation: MusicBackgroundNavigation, observed: MusicPlaybackStatus,
                        application: YouTubeWebAppLauncher.InstalledApplication, deadline: TimeInterval,
                        isCurrent: () -> Bool) throws {
        guard UUID(uuidString: navigation.id) != nil, observed.ready, observed.playing,
              observed.tabID == navigation.tabID, observed.windowID == navigation.windowID,
              observed.service == navigation.service, observed.documentID == navigation.documentID,
              MusicBridgeWire.isPageURL(observed.url.absoluteString, service: navigation.service) else {
            throw Failure.invalidResponse
        }
        log.notice("cold app minimize requested service=\(navigation.service.rawValue, privacy: .public) tab=\(navigation.tabID, privacy: .public) window=\(navigation.windowID, privacy: .public)")
        let result = try exchange(["operation": "minimizeWindow", "navigationID": navigation.id,
            "expectedTabID": navigation.tabID, "expectedWindowID": navigation.windowID, "expectedURL": observed.url.absoluteString],
            service: navigation.service, application: application, deadline: deadline, isCurrent: isCurrent)
        try MusicPlaybackBridgeResponses.minimized(result, navigation: navigation)
        log.notice("cold app window minimized service=\(navigation.service.rawValue, privacy: .public) tab=\(navigation.tabID, privacy: .public) window=\(navigation.windowID, privacy: .public)")
    }
    func playerControl(from source: MusicTabSnapshot, command: MusicPlayerCommand,
                       application: YouTubeWebAppLauncher.InstalledApplication, deadline: TimeInterval,
                       isCurrent: () -> Bool) throws -> MusicPlayerControlAcceptance {
        guard source.loaded, MusicBridgeWire.isPageURL(source.url.absoluteString, service: source.service),
              source.service == .music || (command.value == nil && [.next, .previous].contains(command.control)) else { throw Failure.invalidResponse }
        var request: [String: Any] = ["operation": "playerControl", "control": command.control.rawValue,
            "expectedTabID": source.tabID, "expectedWindowID": source.windowID, "expectedURL": source.url.absoluteString]
        if let value = command.value { request["value"] = value }
        let reply = try exchange(request, service: source.service, application: application, deadline: deadline, isCurrent: isCurrent)
        let accepted = try MusicPlayerBridgeResponses.accepted(reply, source: source, command: command)
        log.notice("player control accepted service=\(source.service.rawValue, privacy: .public) action=\(command.control.rawValue, privacy: .public) tab=\(accepted.tabID, privacy: .public) window=\(accepted.windowID, privacy: .public) document=\(accepted.documentID, privacy: .public)")
        return accepted
    }
    func controlStatus(_ accepted: MusicPlayerControlAcceptance, application: YouTubeWebAppLauncher.InstalledApplication,
                       deadline: TimeInterval, isCurrent: () -> Bool) throws -> MusicPlayerControlStatus {
        guard UUID(uuidString: accepted.id) != nil else { throw Failure.invalidResponse }
        guard accepted.service == .music || (accepted.command.value == nil && [.next, .previous].contains(accepted.command.control)) else { throw Failure.invalidResponse }
        let reply = try exchange(["operation": "controlStatus", "controlID": accepted.id], service: accepted.service, application: application, deadline: deadline, isCurrent: isCurrent)
        return try MusicPlayerBridgeResponses.status(reply, accepted: accepted)
    }
    func navigate(from expectedURL: URL, to targetURL: URL, application: YouTubeWebAppLauncher.InstalledApplication, deadline: TimeInterval, isCurrent: () -> Bool) throws {
        guard MusicBridgeWire.isMusicURL(expectedURL.absoluteString), MusicBridgeWire.isWatchURL(targetURL.absoluteString) else { throw Failure.invalidResponse }
        let result = try exchange(["operation": "navigate", "expectedURL": expectedURL.absoluteString, "url": targetURL.absoluteString], application: application, deadline: deadline, isCurrent: isCurrent)
        guard let tab = result["tabID"] as? Int, tab >= 0, let window = result["windowID"] as? Int, window >= 0,
              result["url"] as? String == targetURL.absoluteString else { throw Failure.navigationUncertain }
        log.notice("navigation accepted tab=\(tab, privacy: .public) window=\(window, privacy: .public)")
    }
    private func exchange(_ fields: [String: Any], service: YouTubeService = .music, application: YouTubeWebAppLauncher.InstalledApplication, deadline: TimeInterval, isCurrent: () -> Bool) throws -> [String: Any] {
        serialRequests.lock(); defer { serialRequests.unlock() }
        guard isCurrent() else { throw Failure.canceled }
        let until = min(deadline, ProcessInfo.processInfo.systemUptime + 3)
        guard until > ProcessInfo.processInfo.systemUptime else { throw Failure.timedOut }
        guard (try? MusicBridgeConfiguration.load(from: configurationURL)) != nil else { throw Failure.unavailable }
        try awaitPeer(deadline: until, isCurrent: isCurrent)
        let id = UUID().uuidString
        var request = fields
        request["kind"] = "request"; request["id"] = id; request["service"] = service.rawValue
        request["expiresAt"] = Int64((Date().timeIntervalSince1970 * 1000 + max(0, until - ProcessInfo.processInfo.systemUptime) * 1000).rounded(.down))
        state.lock()
        let connection = peer
        guard connection >= 0 else { state.unlock(); throw Failure.unavailable }
        pendingID = id; reply = nil
        state.unlock()
        defer { state.lock(); pendingID = nil; reply = nil; state.unlock() }
        let navigation = ["navigate", "navigateBackground", "minimizeWindow", "playerControl"].contains(fields["operation"] as? String ?? "")
        guard isCurrent(), ProcessInfo.processInfo.systemUptime < until else { throw Failure.canceled }
        state.lock()
        guard peer == connection else { state.unlock(); throw Failure.unavailable }
        guard let current = try? MusicBridgeConfiguration.load(from: configurationURL), let admitted = peerConfiguration,
              sameBinding(current, admitted) else {
            Darwin.shutdown(connection, SHUT_RDWR); peer = -1; peerConfiguration = nil
            state.broadcast(); state.unlock(); throw Failure.notPaired
        }
        guard current.matches(profile: application.profile, directory: application.userDataDirectory) else { state.unlock(); throw Failure.profileMismatch }
        do { try MusicBridgeSocket.write(request, to: connection); state.unlock() }
        catch { state.unlock(); throw navigation ? Failure.navigationUncertain : Failure.unavailable }
        state.lock(); defer { state.unlock() }
        while reply == nil {
            guard isCurrent() else { disconnectLocked(connection); throw Failure.canceled }
            guard peer == connection else { throw navigation ? Failure.navigationUncertain : Failure.unavailable }
            guard ProcessInfo.processInfo.systemUptime < until else { disconnectLocked(connection); throw navigation ? Failure.navigationUncertain : Failure.timedOut }
            _ = state.wait(until: Date().addingTimeInterval(0.05))
        }
        guard isCurrent() else { disconnectLocked(connection); throw Failure.canceled }
        guard peer == connection, ProcessInfo.processInfo.systemUptime < until else { throw navigation ? Failure.navigationUncertain : Failure.timedOut }
        guard let result = reply, result["service"] as? String == service.rawValue,
              let okValue = result["ok"] as? NSNumber, CFGetTypeID(okValue) == CFBooleanGetTypeID() else { throw Failure.invalidResponse }
        let ok = okValue.boolValue
        guard ok else {
            let operation = Self.diagnosticOperation(fields["operation"] as? String)
            let rejection = Self.diagnosticRejection(result["code"] as? String)
            let phase = Self.diagnosticControlPhase(result["phase"] as? String)
            log.notice("bridge request rejected service=\(service.rawValue, privacy: .public) operation=\(operation, privacy: .public) code=\(rejection, privacy: .public) phase=\(phase, privacy: .public)")
            switch result["code"] as? String {
            case "no_next" where service == .video && operation == "playerControl" && fields["control"] as? String == "next": throw Failure.noNextVideo
            case "no_previous" where service == .video && operation == "playerControl" && fields["control"] as? String == "previous": throw Failure.noPreviousVideo
            case "no_next", "no_previous": throw Failure.invalidResponse
            case "ambiguous": throw Failure.ambiguous
            case "not_found", "stale_binding", "wrong_tab", "pending_navigation": throw Failure.changed
            case "expired": throw Failure.timedOut
            case "navigation_failed", "unknown": throw Failure.navigationUncertain
            case "not_ready": throw Failure.playerNotReady
            case "unavailable" where operation == "playerControl" || operation == "controlStatus": throw Failure.playerControlsUnavailable
            default: throw Failure.unavailable
            }
        }
        return result
    }
    static func diagnosticOperation(_ value: String?) -> String {
        let allowed = ["inspect", "navigate", "navigateBackground", "playbackStatus", "minimizeWindow", "playerControl", "controlStatus"]
        return value.flatMap { allowed.contains($0) ? $0 : nil } ?? "other"
    }
    static func diagnosticRejection(_ value: String?) -> String {
        let allowed = ["ambiguous", "not_found", "stale_binding", "wrong_tab", "pending_navigation", "expired", "navigation_failed", "unknown", "not_ready", "unavailable", "invalid_request", "busy", "no_next", "no_previous"]
        return value.flatMap { allowed.contains($0) ? $0 : nil } ?? "other"
    }
    static func diagnosticControlPhase(_ value: String?) -> String {
        let allowed = ["control_context", "control_value", "control_bar", "control_api", "control_api_video_data",
            "control_movie_video_data", "control_identity", "control_state_api", "control_state", "control_method",
            "control_volume_api", "control_volume", "control_muted_api", "control_muted", "control_changed", "control_exception"]
        return value.flatMap { allowed.contains($0) ? $0 : nil } ?? "other"
    }
    private func sameBinding(_ a: MusicBridgeConfiguration, _ b: MusicBridgeConfiguration) -> Bool {
        a.version == b.version && a.extensionID == b.extensionID && a.instanceID == b.instanceID &&
            a.profile == b.profile && a.userDataDirectory == b.userDataDirectory && a.pairingSecret == b.pairingSecret
    }
    // Called with state locked. The reader owns close; shutdown invalidates the
    // extension generation so queued asynchronous work cannot start afterward.
    private func disconnectLocked(_ fd: Int32) {
        guard peer == fd else { return }
        Darwin.shutdown(fd, SHUT_RDWR)
        peer = -1; peerConfiguration = nil; state.broadcast()
    }
}
