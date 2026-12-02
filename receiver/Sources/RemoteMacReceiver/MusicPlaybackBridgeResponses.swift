import Foundation

enum MusicPlaybackBridgeResponses {
    private static func invalid() -> YouTubeMusicTabBridge.Failure { .invalidResponse }
    private static func envelope(_ reply: [String: Any], service: YouTubeService, fields: Set<String>) throws {
        guard Set(reply.keys).isSubset(of: fields.union(["kind", "id", "ok", "service"])),
              reply["service"] as? String == service.rawValue,
              reply["kind"] as? String == "reply", let id = reply["id"] as? String, id.count == 36, UUID(uuidString: id) != nil,
              try boolean(reply["ok"]) else { throw invalid() }
    }
    private static func number(_ raw: Any?) throws -> Double {
        guard let value = raw as? NSNumber, CFGetTypeID(value) != CFBooleanGetTypeID(), value.doubleValue.isFinite else { throw invalid() }
        return value.doubleValue
    }
    private static func integer(_ raw: Any?) throws -> Int {
        let value = try number(raw)
        guard value >= 0, value <= 9_007_199_254_740_991, value.rounded(.down) == value else { throw invalid() }
        return Int(value)
    }
    private static func boolean(_ raw: Any?) throws -> Bool {
        guard let value = raw as? NSNumber, CFGetTypeID(value) == CFBooleanGetTypeID() else { throw invalid() }
        return value.boolValue
    }
    private static func url(_ raw: Any?, service: YouTubeService) throws -> URL {
        guard let text = raw as? String, MusicBridgeWire.isPageURL(text, service: service),
              !text.unicodeScalars.contains(where: { $0.value <= 32 || $0.value == 127 }),
              let value = URL(string: text), value.absoluteString == text else { throw invalid() }
        return value
    }
    private static func document(_ raw: Any?) throws -> String {
        guard let value = raw as? String, MusicBridgeWire.matches(value, #"^[A-Fa-f0-9]{32}\z"#),
              value != String(repeating: "0", count: 32) else { throw invalid() }
        return value
    }
    static func inspect(_ reply: [String: Any], service: YouTubeService = .music) throws -> MusicTabSnapshot? {
        try envelope(reply, service: service, fields: ["tabCount", "bound", "tabID", "windowID", "url", "loaded"])
        let count = try integer(reply["tabCount"])
        guard count <= 256 else { throw invalid() }
        let bound = try reply["bound"].map { try boolean($0) } ?? false
        if count == 0 {
            guard !bound, reply["tabID"] == nil, reply["windowID"] == nil, reply["url"] == nil, reply["loaded"] == nil else { throw invalid() }
            return nil
        }
        guard count == 1 || bound else { throw YouTubeMusicTabBridge.Failure.ambiguous }
        return try .init(tabID: integer(reply["tabID"]), windowID: integer(reply["windowID"]), url: url(reply["url"], service: service), loaded: boolean(reply["loaded"]), service: service)
    }
    static func minimized(_ reply: [String: Any], navigation: MusicBackgroundNavigation) throws {
        try envelope(reply, service: navigation.service, fields: ["tabID", "windowID", "minimized"])
        guard try integer(reply["tabID"]) == navigation.tabID, try integer(reply["windowID"]) == navigation.windowID,
              try boolean(reply["minimized"]) else { throw YouTubeMusicTabBridge.Failure.changed }
    }
    static func navigation(_ reply: [String: Any], source: MusicTabSnapshot, target: URL) throws -> MusicBackgroundNavigation {
        try envelope(reply, service: source.service, fields: ["tabCount", "tabID", "windowID", "documentID", "url"])
        guard MusicBridgeWire.isPageURL(source.url.absoluteString, service: source.service),
              MusicBridgeWire.isWatchURL(target.absoluteString, service: source.service) else { throw invalid() }
        if let count = reply["tabCount"], try integer(count) != 1 { throw invalid() }
        guard try integer(reply["tabID"]) == source.tabID, try integer(reply["windowID"]) == source.windowID,
              try url(reply["url"], service: source.service) == target else { throw YouTubeMusicTabBridge.Failure.changed }
        return try .init(id: reply["id"] as! String, tabID: source.tabID, windowID: source.windowID,
            documentID: document(reply["documentID"]), target: target, service: source.service)
    }
    static func status(_ reply: [String: Any], navigation: MusicBackgroundNavigation) throws -> MusicPlaybackStatus {
        try envelope(reply, service: navigation.service, fields: ["tabID", "windowID", "documentID", "url", "videoID", "playlistID", "ready", "playing", "positionSeconds"])
        guard try integer(reply["tabID"]) == navigation.tabID, try integer(reply["windowID"]) == navigation.windowID,
              try document(reply["documentID"]) == navigation.documentID else { throw YouTubeMusicTabBridge.Failure.changed }
        let currentURL = try url(reply["url"], service: navigation.service), ready = try boolean(reply["ready"]), playing = try boolean(reply["playing"])
        guard !playing || ready else { throw invalid() }
        var video: String?, playlist: String?, position: Double?
        if let value = reply["videoID"] {
            guard let text = value as? String, MusicBridgeWire.matches(text, #"^[A-Za-z0-9_-]{11}\z"#) else { throw invalid() }
            video = text
        }
        if let value = reply["playlistID"] {
            guard let text = value as? String, MusicBridgeWire.matches(text, #"^[A-Za-z0-9_-]{1,256}\z"#) else { throw invalid() }
            playlist = text
        }
        if let value = reply["positionSeconds"] {
            let time = try number(value)
            guard time >= 0, time <= 1_000_000_000 else { throw invalid() }
            position = time
        }
        if ready {
            guard MusicBridgeWire.playbackMatches(videoID: video, playlistID: playlist, target: navigation.target) else {
                throw YouTubeMusicTabBridge.Failure.changed
            }
        }
        return .init(tabID: navigation.tabID, windowID: navigation.windowID, documentID: navigation.documentID,
            url: currentURL, videoID: video, playlistID: playlist, ready: ready, playing: playing, positionSeconds: position, service: navigation.service)
    }
}
