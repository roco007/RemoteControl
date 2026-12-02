import Foundation
import CoreGraphics
import Testing
@testable import RemoteMacReceiver

struct YouTubeVisibleResultsTests {
    private func snapshot(music: Bool = false, nodes: [YouTubeAXNode]) -> YouTubeAXSnapshot {
        YouTubeAXSnapshot(token: "snapshot", identity: .init(bundleID: "registered", pid: 10, window: "window"),
            service: music ? .music : .video, documentURL: URL(string: music ? "https://music.youtube.com/search?q=lofi" : "https://www.youtube.com/results?search_query=lofi")!,
            viewport: CGRect(x: 0, y: 100, width: 900, height: 600), loaded: true, nodes: nodes)
    }
    private func link(_ id: String, video: String, x: CGFloat = 100, y: CGFloat, parent: String? = nil,
                      title: String? = nil, music: Bool = false) -> YouTubeAXNode {
        .init(id: id, parent: parent, role: "AXLink", title: title ?? id,
              url: URL(string: "https://\(music ? "music" : "www").youtube.com/watch?v=\(video)"),
              frame: CGRect(x: x, y: y, width: 180, height: 90), actions: ["AXPress"])
    }
    @Test func selectsFreshVisibleResultsInVisualOrderAndDeduplicatesThumbnailTitle() throws {
        let nodes = [link("below", video: "below", y: 800), link("right", video: "right", x: 400, y: 152),
                     link("left-image", video: "left", y: 150, title: "Play Left"),
                     link("left-title", video: "left", y: 170, title: "Left"), link("second-row", video: "next", y: 400)]
        let results = try YouTubeVisibleResults.candidates(in: snapshot(nodes: nodes))
        #expect(results.map(\.videoID) == ["left", "right", "next"])
        #expect(results.first?.title == "Left")
        let scrolled = snapshot(nodes: [link("left-image", video: "left", y: -200), link("second-row", video: "next", y: 120), link("below", video: "below", y: 400)])
        #expect(try YouTubeVisibleResults.candidate(ordinal: 2, in: scrolled).videoID == "below")
    }
    @Test func excludesNavigationPlayerAdsAndNonVideoURLs() throws {
        let nodes: [YouTubeAXNode] = [
            .init(id: "nav", role: "AXGroup", title: "Navigation"), .init(id: "player", role: "AXToolbar", title: "Player bar"),
            .init(id: "ad", role: "AXGroup", title: "Sponsored"),
            link("side", video: "side", y: 150, parent: "nav"), link("current", video: "current", y: 630, parent: "player"),
            link("advert", video: "advert", y: 150, parent: "ad"), link("real", video: "real", y: 300),
            .init(id: "channel", role: "AXLink", title: "Channel", url: URL(string: "https://www.youtube.com/@channel"), frame: CGRect(x: 100,y: 200,width: 100,height: 30), actions: ["AXPress"]),
        ]
        #expect(try YouTubeVisibleResults.candidates(in: snapshot(nodes: nodes)).map(\.videoID) == ["real"])
    }
    @Test func musicRequiresSongOrVideoCardMetadataAndRejectsEpisodesAndRadio() throws {
        var nodes: [YouTubeAXNode] = []
        for (index, kind) in ["Episode", "Song", "Video", "Playlist"].enumerated() {
            nodes.append(.init(id: kind, role: "AXGroup"))
            nodes.append(.init(id: kind + "-meta", parent: kind, role: "AXStaticText", title: "\(kind) • Artist"))
            nodes.append(link(kind + "-link", video: kind, y: CGFloat(120 + index * 110), parent: kind, music: true))
        }
        nodes.append(link("radio", video: "radio", y: 600, music: true))
        #expect(try YouTubeVisibleResults.candidates(in: snapshot(music: true, nodes: nodes)).map(\.videoID) == ["Song", "Video"])
    }
    @Test(arguments: ["Song  • ", "Song\u{00A0}\u{2009}• "])
    func musicRecognizesLiveSplitMetadataWithRepeatedWhitespace(_ metadata: String) throws {
        let nodes: [YouTubeAXNode] = [
            .init(id: "card", role: "AXGroup"),
            link("thumbnail", video: "teri-mitti", y: 150, parent: "card", title: "Play Teri Mitti - Arko", music: true),
            link("title", video: "teri-mitti", y: 175, parent: "card", title: "Teri Mitti", music: true),
            .init(id: "metadata", parent: "card", role: "AXGroup"),
            .init(id: "kind", parent: "metadata", role: "AXStaticText", title: metadata),
            .init(id: "artist", parent: "metadata", role: "AXLink", title: "Arko",
                  url: URL(string: "https://music.youtube.com/channel/UCArko"),
                  frame: CGRect(x: 100, y: 275, width: 90, height: 24), actions: ["AXPress"]),
            .init(id: "controls", parent: "card", role: "AXGroup"),
            .init(id: "play", parent: "controls", role: "AXButton", title: "Play Teri Mitti - Arko", actions: ["AXPress"]),
        ]
        let results = try YouTubeVisibleResults.candidates(in: snapshot(music: true, nodes: nodes))
        #expect(results.map(\.videoID) == ["teri-mitti"])
        #expect(results.first?.elementID == "title")
        #expect(results.first?.title == "Teri Mitti")
    }
    @Test(arguments: [false, true])
    func visibleWatchLinksDoNotRequireAdvertisedAXPress(_ music: Bool) throws {
        var visible = link("visible", video: "playable", y: 150, parent: "card", music: music)
        visible.actions = []
        var missingURL = link("missing-url", video: "missing-url", y: 250, parent: "card", music: music)
        missingURL.actions = []; missingURL.url = nil
        var disabled = link("disabled", video: "disabled", y: 350, parent: "card", music: music)
        disabled.actions = []; disabled.enabled = false
        var occluded = link("occluded", video: "occluded", y: 450, parent: "card", music: music)
        occluded.actions = []; occluded.hittable = false
        let nodes: [YouTubeAXNode] = [
            .init(id: "card", role: "AXGroup"),
            .init(id: "metadata", parent: "card", role: "AXStaticText", title: "Song • Artist"),
            visible, missingURL, disabled, occluded,
        ]

        #expect(try YouTubeVisibleResults.candidates(in: snapshot(music: music, nodes: nodes)).map(\.videoID) == ["playable"])
    }
    @Test func rejectsInvisibleDisabledWrongOriginAndAmbiguousOrdinal() throws {
        var disabled = link("disabled", video: "disabled", y: 150); disabled.enabled = false
        var outside = link("outside", video: "outside", y: 150); outside.frame.origin.x = 1000
        var wrong = link("wrong", video: "wrong", y: 150); wrong.url = URL(string: "https://evil.example/watch?v=wrong")
        let view = snapshot(nodes: [disabled, outside, wrong, link("only", video: "only", y: 300)])
        #expect(try YouTubeVisibleResults.candidates(in: view).map(\.videoID) == ["only"])
        #expect(throws: YouTubeNavigationFailure.self) { try YouTubeVisibleResults.candidate(ordinal: 2, in: view) }
        #expect(throws: YouTubeNavigationFailure.self) { try YouTubeVisibleResults.candidate(ordinal: 0, in: view) }
        #expect(throws: YouTubeNavigationFailure.self) { try YouTubeVisibleResults.candidate(ordinal: 21, in: view) }
    }
    @Test func clipsResultsToTheirScrollContainer() throws {
        let nodes: [YouTubeAXNode] = [.init(id: "clip", role: "AXScrollArea", frame: CGRect(x: 0, y: 100, width: 300, height: 120)),
            link("inside", video: "inside", y: 110, parent: "clip"), link("clipped", video: "clipped", y: 250, parent: "clip")]
        #expect(try YouTubeVisibleResults.candidates(in: snapshot(nodes: nodes)).map(\.videoID) == ["inside"])
    }
    @Test func excludesLocalSponsoredMarkerWithoutSuppressingOtherCards() throws {
        let nodes: [YouTubeAXNode] = [.init(id: "results", role: "AXGroup"),
            .init(id: "ad", parent: "results", role: "AXGroup"),
            .init(id: "sponsor", parent: "ad", role: "AXStaticText", title: "Sponsored"),
            link("ad-link", video: "advert", y: 150, parent: "ad"),
            .init(id: "normal", parent: "results", role: "AXGroup"), link("good-link", video: "good", y: 350, parent: "normal")]
        #expect(try YouTubeVisibleResults.candidates(in: snapshot(nodes: nodes)).map(\.videoID) == ["good"])
    }
    @Test func occludedFirstResultDoesNotShiftVisibleOrdinals() throws {
        var covered = link("covered", video: "covered", y: 110); covered.hittable = false
        let view = snapshot(nodes: [covered, link("visible-one", video: "one", y: 220), link("visible-two", video: "two", y: 400)])
        #expect(try YouTubeVisibleResults.candidate(ordinal: 2, in: view).videoID == "two")
    }
    @Test func mediaTitlesCannotImpersonateSongMetadataOrAdvertisingLabels() throws {
        let nodes: [YouTubeAXNode] = [.init(id: "card", role: "AXGroup"),
            .init(id: "meta", parent: "card", role: "AXStaticText", title: "Song • Artist"),
            link("real", video: "real", y: 200, parent: "card", title: "Sponsored", music: true),
            .init(id: "link-text", parent: "real", role: "AXStaticText", title: "Sponsored"),
            .init(id: "radio-card", role: "AXGroup"),
            link("radio", video: "radio", y: 400, parent: "radio-card", title: "Song", music: true)]
        #expect(try YouTubeVisibleResults.candidates(in: snapshot(music: true, nodes: nodes)).map(\.videoID) == ["real"])
    }
    @Test func musicPlayingMarkerBelongsToTheSameResultCard() {
        let nodes: [YouTubeAXNode] = [.init(id: "card", role: "AXGroup"),
            link("song", video: "song", y: 200, parent: "card", music: true),
            .init(id: "pause-song", parent: "card", role: "AXButton", title: "Pause Song - Artist"),
            .init(id: "player", role: "AXToolbar", title: "Player bar"),
            .init(id: "old-pause", parent: "player", role: "AXButton", title: "Pause")]
        #expect(YouTubeVisibleResults.playingResultIDs(in: snapshot(music: true, nodes: nodes)) == ["song"])
    }
    @Test func requiresSearchPageAndExactQueryReadiness() throws {
        var view = snapshot(nodes: [link("one", video: "one", y: 200)])
        let target = try #require(try YouTubeMediaTarget.resolve(view.documentURL))
        #expect(YouTubeVisibleResults.searchMatches(view, target: target))
        view.documentURL = URL(string: "https://www.youtube.com/results?search_query=another")!
        #expect(!YouTubeVisibleResults.searchMatches(view, target: target))
        view.documentURL = URL(string: "https://www.youtube.com/watch?v=one")!
        #expect(throws: YouTubeNavigationFailure.self) { try YouTubeVisibleResults.candidates(in: view) }
    }
}
