import Testing
@testable import RemoteMacReceiver

struct YouTubeWindowPreparationTests {
    @Test func absentApplicationIsNeverStartedByPreparation() throws {
        #expect(try !YouTubeWindowAdapter.requiresBackgroundActivation(processCount: 0,
            hasForegroundProcess: false, singleRegisteredProfile: false))
    }

    @Test(arguments: [1, 2])
    func foregroundApplicationDoesNotNeedActivation(_ count: Int) throws {
        #expect(try !YouTubeWindowAdapter.requiresBackgroundActivation(processCount: count,
            hasForegroundProcess: true, singleRegisteredProfile: false))
    }

    @Test func oneBackgroundProcessInTheSelectedProfileCanBeActivated() throws {
        #expect(try YouTubeWindowAdapter.requiresBackgroundActivation(processCount: 1,
            hasForegroundProcess: false, singleRegisteredProfile: true))
    }

    @Test(arguments: [1, 2])
    func ambiguousProfileNeverActivatesABackgroundApplication(_ count: Int) {
        #expect(throws: YouTubeNavigationFailure.wrongApplication) {
            try YouTubeWindowAdapter.requiresBackgroundActivation(processCount: count,
                hasForegroundProcess: false, singleRegisteredProfile: false)
        }
    }

    @Test func severalBackgroundProcessesNeverChooseAnArbitraryOne() {
        #expect(throws: YouTubeNavigationFailure.wrongApplication) {
            try YouTubeWindowAdapter.requiresBackgroundActivation(processCount: 2,
                hasForegroundProcess: false, singleRegisteredProfile: true)
        }
    }
}
