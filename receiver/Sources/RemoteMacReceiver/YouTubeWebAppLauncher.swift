import Foundation
import Darwin
import OSLog
import AppKit
import ReceiverCore

enum YouTubeWebAppLauncher {
    static func controlMusicPlayer(_ command: MusicPlayerCommand, completion: @escaping (Bool, String?) -> Void) {
        controlPlayer(command, service: .music, completion: completion)
    }
    static func controlYouTubePlayer(_ action: YouTubePlayerAction, completion: @escaping (Bool, String?) -> Void) {
        let command = MusicPlayerCommand(control: action == .next ? .next : .previous)!
        controlPlayer(command, service: .video, completion: completion)
    }
    private static func controlPlayer(_ command: MusicPlayerCommand, service: YouTubeService, completion: @escaping (Bool, String?) -> Void) {
        let label = service == .music ? "music_player" : "youtube_player"
        let current = cancellation.guardForRequest { true }
        let deadline = ProcessInfo.processInfo.systemUptime + 25
        playbackQueue.async {
            do {
                let allowed = { current() && YouTubeMusicBackgroundPlayback.permitsSession(MacScreenLockState.current()) }
                guard allowed() else { throw YouTubeMusicPlayerControl.Failure.canceled }
                let target = YouTubeMediaTarget(application: service.application,
                    url: URL(string: service.origin)!, origin: service.origin)
                let app = try discover(target, roots: applicationRoots())
                let focus = MusicPlaybackFocusObservation(bundleIdentifier: app.bundleIdentifier)
                let startLock = String(describing: MacScreenLockState.current()), startDisplay = String(describing: DisplayWake.currentState())
                playbackLog.notice("\(label, privacy: .public) action=\(command.control.rawValue, privacy: .public) lock_start=\(startLock, privacy: .public) display_start=\(startDisplay, privacy: .public)")
                defer {
                    let result = focus.finish()
                    let endLock = String(describing: MacScreenLockState.current()), endDisplay = String(describing: DisplayWake.currentState())
                    playbackLog.notice("\(label, privacy: .public) focus_known=\(result.known) focus_unchanged=\(result.unchanged) app_activated=\(result.musicActivated) lock_end=\(endLock, privacy: .public) display_end=\(endDisplay, privacy: .public)")
                }
                try YouTubeMusicTabBridge.shared.ensureReady(application: app, deadline: deadline, isCurrent: allowed)
                let controls = service == .music ? playerControls : videoPlayerControls
                let message = try controls.perform(command, application: app, deadline: deadline, isCurrent: allowed)
                playbackLog.notice("\(label, privacy: .public) action=\(command.control.rawValue, privacy: .public) state_confirmed=true")
                completion(true, message)
            } catch {
                let code = musicFailureCode(error)
                playbackLog.notice("\(label, privacy: .public) action=\(command.control.rawValue, privacy: .public) failure=\(code, privacy: .public)")
                completion(false, (error as? LocalizedError)?.errorDescription ?? "Could not confirm the YouTube player control.")
            }
        }
    }
    typealias LaunchOperation = (String, [String], TimeInterval) throws -> Void
    private static let playbackQueue = DispatchQueue(label: "com.remotemac.youtube.windows", qos: .userInitiated)
    private static let cancellation = YouTubePlaybackCancellation()
    private static let playbackLog = Logger(subsystem: "com.remotemac.receiver", category: "youtube_windows")
    private static let playerControls = makePlayerControls(service: .music)
    private static let videoPlayerControls = makePlayerControls(service: .video)
    private static func makePlayerControls(service: YouTubeService) -> YouTubeMusicPlayerControl {
        YouTubeMusicPlayerControl(service: service, inspect: { app, deadline, current in
        try YouTubeMusicTabBridge.shared.inspectMusicTab(service: service, application: app, deadline: deadline, isCurrent: current)
    }, control: { source, command, app, deadline, current in
        try YouTubeMusicTabBridge.shared.playerControl(from: source, command: command, application: app, deadline: deadline, isCurrent: current)
    }, status: { accepted, app, deadline, current in
        try YouTubeMusicTabBridge.shared.controlStatus(accepted, application: app, deadline: deadline, isCurrent: current)
    }, now: { ProcessInfo.processInfo.systemUptime }, wait: { Thread.sleep(forTimeInterval: $0) }, trace: { diagnostic in
        playbackLog.notice("youtube_player diagnostic=\(diagnostic.rawValue, privacy: .public)")
    })
    }
    private static let backgroundPlayer = makeBackgroundPlayer(service: .music)
    private static let backgroundVideoPlayer = makeBackgroundPlayer(service: .video)
    private static func makeBackgroundPlayer(service: YouTubeService) -> YouTubeMusicBackgroundPlayback {
        YouTubeMusicBackgroundPlayback(service: service,
        inspect: { app, deadline, current in
            try YouTubeMusicTabBridge.shared.inspectMusicTab(service: service, application: app, deadline: deadline, isCurrent: current)
        }, navigate: { source, target, app, deadline, current in
            try YouTubeMusicTabBridge.shared.navigateBackground(from: source, to: target, application: app, deadline: deadline, isCurrent: current)
        }, status: { navigation, app, deadline, current in
            try YouTubeMusicTabBridge.shared.playbackStatus(navigation, application: app, deadline: deadline, isCurrent: current)
        }, launch: { target, app, timeout in
            playbackLog.notice("background_media service=\(service.rawValue, privacy: .public) cold_launch_requested=true")
            try launch(target, application: app, timeout: timeout, using: runProcess)
        }, minimize: { navigation, sample, app, deadline, current in
            try YouTubeMusicTabBridge.shared.minimizeWindow(navigation, observed: sample, application: app, deadline: deadline, isCurrent: current)
        },
        now: { ProcessInfo.processInfo.systemUptime }, wait: { Thread.sleep(forTimeInterval: $0) })
    }
    private static let playbackRouter: YouTubePlaybackRouter = {
        let adapter = YouTubeWindowAdapter(trace: { event in playbackLog.notice("adapter \(event, privacy: .public)") })
        return YouTubePlaybackRouter(snapshot: adapter.snapshot, close: adapter.close, isClosed: adapter.isClosed,
            launch: { target, app, timeout in try launch(target, application: app, timeout: timeout, using: runProcess) },
            now: { ProcessInfo.processInfo.systemUptime }, wait: { Thread.sleep(forTimeInterval: $0) },
            prepare: adapter.prepareApplication,
            navigateSearch: adapter.navigateSearch,
            navigateDirect: adapter.navigateDirect,
            beforeDirectLaunch: adapter.beforeDirectLaunch,
            trace: { event in
                let summary = "stage=\(event.stage.rawValue) failure=\(event.failure?.rawValue ?? "none") cause=\(event.cause?.rawValue ?? "none") elapsed_ms=\(event.elapsedMilliseconds) remaining_ms=\(event.remainingMilliseconds) windows=\(event.windowCount.map(String.init) ?? "unknown")"
                playbackLog.notice("\(summary, privacy: .public)")
            })
    }()

    struct InstalledApplication: Equatable {
        let appID: String
        let userDataDirectory: URL
        let profile: String
        let bundleURL: URL
        let registeredProfiles: [String]

        var bundleIdentifier: String { "com.google.Chrome.app.\(appID)" }
    }

    enum Failure: Error, LocalizedError, Equatable {
        case notInstalled(String)
        case invalidApplication(String, String)
        case unlocatableProfile(String)
        case unreadableRegistration(String)
        case unregisteredProfile(String)
        case missingProfile(String)
        case launchFailed
        case launchTimedOut

        var errorDescription: String? {
            switch self {
            case .notInstalled(let application):
                return "\(application) web app is not installed. Install it from Chrome first."
            case .invalidApplication(let application, let origin):
                return "The installed \(application) must be a Chrome web app for \(origin)."
            case .unlocatableProfile(let application):
                return "Cannot locate the Chrome profile for \(application). Reinstall the web app from Chrome."
            case .unreadableRegistration(let application):
                return "Cannot read the installed Chrome profile for \(application). Open the web app once, then retry."
            case .unregisteredProfile(let application):
                return "\(application) is not registered in an installed Chrome profile. Reinstall the web app from Chrome."
            case .missingProfile(let application):
                return "The Chrome profile for \(application) is missing. Reinstall the web app from Chrome."
            case .launchFailed:
                return "Could not launch the installed YouTube web app."
            case .launchTimedOut:
                return "The web app launch timed out."
            }
        }
    }

    static func applicationRoots(fileManager: FileManager = .default) -> [URL] {
        let home = fileManager.homeDirectoryForCurrentUser
        return [home.appendingPathComponent("Applications/Chrome Apps.localized", isDirectory: true),
                home.appendingPathComponent("Applications", isDirectory: true),
                URL(fileURLWithPath: "/Applications/Chrome Apps.localized", isDirectory: true),
                URL(fileURLWithPath: "/Applications", isDirectory: true)]
    }

    static func discover(_ target: YouTubeMediaTarget, roots: [URL], fileManager: FileManager = .default) throws -> InstalledApplication {
        guard let plistURL = roots.map({ $0.appendingPathComponent("\(target.application).app/Contents/Info.plist") })
            .first(where: { fileManager.fileExists(atPath: $0.path) }) else {
            throw Failure.notInstalled(target.application)
        }
        let info: [String: Any]
        do {
            let data = try Data(contentsOf: plistURL)
            guard let dictionary = try PropertyListSerialization.propertyList(from: data, options: [], format: nil) as? [String: Any] else {
                throw Failure.invalidApplication(target.application, target.origin)
            }
            info = dictionary
        } catch {
            throw Failure.invalidApplication(target.application, target.origin)
        }
        guard info["CrBundleIdentifier"] as? String == "com.google.Chrome",
              info["CFBundleExecutable"] as? String == "app_mode_loader",
              let appID = info["CrAppModeShortcutID"] as? String,
              appID.utf8.count == 32, appID.utf8.allSatisfy({ (97...112).contains($0) }),
              info["CFBundleIdentifier"] as? String == "com.google.Chrome.app.\(appID)",
              let shortcut = info["CrAppModeShortcutURL"] as? String,
              origin(of: shortcut) == target.origin else {
            throw Failure.invalidApplication(target.application, target.origin)
        }
        guard let appData = info["CrAppModeUserDataDir"] as? String,
              (appData as NSString).isAbsolutePath,
              !appData.unicodeScalars.contains(where: { $0.value == 0 }) else {
            throw Failure.unlocatableProfile(target.application)
        }
        let appDataURL = URL(fileURLWithPath: appData).standardizedFileURL
        guard appDataURL.lastPathComponent == "_crx_\(appID)",
              appDataURL.deletingLastPathComponent().lastPathComponent == "Web Applications" else {
            throw Failure.unlocatableProfile(target.application)
        }
        // Current Chrome shims use a shared '-' directory here. The real profile
        // comes from Local State, rather than that component of the bundle path.
        let userDataDirectory = appDataURL.deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let state: [String: Any]
        do {
            let data = try Data(contentsOf: userDataDirectory.appendingPathComponent("Local State"))
            guard let dictionary = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                throw Failure.unreadableRegistration(target.application)
            }
            state = dictionary
        } catch {
            throw Failure.unreadableRegistration(target.application)
        }
        let shims = state["app_shims"] as? [String: Any]
        let registration = shims?[appID] as? [String: Any]
        let installed = registration?["installed_profiles"] as? [String] ?? []
        let active = registration?["last_active_profiles"] as? [String] ?? []
        guard let profile = active.first(where: installed.contains) ?? installed.first,
              !profile.isEmpty, profile != ".", profile != "..",
              !["guest profile", "system profile"].contains(profile.lowercased()),
              !profile.unicodeScalars.contains(where: { $0.value < 32 || $0.value == 127 || $0 == "/" || $0 == "\\" }) else {
            throw Failure.unregisteredProfile(target.application)
        }
        var isDirectory: ObjCBool = false
        guard fileManager.fileExists(atPath: userDataDirectory.appendingPathComponent(profile).path, isDirectory: &isDirectory), isDirectory.boolValue else {
            throw Failure.missingProfile(target.application)
        }
        return InstalledApplication(appID: appID, userDataDirectory: userDataDirectory, profile: profile,
            bundleURL: plistURL.deletingLastPathComponent().deletingLastPathComponent(),
            registeredProfiles: Array(Set(installed)).sorted())
    }

    /// Direct URL actions bring video forward after verified playback; Music keeps its background behavior.
    static func openSharedLink(_ target: YouTubeMediaTarget, completion: @escaping (Bool, String?) -> Void) {
        openSharedLink(target, play: open, activate: { target, done in
            playbackQueue.async {
                do {
                    let app = try discover(target, roots: applicationRoots())
                    DispatchQueue.main.async {
                        let configuration = NSWorkspace.OpenConfiguration()
                        configuration.activates = true
                        NSWorkspace.shared.openApplication(at: app.bundleURL, configuration: configuration) { running, error in
                            guard let running, error == nil else {
                                done(false, "Video is playing, but YouTube could not be brought forward.")
                                return
                            }
                            playbackQueue.async {
                                let fullscreen = YouTubeSharedVideoPresentation.enterFullscreen(application: running, installed: app, target: target)
                                done(fullscreen, fullscreen ? nil : "Video is playing in YouTube, but full screen could not be confirmed.")
                            }
                        }
                    }
                } catch {
                    done(false, "Video is playing, but the installed YouTube app could not be found.")
                }
            }
        }, completion: completion)
    }

    static func openSharedLink(_ target: YouTubeMediaTarget,
                              play: (YouTubeMediaTarget, @escaping (Bool, String?) -> Void) -> Void,
                              activate: @escaping (YouTubeMediaTarget, @escaping (Bool, String?) -> Void) -> Void,
                              completion: @escaping (Bool, String?) -> Void) {
        play(target) { ok, message in
            guard ok, target.origin == YouTubeService.video.origin, !target.isSearch else {
                completion(ok, message)
                return
            }
            activate(target) { shown, error in
                completion(shown, shown ? "Playing in YouTube." : error)
            }
        }
    }

    static func open(_ target: YouTubeMediaTarget, completion: @escaping (Bool, String?) -> Void) {
        open(target, deadline: ProcessInfo.processInfo.systemUptime + 15, isCurrent: { true }) { ok, message, _ in
            completion(ok, message)
        }
    }

    static func cancelPending() { cancellation.cancel() }

    static func open(_ target: YouTubeMediaTarget, deadline: TimeInterval, isCurrent: @escaping () -> Bool,
                     completion: @escaping (Bool, String?, YouTubeWindowIdentity?) -> Void) {
        let allowed = cancellation.guardForRequest(isCurrent)
        playbackQueue.async {
            do {
                let app = try discover(target, roots: applicationRoots())
                let window = try routePlayback(target, background: {
                    _ = try playBackground(target, app: app, deadline: deadline, isCurrent: allowed)
                    return nil
                }, foreground: {
                    try playbackRouter.route(target: target, app: app, deadline: deadline, isCurrent: allowed).navigationIdentity
                })
                completion(true, target.isSearch
                    ? "Search results requested in \(target.application). Choose a result in the installed app."
                    : "Playing in \(target.application).", window)
            } catch let error as Failure {
                completion(false, error.localizedDescription, nil)
            } catch let error as YouTubeNavigationFailure {
                completion(false, error.localizedDescription, nil)
            } catch let error as YouTubePlaybackRouter.Failure {
                completion(false, error.localizedDescription, nil)
            } catch let error as YouTubeMusicTabBridge.Failure {
                completion(false, error.localizedDescription, nil)
            } catch let error as YouTubeMusicBackgroundPlayback.Failure {
                completion(false, error.localizedDescription, nil)
            } catch {
                completion(false, "Could not confirm the YouTube window. No automatic retry was sent.", nil)
            }
        }
    }

    static func playMusicInBackground(_ track: YouTubeMusicSelection, _ deadline: TimeInterval,
                                     _ isCurrent: @escaping () -> Bool,
                                     _ completion: @escaping (Result<MusicPlaybackConfirmation, Error>) -> Void) {
        playResolvedInBackground(track, service: .music, deadline: deadline, isCurrent: isCurrent, completion: completion)
    }
    static func playVideoInBackground(_ selection: YouTubeMediaSelection, _ deadline: TimeInterval,
                                     _ isCurrent: @escaping () -> Bool,
                                     _ completion: @escaping (Result<MusicPlaybackConfirmation, Error>) -> Void) {
        playResolvedInBackground(selection, service: .video, deadline: deadline, isCurrent: isCurrent, completion: completion)
    }
    private static func playResolvedInBackground(_ selection: YouTubeMediaSelection, service: YouTubeService,
                                                 deadline: TimeInterval, isCurrent: @escaping () -> Bool,
                                                 completion: @escaping (Result<MusicPlaybackConfirmation, Error>) -> Void) {
        let allowed = cancellation.guardForRequest(isCurrent)
        playbackQueue.async {
            do {
                guard allowed() else { throw YouTubeMusicBackgroundPlayback.Failure.canceled }
                guard selection.service == service, selection.isValid else { throw YouTubeMusicBackgroundPlayback.Failure.invalidTarget }
                let target = YouTubeMediaTarget(application: service.application, url: selection.watchURL, origin: service.origin)
                let app = try discover(target, roots: applicationRoots())
                completion(.success(try playBackground(target, app: app, deadline: deadline, isCurrent: allowed)))
            } catch { completion(.failure(error)) }
        }
    }
    static func routePlayback(_ target: YouTubeMediaTarget, background: () throws -> YouTubeWindowIdentity?,
                              foreground: () throws -> YouTubeWindowIdentity?) throws -> YouTubeWindowIdentity? {
        if target.isSearch { return try foreground() }
        guard let service = backgroundService(for: target) else { throw YouTubeMusicBackgroundPlayback.Failure.invalidTarget }
        try YouTubeMusicBackgroundPlayback.validateTarget(target, service: service)
        return try background()
    }
    static func backgroundService(for target: YouTubeMediaTarget) -> YouTubeService? {
        guard !target.isSearch else { return nil }
        return [YouTubeService.music, .video].first { target.origin == $0.origin && target.application == $0.application &&
            MusicBridgeWire.isWatchURL(target.url.absoluteString, service: $0) }
    }

    private static func playBackground(_ target: YouTubeMediaTarget, app: InstalledApplication,
                                       deadline: TimeInterval, isCurrent: @escaping () -> Bool) throws -> MusicPlaybackConfirmation {
        guard let service = backgroundService(for: target) else { throw YouTubeMusicBackgroundPlayback.Failure.invalidTarget }
        let focus = MusicPlaybackFocusObservation(bundleIdentifier: app.bundleIdentifier)
        let startLock = String(describing: MacScreenLockState.current())
        let startDisplay = String(describing: DisplayWake.currentState())
        playbackLog.notice("background_media service=\(service.rawValue, privacy: .public) lock_start=\(startLock, privacy: .public) display_start=\(startDisplay, privacy: .public)")
        defer {
            let result = focus.finish()
            let endLock = String(describing: MacScreenLockState.current())
            let endDisplay = String(describing: DisplayWake.currentState())
            playbackLog.notice("background_media service=\(service.rawValue, privacy: .public) focus_known=\(result.known) focus_unchanged=\(result.unchanged) app_activated=\(result.musicActivated)")
            playbackLog.notice("background_media service=\(service.rawValue, privacy: .public) lock_end=\(endLock, privacy: .public) display_end=\(endDisplay, privacy: .public)")
        }
        // A known locked console is permitted for bridge-only playback. No unlock,
        // display wake, AX input, or unknown login-session fallback is involved.
        // The original generation still cancels work on actual system sleep.
        let allowed = { isCurrent() && YouTubeMusicBackgroundPlayback.permitsSession(MacScreenLockState.current()) }
        guard allowed() else { throw YouTubeMusicBackgroundPlayback.Failure.canceled }
        try YouTubeMusicTabBridge.shared.ensureReady(application: app, deadline: deadline, isCurrent: allowed)
        do {
            let player = service == .music ? backgroundPlayer : backgroundVideoPlayer
            let confirmed = try player.play(target, application: app, deadline: deadline, isCurrent: allowed)
            playbackLog.notice("background_media service=\(service.rawValue, privacy: .public) playback_progress_confirmed=true")
            return confirmed
        } catch {
            let code = musicFailureCode(error)
            playbackLog.notice("background_media service=\(service.rawValue, privacy: .public) failure=\(code, privacy: .public)")
            throw error
        }
    }

    static func musicFailureCode(_ error: Error) -> String {
        if let error = error as? YouTubeMusicTabBridge.Failure { return "bridge_" + String(describing: error) }
        if let error = error as? YouTubeMusicBackgroundPlayback.Failure { return "playback_" + String(describing: error) }
        if let error = error as? YouTubeMusicPlayerControl.Failure { return "control_" + String(describing: error) }
        return "other"
    }

    static func open(_ target: YouTubeMediaTarget, roots: [URL], fileManager: FileManager = .default,
                     launch: @escaping LaunchOperation, completion: @escaping (Bool, String?) -> Void) {
        DispatchQueue.global(qos: .userInitiated).async {
            do {
                try requestPlayback(target, roots: roots, fileManager: fileManager, launch: launch)
                completion(true, target.isSearch
                    ? "Search results requested in \(target.application). Choose a result in the installed app."
                    : "Playback requested in \(target.application). YouTube may require pressing Play.")
            } catch let error as Failure {
                completion(false, error.localizedDescription)
            } catch {
                // Never return subprocess errors, paths, or URLs to phone logs.
                completion(false, Failure.launchFailed.localizedDescription)
            }
        }
    }

    static func requestPlayback(_ target: YouTubeMediaTarget, roots: [URL], fileManager: FileManager = .default,
                                launch: LaunchOperation) throws {
        let app = try discover(target, roots: roots, fileManager: fileManager)
        try self.launch(target, application: app, using: launch)
    }

    static func launch(_ target: YouTubeMediaTarget, application app: InstalledApplication,
                       timeout: TimeInterval = 10, using operation: LaunchOperation) throws {
        // A URL passed directly to the macOS app shim can be ignored. Chrome's
        // shortcut URL override targets the installed PWA even when Chrome runs.
        try operation("/usr/bin/open", ["-n", "-b", "com.google.Chrome", "--args",
                                   "--user-data-dir=\(app.userDataDirectory.path)",
                                   "--profile-directory=\(app.profile)", "--app-id=\(app.appID)",
                                   "--app-launch-url-for-shortcuts-menu-item=\(target.url.absoluteString)"], timeout)
    }

    private static func origin(of raw: String) -> String? {
        guard let url = URLComponents(string: raw), url.url != nil,
              let scheme = url.scheme?.lowercased(), let host = url.host?.lowercased() else { return nil }
        let port = url.port
        let suffix = port == nil || (scheme == "https" && port == 443) || (scheme == "http" && port == 80) ? "" : ":\(port!)"
        return "\(scheme)://\(host)\(suffix)"
    }

    /// The optional unlock override belongs only to the receiver process.
    static func launchEnvironment(_ source: [String: String]) -> [String: String] {
        var environment = source
        environment.removeValue(forKey: "MAC_UNLOCK_TEXT")
        environment["LC_ALL"] = "C"
        return environment
    }

    /// Direct arguments avoid a shell. Only the short-lived launch process is
    /// awaited; a successful exit acknowledges the request, not media playback.
    static func runProcess(_ executable: String, arguments: [String], timeout: TimeInterval) throws {
        var actions: posix_spawn_file_actions_t?
        var attributes: posix_spawnattr_t?
        guard posix_spawn_file_actions_init(&actions) == 0 else { throw Failure.launchFailed }
        defer { posix_spawn_file_actions_destroy(&actions) }
        guard posix_spawnattr_init(&attributes) == 0 else { throw Failure.launchFailed }
        defer { posix_spawnattr_destroy(&attributes) }
        for descriptor in [STDIN_FILENO, STDOUT_FILENO, STDERR_FILENO] {
            guard posix_spawn_file_actions_addopen(&actions, descriptor, "/dev/null", descriptor == STDIN_FILENO ? O_RDONLY : O_WRONLY, 0) == 0 else {
                throw Failure.launchFailed
            }
        }
        // Do not leak receiver sockets, logs, or credential-store descriptors.
        guard posix_spawnattr_setflags(&attributes, Int16(POSIX_SPAWN_SETPGROUP | POSIX_SPAWN_CLOEXEC_DEFAULT)) == 0,
              posix_spawnattr_setpgroup(&attributes, 0) == 0 else { throw Failure.launchFailed }
        let argumentStrings = [executable] + arguments
        let environmentValues = launchEnvironment(ProcessInfo.processInfo.environment)
        let environmentStrings = environmentValues.map { "\($0.key)=\($0.value)" }
        var argv = argumentStrings.map { strdup($0) } + [nil]
        var environment = environmentStrings.map { strdup($0) } + [nil]
        defer { argv.forEach { free($0) }; environment.forEach { free($0) } }
        guard argv.dropLast().allSatisfy({ $0 != nil }), environment.dropLast().allSatisfy({ $0 != nil }) else { throw Failure.launchFailed }
        var pid: pid_t = 0
        guard posix_spawn(&pid, executable, &actions, &attributes, &argv, &environment) == 0 else { throw Failure.launchFailed }
        let deadline = ProcessInfo.processInfo.systemUptime + max(0.01, timeout)
        var status: Int32 = 0
        while true {
            let result = waitpid(pid, &status, WNOHANG)
            if result == pid { break }
            if result == -1 && errno != EINTR { throw Failure.launchFailed }
            if ProcessInfo.processInfo.systemUptime >= deadline {
                kill(-pid, SIGKILL)
                kill(pid, SIGKILL)
                while waitpid(pid, &status, 0) == -1 && errno == EINTR {}
                throw Failure.launchTimedOut
            }
            Thread.sleep(forTimeInterval: 0.02)
        }
        guard status & 0x7f == 0, (status >> 8) & 0xff == 0 else { throw Failure.launchFailed }
    }
}

/// Requests queued before sleep must stay canceled even if the Mac wakes before
/// their worker runs. New requests receive the new generation.
final class YouTubePlaybackCancellation {
    private let lock = NSLock()
    private var generation: UInt64 = 0
    private func current() -> UInt64 { lock.lock(); defer { lock.unlock() }; return generation }
    func cancel() { lock.lock(); generation &+= 1; lock.unlock() }
    func guardForRequest(_ upstream: @escaping () -> Bool) -> () -> Bool {
        let admitted = current()
        return { [self] in admitted == current() && upstream() }
    }
}
