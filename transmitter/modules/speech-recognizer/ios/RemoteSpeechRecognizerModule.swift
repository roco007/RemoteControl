import ExpoModulesCore
import AVFoundation
import Speech
import UIKit

public final class RemoteSpeechRecognizerModule: Module {
  private var session: VoiceSpeechSession?
  private let lifetimeLock = NSLock()
  private var destroyed = false

  private var isDestroyed: Bool {
    lifetimeLock.lock(); defer { lifetimeLock.unlock() }
    return destroyed
  }

  private func onMain(_ action: @escaping () -> Void) {
    if Thread.isMainThread { action() } else { DispatchQueue.main.async(execute: action) }
  }

  private func recorder() -> VoiceSpeechSession {
    if let session { return session }
    let next = VoiceSpeechSession(moduleAlive: { [weak self] in self?.isDestroyed == false }) { [weak self] name, event in self?.sendEvent(name, event) }
    session = next
    return next
  }

  public func definition() -> ModuleDefinition {
    Name("RemoteSpeechRecognizer")
    Events("onResult", "onError")
    AsyncFunction("start") { (id: String, promise: Promise) in
      guard !self.isDestroyed else { promise.reject("ERR_SPEECH_INACTIVE", "Voice recognition is no longer active."); return }
      self.recorder().start(id: id, promise: promise)
    }.runOnQueue(.main)
    AsyncFunction("cancel") { self.session?.cancel() }.runOnQueue(.main)
    OnAppEntersBackground { self.onMain { self.session?.cancel() } }
    OnDestroy {
      self.lifetimeLock.lock(); self.destroyed = true; self.lifetimeLock.unlock()
      self.onMain { self.session?.destroy() }
    }
  }
}

/** Main-queue lifecycle. The audio tap only appends to its own captured request. */
private final class VoiceSpeechSession {
  private let moduleAlive: () -> Bool
  private let emit: (String, [String: Any]) -> Void
  private var recognizer: SFSpeechRecognizer?
  private var request: SFSpeechAudioBufferRecognitionRequest?
  private var task: SFSpeechRecognitionTask?
  private var engine: AVAudioEngine?
  private var tapInstalled = false
  private var audioSessionActive = false
  private var sessionID: String?
  private var generation = 0
  private var pendingStart: Promise?
  private var silenceTimer: DispatchWorkItem?
  private var captureTimer: DispatchWorkItem?
  private var deadlineTimer: DispatchWorkItem?
  private var activationTimer: DispatchWorkItem?
  private var deferredActivation: (() -> Void)?
  private var observers: [NSObjectProtocol] = []
  private var finishing = false
  private var destroyed = false

  init(moduleAlive: @escaping () -> Bool, emit: @escaping (String, [String: Any]) -> Void) {
    self.moduleAlive = moduleAlive; self.emit = emit
  }

  func start(id: String, promise: Promise) {
    cancel()
    guard !destroyed, moduleAlive(), UIApplication.shared.applicationState == .active else {
      promise.reject("ERR_SPEECH_INACTIVE", "Keep Remote Mac open while using Voice Control."); return
    }
    guard id.range(of: #"^[A-Za-z0-9_-]{1,80}$"#, options: .regularExpression) != nil else {
      promise.reject("ERR_SPEECH_SESSION", "Invalid speech session."); return
    }
    sessionID = id; pendingStart = promise
    let token = generation
    observeLifecycle(token)
    SFSpeechRecognizer.requestAuthorization { [weak self] status in
      DispatchQueue.main.async {
        guard let self, self.current(token) else { return }
        guard status == .authorized else {
          self.fail(token, "Speech recognition permission was denied. Allow it for Remote Mac in iOS Settings."); return
        }
        self.whenActive(token) { [weak self] in
          guard let self, self.current(token) else { return }
          AVAudioSession.sharedInstance().requestRecordPermission { [weak self] allowed in
            DispatchQueue.main.async {
              guard let self, self.current(token) else { return }
              if allowed { self.whenActive(token) { [weak self] in self?.begin(token) } }
              else { self.fail(token, "Microphone permission was denied. Allow it for Remote Mac in iOS Settings.") }
            }
          }
        }
      }
    }
  }

  private func current(_ token: Int) -> Bool {
    token == generation && sessionID != nil && !destroyed && moduleAlive() && UIApplication.shared.applicationState != .background
  }

  private func observeLifecycle(_ token: Int) {
    let center = NotificationCenter.default
    observers.append(center.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { [weak self] _ in
      guard let self, self.current(token) else { return }
      // System permission sheets temporarily deactivate the app before capture
      // starts. Keep only that pending request; an active recording is canceled.
      if self.pendingStart == nil || self.engine != nil {
        self.fail(token, "Listening was interrupted. Tap the microphone to try again.")
      }
    })
    observers.append(center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
      self?.cancel()
    })
    observers.append(center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
      guard let self, self.current(token) else { return }
      let resume = self.deferredActivation; self.deferredActivation = nil
      self.activationTimer?.cancel(); self.activationTimer = nil
      resume?()
    })
  }

  private func whenActive(_ token: Int, _ action: @escaping () -> Void) {
    guard current(token) else { return }
    if UIApplication.shared.applicationState == .active { action(); return }
    deferredActivation = { [weak self] in
      guard let self, self.current(token), UIApplication.shared.applicationState == .active else { return }
      action()
    }
    activationTimer?.cancel()
    let timer = DispatchWorkItem { [weak self] in
      self?.fail(token, "Return to Remote Mac and tap the microphone to try again.")
    }
    activationTimer = timer
    DispatchQueue.main.asyncAfter(deadline: .now() + 10, execute: timer)
  }

  private func begin(_ token: Int) {
    guard current(token) else { return }
    guard UIApplication.shared.applicationState == .active else {
      whenActive(token) { [weak self] in self?.begin(token) }; return
    }
    guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: "en-US")), recognizer.isAvailable else {
      fail(token, "English speech recognition is unavailable. Check the phone's speech settings and internet connection."); return
    }
    self.recognizer = recognizer
    recognizer.defaultTaskHint = .confirmation
    let request = SFSpeechAudioBufferRecognitionRequest()
    request.shouldReportPartialResults = true
    request.requiresOnDeviceRecognition = recognizer.supportsOnDeviceRecognition
    self.request = request
    let engine = AVAudioEngine()
    self.engine = engine
    do {
      let audio = AVAudioSession.sharedInstance()
      try audio.setCategory(.record, mode: .measurement, options: [])
      try audio.setActive(true)
      audioSessionActive = true
      let input = engine.inputNode
      let format = input.outputFormat(forBus: 0)
      guard format.sampleRate > 0, format.channelCount > 0 else {
        fail(token, "No microphone input is available."); return
      }
      input.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak request] buffer, _ in request?.append(buffer) }
      tapInstalled = true
      task = recognizer.recognitionTask(with: request) { [weak self] result, error in
        DispatchQueue.main.async {
          guard let self, self.current(token) else { return }
          if let result {
            let text = result.bestTranscription.formattedString.trimmingCharacters(in: .whitespacesAndNewlines)
            if text.utf16.count > 512 { self.fail(token, "Please say one short command at a time."); return }
            if !text.isEmpty {
              var event: [String: Any] = ["sessionId": self.sessionID!, "text": text, "final": result.isFinal]
              // Partial confidence is often unavailable; use only finalized segments.
              let scores = result.bestTranscription.segments.map(\.confidence).filter { $0.isFinite && $0 >= 0 && $0 <= 1 }
              if result.isFinal, !scores.isEmpty { event["confidence"] = Double(scores.reduce(0, +)) / Double(scores.count) }
              if result.isFinal { self.finish() }
              else { self.scheduleEndOfUtterance(token) }
              self.emit("onResult", event)
              if result.isFinal { return }
            } else if result.isFinal { self.fail(token, "I didn't hear a command. Try again."); return }
          }
          if error != nil { self.fail(token, "Speech recognition could not finish. Check microphone access and the phone's internet connection.") }
        }
      }
      observers.append(NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification, object: audio, queue: .main) { [weak self] _ in
        self?.fail(token, "Listening was interrupted. Tap the microphone to try again.")
      })
      engine.prepare()
      try engine.start()
      let capture = DispatchWorkItem { [weak self] in self?.endAudio(token) }
      captureTimer = capture
      DispatchQueue.main.asyncAfter(deadline: .now() + 17, execute: capture)
      let deadline = DispatchWorkItem { [weak self] in self?.fail(token, "Listening timed out. Say one short command and try again.") }
      deadlineTimer = deadline
      DispatchQueue.main.asyncAfter(deadline: .now() + 20, execute: deadline)
      let promise = pendingStart; pendingStart = nil; promise?.resolve()
    } catch {
      fail(token, "Could not start the microphone. Close other recording apps and try again.")
    }
  }

  private func scheduleEndOfUtterance(_ token: Int) {
    guard !finishing else { return }
    silenceTimer?.cancel()
    let timer = DispatchWorkItem { [weak self] in self?.endAudio(token) }
    silenceTimer = timer
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.5, execute: timer)
  }

  private func stopCapture() {
    engine?.stop()
    if tapInstalled { engine?.inputNode.removeTap(onBus: 0); tapInstalled = false }
    engine = nil
    if audioSessionActive {
      try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
      audioSessionActive = false
    }
  }

  private func endAudio(_ token: Int) {
    guard current(token), !finishing else { return }
    finishing = true
    silenceTimer?.cancel(); silenceTimer = nil
    captureTimer?.cancel(); captureTimer = nil
    stopCapture()
    request?.endAudio()
    task?.finish()
  }

  private func fail(_ token: Int, _ message: String) {
    guard current(token), let id = sessionID else { return }
    let promise = pendingStart; pendingStart = nil
    finish()
    if let promise { promise.reject("ERR_SPEECH", message) }
    else { emit("onError", ["sessionId": id, "message": message]) }
  }

  private func finish() {
    generation += 1; sessionID = nil; finishing = false
    silenceTimer?.cancel(); silenceTimer = nil
    captureTimer?.cancel(); captureTimer = nil
    deadlineTimer?.cancel(); deadlineTimer = nil
    activationTimer?.cancel(); activationTimer = nil; deferredActivation = nil
    observers.forEach { NotificationCenter.default.removeObserver($0) }; observers.removeAll()
    stopCapture()
    request?.endAudio(); request = nil
    let oldTask = task; task = nil
    oldTask?.cancel(); recognizer = nil
  }

  func cancel() {
    let promise = pendingStart; pendingStart = nil
    finish()
    promise?.reject("ERR_SPEECH_CANCELED", "Voice listening canceled.")
  }

  func destroy() { destroyed = true; cancel() }
}
