import Foundation
import Testing
@testable import RemoteMacReceiver

struct YouTubeSearchFieldReadinessTests {
    @Test func zeroFieldsWaitForTheSameWindowToBecomeReady() throws {
        let test = SearchReadinessFixture()
        test.rows = [[], [], [7]]
        #expect(try test.run() == 7)
        #expect(test.probes == 3 && test.pauses.count == 2)
        #expect(test.verifications == 6)
    }

    @Test func readyFieldReturnsWithoutAnExtraProbeOrWait() throws {
        let test = SearchReadinessFixture()
        test.rows = [[7]]
        #expect(try test.run() == 7)
        #expect(test.probes == 1 && test.pauses.isEmpty)
        #expect(test.verifications == 2)
    }

    @Test func missingFieldStopsAtTheExistingDeadline() {
        let test = SearchReadinessFixture()
        test.deadline = 0.25
        #expect(throws: YouTubeNavigationFailure.timedOut) { try test.run() }
        #expect(test.now == test.deadline && test.probes == 3)
        #expect(test.pauses.count == 3 && test.pauses.allSatisfy { $0 > 0 && $0 <= 0.1 })
    }

    @Test func ambiguityNeverRetriesEvenIfTheNextReadWouldBeUnique() {
        let test = SearchReadinessFixture()
        test.rows = [[7, 8], [7]]
        #expect(throws: YouTubeNavigationFailure.notInteractive) { try test.run() }
        #expect(test.probes == 1 && test.pauses.isEmpty)
    }

    @Test func ambiguityAfterAnEmptyProbeStillStopsImmediately() {
        let test = SearchReadinessFixture()
        test.rows = [[], [7, 8], [7]]
        #expect(throws: YouTubeNavigationFailure.notInteractive) { try test.run() }
        #expect(test.probes == 2 && test.pauses.count == 1)
    }

    @Test(arguments: [YouTubeNavigationFailure.unavailable, .permission, .changed, .wrongApplication])
    func hardFailuresNeverBecomeReadinessRetries(_ failure: YouTubeNavigationFailure) {
        let test = SearchReadinessFixture()
        test.probeFailure = failure
        #expect(throws: failure) { try test.run() }
        #expect(test.probes == 1 && test.pauses.isEmpty)
    }

    @Test func cancellationDuringAWaitPreventsTheNextProbe() {
        let test = SearchReadinessFixture()
        test.rows = [[], [7]]
        test.afterPause = { $0.identityIsCurrent = false }
        #expect(throws: YouTubeNavigationFailure.changed) { try test.run() }
        #expect(test.probes == 1 && test.pauses.count == 1)
    }

    @Test func identityChangeDuringAProbeRejectsItsCandidate() {
        let test = SearchReadinessFixture()
        test.rows = [[7]]
        test.afterProbe = { $0.identityIsCurrent = false }
        #expect(throws: YouTubeNavigationFailure.changed) { try test.run() }
        #expect(test.probes == 1 && test.pauses.isEmpty)
    }

    @Test func blockingProbeCannotReturnAFieldAfterTheDeadline() {
        let test = SearchReadinessFixture()
        test.rows = [[7]]
        test.afterProbe = { $0.now = $0.deadline + 0.01 }
        #expect(throws: YouTubeNavigationFailure.timedOut) { try test.run() }
        #expect(test.probes == 1 && test.pauses.isEmpty)
    }
}

private final class SearchReadinessFixture {
    var now: TimeInterval = 0
    var deadline: TimeInterval = 1
    var rows: [[Int]] = [[]]
    var probes = 0
    var verifications = 0
    var pauses: [TimeInterval] = []
    var identityIsCurrent = true
    var probeFailure: YouTubeNavigationFailure?
    var afterProbe: (SearchReadinessFixture) -> Void = { _ in }
    var afterPause: (SearchReadinessFixture) -> Void = { _ in }

    func run() throws -> Int {
        try YouTubeSearchFieldReadiness.wait(deadline: deadline, now: { self.now }, pause: { interval in
            self.pauses.append(interval); self.now += interval; self.afterPause(self)
        }, verify: {
            self.verifications += 1
            guard self.identityIsCurrent else { throw YouTubeNavigationFailure.changed }
        }, probe: {
            self.probes += 1
            if let failure = self.probeFailure { throw failure }
            let row = self.rows[min(self.probes - 1, self.rows.count - 1)]
            self.afterProbe(self)
            return try YouTubeSearchFieldReadiness.unique(row)
        })
    }
}
