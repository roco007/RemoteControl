import Foundation
import Testing
@testable import ReceiverCore

struct NFCReceiverTests {
    private let deviceID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"

    @Test func statusRequiresPairingAndDoesNotRequireAccessibility() throws {
        let h = try SessionHarness(); h.permission = false
        h.receive(.receiverStatus, seq: 1, ["id": "unauthenticated"])
        #expect(h.responses.last?.string("code") == "authentication_required")
        #expect(h.session.closed)
        let paired = try SessionHarness(); paired.permission = false; paired.pair()
        paired.receive(.receiverStatus, seq: 2, ["id": "nfc-health"])
        let result = try #require(paired.responses.last)
        #expect(result.kind == .receiverStatusResult)
        #expect(result.string("id") == "nfc-health")
        #expect(result.string("platform") == "darwin")
        #expect(UUID(uuidString: result.string("serverSessionId")) != nil)
        #expect(result.number("uptimeSeconds") >= 0)
        #expect(!result.bool("permission"))
        #expect(result.bool("requestDeduplication"))
        #expect(paired.sink.actions.isEmpty)
    }

    @Test func receiverStatusAndUnlockCompletionSurviveTransportSwitches() throws {
        let sink = RecordingSink(), pairing = try PairingManager(store: MemoryTrustStore())
        let coordinator = ReceiverSessionCoordinator(pairing: pairing, sink: sink, serverID: deviceID, name: "Mac", permission: { true }, log: { _ in })
        var wifiResponses: [WireMessage] = [], bluetoothResponses: [WireMessage] = []
        let wifi = try #require(coordinator.makeSession(transport: .wifi, send: { wifiResponses.append(try! WireProtocol.decode($0)) }, cancel: {}))
        wifi.receive(WireProtocol.encode(.authentication, seq: 1, fields: ["deviceId": deviceID, "deviceName": "Phone", "code": pairing.code]))
        let token = try #require(wifiResponses.first { $0.kind == .authenticationResult }?.fields["token"] as? String)
        let capabilities = try #require(wifiResponses.last?.fields["capabilities"] as? [String])
        #expect(capabilities.contains("unlock")); #expect(capabilities.contains("nfc_actions")); #expect(capabilities.contains("receiver_status"))
        wifi.receive(WireProtocol.encode(.receiverStatus, seq: 2, fields: ["id": "wifi-health"]))
        let processID = try #require(wifiResponses.last).string("serverSessionId")
        wifi.receive(WireProtocol.encode(.systemAction, seq: 3, fields: ["action": "unlock", "id": "nfc-unlock"]))
        #expect(wifiResponses.last?.bool("ok") == true)
        wifi.disconnect()
        let bluetooth = try #require(coordinator.makeSession(transport: .bluetooth, send: { bluetoothResponses.append(try! WireProtocol.decode($0)) }, cancel: {}))
        bluetooth.receive(WireProtocol.encode(.authentication, seq: 1, fields: ["deviceId": deviceID, "deviceName": "Phone", "token": token]))
        bluetooth.receive(WireProtocol.encode(.receiverStatus, seq: 2, fields: ["id": "bluetooth-health"]))
        #expect(bluetoothResponses.last?.string("serverSessionId") == processID)
        bluetooth.receive(WireProtocol.encode(.systemActionStatus, seq: 3, fields: ["action": "unlock", "id": "nfc-unlock"]))
        #expect(bluetoothResponses.last?.bool("ok") == true)
        bluetooth.receive(WireProtocol.encode(.systemAction, seq: 4, fields: ["action": "unlock", "id": "nfc-unlock"]))
        #expect(sink.actions == [.system(.unlock)])
    }

    @Test func processRestartChangesStatusIdentity() throws {
        let first = ReceiverRuntimeStatus(), second = ReceiverRuntimeStatus()
        #expect(first.sessionID != second.sessionID)
        #expect(first.fields(permission: true)["permission"] as? Bool == true)
    }

    @Test func unlockRequiresCorrelationAndCannotCarryCredentials() throws {
        let good: [String: Any] = ["v": 1, "seq": 1, "timestamp": 1, "type": "system_action", "action": "unlock", "id": "nfc-unlock"]
        #expect(try WireProtocol.validate(good).kind == .systemAction)
        var missingID = good; missingID.removeValue(forKey: "id")
        #expect(throws: ProtocolError.invalid) { try WireProtocol.validate(missingID) }
        #expect(throws: ProtocolError.invalid) { try WireProtocol.validate(good.merging(["password": "private"]) { _, new in new }) }
    }
}
