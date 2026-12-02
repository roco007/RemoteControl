import Foundation
import ReceiverCore

enum MusicPlayerBridgeResponses {
    private static func invalid() -> YouTubeMusicTabBridge.Failure { .invalidResponse }
    private static func bool(_ raw: Any?) throws -> Bool {
        guard let value = raw as? NSNumber, CFGetTypeID(value) == CFBooleanGetTypeID() else { throw invalid() }
        return value.boolValue
    }
    private static func number(_ raw: Any?) throws -> Double {
        guard let value = raw as? NSNumber, CFGetTypeID(value) != CFBooleanGetTypeID(), value.doubleValue.isFinite else { throw invalid() }
        return value.doubleValue
    }
    private static func integer(_ raw: Any?, maximum: Double = 9_007_199_254_740_991) throws -> Int {
        let value = try number(raw)
        guard value >= 0, value <= maximum, value.rounded(.down) == value else { throw invalid() }
        return Int(value)
    }
    private static func video(_ raw: Any?) throws -> String {
        guard let value = raw as? String, MusicBridgeWire.matches(value, #"^[A-Za-z0-9_-]{11}\z"#) else { throw invalid() }
        return value
    }
    private static func url(_ raw: Any?, service: YouTubeService) throws -> URL {
        guard let value = raw as? String, MusicBridgeWire.isPageURL(value, service: service),
              !value.unicodeScalars.contains(where: { $0.value <= 32 || $0.value == 127 }),
              let parsed = URL(string: value), parsed.absoluteString == value else { throw invalid() }
        return parsed
    }
    private static func envelope(_ reply: [String: Any], service: YouTubeService, fields: Set<String>) throws -> (String, Int, Int, String, URL) {
        guard Set(reply.keys).isSubset(of: fields.union(["kind", "id", "ok", "service", "tabID", "windowID", "documentID", "url"])),
              reply["service"] as? String == service.rawValue,
              reply["kind"] as? String == "reply", let id = reply["id"] as? String, id.count == 36, UUID(uuidString: id) != nil,
              try bool(reply["ok"]), let document = reply["documentID"] as? String,
              MusicBridgeWire.matches(document, #"^[A-Fa-f0-9]{32}\z"#), document != String(repeating: "0", count: 32) else { throw invalid() }
        return try (id, integer(reply["tabID"]), integer(reply["windowID"]), document, url(reply["url"], service: service))
    }
    static func accepted(_ reply: [String: Any], source: MusicTabSnapshot, command: MusicPlayerCommand) throws -> MusicPlayerControlAcceptance {
        let service = source.service
        guard service == .music || (command.value == nil && [.next, .previous].contains(command.control)) else { throw invalid() }
        let fields: Set<String> = service == .music ? ["control", "initialVideoID", "expectedVolume", "expectedMuted"] : ["control", "initialVideoID"]
        let identity = try envelope(reply, service: service, fields: fields)
        guard identity.1 == source.tabID, identity.2 == source.windowID, identity.4 == source.url,
              reply["control"] as? String == command.control.rawValue else { throw YouTubeMusicTabBridge.Failure.changed }
        let initialVideo = try video(reply["initialVideoID"])
        var volume: Int?, muted: Bool?
        switch command.control {
        case .volumeUp, .volumeDown, .setVolume:
            volume = try integer(reply["expectedVolume"], maximum: 100)
            guard reply["expectedMuted"] == nil, command.control != .setVolume || volume == command.value else { throw invalid() }
        case .mute, .unmute:
            muted = try bool(reply["expectedMuted"])
            guard reply["expectedVolume"] == nil, muted == (command.control == .mute) else { throw invalid() }
        default:
            guard reply["expectedVolume"] == nil, reply["expectedMuted"] == nil else { throw invalid() }
        }
        return .init(id: identity.0, tabID: identity.1, windowID: identity.2, documentID: identity.3, url: identity.4,
            command: command, initialVideoID: initialVideo, expectedVolume: volume, expectedMuted: muted, service: service)
    }
    static func status(_ reply: [String: Any], accepted: MusicPlayerControlAcceptance) throws -> MusicPlayerControlStatus {
        let fields: Set<String> = accepted.service == .music ? ["videoID", "ready", "playing", "paused", "positionSeconds", "volume", "muted"]
            : ["videoID", "ready", "playing", "paused", "positionSeconds", "diagnostic"]
        let identity = try envelope(reply, service: accepted.service, fields: fields)
        guard identity.1 == accepted.tabID, identity.2 == accepted.windowID, identity.3 == accepted.documentID else { throw YouTubeMusicTabBridge.Failure.changed }
        let ready = try bool(reply["ready"]), playing = try bool(reply["playing"]), paused = try bool(reply["paused"])
        guard !(playing && paused) else { throw invalid() }
        let videoID = try reply["videoID"].map(video)
        guard !ready || videoID != nil else { throw invalid() }
        var diagnostic: YouTubePlayerDiagnostic?
        if let value = reply["diagnostic"] {
            guard accepted.service == .video, let name = value as? String, let parsed = YouTubePlayerDiagnostic(rawValue: name) else { throw invalid() }
            diagnostic = parsed
        }
        var position: Double?
        if let raw = reply["positionSeconds"] {
            position = try number(raw)
            guard (0...1_000_000_000).contains(position!) else { throw invalid() }
        }
        return try .init(tabID: identity.1, windowID: identity.2, documentID: identity.3, url: identity.4, videoID: videoID,
            ready: ready, playing: playing, paused: paused, positionSeconds: position,
            volume: reply["volume"].map { try integer($0, maximum: 100) }, muted: reply["muted"].map(bool), service: accepted.service, diagnostic: diagnostic)
    }
}
