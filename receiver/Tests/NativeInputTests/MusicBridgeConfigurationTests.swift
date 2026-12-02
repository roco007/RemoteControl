import Foundation
import Darwin
import Testing
@testable import RemoteMacReceiver

struct MusicBridgeConfigurationTests {
    @Test func rejectsNamedPipeWithoutWaitingForAWriter() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        defer { try? FileManager.default.removeItem(at: root) }
        let file = root.appendingPathComponent("config.json")
        #expect(mkfifo(file.path, 0o600) == 0)
        #expect(throws: (any Error).self) { _ = try MusicBridgeConfiguration.load(from: file) }
    }
    private func config() -> MusicBridgeConfiguration {
        .init(version: 1, extensionID: String(repeating: "a", count: 32), profile: "Default", userDataDirectory: "/tmp/music-profile", pairingSecret: String(repeating: "a", count: 64), instanceID: UUID().uuidString, enrollmentExpiresAt: 1000)
    }
    @Test func validatesExactNativeOriginAndProfileBinding() throws {
        let c = config(); try c.validate()
        #expect(c.accepts(origin: "chrome-extension://\(c.extensionID)/"))
        #expect(!c.accepts(origin: "chrome-extension://\(c.extensionID).evil/"))
        #expect(!c.accepts(origin: "https://music.youtube.com/"))
        #expect(c.matches(profile: "Default", directory: URL(fileURLWithPath: "/tmp/music-profile")))
        #expect(!c.matches(profile: "Profile 2", directory: URL(fileURLWithPath: "/tmp/music-profile")))
        #expect(!c.matches(profile: "Default", directory: URL(fileURLWithPath: "/tmp/other")))
    }
    @Test func rejectsMalformedConfiguration() {
        var bad = config(); bad.pairingSecret = "short"
        #expect(throws: MusicBridgeWire.Failure.invalidMessage) { try bad.validate() }
        bad = config(); bad.profile = "../Default"
        #expect(throws: MusicBridgeWire.Failure.invalidMessage) { try bad.validate() }
        bad = config(); bad.extensionID = "not-an-extension"
        #expect(throws: MusicBridgeWire.Failure.invalidMessage) { try bad.validate() }
        bad = config(); bad.instanceID = "not-a-uuid"
        #expect(throws: MusicBridgeWire.Failure.invalidMessage) { try bad.validate() }
        bad = config(); bad.userDataDirectory = "relative/path"
        #expect(throws: MusicBridgeWire.Failure.invalidMessage) { try bad.validate() }
        bad = config(); bad.version = 2
        #expect(throws: MusicBridgeWire.Failure.invalidMessage) { try bad.validate() }
        bad = config(); bad.enrollmentExpiresAt = .nan
        #expect(throws: MusicBridgeWire.Failure.invalidMessage) { try bad.validate() }
    }
    @Test func storesPrivateConfigAndRefusesPublicOrSymlinkFiles() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        defer { try? FileManager.default.removeItem(at: root) }
        let file = root.appendingPathComponent("config.json"), link = root.appendingPathComponent("link.json")
        let c = config(); try c.save(to: file)
        let loaded = try MusicBridgeConfiguration.load(from: file)
        #expect(loaded.instanceID == c.instanceID && loaded.pairingSecret == c.pairingSecret)
        try FileManager.default.createSymbolicLink(at: link, withDestinationURL: file)
        #expect(throws: (any Error).self) { _ = try MusicBridgeConfiguration.load(from: link) }
        try FileManager.default.setAttributes([.posixPermissions: 0o644], ofItemAtPath: file.path)
        #expect(throws: (any Error).self) { _ = try MusicBridgeConfiguration.load(from: file) }
    }
    @Test func atomicSaveRefusesUnsafeExistingFileOrParent() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        defer { try? FileManager.default.removeItem(at: root) }
        let file = root.appendingPathComponent("config.json"), c = config()
        try c.save(to: file)
        var changed = c; changed.instanceID = UUID().uuidString
        try changed.save(to: file)
        #expect(try MusicBridgeConfiguration.load(from: file).instanceID == changed.instanceID)
        try FileManager.default.setAttributes([.posixPermissions: 0o644], ofItemAtPath: file.path)
        #expect(throws: (any Error).self) { try c.save(to: file) }
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: file.path)
        try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: root.path)
        #expect(throws: (any Error).self) { try c.save(to: file) }
        #expect(throws: (any Error).self) { _ = try MusicBridgeConfiguration.load(from: file) }
    }
}
