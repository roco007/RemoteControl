import Foundation
import CoreGraphics
import Testing
@testable import RemoteMacReceiver

struct YouTubeNavigationControllerTests {
    @Test(arguments: [false, true])
    func resolvedYouTubeUsesOnlyItsBackgroundServiceAndPreservesQuery(_ playlist: Bool) throws {
        let f = NavigationFixture()
        let query = playlist ? "bb ki vines playlist" : "bb ki vines latest"
        var components = URLComponents(string: "https://www.youtube.com/results")!
        components.queryItems = [.init(name: "search_query", value: query)]
        let target = try #require(try YouTubeMediaTarget.resolve(components.url!))
        let selection = YouTubeMediaSelection(target: playlist ? .playlistStartingAt(playlistID: "PLfixture", videoID: "AbCdEf012_-") : .track("AbCdEf012_-"), title: "Result", service: .video)
        f.videoResolver = { value, _, current, done in
            #expect(value == query && current()); done(.success(selection)); return {}
        }
        var requests = 0
        f.backgroundMusic = { _, _, _, _ in Issue.record("YouTube crossed into Music") }
        f.backgroundVideo = { received, _, current, done in
            requests += 1; #expect(received == selection && current())
            done(.success(.init(tabID: 10, windowID: 20, videoID: "AbCdEf012_-", playlistID: playlist ? "PLfixture" : nil, service: .video)))
        }
        f.run(.searchAndPlay(target))
        #expect(f.outcome?.0 == true && f.completions == 1 && requests == 1)
        #expect(f.captures == 0 && f.launches == 0 && f.presses == 0 && f.playPresses == 0)
    }
    @Test(arguments: ["video", "playlist"])
    func youtubePlaylistCompletionRequiresItsStartingVideoAndPlaylist(_ mismatch: String) throws {
        let f = NavigationFixture()
        let target = try #require(try YouTubeMediaTarget.resolve(URL(string: "https://www.youtube.com/results?search_query=example+playlist")!))
        let selection = YouTubeMediaSelection(target: .playlistStartingAt(playlistID: "PLfixture", videoID: "AbCdEf012_-"), title: "Playlist", service: .video)
        f.videoResolver = { _, _, _, done in done(.success(selection)); return {} }
        f.backgroundVideo = { received, _, _, done in
            #expect(received.watchURL.absoluteString == "https://www.youtube.com/watch?v=AbCdEf012_-&list=PLfixture")
            done(.success(.init(tabID: 10, windowID: 20, videoID: mismatch == "video" ? "ZyXwVu987_-" : "AbCdEf012_-",
                playlistID: mismatch == "playlist" ? "PLother" : "PLfixture", service: .video)))
        }
        f.run(.searchAndPlay(target))
        #expect(f.outcome?.0 == false && f.completions == 1 && f.captures == 0 && f.launches == 0)
    }
    @Test(arguments: ["resolved_service", "confirmation_service", "bridge_missing", "bridge_failed"])
    func youtubeCannotCrossServicesOrFallBackToForeground(_ fault: String) throws {
        let f = NavigationFixture()
        let target = try #require(try YouTubeMediaTarget.resolve(f.view.documentURL))
        f.videoResolver = { _, _, _, done in
            done(.success(.init(target: .track("AbCdEf012_-"), title: "Result", service: fault == "resolved_service" ? .music : .video))); return {}
        }
        if fault != "bridge_missing" {
            f.backgroundVideo = { _, _, _, done in
                if fault == "bridge_failed" { done(.failure(YouTubeMusicTabBridge.Failure.unavailable)) }
                else { done(.success(.init(tabID: 10, windowID: 20, videoID: "AbCdEf012_-", service: .music))) }
            }
        }
        f.run(.searchAndPlay(target))
        #expect(f.outcome?.0 == false && f.completions == 1)
        #expect(f.captures == 0 && f.launches == 0 && f.presses == 0 && f.playPresses == 0)
    }
    @Test func explicitYouTubeSearchNeverInvokesTheResolverOrBackgroundPlayback() throws {
        let f = NavigationFixture()
        f.videoResolver = { _, _, _, _ in Issue.record("Explicit search resolved a video"); return {} }
        f.backgroundVideo = { _, _, _, _ in Issue.record("Explicit search started playback") }
        f.run(.search(try #require(try YouTubeMediaTarget.resolve(f.view.documentURL))))
        #expect(f.outcome?.0 == true && f.launches == 1 && f.presses == 0)
    }

    @Test(arguments: ["PLfixture", "PLother", nil])
    func resolvedPlaylistRequiresItsExactBackgroundProof(_ actualPlaylist: String?) throws {
        let f = NavigationFixture(music: true)
        let selection = YouTubeMusicSelection(target: .playlist("PLfixture"), title: "Artist playlist")
        f.view.documentURL = URL(string: "https://music.youtube.com/search?q=artist%20playlist")!
        f.resolver = { query, _, _, completion in
            #expect(query == "artist playlist")
            completion(.success(selection)); return {}
        }
        var backgroundCalls = 0
        f.backgroundMusic = { received, _, current, completion in
            #expect(current() && received == selection)
            #expect(received.watchURL.absoluteString == "https://music.youtube.com/watch?list=PLfixture")
            backgroundCalls += 1
            completion(.success(.init(tabID: 10, windowID: 20, videoID: "TQqBjSAK52s", playlistID: actualPlaylist)))
        }
        f.onCapture = { _ in throw YouTubeNavigationFailure.wrongApplication }
        f.run(.searchAndPlay(try #require(try YouTubeMediaTarget.resolve(f.view.documentURL))))
        #expect(f.outcome?.0 == (actualPlaylist == "PLfixture") && f.completions == 1 && backgroundCalls == 1)
        #expect(f.launches == 0 && f.captures == 0 && f.presses == 0 && f.playPresses == 0)
    }

    @Test func playlistWithoutBackgroundBridgeCannotFallBackToForegroundSelection() throws {
        let f = NavigationFixture(music: true)
        f.view.documentURL = URL(string: "https://music.youtube.com/search?q=artist%20playlist")!
        f.resolver = { _, _, _, completion in
            completion(.success(.init(target: .playlist("PLfixture"), title: "Artist playlist"))); return {}
        }
        f.run(.searchAndPlay(try #require(try YouTubeMediaTarget.resolve(f.view.documentURL))))
        #expect(f.outcome?.0 == false && f.completions == 1)
        #expect(f.launches == 0 && f.captures == 0 && f.presses == 0)
    }

    @Test(arguments: [true, false])
    func resolverCannotSubstituteSongAndPlaylistRequestKinds(_ playlistRequested: Bool) throws {
        let f = NavigationFixture(music: true)
        f.view.documentURL = URL(string: playlistRequested
            ? "https://music.youtube.com/search?q=artist%20playlist" : "https://music.youtube.com/search?q=artist")!
        let selection = YouTubeMusicSelection(target: playlistRequested ? .track("TQqBjSAK52s") : .playlist("PLfixture"), title: "Wrong kind")
        f.resolver = { _, _, _, completion in completion(.success(selection)); return {} }
        var backgroundCalls = 0
        f.backgroundMusic = { _, _, _, _ in backgroundCalls += 1 }
        f.run(.searchAndPlay(try #require(try YouTubeMediaTarget.resolve(f.view.documentURL))))
        #expect(f.outcome?.0 == false && f.completions == 1 && backgroundCalls == 0)
        #expect(f.launches == 0 && f.captures == 0)
    }

    @Test func resolvedBackgroundMusicNeverLaunchesOrCapturesTheForegroundApplication() throws {
        let f = NavigationFixture(music: true); let track = f.enableResolvedMusic()
        var backgroundCalls = 0
        f.backgroundMusic = { received, deadline, current, completion in
            #expect(received == track && deadline == 25 && current())
            backgroundCalls += 1
            completion(.success(.init(tabID: 10, windowID: 20, videoID: track.videoID!)))
        }
        f.onCapture = { _ in throw YouTubeNavigationFailure.wrongApplication }
        let target = try #require(try YouTubeMediaTarget.resolve(f.view.documentURL))
        f.run(.searchAndPlay(target))
        #expect(backgroundCalls == 1 && f.outcome?.0 == true && f.completions == 1)
        #expect(f.launches == 0 && f.captures == 0 && f.presses == 0 && f.playPresses == 0)
    }
    @Test func backgroundFailureNeverFallsBackToForegroundControl() throws {
        let f = NavigationFixture(music: true); _ = f.enableResolvedMusic()
        f.backgroundMusic = { _, _, _, completion in completion(.failure(YouTubeMusicBackgroundPlayback.Failure.unconfirmed)) }
        f.run(.searchAndPlay(try #require(try YouTubeMediaTarget.resolve(f.view.documentURL))))
        #expect(f.outcome?.0 == false && f.completions == 1)
        #expect(f.launches == 0 && f.captures == 0 && f.playPresses == 0)
    }
    @Test func lateCanceledBackgroundCompletionCannotClaimPlayback() throws {
        let f = NavigationFixture(music: true); let track = f.enableResolvedMusic()
        var callback: ((Result<MusicPlaybackConfirmation, Error>) -> Void)?
        f.backgroundMusic = { _, _, _, completion in callback = completion }
        f.controller.perform(.searchAndPlay(try #require(try YouTubeMediaTarget.resolve(f.view.documentURL)))) {
            f.completions += 1; f.outcome = ($0, $1)
        }
        f.step(); f.step(); f.controller.cancel()
        callback?(.success(.init(tabID: 10, windowID: 20, videoID: track.videoID!)))
        f.drain()
        #expect(f.outcome?.0 == false && f.completions == 1 && f.launches == 0 && f.captures == 0)
    }
    @Test func backgroundCompletionRequiresTheResolvedVideoAndCompletesOnce() throws {
        let f = NavigationFixture(music: true); let track = f.enableResolvedMusic()
        f.backgroundMusic = { _, _, _, completion in
            completion(.success(.init(tabID: 10, windowID: 20, videoID: "-u-nzTDFiSQ")))
            completion(.success(.init(tabID: 10, windowID: 20, videoID: track.videoID!)))
        }
        f.run(.searchAndPlay(try #require(try YouTubeMediaTarget.resolve(f.view.documentURL))))
        #expect(f.outcome?.0 == false && f.completions == 1 && f.launches == 0 && f.captures == 0)
    }
    @Test(arguments: ["TQqBjSAK52s", "-u-nzTDFiSQ"])
    func resolvedMusicPassesTheExactWatchURLWithoutSearchingOrSelecting(_ videoID: String) throws {
        let test = NavigationFixture(music: true); let track = test.enableResolvedMusic(videoID: videoID)
        test.view.nodes = [] // Direct navigation must not depend on searchable result cards.
        let target = try #require(try YouTubeMediaTarget.resolve(test.view.documentURL))
        test.run(.searchAndPlay(target))
        #expect(test.resolutionQueries == ["lofi"] && test.launches == 1)
        let launched = try #require(test.launchedTargets.first)
        #expect(!launched.isSearch && launched.url == track.watchURL && launched.origin == YouTubeService.music.origin)
        #expect(test.presses == 0 && test.playPresses == 0)
        #expect(test.view.documentURL == track.watchURL && test.outcome?.0 == true && test.completions == 1)
        #expect(test.resolverCancellations == 1)
    }
    @Test(arguments: ["search", "video", "ordinal"])
    func resolverDoesNotChangeExplicitSearchVideoOrVisibleOrdinal(_ mode: String) throws {
        let test = NavigationFixture(music: mode != "video"); _ = test.enableResolvedMusic()
        let target = try #require(try YouTubeMediaTarget.resolve(test.view.documentURL))
        if mode == "video" {
            test.onPress = { fixture, selected in fixture.view.documentURL = selected.url; fixture.view.playerState = .playing }
        }
        test.run(mode == "search" ? .search(target) : mode == "video" ? .searchAndPlay(target) : .playVisible(2))
        #expect(test.resolutionQueries.isEmpty && test.completions == 1)
        #expect(test.presses == (mode == "search" ? 0 : 1))
    }
    @Test func directMusicPressesAMatchingPausedPlayerOnlyOnce() throws {
        let test = NavigationFixture(music: true); _ = test.enableResolvedMusic()
        let target = try #require(try YouTubeMediaTarget.resolve(test.view.documentURL))
        test.onLaunch = { fixture, _ in fixture.view.playerState = .paused }
        test.run(.searchAndPlay(target))
        #expect(test.outcome?.0 == true && test.launches == 1 && test.playPresses == 1)
        #expect(test.presses == 0 && test.completions == 1)
    }
    @Test func pausedMusicThatDoesNotStartIsNotPressedAgainOrReportedAsPlaying() throws {
        let test = NavigationFixture(music: true); _ = test.enableResolvedMusic()
        let target = try #require(try YouTubeMediaTarget.resolve(test.view.documentURL))
        test.onLaunch = { fixture, _ in fixture.view.playerState = .paused }
        test.onPlay = { _ in }
        test.run(.searchAndPlay(target))
        #expect(test.outcome?.0 == false && test.playPresses == 1 && test.launches == 1 && test.completions == 1)
        #expect(test.now <= 25 && test.presses == 0)
    }
    @Test func uncertainPlayFailureIsNotRetriedAndDoesNotClaimNothingWasPressed() throws {
        let test = NavigationFixture(music: true); _ = test.enableResolvedMusic()
        let target = try #require(try YouTubeMediaTarget.resolve(test.view.documentURL))
        test.onLaunch = { fixture, _ in fixture.view.playerState = .paused }
        test.onPlay = { _ in throw YouTubeNavigationFailure.notInteractive }
        test.run(.searchAndPlay(target))
        #expect(test.outcome?.0 == false && test.playPresses == 1 && test.launches == 1 && test.completions == 1)
        #expect(test.outcome?.1?.contains("Playback was requested") == true)
        #expect(test.outcome?.1?.contains("No automatic retry") == true)
        #expect(test.outcome?.1?.contains("Nothing was pressed") == false)
    }
    @Test(arguments: ["url", "origin", "path", "window", "player", "state"])
    func directMusicMustConfirmExactWatchPageWindowAndPlayer(_ mismatch: String) throws {
        let test = NavigationFixture(music: true); let track = test.enableResolvedMusic()
        let target = try #require(try YouTubeMediaTarget.resolve(test.view.documentURL))
        test.onCapture = { fixture in
            var view = fixture.view
            if mismatch == "url" { view.documentURL = URL(string: "https://music.youtube.com/watch?v=other")! }
            if mismatch == "origin" { view.documentURL = URL(string: "https://www.youtube.com/watch?v=\(track.videoID!)")! }
            if mismatch == "path" { view.documentURL = URL(string: "https://music.youtube.com/shorts/\(track.videoID!)")! }
            if mismatch == "window" { view.identity = .init(bundleID: "registered", pid: 10, window: "other") }
            if mismatch == "player" { view.playerVideoID = "different" }
            if mismatch == "state" { view.playerState = .unknown }
            return view
        }
        test.run(.searchAndPlay(target))
        #expect(test.outcome?.0 == false && test.completions == 1 && test.now <= 25)
        #expect(test.launches == 1 && test.presses == 0 && test.playPresses == 0)
    }
    @Test(arguments: [true, false])
    func absentPlayerIDRequiresMatchingTitleOnTheExactWatchPage(_ matchingTitle: Bool) throws {
        let test = NavigationFixture(music: true); _ = test.enableResolvedMusic()
        let target = try #require(try YouTubeMediaTarget.resolve(test.view.documentURL))
        test.onLaunch = { fixture, _ in
            fixture.view.playerVideoID = nil
            if !matchingTitle { fixture.view.playerTitle = "Other song" }
        }
        test.run(.searchAndPlay(target))
        #expect(test.outcome?.0 == matchingTitle && test.playPresses == 0 && test.presses == 0)
    }
    @Test func knownDifferentPlayerIDCannotBeOverriddenByMatchingTitle() throws {
        let test = NavigationFixture(music: true); _ = test.enableResolvedMusic()
        let target = try #require(try YouTubeMediaTarget.resolve(test.view.documentURL))
        test.onLaunch = { fixture, _ in fixture.view.playerVideoID = "other"; fixture.view.playerState = .paused }
        test.run(.searchAndPlay(target))
        #expect(test.outcome?.0 == false && test.playPresses == 0 && test.completions == 1)
    }
    @Test func directMusicWaitsForTheOldPlayerToTransitionWithoutAnotherNavigation() throws {
        let test = NavigationFixture(music: true); _ = test.enableResolvedMusic()
        let target = try #require(try YouTubeMediaTarget.resolve(test.view.documentURL))
        test.onCapture = { fixture in
            var view = fixture.view
            if fixture.now < 1.25 { view.playerVideoID = "old" }
            return view
        }
        test.run(.searchAndPlay(target))
        #expect(test.outcome?.0 == true && test.captures > 1 && test.launches == 1 && test.playPresses == 0)
    }
    @Test func directMusicWaitsForLoadedAndAccessibleWatchPageBeforePlayback() throws {
        let test = NavigationFixture(music: true); _ = test.enableResolvedMusic()
        let target = try #require(try YouTubeMediaTarget.resolve(test.view.documentURL))
        test.onCapture = { fixture in
            if fixture.captures <= 2 { throw YouTubeNavigationFailure.unavailable }
            var view = fixture.view; view.loaded = fixture.now >= 1.25; return view
        }
        test.run(.searchAndPlay(target))
        #expect(test.outcome?.0 == true && test.captures > 3 && test.launches == 1 && test.playPresses == 0)
    }
    @Test func cancellationDuringDirectPlaybackCapturePreventsPlay() throws {
        let test = NavigationFixture(music: true); _ = test.enableResolvedMusic()
        let target = try #require(try YouTubeMediaTarget.resolve(test.view.documentURL))
        test.onLaunch = { fixture, _ in fixture.view.playerState = .paused }
        test.onCapture = { fixture in fixture.controller.cancel(); return fixture.view }
        test.run(.searchAndPlay(target))
        #expect(test.outcome?.0 == false && test.playPresses == 0 && test.completions == 1)
    }
    @Test func blockingDirectPlaybackCaptureCannotPlayAfterItsDeadline() throws {
        let test = NavigationFixture(music: true); _ = test.enableResolvedMusic()
        let target = try #require(try YouTubeMediaTarget.resolve(test.view.documentURL))
        test.onLaunch = { fixture, _ in fixture.view.playerState = .paused }
        test.onCapture = { fixture in fixture.now += 6; return fixture.view }
        test.run(.searchAndPlay(target))
        #expect(test.outcome?.0 == false && test.playPresses == 0 && test.completions == 1)
    }
    @Test func directLaunchFailurePreservesTheRouterMessageAndNeverFallsBackToSearch() throws {
        let test = NavigationFixture(music: true); _ = test.enableResolvedMusic()
        let target = try #require(try YouTubeMediaTarget.resolve(test.view.documentURL))
        test.guardedLaunch = { target, _, _, completion in
            test.launches += 1; test.launchedTargets.append(target)
            completion(false, "The previous YouTube window could not be confirmed closed.", nil)
        }
        test.run(.searchAndPlay(target))
        #expect(test.outcome?.0 == false && test.outcome?.1?.contains("confirmed closed") == true)
        #expect(test.launches == 1 && test.captures == 0 && test.presses == 0)
        #expect(test.launchedTargets.first?.isSearch == false)
    }
    @Test func directLaunchMustReturnAnExactWindowIdentity() throws {
        let test = NavigationFixture(music: true); _ = test.enableResolvedMusic()
        let target = try #require(try YouTubeMediaTarget.resolve(test.view.documentURL))
        test.guardedLaunch = { _, _, _, completion in test.launches += 1; completion(true, nil, nil) }
        test.run(.searchAndPlay(target))
        #expect(test.outcome?.0 == false && test.captures == 0 && test.playPresses == 0 && test.completions == 1)
    }
    @Test func cancellationStopsTheResolverAndIgnoresItsLateCompletion() throws {
        let test = NavigationFixture(music: true); let track = test.enableResolvedMusic()
        let target = try #require(try YouTubeMediaTarget.resolve(test.view.documentURL))
        var callback: ((Result<YouTubeMusicSelection, Error>) -> Void)?
        var allowed: (() -> Bool)?
        test.resolver = { _, _, isCurrent, completion in
            allowed = isCurrent; callback = completion
            return { test.resolverCancellations += 1 }
        }
        test.controller.perform(.searchAndPlay(target)) { test.completions += 1; test.outcome = ($0, $1) }
        test.step()
        #expect(allowed?() == true)
        test.controller.cancel()
        #expect(allowed?() == false)
        callback?(.success(track)); test.drain()
        #expect(test.resolverCancellations == 1 && test.completions == 1 && test.outcome?.0 == false)
        #expect(test.launches == 0 && test.presses == 0)
    }
    @Test func resolverThatNeverCompletesExpiresInsideTheOriginalOperationDeadline() throws {
        let test = NavigationFixture(music: true); _ = test.enableResolvedMusic()
        let target = try #require(try YouTubeMediaTarget.resolve(test.view.documentURL))
        test.resolver = { _, deadline, _, _ in
            #expect(deadline == 25)
            return { test.resolverCancellations += 1 }
        }
        test.run(.searchAndPlay(target))
        #expect(test.outcome?.0 == false && test.completions == 1 && test.now <= 25)
        #expect(test.resolverCancellations == 1 && test.launches == 0 && test.presses == 0)
    }
    @Test func resolverFailureDoesNotNavigateOrSelectAResult() throws {
        let test = NavigationFixture(music: true); _ = test.enableResolvedMusic()
        let target = try #require(try YouTubeMediaTarget.resolve(test.view.documentURL))
        test.resolver = { _, _, _, completion in completion(.failure(YouTubeNavigationFailure.notInteractive)); return {} }
        test.run(.searchAndPlay(target))
        #expect(test.outcome?.0 == false && test.completions == 1)
        #expect(test.outcome?.1 == YouTubeNavigationFailure.notInteractive.localizedDescription)
        #expect(test.launches == 0 && test.presses == 0)
    }
    @Test func resolverReceivesTheDecodedQueryWithoutChangingLiteralPlusSigns() throws {
        let test = NavigationFixture(music: true); _ = test.enableResolvedMusic()
        let target = try #require(try YouTubeMediaTarget.resolve(URL(string: "https://music.youtube.com/search?q=AC%2BDC+live")!))
        test.run(.searchAndPlay(target))
        #expect(test.resolutionQueries == ["AC+DC live"] && test.outcome?.0 == true)
    }
    @Test func duplicateResolverCallbacksCannotNavigateTwice() throws {
        let test = NavigationFixture(music: true); let track = test.enableResolvedMusic()
        let target = try #require(try YouTubeMediaTarget.resolve(test.view.documentURL))
        test.resolver = { _, _, _, completion in
            completion(.success(track)); completion(.success(track))
            return { test.resolverCancellations += 1 }
        }
        test.run(.searchAndPlay(target))
        #expect(test.launches == 1 && test.presses == 0 && test.completions == 1)
        #expect(test.resolverCancellations == 1 && test.outcome?.0 == true)
    }
    @Test func invalidResolvedVideoIDCannotReachTheInstalledApp() throws {
        let test = NavigationFixture(music: true); _ = test.enableResolvedMusic()
        let target = try #require(try YouTubeMediaTarget.resolve(test.view.documentURL))
        test.resolver = { _, _, _, completion in completion(.success(.init(videoID: "bad/id", title: "Wrong"))); return {} }
        test.run(.searchAndPlay(target))
        #expect(test.outcome?.0 == false && test.launches == 0 && test.presses == 0)
    }
    @Test func resolvedDirectLaunchCannotOutliveTheOriginalOperationDeadline() throws {
        let test = NavigationFixture(music: true); _ = test.enableResolvedMusic()
        let target = try #require(try YouTubeMediaTarget.resolve(test.view.documentURL))
        test.guardedLaunch = { _, _, _, _ in test.launches += 1 }
        test.run(.searchAndPlay(target))
        #expect(test.now == 25 && test.outcome?.0 == false && test.completions == 1)
        #expect(test.launches == 1 && test.presses == 0 && test.resolverCancellations == 1)
    }
    @Test func legacyMusicPlaybackAlsoRejectsAKnownDifferentPlayerIDDespiteItsTitle() {
        let test = NavigationFixture(music: true)
        test.onPress = { fixture, selected in
            fixture.view.documentURL = selected.url; fixture.view.playerState = .playing
            fixture.view.playerTitle = selected.title; fixture.view.playerVideoID = "different"
        }
        test.run(.playVisible(1))
        #expect(test.outcome?.1?.hasPrefix("Playing") == false && test.playPresses == 0)
    }
    @Test func expectedWindowWaitsForItsAccessiblePageToLoad() throws {
        let test = NavigationFixture()
        test.guardedLaunch = { _, _, _, completion in completion(true, nil, test.view.identity) }
        test.onCapture = { fixture in
            if fixture.captures == 1 { throw YouTubeNavigationFailure.unavailable }
            return fixture.view
        }
        let target = try #require(try YouTubeMediaTarget.resolve(test.view.documentURL))
        test.run(.search(target))
        #expect(test.outcome?.0 == true && test.captures > 1 && test.presses == 0)
    }

    @Test func replacementCannotAutoplayInAnotherWindowWithTheSameQuery() throws {
        let test = NavigationFixture()
        test.guardedLaunch = { _, _, _, completion in
            completion(true, nil, .init(bundleID: "registered", pid: 10, window: "replacement"))
        }
        let target = try #require(try YouTubeMediaTarget.resolve(test.view.documentURL))
        test.run(.searchAndPlay(target))
        #expect(test.outcome?.0 == false && test.presses == 0 && test.playPresses == 0)
    }

    @Test func cancelInvalidatesPendingWindowReplacementBeforeItsNextEffect() throws {
        let test = NavigationFixture()
        var mayContinue: (() -> Bool)?
        var launchDone: YouTubeNavigationController.LaunchCompletion?
        test.guardedLaunch = { _, _, isCurrent, completion in
            mayContinue = isCurrent; launchDone = completion
        }
        let target = try #require(try YouTubeMediaTarget.resolve(test.view.documentURL))
        test.controller.perform(.searchAndPlay(target)) { test.completions += 1; test.outcome = ($0, $1) }
        test.step()
        #expect(mayContinue?() == true)
        test.controller.cancel()
        #expect(mayContinue?() == false)
        launchDone?(true, nil, nil)
        test.drain()
        #expect(test.captures == 0 && test.presses == 0 && test.completions == 1)
        #expect(test.outcome?.0 == false)
    }

    @Test func replacementGuardExpiresAtNavigationDeadline() throws {
        let test = NavigationFixture()
        var mayContinue: (() -> Bool)?
        test.guardedLaunch = { _, deadline, isCurrent, _ in
            #expect(deadline == 25)
            mayContinue = isCurrent
        }
        let target = try #require(try YouTubeMediaTarget.resolve(test.view.documentURL))
        test.controller.perform(.search(target)) { _, _ in }
        test.step()
        test.now = 25
        #expect(mayContinue?() == false)
        #expect(test.captures == 0 && test.presses == 0)
    }

    @Test func explicitSearchWaitsForExactLoadedQueryWithoutPressing() throws {
        let test = NavigationFixture()
        let target = try #require(try YouTubeMediaTarget.resolve(test.view.documentURL))
        test.onCapture = { fixture in
            var view = fixture.view
            if fixture.captures < 3 { view.documentURL = URL(string: "https://www.youtube.com/results?search_query=old")! }
            return view
        }
        test.run(.search(target))
        #expect(test.launches == 1 && test.presses == 0 && test.playPresses == 0)
        #expect(test.captures >= 5 && test.outcome?.0 == true)
        #expect(test.outcome?.1?.contains("Search results ready") == true)
    }
    @Test func emptyExplicitSearchStillCompletesWithoutAutoplay() throws {
        let test = NavigationFixture(); test.view.nodes = []
        let target = try #require(try YouTubeMediaTarget.resolve(test.view.documentURL))
        test.run(.search(target))
        #expect(test.outcome?.0 == true && test.presses == 0)
    }
    @Test func autoplayWaitsForResultsThatAppearAfterTheLoadedPageIsInitiallyEmpty() throws {
        let test = NavigationFixture(music: true)
        let target = try #require(try YouTubeMediaTarget.resolve(test.view.documentURL))
        test.onCapture = { fixture in
            var view = fixture.view
            if fixture.now < 1.25 { view.nodes = [] }
            return view
        }
        test.onPress = { fixture, selected in
            fixture.view.documentURL = selected.url
            fixture.view.playerState = .playing
            fixture.view.playerVideoID = selected.videoID
        }

        test.run(.searchAndPlay(target))

        #expect(test.now >= 1.25 && test.now <= 25)
        #expect(test.selected == "one" && test.presses == 1 && test.playPresses == 0)
        #expect(test.outcome?.0 == true && test.completions == 1)
    }
    @Test func permanentlyEmptyAutoplayWaitsWithinItsDeadlineWithoutPressing() throws {
        let test = NavigationFixture(music: true); test.view.nodes = []
        let target = try #require(try YouTubeMediaTarget.resolve(test.view.documentURL))

        test.run(.searchAndPlay(target))

        #expect(test.now >= 20 && test.now <= 25)
        #expect(test.outcome?.0 == false && test.completions == 1)
        #expect(test.launches == 1 && test.presses == 0 && test.playPresses == 0)
    }
    @Test func defaultPlaySelectsFirstAndPressesPausedPlayerExactlyOnce() throws {
        let test = NavigationFixture()
        let target = try #require(try YouTubeMediaTarget.resolve(test.view.documentURL))
        test.onPress = { fixture, selected in
            fixture.view.documentURL = selected.url; fixture.view.playerState = .paused
        }
        test.onPlay = { $0.view.playerState = .playing }
        test.run(.searchAndPlay(target))
        #expect(test.presses == 1 && test.playPresses == 1 && test.selected == "one")
        #expect(test.outcome?.0 == true && test.outcome?.1?.hasPrefix("Playing One") == true)
    }
    @Test func musicCanPlaySelectedResultWhileDocumentStaysOnSearchPage() {
        let test = NavigationFixture(music: true)
        test.onPress = { fixture, selected in
            fixture.view.playerState = .playing; fixture.view.playerTitle = selected.title
            fixture.view.playingResultIDs = [selected.videoID]
        }
        test.run(.playVisible(2))
        #expect(test.view.documentURL.path == "/search")
        #expect(test.selected == "two" && test.presses == 1 && test.playPresses == 0)
        #expect(test.outcome?.1 == "Playing Two in YouTube Music.")
    }
    @Test func musicDoesNotMistakeOldPlayerForSelectedTrack() {
        let test = NavigationFixture(music: true)
        test.onPress = { fixture, _ in
            fixture.view.playerState = .playing; fixture.view.playerTitle = "Previous song"
            fixture.view.playingResultIDs = ["previous"]
        }
        test.run(.playVisible(1))
        #expect(test.presses == 1 && test.playPresses == 0)
        #expect(test.outcome?.1?.hasPrefix("Playback requested for One") == true)
        #expect(test.outcome?.1?.hasPrefix("Playing") == false)
    }
    @Test func musicWatchURLStillRequiresMatchingPlayerIdentity() {
        let test = NavigationFixture(music: true)
        test.onPress = { fixture, selected in
            fixture.view.documentURL = selected.url
            fixture.view.playerState = .playing; fixture.view.playerTitle = "Previous song"
        }
        test.run(.playVisible(1))
        #expect(test.outcome?.1?.hasPrefix("Playback requested for One") == true)
        #expect(test.playPresses == 0)
    }
    @Test func blockingRecaptureCannotPressAfterOperationDeadline() {
        let test = NavigationFixture()
        test.onCapture = { fixture in fixture.now += 13; return fixture.view }
        test.run(.playVisible(1))
        #expect(test.presses == 0 && test.outcome?.0 == false)
    }
    @Test func blockingPlaybackCaptureCannotPressPlayAfterItsDeadline() {
        let test = NavigationFixture()
        test.onPress = { fixture, selected in fixture.view.documentURL = selected.url; fixture.view.playerState = .paused }
        test.onCapture = { fixture in if fixture.presses > 0 { fixture.now += 6 }; return fixture.view }
        test.run(.playVisible(1))
        #expect(test.presses == 1 && test.playPresses == 0)
    }
    @Test func recapturesOrdinalAndRefusesChangedResultBeforePress() {
        let test = NavigationFixture()
        test.onCapture = { fixture in
            var view = fixture.view
            if fixture.captures == 2 { view.nodes.reverse(); view.nodes[0].frame.origin.y = 110; view.nodes[1].frame.origin.y = 400 }
            return view
        }
        test.run(.playVisible(1))
        #expect(test.presses == 0 && test.outcome?.0 == false)
        #expect(test.outcome?.1?.contains("changed") == true)
    }
    @Test func changedWindowAndSearchLoadingTimeoutNeverPress() throws {
        let test = NavigationFixture()
        test.onCapture = { fixture in
            var view = fixture.view; view.loaded = false; return view
        }
        let target = try #require(try YouTubeMediaTarget.resolve(test.view.documentURL))
        test.run(.searchAndPlay(target))
        #expect(test.presses == 0 && test.outcome?.0 == false)
        #expect(test.now <= 25)
    }
    @Test func cancelDuringBlockingCaptureInvalidatesBeforeQueuedCleanup() {
        let test = NavigationFixture()
        test.onCapture = { fixture in
            if fixture.captures == 2 { fixture.controller.cancel() }
            return fixture.view
        }
        test.run(.playVisible(1))
        #expect(test.presses == 0 && test.playPresses == 0 && test.completions == 1)
    }
    @Test func cancelStopsScheduledSearchAndCompletesOnce() throws {
        let test = NavigationFixture()
        let target = try #require(try YouTubeMediaTarget.resolve(test.view.documentURL))
        test.controller.perform(.searchAndPlay(target)) { test.completions += 1; test.outcome = ($0, $1) }
        test.step(); test.controller.cancel(); test.drain()
        #expect(test.presses == 0 && test.completions == 1 && test.outcome?.0 == false)
    }
    @Test func scrollingUsesScopedSnapshotAndThenReturnsFreshCompletion() {
        let test = NavigationFixture(); test.run(.scroll("down"))
        #expect(test.scrolls == ["down"] && test.presses == 0 && test.outcome?.0 == true)
    }
}

private final class NavigationFixture {
    var now: TimeInterval = 0, captures = 0, launches = 0, presses = 0, playPresses = 0, completions = 0
    var tasks: [(TimeInterval, () -> Void)] = []
    var outcome: (Bool, String?)?, selected: String?, scrolls: [String] = []
    var onCapture: ((NavigationFixture) throws -> YouTubeAXSnapshot)?
    var onPress: ((NavigationFixture, YouTubeVisibleResult) throws -> Void)?
    var onPlay: ((NavigationFixture) throws -> Void)?
    var onLaunch: ((NavigationFixture, YouTubeMediaTarget) -> Void)?
    var guardedLaunch: YouTubeNavigationController.GuardedLaunch?
    var resolver: YouTubeNavigationController.ResolveMusic?
    var backgroundMusic: YouTubeNavigationController.BackgroundMusic?
    var videoResolver: YouTubeNavigationController.ResolveMusic?
    var backgroundVideo: YouTubeNavigationController.BackgroundMusic?
    var resolutionQueries: [String] = [], launchedTargets: [YouTubeMediaTarget] = []
    var resolverCancellations = 0
    var view: YouTubeAXSnapshot
    lazy var controller = YouTubeNavigationController(launch: { [unowned self] _, done in launches += 1; done(true, nil) },
        guardedLaunch: guardedLaunch,
        resolveMusic: resolver,
        backgroundMusic: backgroundMusic,
        resolveVideo: videoResolver, backgroundVideo: backgroundVideo,
        capture: { [unowned self] in captures += 1; return try onCapture?(self) ?? view },
        press: { [unowned self] _, result in presses += 1; selected = result.videoID; try onPress?(self, result) },
        pressPlay: { [unowned self] _ in playPresses += 1; try onPlay?(self) },
        scroll: { [unowned self] _, direction in scrolls.append(direction) }, now: { [unowned self] in now },
        schedule: { [unowned self] delay, action in tasks.append((now + delay, action)) })
    init(music: Bool = false) {
        let host = music ? "music" : "www"
        var nodes: [YouTubeAXNode] = []
        for (index, name) in ["One", "Two"].enumerated() {
            if music {
                nodes.append(.init(id: name + "-card", role: "AXGroup"))
                nodes.append(.init(id: name + "-meta", parent: name + "-card", role: "AXStaticText", title: "Song • Artist"))
            }
            nodes.append(.init(id: name, parent: music ? name + "-card" : nil, role: "AXLink", title: name,
                url: URL(string: "https://\(host).youtube.com/watch?v=\(name.lowercased())"),
                frame: CGRect(x: 100, y: 150 + index * 180, width: 250, height: 100), actions: ["AXPress"]))
        }
        view = .init(token: "fresh", identity: .init(bundleID: "registered", pid: 10, window: "window"), service: music ? .music : .video,
            documentURL: URL(string: "https://\(host).youtube.com/\(music ? "search?q" : "results?search_query")=lofi")!,
            viewport: CGRect(x: 0, y: 100, width: 800, height: 600), loaded: true, nodes: nodes)
    }
    func run(_ command: YouTubeNavigationCommand) { controller.perform(command) { self.completions += 1; self.outcome = ($0, $1) }; drain() }
    @discardableResult
    func enableResolvedMusic(videoID: String = "TQqBjSAK52s") -> YouTubeMusicSelection {
        let track = YouTubeMusicSelection(videoID: videoID, title: "Ishq Hai")
        resolver = { [unowned self] query, deadline, allowed, completion in
            #expect(deadline == 25 && allowed())
            resolutionQueries.append(query); completion(.success(track))
            return { [weak self] in self?.resolverCancellations += 1 }
        }
        guardedLaunch = { [unowned self] target, deadline, allowed, completion in
            #expect(deadline == 25 && allowed())
            launches += 1; launchedTargets.append(target); view.documentURL = target.url
            view.playerState = .playing; view.playerVideoID = track.videoID; view.playerTitle = track.title
            onLaunch?(self, target)
            completion(true, nil, view.identity)
        }
        if let index = view.nodes.firstIndex(where: { $0.id == "Two" }) {
            view.nodes[index].url = track.watchURL; view.nodes[index].title = track.title
        }
        onPress = { fixture, selected in
            fixture.view.playerState = .playing; fixture.view.playerVideoID = selected.videoID
            fixture.view.playerTitle = selected.title; fixture.view.playingResultIDs = [selected.videoID]
        }
        onPlay = { $0.view.playerState = .playing }
        return track
    }
    func step() {
        guard let index = tasks.indices.min(by: { tasks[$0].0 < tasks[$1].0 }) else { return }
        let next = tasks.remove(at: index); now = next.0; next.1()
    }
    func drain() { for _ in 0..<300 { if tasks.isEmpty { return }; step() }; Issue.record("Navigation failed to finish within its bounded schedule") }
}
