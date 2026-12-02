import Foundation
import Testing
@testable import ReceiverCore

struct VoiceAudioProtocolTests {
    private func message(_ fields: [String: Any]) -> [String: Any] {
        ["v": 1, "type": "system_action", "seq": 1, "timestamp": 1, "id": "voice-1"].merging(fields) { _, next in next }
    }

    @Test func youtubePlayerIntentAdmitsOnlyNextAndPreviousWithoutExtraFields() {
        for control in ["next", "previous"] {
            let fields: [String: Any] = ["action": "voice_command", "intent": "YOUTUBE_PLAYER_CONTROL", "control": control]
            #expect(VoiceCommand(parameters: ["intent": "YOUTUBE_PLAYER_CONTROL", "control": control]) != nil)
            #expect(throws: Never.self) { try WireProtocol.validate(message(fields)) }
            for extra: [String: Any] in [["value": 35], ["query": "video"], ["direction": "up"], ["ordinal": 1],
                ["appName": "YouTube"], ["appId": "app"], ["command": "command"], ["url": "https://example.com"]] {
                #expect(throws: ProtocolError.invalid) { try WireProtocol.validate(message(fields.merging(extra) { _, next in next })) }
            }
        }
        for control in ["play", "pause", "set_volume", "volume_up", "mute", "history_back", "Next", ""] {
            #expect(VoiceCommand(parameters: ["intent": "YOUTUBE_PLAYER_CONTROL", "control": control]) == nil)
            #expect(throws: ProtocolError.invalid) {
                try WireProtocol.validate(message(["action": "voice_command", "intent": "YOUTUBE_PLAYER_CONTROL", "control": control]))
            }
        }
    }

    @Test func musicPlayerControlsAcceptOnlyClosedCommandsAndNumericVolume() throws {
        for control in ["play", "pause", "next", "previous", "volume_up", "volume_down", "mute", "unmute"] {
            #expect(VoiceCommand(parameters: ["intent": "MUSIC_PLAYER_CONTROL", "control": control]) != nil)
            #expect(throws: Never.self) {
                try WireProtocol.validate(message(["action": "voice_command", "intent": "MUSIC_PLAYER_CONTROL", "control": control]))
            }
        }
        for value in [0, 35, 100] {
            #expect(VoiceCommand(parameters: ["intent": "MUSIC_PLAYER_CONTROL", "control": "set_volume", "value": String(value)]) != nil)
            #expect(throws: Never.self) {
                try WireProtocol.validate(message(["action": "voice_command", "intent": "MUSIC_PLAYER_CONTROL", "control": "set_volume", "value": value]))
            }
        }
    }

    @Test func musicPlayerControlsRejectExtraFieldsAndMalformedVolume() {
        let base: [String: Any] = ["action": "voice_command", "intent": "MUSIC_PLAYER_CONTROL", "control": "set_volume", "value": 35]
        for patch: [String: Any] in [["control": "execute"], ["value": "35"], ["value": true], ["value": 35.5], ["value": -1], ["value": 101],
                                   ["query": "song"], ["ordinal": 2], ["appName": "Music"], ["direction": "up"], ["url": "https://example.com"],
                                   ["control": "play"], ["control": "next"]] {
            #expect(throws: ProtocolError.invalid) { try WireProtocol.validate(message(base.merging(patch) { _, next in next })) }
        }
        #expect(throws: ProtocolError.invalid) { try WireProtocol.validate(message(["action": "voice_command", "intent": "MUSIC_PLAYER_CONTROL", "control": "set_volume"])) }
        for action in ["lock", "audio_volume_up"] {
            #expect(throws: ProtocolError.invalid) { try WireProtocol.validate(message(["action": action, "control": "play"])) }
        }
        for intent in ["LOCK", "MEDIA_PLAY_PAUSE", "PLAY_YOUTUBE_MUSIC"] {
            #expect(VoiceCommand(parameters: ["intent": intent, "control": "play"]) == nil)
        }
    }

    @Test func acceptsOnlyStructuredVoiceIntents() throws {
        for fields: [String: Any] in [
            ["intent": "OPEN_APP", "appName": "Chrome"],
            ["intent": "OPEN_YOUTUBE_VIDEO", "query": "Interstellar trailer"],
            ["intent": "OPEN_YOUTUBE_MUSIC", "query": "Blinding Lights"],
            ["intent": "PLAY_YOUTUBE_VIDEO", "query": "Interstellar trailer"],
            ["intent": "PLAY_YOUTUBE_MUSIC", "query": "Blinding Lights"],
            ["intent": "MEDIA_SCROLL", "direction": "up"], ["intent": "MEDIA_SCROLL", "direction": "down"],
            ["intent": "PLAY_VISIBLE_MEDIA_RESULT", "ordinal": 1], ["intent": "PLAY_VISIBLE_MEDIA_RESULT", "ordinal": 20],
            ["intent": "KEYBOARD_SHORTCUT", "direction": "left"],
            ["intent": "MEDIA_PLAY_PAUSE"], ["intent": "LOCK"], ["intent": "UNLOCK"]
        ] {
            let value = message(fields.merging(["action": "voice_command"]) { _, next in next })
            #expect(throws: Never.self) { try WireProtocol.validate(value) }
        }
    }

    @Test func rejectsArbitraryCommandsAndCrossIntentParameters() {
        for fields: [String: Any] in [
            ["intent": "UNLOCK", "appName": "Chrome"], ["intent": "UNLOCK", "command": "secret"], ["intent": "RUN_COMMAND", "command": "echo unsafe"],
            ["intent": "LOCK", "appName": "Chrome"], ["intent": "OPEN_APP", "appName": ""],
            ["intent": "OPEN_APP", "appName": "Chrome\nlock"],
            ["intent": "OPEN_YOUTUBE_VIDEO", "query": " "],
            ["intent": "KEYBOARD_SHORTCUT", "direction": "space"],
            ["intent": "OPEN_APP", "appName": "Chrome", "url": "https://example.com"],
            ["intent": "OPEN_APP", "appName": String(repeating: "a", count: 161)],
            ["intent": "PLAY_VISIBLE_MEDIA_RESULT", "ordinal": "2"], ["intent": "PLAY_VISIBLE_MEDIA_RESULT", "ordinal": true],
            ["intent": "PLAY_VISIBLE_MEDIA_RESULT", "ordinal": 0], ["intent": "PLAY_VISIBLE_MEDIA_RESULT", "ordinal": 21],
            ["intent": "PLAY_VISIBLE_MEDIA_RESULT", "ordinal": 1.5], ["intent": "PLAY_VISIBLE_MEDIA_RESULT", "ordinal": 2, "query": "extra"],
            ["intent": "MEDIA_SCROLL", "direction": "left"], ["intent": "LOCK", "ordinal": 2],
            ["intent": "PLAY_YOUTUBE_VIDEO", "query": "video", "ordinal": 2]
        ] {
            let value = message(fields.merging(["action": "voice_command"]) { _, next in next })
            #expect(throws: ProtocolError.invalid) { try WireProtocol.validate(value) }
        }
        var noID = message(["action": "voice_command", "intent": "LOCK"])
        noID.removeValue(forKey: "id")
        #expect(throws: ProtocolError.invalid) { try WireProtocol.validate(noID) }
    }

    @Test func audioResultsCarryOnlyPairedBoundedState() throws {
        for action in ["audio_status", "audio_mute_toggle", "audio_volume_up", "audio_volume_down"] {
            #expect(throws: Never.self) { try WireProtocol.validate(message(["action": action])) }
            let response = message(["type": "system_action_result", "action": action, "ok": true, "volume": 42.5, "muted": false])
            #expect(throws: Never.self) { try WireProtocol.validate(response) }
            for invalid: [String: Any] in [["volume": 101], ["volume": -1], ["volume": true], ["muted": "false"]] {
                #expect(throws: ProtocolError.invalid) { try WireProtocol.validate(response.merging(invalid) { _, next in next }) }
            }
            var partial = response; partial.removeValue(forKey: "muted")
            #expect(throws: ProtocolError.invalid) { try WireProtocol.validate(partial) }
        }
        #expect(throws: ProtocolError.invalid) { try WireProtocol.validate(message(["type": "system_action_result", "action": "lock", "ok": true, "volume": 42, "muted": false])) }
    }
}
