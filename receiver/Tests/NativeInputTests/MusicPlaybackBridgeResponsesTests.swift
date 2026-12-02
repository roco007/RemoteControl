import Foundation
import Testing
@testable import RemoteMacReceiver

struct MusicPlaybackBridgeResponsesTests {
    @Test func playlistReadyProofRequiresExactActualPlaylistAndVideoIdentity() throws {
        let target = URL(string: "https://music.youtube.com/watch?list=PLfixture")!
        let navigation = MusicBackgroundNavigation(id: UUID().uuidString, tabID: 10, windowID: 20, documentID: document, target: target)
        let value = reply(["tabID": 10, "windowID": 20, "documentID": document, "url": "https://music.youtube.com/",
            "videoID": "TQqBjSAK52s", "playlistID": "PLfixture", "ready": true, "playing": true, "positionSeconds": 1.25])
        let proof = try MusicPlaybackBridgeResponses.status(value, navigation: navigation)
        #expect(proof.playlistID == "PLfixture" && proof.videoID == "TQqBjSAK52s" && proof.playing)
        for invalid: [String: Any] in [["playlistID": "PLother"], ["playlistID": "bad/id"], ["videoID": "invalid"]] {
            #expect(throws: (any Error).self) {
                try MusicPlaybackBridgeResponses.status(value.merging(invalid) { _, new in new }, navigation: navigation)
            }
        }
        var missing = value; missing.removeValue(forKey: "playlistID")
        #expect(throws: YouTubeMusicTabBridge.Failure.changed) { try MusicPlaybackBridgeResponses.status(missing, navigation: navigation) }
    }

    private let document = "11111111111141118111111111111111"
    private var tab: MusicTabSnapshot { .init(tabID: 10, windowID: 20, url: URL(string: "https://music.youtube.com/")!, loaded: true) }
    private var target: URL { URL(string: "https://music.youtube.com/watch?v=TQqBjSAK52s")! }
    private func reply(_ fields: [String: Any]) -> [String: Any] {
        ["kind": "reply", "service": "music", "id": UUID().uuidString, "ok": true].merging(fields) { _, new in new }
    }
    @Test func inspectDistinguishesAbsenceSoleTabAndRetainedBinding() throws {
        #expect(try MusicPlaybackBridgeResponses.inspect(reply(["tabCount": 0])) == nil)
        for fields: [String: Any] in [["tabCount": 1], ["tabCount": 2, "bound": true]] {
            let value = reply(fields.merging(["tabID": 10, "windowID": 20, "url": tab.url.absoluteString, "loaded": true]) { _, new in new })
            #expect(try MusicPlaybackBridgeResponses.inspect(value) == tab)
        }
        #expect(throws: YouTubeMusicTabBridge.Failure.ambiguous) {
            try MusicPlaybackBridgeResponses.inspect(reply(["tabCount": 2]))
        }
    }
    @Test func malformedOrBooleanNumericIdentityCannotBind() {
        let good: [String: Any] = ["tabCount": 1, "tabID": 10, "windowID": 20, "url": tab.url.absoluteString, "loaded": true]
        for fields: [String: Any] in [["tabID": true], ["windowID": -1], ["tabCount": true], ["tabID": 1.5],
            ["url": "https://example.com/"], ["bound": 1], ["extra": true]] {
            #expect(throws: YouTubeMusicTabBridge.Failure.invalidResponse) {
                try MusicPlaybackBridgeResponses.inspect(reply(good.merging(fields) { _, new in new }))
            }
        }
    }
    @Test func acceptedNavigationRetainsOriginalRequestAndExactDocument() throws {
        let value = reply(["tabCount": 1, "tabID": 10, "windowID": 20, "documentID": document, "url": target.absoluteString])
        let result = try MusicPlaybackBridgeResponses.navigation(value, source: tab, target: target)
        #expect(result.id == value["id"] as? String && result.documentID == document && result.tabID == 10 && result.windowID == 20)
        for changed: [String: Any] in [["tabID": 99], ["windowID": 99], ["documentID": "bad"], ["url": tab.url.absoluteString]] {
            #expect(throws: (any Error).self) { try MusicPlaybackBridgeResponses.navigation(value.merging(changed) { _, new in new }, source: tab, target: target) }
        }
    }
    @Test func statusMayKeepSearchURLButMustMatchBoundDocumentAndActualVideo() throws {
        let navigation = MusicBackgroundNavigation(id: UUID().uuidString, tabID: 10, windowID: 20, documentID: document, target: target)
        let value = reply(["tabID": 10, "windowID": 20, "documentID": document, "url": "https://music.youtube.com/search?q=old",
            "videoID": "TQqBjSAK52s", "ready": true, "playing": true, "positionSeconds": 0.75])
        let result = try MusicPlaybackBridgeResponses.status(value, navigation: navigation)
        #expect(result.playing && result.ready && result.positionSeconds == 0.75 && result.videoID == "TQqBjSAK52s")
        for changed: [String: Any] in [["tabID": 99], ["documentID": UUID().uuidString], ["videoID": "-u-nzTDFiSQ"],
            ["ready": 1], ["playing": 1], ["positionSeconds": Double.infinity], ["positionSeconds": -1], ["url": "https://example.com/"]] {
            #expect(throws: (any Error).self) { try MusicPlaybackBridgeResponses.status(value.merging(changed) { _, new in new }, navigation: navigation) }
        }
    }
    @Test func notReadyStatusMayOmitPlayerEvidenceButCannotClaimPlaying() throws {
        let navigation = MusicBackgroundNavigation(id: UUID().uuidString, tabID: 10, windowID: 20, documentID: document, target: target)
        let value = reply(["tabID": 10, "windowID": 20, "documentID": document, "url": tab.url.absoluteString, "ready": false, "playing": false])
        #expect(try !MusicPlaybackBridgeResponses.status(value, navigation: navigation).ready)
        #expect(throws: YouTubeMusicTabBridge.Failure.invalidResponse) {
            try MusicPlaybackBridgeResponses.status(value.merging(["playing": true]) { _, new in new }, navigation: navigation)
        }
    }
    @Test func inspectRequiresExplicitReadOnlyLoadedEvidence() throws {
        for loaded in [true, false] {
            let value = reply(["tabCount": 1, "tabID": 10, "windowID": 20, "url": tab.url.absoluteString, "loaded": loaded])
            #expect(try MusicPlaybackBridgeResponses.inspect(value)?.loaded == loaded)
        }
        for invalid: [String: Any] in [[:], ["loaded": 1]] {
            #expect(throws: YouTubeMusicTabBridge.Failure.invalidResponse) {
                try MusicPlaybackBridgeResponses.inspect(reply(["tabCount": 1, "tabID": 10, "windowID": 20, "url": tab.url.absoluteString].merging(invalid) { _, new in new }))
            }
        }
    }
    @Test func minimizeReplyRequiresExactIdentityAndConfirmedState() throws {
        let navigation = MusicBackgroundNavigation(id: UUID().uuidString, tabID: 10, windowID: 20, documentID: document, target: target)
        try MusicPlaybackBridgeResponses.minimized(reply(["tabID": 10, "windowID": 20, "minimized": true]), navigation: navigation)
        for extra: [String: Any] in [["tabID": 11], ["windowID": 21], ["minimized": false], ["minimized": 1], ["unexpected": true]] {
            #expect(throws: (any Error).self) {
                try MusicPlaybackBridgeResponses.minimized(reply(["tabID": 10, "windowID": 20, "minimized": true].merging(extra) { _, new in new }), navigation: navigation)
            }
        }
    }
}
