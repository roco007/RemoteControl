import Foundation
import ApplicationServices
import Testing
@testable import RemoteMacReceiver

struct YouTubePlaybackRouterTests {
    @Test func musicDirectWatchNavigatesTheSameWindowWithoutCloseOrLaunch() throws {
        let f = PlaybackRouterFixture(); f.directNavigationEnabled = true; let app = f.app(music: true)
        f.set(app, [f.window("music", focus: true, url: f.target("old", music: true).url)], running: true)
        let target = try f.musicWatch()
        let result = try f.router.route(target: target, app: app, deadline: 15, isCurrent: { f.current })
        #expect(result.id == "music" && result.documentURL == target.url)
        #expect(f.directNavigations == ["music"] && f.closed.isEmpty && f.launches.isEmpty)
        #expect(f.directLaunchChecks == 0 && f.events == ["navigate_direct"])
    }
    @Test(arguments: [false, true]) func missingMusicBridgeNeverClosesOrLaunches(_ existing: Bool) throws {
        let f = PlaybackRouterFixture(); let app = f.app(music: true)
        if existing { f.set(app, [f.window("music", focus: true, url: f.target("old", music: true).url)], running: true) }
        #expect(throws: YouTubePlaybackRouter.Failure.bridgeRequired) {
            try f.router.route(target: f.musicWatch(), app: app, deadline: 15, isCurrent: { f.current })
        }
        #expect(f.closed.isEmpty && f.launches.isEmpty && f.directNavigations.isEmpty)
    }
    @Test func firstMusicLaunchRequiresBridgeAbsenceThenLaterUsesTheSameWindow() throws {
        let f = PlaybackRouterFixture(); f.directNavigationEnabled = true; let app = f.app(music: true)
        let first = try f.router.route(target: f.musicWatch(), app: app, deadline: 15, isCurrent: { f.current })
        let second = try f.router.route(target: f.musicWatch("TQqBjSAK52s"), app: app, deadline: 15, isCurrent: { f.current })
        #expect(first.id == second.id && f.directLaunchChecks == 1)
        #expect(f.closed.isEmpty && f.launches.count == 1 && f.directNavigations == [first.id])
        #expect(f.events == ["direct_absence", "launch", "navigate_direct"])
    }
    @Test func bridgeReportingAnExistingTabBlocksNativeFalseAbsence() throws {
        let f = PlaybackRouterFixture(); f.directNavigationEnabled = true; f.directLaunchFailure = .ambiguous
        let app = f.app(music: true)
        #expect(throws: YouTubePlaybackRouter.Failure.ambiguous) {
            try f.router.route(target: f.musicWatch(), app: app, deadline: 15, isCurrent: { f.current })
        }
        #expect(f.directLaunchChecks == 1 && f.launches.isEmpty && f.closed.isEmpty)
    }
    @Test(arguments: [YouTubeNavigationFailure.unavailable, .changed, .timedOut])
    func uncertainDirectNavigationNeverClosesLaunchesOrRetries(_ failure: YouTubeNavigationFailure) throws {
        let f = PlaybackRouterFixture(); f.directNavigationEnabled = true; f.directNavigationFailure = failure
        let app = f.app(music: true)
        f.set(app, [f.window("music", focus: true, url: f.target("old", music: true).url)], running: true)
        #expect(throws: failure) {
            try f.router.route(target: f.musicWatch(), app: app, deadline: 15, isCurrent: { f.current })
        }
        #expect(f.directNavigations == ["music"] && f.closed.isEmpty && f.launches.isEmpty)
    }
    @Test(arguments: [false, true]) func directNavigationRequiresTheOriginalWindowToReachTheExactURL(_ otherMatches: Bool) throws {
        let f = PlaybackRouterFixture(); f.directNavigationEnabled = true; f.directNavigationCompletes = false
        let app = f.app(music: true), target = try f.musicWatch()
        let old = f.window("music", focus: true, url: f.target("old", music: true).url)
        f.set(app, [old], running: true)
        f.onDirectNavigate = {
            if otherMatches { f.set(app, [old, f.window("other", focus: true, url: target.url)], running: true) }
        }
        #expect(throws: YouTubePlaybackRouter.Failure.timedOut) {
            try f.router.route(target: target, app: app, deadline: 15, isCurrent: { f.current })
        }
        #expect(f.directNavigations == ["music"] && f.closed.isEmpty && f.launches.isEmpty)
    }
    @Test func canceledDirectNavigationNeverClosesOrLaunches() throws {
        let f = PlaybackRouterFixture(); f.directNavigationEnabled = true
        let app = f.app(music: true)
        f.set(app, [f.window("music", focus: true, url: f.target("old", music: true).url)], running: true)
        f.onDirectNavigate = { f.current = false }
        #expect(throws: YouTubePlaybackRouter.Failure.canceled) {
            try f.router.route(target: f.musicWatch(), app: app, deadline: 15, isCurrent: { f.current })
        }
        #expect(f.directNavigations == ["music"] && f.closed.isEmpty && f.launches.isEmpty)
    }
    @Test(arguments: [false, true]) func directLaunchHandshakeCannotOutliveCancellationOrDeadline(_ canceled: Bool) throws {
        let f = PlaybackRouterFixture(); f.directNavigationEnabled = true; let app = f.app(music: true)
        f.onDirectLaunchCheck = { if canceled { f.current = false } else { f.time = 15 } }
        #expect(throws: canceled ? YouTubePlaybackRouter.Failure.canceled : .timedOut) {
            try f.router.route(target: f.musicWatch(), app: app, deadline: 15, isCurrent: { f.current })
        }
        #expect(f.directLaunchChecks == 1 && f.launches.isEmpty && f.closed.isEmpty)
    }
    @Test func nativeWindowAppearingDuringBridgeAbsenceCheckBlocksLaunch() throws {
        let f = PlaybackRouterFixture(); f.directNavigationEnabled = true; let app = f.app(music: true)
        f.onDirectLaunchCheck = { f.set(app, [f.window("external", focus: true, url: f.target("old", music: true).url)], running: true) }
        #expect(throws: YouTubePlaybackRouter.Failure.unavailable) {
            try f.router.route(target: f.musicWatch(), app: app, deadline: 15, isCurrent: { f.current })
        }
        #expect(f.directLaunchChecks == 1 && f.launches.isEmpty && f.closed.isEmpty)
    }
    @Test func explicitMusicSearchDoesNotUseTheDirectBridge() throws {
        let f = PlaybackRouterFixture(); f.directNavigationEnabled = true; f.searchNavigationEnabled = true
        f.directNavigationFailure = .unavailable; f.directLaunchFailure = .ambiguous
        let app = f.app(music: true)
        f.set(app, [f.window("music", focus: true, url: f.target("old", music: true).url)], running: true)
        try f.route("new", app: app, music: true)
        #expect(f.navigations == ["music"] && f.directNavigations.isEmpty && f.directLaunchChecks == 0)
        #expect(f.closed.isEmpty && f.launches.isEmpty)
    }
    @Test func uncertainAXCloseStillLaunchesDirectVideoOnlyAfterObservedClosure() throws {
        let f = PlaybackRouterFixture(); let app = f.app()
        f.closePressStatus = .cannotComplete
        f.set(app, [f.window("old", focus: true)], running: true)
        let target = try #require(try YouTubeMediaTarget.resolve(URL(string: "https://www.youtube.com/watch?v=-u-nzTDFiSQ")!))

        let replacement = try f.router.route(target: target, app: app, deadline: 15, isCurrent: { f.current })

        #expect(f.closed == ["old"] && f.launches == [f.key(app)])
        #expect(f.events == ["close", "closed", "launch"])
        #expect(replacement.documentURL == target.url)
    }
    @Test func uncertainCloseThatLeavesWindowOpenNeverLaunchesOrRepeatsClose() {
        let f = PlaybackRouterFixture(); let app = f.app(); f.closePressStatus = .cannotComplete; f.closeCompletes = false
        f.set(app, [f.window("old", focus: true)], running: true)

        #expect(throws: YouTubePlaybackRouter.Failure.closeUnconfirmed) { try f.route("next", app: app) }

        #expect(f.closed == ["old"] && f.launches.isEmpty && f.events == ["close"])
        #expect(f.time >= 12 && f.time <= 12.1)
    }
    @Test func uncertainCloseWaitsForDelayedDisappearanceWithoutAnotherPress() throws {
        let f = PlaybackRouterFixture(); let app = f.app(); f.closePressStatus = .cannotComplete; f.closeCompletes = false
        f.set(app, [f.window("old", focus: true)], running: true)
        f.onWait = { f.set(app, [], running: false) }

        try f.route("next", app: app)

        #expect(f.time >= 0.1 && f.closed == ["old"] && f.launches.count == 1)
        #expect(f.events == ["close", "closed", "launch"])
    }
    @Test func cancellationAfterUncertainCloseNeverLaunches() {
        let f = PlaybackRouterFixture(); let app = f.app(); f.closePressStatus = .cannotComplete
        f.set(app, [f.window("old", focus: true)], running: true)
        f.onClosePress = { f.current = false }

        #expect(throws: YouTubePlaybackRouter.Failure.canceled) { try f.route("next", app: app) }

        #expect(f.closed == ["old"] && f.launches.isEmpty)
    }
    @Test func permissionLossAfterUncertainCloseIsStillTerminal() {
        let f = PlaybackRouterFixture(); let app = f.app(); f.closePressStatus = .cannotComplete
        f.set(app, [f.window("old", focus: true)], running: true)
        f.onClosePress = { f.closeValidationFailure = .permission }

        #expect(throws: YouTubeNavigationFailure.permission) { try f.route("next", app: app) }

        #expect(f.closed == ["old"] && f.launches.isEmpty)
    }
    @Test func inaccessibleClosureAfterUncertainPressNeverCountsAsClosed() {
        let f = PlaybackRouterFixture(); let app = f.app(); f.closePressStatus = .cannotComplete
        f.set(app, [f.window("old", focus: true)], running: true)
        f.onIsClosed = { throw YouTubeNavigationFailure.unavailable }

        #expect(throws: YouTubePlaybackRouter.Failure.closeUnconfirmed) { try f.route("next", app: app) }

        #expect(f.closed == ["old"] && f.launches.isEmpty && f.events == ["close"])
        #expect(f.time >= 12 && f.time <= 12.1)
    }
    @Test func preparesTheSelectedApplicationBeforeItsFirstSnapshot() throws {
        let f = PlaybackRouterFixture(); f.prepareEnabled = true; f.searchNavigationEnabled = true
        let app = f.app(); f.set(app, [f.window("old", focus: true)], running: true)
        f.onSnapshot = { #expect(f.preparations == [f.key(app)]) }

        try f.route("next", app: app)

        #expect(f.preparations == [f.key(app)] && f.preparedTargets == [f.target("next").url])
        #expect(f.events == ["prepare", "navigate"])
        #expect(f.navigations == ["old"] && f.closed.isEmpty && f.launches.isEmpty)
    }
    @Test func snapshotRetriesNeverRepeatApplicationPreparation() throws {
        let f = PlaybackRouterFixture(); f.prepareEnabled = true; f.searchNavigationEnabled = true
        let app = f.app(); f.set(app, [f.window("old", focus: true)], running: true)
        var failedReads = 0
        f.onSnapshot = {
            #expect(f.preparations.count == 1)
            if failedReads < 2 { failedReads += 1; throw YouTubeNavigationFailure.unavailable }
        }

        try f.route("next", app: app)

        #expect(failedReads == 2 && f.preparations.count == 1)
        #expect(f.events == ["prepare", "navigate"] && f.time >= 0.2)
        #expect(f.closed.isEmpty && f.launches.isEmpty)
    }
    @Test func canceledRequestDoesNotPrepareOrReadTheApplication() {
        let f = PlaybackRouterFixture(); f.prepareEnabled = true; f.current = false
        let app = f.app()

        do { try f.route("next", app: app); Issue.record("Expected canceled preparation") }
        catch { #expect(error as? YouTubePlaybackRouter.Failure == .canceled) }

        #expect(f.preparations.isEmpty && f.snapshotCount == 0)
        #expect(f.navigations.isEmpty && f.closed.isEmpty && f.launches.isEmpty)
    }
    @Test(arguments: [YouTubeNavigationFailure.unavailable, .permission, .wrongApplication])
    func preparationFailureIsTerminalBeforeAnySnapshotOrControl(_ failure: YouTubeNavigationFailure) {
        let f = PlaybackRouterFixture(); f.prepareEnabled = true; f.prepareFailure = failure
        let app = f.app()

        do { try f.route("next", app: app); Issue.record("Expected preparation failure") }
        catch { #expect(error as? YouTubeNavigationFailure == failure) }

        #expect(f.preparations.count == 1 && f.snapshotCount == 0 && f.time == 0)
        #expect(f.navigations.isEmpty && f.closed.isEmpty && f.launches.isEmpty)
    }
    @Test(arguments: [false, true]) func cancellationOrDeadlineDuringPreparationStopsBeforeTheFirstSnapshot(_ cancel: Bool) {
        let f = PlaybackRouterFixture(); f.prepareEnabled = true
        let app = f.app()
        f.onPrepare = { if cancel { f.current = false } else { f.time = 12 } }

        do { try f.route("next", app: app); Issue.record("Expected preparation to be canceled or expired") }
        catch { #expect(error as? YouTubePlaybackRouter.Failure == (cancel ? .canceled : .timedOut)) }

        #expect(f.preparations.count == 1 && f.snapshotCount == 0)
        #expect(f.navigations.isEmpty && f.closed.isEmpty && f.launches.isEmpty)
    }
    @Test(arguments: [false, true]) func repeatedSearchesNavigateTheSameWindowWithoutClosingOrLaunching(_ music: Bool) throws {
        let f = PlaybackRouterFixture(); f.searchNavigationEnabled = true
        let app = f.app(music: music)
        f.navigationIdentity = .init(bundleID: app.bundleIdentifier, pid: 42, window: "same-window")
        let first = try f.router.route(target: f.target("one", music: music), app: app, deadline: 15, isCurrent: { f.current })
        let second = try f.router.route(target: f.target("two", music: music), app: app, deadline: 15, isCurrent: { f.current })
        let third = try f.router.route(target: f.target("three", music: music), app: app, deadline: 15, isCurrent: { f.current })

        #expect(first.id == second.id && second.id == third.id)
        #expect(third.navigationIdentity == f.navigationIdentity)
        #expect(f.navigations == ["window-1", "window-1"] && f.closed.isEmpty && f.launches.count == 1)
        #expect(f.events == ["launch", "navigate", "navigate"])
        #expect(f.windows(app).map(\.documentURL) == [f.target("three", music: music).url])
    }
    @Test func searchWithNoExistingWindowStillLaunchesOnce() throws {
        let f = PlaybackRouterFixture(); f.searchNavigationEnabled = true
        let app = f.app(); try f.route("first", app: app)
        #expect(f.navigations.isEmpty && f.closed.isEmpty && f.launches.count == 1)
        #expect(f.windows(app).map(\.id) == ["window-1"])
    }
    @Test(arguments: [YouTubeNavigationFailure.notInteractive, .unavailable])
    func searchNavigationFailureNeverFallsBackToClosingOrLaunching(_ failure: YouTubeNavigationFailure) {
        let f = PlaybackRouterFixture(); f.searchNavigationEnabled = true
        let app = f.app(); f.set(app, [f.window("old", focus: true)], running: true)
        f.navigationFailure = failure

        do { try f.route("next", app: app); Issue.record("Expected the search navigation failure") }
        catch { #expect(error as? YouTubeNavigationFailure == failure) }

        #expect(f.navigations == ["old"] && f.closed.isEmpty && f.launches.isEmpty)
        #expect(f.windows(app).map(\.id) == ["old"])
    }
    @Test(arguments: [false, true]) func searchNavigationNeverAdoptsAnotherMatchingWindow(_ originalDisappears: Bool) {
        let f = PlaybackRouterFixture(); f.searchNavigationEnabled = true; f.navigationCompletes = false
        let app = f.app(); let old = f.window("old", focus: true)
        f.set(app, [old], running: true)
        f.onNavigate = { _, target in
            f.set(app, (originalDisappears ? [] : [old]) + [f.window("other", focus: true, url: target.url)], running: true)
        }

        f.expectFailure { try f.route("next", app: app) }

        #expect(f.navigations == ["old"] && f.closed.isEmpty && f.launches.isEmpty)
        #expect(f.time <= 12.1)
    }
    @Test(arguments: [false, true]) func canceledOrExpiredSearchNavigationNeverRepeatsTheEffect(_ cancel: Bool) {
        let f = PlaybackRouterFixture(); f.searchNavigationEnabled = true; f.navigationCompletes = false
        let app = f.app(); f.set(app, [f.window("old", focus: true)], running: true)
        if cancel { f.onWait = { f.current = false } }

        do { try f.route("next", app: app); Issue.record("Expected cancellation or deadline failure") }
        catch { #expect(error as? YouTubePlaybackRouter.Failure == (cancel ? .canceled : .timedOut)) }

        #expect(f.navigations == ["old"] && f.closed.isEmpty && f.launches.isEmpty)
        #expect(f.time <= 12.1)
    }
    @Test func freshExplicitSearchCanFollowAnUncertainNavigationWithoutAutomaticReplay() throws {
        let f = PlaybackRouterFixture(); f.searchNavigationEnabled = true
        let app = f.app(); f.set(app, [f.window("old", focus: true)], running: true)
        f.navigationFailure = .unavailable
        f.expectFailure { try f.route("one", app: app) }
        f.navigationFailure = nil

        try f.route("two", app: app)

        #expect(f.navigations == ["old", "old"] && f.closed.isEmpty && f.launches.isEmpty)
        #expect(f.windows(app).map(\.documentURL) == [f.target("two").url])
    }
    @Test func directMediaStillUsesConfirmedReplacementWhenSearchNavigationIsAvailable() throws {
        let f = PlaybackRouterFixture(); f.searchNavigationEnabled = true
        let app = f.app(); try f.route("one", app: app)
        let direct = try #require(try YouTubeMediaTarget.resolve(URL(string: "https://youtu.be/video-two")!))

        try f.router.route(target: direct, app: app, deadline: 15, isCurrent: { f.current })

        #expect(f.navigations.isEmpty && f.closed == ["window-1"] && f.launches.count == 2)
        #expect(f.windows(app).map(\.documentURL) == [direct.url])
    }
    @Test(arguments: [false, true]) func repeatedQueriesReplaceOneExactWindow(_ music: Bool) throws {
        let f = PlaybackRouterFixture(); let app = f.app(music: music)
        try f.route("one", app: app, music: music); try f.route("two", app: app, music: music)
        #expect(f.launches.count == 2 && f.closed.count == 1)
        #expect(f.windows(app).map(\.documentURL) == [f.target("two", music: music).url])
        #expect(f.events == ["launch", "close", "closed", "launch"])
    }
    @Test(arguments: [false, true]) func boundWindowHiddenByTemporaryEmptyInventoryIsRecoveredBeforeReplacement(_ music: Bool) throws {
        let f = PlaybackRouterFixture(); let app = f.app(music: music)
        try f.route("one", app: app, music: music)
        var hiddenReads = 0
        f.snapshotOverride = { actual in
            guard hiddenReads < 2 else { return actual }
            hiddenReads += 1
            return .init(windows: [], applicationRunning: true)
        }

        try f.route("two", app: app, music: music)

        #expect(hiddenReads == 2 && f.time >= 0.2)
        #expect(f.closed == ["window-1"] && f.launches.count == 2)
        #expect(f.windows(app).map(\.documentURL) == [f.target("two", music: music).url])
        #expect(f.events == ["launch", "close", "closed", "launch"])
    }
    @Test(arguments: [false, true]) func boundWindowHiddenByPersistentEmptyInventoryNeverLaunchesAgainAndKeepsItsBinding(_ music: Bool) throws {
        let f = PlaybackRouterFixture(); let app = f.app(music: music)
        try f.route("one", app: app, music: music)
        // Hide the inventory only: the existing window remains alive in the
        // fixture, so an incorrect launch creates a measurable duplicate.
        f.snapshotOverride = { _ in .init(windows: [], applicationRunning: true) }

        do { try f.route("two", app: app, music: music); Issue.record("Expected an uncertain inventory to time out") }
        catch { #expect(error as? YouTubePlaybackRouter.Failure == .timedOut) }

        #expect(f.time >= 12 && f.time <= 12.1)
        #expect(f.launches.count == 1 && f.closed.isEmpty)
        #expect(f.windows(app).map(\.id) == ["window-1"])
        f.snapshotOverride = nil
        try f.route("three", app: app, music: music)
        #expect(f.closed == ["window-1"] && f.launches.count == 2)
        #expect(f.windows(app).map(\.documentURL) == [f.target("three", music: music).url])
    }
    @Test func directLinksAndSearchesUseTheSameReplacementBoundary() throws {
        let f = PlaybackRouterFixture(); let app = f.app()
        try f.route("one", app: app)
        let direct = try #require(try YouTubeMediaTarget.resolve(URL(string: "https://youtu.be/video-two")!))
        try f.router.route(target: direct, app: app, deadline: f.time + 15, isCurrent: { f.current })
        #expect(f.windows(app).count == 1 && f.closed.count == 1)
        #expect(f.windows(app).first?.documentURL == direct.url)
    }
    @Test func servicesAndChromeProfilesKeepIndependentBindings() throws {
        let f = PlaybackRouterFixture(); let video = f.app(); let music = f.app(music: true); let other = f.app(profile: "Profile 2")
        try f.route("video", app: video); try f.route("music", app: music, music: true); try f.route("other", app: other)
        try f.route("video-two", app: video)
        #expect(f.windows(video).count == 1 && f.windows(music).count == 1 && f.windows(other).count == 1)
        #expect(f.closed == ["window-1"])
    }
    @Test func definitelyClosedWindowAllowsOneReplacement() throws {
        let f = PlaybackRouterFixture(); let app = f.app(); try f.route("one", app: app)
        f.set(app, [], running: false); try f.route("two", app: app)
        #expect(f.launches.count == 2 && f.closed.isEmpty && f.windows(app).count == 1)
    }
    @Test func focusedWindowIsSelectedWithoutClosingOtherWindows() throws {
        let f = PlaybackRouterFixture(); let app = f.app()
        f.set(app, [f.window("one", focus: false), f.window("two", focus: true)], running: true)
        try f.route("next", app: app)
        #expect(f.closed == ["two"] && f.windows(app).map(\.id).contains("one") && f.windows(app).count == 2)
    }
    @Test(arguments: [false, true]) func verifiedMediaWindowCanBeReplacedAlongsideOpaqueWindows(_ music: Bool) throws {
        let f = PlaybackRouterFixture(); let app = f.app(music: music)
        f.set(app, [f.opaque("helper-one"), f.window("media", focus: true, url: f.target("old", music: music).url),
                    f.opaque("helper-two"), f.opaque("helper-three")], running: true)

        try f.route("next", app: app, music: music)

        #expect(f.closed == ["media"] && f.launches.count == 1)
        #expect(Set(f.windows(app).map(\.id)) == ["helper-one", "helper-two", "helper-three", "window-1"])
    }
    @Test func onlyOpaqueWindowsNeverProveTheApplicationHasNoMediaWindow() {
        let f = PlaybackRouterFixture(); let app = f.app()
        f.set(app, [f.opaque("loading", focus: true), f.opaque("helper")], running: true)
        f.expectFailure { try f.route("next", app: app) }
        #expect(f.closed.isEmpty && f.launches.isEmpty)
    }
    @Test(arguments: [false, true]) func ownedWindowLosingVerificationNeverFallsBackToAnotherWindow(_ foreignOrigin: Bool) throws {
        let f = PlaybackRouterFixture(); let app = f.app(); try f.route("one", app: app)
        let owned = foreignOrigin
            ? f.window("window-1", focus: false, url: URL(string: "https://example.com/")!)
            : f.opaque("window-1")
        f.set(app, [owned, f.window("other", focus: true)], running: true)

        f.expectFailure { try f.route("two", app: app) }

        #expect(f.closed.isEmpty && f.launches.count == 1)
    }
    @Test func focusedOpaqueWindowDoesNotDisplaceTheSoleVerifiedMediaWindow() throws {
        let f = PlaybackRouterFixture(); let app = f.app()
        f.set(app, [f.opaque("helper", focus: true), f.window("media", focus: false)], running: true)
        try f.route("next", app: app)
        #expect(f.closed == ["media"] && f.launches.count == 1 && f.windows(app).contains { $0.id == "helper" })
    }
    @Test func expectedOpaqueWindowMayDisappearDuringConfirmedClose() throws {
        let f = PlaybackRouterFixture(); let app = f.app()
        f.set(app, [f.opaque("helper"), f.window("media", focus: true)], running: true)
        f.onSnapshot = { if !f.closed.isEmpty && f.launches.isEmpty { f.set(app, [], running: false) } }

        try f.route("next", app: app)

        #expect(f.closed == ["media"] && f.launches.count == 1 && f.windows(app).map(\.id) == ["window-1"])
    }
    @Test(arguments: [false, true]) func newWindowDuringCloseBlocksLaunchEvenWhenAnExpectedWindowDisappears(_ opaque: Bool) {
        let f = PlaybackRouterFixture(); let app = f.app()
        f.set(app, [f.opaque("helper"), f.window("media", focus: true)], running: true)
        f.onSnapshot = {
            if !f.closed.isEmpty && f.launches.isEmpty {
                f.set(app, [opaque ? f.opaque("new") : f.window("new", focus: true)], running: true)
            }
        }

        f.expectFailure { try f.route("next", app: app) }

        #expect(f.closed == ["media"] && f.launches.isEmpty)
    }
    @Test func aNewOpaqueWindowDoesNotPreventCorrelatingTheOneNewVerifiedReplacement() throws {
        let f = PlaybackRouterFixture(); let app = f.app()
        f.onSnapshot = {
            if !f.launches.isEmpty && !f.windows(app).contains(where: { $0.id == "new-helper" }) {
                f.set(app, f.windows(app) + [f.opaque("new-helper")], running: true)
            }
        }

        let result = try f.router.route(target: f.target("next"), app: app, deadline: 15, isCurrent: { true })

        #expect(result.id == "window-1" && f.launches.count == 1 && f.closed.isEmpty)
    }
    @Test func preexistingOpaqueWindowBecomingVerifiedCannotBeMistakenForTheLaunchedWindow() {
        let f = PlaybackRouterFixture(); let app = f.app(); f.launchCompletes = false
        f.set(app, [f.opaque("loading"), f.window("media", focus: true)], running: true)
        f.onWait = { f.set(app, [f.window("loading", focus: true, url: f.target("next").url)], running: true) }

        f.expectFailure { try f.route("next", app: app) }
        f.expectFailure { try f.route("another", app: app) }

        #expect(f.closed == ["media"] && f.launches.count == 1)
    }
    @Test func restoredUnrelatedWindowsDoNotHideTheUniqueRequestedSearch() throws {
        let f = PlaybackRouterFixture(); let app = f.app()
        f.onSnapshot = {
            if !f.launches.isEmpty && !f.windows(app).contains(where: { $0.id == "restored" }) {
                f.set(app, f.windows(app) + [f.window("restored", focus: false)], running: true)
            }
        }
        let replacement = try f.router.route(target: f.target("next"), app: app, deadline: 15, isCurrent: { true })
        #expect(replacement.documentURL == f.target("next").url)
        #expect(replacement.id == "window-1" && f.launches.count == 1 && f.closed.isEmpty)
    }

    @Test func twoNewMatchingWindowsDoNotProveWhichWindowTheLaunchCreated() {
        let f = PlaybackRouterFixture(); let app = f.app()
        f.onSnapshot = {
            if !f.launches.isEmpty && !f.windows(app).contains(where: { $0.id == "competing" }) {
                f.set(app, f.windows(app) + [f.window("competing", focus: false, url: f.target("next").url)], running: true)
            }
        }

        f.expectFailure { try f.route("next", app: app) }
        f.expectFailure { try f.route("another", app: app) }

        #expect(f.launches.count == 1 && f.closed.isEmpty)
    }
    @Test func ambiguousWindowsOrUnownedMultipleProfilesNeverLaunch() {
        let f = PlaybackRouterFixture(); let app = f.app()
        f.set(app, [f.window("one", focus: false), f.window("two", focus: false)], running: true)
        f.expectFailure { try f.route("next", app: app) }; #expect(f.closed.isEmpty && f.launches.isEmpty)
        let multi = f.app(profiles: ["Default", "Profile 2"])
        f.set(multi, [f.window("one", focus: true)], running: true)
        f.expectFailure { try f.route("next", app: multi) }; #expect(f.closed.isEmpty && f.launches.isEmpty)
    }
    @Test func unreadableSnapshotOrFailedCloseNeverFallsBackToLaunch() {
        let f = PlaybackRouterFixture(); let app = f.app(); f.snapshotFails = true
        f.expectFailure { try f.route("next", app: app) }; #expect(f.launches.isEmpty)
        f.snapshotFails = false; f.closeFails = true; f.set(app, [f.window("old", focus: true)], running: true)
        f.expectFailure { try f.route("next", app: app) }; #expect(f.launches.isEmpty)
    }
    @Test func unconfirmedCloseTimesOutWithoutLaunchOrRepeatedClose() {
        let f = PlaybackRouterFixture(); let app = f.app(); f.closeCompletes = false
        f.set(app, [f.window("old", focus: true)], running: true)
        f.expectFailure { try f.route("next", app: app) }
        #expect(f.closed == ["old"] && f.launches.isEmpty && f.time <= 12.1)
    }
    @Test func cancelWhileWaitingForCloseSuppressesLaunch() {
        let f = PlaybackRouterFixture(); let app = f.app(); f.closeCompletes = false
        f.set(app, [f.window("old", focus: true)], running: true); f.onWait = { f.current = false }
        f.expectFailure { try f.route("next", app: app) }; #expect(f.launches.isEmpty && f.closed.count == 1)
    }
    @Test(arguments: [YouTubeNavigationFailure.unavailable, .changed])
    func temporaryCloseConfirmationReadFailureRecoversWithoutRepeatingClose(_ failure: YouTubeNavigationFailure) throws {
        let f = PlaybackRouterFixture(); let app = f.app()
        f.set(app, [f.window("old", focus: true)], running: true)
        var failures = 0
        f.onIsClosed = {
            if failures == 0 { failures += 1; throw failure }
        }

        try f.route("next", app: app)

        #expect(failures == 1 && f.closed == ["old"] && f.launches.count == 1)
        #expect(f.events == ["close", "closed", "launch"])
        #expect(f.windows(app).map(\.documentURL) == [f.target("next").url])
        #expect(f.time >= 0.1 && f.time < 1)
    }
    @Test(arguments: [YouTubeNavigationFailure.unavailable, .changed])
    func temporaryPostCloseSnapshotFailureWaitsForVerifiedEmptyWindowList(_ failure: YouTubeNavigationFailure) throws {
        let f = PlaybackRouterFixture(); let app = f.app()
        f.set(app, [f.window("old", focus: true)], running: true)
        var failures = 0
        f.onSnapshot = {
            if !f.closed.isEmpty && f.launches.isEmpty && failures == 0 {
                failures += 1; throw failure
            }
        }

        try f.route("next", app: app)

        #expect(failures == 1 && f.closed == ["old"] && f.launches.count == 1)
        #expect(f.events == ["close", "closed", "launch"])
        #expect(f.windows(app).map(\.documentURL) == [f.target("next").url])
        #expect(f.time >= 0.1 && f.time < 1)
    }
    @Test(arguments: [false, true])
    func persistentTeardownReadFailureNeverRepeatsCloseOrLaunches(_ duringConfirmation: Bool) {
        let f = PlaybackRouterFixture(); let app = f.app()
        f.set(app, [f.window("old", focus: true)], running: true)
        var failedReads = 0
        let failRead: () throws -> Void = {
            failedReads += 1; throw YouTubeNavigationFailure.unavailable
        }
        if duringConfirmation { f.onIsClosed = failRead }
        else { f.onSnapshot = { if !f.closed.isEmpty { try failRead() } } }

        f.expectFailure { try f.route("next", app: app) }

        #expect(failedReads > 1 && f.closed == ["old"] && f.launches.isEmpty)
        #expect(f.time > 0 && f.time <= 12.1)
    }
    @Test(arguments: [false, true])
    func cancellationAfterTransientTeardownFailureSuppressesReplacement(_ duringConfirmation: Bool) {
        let f = PlaybackRouterFixture(); let app = f.app()
        f.set(app, [f.window("old", focus: true)], running: true)
        var failedReads = 0
        let failRead: () throws -> Void = {
            failedReads += 1; throw YouTubeNavigationFailure.unavailable
        }
        if duringConfirmation { f.onIsClosed = failRead }
        else { f.onSnapshot = { if !f.closed.isEmpty { try failRead() } } }
        f.onWait = { f.current = false }

        do { try f.route("next", app: app); Issue.record("Expected cancellation") }
        catch { #expect(error as? YouTubePlaybackRouter.Failure == .canceled) }

        #expect(failedReads == 1 && !f.current && f.closed == ["old"] && f.launches.isEmpty)
        #expect(f.time >= 0.1 && f.time < 1)
    }
    @Test func unresolvedLaunchBlocksImmediateRepeatsUntilExactWindowCanBeObserved() throws {
        let f = PlaybackRouterFixture(); let app = f.app(); f.launchCompletes = false
        f.expectFailure { try f.route("one", app: app) }
        f.expectFailure { try f.route("two", app: app) }; #expect(f.launches.count == 1)
        f.set(app, [f.window("late", focus: true, url: f.target("one").url)], running: true); f.launchCompletes = true
        try f.route("two", app: app)
        #expect(f.closed == ["late"] && f.launches.count == 2 && f.windows(app).count == 1)
    }
    @Test func launchErrorRetainsTombstoneAndCannotDuplicateAnUnobservedWindow() {
        let f = PlaybackRouterFixture(); let app = f.app(); f.launchThrows = true; f.launchCompletes = false
        f.expectFailure { try f.route("one", app: app) }; f.launchThrows = false
        f.expectFailure { try f.route("two", app: app) }; #expect(f.launches.count == 1)
    }
    @Test func oldShimExitAfterHandoffCannotClearPendingLaunch() throws {
        let f = PlaybackRouterFixture(); let app = f.app(); f.launchCompletes = false
        f.set(app, [f.window("old", focus: true)], running: true)
        f.expectFailure { try f.route("one", app: app) }; f.set(app, [], running: false); f.launchCompletes = true
        f.expectFailure { try f.route("two", app: app) }; #expect(f.launches.count == 1)
        f.set(app, [f.window("late", focus: true, url: f.target("one").url)], running: true)
        try f.route("two", app: app); #expect(f.launches.count == 2 && f.windows(app).count == 1)
    }
    @Test func newlyObservedWrongURLNeverClearsPendingLaunch() {
        let f = PlaybackRouterFixture(); let app = f.app(); f.launchCompletes = false
        f.expectFailure { try f.route("one", app: app) }
        f.set(app, [f.window("unrelated", focus: true)], running: true)
        f.expectFailure { try f.route("two", app: app) }; #expect(f.launches.count == 1 && f.closed.isEmpty)
    }
    @Test func canceledAndExpiredRequestsDoNotCloseOrLaunch() {
        let f = PlaybackRouterFixture(); let app = f.app(); f.set(app, [f.window("old", focus: true)], running: true)
        f.current = false; f.expectFailure { try f.route("one", app: app) }; f.current = true
        f.expectFailure { try f.router.route(target: f.target("one"), app: app, deadline: f.time, isCurrent: { true }) }
        #expect(f.closed.isEmpty && f.launches.isEmpty)
    }
    @Test func unownedEmptyMultiProfileAppDoesNotCreateAnUnverifiableBinding() {
        let f = PlaybackRouterFixture(); let app = f.app(profiles: ["Default", "Profile 2"])
        f.expectFailure { try f.route("one", app: app) }; #expect(f.launches.isEmpty)
    }
    @Test func equivalentSearchEncodingAndExtraParametersCanReconcileTheSameQuery() throws {
        let f = PlaybackRouterFixture(); let app = f.app(); f.launchCompletes = false
        f.expectFailure { try f.route("one%20two", app: app) }
        f.set(app, [f.window("late", focus: true, url: URL(string: "https://www.youtube.com/results?search_query=one+two&extra=ignored")!)], running: true)
        f.launchCompletes = true; try f.route("next", app: app)
        #expect(f.launches.count == 2 && f.closed == ["late"])
    }
    @Test func directLinkCorrelationIgnoresAutoplayAndPlaybackTime() throws {
        let f = PlaybackRouterFixture(); let app = f.app(); f.launchCompletes = false
        let target = try #require(try YouTubeMediaTarget.resolve(URL(string: "https://youtu.be/one?t=20")!))
        f.expectFailure { try f.router.route(target: target, app: app, deadline: f.time + 15, isCurrent: { true }) }
        f.set(app, [f.window("late", focus: true, url: URL(string: "https://www.youtube.com/watch?v=one&extra=ignored")!)], running: true)
        f.launchCompletes = true; try f.route("next", app: app)
        #expect(f.closed == ["late"] && f.launches.count == 2)
    }
    @Test(arguments: [false, true]) func playlistOnlyCorrelationRequiresTheRequestedListButAllowsSelectedVideo(_ matching: Bool) throws {
        let f = PlaybackRouterFixture(); let app = f.app(); f.launchCompletes = false
        let target = try #require(try YouTubeMediaTarget.resolve(URL(string: "https://www.youtube.com/playlist?list=PL_wanted")!))
        f.expectFailure { try f.router.route(target: target, app: app, deadline: f.time + 15, isCurrent: { true }) }
        f.set(app, [f.window("late", focus: true, url: URL(string: "https://www.youtube.com/watch?v=selected&list=\(matching ? "PL_wanted" : "PL_other")")!)], running: true)
        f.launchCompletes = true
        if matching { try f.route("next", app: app); #expect(f.closed == ["late"] && f.launches.count == 2) }
        else { f.expectFailure { try f.route("next", app: app) }; #expect(f.closed.isEmpty && f.launches.count == 1) }
    }
    @Test func returnsTheExactObservedReplacementIdentityForAutoplayBinding() throws {
        let f = PlaybackRouterFixture(); let app = f.app()
        f.navigationIdentity = .init(bundleID: app.bundleIdentifier, pid: 42, window: "exact-window")
        let result = try f.router.route(target: f.target("one"), app: app, deadline: 15, isCurrent: { true })
        #expect(result.id == "window-1" && result.navigationIdentity == f.navigationIdentity)
    }
    @Test func temporaryPostLaunchAccessibilityWarmupOnlyRetriesReads() throws {
        let f = PlaybackRouterFixture(); let app = f.app(); f.postLaunchReadFailures = 2
        try f.route("one", app: app)
        #expect(f.postLaunchReadFailures == 0 && f.launches.count == 1 && f.closed.isEmpty)
        #expect(f.time >= 0.2 && f.time < 1)
    }
    @Test(arguments: [YouTubeNavigationFailure.unavailable, .changed])
    func temporaryInitialAccessibilityFailureOnlyRetriesReadsBeforeReplacement(_ failure: YouTubeNavigationFailure) throws {
        let f = PlaybackRouterFixture(); let app = f.app()
        f.set(app, [f.window("old", focus: true)], running: true)
        var failures = 0
        f.onSnapshot = {
            if failures < 2 {
                #expect(f.closed.isEmpty && f.launches.isEmpty)
                failures += 1
                throw failure
            }
        }

        try f.route("next", app: app)

        #expect(failures == 2 && f.time >= 0.2 && f.time < 1)
        #expect(f.closed == ["old"] && f.launches.count == 1)
        #expect(f.events == ["close", "closed", "launch"])
        #expect(f.windows(app).map(\.documentURL) == [f.target("next").url])
    }
    @Test(arguments: [false, true]) func permissionErrorsRemainActionableAndAreNeverPolled(_ afterLaunch: Bool) {
        let f = PlaybackRouterFixture(); let app = f.app()
        f.permissionAfterLaunch = afterLaunch; f.permissionBeforeLaunch = !afterLaunch
        do { try f.route("one", app: app); Issue.record("Expected permission refusal") }
        catch { #expect(error as? YouTubeNavigationFailure == .permission) }
        #expect(f.time == 0 && f.launches.count == (afterLaunch ? 1 : 0))
    }
}

private final class PlaybackRouterFixture {
    var time: TimeInterval = 0, current = true, snapshotFails = false, closeFails = false, closeCompletes = true
    var launchCompletes = true, launchThrows = false
    var directNavigationEnabled = false, directNavigationCompletes = true, directLaunchChecks = 0
    var directNavigations: [String] = []
    var directNavigationFailure: YouTubeNavigationFailure?
    var directLaunchFailure: YouTubePlaybackRouter.Failure?
    var onDirectNavigate: (() -> Void)?, onDirectLaunchCheck: (() -> Void)?
    var closePressStatus: AXError = .success
    var closeValidationFailure: YouTubeNavigationFailure?
    var onClosePress: (() -> Void)?
    var prepareEnabled = false, snapshotCount = 0
    var prepareFailure: YouTubeNavigationFailure?
    var preparations: [String] = []
    var preparedTargets: [URL] = []
    var onPrepare: (() -> Void)?
    var searchNavigationEnabled = false, navigationCompletes = true
    var navigationFailure: YouTubeNavigationFailure?
    var navigations: [String] = []
    var onNavigate: ((String, YouTubeMediaTarget) -> Void)?
    var states: [String: YouTubeWindowSnapshot] = [:], closed: [String] = [], launches: [String] = [], events: [String] = []
    var onWait: (() -> Void)?
    var onSnapshot: (() throws -> Void)?
    var snapshotOverride: ((YouTubeWindowSnapshot) -> YouTubeWindowSnapshot)?
    var onIsClosed: (() throws -> Void)?
    var navigationIdentity: YouTubeWindowIdentity?
    var postLaunchReadFailures = 0, permissionAfterLaunch = false, permissionBeforeLaunch = false
    lazy var router = YouTubePlaybackRouter(snapshot: { [unowned self] app, _, _ in
        snapshotCount += 1
        try onSnapshot?()
        if permissionBeforeLaunch || (permissionAfterLaunch && !launches.isEmpty) { throw YouTubeNavigationFailure.permission }
        if !launches.isEmpty && postLaunchReadFailures > 0 { postLaunchReadFailures -= 1; throw YouTubeNavigationFailure.unavailable }
        if snapshotFails { throw TestFailure.failed }
        let actual = states[key(app)] ?? .init(windows: [], applicationRunning: false)
        return snapshotOverride?(actual) ?? actual
    }, close: { [unowned self] id, _, active in
        guard active(), !closeFails else { throw TestFailure.failed }
        _ = try YouTubeWindowAdapter.requestClose(validate: {
            guard active() else { throw YouTubeNavigationFailure.changed }
            if let failure = self.closeValidationFailure { throw failure }
        }, markRequested: {
            self.closed.append(id); self.events.append("close")
        }, press: {
            if self.closeCompletes { for (key, state) in self.states { self.states[key] = .init(windows: state.windows.filter { $0.id != id }, applicationRunning: state.applicationRunning) } }
            self.onClosePress?()
            return self.closePressStatus
        })
    }, isClosed: { [unowned self] id, _ in
        try onIsClosed?()
        let result = !states.values.contains { $0.windows.contains { $0.id == id } }; if result { events.append("closed") }; return result
    }, launch: { [unowned self] target, app, timeout in
        #expect(timeout > 0 && timeout <= 10); launches.append(key(app)); events.append("launch")
        let prior = states[key(app)]?.windows ?? []
        states[key(app)] = .init(windows: prior + (launchCompletes ? [window("window-\(launches.count)", focus: true, url: target.url)] : []), applicationRunning: true)
        if launchThrows { throw TestFailure.failed }
    }, now: { [unowned self] in time }, wait: { [unowned self] delay in time += delay; onWait?() },
    prepare: prepareEnabled ? { [unowned self] app, target, deadline, active in
        #expect(deadline > time && active())
        preparations.append(key(app)); preparedTargets.append(target.url); events.append("prepare")
        if let failure = prepareFailure { throw failure }
        onPrepare?()
    } : nil,
    navigateSearch: searchNavigationEnabled ? { [unowned self] id, target, deadline, active in
        #expect(deadline > time && active())
        navigations.append(id); events.append("navigate")
        if let failure = navigationFailure { throw failure }
        if navigationCompletes {
            for (key, state) in states {
                states[key] = .init(windows: state.windows.map { existing in
                    guard existing.id == id else { return existing }
                    var updated = YouTubePlaybackWindow(id: existing.id, isFocused: existing.isFocused, documentURL: target.url)
                    updated.navigationIdentity = existing.navigationIdentity
                    return updated
                }, applicationRunning: state.applicationRunning)
            }
        }
        onNavigate?(id, target)
    } : nil, navigateDirect: directNavigationEnabled ? { [unowned self] id, _, target, deadline, active in
        #expect(deadline > time && active())
        directNavigations.append(id); events.append("navigate_direct")
        if let failure = directNavigationFailure { throw failure }
        if directNavigationCompletes {
            for (key, state) in states {
                states[key] = .init(windows: state.windows.map { existing in
                    guard existing.id == id else { return existing }
                    var updated = YouTubePlaybackWindow(id: existing.id, isFocused: existing.isFocused, documentURL: target.url)
                    updated.navigationIdentity = existing.navigationIdentity
                    return updated
                }, applicationRunning: state.applicationRunning)
            }
        }
        onDirectNavigate?()
    } : nil, beforeDirectLaunch: directNavigationEnabled ? { [unowned self] _, _, deadline, active in
        #expect(deadline > time && active())
        directLaunchChecks += 1; events.append("direct_absence")
        if let failure = directLaunchFailure { throw failure }
        onDirectLaunchCheck?()
    } : nil)
    func app(music: Bool = false, profile: String = "Default", profiles: [String]? = nil) -> YouTubeWebAppLauncher.InstalledApplication {
        .init(appID: String(repeating: music ? "b" : "a", count: 32), userDataDirectory: URL(fileURLWithPath: "/test/Chrome"), profile: profile,
              bundleURL: URL(fileURLWithPath: music ? "/test/YouTube Music.app" : "/test/YouTube.app"), registeredProfiles: profiles ?? [profile])
    }
    func key(_ app: YouTubeWebAppLauncher.InstalledApplication) -> String { app.appID + ":" + app.profile }
    func target(_ query: String, music: Bool = false) -> YouTubeMediaTarget {
        .init(application: music ? "YouTube Music" : "YouTube", url: URL(string: music ? "https://music.youtube.com/search?q=\(query)" : "https://www.youtube.com/results?search_query=\(query)")!, origin: music ? "https://music.youtube.com" : "https://www.youtube.com")
    }
    func musicWatch(_ id: String = "-u-nzTDFiSQ") throws -> YouTubeMediaTarget {
        try #require(try YouTubeMediaTarget.resolve(URL(string: "https://music.youtube.com/watch?v=\(id)")!))
    }
    func window(_ id: String, focus: Bool, url: URL? = nil) -> YouTubePlaybackWindow {
        var value = YouTubePlaybackWindow(id: id, isFocused: focus, documentURL: url ?? target("previous").url)
        value.navigationIdentity = navigationIdentity; return value
    }
    func opaque(_ id: String, focus: Bool = false) -> YouTubePlaybackWindow {
        .init(id: id, isFocused: focus, documentURL: nil)
    }
    func set(_ app: YouTubeWebAppLauncher.InstalledApplication, _ windows: [YouTubePlaybackWindow], running: Bool) { states[key(app)] = .init(windows: windows, applicationRunning: running) }
    func windows(_ app: YouTubeWebAppLauncher.InstalledApplication) -> [YouTubePlaybackWindow] { states[key(app)]?.windows ?? [] }
    func route(_ query: String, app: YouTubeWebAppLauncher.InstalledApplication, music: Bool = false) throws { try router.route(target: target(query, music: music), app: app, deadline: time + 15, isCurrent: { self.current }) }
    func expectFailure(_ work: () throws -> Void) { do { try work(); Issue.record("Expected routing to fail without another launch") } catch {} }
    enum TestFailure: Error { case failed }
}
