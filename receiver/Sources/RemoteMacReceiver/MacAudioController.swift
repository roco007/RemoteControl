import Foundation
import CoreAudio
import ReceiverCore

struct MacAudioState: Equatable {
    let deviceID: AudioDeviceID
    let volume: Double
    let muted: Bool
}

enum MacAudioError: Error { case unavailable }

/// Queries CoreAudio; volume changes reuse NativeInput's existing media-key emitter.
/// A completion reports observed state, never an estimated volume counter.
final class MacAudioController {
    private let read: () throws -> MacAudioState
    private let mute: (AudioDeviceID, Bool) -> Bool
    private let adjust: (Int) -> Bool
    private let now: () -> TimeInterval
    private let schedule: (TimeInterval, @escaping () -> Void) -> Void

    init(read: @escaping () throws -> MacAudioState = MacAudioHardware.read,
         mute: @escaping (AudioDeviceID, Bool) -> Bool = MacAudioHardware.setMuted,
         adjust: @escaping (Int) -> Bool,
         now: @escaping () -> TimeInterval = { ProcessInfo.processInfo.systemUptime },
         schedule: @escaping (TimeInterval, @escaping () -> Void) -> Void) {
        self.read = read; self.mute = mute; self.adjust = adjust; self.now = now; self.schedule = schedule
    }

    func perform(_ action: SystemAction, completion: @escaping (SystemActionOutcome) -> Void) {
        guard action.isAudio else { completion(SystemActionOutcome(ok: false, message: "Unsupported audio action.")); return }
        let initial: MacAudioState
        do { initial = try read() }
        catch { completion(SystemActionOutcome(ok: false, message: "This Mac output device does not expose volume and mute state.")); return }
        if action == .audioStatus { completion(outcome(initial, ok: true)); return }
        if action == .audioMuteToggle {
            guard mute(initial.deviceID, !initial.muted) else {
                completion(outcome(initial, ok: false, message: "This Mac output device does not support changing mute.")); return
            }
        } else {
            let up = action == .audioVolumeUp
            if up && initial.volume >= 100 || !up && initial.volume <= 0 {
                completion(outcome(initial, ok: true, message: up ? "Volume is already at maximum." : "Volume is already at minimum.")); return
            }
            guard adjust(up ? 4 : -4) else {
                completion(outcome(initial, ok: false, message: "Could not send the volume adjustment.")); return
            }
        }
        let deadline = now() + 0.6
        schedule(0.05) { self.confirm(action, initial: initial, deadline: deadline, completion: completion) }
    }

    private func confirm(_ action: SystemAction, initial: MacAudioState, deadline: TimeInterval,
                         completion: @escaping (SystemActionOutcome) -> Void) {
        let current: MacAudioState
        do { current = try read() }
        catch { completion(SystemActionOutcome(ok: false, message: "Mac output state became unavailable.")); return }
        guard current.deviceID == initial.deviceID else {
            completion(SystemActionOutcome(ok: false, message: "The Mac output device changed. Refresh the sound controls.")); return
        }
        let confirmed = action == .audioMuteToggle ? current.muted != initial.muted :
            action == .audioVolumeUp ? current.volume > initial.volume : current.volume < initial.volume
        if confirmed { completion(outcome(current, ok: true)); return }
        guard now() < deadline else {
            completion(outcome(current, ok: false, message: "The Mac did not confirm the sound change.")); return
        }
        schedule(min(0.05, deadline - now())) { self.confirm(action, initial: initial, deadline: deadline, completion: completion) }
    }

    private func outcome(_ state: MacAudioState, ok: Bool, message: String? = nil) -> SystemActionOutcome {
        SystemActionOutcome(ok: ok, message: message, volume: state.volume, muted: state.muted)
    }
}

enum MacAudioHardware {
    static func read() throws -> MacAudioState {
        let device = try defaultOutput()
        let channels: [AudioObjectPropertyElement]
        var master = address(kAudioDevicePropertyVolumeScalar)
        if AudioObjectHasProperty(device, &master) {
            channels = [kAudioObjectPropertyElementMain]
        } else {
            var stereo = [UInt32](repeating: 0, count: 2), size = UInt32(MemoryLayout<UInt32>.size * 2)
            var preferred = address(kAudioDevicePropertyPreferredChannelsForStereo)
            guard AudioObjectGetPropertyData(device, &preferred, 0, nil, &size, &stereo) == noErr,
                  size == UInt32(MemoryLayout<UInt32>.size * 2), stereo.allSatisfy({ $0 > 0 }) else { throw MacAudioError.unavailable }
            channels = stereo
        }
        let volumes = try channels.map { channel -> Double in
            var property = address(kAudioDevicePropertyVolumeScalar, element: channel)
            var value = Float32(0), size = UInt32(MemoryLayout<Float32>.size)
            guard AudioObjectGetPropertyData(device, &property, 0, nil, &size, &value) == noErr,
                  value.isFinite, (0...1).contains(value) else { throw MacAudioError.unavailable }
            return Double(value) * 100
        }
        var mute = address(kAudioDevicePropertyMute), muted = UInt32(0), size = UInt32(MemoryLayout<UInt32>.size)
        guard AudioObjectGetPropertyData(device, &mute, 0, nil, &size, &muted) == noErr,
              (try? defaultOutput()) == device else { throw MacAudioError.unavailable }
        return MacAudioState(deviceID: device, volume: volumes.reduce(0, +) / Double(volumes.count), muted: muted != 0)
    }

    static func setMuted(device: AudioDeviceID, muted: Bool) -> Bool {
        guard (try? defaultOutput()) == device else { return false }
        var property = address(kAudioDevicePropertyMute), settable = DarwinBoolean(false)
        guard AudioObjectIsPropertySettable(device, &property, &settable) == noErr, settable.boolValue else { return false }
        var value: UInt32 = muted ? 1 : 0
        return AudioObjectSetPropertyData(device, &property, 0, nil, UInt32(MemoryLayout<UInt32>.size), &value) == noErr
    }

    private static func defaultOutput() throws -> AudioDeviceID {
        var property = AudioObjectPropertyAddress(mSelector: kAudioHardwarePropertyDefaultOutputDevice,
            mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
        var device = AudioDeviceID(0), size = UInt32(MemoryLayout<AudioDeviceID>.size)
        guard AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &property, 0, nil, &size, &device) == noErr,
              device != kAudioObjectUnknown else { throw MacAudioError.unavailable }
        return device
    }

    private static func address(_ selector: AudioObjectPropertySelector, element: AudioObjectPropertyElement = kAudioObjectPropertyElementMain) -> AudioObjectPropertyAddress {
        AudioObjectPropertyAddress(mSelector: selector, mScope: kAudioDevicePropertyScopeOutput, mElement: element)
    }
}
