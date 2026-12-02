import Foundation
import Testing
@testable import RemoteMacReceiver

struct MediaServiceBridgeTests {
    let document = "11111111111141118111111111111111"
    func reply(_ fields: [String: Any], service: String = "youtube") -> [String: Any] {
        ["kind": "reply", "id": UUID().uuidString, "ok": true, "service": service].merging(fields) { _, new in new }
    }
    @Test func explicitYouTubeServiceAcceptsOnlyItsExactOrigin() throws {
        let fields: [String: Any] = ["tabCount": 1, "tabID": 10, "windowID": 20, "url": "https://www.youtube.com/", "loaded": true]
        let tab = try #require(try MusicPlaybackBridgeResponses.inspect(reply(fields), service: .video))
        #expect(tab.service == .video)
        for invalid: [String: Any] in [["service": "music"], ["service": "other"], ["url": "https://music.youtube.com/"], ["url": "https://youtube.com/"], ["url": "https://www.youtube.com.evil.example/"]] {
            #expect(throws: (any Error).self) {
                try MusicPlaybackBridgeResponses.inspect(reply(fields).merging(invalid) { _, new in new }, service: .video)
            }
        }
        var missing = reply(fields); missing.removeValue(forKey: "service")
        #expect(throws: (any Error).self) { try MusicPlaybackBridgeResponses.inspect(missing, service: .video) }
        #expect(throws: (any Error).self) { try MusicPlaybackBridgeResponses.inspect(reply(fields), service: .music) }
    }
    @Test func backgroundProofRetainsServiceAndRequiresAllRequestedMediaIdentities() throws {
        let target = URL(string: "https://www.youtube.com/watch?v=AbCdEf012_-&list=PLfixture")!
        let source = MusicTabSnapshot(tabID: 10, windowID: 20, url: URL(string: "https://www.youtube.com/")!, loaded: true, service: .video)
        let navigation = try MusicPlaybackBridgeResponses.navigation(reply(["tabID": 10, "windowID": 20,
            "documentID": document, "url": target.absoluteString]), source: source, target: target)
        #expect(navigation.service == .video)
        let valid = reply(["tabID": 10, "windowID": 20, "documentID": document, "url": target.absoluteString,
            "videoID": "AbCdEf012_-", "playlistID": "PLfixture", "ready": true, "playing": true, "positionSeconds": 1.5])
        let status = try MusicPlaybackBridgeResponses.status(valid, navigation: navigation)
        #expect(status.service == .video && status.playing)
        for invalid: [String: Any] in [["service": "music"], ["playlistID": "PLother"], ["videoID": "ZyXwVu987_-"],
            ["url": "https://music.youtube.com/watch?v=AbCdEf012_-"], ["documentID": "22222222222242228222222222222222"]] {
            #expect(throws: (any Error).self) {
                try MusicPlaybackBridgeResponses.status(valid.merging(invalid) { _, new in new }, navigation: navigation)
            }
        }
    }
    @Test func watchURLsCannotCrossServicesOrUseNoncanonicalAliases() {
        #expect(MusicBridgeWire.isWatchURL("https://www.youtube.com/watch?v=AbCdEf012_-", service: .video))
        #expect(MusicBridgeWire.isWatchURL("https://www.youtube.com/watch?list=PLfixture", service: .video))
        for bad in ["https://music.youtube.com/watch?v=AbCdEf012_-", "https://youtube.com/watch?v=AbCdEf012_-",
            "https://www.youtube.com/watch?v=AbCdEf012_-&v=ZyXwVu987_-", "https://www.youtube.com/watch?v=short"] {
            #expect(!MusicBridgeWire.isWatchURL(bad, service: .video))
        }
        #expect(!MusicBridgeWire.isWatchURL("https://www.youtube.com/watch?v=AbCdEf012_-"))
    }
}
