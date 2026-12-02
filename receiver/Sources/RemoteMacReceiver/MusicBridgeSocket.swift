import Foundation
import Darwin

enum MusicBridgeSocket {
    static let maximumFrameLength = 16_384
    enum Failure: Error, Equatable { case invalidFrame, disconnected, unsafePath, occupied, pathTooLong, system(Int32) }
    static func read(from fd: Int32) throws -> [String: Any] {
        let header = try readExact(4, from: fd)
        let length = header.enumerated().reduce(UInt32(0)) { $0 | (UInt32($1.element) << ($1.offset * 8)) }
        guard length > 0, length <= UInt32(maximumFrameLength) else { throw Failure.invalidFrame }
        let payload = try readExact(Int(length), from: fd)
        guard let value = try? JSONSerialization.jsonObject(with: Data(payload)), let object = value as? [String: Any] else {
            throw Failure.invalidFrame
        }
        return object
    }
    static func write(_ message: [String: Any], to fd: Int32) throws {
        guard JSONSerialization.isValidJSONObject(message), let data = try? JSONSerialization.data(withJSONObject: message),
              !data.isEmpty, data.count <= maximumFrameLength else { throw Failure.invalidFrame }
        try preventSigpipe(fd)
        let length = UInt32(data.count)
        let header = (0..<4).map { UInt8(truncatingIfNeeded: length >> ($0 * 8)) }
        let frame = Data(header) + data
        try frame.withUnsafeBytes { bytes in
            var offset = 0
            while offset < bytes.count {
                let count = Darwin.write(fd, bytes.baseAddress!.advanced(by: offset), bytes.count - offset)
                if count < 0 { if errno == EINTR { continue }; throw Failure.system(errno) }
                guard count > 0 else { throw Failure.disconnected }
                offset += count
            }
        }
    }
    static func connect(path: String) throws -> Int32 {
        var address = try address(path)
        let directoryFD = try privateParent(path)
        defer { Darwin.close(directoryFD) }
        _ = try socketInfo(directoryFD, name: URL(fileURLWithPath: path).lastPathComponent)
        let fd = try makeSocket()
        var completed = false
        defer { if !completed { Darwin.close(fd) } }
        let flags = fcntl(fd, F_GETFL)
        guard flags >= 0, fcntl(fd, F_SETFL, flags | O_NONBLOCK) == 0 else { throw Failure.system(errno) }
        let result = withUnsafePointer(to: &address) { pointer in
            pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) { Darwin.connect(fd, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) }
        }
        if result != 0 {
            let error = errno
            guard [EINPROGRESS, EALREADY, EINTR, EAGAIN].contains(error) else { throw Failure.system(error) }
            let deadline = ProcessInfo.processInfo.systemUptime + 2
            while true {
                let remaining = deadline - ProcessInfo.processInfo.systemUptime
                guard remaining > 0 else { throw Failure.system(ETIMEDOUT) }
                var event = pollfd(fd: fd, events: Int16(POLLOUT), revents: 0)
                let status = poll(&event, 1, Int32(max(1, min(2_000, ceil(remaining * 1000)))))
                if status < 0 { if errno == EINTR { continue }; throw Failure.system(errno) }
                guard status > 0 else { throw Failure.system(ETIMEDOUT) }
                var connectionError: Int32 = 0, length = socklen_t(MemoryLayout<Int32>.size)
                guard getsockopt(fd, SOL_SOCKET, SO_ERROR, &connectionError, &length) == 0 else { throw Failure.system(errno) }
                guard connectionError == 0 else { throw Failure.system(connectionError) }
                break
            }
        }
        guard fcntl(fd, F_SETFL, flags) == 0 else { throw Failure.system(errno) }
        guard sameUser(fd: fd) else { throw Failure.unsafePath }
        completed = true
        return fd
    }
    static func listen(path: String) throws -> Int32 {
        var address = try address(path)
        let directoryFD = try privateParent(path), name = URL(fileURLWithPath: path).lastPathComponent
        defer { Darwin.close(directoryFD) }
        var previous = stat()
        if fstatat(directoryFD, name, &previous, AT_SYMLINK_NOFOLLOW) == 0 {
            guard privateSocket(previous) else { throw Failure.unsafePath }
            do {
                let peer = try connect(path: path)
                Darwin.close(peer)
                throw Failure.occupied
            } catch Failure.system(let code) where code == ECONNREFUSED {
                let fresh = try socketInfo(directoryFD, name: name)
                guard fresh.st_dev == previous.st_dev, fresh.st_ino == previous.st_ino else { throw Failure.unsafePath }
                guard unlinkat(directoryFD, name, 0) == 0 else { throw Failure.system(errno) }
            } catch Failure.occupied { throw Failure.occupied }
            catch { throw Failure.occupied }
        } else if errno != ENOENT { throw Failure.unsafePath }
        let fd = try makeSocket()
        var completed = false, created: stat?
        defer {
            if !completed {
                Darwin.close(fd)
                if let created {
                    var current = stat()
                    if fstatat(directoryFD, name, &current, AT_SYMLINK_NOFOLLOW) == 0,
                       current.st_dev == created.st_dev, current.st_ino == created.st_ino {
                        unlinkat(directoryFD, name, 0)
                    }
                }
            }
        }
        let bound = withUnsafePointer(to: &address) { pointer in
            pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) { Darwin.bind(fd, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) }
        }
        guard bound == 0 else { throw errno == EADDRINUSE ? Failure.occupied : Failure.system(errno) }
        var info = stat()
        guard fstatat(directoryFD, name, &info, AT_SYMLINK_NOFOLLOW) == 0,
              info.st_uid == geteuid(), info.st_mode & mode_t(S_IFMT) == mode_t(S_IFSOCK) else { throw Failure.unsafePath }
        created = info
        guard fchmodat(directoryFD, name, mode_t(0o600), AT_SYMLINK_NOFOLLOW) == 0 else { throw Failure.system(errno) }
        _ = try socketInfo(directoryFD, name: name)
        guard Darwin.listen(fd, 4) == 0 else { throw Failure.system(errno) }
        completed = true
        return fd
    }
    static func accept(listener: Int32) throws -> Int32 {
        while true {
            let fd = Darwin.accept(listener, nil, nil)
            if fd < 0 { if errno == EINTR { continue }; throw Failure.system(errno) }
            do {
                try configure(fd)
                guard sameUser(fd: fd) else { throw Failure.unsafePath }
                return fd
            } catch { Darwin.close(fd); throw error }
        }
    }
    static func sameUser(fd: Int32) -> Bool {
        var uid: uid_t = 0, gid: gid_t = 0
        return getpeereid(fd, &uid, &gid) == 0 && uid == geteuid()
    }
    private static func readExact(_ length: Int, from fd: Int32) throws -> [UInt8] {
        var bytes = [UInt8](repeating: 0, count: length)
        try bytes.withUnsafeMutableBytes { buffer in
            var offset = 0
            while offset < length {
                let count = Darwin.read(fd, buffer.baseAddress!.advanced(by: offset), length - offset)
                if count < 0 { if errno == EINTR { continue }; throw Failure.system(errno) }
                guard count > 0 else { throw Failure.disconnected }
                offset += count
            }
        }
        return bytes
    }
    private static func address(_ path: String) throws -> sockaddr_un {
        guard path.hasPrefix("/"), !path.utf8.contains(0) else { throw Failure.unsafePath }
        var value = sockaddr_un()
        let bytes = Array(path.utf8)
        guard bytes.count < MemoryLayout.size(ofValue: value.sun_path) else { throw Failure.pathTooLong }
        value.sun_len = UInt8(MemoryLayout<sockaddr_un>.size)
        value.sun_family = sa_family_t(AF_UNIX)
        withUnsafeMutableBytes(of: &value.sun_path) { $0.copyBytes(from: bytes) }
        return value
    }
    private static func makeSocket() throws -> Int32 {
        let fd = Darwin.socket(AF_UNIX, SOCK_STREAM, 0)
        guard fd >= 0 else { throw Failure.system(errno) }
        do { try configure(fd); return fd }
        catch { Darwin.close(fd); throw error }
    }
    private static func configure(_ fd: Int32) throws {
        let flags = fcntl(fd, F_GETFD)
        guard flags >= 0, fcntl(fd, F_SETFD, flags | FD_CLOEXEC) == 0 else { throw Failure.system(errno) }
        try preventSigpipe(fd)
        var timeout = timeval(tv_sec: 2, tv_usec: 0)
        guard setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &timeout, socklen_t(MemoryLayout<timeval>.size)) == 0 else { throw Failure.system(errno) }
    }
    private static func preventSigpipe(_ fd: Int32) throws {
        var enabled: Int32 = 1
        if setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &enabled, socklen_t(MemoryLayout<Int32>.size)) == 0 { return }
        // Native messaging also uses stdout pipes. Darwin's descriptor flag
        // prevents a disconnected browser from delivering process-wide SIGPIPE.
        guard errno == ENOTSOCK, fcntl(fd, F_SETNOSIGPIPE, 1) == 0 else { throw Failure.system(errno) }
    }
    private static func privateParent(_ path: String) throws -> Int32 {
        let parent = URL(fileURLWithPath: path).deletingLastPathComponent().path
        let fd = Darwin.open(parent, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
        guard fd >= 0 else { throw Failure.unsafePath }
        var info = stat()
        guard fstat(fd, &info) == 0, info.st_uid == geteuid(), info.st_mode & mode_t(S_IFMT) == mode_t(S_IFDIR),
              info.st_mode & mode_t(0o7777) == mode_t(0o700) else {
            Darwin.close(fd); throw Failure.unsafePath
        }
        return fd
    }
    private static func privateSocket(_ info: stat) -> Bool {
        info.st_uid == geteuid() && info.st_mode & mode_t(S_IFMT) == mode_t(S_IFSOCK) && info.st_mode & mode_t(0o7777) == mode_t(0o600)
    }
    private static func socketInfo(_ directoryFD: Int32, name: String) throws -> stat {
        var info = stat()
        guard fstatat(directoryFD, name, &info, AT_SYMLINK_NOFOLLOW) == 0, privateSocket(info) else { throw Failure.unsafePath }
        return info
    }
}
