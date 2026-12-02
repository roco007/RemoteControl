import AppKit

/// Diagnostics only: observes focus and never activates, restores, or raises an
/// app. Logs consume only the three booleans returned by finish().
final class MusicPlaybackFocusObservation {
    private let lock = NSLock()
    private var musicActivated = false
    private var initialPID: pid_t?
    private var observer: NSObjectProtocol?

    init(bundleIdentifier: String) {
        onMain {
            observer = NSWorkspace.shared.notificationCenter.addObserver(
                forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main) { [weak self] notice in
                    guard let self, let app = notice.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication,
                          app.bundleIdentifier == bundleIdentifier else { return }
                    self.lock.lock(); self.musicActivated = true; self.lock.unlock()
                }
            initialPID = NSWorkspace.shared.frontmostApplication?.processIdentifier
        }
    }
    func finish() -> (known: Bool, unchanged: Bool, musicActivated: Bool) {
        let finalPID = onMain {
            if let observer { NSWorkspace.shared.notificationCenter.removeObserver(observer); self.observer = nil }
            return NSWorkspace.shared.frontmostApplication?.processIdentifier
        }
        lock.lock(); defer { lock.unlock() }
        let known = initialPID != nil && finalPID != nil
        return (known, known && initialPID == finalPID, musicActivated)
    }
    private func onMain<T>(_ work: () -> T) -> T {
        Thread.isMainThread ? work() : DispatchQueue.main.sync(execute: work)
    }
}
