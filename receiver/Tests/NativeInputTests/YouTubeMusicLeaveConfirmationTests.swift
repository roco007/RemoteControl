import Foundation
import Testing
@testable import RemoteMacReceiver

struct YouTubeMusicLeaveConfirmationTests {
    private typealias Confirmation = YouTubeMusicLeaveConfirmation
    private static let old = URL(string: "https://music.youtube.com/watch?v=TQqBjSAK52s")!
    private static let target = try! YouTubeMediaTarget.resolve(URL(string: "https://music.youtube.com/watch?v=-u-nzTDFiSQ&autoplay=1")!)!
    private static func prompt(id: String = "new", texts: [String] = ["Leave app?", "Changes that you made may not be saved."],
                               buttons: [Confirmation.Button]? = nil, modal: Bool = true,
                               focused: Bool = true, other: Bool = false) -> Confirmation.Prompt {
        .init(id: id, texts: texts, buttons: buttons ?? [.init(title: "Cancel", enabled: true, pressable: true),
            .init(title: "Leave", enabled: true, pressable: true)], modal: modal, focused: focused, hasOtherControls: other)
    }
    private final class Fixture {
        var time = 10.0, deadline = 11.0
        var current = true, eligible = true
        var baseline: Set<String> = ["old", "helper"]
        var reads = 0, effects = 0
        var observation: (() throws -> Confirmation.Observation)?
        var revalidation: (() throws -> Void)?
        var afterPress: (() -> Void)?
        var afterPause: (() -> Void)?
        func run() throws {
            try Confirmation.wait(eligible: eligible, baseline: baseline, deadline: deadline,
                now: { self.time }, pause: { self.time += $0; self.afterPause?() },
                validate: { if !self.current { throw YouTubeNavigationFailure.changed } },
                observe: { self.reads += 1; return try self.observation?() ?? .prompt(YouTubeMusicLeaveConfirmationTests.prompt()) },
                revalidate: { _ in try self.revalidation?() },
                press: { _ in self.effects += 1; self.afterPress?() })
        }
    }
    @Test func observedSmallButtonAuxiliaryIsNotAnotherContentWindow() {
        #expect(Confirmation.isNonContentAuxiliary(.init()))
        var window = Confirmation.AuxiliaryWindow()
        window.width = 256; window.height = 96
        window.roles = ["AXWindow", "AXGroup", "AXStaticText", "AXImage", "AXButton"]
        #expect(Confirmation.isNonContentAuxiliary(window))
    }
    @Test func standardLargeFocusedModalOrEditableWindowsAreNeverAuxiliary() {
        var cases: [Confirmation.AuxiliaryWindow] = []
        func add(_ update: (inout Confirmation.AuxiliaryWindow) -> Void) {
            var window = Confirmation.AuxiliaryWindow(); update(&window); cases.append(window)
        }
        add { $0.role = "AXGroup" }; add { $0.subrole = "AXStandardWindow" }
        add { $0.modal = true }; add { $0.modal = nil }
        add { $0.focused = true }; add { $0.focused = nil }
        add { $0.hasCloseButton = true }; add { $0.hasSheets = true }
        add { $0.width = 257 }; add { $0.height = 97 }
        add { $0.width = nil }; add { $0.height = nil }
        add { $0.width = 0 }; add { $0.height = -1 }
        add { $0.width = .infinity }; add { $0.height = .nan }
        add { $0.roles = [] }; add { $0.roles = Array(repeating: "AXButton", count: 129) }
        for role in ["AXWebArea", "AXTextField", "AXTextArea", "AXComboBox", "AXSearchField", "AXUnknown", "AXLink", "AXSheet"] {
            add { $0.roles.append(role) }
        }
        for window in cases { #expect(!Confirmation.isNonContentAuxiliary(window)) }
    }
    @Test func onlyKnownWatchDocumentAndSingleContentWindowEnableConfirmation() {
        #expect(Confirmation.eligible(predecessor: Self.old, singleContentWindow: true, hasModal: false))
        for url in ["https://music.youtube.com/", "https://music.youtube.com/search?q=song", "https://youtube.com/watch?v=TQqBjSAK52s", "https://music.youtube.com/watch?v=x", "https://music.youtube.com/watch?v=TQqBjSAK52s&editor=1"] {
            #expect(!Confirmation.eligible(predecessor: URL(string: url)!, singleContentWindow: true, hasModal: false))
        }
        #expect(!Confirmation.eligible(predecessor: Self.old, singleContentWindow: false, hasModal: false))
        #expect(!Confirmation.eligible(predecessor: Self.old, singleContentWindow: true, hasModal: true))
    }
    @Test func targetProofUsesMediaIdentityRatherThanAutoplayDecoration() throws {
        #expect(Confirmation.matches(URL(string: "https://music.youtube.com/watch?v=-u-nzTDFiSQ")!, target: Self.target))
        #expect(!Confirmation.matches(Self.old, target: Self.target))
        #expect(!Confirmation.matches(URL(string: "https://youtube.com/watch?v=-u-nzTDFiSQ")!, target: Self.target))
        let playlist = try #require(try YouTubeMediaTarget.resolve(URL(string: "https://music.youtube.com/watch?v=-u-nzTDFiSQ&list=PLtest")!))
        #expect(!Confirmation.matches(URL(string: "https://music.youtube.com/watch?v=-u-nzTDFiSQ&list=PLother")!, target: playlist))
        #expect(Confirmation.matches(URL(string: "https://music.youtube.com/watch?list=PLtest&v=-u-nzTDFiSQ")!, target: playlist))
    }
    @Test func repeatingCurrentMediaDoesNotRequestAnotherDocumentNavigation() {
        #expect(Confirmation.alreadyCurrent(URL(string: "https://music.youtube.com/watch?v=-u-nzTDFiSQ")!, target: Self.target))
        #expect(!Confirmation.alreadyCurrent(Self.old, target: Self.target))
        #expect(!Confirmation.alreadyCurrent(URL(string: "https://youtube.com/watch?v=-u-nzTDFiSQ")!, target: Self.target))
    }
    @Test func explicitPlaybackPositionOrPlaylistChangeStillNavigates() throws {
        let current = URL(string: "https://music.youtube.com/watch?v=-u-nzTDFiSQ&list=PLtest")!
        for suffix in ["&t=30", "&start=30", "&index=2", "&list=PLother"] {
            let target = try #require(try YouTubeMediaTarget.resolve(URL(string: "https://music.youtube.com/watch?v=-u-nzTDFiSQ" + suffix)!))
            #expect(!Confirmation.alreadyCurrent(current, target: target))
        }
        let invalid = YouTubeMediaTarget(application: "YouTube Music", url: URL(string: "https://music.youtube.com/watch?v=x")!, origin: "https://music.youtube.com")
        #expect(!Confirmation.alreadyCurrent(invalid.url, target: invalid))
    }
    @Test func exactNativePromptShapeOnly() {
        #expect(Confirmation.admits(Self.prompt()))
        #expect(Confirmation.admits(Self.prompt(texts: ["Leave app? Changes that you made may not be saved."])))
        #expect(Confirmation.admits(Self.prompt(texts: ["Leave app?\nChanges that you made may not be saved."])))
        for invalid in [Self.prompt(texts: ["Leave site?", "Changes that you made may not be saved."]),
                        Self.prompt(texts: ["Leave app?", "Unsaved editor changes"]),
                        Self.prompt(texts: ["Leave app?", "Changes that you made may not be saved.", "Editor"]),
                        Self.prompt(modal: false), Self.prompt(focused: false), Self.prompt(other: true),
                        Self.prompt(buttons: [.init(title: "Leave", enabled: true, pressable: true)]),
                        Self.prompt(buttons: [.init(title: "Cancel", enabled: true, pressable: true), .init(title: "Leave", enabled: false, pressable: true)]),
                        Self.prompt(buttons: [.init(title: "Cancel", enabled: true, pressable: true), .init(title: "Leave", enabled: true, pressable: false)])] {
            #expect(!Confirmation.admits(invalid))
        }
    }
    @Test func newPromptPressedOnceThenSameWindowTargetProofRequired() throws {
        let f = Fixture(); f.observation = { f.reads < 4 ? .prompt(Self.prompt()) : .arrived }
        try f.run()
        #expect(f.effects == 1 && f.reads == 4)
    }
    @Test func uncertainPressDoesNotRepeatWhilePromptRemains() {
        let f = Fixture()
        #expect(throws: YouTubeNavigationFailure.timedOut) { try f.run() }
        #expect(f.effects == 1)
    }
    @Test func dismissingSamePromptMayLoseFocusButStillNeedsTargetProof() throws {
        let f = Fixture()
        f.observation = {
            if f.reads >= 4 { return .arrived }
            return .prompt(Self.prompt(focused: f.effects == 0))
        }
        try f.run()
        #expect(f.effects == 1 && f.reads == 4)
    }
    @Test func exactConsumedAlertWaitsForRemovalEvenAfterModalFlagClears() throws {
        for modals: Set<String> in [["consumed"], []] {
            #expect(try Confirmation.dismissalPending(consumed: "consumed", baseline: ["original", "helper"],
                present: ["original", "helper", "consumed"], modals: modals))
        }
        #expect(try !Confirmation.dismissalPending(consumed: "consumed", baseline: ["original", "helper"],
            present: ["original"], modals: []))
    }
    @Test func dismissalAllowanceNeverCoversAnotherWindowOrModal() {
        for (present, modals): (Set<String>, Set<String>) in [(["original", "consumed", "new"], []),
            (["original", "consumed"], ["original"]), (["original", "replacement"], ["replacement"])] {
            #expect(throws: YouTubeNavigationFailure.changed) {
                try Confirmation.dismissalPending(consumed: "consumed", baseline: ["original"], present: present, modals: modals)
            }
        }
    }
    @Test func previouslyExpiredPromptIsNeverAdoptedByAnotherOperation() {
        let f = Fixture(); f.baseline.insert("new")
        #expect(throws: YouTubeNavigationFailure.notInteractive) { try f.run() }
        #expect(f.effects == 0)
    }
    @Test func normalNavigationFromHomeStillCompletesWithoutConfirmation() throws {
        let f = Fixture(); f.eligible = false; f.observation = { .arrived }
        try f.run(); #expect(f.effects == 0)
    }
    @Test func ineligiblePredecessorNeverApprovesPrompt() {
        let f = Fixture(); f.eligible = false
        #expect(throws: YouTubeNavigationFailure.notInteractive) { try f.run() }
        #expect(f.effects == 0)
    }
    @Test func canceledOrExpiredOperationHasNoEffect() {
        for expired in [false, true] {
            let f = Fixture(); f.current = expired; if expired { f.deadline = f.time }
            #expect(throws: (any Error).self) { try f.run() }
            #expect(f.effects == 0 && f.reads == 0)
        }
    }
    @Test func cancellationDuringReadOrFinalRevalidationCannotPress() {
        for duringRead in [true, false] {
            let f = Fixture()
            if duringRead { f.observation = { f.current = false; return .prompt(Self.prompt()) } }
            else { f.revalidation = { f.current = false } }
            #expect(throws: YouTubeNavigationFailure.changed) { try f.run() }
            #expect(f.effects == 0)
        }
    }
    @Test func readCrossingDeadlineCannotPress() {
        let f = Fixture(); f.observation = { f.time = f.deadline; return .prompt(Self.prompt()) }
        #expect(throws: YouTubeNavigationFailure.timedOut) { try f.run() }
        #expect(f.effects == 0)
    }
    @Test func changedPromptOrOwnershipCannotPress() {
        let f = Fixture(); f.revalidation = { throw YouTubeNavigationFailure.changed }
        #expect(throws: YouTubeNavigationFailure.changed) { try f.run() }
        #expect(f.effects == 0)
    }
    @Test func secondDistinctPromptNeverReceivesAnotherPress() {
        let f = Fixture(); f.observation = { .prompt(Self.prompt(id: f.effects == 0 ? "first" : "second")) }
        #expect(throws: YouTubeNavigationFailure.notInteractive) { try f.run() }
        #expect(f.effects == 1)
    }
    @Test func navigationReadFailureDoesNotAuthorizePress() {
        let f = Fixture(); f.observation = { throw YouTubeNavigationFailure.unavailable }
        #expect(throws: YouTubeNavigationFailure.unavailable) { try f.run() }
        #expect(f.effects == 0)
    }
    @Test func cancellationAfterPressNeverRepeatsEffect() {
        let f = Fixture(); f.afterPress = { f.current = false }
        #expect(throws: YouTubeNavigationFailure.changed) { try f.run() }
        #expect(f.effects == 1)
    }
}
