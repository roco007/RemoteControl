import Foundation
import Testing
@testable import RemoteMacReceiver

struct YouTubeMusicBackgroundPlaybackTests {
    private final class Fixture {
        let app = YouTubeWebAppLauncher.InstalledApplication(appID: "music", userDataDirectory: URL(fileURLWithPath: "/tmp/music"),
            profile: "Default", bundleURL: URL(fileURLWithPath: "/tmp/Music.app"), registeredProfiles: ["Default"])
        var target = YouTubeMediaTarget(application: "YouTube Music", url: URL(string: "https://music.youtube.com/watch?v=TQqBjSAK52s")!, origin: "https://music.youtube.com")
        let tab = MusicTabSnapshot(tabID: 10, windowID: 20, url: URL(string: "https://music.youtube.com/search?q=old")!, loaded: true)
        let document = "11111111111141118111111111111111"
        var time = 0.0, current = true
        var sessionState: ScreenLockState = .unlocked
        var inspections = 0, navigations = 0, statuses = 0, launches = 0, minimizes = 0
        var onInspect: (() throws -> MusicTabSnapshot?)?
        var onNavigate: (() throws -> Void)?
        var onStatus: (() throws -> MusicPlaybackStatus)?
        var onLaunch: (() throws -> Void)?
        var onMinimize: (() throws -> Void)?
        var afterWait: (() -> Void)?
        lazy var player = YouTubeMusicBackgroundPlayback(inspect: { _, _, allowed in
            #expect(allowed()); self.inspections += 1
            if let inspect = self.onInspect { return try inspect() }
            return self.tab
        }, navigate: { tab, target, _, _, allowed in
            #expect(allowed() && tab == self.tab && target == self.target); self.navigations += 1
            try self.onNavigate?()
            return .init(id: UUID().uuidString, tabID: tab.tabID, windowID: tab.windowID, documentID: self.document, target: target.url)
        }, status: { _, _, _, allowed in
            #expect(allowed()); self.statuses += 1
            return try self.onStatus?() ?? self.sample()
        }, launch: { _, _, _ in self.launches += 1; try self.onLaunch?() }, minimize: { navigation, sample, _, _, allowed in
            #expect(allowed() && self.statuses >= 2 && sample.ready && sample.playing)
            #expect(navigation.tabID == sample.tabID && navigation.windowID == sample.windowID && sample.url == self.tab.url)
            self.minimizes += 1; try self.onMinimize?()
        }, now: { self.time }, wait: {
            self.time += $0; self.afterWait?()
        })
        func sample(tabID: Int = 10, windowID: Int = 20, documentID: String? = nil, videoID: String? = "TQqBjSAK52s",
                    playlistID: String? = nil, ready: Bool = true, playing: Bool = true, position: Double? = nil) -> MusicPlaybackStatus {
            .init(tabID: tabID, windowID: windowID, documentID: documentID ?? document, url: tab.url, videoID: videoID,
                playlistID: playlistID, ready: ready, playing: playing, positionSeconds: position ?? time)
        }
        func run(deadline: Double = 3) throws -> MusicPlaybackConfirmation {
            try player.play(target, application: app, deadline: deadline,
                isCurrent: { self.current && YouTubeMusicBackgroundPlayback.permitsSession(self.sessionState) })
        }
    }
    @Test func existingTabNavigatesOnceThenConfirmsProgressWithoutLaunching() throws {
        let f = Fixture(); let result = try f.run()
        #expect(result == .init(tabID: 10, windowID: 20, videoID: "TQqBjSAK52s"))
        #expect(f.inspections == 1 && f.navigations == 1 && f.statuses >= 2 && f.launches == 0 && f.minimizes == 0)
    }
    @Test func lockedAndUnlockedMusicSessionsAreAdmittedButUnknownSessionIsNot() throws {
        #expect(YouTubeMusicBackgroundPlayback.permitsSession(.locked))
        #expect(YouTubeMusicBackgroundPlayback.permitsSession(.unlocked))
        #expect(!YouTubeMusicBackgroundPlayback.permitsSession(.unavailable))
        let locked = Fixture(); locked.sessionState = .locked
        _ = try locked.run()
        #expect(locked.navigations == 1 && locked.launches == 0 && locked.minimizes == 0)
        let unknown = Fixture(); unknown.sessionState = .unavailable
        #expect(throws: YouTubeMusicBackgroundPlayback.Failure.canceled) { try unknown.run() }
        #expect(unknown.inspections == 0 && unknown.navigations == 0)
    }
    @Test func coldLaunchMinimizesOnlyAfterExactPlaybackProgress() throws {
        let f = Fixture(); f.onInspect = {
            f.inspections <= 2 ? nil : .init(tabID: 10, windowID: 20, url: f.tab.url, loaded: f.time >= 0.6)
        }
        _ = try f.run()
        #expect(f.launches == 1 && f.navigations == 1 && f.minimizes == 1)
        #expect(f.time >= 0.8)
    }
    @Test func failedMinimizeReportsPlaybackConfirmedWithoutRetry() {
        let f = Fixture(); f.onInspect = { f.inspections <= 2 ? nil : f.tab }
        f.onMinimize = { throw YouTubeMusicTabBridge.Failure.navigationUncertain }
        #expect(throws: YouTubeMusicBackgroundPlayback.Failure.minimizeUnconfirmed) { try f.run() }
        #expect(f.launches == 1 && f.navigations == 1 && f.minimizes == 1)
        #expect(YouTubeMusicBackgroundPlayback.Failure.minimizeUnconfirmed.localizedDescription.contains("is playing"))
    }
    @Test func loadingTabIsPolledWithoutNavigationUntilReady() throws {
        let f = Fixture(); f.onInspect = {
            .init(tabID: 10, windowID: 20, url: f.tab.url, loaded: f.time >= 0.4)
        }
        f.onNavigate = { #expect(f.time >= 0.4) }
        _ = try f.run()
        #expect(f.inspections >= 3 && f.navigations == 1 && f.launches == 0 && f.minimizes == 0)
    }
    @Test func loadingTabReplacementNeverLaunchesOrDispatches() {
        let f = Fixture(); f.onInspect = {
            .init(tabID: f.inspections == 1 ? 10 : 11, windowID: 20, url: f.tab.url, loaded: f.inspections > 1)
        }
        #expect(throws: YouTubeMusicBackgroundPlayback.Failure.changed) { try f.run() }
        #expect(f.navigations == 0 && f.launches == 0 && f.minimizes == 0)
    }
    @Test func canceledOrExpiredReadinessCannotNavigateOrMinimize() {
        for cancel in [true, false] {
            let f = Fixture(); f.onInspect = { .init(tabID: 10, windowID: 20, url: f.tab.url, loaded: false) }
            if cancel { f.afterWait = { f.current = false } }
            #expect(throws: (any Error).self) { try f.run() }
            #expect(f.navigations == 0 && f.launches == 0 && f.minimizes == 0)
        }
    }
    @Test func cancellationAfterColdProgressCannotMinimize() {
        let f = Fixture(); f.onInspect = { f.inspections <= 2 ? nil : f.tab }
        f.onStatus = { if f.statuses >= 2 { f.current = false }; return f.sample() }
        #expect(throws: YouTubeMusicBackgroundPlayback.Failure.canceled) { try f.run() }
        #expect(f.navigations == 1 && f.minimizes == 0)
    }
    @Test func oldPlayerAndPausedPlayerOnlyCauseReadOnlyPolling() throws {
        let f = Fixture(); f.onStatus = {
            if f.statuses == 1 { return f.sample(videoID: "-u-nzTDFiSQ", ready: false) }
            if f.statuses == 2 { return f.sample(playing: false) }
            return f.sample()
        }
        _ = try f.run()
        #expect(f.navigations == 1 && f.launches == 0 && f.statuses >= 4)
    }
    @Test(arguments: ["tab", "window", "document", "video"])
    func changedIdentityNeverNavigatesAgain(_ mismatch: String) {
        let f = Fixture(); f.onStatus = {
            f.sample(tabID: mismatch == "tab" ? 99 : 10, windowID: mismatch == "window" ? 99 : 20,
                documentID: mismatch == "document" ? UUID().uuidString : nil, videoID: mismatch == "video" ? "-u-nzTDFiSQ" : "TQqBjSAK52s")
        }
        #expect(throws: YouTubeMusicBackgroundPlayback.Failure.changed) { try f.run() }
        #expect(f.navigations == 1 && f.launches == 0)
    }
    @Test func frozenPlayingStateDoesNotClaimPlayback() {
        let f = Fixture(); f.onStatus = { f.sample(position: 10) }
        #expect(throws: YouTubeMusicBackgroundPlayback.Failure.unconfirmed) { try f.run() }
        #expect(f.navigations == 1 && f.launches == 0 && f.time <= 3)
    }
    @Test func playlistOnlyLinkRequiresItsPlaylistAndStableVideoProgress() throws {
        let f = Fixture()
        f.target = .init(application: "YouTube Music", url: URL(string: "https://music.youtube.com/watch?list=PLtest")!, origin: "https://music.youtube.com")
        f.onStatus = { f.sample(playlistID: "PLtest") }
        let result = try f.run()
        #expect(result.videoID == "TQqBjSAK52s" && f.navigations == 1 && f.launches == 0)
        #expect(result.playlistID == "PLtest")
        let wrong = Fixture(); wrong.target = f.target; wrong.onStatus = { wrong.sample(playlistID: "PLother") }
        #expect(throws: YouTubeMusicBackgroundPlayback.Failure.changed) { try wrong.run() }
        #expect(wrong.navigations == 1 && wrong.launches == 0)
    }
    @Test func canceledBeforeInspectionHasNoEffects() {
        let f = Fixture(); f.current = false
        #expect(throws: YouTubeMusicBackgroundPlayback.Failure.canceled) { try f.run() }
        #expect(f.inspections == 0 && f.navigations == 0 && f.launches == 0)
    }
    @Test func cancellationAfterInspectionPreventsNavigation() {
        let f = Fixture(); f.onInspect = { f.current = false; return f.tab }
        #expect(throws: YouTubeMusicBackgroundPlayback.Failure.canceled) { try f.run() }
        #expect(f.navigations == 0 && f.launches == 0)
    }
    @Test func cancellationAfterDispatchPreventsStatusAndReplay() {
        let f = Fixture(); f.onNavigate = { f.current = false }
        #expect(throws: YouTubeMusicBackgroundPlayback.Failure.canceled) { try f.run() }
        #expect(f.navigations == 1 && f.statuses == 0 && f.launches == 0)
    }
    @Test func statusReadCrossingDeadlineCannotClaimSuccess() {
        let f = Fixture(); f.onStatus = { f.time = 4; return f.sample() }
        #expect(throws: YouTubeMusicBackgroundPlayback.Failure.unconfirmed) { try f.run() }
        #expect(f.navigations == 1 && f.launches == 0)
    }
    @Test func ambiguousInspectAndUncertainNavigationNeverLaunchFallback() {
        for atInspect in [true, false] {
            let f = Fixture()
            if atInspect { f.onInspect = { throw YouTubeMusicTabBridge.Failure.ambiguous } }
            else { f.onNavigate = { throw YouTubeMusicTabBridge.Failure.navigationUncertain } }
            #expect(throws: (any Error).self) { try f.run() }
            #expect(f.launches == 0 && f.navigations == (atInspect ? 0 : 1))
        }
    }
    @Test func coldLaunchRequiresTwoAbsenceReadsThenLaunchesOnlyOnce() throws {
        let f = Fixture(); f.onInspect = { f.inspections <= 3 ? nil : f.tab }
        _ = try f.run()
        #expect(f.inspections >= 4 && f.launches == 1 && f.navigations == 1)
    }
    @Test func tabAppearingDuringColdRecheckPreventsLaunch() throws {
        let f = Fixture(); f.onInspect = { f.inspections == 1 ? nil : f.tab }
        _ = try f.run(); #expect(f.launches == 0 && f.navigations == 1)
    }
    @Test func uncertainColdLaunchCannotBeReplayedByNextOperation() {
        let f = Fixture(); f.onInspect = { nil }; f.onLaunch = { throw YouTubeMusicTabBridge.Failure.navigationUncertain }
        #expect(throws: YouTubeMusicTabBridge.Failure.navigationUncertain) { try f.run() }
        #expect(throws: YouTubeMusicBackgroundPlayback.Failure.launchPending) { try f.run() }
        #expect(f.launches == 1 && f.navigations == 0)
    }
    @Test func laterRequestNeverMinimizesAWindowFromAnEarlierUncertainLaunch() throws {
        let f = Fixture(); f.onInspect = { nil }; f.onLaunch = { throw YouTubeMusicTabBridge.Failure.navigationUncertain }
        #expect(throws: YouTubeMusicTabBridge.Failure.navigationUncertain) { try f.run() }
        f.onInspect = { f.tab }; f.onLaunch = nil
        _ = try f.run()
        #expect(f.launches == 1 && f.navigations == 1 && f.minimizes == 0)
    }
}
