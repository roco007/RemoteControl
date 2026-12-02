import Foundation

/// Bounded focus acquisition for one exact, already verified player-page button.
enum YouTubePlayerPageFocus {
    static func perform(deadline: TimeInterval, now: () -> TimeInterval, wait: (TimeInterval) -> Void,
                        validate: () throws -> Void, focus: () throws -> Void,
                        isFocused: () throws -> Bool, pressReturn: () throws -> Void) throws {
        func check() throws {
            try validate()
            guard now() < deadline else { throw YouTubeNavigationFailure.timedOut }
        }
        try check()
        let focusUntil = min(deadline, now() + 0.8)
        // Focus is requested once. Only readiness reads repeat; a failed or
        // uncertain input effect is never replayed.
        try focus()
        while true {
            try check()
            let focused = try isFocused()
            try check()
            guard now() < focusUntil else { throw YouTubeNavigationFailure.notInteractive }
            if focused { break }
            wait(min(0.025, max(0, focusUntil - now())))
        }
        try check()
        guard try isFocused() else { throw YouTubeNavigationFailure.changed }
        try check()
        try pressReturn()
    }
}
