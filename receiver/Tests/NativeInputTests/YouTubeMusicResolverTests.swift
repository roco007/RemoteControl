import Foundation
import Testing
@testable import RemoteMacReceiver

struct YouTubeMusicResolverTests {
    @Test(arguments: ["arijit singh playlist", "ARJIT SINGH PLAYLISTS", "play list arijit singh", "arijit singh play lists"])
    func explicitPlaylistQuerySelectsFirstValidPlaylistAndPreservesInput(_ query: String) throws {
        let test = MusicResolverFixture(clientVersion: "1.20261027.10.00")
        _ = test.resolve(query)
        let request = try #require(test.requests.first)
        let body = try #require(try JSONSerialization.jsonObject(with: request.httpBody ?? Data()) as? [String: Any])
        #expect(body["input"] as? String == query)
        test.respond(0, data: MusicResolverFixture.suggestions([
            [MusicResolverFixture.item("AbCdEf012_-", title: "Song result")],
            [MusicResolverFixture.playlist("invalid/id", title: "Invalid"),
             MusicResolverFixture.playlist("RDCLAK5uy_fixture-Playlist_1", title: "Spotlight: Test Artist"),
             MusicResolverFixture.playlist("PLlater", title: "Later playlist")],
        ]))
        let selection = try #require(test.results.first).get()
        #expect(selection.watchURL.absoluteString == "https://music.youtube.com/watch?list=RDCLAK5uy_fixture-Playlist_1")
        #expect(selection.title == "Spotlight: Test Artist")
        #expect(test.requests.count == 1 && test.results.count == 1)
    }

    @Test(arguments: ["", "bad/id", "bad%20id", "bad id", "bad\nid", "badé", String(repeating: "A", count: 257)])
    func invalidPlaylistIdentifiersNeverFallBackToSongs(_ playlistID: String) {
        let test = MusicResolverFixture(clientVersion: "1.20261027.10.00")
        _ = test.resolve("artist playlist")
        test.respond(0, data: MusicResolverFixture.suggestions([[MusicResolverFixture.playlist(playlistID, title: "Invalid"),
            MusicResolverFixture.item("AbCdEf012_-", title: "A song is not the requested playlist")]]))
        if case .failure(let error)? = test.results.first { #expect(error as? YouTubeMusicResolver.Failure == .noResults) }
        else { Issue.record("A playlist request must not return a song or an invalid playlist.") }
    }

    @Test(arguments: ["first song", "myplaylist", "playlisting", "playlist_2026", "playlists2"])
    func ordinarySongQueriesDoNotSelectPlaylistOverlays(_ query: String) throws {
        let test = MusicResolverFixture(clientVersion: "1.20261027.10.00")
        _ = test.resolve(query)
        test.respond(0, data: MusicResolverFixture.suggestions([[MusicResolverFixture.playlist("PLfirst", title: "First playlist"),
            MusicResolverFixture.item("AbCdEf012_-", title: "Song")]]))
        #expect(try test.results.first?.get().watchURL.absoluteString == "https://music.youtube.com/watch?v=AbCdEf012_-")
    }

    @Test(arguments: ["P", String(repeating: "A", count: 256)])
    func playlistIDBoundsMatchTheExistingWatchURLContract(_ playlistID: String) throws {
        let test = MusicResolverFixture(clientVersion: "1.20261027.10.00")
        _ = test.resolve("artist playlist")
        test.respond(0, data: MusicResolverFixture.suggestions([[MusicResolverFixture.playlist(playlistID, title: "Playlist")]]))
        #expect(try test.results.first?.get().watchURL.absoluteString == "https://music.youtube.com/watch?list=" + playlistID)
    }

    @Test func findsFirstValidPlayableOverlayAcrossAllSuggestionSections() throws {
        let data = MusicResolverFixture.suggestions([
            [["searchSuggestionRenderer": ["suggestion": ["runs": [["text": "words only"]]]]], MusicResolverFixture.item("too-short", title: "Invalid")],
            [MusicResolverFixture.item("AbCdEf012_-", title: "First song"), MusicResolverFixture.item("ZyXwVu987_-", title: "Later song")],
        ])
        let track = try YouTubeMusicResolver.parseSuggestions(data)
        #expect(track.videoID == "AbCdEf012_-")
        #expect(track.title == "First song")
        #expect(track.watchURL.absoluteString == "https://music.youtube.com/watch?v=AbCdEf012_-")
    }

    @Test(arguments: ["", "short", "AbCdEf012_-x", "AbCdEf012/!", "AbCdEf012\n-", "AbCdEf012é"])
    func invalidVideoIdentifiersCannotProduceWatchURLs(_ videoID: String) {
        let data = MusicResolverFixture.suggestions([[MusicResolverFixture.item(videoID, title: "Invalid")]])
        #expect(throws: YouTubeMusicResolver.Failure.noResults) { try YouTubeMusicResolver.parseSuggestions(data) }
    }

    @Test func titleUsesOnlyTheFirstFlexColumnAndRemovesControlCharacters() throws {
        var item = MusicResolverFixture.item("AbCdEf012_-", title: "First\n song")
        var renderer = item["musicResponsiveListItemRenderer"] as! [String: Any]
        var columns = renderer["flexColumns"] as! [[String: Any]]
        columns.append(["musicResponsiveListItemFlexColumnRenderer": ["text": ["runs": [["text": "Artist column"]]]]])
        renderer["flexColumns"] = columns; item["musicResponsiveListItemRenderer"] = renderer
        let track = try YouTubeMusicResolver.parseSuggestions(MusicResolverFixture.suggestions([[item]]))
        #expect(!track.title.contains("Artist column") && !track.title.contains("\n"))
        #expect(track.title.contains("First") && track.title.contains("song"))
    }

    @Test func bootstrapAcceptsOnlyBoundedNumericVersionValues() throws {
        #expect(try YouTubeMusicResolver.parseClientVersion(Data(#"<script>{"INNERTUBE_CLIENT_VERSION":"1.20261027.10.00"}</script>"#.utf8)) == "1.20261027.10.00")
        for raw in [#"{"INNERTUBE_CLIENT_VERSION":"1.bad"}"#, #"{"INNERTUBE_CLIENT_VERSION":""}"#, "not a bootstrap"] {
            #expect(throws: YouTubeMusicResolver.Failure.unavailable) { try YouTubeMusicResolver.parseClientVersion(Data(raw.utf8)) }
        }
    }

    @Test func sendsAnAnonymousSuggestionsRequestAndCompletesOnlyOnce() throws {
        let test = MusicResolverFixture(clientVersion: "1.20261027.10.00")
        _ = test.resolve("First song")
        let request = try #require(test.requests.first)
        #expect(test.requests.count == 1 && request.httpMethod == "POST")
        #expect(request.url?.absoluteString == "https://music.youtube.com/youtubei/v1/music/get_search_suggestions?prettyPrint=false")
        #expect(request.value(forHTTPHeaderField: "Authorization") == nil && request.value(forHTTPHeaderField: "Cookie") == nil)
        #expect(request.value(forHTTPHeaderField: "X-Youtube-Client-Name") == "67")
        #expect(request.value(forHTTPHeaderField: "Origin") == "https://music.youtube.com")
        #expect(request.timeoutInterval > 0 && request.timeoutInterval <= 6)
        let body = try #require(try JSONSerialization.jsonObject(with: request.httpBody ?? Data()) as? [String: Any])
        #expect(body["input"] as? String == "First song")
        let context = try #require(body["context"] as? [String: Any])
        let client = try #require(context["client"] as? [String: Any])
        #expect(client["clientName"] as? String == "WEB_REMIX")
        #expect(client["clientVersion"] as? String == "1.20261027.10.00")
        test.respond(0, data: MusicResolverFixture.validResponse)
        test.respond(0, data: MusicResolverFixture.validResponse)
        #expect(test.results.count == 1)
        #expect(try test.results.first?.get().videoID == "AbCdEf012_-")
    }

    @Test func publicBootstrapVersionIsCachedAndExpiresWithoutRetainingResponseData() throws {
        let test = MusicResolverFixture()
        _ = test.resolve("one")
        #expect(test.requests.first?.httpMethod == "GET")
        #expect(test.requests.first?.url?.absoluteString == "https://music.youtube.com/")
        test.respond(0, data: MusicResolverFixture.bootstrap)
        #expect(test.requests.count == 2 && test.requests.dropFirst(1).first?.httpMethod == "POST")
        test.respond(1, data: MusicResolverFixture.validResponse)
        _ = test.resolve("two")
        #expect(test.requests.count == 3 && test.requests.dropFirst(2).first?.httpMethod == "POST")
        test.respond(2, data: MusicResolverFixture.validResponse)
        test.now += 6 * 60 * 60 + 1
        _ = test.resolve("three")
        #expect(test.requests.count == 4 && test.requests.dropFirst(3).first?.httpMethod == "GET")
    }

    @Test(arguments: [302, 401, 403, 429, 500])
    func unsuccessfulHTTPResponsesNeverRetryOrExposeTheirBodies(_ status: Int) {
        let test = MusicResolverFixture(clientVersion: "1.20261027.10.00")
        _ = test.resolve("one")
        test.respond(0, status: status, data: Data("private_fixture_response".utf8))
        #expect(test.requests.count == 1 && test.results.count == 1)
        if case .failure(let error)? = test.results.first {
            #expect(!error.localizedDescription.contains("private_fixture_response"))
        } else { Issue.record("Expected a sanitized failure") }
    }

    @Test func oversizedResponseAndInvalidJSONCannotReturnATrack() {
        for data in [Data(repeating: 32, count: 2 * 1_024 * 1_024 + 1), Data("not JSON".utf8)] {
            let test = MusicResolverFixture(clientVersion: "1.20261027.10.00")
            _ = test.resolve("one"); test.respond(0, data: data)
            #expect(test.results.count == 1)
            if case .success? = test.results.first { Issue.record("Untrusted response was accepted") }
        }
    }

    @Test func cancellationStopsTransportAndIgnoresLateCallbacks() {
        let test = MusicResolverFixture(clientVersion: "1.20261027.10.00")
        let cancel = test.resolve("one")
        cancel(); cancel(); test.respond(0, data: MusicResolverFixture.validResponse)
        #expect(test.results.count == 1 && test.cancelCounts.first == 1)
        if case .failure(let error)? = test.results.first { #expect(error as? YouTubeMusicResolver.Failure == .canceled) }
        else { Issue.record("Cancellation reported success") }
    }

    @Test func oneDeadlineCoversBootstrapAndSuggestionsAndRejectsLateSuccess() {
        let test = MusicResolverFixture()
        _ = test.resolve("one", deadline: 2)
        test.now = 1.5; test.respond(0, data: MusicResolverFixture.bootstrap)
        #expect(test.requests.count == 2 && (test.requests.dropFirst(1).first?.timeoutInterval ?? 100) <= 0.5)
        test.advance(to: 2)
        test.respond(1, data: MusicResolverFixture.validResponse)
        #expect(test.results.count == 1 && test.cancelCounts.dropFirst(1).first == 1)
        if case .failure(let error)? = test.results.first { #expect(error as? YouTubeMusicResolver.Failure == .timedOut) }
        else { Issue.record("Expired operation reported success") }
    }

    @Test func staleRequestCannotStartOrAdvanceToSuggestions() {
        let test = MusicResolverFixture(); test.current = false
        _ = test.resolve("one")
        #expect(test.requests.isEmpty && test.results.count == 1)
        test.current = true; _ = test.resolve("two")
        test.current = false; test.respond(0, data: MusicResolverFixture.bootstrap)
        #expect(test.requests.count == 1 && test.results.count == 2)
        if case .success? = test.results.last { Issue.record("Stale request reported success") }
    }
}

private final class MusicResolverFixture {
    var now: TimeInterval = 0, current = true
    var requests: [URLRequest] = [], limits: [Int] = [], cancelCounts: [Int] = []
    var callbacks: [(Result<YouTubeMusicResolver.Response, Error>) -> Void] = []
    var results: [Result<YouTubeMusicSelection, Error>] = []
    private var timers: [(TimeInterval, () -> Void)] = []
    let clientVersion: String?
    init(clientVersion: String? = nil) { self.clientVersion = clientVersion }
    lazy var resolver = YouTubeMusicResolver(clientVersion: clientVersion, transport: { [unowned self] request, maxBytes, completion in
        let index = requests.count
        requests.append(request); limits.append(maxBytes); callbacks.append(completion); cancelCounts.append(0)
        return { [weak self] in self?.cancelCounts[index] += 1 }
    }, now: { [unowned self] in now }, schedule: { [unowned self] delay, work in
        let timer = MusicTimer(work: work); timers.append((now + delay, { timer.fire() }))
        return { timer.cancelled = true }
    })
    func resolve(_ query: String, deadline: TimeInterval? = nil) -> () -> Void {
        resolver.resolve(query, deadline ?? now + 30, { [weak self] in self?.current == true }) { [weak self] result in self?.results.append(result) }
    }
    func respond(_ index: Int, status: Int = 200, data: Data) {
        guard callbacks.indices.contains(index) else { Issue.record("Expected an issued request"); return }
        callbacks[index](.success(.init(statusCode: status, data: data)))
    }
    func advance(to time: TimeInterval) {
        now = time
        let due = timers.filter { $0.0 <= now }; timers.removeAll { $0.0 <= now }
        due.forEach { $0.1() }
    }
    static let bootstrap = Data(#"<script>{"INNERTUBE_CLIENT_VERSION":"1.20261027.10.00"}</script>"#.utf8)
    static var validResponse: Data { suggestions([[item("AbCdEf012_-", title: "First song")]]) }
    static func suggestions(_ sections: [[[String: Any]]]) -> Data {
        try! JSONSerialization.data(withJSONObject: ["contents": sections.map { ["searchSuggestionsSectionRenderer": ["contents": $0]] }])
    }
    static func item(_ videoID: String, title: String) -> [String: Any] {
        ["musicResponsiveListItemRenderer": [
            "overlay": ["musicItemThumbnailOverlayRenderer": ["content": ["musicPlayButtonRenderer": [
                "playNavigationEndpoint": ["watchEndpoint": ["videoId": videoID]],
            ]]]],
            "flexColumns": [["musicResponsiveListItemFlexColumnRenderer": ["text": ["runs": [["text": title]]]]]],
        ]]
    }
    static func playlist(_ playlistID: String, title: String) -> [String: Any] {
        ["musicResponsiveListItemRenderer": [
            "overlay": ["musicItemThumbnailOverlayRenderer": ["content": ["musicPlayButtonRenderer": [
                "playNavigationEndpoint": ["watchPlaylistEndpoint": ["playlistId": playlistID]],
            ]]]],
            "flexColumns": [["musicResponsiveListItemFlexColumnRenderer": ["text": ["runs": [["text": title]]]]]],
        ]]
    }
}

private final class MusicTimer {
    let work: () -> Void; var cancelled = false
    init(work: @escaping () -> Void) { self.work = work }
    func fire() { if !cancelled { work() } }
}
