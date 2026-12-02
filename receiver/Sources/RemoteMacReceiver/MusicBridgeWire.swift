import Foundation

enum MusicBridgeWire {
    enum Failure: Error, Equatable { case oversized, invalidMessage, unpaired, disconnected }
    static let maximumFrame = 16_384
    static func frame(_ message: [String: Any]) throws -> Data {
        guard JSONSerialization.isValidJSONObject(message) else { throw Failure.invalidMessage }
        let body = try JSONSerialization.data(withJSONObject: message, options: [.sortedKeys])
        guard body.count <= maximumFrame else { throw Failure.oversized }
        let size = UInt32(body.count)
        return Data([UInt8(size & 255), UInt8((size >> 8) & 255), UInt8((size >> 16) & 255), UInt8((size >> 24) & 255)]) + body
    }
    struct Decoder {
        private var buffer = Data()
        mutating func append(_ data: Data) throws -> [[String: Any]] {
            buffer.append(data)
            var messages: [[String: Any]] = []
            while buffer.count >= 4 {
                let size = buffer.prefix(4).enumerated().reduce(UInt32(0)) { $0 | (UInt32($1.element) << (8 * $1.offset)) }
                guard size > 0 else { throw Failure.invalidMessage }
                guard size <= maximumFrame else { throw Failure.oversized }
                guard buffer.count >= 4 + Int(size) else { break }
                let start = buffer.index(buffer.startIndex, offsetBy: 4)
                let end = buffer.index(start, offsetBy: Int(size))
                let body = buffer.subdata(in: start..<end)
                guard let value = try? JSONSerialization.jsonObject(with: body), let message = value as? [String: Any] else { throw Failure.invalidMessage }
                messages.append(message)
                buffer.removeFirst(4 + Int(size))
            }
            return messages
        }
    }
    static func isMusicURL(_ text: String) -> Bool {
        isPageURL(text, service: .music)
    }
    static func isPageURL(_ text: String, service: YouTubeService) -> Bool {
        guard text.utf8.count <= 4096, let url = URLComponents(string: text),
              !text.unicodeScalars.contains(where: { $0.value <= 32 || $0.value == 127 }),
              url.scheme == "https", url.host == (service == .music ? "music.youtube.com" : "www.youtube.com"), url.user == nil, url.password == nil,
              url.port == nil else { return false }
        return true
    }
    static func isWatchURL(_ text: String, service: YouTubeService = .music) -> Bool {
        guard isPageURL(text, service: service), let url = URLComponents(string: text), url.percentEncodedPath == "/watch", url.fragment == nil else { return false }
        let items = url.queryItems ?? []
        guard Set(items.map(\.name)).count == items.count, !items.isEmpty else { return false }
        let values = Dictionary(uniqueKeysWithValues: items.map { ($0.name, $0.value ?? "") })
        guard values["v"] != nil || values["list"] != nil else { return false }
        for (key, value) in values {
            switch key {
            case "v": if !matches(value, #"^[A-Za-z0-9_-]{11}\z"#) { return false }
            case "list": if !matches(value, #"^[A-Za-z0-9_-]{1,256}\z"#) { return false }
            case "autoplay": if value != "1" { return false }
            case "start", "index": if value.count > 32 || !matches(value, #"^[0-9]+\z"#) { return false }
            case "t": if value.isEmpty || value.count > 32 || !matches(value, #"^(?:[0-9]+|(?:[0-9]+h)?(?:[0-9]+m)?(?:[0-9]+s)?)\z"#) { return false }
            default: return false
            }
        }
        return true
    }
    static func playbackMatches(videoID: String?, playlistID: String?, target: URL) -> Bool {
        guard let videoID, matches(videoID, #"^[A-Za-z0-9_-]{11}\z"#) else { return false }
        let items = URLComponents(url: target, resolvingAgainstBaseURL: false)?.queryItems ?? []
        let video = items.first(where: { $0.name == "v" })?.value
        let playlist = items.first(where: { $0.name == "list" })?.value
        return (video != nil || playlist != nil) && (video == nil || video == videoID) && (playlist == nil || playlist == playlistID)
    }
    static func matches(_ value: String, _ pattern: String) -> Bool { value.range(of: pattern, options: .regularExpression) != nil }
    static func admittedInstance(stored: String?, incoming: String, expiresAt: Double, now: Double) throws -> String {
        guard UUID(uuidString: incoming) != nil else { throw Failure.invalidMessage }
        if let stored { guard stored == incoming else { throw Failure.unpaired }; return stored }
        guard expiresAt.isFinite, now.isFinite, now < expiresAt else { throw Failure.unpaired }
        return incoming
    }
}
