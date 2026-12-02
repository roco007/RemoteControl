import Foundation
import Darwin
import Testing
import ReceiverCore
@testable import RemoteMacReceiver

// These use blocking socket reads. Running every handshake on Swift's cooperative
// pool at once can starve the bridge queue that must answer them.
@Suite(.serialized)
struct MusicBridgeConnectionTests {
    @Test(arguments: ["control_api_video_data", "", "private page content"])
    func connectedPlayerRejectionDoesNotSuggestReconnecting(phase: String) throws {
        let f = try BridgeFixture(); defer { f.close() }
        let peer = try f.connect(instance: f.instance); defer { Darwin.close(peer) }
        _ = try MusicBridgeSocket.read(from: peer)
        let done = DispatchSemaphore(value: 0)
        DispatchQueue.global().async {
            defer { done.signal() }
            guard let request = try? MusicBridgeSocket.read(from: peer) else { return }
            var reply: [String: Any] = ["kind": "reply", "service": "music", "id": request["id"]!, "ok": false, "code": "unavailable"]
            if !phase.isEmpty { reply["phase"] = phase }
            try? MusicBridgeSocket.write(reply, to: peer)
        }
        let source = MusicTabSnapshot(tabID: 14, windowID: 3, url: URL(string: "https://music.youtube.com/")!, loaded: true)
        do {
            _ = try f.bridge.playerControl(from: source, command: MusicPlayerCommand(control: .pause)!, application: f.application,
                deadline: ProcessInfo.processInfo.systemUptime + 3, isCurrent: { true })
            Issue.record("A rejected player control must fail.")
        } catch let error as YouTubeMusicTabBridge.Failure {
            let message = error.localizedDescription
            #expect(message.contains("player"))
            #expect(!message.contains("Connect"))
            #expect(!message.contains("private page content"))
            #expect(message.count <= 240)
        }
        #expect(done.wait(timeout: .now() + 1) == .success)
    }

    @Test(arguments: ["next", "previous"])
    func youtubeQueueBoundaryReturnsAnAccurateFiniteMessage(_ direction: String) throws {
        let f = try BridgeFixture(); defer { f.close() }
        let peer = try f.connect(instance: f.instance); defer { Darwin.close(peer) }
        _ = try MusicBridgeSocket.read(from: peer)
        let done = DispatchSemaphore(value: 0)
        DispatchQueue.global().async {
            defer { done.signal() }
            guard let request = try? MusicBridgeSocket.read(from: peer) else { return }
            try? MusicBridgeSocket.write(["kind": "reply", "service": "youtube", "id": request["id"]!, "ok": false,
                "code": "no_" + direction], to: peer)
        }
        let source = MusicTabSnapshot(tabID: 14, windowID: 3, url: URL(string: "https://www.youtube.com/watch?v=TQqBjSAK52s")!, loaded: true, service: .video)
        do {
            _ = try f.bridge.playerControl(from: source, command: MusicPlayerCommand(control: direction == "next" ? .next : .previous)!,
                application: f.application, deadline: ProcessInfo.processInfo.systemUptime + 3, isCurrent: { true })
            Issue.record("Unavailable queue direction must fail")
        } catch {
            #expect(error.localizedDescription == (direction == "next" ? "No next video is available in the current YouTube player."
                : "No previous video is available in the current YouTube playlist."))
            #expect(error.localizedDescription.count <= 240)
        }
        #expect(done.wait(timeout: .now() + 1) == .success)
    }
    @Test(arguments: [MusicPlayerAction.next, .previous])
    func youtubePlayerControlRoundTripCannotUseMusicOrSendVolumeFields(_ action: MusicPlayerAction) throws {
        let f = try BridgeFixture(); defer { f.close() }
        let peer = try f.connect(instance: f.instance); defer { Darwin.close(peer) }
        _ = try MusicBridgeSocket.read(from: peer)
        let document = "11111111111141118111111111111111"
        let source = MusicTabSnapshot(tabID: 14, windowID: 3, url: URL(string: "https://www.youtube.com/watch?v=TQqBjSAK52s")!, loaded: true, service: .video)
        let command = MusicPlayerCommand(control: action)!
        let observed = BridgeObservation(), done = DispatchSemaphore(value: 0)
        DispatchQueue.global().async {
            defer { done.signal() }
            do {
                let request = try MusicBridgeSocket.read(from: peer)
                guard request["service"] as? String == "youtube", request["operation"] as? String == "playerControl",
                      request["control"] as? String == action.rawValue, request["expectedTabID"] as? Int == 14,
                      request["expectedWindowID"] as? Int == 3, request["expectedURL"] as? String == source.url.absoluteString,
                      Set(request.keys) == Set(["kind", "id", "service", "operation", "expiresAt", "control", "expectedTabID", "expectedWindowID", "expectedURL"]) else { return }
                try MusicBridgeSocket.write(["kind": "reply", "service": "youtube", "id": request["id"]!, "ok": true,
                    "tabID": 14, "windowID": 3, "documentID": document, "url": source.url.absoluteString,
                    "control": action.rawValue, "initialVideoID": "TQqBjSAK52s"], to: peer)
                let status = try MusicBridgeSocket.read(from: peer)
                guard status["service"] as? String == "youtube", status["operation"] as? String == "controlStatus",
                      status["controlID"] as? String == request["id"] as? String,
                      Set(status.keys) == Set(["kind", "id", "service", "operation", "controlID", "expiresAt"]) else { return }
                observed.set(["matched": true])
                try MusicBridgeSocket.write(["kind": "reply", "service": "youtube", "id": status["id"]!, "ok": true,
                    "tabID": 14, "windowID": 3, "documentID": document, "url": "https://www.youtube.com/watch?v=AbCdEf012_-",
                    "videoID": "AbCdEf012_-", "ready": true, "playing": true, "paused": false, "positionSeconds": 1.25], to: peer)
            } catch { observed.set(["error": true]) }
        }
        let until = ProcessInfo.processInfo.systemUptime + 5
        let accepted = try f.bridge.playerControl(from: source, command: command, application: f.application, deadline: until, isCurrent: { true })
        let status = try f.bridge.controlStatus(accepted, application: f.application, deadline: until, isCurrent: { true })
        #expect(done.wait(timeout: .now() + 1) == .success && observed.value?["matched"] as? Bool == true)
        #expect(accepted.service == .video && status.service == .video && status.ready && status.playing && status.volume == nil && status.muted == nil)
    }
    @Test func youtubeBridgeRejectsMusicActionsBeforeConnectingOrSendingAnEffect() throws {
        let f = try BridgeFixture(); defer { f.close() }
        let source = MusicTabSnapshot(tabID: 14, windowID: 3, url: URL(string: "https://www.youtube.com/")!, loaded: true, service: .video)
        for action in [MusicPlayerAction.play, .pause, .mute, .unmute, .volumeUp, .volumeDown, .setVolume] {
            #expect(throws: YouTubeMusicTabBridge.Failure.invalidResponse) {
                try f.bridge.playerControl(from: source, command: MusicPlayerCommand(control: action, value: action == .setVolume ? 30 : nil)!,
                    application: f.application, deadline: ProcessInfo.processInfo.systemUptime + 5, isCurrent: { true })
            }
        }
    }
    @Test func playerControlRoundTripUsesOneEffectThenBoundReadOnlyStatus() throws {
        let f = try BridgeFixture(); defer { f.close() }
        let peer = try f.connect(instance: f.instance); defer { Darwin.close(peer) }
        _ = try MusicBridgeSocket.read(from: peer)
        let document = "11111111111141118111111111111111"
        let source = MusicTabSnapshot(tabID: 14, windowID: 3, url: URL(string: "https://music.youtube.com/search?q=old")!, loaded: true)
        let command = try #require(MusicPlayerCommand(control: .setVolume, value: 35))
        let observed = BridgeObservation(), done = DispatchSemaphore(value: 0)
        DispatchQueue.global().async {
            defer { done.signal() }
            do {
                let request = try MusicBridgeSocket.read(from: peer)
                observed.set(request)
                guard request["service"] as? String == "music", request["operation"] as? String == "playerControl", request["control"] as? String == "set_volume",
                      request["value"] as? Int == 35, request["expectedTabID"] as? Int == 14,
                      request["expectedWindowID"] as? Int == 3, request["expectedURL"] as? String == source.url.absoluteString,
                      Set(request.keys) == Set(["kind", "id", "service", "operation", "expiresAt", "control", "value", "expectedTabID", "expectedWindowID", "expectedURL"]) else { return }
                try MusicBridgeSocket.write(["kind": "reply", "service": "music", "id": request["id"]!, "ok": true,
                    "tabID": 14, "windowID": 3, "documentID": document, "url": source.url.absoluteString,
                    "control": "set_volume", "initialVideoID": "TQqBjSAK52s", "expectedVolume": 35], to: peer)
                let status = try MusicBridgeSocket.read(from: peer)
                guard status["operation"] as? String == "controlStatus", status["controlID"] as? String == request["id"] as? String,
                      Set(status.keys) == Set(["kind", "id", "service", "operation", "controlID", "expiresAt"]) else { return }
                observed.set(["matched": true])
                try MusicBridgeSocket.write(["kind": "reply", "service": "music", "id": status["id"]!, "ok": true,
                    "tabID": 14, "windowID": 3, "documentID": document, "url": source.url.absoluteString,
                    "videoID": "TQqBjSAK52s", "ready": true, "playing": false, "paused": true, "positionSeconds": 1.25,
                    "volume": 35, "muted": false], to: peer)
            } catch { observed.set(["error": true]) }
        }
        let until = ProcessInfo.processInfo.systemUptime + 5
        let accepted = try f.bridge.playerControl(from: source, command: command, application: f.application, deadline: until, isCurrent: { true })
        let status = try f.bridge.controlStatus(accepted, application: f.application, deadline: until, isCurrent: { true })
        #expect(done.wait(timeout: .now() + 1) == .success)
        #expect(observed.value?["matched"] as? Bool == true)
        #expect(status.ready && status.paused && !status.playing && status.volume == 35 && status.documentID == document)
    }

    @Test func playerControlDisconnectIsUncertainAndNeverReplayed() throws {
        let f = try BridgeFixture(); defer { f.close() }
        let peer = try f.connect(instance: f.instance)
        _ = try MusicBridgeSocket.read(from: peer)
        let observed = BridgeObservation(), done = DispatchSemaphore(value: 0)
        DispatchQueue.global().async {
            defer { done.signal() }
            if let request = try? MusicBridgeSocket.read(from: peer) { observed.set(request) }
            Darwin.shutdown(peer, SHUT_RDWR); Darwin.close(peer)
        }
        let source = MusicTabSnapshot(tabID: 14, windowID: 3, url: URL(string: "https://music.youtube.com/")!, loaded: true)
        #expect(throws: YouTubeMusicTabBridge.Failure.navigationUncertain) {
            try f.bridge.playerControl(from: source, command: MusicPlayerCommand(control: .next)!, application: f.application,
                deadline: ProcessInfo.processInfo.systemUptime + 3, isCurrent: { true })
        }
        #expect(done.wait(timeout: .now() + 1) == .success)
        #expect(observed.value?["operation"] as? String == "playerControl")
    }

    @Test func diagnosticsAcceptOnlyFixedOperationAndFailureCodes() {
        #expect(YouTubeMusicTabBridge.diagnosticOperation("minimizeWindow") == "minimizeWindow")
        #expect(YouTubeMusicTabBridge.diagnosticRejection("unknown") == "unknown")
        #expect(YouTubeMusicTabBridge.diagnosticOperation("https://private.example/query") == "other")
        #expect(YouTubeMusicTabBridge.diagnosticRejection("secret token") == "other")
        #expect(YouTubeMusicTabBridge.diagnosticControlPhase("control_api_video_data") == "control_api_video_data")
        #expect(YouTubeMusicTabBridge.diagnosticControlPhase("https://private.example/query") == "other")
        #expect(YouTubeMusicTabBridge.diagnosticControlPhase(nil) == "other")
        #expect(YouTubeWebAppLauncher.musicFailureCode(NSError(domain: "private", code: 1, userInfo: [NSLocalizedDescriptionKey: "secret"])) == "other")
        #expect(YouTubeWebAppLauncher.musicFailureCode(YouTubeMusicBackgroundPlayback.Failure.minimizeUnconfirmed) == "playback_minimizeUnconfirmed")
    }
    @Test(arguments: [YouTubeService.music, .video])
    func backgroundNavigationAndReadOnlyStatusRetainExactRequestAndDocument(_ service: YouTubeService) throws {
        let f = try BridgeFixture(); defer { f.close() }
        let peer = try f.connect(instance: f.instance); defer { Darwin.close(peer) }
        _ = try MusicBridgeSocket.read(from: peer)
        let document = "11111111111141118111111111111111"
        let target = YouTubeMediaTarget(application: service.application, url: URL(string: service.origin + "/watch?v=TQqBjSAK52s")!, origin: service.origin)
        let observed = BridgeObservation(), done = DispatchSemaphore(value: 0)
        DispatchQueue.global().async {
            defer { done.signal() }
            do {
                let inspect = try MusicBridgeSocket.read(from: peer)
                guard inspect["service"] as? String == service.rawValue, inspect["operation"] as? String == "inspect" else { return }
                try MusicBridgeSocket.write(["kind": "reply", "service": service.rawValue, "id": inspect["id"]!, "ok": true, "tabCount": 1,
                    "tabID": 14, "windowID": 3, "url": service.origin + "/", "loaded": true], to: peer)
                let navigate = try MusicBridgeSocket.read(from: peer)
                observed.set(navigate)
                try MusicBridgeSocket.write(["kind": "reply", "service": service.rawValue, "id": navigate["id"]!, "ok": true,
                    "tabID": 14, "windowID": 3, "documentID": document, "url": target.url.absoluteString], to: peer)
                let status = try MusicBridgeSocket.read(from: peer)
                guard status["service"] as? String == service.rawValue, status["operation"] as? String == "playbackStatus", status["navigationID"] as? String == navigate["id"] as? String,
                      Set(status.keys) == Set(["kind", "id", "service", "operation", "navigationID", "expiresAt"]) else { return }
                observed.set(navigate.merging(["statusMatched": true]) { _, new in new })
                try MusicBridgeSocket.write(["kind": "reply", "service": service.rawValue, "id": status["id"]!, "ok": true,
                    "tabID": 14, "windowID": 3, "documentID": document, "url": service.origin + "/",
                    "videoID": "TQqBjSAK52s", "ready": true, "playing": true, "positionSeconds": 1.25], to: peer)
                let minimize = try MusicBridgeSocket.read(from: peer)
                guard minimize["service"] as? String == service.rawValue, minimize["operation"] as? String == "minimizeWindow",
                      minimize["navigationID"] as? String == navigate["id"] as? String,
                      minimize["expectedTabID"] as? Int == 14, minimize["expectedWindowID"] as? Int == 3,
                      minimize["expectedURL"] as? String == service.origin + "/",
                      Set(minimize.keys) == Set(["kind", "id", "service", "operation", "navigationID", "expiresAt", "expectedTabID", "expectedWindowID", "expectedURL"]) else { return }
                observed.set(navigate.merging(["statusMatched": true, "minimizeMatched": true]) { _, new in new })
                try MusicBridgeSocket.write(["kind": "reply", "service": service.rawValue, "id": minimize["id"]!, "ok": true,
                    "tabID": 14, "windowID": 3, "minimized": true], to: peer)
            } catch { observed.set(["error": true]) }
        }
        let until = ProcessInfo.processInfo.systemUptime + 5
        let tab = try #require(try f.bridge.inspectMusicTab(service: service, application: f.application, deadline: until, isCurrent: { true }))
        let navigation = try f.bridge.navigateBackground(from: tab, to: target, application: f.application, deadline: until, isCurrent: { true })
        let status = try f.bridge.playbackStatus(navigation, application: f.application, deadline: until, isCurrent: { true })
        try f.bridge.minimizeWindow(navigation, observed: status, application: f.application, deadline: until, isCurrent: { true })
        #expect(done.wait(timeout: .now() + 1) == .success)
        #expect(observed.value?["operation"] as? String == "navigateBackground" && observed.value?["expectedTabID"] as? Int == 14)
        #expect(observed.value?["expectedWindowID"] as? Int == 3 && observed.value?["statusMatched"] as? Bool == true)
        #expect(observed.value?["minimizeMatched"] as? Bool == true)
        #expect(observed.value?["service"] as? String == service.rawValue && status.service == service)
        #expect(status.ready && status.playing && status.positionSeconds == 1.25 && status.documentID == document)
    }
    @Test(arguments: [true, false])
    func wrongServiceEchoIsRejectedForBothSuccessfulAndFailedReplies(_ ok: Bool) throws {
        let f = try BridgeFixture(); defer { f.close() }
        let peer = try f.connect(instance: f.instance); defer { Darwin.close(peer) }
        _ = try MusicBridgeSocket.read(from: peer)
        let done = DispatchSemaphore(value: 0)
        DispatchQueue.global().async {
            defer { done.signal() }
            guard let request = try? MusicBridgeSocket.read(from: peer) else { return }
            #expect(request["service"] as? String == "youtube")
            var reply: [String: Any] = ["kind": "reply", "id": request["id"]!, "service": "music", "ok": ok]
            if ok { reply["tabCount"] = 0 } else { reply["code"] = "unavailable" }
            try? MusicBridgeSocket.write(reply, to: peer)
        }
        #expect(throws: YouTubeMusicTabBridge.Failure.invalidResponse) {
            try f.bridge.inspectMusicTab(service: .video, application: f.application,
                deadline: ProcessInfo.processInfo.systemUptime + 3, isCurrent: { true })
        }
        #expect(done.wait(timeout: .now() + 1) == .success)
    }
    @Test func everyDispatchRechecksTheSelectedApplicationProfile() throws {
        let f = try BridgeFixture(); defer { f.close() }
        let peer = try f.connect(instance: f.instance); defer { Darwin.close(peer) }
        _ = try MusicBridgeSocket.read(from: peer)
        try f.bridge.ensureReady(application: f.application, deadline: ProcessInfo.processInfo.systemUptime + 3, isCurrent: { true })
        let other = YouTubeWebAppLauncher.InstalledApplication(appID: "test", userDataDirectory: f.application.userDataDirectory, profile: "Profile 2", bundleURL: f.application.bundleURL, registeredProfiles: ["Profile 2"])
        #expect(throws: YouTubeMusicTabBridge.Failure.profileMismatch) {
            try f.bridge.navigate(from: URL(string: "https://music.youtube.com/")!, to: URL(string: "https://music.youtube.com/watch?v=gmoucRvDfIk")!, application: other, deadline: ProcessInfo.processInfo.systemUptime + 3, isCurrent: { true })
        }
    }
    @Test func cancellationDisconnectsAnInFlightRequest() throws {
        let f = try BridgeFixture(); defer { f.close() }
        let peer = try f.connect(instance: f.instance); defer { Darwin.close(peer) }
        _ = try MusicBridgeSocket.read(from: peer)
        var timeout = timeval(tv_sec: 2, tv_usec: 0)
        setsockopt(peer, SOL_SOCKET, SO_RCVTIMEO, &timeout, socklen_t(MemoryLayout<timeval>.size))
        let observed = BridgeObservation(), done = DispatchSemaphore(value: 0)
        DispatchQueue.global().async {
            defer { done.signal() }
            guard (try? MusicBridgeSocket.read(from: peer)) != nil else { return }
            observed.set(["cancel": true])
            do { _ = try MusicBridgeSocket.read(from: peer) }
            catch MusicBridgeSocket.Failure.disconnected { observed.set(["cancel": true, "closed": true]) }
            catch { /* A read timeout does not establish cancellation. */ }
        }
        #expect(throws: YouTubeMusicTabBridge.Failure.canceled) {
            try f.bridge.navigate(from: URL(string: "https://music.youtube.com/")!, to: URL(string: "https://music.youtube.com/watch?v=gmoucRvDfIk")!, application: f.application, deadline: ProcessInfo.processInfo.systemUptime + 3, isCurrent: { observed.value?["cancel"] as? Bool != true })
        }
        #expect(done.wait(timeout: .now() + 3) == .success)
        #expect(observed.value?["closed"] as? Bool == true)
    }
    @Test func pairsAndCorrelatesOneNavigation() throws {
        let f = try BridgeFixture(); defer { f.close() }
        let peer = try f.connect(instance: f.instance)
        defer { Darwin.close(peer) }
        #expect(try MusicBridgeSocket.read(from: peer)["kind"] as? String == "ready")
        let observed = BridgeObservation()
        DispatchQueue.global().async {
            do {
                let request = try MusicBridgeSocket.read(from: peer)
                observed.set(request)
                try MusicBridgeSocket.write(["kind": "reply", "service": "music", "id": UUID().uuidString, "ok": true], to: peer)
                try MusicBridgeSocket.write(["kind": "reply", "service": "music", "id": request["id"]!, "ok": true, "tabID": 14, "windowID": 3, "url": "https://music.youtube.com/watch?v=gmoucRvDfIk"], to: peer)
            } catch { observed.set(["error": true]) }
        }
        try f.bridge.navigate(from: URL(string: "https://music.youtube.com/watch?v=-u-nzTDFiSQ")!, to: URL(string: "https://music.youtube.com/watch?v=gmoucRvDfIk")!, application: f.application, deadline: ProcessInfo.processInfo.systemUptime + 3, isCurrent: { true })
        #expect(observed.value?["operation"] as? String == "navigate")
        let expiry = try #require(observed.value?["expiresAt"] as? Double)
        #expect(expiry.rounded(.down) == expiry)
        #expect(observed.value?["expectedURL"] as? String == "https://music.youtube.com/watch?v=-u-nzTDFiSQ")
        #expect(try MusicBridgeConfiguration.load(from: f.configURL).instanceID == f.instance)
    }
    @Test func disconnectNeverReplaysNavigation() throws {
        let f = try BridgeFixture(); defer { f.close() }
        let peer = try f.connect(instance: f.instance)
        _ = try MusicBridgeSocket.read(from: peer)
        let observed = BridgeObservation()
        DispatchQueue.global().async {
            if let message = try? MusicBridgeSocket.read(from: peer) { observed.set(message) }
            Darwin.shutdown(peer, SHUT_RDWR); Darwin.close(peer)
        }
        #expect(throws: YouTubeMusicTabBridge.Failure.navigationUncertain) {
            try f.bridge.navigate(from: URL(string: "https://music.youtube.com/")!, to: URL(string: "https://music.youtube.com/watch?v=gmoucRvDfIk")!, application: f.application, deadline: ProcessInfo.processInfo.systemUptime + 3, isCurrent: { true })
        }
        #expect(observed.value?["operation"] as? String == "navigate")
    }
    @Test func rejectsAnotherInstanceWithoutReplacingPairedPeer() throws {
        let f = try BridgeFixture(); defer { f.close() }
        let first = try f.connect(instance: f.instance); defer { Darwin.close(first) }
        _ = try MusicBridgeSocket.read(from: first)
        let other = try f.connect(instance: UUID().uuidString); defer { Darwin.close(other) }
        #expect(throws: (any Error).self) { _ = try MusicBridgeSocket.read(from: other) }
        #expect(try MusicBridgeConfiguration.load(from: f.configURL).instanceID == f.instance)
    }
    @Test func canceledRequestDoesNotReachPeer() throws {
        let f = try BridgeFixture(); defer { f.close() }
        let peer = try f.connect(instance: f.instance); defer { Darwin.close(peer) }
        _ = try MusicBridgeSocket.read(from: peer)
        #expect(throws: YouTubeMusicTabBridge.Failure.canceled) {
            try f.bridge.navigate(from: URL(string: "https://music.youtube.com/")!, to: URL(string: "https://music.youtube.com/watch?v=gmoucRvDfIk")!, application: f.application, deadline: ProcessInfo.processInfo.systemUptime + 3, isCurrent: { false })
        }
    }
    @Test func replacingConfigurationRevokesAnExistingPeer() throws {
        let f = try BridgeFixture(); defer { f.close() }
        let peer = try f.connect(instance: f.instance); defer { Darwin.close(peer) }
        _ = try MusicBridgeSocket.read(from: peer)
        var config = try MusicBridgeConfiguration.load(from: f.configURL)
        config.pairingSecret = String(repeating: "b", count: 64)
        try config.save(to: f.configURL)
        #expect(throws: YouTubeMusicTabBridge.Failure.notPaired) {
            try f.bridge.navigate(from: URL(string: "https://music.youtube.com/")!, to: URL(string: "https://music.youtube.com/watch?v=gmoucRvDfIk")!, application: f.application, deadline: ProcessInfo.processInfo.systemUptime + 3, isCurrent: { true })
        }
        #expect(throws: (any Error).self) { _ = try MusicBridgeSocket.read(from: peer) }
    }
}
private final class BridgeObservation: @unchecked Sendable {
    private let lock = NSLock()
    private var message: [String: Any]?
    func set(_ message: [String: Any]) { lock.lock(); self.message = message; lock.unlock() }
    var value: [String: Any]? { lock.lock(); defer { lock.unlock() }; return message }
}
private final class BridgeFixture {
    let root: URL
    let configURL: URL
    let instance = UUID().uuidString
    let token = String(repeating: "a", count: 64)
    let application = YouTubeWebAppLauncher.InstalledApplication(appID: "test", userDataDirectory: URL(fileURLWithPath: "/tmp/music-profile"), profile: "Default", bundleURL: URL(fileURLWithPath: "/tmp/Music.app"), registeredProfiles: ["Default"])
    let bridge: YouTubeMusicTabBridge
    init() throws {
        root = URL(fileURLWithPath: "/tmp/rmm-\(UUID().uuidString)")
        configURL = root.appendingPathComponent("music-bridge.json")
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        let config = MusicBridgeConfiguration(version: 1, extensionID: String(repeating: "a", count: 32), profile: "Default", userDataDirectory: "/tmp/music-profile", pairingSecret: token, instanceID: nil, enrollmentExpiresAt: Date().timeIntervalSince1970 * 1000 + 60_000)
        try config.save(to: configURL)
        bridge = YouTubeMusicTabBridge(configurationURL: configURL)
        try bridge.start()
    }
    func connect(instance: String) throws -> Int32 {
        let fd = try MusicBridgeSocket.connect(path: root.appendingPathComponent("music.sock").path)
        var timeout = timeval(tv_sec: 3, tv_usec: 0)
        setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &timeout, socklen_t(MemoryLayout<timeval>.size))
        try MusicBridgeSocket.write(["kind": "hello", "version": 1, "instanceID": instance, "token": token], to: fd)
        return fd
    }
    func close() { bridge.stop(); try? FileManager.default.removeItem(at: root) }
}
