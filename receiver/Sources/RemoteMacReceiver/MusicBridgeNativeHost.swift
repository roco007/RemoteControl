import Foundation
import Darwin

/// Chrome launches this entry point with framed stdin/stdout; it never starts AppKit.
enum MusicBridgeNativeHost {
    static func authenticatedHello(_ message: [String: Any], origin: String, configuration: MusicBridgeConfiguration) throws -> [String: Any] {
        try configuration.validate()
        guard configuration.accepts(origin: origin), message["kind"] as? String == "hello",
              message["version"] as? Int == 1, let instance = message["instanceID"] as? String,
              UUID(uuidString: instance) != nil, Set(message.keys) == Set(["kind", "version", "instanceID"]) else { throw MusicBridgeWire.Failure.unpaired }
        return ["kind": "hello", "version": 1, "instanceID": instance, "token": configuration.pairingSecret]
    }
    static func run(arguments: [String]) -> Int32 {
        signal(SIGPIPE, SIG_IGN)
        do {
            guard arguments.count == 1 else { return 1 }
            let configuration = try MusicBridgeConfiguration.load()
            guard configuration.accepts(origin: arguments[0]) else { return 1 }
            let hello = try authenticatedHello(MusicBridgeSocket.read(from: STDIN_FILENO), origin: arguments[0], configuration: configuration)
            let fd = try MusicBridgeSocket.connect(path: MusicBridgeConfiguration.directory.appendingPathComponent("music.sock").path)
            defer { Darwin.shutdown(fd, SHUT_RDWR); Darwin.close(fd) }
            try MusicBridgeSocket.write(hello, to: fd)
            DispatchQueue.global(qos: .userInitiated).async {
                do {
                    while true {
                        let message = try MusicBridgeSocket.read(from: fd)
                        guard ["ready", "request"].contains(message["kind"] as? String ?? ""), message["token"] == nil else { break }
                        try MusicBridgeSocket.write(message, to: STDOUT_FILENO)
                    }
                } catch { /* End this native process when either transport closes. */ }
                Darwin.exit(0)
            }
            while true {
                let message = try MusicBridgeSocket.read(from: STDIN_FILENO)
                guard message["kind"] as? String == "reply", let id = message["id"] as? String,
                      UUID(uuidString: id) != nil, message["token"] == nil else { return 1 }
                try MusicBridgeSocket.write(message, to: fd)
            }
        } catch { return 1 }
    }
}
