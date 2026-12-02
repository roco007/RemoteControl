import Foundation
import Darwin

struct MusicBridgeConfiguration: Codable {
    var version: Int
    var extensionID: String
    var profile: String
    var userDataDirectory: String
    var pairingSecret: String
    var instanceID: String?
    var enrollmentExpiresAt: Double
    static var directory: URL { FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/RemoteMacControl", isDirectory: true) }
    static var fileURL: URL { directory.appendingPathComponent("music-bridge.json") }
    enum Failure: Error { case unsafeLocation, unavailable }
    func validate() throws {
        func safeText(_ value: String) -> Bool { !value.unicodeScalars.contains { $0.value < 32 || $0.value == 127 } }
        guard version == 1, extensionID.utf8.count == 32, extensionID.utf8.allSatisfy({ (97...112).contains($0) }),
              pairingSecret.utf8.count == 64, pairingSecret.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }),
              !profile.isEmpty, profile.utf8.count <= 255, ![".", "..", "Guest Profile", "System Profile"].contains(profile),
              !profile.contains("/"), !profile.contains("\\"), safeText(profile),
              userDataDirectory.hasPrefix("/"), userDataDirectory.utf8.count <= 4096, safeText(userDataDirectory),
              enrollmentExpiresAt.isFinite, enrollmentExpiresAt >= 0,
              instanceID.map({ value in
                  value.count == 36 && UUID(uuidString: value)?.uuidString.lowercased() == value.lowercased()
              }) ?? true else { throw MusicBridgeWire.Failure.invalidMessage }
    }
    func accepts(origin: String) -> Bool {
        guard (try? validate()) != nil else { return false }
        return origin == "chrome-extension://\(extensionID)/"
    }
    func matches(profile: String, directory: URL) -> Bool {
        guard (try? validate()) != nil, directory.isFileURL, self.profile == profile else { return false }
        return URL(fileURLWithPath: userDataDirectory).standardizedFileURL.resolvingSymlinksInPath() ==
            directory.standardizedFileURL.resolvingSymlinksInPath()
    }
    static func load(from file: URL = fileURL) throws -> Self {
        let directoryFD = try openDirectory(for: file, create: false)
        defer { Darwin.close(directoryFD) }
        let fd = openat(directoryFD, file.lastPathComponent, O_RDONLY | O_NONBLOCK | O_NOFOLLOW | O_CLOEXEC)
        guard fd >= 0 else { throw Failure.unsafeLocation }
        defer { Darwin.close(fd) }
        var info = stat()
        guard fstat(fd, &info) == 0, privateFile(info), info.st_size <= 16_384 else { throw Failure.unsafeLocation }
        var data = Data(), buffer = [UInt8](repeating: 0, count: 4096)
        while true {
            let count = buffer.withUnsafeMutableBytes { Darwin.read(fd, $0.baseAddress!, $0.count) }
            if count == 0 { break }
            if count < 0 { if errno == EINTR { continue }; throw Failure.unavailable }
            guard data.count + count <= 16_384 else { throw Failure.unsafeLocation }
            data.append(contentsOf: buffer.prefix(count))
        }
        guard fstat(fd, &info) == 0, privateFile(info) else { throw Failure.unsafeLocation }
        let value = try JSONDecoder().decode(Self.self, from: data)
        try value.validate()
        return value
    }
    func save(to file: URL = fileURL) throws {
        try validate()
        let encoder = JSONEncoder(); encoder.outputFormatting = [.sortedKeys]
        let data = try encoder.encode(self)
        guard data.count <= 16_384 else { throw Failure.unsafeLocation }
        let directoryFD = try Self.openDirectory(for: file, create: true)
        defer { Darwin.close(directoryFD) }
        func verifyDestination() throws {
            var info = stat()
            if fstatat(directoryFD, file.lastPathComponent, &info, AT_SYMLINK_NOFOLLOW) == 0 {
                guard Self.privateFile(info) else { throw Failure.unsafeLocation }
            } else if errno != ENOENT { throw Failure.unsafeLocation }
        }
        try verifyDestination()
        let temporary = ".music-bridge-\(UUID().uuidString).tmp"
        let fd = openat(directoryFD, temporary, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, mode_t(0o600))
        guard fd >= 0 else { throw Failure.unavailable }
        defer { Darwin.close(fd); unlinkat(directoryFD, temporary, 0) }
        guard fchmod(fd, mode_t(0o600)) == 0 else { throw Failure.unavailable }
        try data.withUnsafeBytes { bytes in
            var offset = 0
            while offset < bytes.count {
                let count = Darwin.write(fd, bytes.baseAddress!.advanced(by: offset), bytes.count - offset)
                if count < 0 { if errno == EINTR { continue }; throw Failure.unavailable }
                guard count > 0 else { throw Failure.unavailable }
                offset += count
            }
        }
        guard fsync(fd) == 0 else { throw Failure.unavailable }
        try verifyDestination()
        guard renameat(directoryFD, temporary, directoryFD, file.lastPathComponent) == 0 else { throw Failure.unavailable }
        _ = fsync(directoryFD)
    }
    private static func privateFile(_ info: stat) -> Bool {
        info.st_uid == geteuid() && info.st_mode & mode_t(S_IFMT) == mode_t(S_IFREG) &&
            info.st_mode & mode_t(0o7777) == mode_t(0o600) && info.st_nlink == 1
    }
    private static func openDirectory(for file: URL, create: Bool) throws -> Int32 {
        guard file.isFileURL, file.path.hasPrefix("/"), !file.path.utf8.contains(0),
              !["", ".", ".."].contains(file.lastPathComponent) else { throw Failure.unsafeLocation }
        let parent = file.deletingLastPathComponent()
        var info = stat()
        if lstat(parent.path, &info) != 0 {
            guard errno == ENOENT, create else { throw Failure.unsafeLocation }
            try FileManager.default.createDirectory(at: parent, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        }
        let fd = Darwin.open(parent.path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
        guard fd >= 0 else { throw Failure.unsafeLocation }
        guard fstat(fd, &info) == 0, info.st_uid == geteuid(),
              info.st_mode & mode_t(S_IFMT) == mode_t(S_IFDIR), info.st_mode & mode_t(0o7777) == mode_t(0o700) else {
            Darwin.close(fd); throw Failure.unsafeLocation
        }
        return fd
    }
}
