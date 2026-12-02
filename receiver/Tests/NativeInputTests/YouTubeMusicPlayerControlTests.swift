import Foundation
import Testing
import ReceiverCore
@testable import RemoteMacReceiver

struct YouTubeMusicPlayerControlTests {
    private final class Fixture {
        let app = YouTubeWebAppLauncher.InstalledApplication(appID: "music", userDataDirectory: URL(fileURLWithPath: "/tmp/music"),
            profile: "Default", bundleURL: URL(fileURLWithPath: "/tmp/Music.app"), registeredProfiles: ["Default"])
        var tab: MusicTabSnapshot? = .init(tabID: 10, windowID: 20, url: URL(string: "https://music.youtube.com/watch?v=TQqBjSAK52s")!, loaded: true)
        let document = "11111111111141118111111111111111"
        var time = 0.0, current = true, inspections = 0, effects = 0, reads = 0
        var action = MusicPlayerAction.play
        var onInspect: (() -> MusicTabSnapshot?)?
        var onControl: (() throws -> Void)?
        var onStatus: (() throws -> MusicPlayerControlStatus)?
        var onWait: (() -> Void)?
        lazy var controller = YouTubeMusicPlayerControl(inspect: { _, _, _ in
            self.inspections += 1; return self.onInspect?() ?? self.tab
        }, control: { tab, command, _, _, allowed in
            #expect(allowed() && tab.tabID == 10 && tab.windowID == 20)
            self.effects += 1; try self.onControl?()
            return .init(id: UUID().uuidString, tabID: 10, windowID: 20, documentID: self.document, url: tab.url, command: command,
                initialVideoID: "TQqBjSAK52s", expectedVolume: [.volumeUp, .volumeDown, .setVolume].contains(command.control) ? 35 : nil,
                expectedMuted: command.control == .mute ? true : command.control == .unmute ? false : nil)
        }, status: { _, _, _, _ in self.reads += 1; return try self.onStatus?() ?? self.sample() },
        now: { self.time }, wait: { self.time += $0; self.onWait?() })
        func sample(video: String? = nil, ready: Bool = true, playing: Bool? = nil, paused: Bool? = nil,
                    position: Double? = nil, volume: Int = 35, muted: Bool? = nil, tabID: Int = 10, document: String? = nil) -> MusicPlayerControlStatus {
            .init(tabID: tabID, windowID: 20, documentID: document ?? self.document, url: URL(string: "https://music.youtube.com/watch?v=TQqBjSAK52s")!,
                videoID: video ?? ([.next, .previous].contains(action) ? "-u-nzTDFiSQ" : "TQqBjSAK52s"), ready: ready,
                playing: playing ?? (action != .pause), paused: paused ?? (action == .pause), positionSeconds: position ?? time,
                volume: volume, muted: muted ?? (action == .mute))
        }
        func run(_ action: MusicPlayerAction = .play, deadline: Double = 2) throws -> String {
            self.action = action
            return try controller.perform(MusicPlayerCommand(control: action, value: action == .setVolume ? 35 : nil)!,
                application: app, deadline: deadline, isCurrent: { self.current })
        }
    }
    @Test(arguments: [MusicPlayerAction.play, .next, .previous])
    func playAndQueueChangesRequireAdvancingPlayback(_ action: MusicPlayerAction) throws {
        let f = Fixture(); let message = try f.run(action)
        #expect(f.effects == 1 && f.reads >= 2 && f.time >= 0.2)
        #expect(message.contains("YouTube Music"))
    }
    @Test(arguments: [MusicPlayerAction.pause, .volumeUp, .volumeDown, .setVolume, .mute, .unmute])
    func confirmedStatesNeedNoRepeatedEffect(_ action: MusicPlayerAction) throws {
        let f = Fixture(); _ = try f.run(action)
        #expect(f.effects == 1 && f.reads == 1)
    }
    @Test func absentMusicNeverLaunchesOrTouchesTheForegroundApp() {
        let f = Fixture(); f.tab = nil
        #expect(throws: YouTubeMusicPlayerControl.Failure.notFound) { try f.run() }
        #expect(f.effects == 0 && f.reads == 0)
    }
    @Test func loadingUsesReadOnlyPollingAndPinsTheFirstTab() throws {
        let f = Fixture(); let original = f.tab!
        f.onInspect = { .init(tabID: 10, windowID: 20, url: original.url, loaded: f.time >= 0.4) }
        _ = try f.run(.pause)
        #expect(f.inspections >= 3 && f.effects == 1 && f.time >= 0.4)
        let changed = Fixture()
        changed.onInspect = { .init(tabID: changed.inspections > 1 ? 99 : 10, windowID: 20, url: original.url, loaded: false) }
        #expect(throws: YouTubeMusicPlayerControl.Failure.changed) { try changed.run() }
        #expect(changed.effects == 0)
    }
    @Test func nextCannotClaimTheUnchangedSongOrFrozenPlayback() {
        for sameVideo in [true, false] {
            let f = Fixture(); f.onStatus = { f.sample(video: sameVideo ? "TQqBjSAK52s" : "-u-nzTDFiSQ", ready: !sameVideo, position: 12) }
            #expect(throws: YouTubeMusicPlayerControl.Failure.unconfirmed) { try f.run(.next) }
            #expect(f.effects == 1)
        }
    }
    @Test func claimedReadyMustMatchRequestedStateAndIdentity() {
        for mismatch in ["tab", "document", "video", "pause", "volume", "mute"] {
            let f = Fixture()
            f.onStatus = {
                f.sample(video: mismatch == "video" ? "-u-nzTDFiSQ" : "TQqBjSAK52s", playing: mismatch == "pause", paused: mismatch != "pause",
                    volume: mismatch == "volume" ? 90 : 35, muted: mismatch != "mute", tabID: mismatch == "tab" ? 99 : 10,
                    document: mismatch == "document" ? String(repeating: "2", count: 32) : nil)
            }
            let action: MusicPlayerAction = mismatch == "volume" ? .setVolume : mismatch == "mute" ? .mute : .pause
            #expect(throws: YouTubeMusicPlayerControl.Failure.changed) { try f.run(action) }
            #expect(f.effects == 1)
        }
    }
    @Test func unreadyPlayerOnlyPollsAndCanceledWorkNeverReplays() throws {
        let f = Fixture(); f.onStatus = { f.sample(ready: f.reads > 2) }
        _ = try f.run(.pause); #expect(f.effects == 1 && f.reads == 3)
        let canceled = Fixture(); canceled.onControl = { canceled.current = false }
        #expect(throws: YouTubeMusicPlayerControl.Failure.canceled) { try canceled.run() }
        #expect(canceled.effects == 1 && canceled.reads == 0)
    }
    @Test func readsCrossingDeadlineCannotReportSuccess() {
        let f = Fixture(); f.onStatus = { f.time = 3; return f.sample() }
        #expect(throws: YouTubeMusicPlayerControl.Failure.unconfirmed) { try f.run(.pause) }
        #expect(f.effects == 1)
    }
}
