import Foundation
import Testing
@testable import RemoteMacReceiver

struct MusicBridgeWireTests {
    @Test func frameRoundTripsSplitInputAndRejectsOversizedFrames() throws {
        let original: [String: Any] = ["kind": "hello", "version": 1, "instanceID": UUID().uuidString]
        let data = try MusicBridgeWire.frame(original)
        var decoder = MusicBridgeWire.Decoder()
        #expect(try decoder.append(data.prefix(2)).isEmpty)
        let messages = try decoder.append(data.dropFirst(2))
        #expect(messages.count == 1 && messages[0]["kind"] as? String == "hello")
        #expect(throws: MusicBridgeWire.Failure.oversized) {
            _ = try MusicBridgeWire.frame(["value": String(repeating: "a", count: 17_000)])
        }
        var invalid = MusicBridgeWire.Decoder()
        #expect(throws: MusicBridgeWire.Failure.oversized) {
            _ = try invalid.append(Data([1, 0, 1, 0]))
        }
    }

    @Test func concatenatedFramesAreDecodedAndIncompleteTailIsRetained() throws {
        let a = try MusicBridgeWire.frame(["kind": "ready"])
        let b = try MusicBridgeWire.frame(["kind": "reply"])
        var decoder = MusicBridgeWire.Decoder()
        let first = try decoder.append(a + b.prefix(6))
        #expect(first.count == 1 && first[0]["kind"] as? String == "ready")
        let last = try decoder.append(b.dropFirst(6))
        #expect(last.count == 1 && last[0]["kind"] as? String == "reply")
    }

    @Test func malformedOrZeroLengthJSONIsRejected() throws {
        var decoder = MusicBridgeWire.Decoder()
        #expect(throws: MusicBridgeWire.Failure.invalidMessage) { _ = try decoder.append(Data([0,0,0,0])) }
        var invalid = MusicBridgeWire.Decoder()
        #expect(throws: MusicBridgeWire.Failure.invalidMessage) { _ = try invalid.append(Data([1,0,0,0,255])) }
    }

    @Test func navigationTargetsAreOnlyCanonicalMusicWatchURLs() {
        #expect(MusicBridgeWire.isWatchURL("https://music.youtube.com/watch?v=-u-nzTDFiSQ"))
        for url in ["http://music.youtube.com/watch?v=-u-nzTDFiSQ", "https://evil.test/watch?v=-u-nzTDFiSQ", "https://music.youtube.com/search?q=hello", "https://music.youtube.com/watch?v=bad", "https://music.youtube.com/watch?v=-u-nzTDFiSQ&unknown=abc", "https://name@music.youtube.com/watch?v=-u-nzTDFiSQ", "https://music.youtube.com:443/watch?v=-u-nzTDFiSQ", "https://music.youtube.com/watch?v=-u-nzTDFiSQ#x"] {
            #expect(!MusicBridgeWire.isWatchURL(url))
        }
        #expect(MusicBridgeWire.isWatchURL("https://music.youtube.com/watch?v=-u-nzTDFiSQ&autoplay=1&list=PL123&start=15"))
        #expect(MusicBridgeWire.isWatchURL("https://music.youtube.com/watch?list=PL123&autoplay=1"))
    }

    @Test func enrollmentPinsOneInstanceAndExpiresWithoutTakingOver() throws {
        let first = UUID().uuidString, second = UUID().uuidString
        #expect(try MusicBridgeWire.admittedInstance(stored: nil, incoming: first, expiresAt: 1000, now: 999) == first)
        #expect(try MusicBridgeWire.admittedInstance(stored: first, incoming: first, expiresAt: 1000, now: 2000) == first)
        #expect(throws: MusicBridgeWire.Failure.unpaired) { _ = try MusicBridgeWire.admittedInstance(stored: first, incoming: second, expiresAt: 3000, now: 2000) }
        #expect(throws: MusicBridgeWire.Failure.unpaired) { _ = try MusicBridgeWire.admittedInstance(stored: nil, incoming: first, expiresAt: 1000, now: 1000) }
        #expect(throws: MusicBridgeWire.Failure.invalidMessage) { _ = try MusicBridgeWire.admittedInstance(stored: nil, incoming: "bad", expiresAt: 1000, now: 999) }
    }
}
