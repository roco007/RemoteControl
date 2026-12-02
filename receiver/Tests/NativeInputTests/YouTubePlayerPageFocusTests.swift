import Foundation
import Testing
@testable import RemoteMacReceiver

struct YouTubePlayerPageFocusTests {
    private final class Fixture {
        var time: TimeInterval = 10
        var deadline: TimeInterval = 12
        var focusCount = 0
        var returnCount = 0
        var focusedReads = 0
        var current = true
        var focusedAfter: TimeInterval = 10.15
        var focusError: YouTubeNavigationFailure?
        var returnError: YouTubeNavigationFailure?
        var afterWait: (() -> Void)?
        var afterFocus: (() -> Void)?
        var focusedOverride: (() -> Bool)?

        func run() throws {
            try YouTubePlayerPageFocus.perform(deadline: deadline, now: { self.time }, wait: { duration in
                self.time += duration; self.afterWait?()
            }, validate: {
                guard self.current else { throw YouTubeNavigationFailure.changed }
            }, focus: {
                self.focusCount += 1
                if let error = self.focusError { throw error }
                self.afterFocus?()
            }, isFocused: {
                self.focusedReads += 1
                return self.focusedOverride?() ?? (self.time >= self.focusedAfter)
            }, pressReturn: {
                self.returnCount += 1
                if let error = self.returnError { throw error }
            })
        }
    }

    @Test func focusesExactButtonOnceThenSendsOneReturnAfterReadOnlyReadiness() throws {
        let f = Fixture()
        try f.run()
        #expect(f.focusCount == 1)
        #expect(f.returnCount == 1)
        #expect(f.time >= f.focusedAfter && f.time <= 10.8)
    }

    @Test func anotherFocusedElementNeverReceivesReturn() {
        let f = Fixture(); f.focusedAfter = 20
        #expect(throws: YouTubeNavigationFailure.notInteractive) { try f.run() }
        #expect(f.focusCount == 1 && f.returnCount == 0)
        #expect(f.time <= 10.8)
    }

    @Test func cancellationDuringFocusWaitDoesNotSendReturnOrRefocus() {
        let f = Fixture(); f.afterWait = { f.current = false }
        #expect(throws: YouTubeNavigationFailure.changed) { try f.run() }
        #expect(f.focusCount == 1 && f.returnCount == 0)
    }

    @Test func focusLostAfterReadyReadPreventsReturn() {
        let f = Fixture(); f.focusedOverride = { f.focusedReads == 1 }
        #expect(throws: YouTubeNavigationFailure.changed) { try f.run() }
        #expect(f.focusCount == 1 && f.returnCount == 0)
    }

    @Test func changedButtonOrWindowAfterFocusPreventsReturn() {
        let f = Fixture(); f.afterFocus = { f.current = false }
        #expect(throws: YouTubeNavigationFailure.changed) { try f.run() }
        #expect(f.focusCount == 1 && f.returnCount == 0)
    }

    @Test func failedFocusIsNotRetriedAndNeverSendsReturn() {
        let f = Fixture(); f.focusError = .unavailable
        #expect(throws: YouTubeNavigationFailure.unavailable) { try f.run() }
        #expect(f.focusCount == 1 && f.returnCount == 0)
    }

    @Test func uncertainReturnIsNeverReplayed() {
        let f = Fixture(); f.focusedAfter = 10; f.returnError = .unavailable
        #expect(throws: YouTubeNavigationFailure.unavailable) { try f.run() }
        #expect(f.focusCount == 1 && f.returnCount == 1)
    }

    @Test func expiredOperationNeverFocusesOrSendsReturn() {
        let f = Fixture(); f.deadline = f.time
        #expect(throws: YouTubeNavigationFailure.timedOut) { try f.run() }
        #expect(f.focusCount == 0 && f.returnCount == 0)
    }

    @Test func focusReadCompletingAfterDeadlineCannotSendReturn() {
        let f = Fixture(); f.focusedAfter = 10; f.afterFocus = { f.time = 13 }
        #expect(throws: YouTubeNavigationFailure.timedOut) { try f.run() }
        #expect(f.focusCount == 1 && f.returnCount == 0)
    }

    @Test func operationDeadlineBoundsFocusWait() {
        let f = Fixture(); f.deadline = 10.2; f.focusedAfter = 20
        #expect(throws: YouTubeNavigationFailure.timedOut) { try f.run() }
        #expect(f.focusCount == 1 && f.returnCount == 0)
        #expect(f.time <= f.deadline)
    }
}
