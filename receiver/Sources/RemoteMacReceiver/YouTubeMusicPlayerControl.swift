import Foundation
import ReceiverCore

enum YouTubePlayerDiagnostic: String, CaseIterable {
    case shellUnready = "shell_unready", targetMissing = "target_missing", targetUnchanged = "target_unchanged"
    case targetOther = "target_other", playlistMismatch = "playlist_mismatch", paused, buffering
    case contentNotPlaying = "content_not_playing", verified
}

struct MusicPlayerControlAcceptance {
    let id: String
    let tabID: Int
    let windowID: Int
    let documentID: String
    let url: URL
    let command: MusicPlayerCommand
    let initialVideoID: String
    let expectedVolume: Int?
    let expectedMuted: Bool?
    let service: YouTubeService
    init(id: String, tabID: Int, windowID: Int, documentID: String, url: URL, command: MusicPlayerCommand,
         initialVideoID: String, expectedVolume: Int?, expectedMuted: Bool?, service: YouTubeService = .music) {
        self.id = id; self.tabID = tabID; self.windowID = windowID; self.documentID = documentID; self.url = url
        self.command = command; self.initialVideoID = initialVideoID; self.expectedVolume = expectedVolume
        self.expectedMuted = expectedMuted; self.service = service
    }
}

struct MusicPlayerControlStatus {
    let tabID: Int
    let windowID: Int
    let documentID: String
    let url: URL
    let videoID: String?
    let ready: Bool
    let playing: Bool
    let paused: Bool
    let positionSeconds: Double?
    let volume: Int?
    let muted: Bool?
    let service: YouTubeService
    let diagnostic: YouTubePlayerDiagnostic?
    init(tabID: Int, windowID: Int, documentID: String, url: URL, videoID: String?, ready: Bool, playing: Bool,
         paused: Bool, positionSeconds: Double?, volume: Int?, muted: Bool?, service: YouTubeService = .music,
         diagnostic: YouTubePlayerDiagnostic? = nil) {
        self.tabID = tabID; self.windowID = windowID; self.documentID = documentID; self.url = url
        self.videoID = videoID; self.ready = ready; self.playing = playing; self.paused = paused
        self.positionSeconds = positionSeconds; self.volume = volume; self.muted = muted; self.service = service; self.diagnostic = diagnostic
    }
}

/// A serial, background-only command. The injected bridge performs one effect;
/// subsequent work only reads the same bound document's actual player state.
final class YouTubeMusicPlayerControl {
    typealias Application = YouTubeWebAppLauncher.InstalledApplication
    typealias Inspect = (Application, TimeInterval, () -> Bool) throws -> MusicTabSnapshot?
    typealias Control = (MusicTabSnapshot, MusicPlayerCommand, Application, TimeInterval, () -> Bool) throws -> MusicPlayerControlAcceptance
    typealias Status = (MusicPlayerControlAcceptance, Application, TimeInterval, () -> Bool) throws -> MusicPlayerControlStatus
    enum Failure: Error, LocalizedError, Equatable {
        case notFound, changed, unconfirmed, canceled, invalidControl
        var errorDescription: String? {
            switch self {
            case .notFound: return "Open the requested YouTube app and start playback before using its player controls."
            case .changed: return "The YouTube player changed during this command. No automatic retry was sent."
            case .unconfirmed: return "YouTube did not confirm the requested player change. No automatic retry was sent."
            case .canceled: return "The YouTube player command was canceled."
            case .invalidControl: return "This player control is not supported for the requested YouTube app."
            }
        }
    }
    private let inspect: Inspect
    private let service: YouTubeService
    private let control: Control
    private let status: Status
    private let now: () -> TimeInterval
    private let wait: (TimeInterval) -> Void
    private let trace: (YouTubePlayerDiagnostic) -> Void
    init(service: YouTubeService = .music, inspect: @escaping Inspect, control: @escaping Control, status: @escaping Status,
         now: @escaping () -> TimeInterval, wait: @escaping (TimeInterval) -> Void,
         trace: @escaping (YouTubePlayerDiagnostic) -> Void = { _ in }) {
        self.service = service; self.inspect = inspect; self.control = control; self.status = status; self.now = now; self.wait = wait
        self.trace = trace
    }
    func perform(_ command: MusicPlayerCommand, application: Application, deadline: TimeInterval,
                 isCurrent: () -> Bool) throws -> String {
        func check() throws {
            guard isCurrent() else { throw Failure.canceled }
            guard deadline.isFinite, now() < deadline else { throw Failure.unconfirmed }
        }
        func pause() throws { try check(); wait(min(0.2, max(0, deadline - now()))); try check() }
        try check()
        guard service == .music || (command.value == nil && [.next, .previous].contains(command.control)) else { throw Failure.invalidControl }
        guard var source = try inspect(application, deadline, isCurrent) else { throw Failure.notFound }
        try check()
        guard source.service == service, MusicBridgeWire.isPageURL(source.url.absoluteString, service: service) else { throw Failure.changed }
        let tabID = source.tabID, windowID = source.windowID
        while !source.loaded {
            try pause()
            guard let fresh = try inspect(application, deadline, isCurrent), fresh.service == service,
                  MusicBridgeWire.isPageURL(fresh.url.absoluteString, service: service), fresh.tabID == tabID, fresh.windowID == windowID else {
                throw Failure.changed
            }
            try check(); source = fresh
        }
        let accepted = try control(source, command, application, deadline, isCurrent)
        try check()
        guard accepted.service == service, accepted.tabID == tabID, accepted.windowID == windowID, accepted.command == command,
              accepted.url == source.url else { throw Failure.changed }
        var previous: (video: String, position: Double)?
        var lastDiagnostic: YouTubePlayerDiagnostic?, diagnosticCount = 0
        while true {
            try check()
            let sample = try status(accepted, application, deadline, isCurrent)
            try check()
            guard sample.service == service, sample.tabID == tabID, sample.windowID == windowID, sample.documentID == accepted.documentID,
                  MusicBridgeWire.isPageURL(sample.url.absoluteString, service: service), !(sample.playing && sample.paused) else { throw Failure.changed }
            if service == .video, let diagnostic = sample.diagnostic, diagnostic != lastDiagnostic, diagnosticCount < 8 {
                lastDiagnostic = diagnostic; diagnosticCount += 1; trace(diagnostic)
            }
            if sample.ready {
                guard let video = sample.videoID, MusicBridgeWire.matches(video, #"^[A-Za-z0-9_-]{11}\z"#) else { throw Failure.changed }
                let queueChange = command.control == .next || command.control == .previous
                guard queueChange ? video != accepted.initialVideoID : video == accepted.initialVideoID else { throw Failure.changed }
                switch command.control {
                case .play, .next, .previous:
                    guard sample.playing, !sample.paused else { throw Failure.changed }
                    if let position = sample.positionSeconds, position.isFinite, position >= 0 {
                        if let previous, previous.video == video, position > previous.position + 0.05 {
                            switch command.control {
                            case .next: return service == .music ? "Playing the next song in YouTube Music." : "Playing the next video in YouTube."
                            case .previous: return service == .music ? "Playing the previous song in YouTube Music." : "Playing the previous video in YouTube."
                            default: return "YouTube Music is playing."
                            }
                        }
                        previous = (video, position)
                    } else { previous = nil }
                case .pause:
                    guard sample.paused, !sample.playing else { throw Failure.changed }
                    return "YouTube Music is paused."
                case .volumeUp, .volumeDown, .setVolume:
                    guard let expected = accepted.expectedVolume, (0...100).contains(expected), sample.volume == expected else { throw Failure.changed }
                    return "YouTube Music volume: \(expected)%."
                case .mute, .unmute:
                    guard let expected = accepted.expectedMuted, expected == (command.control == .mute), sample.muted == expected else { throw Failure.changed }
                    return expected ? "YouTube Music is muted." : "YouTube Music is unmuted."
                }
            } else { previous = nil }
            try pause()
        }
    }
}
