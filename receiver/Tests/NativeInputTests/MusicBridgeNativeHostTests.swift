import Foundation
import Testing
@testable import RemoteMacReceiver

struct MusicBridgeNativeHostTests {
    private let config = MusicBridgeConfiguration(version: 1, extensionID: String(repeating: "a", count: 32), profile: "Default", userDataDirectory: "/tmp/music", pairingSecret: String(repeating: "b", count: 64), instanceID: nil, enrollmentExpiresAt: 1000)
    @Test func authenticatesOnlyExactOriginAndWellFormedHello() throws {
        let instance = UUID().uuidString
        let origin = "chrome-extension://\(config.extensionID)/"
        let hello: [String: Any] = ["kind": "hello", "version": 1, "instanceID": instance]
        let message = try MusicBridgeNativeHost.authenticatedHello(hello, origin: origin, configuration: config)
        #expect(message["token"] as? String == config.pairingSecret)
        #expect(message["instanceID"] as? String == instance)
        #expect(throws: (any Error).self) { _ = try MusicBridgeNativeHost.authenticatedHello(hello, origin: "chrome-extension://other/", configuration: config) }
        #expect(throws: (any Error).self) { _ = try MusicBridgeNativeHost.authenticatedHello(["kind": "reply", "version": 1, "instanceID": instance], origin: origin, configuration: config) }
        #expect(throws: (any Error).self) { _ = try MusicBridgeNativeHost.authenticatedHello(["kind": "hello", "version": 1, "instanceID": "bad"], origin: origin, configuration: config) }
    }
}
