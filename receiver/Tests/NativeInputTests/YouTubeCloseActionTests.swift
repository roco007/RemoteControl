import ApplicationServices
import Testing
@testable import RemoteMacReceiver

struct YouTubeCloseActionTests {
    @Test func semanticCloseDoesNotRequireVisibleTrafficLightPixels() throws {
        var requested = 0, pressed = 0, pointerPreparation = 0, validations = 0
        try YouTubeWindowAdapter.performCloseAction(semanticPressAvailable: true, validate: {
            validations += 1
        }, prepareCoordinate: {
            pointerPreparation += 1
            throw YouTubeNavigationFailure.notInteractive
        }, markRequested: { requested += 1 }, press: {
            pressed += 1
            return .cannotComplete
        })
        #expect(pointerPreparation == 0 && requested == 1 && pressed == 1)
        #expect(validations == 2)
    }

    @Test func obscuredCoordinateFallbackCannotMarkOrClick() {
        var requested = 0, pressed = 0
        #expect(throws: YouTubeNavigationFailure.notInteractive) {
            try YouTubeWindowAdapter.performCloseAction(semanticPressAvailable: false, validate: {}, prepareCoordinate: {
                throw YouTubeNavigationFailure.notInteractive
            }, markRequested: { requested += 1 }, press: {
                pressed += 1; return .success
            })
        }
        #expect(requested == 0 && pressed == 0)
    }

    @Test func coordinateFallbackPreparesAndRevalidatesBeforeItsOnlyClick() throws {
        var events: [String] = []
        try YouTubeWindowAdapter.performCloseAction(semanticPressAvailable: false, validate: { events.append("validate") }, prepareCoordinate: {
            events.append("prepare")
            return { events.append("click") }
        }, markRequested: { events.append("requested") }, press: {
            events.append("press"); return .success
        })
        #expect(events == ["prepare", "validate", "requested", "click", "validate"])
    }

    @Test func failedSemanticRevalidationDoesNotPreparePixelsOrAttemptClose() {
        var requested = 0, pressed = 0, pointerPreparation = 0
        #expect(throws: YouTubeNavigationFailure.changed) {
            try YouTubeWindowAdapter.performCloseAction(semanticPressAvailable: true, validate: {
                throw YouTubeNavigationFailure.changed
            }, prepareCoordinate: {
                pointerPreparation += 1; return {}
            }, markRequested: { requested += 1 }, press: {
                pressed += 1; return .success
            })
        }
        #expect(pointerPreparation == 0 && requested == 0 && pressed == 0)
    }

    @Test func coordinateRevalidationFailureNeverClicksOrFallsBackToPress() {
        var requested = 0, clicked = 0, pressed = 0
        #expect(throws: YouTubeNavigationFailure.changed) {
            try YouTubeWindowAdapter.performCloseAction(semanticPressAvailable: false, validate: {
                throw YouTubeNavigationFailure.changed
            }, prepareCoordinate: { { clicked += 1 } }, markRequested: { requested += 1 }, press: {
                pressed += 1; return .success
            })
        }
        #expect(requested == 0 && clicked == 0 && pressed == 0)
    }
}
