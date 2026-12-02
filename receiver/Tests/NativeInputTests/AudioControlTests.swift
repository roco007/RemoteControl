import Foundation
import Testing
import ReceiverCore
@testable import RemoteMacReceiver

struct AudioControlTests {
    @Test func statusReturnsActualStateWithoutInput() {
        let audio = MacAudioController(read: { MacAudioState(deviceID: 1, volume: 37.5, muted: true) },
            mute: { _, _ in Issue.record("No mute expected"); return false }, adjust: { _ in Issue.record("No adjustment expected"); return false },
            schedule: { _, _ in Issue.record("No delay expected") })
        audio.perform(.audioStatus) { outcome in
            #expect(outcome.ok && outcome.volume == 37.5 && outcome.muted == true)
        }
    }

    @Test func volumeUsesExistingAdjustAndWaitsForObservedState() {
        var state = MacAudioState(deviceID: 1, volume: 40, muted: false)
        var steps: [Int] = [], pending: [() -> Void] = [], outcomes: [SystemActionOutcome] = []
        let audio = MacAudioController(read: { state }, mute: { _, _ in false }, adjust: { steps.append($0); return true },
            schedule: { _, next in pending.append(next) })
        audio.perform(.audioVolumeUp) { outcomes.append($0) }
        #expect(steps == [4]); #expect(outcomes.isEmpty)
        state = MacAudioState(deviceID: 1, volume: 46.25, muted: false)
        pending.removeFirst()()
        #expect(outcomes.count == 1 && outcomes[0].ok && outcomes[0].volume == 46.25)
    }

    @Test func muteTargetsCurrentDeviceAndRequiresConfirmation() {
        var state = MacAudioState(deviceID: 7, volume: 60, muted: false)
        var pending: [() -> Void] = [], writes: [Bool] = [], outcomes: [SystemActionOutcome] = []
        let audio = MacAudioController(read: { state }, mute: { device, target in #expect(device == 7); writes.append(target); return true },
            adjust: { _ in false }, schedule: { _, next in pending.append(next) })
        audio.perform(.audioMuteToggle) { outcomes.append($0) }
        #expect(writes == [true] && outcomes.isEmpty)
        state = MacAudioState(deviceID: 7, volume: 60, muted: true)
        pending.removeFirst()()
        #expect(outcomes.count == 1 && outcomes[0].ok && outcomes[0].muted == true)
    }

    @Test func unavailableDeviceAndDeviceChangesDoNotClaimSuccess() {
        let unavailable = MacAudioController(read: { throw MacAudioError.unavailable }, mute: { _, _ in false }, adjust: { _ in false }, schedule: { _, _ in })
        unavailable.perform(.audioStatus) { #expect(!$0.ok && $0.volume == nil && $0.muted == nil) }
        var state = MacAudioState(deviceID: 1, volume: 50, muted: false), pending: [() -> Void] = []
        let audio = MacAudioController(read: { state }, mute: { _, _ in true }, adjust: { _ in true }, schedule: { _, next in pending.append(next) })
        audio.perform(.audioVolumeDown) { #expect(!$0.ok && $0.message?.contains("changed") == true) }
        state = MacAudioState(deviceID: 2, volume: 40, muted: false)
        pending.removeFirst()()
    }

    @Test func noObservedChangeTimesOutWithoutASecondAdjustment() {
        var time = 0.0, starts = 0, pending: [() -> Void] = [], outcomes: [SystemActionOutcome] = []
        let audio = MacAudioController(read: { MacAudioState(deviceID: 1, volume: 50, muted: false) }, mute: { _, _ in true },
            adjust: { _ in starts += 1; return true }, now: { time }, schedule: { _, next in pending.append(next) })
        audio.perform(.audioVolumeUp) { outcomes.append($0) }
        time = 1; pending.removeFirst()()
        #expect(starts == 1 && outcomes.count == 1 && !outcomes[0].ok)
    }
}
