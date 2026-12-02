import Foundation
import Testing
@testable import RemoteMacReceiver

struct SharedYouTubePresentationTests {
    @Test func SharedVideoWaitsForPlaybackThenBringsAppForward() throws {
        let target = try #require(try YouTubeMediaTarget.resolve(URL(string: "https://youtu.be/dQw4w9WgXcQ")!))
        var played: ((Bool, String?) -> Void)?
        var shown: ((Bool, String?) -> Void)?
        var activated = 0
        var completed = false
        YouTubeWebAppLauncher.openSharedLink(target, play: { _, done in played = done }, activate: { actual, done in
            #expect(actual == target)
            activated += 1
            shown = done
        }) { ok, _ in completed = ok }
        #expect(activated == 0 && !completed)
        played?(true, "Playing")
        #expect(activated == 1 && !completed)
        shown?(true, nil)
        #expect(completed)
    }

    @Test func MusicSearchAndFailedPlaybackDoNotActivate() throws {
        for (url, success) in [("https://music.youtube.com/watch?v=gmoucRvDfIk", true),
                               ("https://www.youtube.com/results?search_query=test", true),
                               ("https://youtu.be/dQw4w9WgXcQ", false)] {
            let target = try #require(try YouTubeMediaTarget.resolve(URL(string: url)!))
            var result: Bool?
            YouTubeWebAppLauncher.openSharedLink(target, play: { _, done in done(success, nil) }, activate: { _, _ in
                Issue.record("Unexpected activation")
            }) { ok, _ in result = ok }
            #expect(result == success)
        }
    }
}

struct SharedYouTubeFullscreenTests {
    @Test func FullscreenControlsAreIdempotentAndExcludeWindowMenuItems() {
        #expect(YouTubeSharedVideoPresentation.isEnterFullscreen("Full screen (f)"))
        #expect(YouTubeSharedVideoPresentation.isExitFullscreen("Exit full screen (f)"))
        #expect(!YouTubeSharedVideoPresentation.isEnterFullscreen("Exit full screen (f)"))
        #expect(!YouTubeSharedVideoPresentation.isEnterFullscreen("Enter Full Screen"))
    }
    @Test func FullscreenOnlyTargetsRequestedVideoAndPlaylist() {
        let target = URL(string: "https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PLtest")!
        #expect(YouTubeSharedVideoPresentation.matchesVideo(URL(string: "https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PLtest&t=5")!, target: target))
        #expect(!YouTubeSharedVideoPresentation.matchesVideo(URL(string: "https://www.youtube.com/watch?v=gmoucRvDfIk&list=PLtest")!, target: target))
        #expect(!YouTubeSharedVideoPresentation.matchesVideo(URL(string: "https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=PLtest")!, target: target))
    }
}
