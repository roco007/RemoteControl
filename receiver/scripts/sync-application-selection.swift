import Foundation

struct SyncApplication {
    let processIdentifier: Int32
    let bundleIdentifier: String?
    let bundlePath: String?
    let executablePath: String?
}

enum SyncSelectionError: Error, CustomStringConvertible {
    case unrecognizedListener(Int32)

    var description: String {
        switch self {
        case .unrecognizedListener(let pid):
            return "Port is owned by an unrecognized process (PID \(pid)). Quit it and retry. No apps were stopped."
        }
    }
}

func syncApplicationsToQuit(applications: [SyncApplication], listenerPIDs: Set<Int32>,
                            executablePath: String) throws -> Set<Int32> {
    var selected = Set(applications.filter { $0.executablePath == executablePath }.map(\.processIdentifier))

    // Validate every listener before returning any application to terminate.
    for pid in listenerPIDs {
        guard let application = applications.first(where: { $0.processIdentifier == pid }),
              application.bundleIdentifier == "com.remotemac.receiver",
              let bundlePath = application.bundlePath,
              URL(fileURLWithPath: bundlePath).pathExtension == "app",
              let applicationExecutable = application.executablePath,
              applicationExecutable == URL(fileURLWithPath: bundlePath)
                .appendingPathComponent("Contents/MacOS/RemoteMacReceiver")
                .path else {
            throw SyncSelectionError.unrecognizedListener(pid)
        }
        selected.insert(pid)
    }
    return selected
}
