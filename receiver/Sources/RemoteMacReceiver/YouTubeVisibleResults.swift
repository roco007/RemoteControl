import Foundation
import CoreGraphics

enum YouTubeService: String, Equatable {
    case video = "youtube", music
    var application: String { self == .music ? "YouTube Music" : "YouTube" }
    var origin: String { self == .music ? "https://music.youtube.com" : "https://www.youtube.com" }
    var searchPath: String { self == .music ? "/search" : "/results" }
    static func from(_ target: YouTubeMediaTarget) -> Self { target.origin == "https://music.youtube.com" ? .music : .video }
}

struct YouTubeWindowIdentity: Equatable { let bundleID: String; let pid: Int32; let window: String }
enum YouTubePlayerState: Equatable { case unknown, paused, playing }
struct YouTubeAXNode: Equatable {
    let id: String
    var parent: String? = nil
    var role: String
    var title: String = ""
    var url: URL? = nil
    var frame: CGRect = .zero
    var enabled: Bool = true
    var hittable: Bool = true
    var actions: Set<String> = []
}
struct YouTubeAXSnapshot {
    let token: String
    var identity: YouTubeWindowIdentity
    var service: YouTubeService
    var documentURL: URL
    var viewport: CGRect
    var loaded: Bool
    var nodes: [YouTubeAXNode]
    var queryValue: String? = nil
    var playerState: YouTubePlayerState = .unknown
    var playerButtonID: String? = nil
    var playerPageButtonID: String? = nil
    var playerVideoID: String? = nil
    var playerTitle: String? = nil
    var playingResultIDs: Set<String> = []
    var actionDeadline: TimeInterval? = nil
    var actionIsCurrent: (() -> Bool)? = nil
}
struct YouTubeVisibleResult: Equatable {
    let elementID: String
    let videoID: String
    let url: URL
    let title: String
    let frame: CGRect
    var orderingFrame: CGRect
}
enum YouTubeNavigationCommand: Equatable {
    case search(YouTubeMediaTarget), searchAndPlay(YouTubeMediaTarget), scroll(String), playVisible(Int)
}
enum YouTubeNavigationFailure: Error, LocalizedError, Equatable {
    case permission, wrongApplication, wrongPage, unavailable, noResults, ordinal, changed, notInteractive, timedOut
    var errorDescription: String? {
        switch self {
        case .permission: return "Allow Accessibility for the Mac receiver before controlling YouTube."
        case .wrongApplication: return "Keep the installed YouTube or YouTube Music app in front."
        case .wrongPage: return "Show search results in the installed YouTube app first."
        case .unavailable: return "YouTube's accessible page is unavailable. Wait for the page to finish loading."
        case .noResults: return "No visible playable video or song results were found."
        case .ordinal: return "That result number is not visible. Scroll to it and try again."
        case .changed: return "The YouTube window or results changed. Check the current screen and try again."
        case .notInteractive: return "That YouTube control is obscured or unavailable. Nothing was pressed."
        case .timedOut: return "YouTube did not finish loading in time. No automatic retry was sent."
        }
    }
}

/// Works only with an app-scoped snapshot. No web text is interpreted as instructions.
enum YouTubeVisibleResults {
    static func isOpenPlayerPageButton(role: String, title: String, enabled: Bool) -> Bool {
        enabled && role == "AXButton" && title.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "open player page"
    }

    static func playerPageButtonID(in snapshot: YouTubeAXSnapshot) -> String? {
        guard snapshot.service == .music, let playerID = snapshot.playerButtonID else { return nil }
        let byID = Dictionary(snapshot.nodes.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        func playerBar(_ node: YouTubeAXNode) -> String? {
            var parent = node.parent, seen = Set<String>()
            for _ in 0..<20 {
                guard let id = parent, seen.insert(id).inserted, let ancestor = byID[id] else { return nil }
                if ancestor.role == "AXToolbar", ancestor.enabled,
                   ancestor.title.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "player bar" { return id }
                parent = ancestor.parent
            }
            return nil
        }
        func isPlayerToggle(_ node: YouTubeAXNode) -> Bool {
            node.role == "AXButton" && node.enabled && ["play", "pause", "play (k)", "pause (k)"].contains(
                node.title.trimmingCharacters(in: .whitespacesAndNewlines).lowercased())
        }
        guard let player = byID[playerID], isPlayerToggle(player), let bar = playerBar(player) else { return nil }
        let toggles = snapshot.nodes.filter { isPlayerToggle($0) && playerBar($0) == bar }
        guard toggles.count == 1, toggles.first?.id == playerID else { return nil }
        let buttons = snapshot.nodes.filter {
            isOpenPlayerPageButton(role: $0.role, title: $0.title, enabled: $0.enabled) && playerBar($0) == bar
        }
        return buttons.count == 1 ? buttons.first?.id : nil
    }

    static func titlesMatch(_ candidate: String, _ player: String?) -> Bool {
        guard let player else { return false }
        func normalized(_ text: String) -> String { text.lowercased().split(whereSeparator: { $0.isWhitespace }).joined(separator: " ") }
        let expected = normalized(player)
        var title = normalized(candidate)
        if title.hasPrefix("play ") { title = String(title.dropFirst(5)) }
        return !expected.isEmpty && (title == expected || title.hasPrefix(expected + " - "))
    }
    static func playingResultIDs(in snapshot: YouTubeAXSnapshot) -> Set<String> {
        guard snapshot.service == .music else { return [] }
        let byID = Dictionary(snapshot.nodes.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        let children = Dictionary(grouping: snapshot.nodes, by: { $0.parent ?? "" })
        var playing = Set<String>()
        for button in snapshot.nodes where button.role == "AXButton" && button.title.lowercased().hasPrefix("pause ") {
            var parent = button.parent
            for _ in 0..<4 {
                guard let id = parent, let ancestor = byID[id] else { break }
                let direct = children[id] ?? []
                let nearby = direct + direct.flatMap { children[$0.id] ?? [] }
                let videos = Set(nearby.compactMap { $0.url.flatMap { watchID($0, service: .music) } })
                if videos.count == 1 { playing.formUnion(videos); break }
                if videos.count > 1 { break }
                parent = ancestor.parent
            }
        }
        return playing
    }
    static func searchMatches(_ snapshot: YouTubeAXSnapshot, target: YouTubeMediaTarget) -> Bool {
        guard snapshot.loaded, snapshot.service == .from(target),
              let current = try? YouTubeMediaTarget.resolve(snapshot.documentURL), current.isSearch,
              current.url == target.url else { return false }
        if let value = snapshot.queryValue {
            let expected = URLComponents(url: target.url, resolvingAgainstBaseURL: false)?.queryItems?.first?.value
            return value.trimmingCharacters(in: .whitespacesAndNewlines) == expected?.trimmingCharacters(in: .whitespacesAndNewlines)
        }
        return true
    }

    static func watchID(_ url: URL, service: YouTubeService) -> String? {
        guard url.scheme == "https", let target = try? YouTubeMediaTarget.resolve(url), !target.isSearch,
              target.origin == service.origin else { return nil }
        return URLComponents(url: target.url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "v" })?.value
    }

    static func candidates(in snapshot: YouTubeAXSnapshot) throws -> [YouTubeVisibleResult] {
        guard let page = try? YouTubeMediaTarget.resolve(snapshot.documentURL), page.isSearch,
              page.origin == snapshot.service.origin else { throw YouTubeNavigationFailure.wrongPage }
        guard snapshot.loaded else { throw YouTubeNavigationFailure.unavailable }
        let byID = Dictionary(snapshot.nodes.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        let children = Dictionary(grouping: snapshot.nodes, by: { $0.parent ?? "" })
        func ancestors(_ node: YouTubeAXNode) -> [YouTubeAXNode] {
            var result: [YouTubeAXNode] = [], parent = node.parent, visited = Set<String>()
            while let id = parent, let next = byID[id], visited.insert(id).inserted, result.count < 24 {
                result.append(next); parent = next.parent
            }
            return result
        }
        func blocked(_ node: YouTubeAXNode) -> Bool {
            let label = node.title.lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
            return node.role == "AXToolbar" || ["navigation", "guide", "sidebar", "player bar", "video player", "mini player", "sponsored", "advertisement", "ads"].contains(label)
        }
        func cardKind(_ chain: [YouTubeAXNode]) -> String? {
            for ancestor in chain.prefix(4) {
                let direct = children[ancestor.id] ?? []
                let nearby = [ancestor] + direct + direct.flatMap { children[$0.id] ?? [] }
                let kinds = Set(nearby.compactMap { node -> String? in
                    guard ["AXStaticText", "AXGroup"].contains(node.role),
                          !ancestors(node).prefix(4).contains(where: { ["AXLink", "AXHeading", "AXButton"].contains($0.role) }) else { return nil }
                    let label = node.title.lowercased().split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
                    return ["song", "video", "episode", "podcast", "album", "playlist", "artist"].first {
                        label == $0 || label.hasPrefix($0 + " •") || label.hasPrefix($0 + " ·")
                    }
                })
                if kinds.count == 1 { return kinds.first }
                if kinds.count > 1 { return "ambiguous" }
            }
            return nil
        }
        func hasLocalAdMarker(_ chain: [YouTubeAXNode], video: String) -> Bool {
            for ancestor in chain.prefix(4) where ancestor.role != "AXWebArea" {
                let direct = children[ancestor.id] ?? []
                let second = direct.flatMap { children[$0.id] ?? [] }
                let nearby = direct + second + second.flatMap { children[$0.id] ?? [] }
                let videos = Set(nearby.compactMap { $0.url.flatMap { watchID($0, service: snapshot.service) } })
                // Stop at a list containing other cards; its ad marker must not hide normal results.
                if videos.count > 1 { break }
                if videos == [video], nearby.contains(where: {
                    $0.role == "AXStaticText" && !ancestors($0).prefix(4).contains(where: { ["AXLink", "AXHeading", "AXButton"].contains($0.role) }) &&
                    ["sponsored", "advertisement", "ad"].contains($0.title.lowercased().trimmingCharacters(in: .whitespacesAndNewlines))
                }) { return true }
            }
            return false
        }
        var unique: [String: YouTubeVisibleResult] = [:]
        for node in snapshot.nodes where node.role == "AXLink" && node.enabled && node.hittable {
            guard let url = node.url, let video = watchID(url, service: snapshot.service) else { continue }
            let chain = ancestors(node)
            var visible = node.frame.intersection(snapshot.viewport)
            for ancestor in chain where ["AXScrollArea", "AXScrollView"].contains(ancestor.role) && !ancestor.frame.isEmpty {
                visible = visible.intersection(ancestor.frame)
            }
            guard !visible.isNull, visible.width >= 24, visible.height >= 12 else { continue }
            guard !chain.contains(where: blocked) else { continue }
            guard !hasLocalAdMarker(chain, video: video) else { continue }
            let kind = cardKind(chain)
            if snapshot.service == .music && kind != "song" && kind != "video" { continue }
            if ["episode", "podcast", "album", "playlist", "artist", "ambiguous"].contains(kind ?? "") { continue }
            let title = String(node.title.unicodeScalars.filter { $0.value >= 32 && $0.value != 127 }.map(String.init).joined().prefix(120))
            let result = YouTubeVisibleResult(elementID: node.id, videoID: video, url: url,
                title: title.isEmpty ? "the selected result" : title, frame: node.frame, orderingFrame: visible)
            if let previous = unique[video] {
                let prefersTitle = previous.title.hasPrefix("Play ") && !result.title.hasPrefix("Play ")
                var preferred = prefersTitle ? result : previous
                preferred.orderingFrame = previous.orderingFrame.union(visible)
                unique[video] = preferred
            } else { unique[video] = result }
        }
        let vertical = unique.values.sorted { $0.orderingFrame.minY == $1.orderingFrame.minY ? $0.orderingFrame.minX < $1.orderingFrame.minX : $0.orderingFrame.minY < $1.orderingFrame.minY }
        var rows: [[YouTubeVisibleResult]] = []
        for result in vertical {
            if let first = rows.last?.first, result.orderingFrame.minY - first.orderingFrame.minY <= 12 {
                rows[rows.count - 1].append(result)
            } else { rows.append([result]) }
        }
        return rows.flatMap { $0.sorted { $0.orderingFrame.minX < $1.orderingFrame.minX } }
    }
    static func candidate(ordinal: Int, in snapshot: YouTubeAXSnapshot) throws -> YouTubeVisibleResult {
        guard (1...20).contains(ordinal) else { throw YouTubeNavigationFailure.ordinal }
        let results = try candidates(in: snapshot)
        guard !results.isEmpty else { throw YouTubeNavigationFailure.noResults }
        guard ordinal <= results.count else { throw YouTubeNavigationFailure.ordinal }
        return results[ordinal - 1]
    }
}
