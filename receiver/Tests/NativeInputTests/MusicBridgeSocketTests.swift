import Foundation
import Darwin
import Testing
@testable import RemoteMacReceiver

struct MusicBridgeSocketTests {
    private func pair() throws -> [Int32] {
        var fds: [Int32] = [-1, -1]
        guard fds.withUnsafeMutableBufferPointer({ socketpair(AF_UNIX, SOCK_STREAM, 0, $0.baseAddress!) }) == 0 else {
            throw MusicBridgeSocket.Failure.system(errno)
        }
        return fds
    }
    private func directory() throws -> URL {
        let root = URL(fileURLWithPath: "/tmp/rm-music-" + UUID().uuidString.prefix(8))
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        return root
    }
    private func raw(_ bytes: [UInt8], to fd: Int32) {
        #expect(bytes.withUnsafeBytes { Darwin.write(fd, $0.baseAddress!, $0.count) } == bytes.count)
    }
    @Test func framedObjectRoundTripsThroughSocketPair() throws {
        let fds = try pair(); defer { fds.forEach { Darwin.close($0) } }
        try MusicBridgeSocket.write(["type": "reply", "count": 2, "nested": ["ok": true]], to: fds[0])
        let decoded = try MusicBridgeSocket.read(from: fds[1])
        #expect(decoded["type"] as? String == "reply" && decoded["count"] as? Int == 2)
        #expect((decoded["nested"] as? [String: Any])?["ok"] as? Bool == true)
    }
    @Test func rejectsOversizeZeroLengthAndNonObjectFrames() throws {
        for bytes: [UInt8] in [[1, 64, 0, 0], [0, 0, 0, 0], [2, 0, 0, 0, 91, 93]] {
            let fds = try pair(); defer { fds.forEach { Darwin.close($0) } }
            raw(bytes, to: fds[0])
            #expect(throws: MusicBridgeSocket.Failure.invalidFrame) { _ = try MusicBridgeSocket.read(from: fds[1]) }
        }
    }
    @Test func truncatedHeaderAndPayloadAreDisconnected() throws {
        for bytes: [UInt8] in [[2, 0], [5, 0, 0, 0, 123]] {
            let fds = try pair(); defer { Darwin.close(fds[1]) }
            raw(bytes, to: fds[0]); Darwin.close(fds[0])
            #expect(throws: MusicBridgeSocket.Failure.disconnected) { _ = try MusicBridgeSocket.read(from: fds[1]) }
        }
    }
    @Test func rejectsOversizeAndInvalidObjectsBeforeWriting() throws {
        let fds = try pair(); defer { fds.forEach { Darwin.close($0) } }
        #expect(throws: MusicBridgeSocket.Failure.invalidFrame) { try MusicBridgeSocket.write(["text": String(repeating: "x", count: 16_384)], to: fds[0]) }
        #expect(throws: MusicBridgeSocket.Failure.invalidFrame) { try MusicBridgeSocket.write(["number": Double.nan], to: fds[0]) }
    }
    @Test func listenerConnectAcceptArePrivateAndCloseOnExec() throws {
        let root = try directory(); defer { try? FileManager.default.removeItem(at: root) }
        let path = root.appendingPathComponent("bridge.sock").path
        let listener = try MusicBridgeSocket.listen(path: path); defer { Darwin.close(listener) }
        let client = try MusicBridgeSocket.connect(path: path); defer { Darwin.close(client) }
        let server = try MusicBridgeSocket.accept(listener: listener); defer { Darwin.close(server) }
        for fd in [listener, client, server] { #expect(fcntl(fd, F_GETFD) & FD_CLOEXEC != 0) }
        #expect(MusicBridgeSocket.sameUser(fd: server))
        #expect((try FileManager.default.attributesOfItem(atPath: path)[.posixPermissions] as? NSNumber)?.intValue == 0o600)
        try MusicBridgeSocket.write(["ok": true], to: client)
        #expect(try MusicBridgeSocket.read(from: server)["ok"] as? Bool == true)
    }
    @Test func refusesActiveSocketButReplacesOwnedStaleSocket() throws {
        let root = try directory(); defer { try? FileManager.default.removeItem(at: root) }
        let path = root.appendingPathComponent("bridge.sock").path
        let first = try MusicBridgeSocket.listen(path: path)
        #expect(throws: MusicBridgeSocket.Failure.occupied) { _ = try MusicBridgeSocket.listen(path: path) }
        Darwin.close(first)
        let second = try MusicBridgeSocket.listen(path: path); defer { Darwin.close(second) }
        #expect(second >= 0)
    }
    @Test func refusesSymlinkNonSocketAndPublicDirectory() throws {
        let root = try directory(); defer { try? FileManager.default.removeItem(at: root) }
        let file = root.appendingPathComponent("file"), link = root.appendingPathComponent("link")
        try Data("private".utf8).write(to: file)
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: file.path)
        try FileManager.default.createSymbolicLink(at: link, withDestinationURL: file)
        for path in [file.path, link.path] {
            #expect(throws: MusicBridgeSocket.Failure.unsafePath) { _ = try MusicBridgeSocket.listen(path: path) }
        }
        try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: root.path)
        #expect(throws: MusicBridgeSocket.Failure.unsafePath) { _ = try MusicBridgeSocket.listen(path: root.appendingPathComponent("socket").path) }
        #expect(try String(contentsOf: file, encoding: .utf8) == "private")
    }
    @Test func rejectsOverlongUnixSocketPath() throws {
        let root = try directory(); defer { try? FileManager.default.removeItem(at: root) }
        #expect(throws: MusicBridgeSocket.Failure.pathTooLong) { _ = try MusicBridgeSocket.listen(path: root.appendingPathComponent(String(repeating: "x", count: 110)).path) }
    }
}
