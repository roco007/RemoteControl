import AppKit
import ApplicationServices

/// Enter the confirmed shared video's player fullscreen once, without toggling an existing fullscreen player.
enum YouTubeSharedVideoPresentation {
    static func enterFullscreen(application: NSRunningApplication,
                                installed: YouTubeWebAppLauncher.InstalledApplication,
                                target: YouTubeMediaTarget) -> Bool {
        let deadline = ProcessInfo.processInfo.systemUptime + 6
        let root = AXUIElementCreateApplication(application.processIdentifier)
        AXUIElementSetMessagingTimeout(root, 0.1)
        func read(_ element: AXUIElement, _ key: String) -> CFTypeRef? {
            guard ProcessInfo.processInfo.systemUptime < deadline else { return nil }
            var value: CFTypeRef?
            guard AXUIElementCopyAttributeValue(element, key as CFString, &value) == .success else { return nil }
            return value
        }
        func isCurrent() -> Bool {
            DispatchQueue.main.sync {
                !application.isTerminated && application.bundleIdentifier == installed.bundleIdentifier &&
                application.bundleURL?.resolvingSymlinksInPath() == installed.bundleURL.resolvingSymlinksInPath() &&
                NSWorkspace.shared.frontmostApplication?.processIdentifier == application.processIdentifier
            }
        }
        guard AXIsProcessTrusted(), isCurrent() else { return false }
        // Chrome needs complete accessibility mode to expose the player buttons.
        _ = read(root, kAXRoleAttribute)
        AXUIElementSetAttributeValue(root, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue)
        Thread.sleep(forTimeInterval: 2.1)
        guard isCurrent(), let rawWindow = read(root, kAXFocusedWindowAttribute),
              CFGetTypeID(rawWindow) == AXUIElementGetTypeID() else { return false }
        let window = unsafeBitCast(rawWindow, to: AXUIElement.self)
        func descendants(_ start: AXUIElement, matching: (AXUIElement) -> Bool) -> [AXUIElement] {
            var queue: [(AXUIElement, Int)] = [(start, 0)], index = 0, matches: [AXUIElement] = []
            while index < queue.count && index < 6000 && ProcessInfo.processInfo.systemUptime < deadline {
                let (element, depth) = queue[index]; index += 1
                if matching(element) { matches.append(element) }
                if depth < 45, let children = read(element, kAXChildrenAttribute) as? [AXUIElement] {
                    queue += children.map { ($0, depth + 1) }
                }
            }
            return matches
        }
        let pages = descendants(window) { element in
            guard read(element, kAXRoleAttribute) as? String == "AXWebArea" else { return false }
            let raw = read(element, kAXURLAttribute)
            let url = (raw as? URL) ?? (raw as? String).flatMap(URL.init(string:))
            return url.map { matchesVideo($0, target: target.url) } ?? false
        }
        guard pages.count == 1 else { return false }
        let buttons = descendants(pages[0]) { read($0, kAXRoleAttribute) as? String == kAXButtonRole }
        func label(_ button: AXUIElement) -> String {
            (read(button, kAXDescriptionAttribute) as? String) ?? (read(button, kAXTitleAttribute) as? String) ?? ""
        }
        if buttons.contains(where: { isExitFullscreen(label($0)) }) { return true }
        let enter = buttons.filter { isEnterFullscreen(label($0)) }
        guard enter.count == 1, isCurrent(),
              AXUIElementPerformAction(enter[0], kAXPressAction as CFString) == .success else { return false }
        // Readiness checks never press the button again.
        while ProcessInfo.processInfo.systemUptime < deadline {
            guard isCurrent() else { return false }
            if read(window, "AXFullScreen") as? Bool == true { return true }
            if isExitFullscreen(label(enter[0])) { return true }
            Thread.sleep(forTimeInterval: 0.05)
        }
        return false
    }

    static func isEnterFullscreen(_ label: String) -> Bool {
        ["full screen", "full screen (f)"].contains(label.lowercased())
    }
    static func isExitFullscreen(_ label: String) -> Bool {
        ["exit full screen", "exit full screen (f)"].contains(label.lowercased())
    }
    static func matchesVideo(_ actual: URL, target: URL) -> Bool {
        guard let actual = try? YouTubeMediaTarget.resolve(actual), actual.origin == YouTubeService.video.origin,
              let actualParts = URLComponents(url: actual.url, resolvingAgainstBaseURL: false),
              let targetParts = URLComponents(url: target, resolvingAgainstBaseURL: false) else { return false }
        return ["v", "list"].allSatisfy { key in
            guard let requested = targetParts.queryItems?.first(where: { $0.name == key })?.value else { return true }
            return actualParts.queryItems?.first(where: { $0.name == key })?.value == requested
        }
    }
}
