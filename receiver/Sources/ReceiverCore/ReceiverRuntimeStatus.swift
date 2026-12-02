import Foundation

/// One process identity and monotonic start time shared by every transport session.
/// This is diagnostic state only; authentication and connection ownership stay in the coordinator.
public struct ReceiverRuntimeStatus {
    public let sessionID: String
    private let startedAt: TimeInterval
    private let uptime: () -> TimeInterval

    public init(uptime: @escaping () -> TimeInterval = { ProcessInfo.processInfo.systemUptime }) {
        sessionID = UUID().uuidString.lowercased()
        self.uptime = uptime
        startedAt = uptime()
    }

    public func fields(permission: Bool) -> [String: Any] {
        ["serverSessionId": sessionID, "platform": "darwin",
         "uptimeSeconds": max(0, Int(uptime() - startedAt)),
         "permission": permission, "requestDeduplication": true]
    }
}
