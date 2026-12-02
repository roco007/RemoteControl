import Foundation
import Testing
@testable import RemoteMacReceiver

struct YouTubeVideoResolverTests {
    @Test(.enabled(if: ProcessInfo.processInfo.environment["REMOTE_MAC_RUN_YOUTUBE_RESOLVER_PROBE"] == "1"))
    func anonymousLiveDefaultBootstrapProbe() async throws {
        for query in ["bb ki vines latest", "bb ki vines playlist"] {
            let resolver = YouTubeVideoResolver()
            let selection: YouTubeMediaSelection = try await withCheckedThrowingContinuation { continuation in
                _ = resolver.resolve(query, ProcessInfo.processInfo.systemUptime + 8, { true }) { continuation.resume(with: $0) }
            }
            #expect(selection.service == .video && selection.isValid)
            #expect(selection.isPlaylist == YouTubeVideoResolver.requestsPlaylist(query))
            let id = selection.playlistID ?? selection.videoID!
            print("anonymous_youtube_probe service=youtube kind=\(selection.isPlaylist ? "playlist" : "video") id=\(id) video=\(selection.videoID ?? "none") default_bootstrap=true")
        }
    }
    @Test(arguments: [false, true])
    func malformedOrOversizedBootstrapCannotSendASearch(_ oversized: Bool) {
        var requests = 0, failures: [YouTubeVideoResolver.Failure] = []
        let resolver = YouTubeVideoResolver(transport: { _, limit, done in
            requests += 1
            let data = oversized ? Data(repeating: 65, count: limit + 1) : Data("missing client version".utf8)
            done(.success(.init(statusCode: 200, data: data))); return {}
        }, now: { 0 }, schedule: { _, _ in {} })
        _ = resolver.resolve("example", 25, { true }) {
            if case .failure(let error) = $0, let failure = error as? YouTubeVideoResolver.Failure { failures.append(failure) }
            else { Issue.record("Invalid bootstrap produced a target") }
        }
        #expect(requests == 1 && failures == [.unavailable])
    }
    @Test func defaultBootstrapUsesAnonymousBoundedHTMLThenAnonymousWebSearch() throws {
        var requests: [URLRequest] = [], limits: [Int] = [], results: [Result<YouTubeMediaSelection, Error>] = []
        let resolver = YouTubeVideoResolver(transport: { request, limit, done in
            requests.append(request); limits.append(limit)
            let data = request.httpMethod == "GET" ? Data(#"{"INNERTUBE_CLIENT_VERSION":"2.20261029.11.00"}"#.utf8)
                : VideoResolverFixture.search([VideoResolverFixture.video("AbCdEf012_-", title: "Result")])
            done(.success(.init(statusCode: 200, data: data))); return {}
        }, now: { 0 }, schedule: { _, _ in {} })
        _ = resolver.resolve("bb ki vines latest", 25, { true }) { results.append($0) }
        #expect(requests.count == 2 && requests.first?.url?.absoluteString == "https://www.youtube.com/")
        #expect(limits == [2 * 1_024 * 1_024, 2 * 1_024 * 1_024])
        #expect(requests.allSatisfy { !$0.httpShouldHandleCookies && $0.value(forHTTPHeaderField: "Cookie") == nil && $0.value(forHTTPHeaderField: "Authorization") == nil })
        #expect(results.count == 1)
        let selected = try results.first?.get()
        #expect(selected?.videoID == "AbCdEf012_-")
    }

    @Test func directVideoResultsUseTheYouTubeServiceAndIgnoreNestedPromotions() throws {
        let data = VideoResolverFixture.search([
            ["adSlotRenderer": ["videoRenderer": ["videoId": "AdAdAd012_-", "title": ["simpleText": "Advertisement"]]]],
            VideoResolverFixture.video("AbCdEf012_-", title: "First actual video"),
            VideoResolverFixture.video("ZyXwVu987_-", title: "Later video"),
        ])
        let result = try YouTubeVideoResolver.parseSearch(data)
        #expect(result.service == .video && result.videoID == "AbCdEf012_-")
        #expect(result.title == "First actual video")
        #expect(result.watchURL.absoluteString == "https://www.youtube.com/watch?v=AbCdEf012_-")
    }

    @Test func modernPlaylistRequiresItsTypedIdentityToMatchThePlayEndpoint() throws {
        let data = VideoResolverFixture.search([
            VideoResolverFixture.video("AbCdEf012_-", title: "Never substitute a video"),
            VideoResolverFixture.playlist("PLbad", endpoint: "PLother"),
            VideoResolverFixture.playlist("PLfixture", endpoint: "PLfixture"),
        ])
        let result = try YouTubeVideoResolver.parseSearch(data, playlist: true)
        #expect(result.service == .video && result.playlistID == "PLfixture")
        #expect(result.watchURL.absoluteString == "https://www.youtube.com/watch?v=AbCdEf012_-&list=PLfixture")
        #expect(result.videoID == "AbCdEf012_-")
    }

    @Test func playlistWithoutAnEndpointFirstVideoCannotBecomeAnUnrelatedSong() {
        let legacy: [String: Any] = ["playlistRenderer": ["playlistId": "PLlegacy", "title": ["simpleText": "Missing first video"]]]
        var modern = VideoResolverFixture.playlist("PLfixture", endpoint: "PLfixture")
        var lockup = modern["lockupViewModel"] as! [String: Any]
        lockup["rendererContext"] = ["commandContext": ["onTap": ["innertubeCommand": ["watchEndpoint": ["playlistId": "PLfixture"]]]]]
        modern["lockupViewModel"] = lockup
        var missingEndpoint = modern
        lockup.removeValue(forKey: "rendererContext"); missingEndpoint["lockupViewModel"] = lockup
        for first in [legacy, modern, missingEndpoint] {
            #expect(throws: YouTubeVideoResolver.Failure.playlistUnavailable) {
                try YouTubeVideoResolver.parseSearch(VideoResolverFixture.search([first,
                    VideoResolverFixture.video("ZyXwVu987_-", title: "Do not substitute"),
                    VideoResolverFixture.playlist("PLlater", endpoint: "PLlater")]), playlist: true)
            }
        }
    }
    @Test func resolvedYouTubePlaylistMustRetainBothValidIdentitiesWhileMusicStaysListOnly() {
        #expect(YouTubeMediaSelection(target: .playlist("PLfixture"), title: "Music playlist").isValid)
        #expect(!YouTubeMediaSelection(target: .playlist("PLfixture"), title: "No first video", service: .video).isValid)
        for (list, video) in [("PLfixture", "short"), ("bad/list", "AbCdEf012_-")] {
            #expect(!YouTubeMediaSelection(target: .playlistStartingAt(playlistID: list, videoID: video), title: "Invalid", service: .video).isValid)
        }
        #expect(!YouTubeMediaSelection(target: .playlistStartingAt(playlistID: "PLfixture", videoID: "AbCdEf012_-"), title: "Cross service").isValid)
    }
    @Test func playlistQueriesDoNotFallBackToVideosOrUntypedLockups() {
        var item = VideoResolverFixture.playlist("PLfixture", endpoint: "PLfixture")
        var lockup = item["lockupViewModel"] as! [String: Any]
        lockup["contentType"] = "LOCKUP_CONTENT_TYPE_CHANNEL"; item["lockupViewModel"] = lockup
        #expect(throws: YouTubeVideoResolver.Failure.noResults) {
            try YouTubeVideoResolver.parseSearch(VideoResolverFixture.search([item, VideoResolverFixture.video("AbCdEf012_-", title: "Song")]), playlist: true)
        }
    }

    @Test func legacyPlaylistAndModernVideoUseOnlyTheirDirectTypedItems() throws {
        let playlist = try YouTubeVideoResolver.parseSearch(VideoResolverFixture.search([
            ["playlistRenderer": ["playlistId": "PLlegacy", "title": ["simpleText": "Legacy playlist"],
                "navigationEndpoint": ["watchEndpoint": ["playlistId": "PLlegacy", "videoId": "AbCdEf012_-"]]]],
        ]), playlist: true)
        #expect(playlist.playlistID == "PLlegacy" && playlist.videoID == "AbCdEf012_-")
        #expect(playlist.watchURL.absoluteString == "https://www.youtube.com/watch?v=AbCdEf012_-&list=PLlegacy")
        let video = try YouTubeVideoResolver.parseSearch(VideoResolverFixture.search([
            ["lockupViewModel": ["contentType": "LOCKUP_CONTENT_TYPE_VIDEO", "contentId": "AbCdEf012_-",
                "metadata": ["lockupMetadataViewModel": ["title": ["content": "Modern video"]]],
                "rendererContext": ["commandContext": ["onTap": ["innertubeCommand": ["watchEndpoint": ["videoId": "AbCdEf012_-"]]]]]]],
        ]))
        #expect(video.videoID == "AbCdEf012_-" && video.title == "Modern video")
    }

    @Test(arguments: ["", "bad/id", "short", "AbCdEf012_-x"])
    func invalidVideoIdentifiersCannotProduceWatchTargets(_ id: String) {
        #expect(throws: YouTubeVideoResolver.Failure.noResults) {
            try YouTubeVideoResolver.parseSearch(VideoResolverFixture.search([VideoResolverFixture.video(id, title: "Invalid")]))
        }
    }

    @Test func anonymousSearchPreservesLatestQueryAndUsesTheBoundedWebContract() throws {
        let f = VideoResolverFixture()
        _ = f.resolve("bb ki vines latest video")
        let request = try #require(f.requests.first)
        #expect(request.url?.absoluteString == "https://www.youtube.com/youtubei/v1/search?prettyPrint=false")
        #expect(request.httpMethod == "POST" && request.value(forHTTPHeaderField: "X-Youtube-Client-Name") == "1")
        #expect(request.value(forHTTPHeaderField: "Cookie") == nil && request.value(forHTTPHeaderField: "Authorization") == nil)
        #expect(f.limits == [2 * 1_024 * 1_024])
        let body = try #require(try JSONSerialization.jsonObject(with: request.httpBody!) as? [String: Any])
        #expect(body["query"] as? String == "bb ki vines latest video" && body["params"] == nil)
        let context = try #require(body["context"] as? [String: Any])
        let client = try #require(context["client"] as? [String: Any])
        #expect(client["clientName"] as? String == "WEB" && client["clientVersion"] as? String == "2.20261029.11.00")
        f.respond(VideoResolverFixture.search([VideoResolverFixture.video("AbCdEf012_-", title: "First video")]))
        f.respond(VideoResolverFixture.search([VideoResolverFixture.video("ZyXwVu987_-", title: "Late duplicate")]))
        let selected = try f.results.first?.get()
        #expect(f.results.count == 1 && selected?.videoID == "AbCdEf012_-")
    }

    @Test func playlistMarkerPreservesQueryAndNeverReplaysAFailedLookup() throws {
        let f = VideoResolverFixture(); _ = f.resolve("bb ki vines play lists")
        f.respond(VideoResolverFixture.search([VideoResolverFixture.video("AbCdEf012_-", title: "Only video")]))
        #expect(f.requests.count == 1 && f.results.count == 1)
        if case .failure(let error)? = f.results.first { #expect(error as? YouTubeVideoResolver.Failure == .noResults) }
        else { Issue.record("Playlist request substituted a video") }
    }

    @Test func canceledOrExpiredResolutionCannotDeliverALateTarget() {
        for canceled in [true, false] {
            let f = VideoResolverFixture(); let cancel = f.resolve("video")
            if canceled { cancel() } else { f.now = 6; f.timer?() }
            f.respond(VideoResolverFixture.search([VideoResolverFixture.video("AbCdEf012_-", title: "Late video")]))
            #expect(f.results.count == 1 && f.cancellations == 1)
            if case .success? = f.results.first { Issue.record("Late resolution succeeded") }
        }
    }
}

private final class VideoResolverFixture {
    var now: TimeInterval = 0
    var requests: [URLRequest] = [], limits: [Int] = []
    var results: [Result<YouTubeMediaSelection, Error>] = []
    var response: ((Result<YouTubeVideoResolver.Response, Error>) -> Void)?
    var timer: (() -> Void)?, cancellations = 0
    lazy var resolver = YouTubeVideoResolver(clientVersion: "2.20261029.11.00", transport: { [unowned self] request, limit, completion in
        requests.append(request); limits.append(limit); response = completion
        return { [weak self] in self?.cancellations += 1 }
    }, now: { [unowned self] in now }, schedule: { [unowned self] _, work in timer = work; return {} })
    func resolve(_ query: String) -> () -> Void { resolver.resolve(query, 25, { true }) { [weak self] in self?.results.append($0) } }
    func respond(_ data: Data) { response?(.success(.init(statusCode: 200, data: data))) }
    static func search(_ items: [[String: Any]]) -> Data {
        try! JSONSerialization.data(withJSONObject: ["contents": ["twoColumnSearchResultsRenderer": ["primaryContents": [
            "sectionListRenderer": ["contents": [["itemSectionRenderer": ["contents": items]]]],
        ]]]])
    }
    static func video(_ id: String, title: String) -> [String: Any] { ["videoRenderer": ["videoId": id, "title": ["runs": [["text": title]]]]] }
    static func playlist(_ id: String, endpoint: String) -> [String: Any] {
        ["lockupViewModel": ["contentType": "LOCKUP_CONTENT_TYPE_PLAYLIST", "contentId": id,
            "metadata": ["lockupMetadataViewModel": ["title": ["content": "Playlist"]]],
            "rendererContext": ["commandContext": ["onTap": ["innertubeCommand": ["watchEndpoint": ["playlistId": endpoint, "videoId": "AbCdEf012_-"]]]]],
        ]]
    }
}
