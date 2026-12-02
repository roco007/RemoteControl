import Foundation
import Testing
import ReceiverCore
@testable import RemoteMacReceiver

struct MusicPlayerBridgeResponsesTests {
    private let document = "11111111111141118111111111111111"
    private var source: MusicTabSnapshot { .init(tabID: 10, windowID: 20, url: URL(string: "https://music.youtube.com/watch?v=TQqBjSAK52s")!, loaded: true) }
    private func reply(_ fields: [String: Any]) -> [String: Any] {
        ["kind": "reply", "service": "music", "id": UUID().uuidString, "ok": true, "tabID": 10, "windowID": 20, "documentID": document,
         "url": source.url.absoluteString].merging(fields) { _, value in value }
    }
    private func accepted(_ action: MusicPlayerAction = .play) -> MusicPlayerControlAcceptance {
        .init(id: UUID().uuidString, tabID: 10, windowID: 20, documentID: document, url: source.url,
            command: MusicPlayerCommand(control: action, value: action == .setVolume ? 30 : nil)!, initialVideoID: "TQqBjSAK52s",
            expectedVolume: [.setVolume, .volumeUp, .volumeDown].contains(action) ? 30 : nil,
            expectedMuted: action == .mute ? true : action == .unmute ? false : nil)
    }
    @Test func youtubeStatusAcceptsOnlyFiniteDiagnosticValuesWithoutInferringReadiness() throws {
        let source = MusicTabSnapshot(tabID: 10, windowID: 20, url: URL(string: "https://www.youtube.com/watch?v=TQqBjSAK52s")!, loaded: true, service: .video)
        let proof = try MusicPlayerBridgeResponses.accepted(reply(["service": "youtube", "url": source.url.absoluteString,
            "control": "next", "initialVideoID": "TQqBjSAK52s"]), source: source, command: MusicPlayerCommand(control: .next)!)
        for diagnostic in ["shell_unready", "target_missing", "target_unchanged", "target_other", "playlist_mismatch",
            "paused", "buffering", "content_not_playing", "verified"] {
            let status = try MusicPlayerBridgeResponses.status(reply(["service": "youtube", "url": source.url.absoluteString,
                "ready": false, "playing": false, "paused": false, "diagnostic": diagnostic]), accepted: proof)
            #expect(!status.ready && !status.playing && status.videoID == nil)
            #expect(status.diagnostic?.rawValue == diagnostic)
        }
        for diagnostic: Any in ["unrecognized", "private page title", true, 1, NSNull()] {
            #expect(throws: YouTubeMusicTabBridge.Failure.invalidResponse) {
                try MusicPlayerBridgeResponses.status(reply(["service": "youtube", "url": source.url.absoluteString,
                    "ready": false, "playing": false, "paused": false, "diagnostic": diagnostic]), accepted: proof)
            }
        }
        #expect(throws: YouTubeMusicTabBridge.Failure.invalidResponse) {
            try MusicPlayerBridgeResponses.status(reply(["ready": false, "playing": false, "paused": false, "diagnostic": "shell_unready"]), accepted: accepted())
        }
    }
    @Test(arguments: [MusicPlayerAction.next, .previous])
    func youtubeControlRepliesKeepExactServiceAndForbidMusicStateFields(_ action: MusicPlayerAction) throws {
        let source = MusicTabSnapshot(tabID: 10, windowID: 20, url: URL(string: "https://www.youtube.com/watch?v=TQqBjSAK52s")!, loaded: true, service: .video)
        let command = MusicPlayerCommand(control: action)!
        let value = reply(["service": "youtube", "url": source.url.absoluteString, "control": action.rawValue, "initialVideoID": "TQqBjSAK52s"])
        let accepted = try MusicPlayerBridgeResponses.accepted(value, source: source, command: command)
        #expect(accepted.service == .video && accepted.expectedVolume == nil && accepted.expectedMuted == nil)
        for patch: [String: Any] in [["service": "music"], ["url": "https://music.youtube.com/watch?v=TQqBjSAK52s"],
            ["expectedVolume": 30], ["expectedMuted": false], ["control": "play"]] {
            #expect(throws: (any Error).self) { try MusicPlayerBridgeResponses.accepted(value.merging(patch) { _, next in next }, source: source, command: command) }
        }
        let status = reply(["service": "youtube", "url": "https://www.youtube.com/watch?v=AbCdEf012_-", "videoID": "AbCdEf012_-",
            "ready": true, "playing": true, "paused": false, "positionSeconds": 1.5])
        let sample = try MusicPlayerBridgeResponses.status(status, accepted: accepted)
        #expect(sample.service == .video && sample.videoID == "AbCdEf012_-" && sample.positionSeconds == 1.5)
        for patch: [String: Any] in [["service": "music"], ["url": "https://music.youtube.com/"], ["volume": 30], ["muted": false],
            ["documentID": "22222222222242228222222222222222"]] {
            #expect(throws: (any Error).self) { try MusicPlayerBridgeResponses.status(status.merging(patch) { _, next in next }, accepted: accepted) }
        }
    }
    @Test func acceptedControlRetainsRequestDocumentAndExpectedState() throws {
        for action in MusicPlayerAction.allCases {
            let expected = accepted(action)
            var fields: [String: Any] = ["control": action.rawValue, "initialVideoID": "TQqBjSAK52s"]
            if let volume = expected.expectedVolume { fields["expectedVolume"] = volume }
            if let muted = expected.expectedMuted { fields["expectedMuted"] = muted }
            let result = try MusicPlayerBridgeResponses.accepted(reply(fields), source: source, command: expected.command)
            #expect(result.tabID == 10 && result.windowID == 20 && result.documentID == document && result.command == expected.command)
            #expect(result.expectedVolume == expected.expectedVolume && result.expectedMuted == expected.expectedMuted)
        }
    }
    @Test func malformedAcceptedIdentityOrCrossControlFieldsAreRejected() {
        let good = reply(["control": "play", "initialVideoID": "TQqBjSAK52s"])
        for patch: [String: Any] in [["tabID": true], ["windowID": 1.5], ["tabID": 11], ["documentID": UUID().uuidString],
            ["url": "https://example.com"], ["control": "pause"], ["initialVideoID": "bad"], ["expectedVolume": 30],
            ["expectedMuted": true], ["extra": "data"]] {
            #expect(throws: (any Error).self) { try MusicPlayerBridgeResponses.accepted(good.merging(patch) { _, value in value }, source: source, command: accepted().command) }
        }
        let volume = accepted(.setVolume)
        for value: Any in [true, "30", 30.5, -1, 101, 40] {
            #expect(throws: (any Error).self) { try MusicPlayerBridgeResponses.accepted(reply(["control": "set_volume", "initialVideoID": "TQqBjSAK52s", "expectedVolume": value]), source: source, command: volume.command) }
        }
    }
    @Test func statusPreservesPlayerStateAndAllowsUnreadyIntermediateSamples() throws {
        let proof = accepted()
        let result = try MusicPlayerBridgeResponses.status(reply(["videoID": "TQqBjSAK52s", "ready": true, "playing": true, "paused": false,
            "positionSeconds": 2.25, "volume": 40, "muted": false]), accepted: proof)
        #expect(result.ready && result.playing && !result.paused && result.positionSeconds == 2.25 && result.volume == 40 && result.muted == false)
        let loading = try MusicPlayerBridgeResponses.status(reply(["ready": false, "playing": false, "paused": false]), accepted: proof)
        #expect(!loading.ready && loading.videoID == nil)
    }
    @Test func statusRejectsMismatchedDocumentAndMalformedState() {
        let good = reply(["videoID": "TQqBjSAK52s", "ready": true, "playing": true, "paused": false, "positionSeconds": 2.25, "volume": 40, "muted": false])
        for patch: [String: Any] in [["tabID": 11], ["windowID": 21], ["documentID": String(repeating: "2", count: 32)], ["ready": 1],
            ["playing": 1], ["paused": true], ["positionSeconds": -1], ["positionSeconds": true], ["volume": 101], ["volume": true],
            ["muted": 1], ["videoID": "bad"], ["url": "https://example.com"], ["extra": true]] {
            #expect(throws: (any Error).self) { try MusicPlayerBridgeResponses.status(good.merging(patch) { _, value in value }, accepted: accepted()) }
        }
    }
}
