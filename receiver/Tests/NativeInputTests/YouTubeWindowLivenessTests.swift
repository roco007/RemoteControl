import ApplicationServices
import Testing
@testable import RemoteMacReceiver

struct YouTubeWindowLivenessTests {
    @Test func readableRetainedWindowContradictsAnEmptyInventory() {
        #expect(YouTubeWindowAdapter.referenceState(status: .success, hasValue: true) == .present)
    }

    @Test func onlyDefinitivelyInvalidReferenceProvesAbsence() {
        #expect(YouTubeWindowAdapter.referenceState(status: .invalidUIElement, hasValue: false) == .absent)
    }

    @Test(arguments: [AXError.cannotComplete, .noValue, .attributeUnsupported, .notImplemented, .failure])
    func unreadableRetainedWindowDoesNotProveClosure(_ status: AXError) {
        #expect(YouTubeWindowAdapter.referenceState(status: status, hasValue: false) == .unknown)
    }

    @Test func successfulReadWithoutAValueStillCannotProveClosure() {
        #expect(YouTubeWindowAdapter.referenceState(status: .success, hasValue: false) == .unknown)
    }
}
