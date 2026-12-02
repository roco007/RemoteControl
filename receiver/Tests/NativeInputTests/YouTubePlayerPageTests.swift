import Foundation
import CoreGraphics
import Testing
@testable import RemoteMacReceiver

struct YouTubePlayerPageTests {
    private func snapshot() -> YouTubeAXSnapshot {
        var result = YouTubeAXSnapshot(token: "snapshot", identity: .init(bundleID: "registered", pid: 10, window: "window"),
            service: .music, documentURL: URL(string: "https://music.youtube.com/search?q=track")!,
            viewport: CGRect(x: 0, y: 0, width: 900, height: 600), loaded: true, nodes: [
                .init(id: "bar", role: "AXToolbar", title: "Player bar"),
                .init(id: "controls", parent: "bar", role: "AXGroup"),
                .init(id: "play", parent: "controls", role: "AXButton", title: "Pause"),
                .init(id: "open", parent: "bar", role: "AXButton", title: "Open player page"),
            ])
        result.playerButtonID = "play"
        return result
    }

    @Test func selectsTheButtonInTheVerifiedPlayerBarWithoutRequiringAXPress() {
        let view = snapshot()
        #expect(YouTubeVisibleResults.playerPageButtonID(in: view) == "open")
    }

    @Test func unrelatedOpenButtonDoesNotReplaceThePlayerBarControl() {
        var view = snapshot()
        view.nodes.append(.init(id: "sidebar", role: "AXGroup", title: "Navigation"))
        view.nodes.append(.init(id: "other", parent: "sidebar", role: "AXButton", title: "Open player page"))
        #expect(YouTubeVisibleResults.playerPageButtonID(in: view) == "open")
    }

    @Test func duplicateButtonsInTheSamePlayerBarAreAmbiguous() {
        var view = snapshot()
        view.nodes.append(.init(id: "duplicate", parent: "controls", role: "AXButton", title: "Open player page"))
        #expect(YouTubeVisibleResults.playerPageButtonID(in: view) == nil)
    }

    @Test func anotherPlayerBarCannotSupplyTheButton() {
        var view = snapshot()
        view.nodes.append(.init(id: "other-bar", role: "AXToolbar", title: "Player bar"))
        view.nodes[3].parent = "other-bar"
        #expect(YouTubeVisibleResults.playerPageButtonID(in: view) == nil)
    }

    @Test func playerToggleMustRemainUniqueAndEnabled() {
        var view = snapshot()
        view.nodes[2].enabled = false
        #expect(YouTubeVisibleResults.playerPageButtonID(in: view) == nil)
        view.nodes[2].enabled = true
        view.nodes.append(.init(id: "second-toggle", parent: "bar", role: "AXButton", title: "Play"))
        #expect(YouTubeVisibleResults.playerPageButtonID(in: view) == nil)
    }

    @Test func cyclicParentReferencesCannotSupplyAPlayerBar() {
        var view = snapshot()
        view.nodes[1].parent = "controls"
        #expect(YouTubeVisibleResults.playerPageButtonID(in: view) == nil)
    }

    @Test func unidentifiedOrNonMusicPlayerCannotSupplyTheButton() {
        var view = snapshot()
        view.playerButtonID = nil
        #expect(YouTubeVisibleResults.playerPageButtonID(in: view) == nil)
        view.playerButtonID = "play"; view.service = .video
        #expect(YouTubeVisibleResults.playerPageButtonID(in: view) == nil)
    }

    @Test func disabledOrChangedControlCannotBeSelected() {
        var view = snapshot()
        view.nodes[3].enabled = false
        #expect(YouTubeVisibleResults.playerPageButtonID(in: view) == nil)
        view.nodes[3].enabled = true; view.nodes[3].title = "Close player page"
        #expect(YouTubeVisibleResults.playerPageButtonID(in: view) == nil)
    }

    @Test func playControlMustStillBelongToAPlayerToolbar() {
        var view = snapshot()
        view.nodes[0].role = "AXGroup"
        #expect(YouTubeVisibleResults.playerPageButtonID(in: view) == nil)
        view.nodes[0].role = "AXToolbar"; view.nodes[2].title = "Next"
        #expect(YouTubeVisibleResults.playerPageButtonID(in: view) == nil)
    }

    @Test func freshLabelGuardNeverAcceptsTheCloseToggleOrAnUnrelatedRole() {
        #expect(YouTubeVisibleResults.isOpenPlayerPageButton(role: "AXButton", title: "Open player page", enabled: true))
        #expect(!YouTubeVisibleResults.isOpenPlayerPageButton(role: "AXButton", title: "Close player page", enabled: true))
        #expect(!YouTubeVisibleResults.isOpenPlayerPageButton(role: "AXLink", title: "Open player page", enabled: true))
        #expect(!YouTubeVisibleResults.isOpenPlayerPageButton(role: "AXButton", title: "Open player page", enabled: false))
    }
}
