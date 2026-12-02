import Foundation

/// Polls only discovery reads. The caller owns all input effects after return.
enum YouTubeSearchFieldReadiness {
    static func unique<Field>(_ candidates: [Field]) throws -> Field? {
        guard candidates.count <= 1 else { throw YouTubeNavigationFailure.notInteractive }
        return candidates.first
    }

    static func wait<Field>(deadline: TimeInterval, now: () -> TimeInterval,
                            pause: (TimeInterval) -> Void, verify: () throws -> Void,
                            probe: () throws -> Field?) throws -> Field {
        while true {
            try verify()
            guard deadline.isFinite, now() < deadline else { throw YouTubeNavigationFailure.timedOut }
            let field = try probe()
            try verify()
            guard now() < deadline else { throw YouTubeNavigationFailure.timedOut }
            if let field { return field }
            // Only a successful, unambiguous empty discovery is transient.
            // Identity changes and read errors propagate without another probe.
            pause(min(0.1, max(0, deadline - now())))
        }
    }
}
