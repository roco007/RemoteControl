import Foundation

public enum YouTubePlayerAction: String, CaseIterable {
    case next, previous
}

public enum MusicPlayerAction: String, CaseIterable {
    case play, pause, next, previous, volumeUp = "volume_up", volumeDown = "volume_down", mute, unmute, setVolume = "set_volume"
}

/// Music player volume is separate from the Mac's system volume.
public struct MusicPlayerCommand: Equatable {
    public let control: MusicPlayerAction
    public let value: Int?
    public init?(control: MusicPlayerAction, value: Int? = nil) {
        if control == .setVolume { guard let value, (0...100).contains(value) else { return nil } }
        else { guard value == nil else { return nil } }
        self.control = control; self.value = value
    }
}

/// A closed set of intents. Voice text cannot become shell input or a password.
public enum VoiceCommand: Equatable {
    case openApp(String), youtubeVideo(String), youtubeMusic(String), shortcut(String), mediaPlayPause, lock, unlock
    case playYouTubeVideo(String), playYouTubeMusic(String), mediaScroll(String), playVisibleMediaResult(Int)
    case musicPlayerControl(MusicPlayerCommand)
    case youtubePlayerControl(YouTubePlayerAction)

    public init?(parameters: [String: String]) {
        let keys = Set(parameters.keys)
        func text(_ key: String, limit: Int) -> String? {
            guard let value = parameters[key], value.unicodeScalars.contains(where: { !Self.isVoiceWhitespace($0) }),
                  value.utf16.count <= limit,
                  !value.unicodeScalars.contains(where: { $0.value < 32 || $0.value == 127 }) else { return nil }
            return value
        }
        switch parameters["intent"] {
        case "OPEN_APP":
            guard keys == ["intent", "appName"], let value = text("appName", limit: 160) else { return nil }
            self = .openApp(value)
        case "OPEN_YOUTUBE_VIDEO", "OPEN_YOUTUBE_MUSIC":
            guard keys == ["intent", "query"], let value = text("query", limit: 240) else { return nil }
            self = parameters["intent"] == "OPEN_YOUTUBE_VIDEO" ? .youtubeVideo(value) : .youtubeMusic(value)
        case "PLAY_YOUTUBE_VIDEO", "PLAY_YOUTUBE_MUSIC":
            guard keys == ["intent", "query"], let value = text("query", limit: 240) else { return nil }
            self = parameters["intent"] == "PLAY_YOUTUBE_VIDEO" ? .playYouTubeVideo(value) : .playYouTubeMusic(value)
        case "MEDIA_SCROLL":
            guard keys == ["intent", "direction"], let value = parameters["direction"], ["up", "down"].contains(value) else { return nil }
            self = .mediaScroll(value)
        case "PLAY_VISIBLE_MEDIA_RESULT":
            guard keys == ["intent", "ordinal"], let raw = parameters["ordinal"], let value = Int(raw),
                  (1...20).contains(value), String(value) == raw else { return nil }
            self = .playVisibleMediaResult(value)
        case "KEYBOARD_SHORTCUT":
            guard keys == ["intent", "direction"], let value = parameters["direction"], Wire.directions.contains(value) else { return nil }
            self = .shortcut(value)
        case "MEDIA_PLAY_PAUSE":
            guard keys == ["intent"] else { return nil }; self = .mediaPlayPause
        case "MUSIC_PLAYER_CONTROL":
            guard let name = parameters["control"], let control = MusicPlayerAction(rawValue: name) else { return nil }
            var value: Int?
            if control == .setVolume {
                guard keys == ["intent", "control", "value"], let raw = parameters["value"], let parsed = Int(raw), String(parsed) == raw else { return nil }
                value = parsed
            } else { guard keys == ["intent", "control"] else { return nil } }
            guard let command = MusicPlayerCommand(control: control, value: value) else { return nil }
            self = .musicPlayerControl(command)
        case "YOUTUBE_PLAYER_CONTROL":
            guard keys == ["intent", "control"], let name = parameters["control"],
                  let control = YouTubePlayerAction(rawValue: name) else { return nil }
            self = .youtubePlayerControl(control)
        case "LOCK":
            guard keys == ["intent"] else { return nil }; self = .lock
        case "UNLOCK":
            guard keys == ["intent"] else { return nil }; self = .unlock
        default: return nil
        }
    }

    /// Same explicit set as shared/protocol.ts. Foundation's trim set differs
    /// from JavaScript for NEXT LINE, ZERO WIDTH SPACE, and BYTE ORDER MARK.
    private static func isVoiceWhitespace(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar.value {
        case 0x0009...0x000D, 0x0020, 0x0085, 0x00A0, 0x1680,
             0x2000...0x200B, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF:
            return true
        default: return false
        }
    }
}
