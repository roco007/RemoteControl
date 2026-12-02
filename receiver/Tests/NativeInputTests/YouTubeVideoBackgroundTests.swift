import Foundation
import Testing
@testable import RemoteMacReceiver

struct YouTubeVideoBackgroundTests {
    private final class Fixture {
        let app = YouTubeWebAppLauncher.InstalledApplication(appID: "youtube", userDataDirectory: URL(fileURLWithPath: "/tmp/chrome"),
            profile: "Default", bundleURL: URL(fileURLWithPath: "/tmp/YouTube.app"), registeredProfiles: ["Default"])
        var time = 0.0, current = true, cold = false, frozen = false
        var inspections = 0, navigations = 0, launches = 0, minimizes = 0
        var mismatch: String?
        var target = YouTubeMediaTarget(application: "YouTube", url: URL(string: "https://www.youtube.com/watch?v=AbCdEf012_-&list=PLfixture")!, origin: "https://www.youtube.com")
        let document = "11111111111141118111111111111111"
        lazy var player = YouTubeMusicBackgroundPlayback(service: .video, inspect: { _, _, _ in
            self.inspections += 1
            if self.cold && self.inspections <= 2 { return nil }
            return .init(tabID: 10, windowID: 20, url: URL(string: self.mismatch == "tab_origin" ? "https://music.youtube.com/" : "https://www.youtube.com/")!, loaded: true,
                service: self.mismatch == "tab_service" ? .music : .video)
        }, navigate: { source, target, _, _, _ in
            self.navigations += 1
            return .init(id: UUID().uuidString, tabID: source.tabID, windowID: source.windowID, documentID: self.document,
                target: target.url, service: self.mismatch == "navigation_service" ? .music : .video)
        }, status: { _, _, _, _ in
            .init(tabID: 10, windowID: 20, documentID: self.document, url: self.target.url,
                videoID: "AbCdEf012_-", playlistID: self.mismatch == "playlist" ? "PLother" : "PLfixture", ready: true,
                playing: true, positionSeconds: self.frozen ? 0 : self.time, service: self.mismatch == "status_service" ? .music : .video)
        }, launch: { _, _, _ in self.launches += 1 }, minimize: { _, sample, _, _, _ in
            #expect(sample.service == .video && self.time > 0); self.minimizes += 1
        }, now: { self.time }, wait: { self.time += $0 })
        func run() throws -> MusicPlaybackConfirmation { try player.play(target, application: app, deadline: 1, isCurrent: { self.current }) }
    }
    @Test(arguments: [false, true])
    func videoUsesOneNavigationAndMinimizesOnlyItsColdLaunch(_ cold: Bool) throws {
        let f = Fixture(); f.cold = cold
        let result = try f.run()
        #expect(result.service == .video && result.videoID == "AbCdEf012_-" && result.playlistID == "PLfixture")
        #expect(f.navigations == 1 && f.launches == (cold ? 1 : 0) && f.minimizes == (cold ? 1 : 0))
    }
    @Test(arguments: ["tab_service", "tab_origin", "navigation_service", "status_service", "playlist"])
    func crossServiceAndPlaylistMismatchesCannotCompleteOrReplay(_ mismatch: String) {
        let f = Fixture(); f.mismatch = mismatch
        #expect(throws: YouTubeMusicBackgroundPlayback.Failure.changed) { try f.run() }
        #expect(f.navigations <= 1 && f.launches == 0 && f.minimizes == 0)
    }
    @Test func frozenVideoFailsWithoutRepeatedNavigation() {
        let f = Fixture(); f.frozen = true
        #expect(throws: YouTubeMusicBackgroundPlayback.Failure.unconfirmed) { try f.run() }
        #expect(f.navigations == 1 && f.minimizes == 0)
    }
    @Test(arguments: [YouTubeService.music, .video])
    func malformedDirectMediaNeverFallsThroughToForegroundOrBackgroundEffects(_ service: YouTubeService) throws {
        let target = try #require(try YouTubeMediaTarget.resolve(URL(string: service.origin + "/watch?v=short")!))
        var backgroundEffects = 0, foregroundEffects = 0
        #expect(throws: YouTubeMusicBackgroundPlayback.Failure.invalidTarget) {
            try YouTubeWebAppLauncher.routePlayback(target, background: { backgroundEffects += 1; return nil },
                foreground: { foregroundEffects += 1; return nil })
        }
        #expect(backgroundEffects == 0 && foregroundEffects == 0)
    }
    @Test func youtubeListOnlyLinksFailBeforeInspectingLaunchingOrNavigating() throws {
        let f = Fixture()
        f.target = try #require(try YouTubeMediaTarget.resolve(URL(string: "https://www.youtube.com/watch?list=PLfixture")!))
        #expect(throws: YouTubeMusicBackgroundPlayback.Failure.playlistNeedsVideo) { try f.run() }
        #expect(f.inspections == 0 && f.navigations == 0 && f.launches == 0 && f.minimizes == 0)
        var effects = 0
        #expect(throws: YouTubeMusicBackgroundPlayback.Failure.playlistNeedsVideo) {
            try YouTubeWebAppLauncher.routePlayback(f.target, background: { effects += 1; return nil }, foreground: { effects += 1; return nil })
        }
        #expect(effects == 0)
    }
    @Test func onlyExplicitSearchUsesTheForegroundRoute() throws {
        var backgroundEffects = 0, foregroundEffects = 0
        for url in ["https://www.youtube.com/watch?v=AbCdEf012_-", "https://music.youtube.com/watch?list=PLfixture",
                    "https://www.youtube.com/results?search_query=example"] {
            let target = try #require(try YouTubeMediaTarget.resolve(URL(string: url)!))
            _ = try YouTubeWebAppLauncher.routePlayback(target, background: { backgroundEffects += 1; return nil },
                foreground: { foregroundEffects += 1; return nil })
        }
        #expect(backgroundEffects == 2 && foregroundEffects == 1)
    }
    @Test func directWatchTargetsSelectBackgroundServiceWhileSearchRemainsExplicit() throws {
        for (url, expected) in [
            ("https://youtu.be/AbCdEf012_-", YouTubeService.video),
            ("https://www.youtube.com/watch?list=PLfixture", .video),
            ("https://music.youtube.com/watch?v=AbCdEf012_-", .music),
        ] {
            let target = try #require(try YouTubeMediaTarget.resolve(URL(string: url)!))
            #expect(YouTubeWebAppLauncher.backgroundService(for: target) == expected)
        }
        let search = try #require(try YouTubeMediaTarget.resolve(URL(string: "https://www.youtube.com/results?search_query=example")!))
        #expect(YouTubeWebAppLauncher.backgroundService(for: search) == nil)
    }
}
