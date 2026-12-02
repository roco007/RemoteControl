import Foundation
import CoreGraphics
import Testing
import ReceiverCore
@testable import RemoteMacReceiver

struct VoiceNativeTests {
    @Test func youtubeQueueCommandsUseOnlyTheBackgroundYouTubeSeamWhileLocked() {
        var actions: [YouTubePlayerAction] = [], outcomes: [Bool] = []
        let input = NativeInput(postEvent: { _ in Issue.record("Video controls must not send foreground keyboard input") },
            openURL: { _, _ in Issue.record("Video controls must not open a browser") },
            playYouTube: { _, _ in Issue.record("Video controls must not launch an app") },
            controlMusicPlayer: { _, _ in Issue.record("Video controls must not touch Music") },
            controlYouTubePlayer: { action, done in actions.append(action); done(true, "Video player state confirmed.") },
            screenLockState: { .locked }, unlockPassword: { Issue.record("Video controls must not read credentials"); return nil })
        for action in YouTubePlayerAction.allCases {
            input.performSystemAction(.voiceCommand, parameters: ["intent": "YOUTUBE_PLAYER_CONTROL", "control": action.rawValue]) { ok, _ in outcomes.append(ok) }
        }
        #expect(actions == [.next, .previous] && outcomes == [true, true])
    }
    @Test func musicPlayerCommandsUseTheDedicatedBackgroundSeamWithoutKeyboardInput() throws {
        var commands: [MusicPlayerCommand] = [], outcomes: [Bool] = []
        let input = NativeInput(postEvent: { _ in Issue.record("Music controls must not send foreground keyboard input") },
            controlMusicPlayer: { command, done in commands.append(command); done(true, "Music player state confirmed.") },
            screenLockState: { .locked }, unlockPassword: { Issue.record("Music controls must not read unlock credentials"); return nil })
        for control in MusicPlayerAction.allCases {
            var parameters = ["intent": "MUSIC_PLAYER_CONTROL", "control": control.rawValue]
            if control == .setVolume { parameters["value"] = "35" }
            input.performSystemAction(.voiceCommand, parameters: parameters) { ok, _ in outcomes.append(ok) }
        }
        #expect(commands.map(\.control) == MusicPlayerAction.allCases)
        #expect(commands.last?.value == 35)
        #expect(outcomes == Array(repeating: true, count: MusicPlayerAction.allCases.count))
    }
    @Test func applicationNameResolutionIsDynamicConservativeAndDoesNotAcceptPaths() throws {
        let apps = [InstalledApplication(id: "/Applications/Google Chrome.app", name: "Google Chrome"),
                    InstalledApplication(id: "/Applications/Visual Studio Code.app", name: "Code"),
                    InstalledApplication(id: "/Applications/Custom Editor.app", name: "Custom Editor")]
        #expect(try ApplicationCatalog.resolve(name: "chrome", applications: apps).id == apps[0].id)
        #expect(try ApplicationCatalog.resolve(name: "Visual Studio Code", applications: apps).id == apps[1].id)
        #expect(try ApplicationCatalog.resolve(name: "CUSTOM   editor", applications: apps).id == apps[2].id)
        #expect(throws: ApplicationCatalog.ResolutionError.notFound) { try ApplicationCatalog.resolve(name: "/Applications/Google Chrome.app", applications: apps) }
        #expect(throws: ApplicationCatalog.ResolutionError.notFound) { try ApplicationCatalog.resolve(name: "Chrom", applications: apps) }
        #expect(throws: ApplicationCatalog.ResolutionError.ambiguous) { try ApplicationCatalog.resolve(name: "Editor", applications: apps + [InstalledApplication(id: "/Applications/Other Editor.app", name: "Other Editor")]) }
    }

    @Test func voiceLockNeverReadsCredentialsOrSendsInputToAnAlreadyLockedMac() throws {
        let action = try #require(SystemAction(rawValue: "voice_command"))
        var outcomes: [Bool] = []
        let input = NativeInput(postEvent: { _ in Issue.record("A locked Mac must receive no voice input") },
            screenLockState: { .locked }, unlockPassword: { Issue.record("Voice must never read credentials"); return "secret" },
            accessibilityAllowed: { true })
        input.performSystemAction(action, parameters: ["intent": "LOCK"]) { ok, _ in outcomes.append(ok) }
        #expect(outcomes == [true])
    }

    @Test func voiceShortcutsUseBalancedExistingKeyboardEvents() throws {
        let action = try #require(SystemAction(rawValue: "voice_command"))
        var events: [CGEvent] = [], outcomes: [Bool] = []
        let input = NativeInput(postEvent: { events.append($0) })
        for direction in ["left", "right", "up", "down"] {
            input.performSystemAction(action, parameters: ["intent": "KEYBOARD_SHORTCUT", "direction": direction]) { ok, _ in outcomes.append(ok) }
        }
        input.performSystemAction(action, parameters: ["intent": "MEDIA_PLAY_PAUSE"]) { ok, _ in outcomes.append(ok) }
        #expect(outcomes == Array(repeating: true, count: 5))
        #expect(events.count == 10)
        #expect(events.map { $0.type } == Array(repeating: [CGEventType.keyDown, .keyUp], count: 5).flatMap { $0 })
        #expect(events.map { $0.getIntegerValueField(.keyboardEventKeycode) } == [123,123,124,124,126,126,125,125,49,49])
        for index in stride(from: 0, to: min(events.count, 8), by: 2) {
            #expect(events[index].flags.contains(.maskControl))
            #expect(!events[index + 1].flags.contains(.maskControl))
        }
    }

    @Test func voiceSearchUsesEncodedQueryAndReportsSearchRatherThanPlayback() throws {
        let action = try #require(SystemAction(rawValue: "voice_command"))
        var targets: [YouTubeMediaTarget] = [], messages: [String] = []
        let input = NativeInput(postEvent: { _ in Issue.record("Search needs no keyboard events") },
            openURL: { _, done in Issue.record("YouTube voice searches must never open the default browser"); done(false) },
            navigateYouTube: { command, done in
                guard case .search(let target) = command else { Issue.record("Explicit search must not autoplay"); return }
                targets.append(target); done(true, "Search results ready in the installed app.")
            })
        for intent in ["OPEN_YOUTUBE_VIDEO", "OPEN_YOUTUBE_MUSIC"] {
            input.performSystemAction(action, parameters: ["intent": intent, "query": "C++ & B # live?"]) { ok, message in
                #expect(ok); messages.append(message ?? "")
            }
        }
        #expect(targets.map(\.application) == ["YouTube", "YouTube Music"])
        let urls = targets.map(\.url)
        #expect(urls.map(\.host) == ["www.youtube.com", "music.youtube.com"])
        #expect(urls.map(\.path) == ["/results", "/search"])
        for url in urls {
            let components = try #require(URLComponents(url: url, resolvingAgainstBaseURL: false))
            #expect(components.queryItems?.count == 1)
            #expect(components.queryItems?.first?.value == "C++ & B # live?")
            #expect(!components.percentEncodedQuery!.contains("+"))
            #expect(components.fragment == nil)
        }
        #expect(messages.count == 2 && messages.allSatisfy { $0.lowercased().contains("search results") && !$0.contains("Playing") })
    }

    @Test func voiceSearchWaitsForInstalledAppAndNeverFallsBackOnProfileFailure() throws {
        let action = try #require(SystemAction(rawValue: "voice_command"))
        var finish: ((Bool, String?) -> Void)?, outcomes: [Bool] = []
        let input = NativeInput(postEvent: { _ in Issue.record("No keyboard input expected") },
            openURL: { _, _ in Issue.record("No browser fallback is allowed") },
            navigateYouTube: { _, done in finish = done })
        input.performSystemAction(action, parameters: ["intent": "OPEN_YOUTUBE_MUSIC", "query": "Blinding Lights"]) { ok, _ in outcomes.append(ok) }
        #expect(outcomes.isEmpty)
        let complete = try #require(finish)
        complete(false, "The registered profile is missing.")
        #expect(outcomes == [false])
    }

    @Test func mediaNavigationIntentsUseStructuredNativeSeam() throws {
        let action = try #require(SystemAction(rawValue: "voice_command"))
        var commands: [YouTubeNavigationCommand] = []
        let input = NativeInput(postEvent: { _ in Issue.record("No global keyboard or pointer shortcut expected") },
            playYouTube: { _, _ in Issue.record("Voice navigation must await its controller") },
            navigateYouTube: { command, done in commands.append(command); done(true, nil) })
        for parameters in [["intent":"PLAY_YOUTUBE_VIDEO", "query":"lofi"], ["intent":"PLAY_YOUTUBE_MUSIC", "query":"lofi"],
                           ["intent":"MEDIA_SCROLL", "direction":"down"], ["intent":"PLAY_VISIBLE_MEDIA_RESULT", "ordinal":"2"]] {
            input.performSystemAction(action, parameters: parameters) { ok, _ in #expect(ok) }
        }
        #expect(commands.count == 4)
        #expect(commands.suffix(2) == [.scroll("down"), .playVisible(2)])
        for command in commands.prefix(2) { guard case .searchAndPlay = command else { Issue.record("Default media request must autoplay"); continue } }
    }
    @Test func voiceUnlockIsANoopForAnAlreadyUnlockedMac() throws {
        let action = try #require(SystemAction(rawValue: "voice_command"))
        var outcomes: [Bool] = []
        let input = NativeInput(postEvent: { _ in Issue.record("Unlock must not lock an already unlocked Mac") },
            screenLockState: { .unlocked }, unlockPassword: { Issue.record("No credential needed for unlocked Mac"); return nil },
            accessibilityAllowed: { true })
        input.performSystemAction(action, parameters: ["intent": "UNLOCK"]) { ok, _ in outcomes.append(ok) }
        #expect(outcomes == [true])
    }

    @Test func voiceUnlockUsesMacLocalCredentialProviderAndReportsMissingSetup() throws {
        let action = try #require(SystemAction(rawValue: "voice_command"))
        var reads = 0, outcomes: [Bool] = [], messages: [String] = []
        let input = NativeInput(postEvent: { _ in Issue.record("No password means no unlock input") },
            screenLockState: { .locked }, unlockPassword: { reads += 1; return nil }, accessibilityAllowed: { true })
        input.performSystemAction(action, parameters: ["intent": "UNLOCK"]) { ok, message in outcomes.append(ok); messages.append(message ?? "") }
        #expect(reads == 1)
        #expect(outcomes == [false])
        #expect(messages.first?.contains("Save this Mac's login password in the receiver") == true)
    }

    @Test func unsupportedVoiceParametersCannotReachUnlockOrShellExecution() throws {
        let action = try #require(SystemAction(rawValue: "voice_command"))
        var outcomes: [Bool] = []
        let input = NativeInput(postEvent: { _ in Issue.record("Invalid intent emitted input") },
            screenLockState: { .locked }, unlockPassword: { Issue.record("Invalid intent read credentials"); return nil })
        for parameters in [["intent": "UNLOCK", "command": "secret"], ["intent": "RUN_COMMAND", "command": "echo unsafe"], ["intent": "KEYBOARD_SHORTCUT", "direction": "q"], ["intent": "LOCK", "command": "echo unsafe"]] {
            input.performSystemAction(action, parameters: parameters) { ok, _ in outcomes.append(ok) }
        }
        #expect(outcomes == [false, false, false, false])
    }
}
