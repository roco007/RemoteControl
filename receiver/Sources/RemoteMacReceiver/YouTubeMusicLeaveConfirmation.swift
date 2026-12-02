import Foundation

/// Operation-local admission for Chrome's native before-unload prompt. This
/// never discovers, launches, or closes a browser window.
enum YouTubeMusicLeaveConfirmation {
    struct AuxiliaryWindow {
        var role = "AXWindow"
        var subrole = "AXDialog"
        var modal: Bool? = false
        var focused: Bool? = false
        var hasCloseButton = false
        var hasSheets = false
        var width: Double? = 66
        var height: Double? = 20
        var roles = ["AXWindow", "AXButton"]
    }
    static func isNonContentAuxiliary(_ window: AuxiliaryWindow) -> Bool {
        guard window.role == "AXWindow", window.subrole == "AXDialog",
              window.modal == false, window.focused == false, !window.hasCloseButton, !window.hasSheets,
              let width = window.width, let height = window.height,
              width.isFinite, height.isFinite, width > 0, height > 0, width <= 256, height <= 96,
              !window.roles.isEmpty, window.roles.count <= 128 else { return false }
        return window.roles.allSatisfy { ["AXWindow", "AXGroup", "AXStaticText", "AXImage", "AXButton"].contains($0) }
    }
    struct Button: Equatable {
        let title: String
        let enabled: Bool
        let pressable: Bool
    }
    struct Prompt: Equatable {
        let id: String
        let texts: [String]
        let buttons: [Button]
        let modal: Bool
        let focused: Bool
        let hasOtherControls: Bool
    }
    enum Observation {
        case waiting, arrived
        case prompt(Prompt)
    }
    static func eligible(predecessor: URL, singleContentWindow: Bool, hasModal: Bool) -> Bool {
        singleContentWindow && !hasModal && MusicBridgeWire.isWatchURL(predecessor.absoluteString)
    }
    static func alreadyCurrent(_ document: URL, target: YouTubeMediaTarget) -> Bool {
        guard MusicBridgeWire.isWatchURL(target.url.absoluteString),
              let parts = URLComponents(url: target.url, resolvingAgainstBaseURL: false),
              !(parts.queryItems ?? []).contains(where: { ["t", "start", "index"].contains($0.name) }) else { return false }
        return matches(document, target: target)
    }
    static func dismissalPending(consumed: String, baseline: Set<String>, present: Set<String>, modals: Set<String>) throws -> Bool {
        guard present.isSubset(of: baseline.union([consumed])), modals.isSubset(of: [consumed]) else {
            throw YouTubeNavigationFailure.changed
        }
        return present.contains(consumed)
    }
    static func matches(_ document: URL, target: YouTubeMediaTarget) -> Bool {
        guard target.origin == "https://music.youtube.com", !target.isSearch,
              MusicBridgeWire.isMusicURL(document.absoluteString), document.path == "/watch",
              let canonical = try? YouTubeMediaTarget.resolve(document),
              let actual = URLComponents(url: canonical.url, resolvingAgainstBaseURL: false),
              let desired = URLComponents(url: target.url, resolvingAgainstBaseURL: false) else { return false }
        return ["v", "list"].allSatisfy { key in
            let requested = desired.queryItems?.filter { $0.name == key } ?? []
            guard !requested.isEmpty else { return true }
            let found = actual.queryItems?.filter { $0.name == key } ?? []
            return requested.count == 1 && found.count == 1 && requested[0].value == found[0].value
        }
    }
    static func admits(_ prompt: Prompt) -> Bool {
        let title = "Leave app?", message = "Changes that you made may not be saved."
        let texts = prompt.texts.map { $0.split(whereSeparator: \.isWhitespace).joined(separator: " ") }
        let knownText = texts == [title + " " + message] || (texts.count == 2 && Set(texts) == Set([title, message]))
        return prompt.modal && prompt.focused && !prompt.hasOtherControls && knownText
            && prompt.buttons.count == 2 && Set(prompt.buttons.map(\.title)) == Set(["Cancel", "Leave"])
            && prompt.buttons.allSatisfy { $0.enabled && $0.pressable }
    }
    static func wait(eligible: Bool, baseline: Set<String>, deadline: TimeInterval,
                     now: () -> TimeInterval, pause: (TimeInterval) -> Void,
                     validate: () throws -> Void, observe: () throws -> Observation,
                     revalidate: (Prompt) throws -> Void, press: (Prompt) -> Void) throws {
        func check() throws {
            try validate()
            guard deadline.isFinite, now() < deadline else { throw YouTubeNavigationFailure.timedOut }
        }
        var attempted: String?
        while true {
            try check()
            let observation = try observe()
            try check()
            switch observation {
            case .arrived: return
            case .waiting: break
            case .prompt(let prompt):
                if let attempted {
                    // Dismissal may disable or unfocus the same prompt before
                    // AX removes it. There is no second action to authorize.
                    guard attempted == prompt.id else { throw YouTubeNavigationFailure.notInteractive }
                } else {
                    guard eligible, !baseline.contains(prompt.id), admits(prompt) else {
                        throw YouTubeNavigationFailure.notInteractive
                    }
                    try revalidate(prompt)
                    try check()
                    // Consume the allowance before the effect. An AX error can
                    // mean the press happened; only subsequent reads may repeat.
                    attempted = prompt.id
                    press(prompt)
                    try check()
                }
            }
            pause(min(0.05, max(0, deadline - now())))
        }
    }
}
