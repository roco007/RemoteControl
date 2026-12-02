import ExpoModulesCore
import CoreNFC

public final class NfcReaderModule: Module {
  private var reader: SerialTagReader?
  private func scanner() -> SerialTagReader {
    if let reader { return reader }
    let reader = SerialTagReader { [weak self] name, event in self?.sendEvent(name, event) }
    self.reader = reader
    return reader
  }
  public func definition() -> ModuleDefinition {
    Name("NfcReader")
    Events("onTag", "onError", "onBackgroundTaskEnded")
    AsyncFunction("getStatus") {
      ["supported": NFCTagReaderSession.readingAvailable, "enabled": NFCTagReaderSession.readingAvailable,
       "scanning": self.reader?.scanning ?? false]
    }.runOnQueue(.main)
    AsyncFunction("start") { (promise: Promise) in
      self.scanner().start(oneShot: nil, started: promise)
    }.runOnQueue(.main)
    AsyncFunction("scan") { (promise: Promise) in
      self.scanner().start(oneShot: promise, started: nil)
    }.runOnQueue(.main)
    AsyncFunction("stop") { self.reader?.stop() }.runOnQueue(.main)
    AsyncFunction("getInitialTag") { () -> [String: Any]? in nil }.runOnQueue(.main)
    AsyncFunction("completeBackgroundTask") { (_: String, _: String, _: Bool) -> Bool in false }.runOnQueue(.main)
    OnAppEntersBackground { DispatchQueue.main.async { [weak self] in self?.reader?.stop() } }
    OnDestroy { let reader = self.reader; DispatchQueue.main.async { reader?.stop() } }
  }
}

/** Core NFC sessions are user-visible and foreground-only; no invisible cold serial scan exists on iOS. */
private final class SerialTagReader: NSObject, NFCTagReaderSessionDelegate {
  private var session: NFCTagReaderSession?
  private var pending: Promise?
  private var timer: DispatchWorkItem?
  private let emit: (String, [String: Any]) -> Void
  var scanning: Bool { session != nil }
  init(emit: @escaping (String, [String: Any]) -> Void) { self.emit = emit }

  func start(oneShot: Promise?, started: Promise?) {
    guard pending == nil else {
      (oneShot ?? started)?.reject("ERR_NFC_BUSY", "An NFC scan is already in progress.")
      return
    }
    stop()
    guard NFCTagReaderSession.readingAvailable else {
      (oneShot ?? started)?.reject("ERR_NFC_UNAVAILABLE", "NFC scanning is not available on this device.")
      return
    }
    pending = oneShot
    // ISO 14443 and 15693 cover the serial-mapped tags used by nfcport. FeliCa requires
    // an app-specific system-code allowlist and is deliberately not polled here.
    guard let next = NFCTagReaderSession(pollingOption: [.iso14443, .iso15693], delegate: self, queue: .main) else {
      pending = nil
      (oneShot ?? started)?.reject("ERR_NFC_UNAVAILABLE", "Could not start the NFC reader.")
      return
    }
    session = next
    next.alertMessage = "Hold your iPhone near the NFC tag."
    next.begin()
    let timeout = DispatchWorkItem { [weak self, weak next] in
      guard let self, let next, self.session === next else { return }
      self.finish(error: "NFC scan timed out. Hold a tag near the phone and try again.", code: "ERR_NFC_TIMEOUT")
    }
    timer = timeout
    DispatchQueue.main.asyncAfter(deadline: .now() + 30, execute: timeout)
    started?.resolve()
  }
  func stop() {
    let old = session
    session = nil
    timer?.cancel(); timer = nil
    let promise = pending; pending = nil
    old?.invalidate()
    promise?.reject("ERR_NFC_CANCELED", "NFC scan canceled.")
  }
  private func finish(error: String, code: String) {
    let old = session
    session = nil
    timer?.cancel(); timer = nil
    let promise = pending; pending = nil
    old?.invalidate(errorMessage: error)
    if let promise { promise.reject(code, error) }
    else { emit("onError", ["message": error]) }
  }
  func tagReaderSessionDidBecomeActive(_ session: NFCTagReaderSession) {}
  func tagReaderSession(_ session: NFCTagReaderSession, didInvalidateWithError error: Error) {
    guard self.session === session else { return }
    self.session = nil
    timer?.cancel(); timer = nil
    let promise = pending; pending = nil
    let canceled = (error as? NFCReaderError)?.code == .readerSessionInvalidationErrorUserCanceled
    let message = canceled ? "NFC scan canceled." : "NFC could not read this tag. Try again."
    if let promise { promise.reject(canceled ? "ERR_NFC_CANCELED" : "ERR_NFC_READ", message) }
    else if !canceled { emit("onError", ["message": message]) }
  }
  func tagReaderSession(_ session: NFCTagReaderSession, didDetect tags: [NFCTag]) {
    guard self.session === session else { return }
    guard tags.count == 1, let tag = tags.first else {
      session.alertMessage = "Hold only one NFC tag near your iPhone."
      session.restartPolling()
      return
    }
    let identifier: Data
    switch tag {
    case .miFare(let value): identifier = value.identifier
    case .iso15693(let value): identifier = value.identifier
    case .iso7816(let value): identifier = value.identifier
    case .feliCa(let value): identifier = value.currentIDm
    @unknown default: finish(error: "This NFC tag type is not supported.", code: "ERR_NFC_UNSUPPORTED"); return
    }
    guard !identifier.isEmpty else { finish(error: "This NFC tag has no usable identifier.", code: "ERR_NFC_READ"); return }
    let result: [String: Any] = ["serialId": identifier.map { String(format: "%02X", $0) }.joined(separator: ":"),
      "scanId": UUID().uuidString, "source": "reader", "detectedAt": Date().timeIntervalSince1970 * 1000]
    self.session = nil
    timer?.cancel(); timer = nil
    let promise = pending; pending = nil
    session.alertMessage = "Tag read."
    session.invalidate()
    if let promise { promise.resolve(result) }
    else { emit("onTag", result) }
  }
}
