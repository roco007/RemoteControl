import Foundation
import Testing
@testable import ReceiverCore

private final class VoiceAudioSink: InputSink {
    var parameters: [[String: String]] = []
    var actions: [SystemAction] = []
    var pending: ((SystemActionOutcome) -> Void)?
    func post(_ action: InputAction) { Issue.record("Unexpected raw input in session test") }
    func performSystemActionOutcome(_ action: SystemAction, parameters: [String: String], completion: @escaping (SystemActionOutcome) -> Void) {
        self.actions.append(action); self.parameters.append(parameters); pending = completion
    }
}

struct VoiceAudioSessionTests {
    private let device = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"

    @Test func musicControlAndVolumeRemainInTheDeduplicationFingerprint() throws {
        let sink = VoiceAudioSink(), input = InputController(sink: sink)
        func command(_ control: String, _ value: Int? = nil) throws -> WireMessage {
            var fields: [String: Any] = ["v": 1, "type": "system_action", "seq": 1, "timestamp": 1,
                "id": "music-once", "action": "voice_command", "intent": "MUSIC_PLAYER_CONTROL", "control": control]
            if let value { fields["value"] = value }
            return try WireProtocol.validate(fields)
        }
        var outcomes: [SystemActionOutcome] = []
        input.handle(try command("set_volume", 35), deviceID: device) { outcomes.append($0) }
        #expect(sink.parameters == [["intent": "MUSIC_PLAYER_CONTROL", "control": "set_volume", "value": "35"]])
        sink.pending?(SystemActionOutcome(ok: true, message: "Music volume confirmed."))
        input.handle(try command("set_volume", 35), deviceID: device) { outcomes.append($0) }
        input.handle(try command("set_volume", 36), deviceID: device) { outcomes.append($0) }
        input.handle(try command("pause"), deviceID: device) { outcomes.append($0) }
        #expect(sink.actions == [.voiceCommand])
        #expect(outcomes.map(\.ok) == [true, true, false, false])
    }

    @Test func visibleOrdinalIsCanonicalizedAndIncludedInDeduplication() throws {
        let sink = VoiceAudioSink(), input = InputController(sink: sink)
        func command(_ ordinal: Int) throws -> WireMessage {
            try WireProtocol.validate(["v": 1, "type": "system_action", "seq": 1, "timestamp": 1,
                "id": "visible-once", "action": "voice_command", "intent": "PLAY_VISIBLE_MEDIA_RESULT", "ordinal": ordinal])
        }
        var outcomes: [SystemActionOutcome] = []
        input.handle(try command(2), deviceID: device) { outcomes.append($0) }
        #expect(sink.parameters == [["intent": "PLAY_VISIBLE_MEDIA_RESULT", "ordinal": "2"]])
        sink.pending?(SystemActionOutcome(ok: true, message: "Playback requested."))
        input.handle(try command(2), deviceID: device) { outcomes.append($0) }
        input.handle(try command(3), deviceID: device) { outcomes.append($0) }
        #expect(sink.actions == [.voiceCommand])
        #expect(outcomes.map(\.ok) == [true, true, false])
    }

    @Test func differentVoiceParametersCannotReuseACompletedOperationID() throws {
        let sink = VoiceAudioSink(), input = InputController(sink: sink)
        func command(_ name: String) throws -> WireMessage {
            try WireProtocol.validate(["v": 1, "type": "system_action", "seq": 1, "timestamp": 1,
                                       "id": "once", "action": "voice_command", "intent": "OPEN_APP", "appName": name])
        }
        var outcomes: [SystemActionOutcome] = []
        input.handle(try command("Chrome"), deviceID: device) { outcomes.append($0) }
        #expect(sink.parameters == [["intent": "OPEN_APP", "appName": "Chrome"]])
        sink.pending?(SystemActionOutcome(ok: true, message: "Mac app opened."))
        input.handle(try command("Chrome"), deviceID: device) { outcomes.append($0) }
        input.handle(try command("Spotify"), deviceID: device) { outcomes.append($0) }
        #expect(sink.actions == [.voiceCommand])
        #expect(outcomes.map(\.ok) == [true, true, false])
    }

    @Test func completedAudioStateIsRecoveredAfterSwitchingFromWifiToBluetooth() throws {
        let sink = VoiceAudioSink(), pairing = try PairingManager(store: MemoryTrustStore())
        let coordinator = ReceiverSessionCoordinator(pairing: pairing, sink: sink, serverID: device, name: "Test Mac", permission: { true }, log: { _ in })
        var firstResponses: [WireMessage] = [], nextResponses: [WireMessage] = []
        let wifi = try #require(coordinator.makeSession(transport: .wifi, send: { firstResponses.append(try! WireProtocol.decode($0)) }, cancel: {}))
        wifi.receive(WireProtocol.encode(.authentication, seq: 1, fields: ["deviceId": device, "deviceName": "Phone", "code": pairing.code]))
        let token = try #require(firstResponses.first { $0.kind == .authenticationResult }?.fields["token"] as? String)
        wifi.receive(WireProtocol.encode(.systemAction, seq: 2, fields: ["action": "audio_mute_toggle", "id": "audio-once"]))
        let finish = try #require(sink.pending)
        wifi.disconnect()
        finish(SystemActionOutcome(ok: true, volume: 37.5, muted: true))
        let bluetooth = try #require(coordinator.makeSession(transport: .bluetooth, send: { nextResponses.append(try! WireProtocol.decode($0)) }, cancel: {}))
        bluetooth.receive(WireProtocol.encode(.authentication, seq: 1, fields: ["deviceId": device, "deviceName": "Phone", "token": token]))
        bluetooth.receive(WireProtocol.encode(.systemActionStatus, seq: 2, fields: ["action": "audio_mute_toggle", "id": "audio-once"]))
        let recovered = try #require(nextResponses.last)
        #expect(recovered.kind == .systemActionResult && recovered.bool("ok"))
        #expect(recovered.number("volume") == 37.5 && recovered.bool("muted"))
        #expect(sink.actions == [.audioMuteToggle])
        #expect((nextResponses.first { $0.kind == .connection }?.fields["capabilities"] as? [String])?.contains("voice_commands") == true)
        let capabilities = try #require(nextResponses.first { $0.kind == .connection }?.fields["capabilities"] as? [String])
        #expect(capabilities.count == 20 && capabilities.contains("youtube_navigation") && !capabilities.contains("unicode"))
    }

    @Test func voiceAndAudioCannotExecuteWithoutAuthenticationOrAccessibility() throws {
        for action in ["voice_command", "audio_volume_up"] {
            let sink = VoiceAudioSink(), pairing = try PairingManager(store: MemoryTrustStore())
            let coordinator = ReceiverSessionCoordinator(pairing: pairing, sink: sink, serverID: device, name: "Test", permission: { false }, log: { _ in })
            var responses: [WireMessage] = []
            let session = try #require(coordinator.makeSession(transport: .wifi, send: { responses.append(try! WireProtocol.decode($0)) }, cancel: {}))
            session.receive(WireProtocol.encode(.authentication, seq: 1, fields: ["deviceId": device, "deviceName": "Phone", "code": pairing.code]))
            var fields: [String: Any] = ["action": action, "id": "permission"]
            if action == "voice_command" { fields["intent"] = "LOCK" }
            session.receive(WireProtocol.encode(.systemAction, seq: 2, fields: fields))
            #expect(responses.last?.kind == .systemActionResult && responses.last?.bool("ok") == false)
            #expect(sink.actions.isEmpty)
            let unauthenticated = try #require(coordinator.makeSession(transport: .bluetooth, send: { _ in }, cancel: {}))
            unauthenticated.receive(WireProtocol.encode(.systemAction, seq: 1, fields: fields))
            #expect(unauthenticated.closed && sink.actions.isEmpty)
        }
    }

    @Test func privateVoiceParametersAreRedactedInReceiverLogs() throws {
        let request = try WireProtocol.validate(["v": 1, "type": "system_action", "seq": 1, "timestamp": 1,
            "action": "voice_command", "id": "private", "intent": "OPEN_YOUTUBE_MUSIC", "query": "private song request"])
        let log = ReceiverCommandLog.format(receivedAt: Date(), sessionID: UUID(), deviceID: device, message: request, byteCount: 100, result: "received")
        #expect(!log.contains("private song request"))
        #expect(log.contains("queryLength") && log.contains("OPEN_YOUTUBE_MUSIC"))
    }
}
