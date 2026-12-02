import Foundation
import Testing
import ReceiverCore
@testable import RemoteMacReceiver

struct YouTubeVideoPlayerControlTests {
    private final class Fixture {
        let app = YouTubeWebAppLauncher.InstalledApplication(appID: "youtube", userDataDirectory: URL(fileURLWithPath: "/tmp/chrome"),
            profile: "Default", bundleURL: URL(fileURLWithPath: "/tmp/YouTube.app"), registeredProfiles: ["Default"])
        let document = "11111111111141118111111111111111"
        var tab: MusicTabSnapshot? = .init(tabID: 10, windowID: 20, url: URL(string: "https://www.youtube.com/watch?v=TQqBjSAK52s")!, loaded: true, service: .video)
        var time = 0.0, current = true, effects = 0, reads = 0, inspections = 0
        var acceptedService = YouTubeService.video, sampleService = YouTubeService.video
        var video = "AbCdEf012_-", ready = true, frozen = false
        var diagnostic: YouTubePlayerDiagnostic?
        var diagnostics: [YouTubePlayerDiagnostic] = []
        var onEffect: (() throws -> Void)?, onRead: (() -> Void)?
        lazy var executor = YouTubeMusicPlayerControl(service: .video, inspect: { _, _, _ in self.inspections += 1; return self.tab },
            control: { source, command, _, _, _ in
                self.effects += 1; try self.onEffect?()
                return .init(id: UUID().uuidString, tabID: 10, windowID: 20, documentID: self.document, url: source.url,
                    command: command, initialVideoID: "TQqBjSAK52s", expectedVolume: nil, expectedMuted: nil, service: self.acceptedService)
            }, status: { _, _, _, _ in
                self.reads += 1; self.onRead?()
                return .init(tabID: 10, windowID: 20, documentID: self.document, url: URL(string: "https://www.youtube.com/watch?v=AbCdEf012_-")!,
                    videoID: self.video, ready: self.ready, playing: self.ready, paused: false, positionSeconds: self.frozen ? 5 : self.time,
                    volume: nil, muted: nil, service: self.sampleService, diagnostic: self.diagnostic)
            }, now: { self.time }, wait: { self.time += $0 }, trace: { self.diagnostics.append($0) })
        func run(_ action: MusicPlayerAction = .next) throws -> String {
            try executor.perform(MusicPlayerCommand(control: action, value: action == .setVolume ? 30 : nil)!,
                application: app, deadline: 2, isCurrent: { self.current })
        }
    }
    @Test func diagnosticsLogOnlyChangesAndStopAtEightWithoutReplayingEffects() {
        let repeated = Fixture(); repeated.ready = false; repeated.diagnostic = .targetUnchanged
        #expect(throws: YouTubeMusicPlayerControl.Failure.unconfirmed) { try repeated.run() }
        #expect(repeated.diagnostics == [.targetUnchanged] && repeated.effects == 1)
        let changing = Fixture(); changing.ready = false
        changing.onRead = { changing.diagnostic = changing.reads.isMultiple(of: 2) ? .buffering : .targetUnchanged }
        #expect(throws: YouTubeMusicPlayerControl.Failure.unconfirmed) { try changing.run() }
        #expect(changing.diagnostics.count == 8 && changing.reads > 8 && changing.effects == 1)
        #expect(changing.diagnostics == (0..<8).map { $0.isMultiple(of: 2) ? .targetUnchanged : .buffering })
    }
    @Test func diagnosticCannotOverrideFrozenPlaybackOrEscapeIdentityAndDeadlineChecks() {
        let frozen = Fixture(); frozen.frozen = true; frozen.diagnostic = .verified
        #expect(throws: YouTubeMusicPlayerControl.Failure.unconfirmed) { try frozen.run() }
        #expect(frozen.diagnostics == [.verified] && frozen.effects == 1)
        for invalid in ["service", "canceled", "deadline"] {
            let f = Fixture(); f.diagnostic = .shellUnready
            if invalid == "service" { f.sampleService = .music }
            if invalid == "canceled" { f.onRead = { f.current = false } }
            if invalid == "deadline" { f.onRead = { f.time = 3 } }
            #expect(throws: (any Error).self) { try f.run() }
            #expect(f.diagnostics.isEmpty && f.effects == 1)
        }
    }
    @Test(arguments: [MusicPlayerAction.next, .previous])
    func videoQueueControlsRequireChangedIdentityAndAdvancingPlayback(_ action: MusicPlayerAction) throws {
        let f = Fixture(); let message = try f.run(action)
        #expect(f.effects == 1 && f.reads >= 2 && f.time >= 0.2)
        #expect(message.contains("video in YouTube") && !message.contains("Music"))
    }
    @Test(arguments: [MusicPlayerAction.play, .pause, .volumeUp, .volumeDown, .mute, .unmute, .setVolume])
    func youtubeExecutorRejectsMusicOnlyControlsBeforeInspection(_ action: MusicPlayerAction) {
        let f = Fixture()
        #expect(throws: YouTubeMusicPlayerControl.Failure.invalidControl) { try f.run(action) }
        #expect(f.effects == 0 && f.reads == 0 && f.inspections == 0)
    }
    @Test func absentVideoAppCannotLaunchOrSendAnyEffect() {
        let f = Fixture(); f.tab = nil
        #expect(throws: YouTubeMusicPlayerControl.Failure.notFound) { try f.run() }
        #expect(f.effects == 0 && f.reads == 0)
    }
    @Test(arguments: ["source", "accepted", "sample", "same_video"])
    func videoControlsNeverAcceptCrossServiceOrUnchangedReadyEvidence(_ mismatch: String) {
        let f = Fixture()
        if mismatch == "source" { f.tab = .init(tabID: 10, windowID: 20, url: URL(string: "https://music.youtube.com/")!, loaded: true) }
        if mismatch == "accepted" { f.acceptedService = .music }
        if mismatch == "sample" { f.sampleService = .music }
        if mismatch == "same_video" { f.video = "TQqBjSAK52s" }
        #expect(throws: YouTubeMusicPlayerControl.Failure.changed) { try f.run() }
        #expect(f.effects == (mismatch == "source" ? 0 : 1))
    }
    @Test(arguments: [false, true])
    func unchangedUnreadyOrFrozenPlayerCannotCompleteAndNeverReplays(_ frozen: Bool) {
        let f = Fixture(); f.frozen = frozen; f.ready = frozen
        #expect(throws: YouTubeMusicPlayerControl.Failure.unconfirmed) { try f.run() }
        #expect(f.effects == 1 && f.time <= 2)
    }
    @Test func uncertainEffectsAndCancellationDoNotRetry() {
        let uncertain = Fixture(); uncertain.onEffect = { throw YouTubeMusicTabBridge.Failure.navigationUncertain }
        #expect(throws: YouTubeMusicTabBridge.Failure.navigationUncertain) { try uncertain.run() }
        #expect(uncertain.effects == 1 && uncertain.reads == 0)
        let canceled = Fixture(); canceled.onRead = { canceled.current = false }
        #expect(throws: YouTubeMusicPlayerControl.Failure.canceled) { try canceled.run(.previous) }
        #expect(canceled.effects == 1 && canceled.reads == 1)
    }
}
