package com.remotemac.speech

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import expo.modules.interfaces.permissions.PermissionsStatus
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.atomic.AtomicInteger

/** Main-thread, one-shot platform speech capture. Never owns a Mac connection. */
class RemoteSpeechRecognizerModule : Module() {
  private val main = Handler(Looper.getMainLooper())
  private var recognizer: SpeechRecognizer? = null
  private var sessionId: String? = null
  private var pendingStart: Promise? = null
  private var timeout: Runnable? = null
  private var microphoneOwner: String? = null
  private var microphoneContext: Context? = null
  private val generation = AtomicInteger(0)
  @Volatile private var foreground = true
  @Volatile private var destroyed = false

  override fun definition() = ModuleDefinition {
    Name("RemoteSpeechRecognizer")
    Events("onResult", "onError")
    AsyncFunction("start") { id: String, promise: Promise -> start(id, promise) }.runOnQueue(Queues.MAIN)
    AsyncFunction("cancel") { cancel() }.runOnQueue(Queues.MAIN)
    OnActivityEntersForeground { foreground = true }
    OnActivityEntersBackground { invalidateForLifecycle() }
    OnDestroy { invalidateForLifecycle(destroying = true) }
  }

  private fun invalidateForLifecycle(destroying: Boolean = false) {
    // Invalidate before posting cleanup. A permission callback already queued on
    // main must not start a microphone after the activity paused or was destroyed.
    if (destroying) destroyed = true
    foreground = false
    val invalidated = generation.incrementAndGet()
    val cleanup = Runnable {
      // A newer start cancels the old session itself; stale cleanup must not cancel it.
      if (generation.get() == invalidated) cancel()
    }
    if (Looper.myLooper() == Looper.getMainLooper()) cleanup.run() else main.post(cleanup)
  }

  private fun start(id: String, promise: Promise) {
    cancel()
    if (destroyed || !foreground || appContext.currentActivity == null) {
      promise.reject("ERR_SPEECH_INACTIVE", "Keep Remote Mac open while using Voice Control.", null); return
    }
    if (!id.matches(Regex("[A-Za-z0-9_-]{1,80}"))) {
      promise.reject("ERR_SPEECH_SESSION", "Invalid speech session.", null); return
    }
    val context = appContext.reactContext ?: run {
      promise.reject("ERR_SPEECH_UNAVAILABLE", "Speech recognition is unavailable.", null); return
    }
    sessionId = id; pendingStart = promise
    val token = generation.get()
    if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
      begin(token); return
    }
    val permissions = appContext.permissions ?: run {
      fail(token, "Microphone permission is unavailable."); return
    }
    try {
      permissions.askForPermissions({ responses -> main.post {
        if (!current(token)) return@post
        if (responses[Manifest.permission.RECORD_AUDIO]?.status == PermissionsStatus.GRANTED) begin(token)
        else fail(token, "Microphone permission was denied. Allow it for Remote Mac in Android Settings.")
      } }, Manifest.permission.RECORD_AUDIO)
    } catch (_: Exception) { fail(token, "Could not request microphone permission.") }
  }

  private fun current(token: Int) = token == generation.get() && sessionId != null && foreground && !destroyed

  private fun begin(token: Int, forceSystem: Boolean = false) {
    if (!current(token)) return
    val context = appContext.reactContext ?: run { fail(token, "Speech recognition is unavailable."); return }
    if (!acquireMicrophone(context.applicationContext, "foreground:${sessionId!!}")) {
      fail(token, "The voice widget is using the microphone. Finish or cancel it before trying Voice Control."); return
    }
    try {
      val local = !forceSystem && Build.VERSION.SDK_INT >= 31 && SpeechRecognizer.isOnDeviceRecognitionAvailable(context)
      if (!local && !SpeechRecognizer.isRecognitionAvailable(context)) {
        fail(token, "No speech recognition service is available. Enable a speech service in Android Settings."); return
      }
      val next = if (local) SpeechRecognizer.createOnDeviceSpeechRecognizer(context) else SpeechRecognizer.createSpeechRecognizer(context)
      recognizer = next
      var heardText = false
      fun active() = current(token) && recognizer === next
      fun result(bundle: Bundle?, final: Boolean) {
        if (!active()) return
        val text = bundle?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim().orEmpty()
        if (text.isEmpty()) { if (final) fail(token, "I didn't hear a command. Try again."); return }
        if (text.length > 512) { fail(token, "Please say one short command at a time."); return }
        heardText = true
        val event = mutableMapOf<String, Any>("sessionId" to sessionId!!, "text" to text, "final" to final)
        val confidence = bundle?.getFloatArray(SpeechRecognizer.CONFIDENCE_SCORES)?.firstOrNull()
        if (confidence != null && confidence.isFinite() && confidence in 0f..1f) event["confidence"] = confidence.toDouble()
        if (final) finish()
        sendEvent("onResult", event)
      }
      next.setRecognitionListener(object : RecognitionListener {
        override fun onReadyForSpeech(params: Bundle?) = Unit
        override fun onBeginningOfSpeech() = Unit
        override fun onRmsChanged(rmsdB: Float) = Unit
        override fun onBufferReceived(buffer: ByteArray?) = Unit
        override fun onEndOfSpeech() = Unit
        override fun onEvent(eventType: Int, params: Bundle?) = Unit
        override fun onPartialResults(partialResults: Bundle?) = result(partialResults, false)
        override fun onResults(results: Bundle?) = result(results, true)
        override fun onError(error: Int) {
          if (!active()) return
          // A local recognizer can exist without an installed English model.
          // Retry only this pre-transcription failure using the platform service.
          if (local && !heardText && error in setOf(SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED, SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE)) {
            releaseRecognizer(); begin(token, forceSystem = true); return
          }
          fail(token, when (error) {
            SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "Microphone permission is required."
            SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "I didn't hear a command. Try again."
            SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> "Speech recognition needs internet on this device. Check the phone connection."
            SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> "The microphone or speech recognizer is busy. Try again."
            SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED, SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE -> "English speech recognition is unavailable. Check the phone's speech settings."
            else -> "Speech recognition could not finish. Try again."
          })
        }
      })
      val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
        putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-US")
        putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
        putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
      }
      if (timeout == null) {
        timeout = Runnable { fail(token, "Listening timed out. Say one short command and try again.") }.also { main.postDelayed(it, 20_000) }
      }
      if (!current(token)) { releaseRecognizer(); return }
      next.startListening(intent)
      val promise = pendingStart; pendingStart = null; promise?.resolve(null)
    } catch (_: SecurityException) { fail(token, "Microphone permission is required.")
    } catch (_: Exception) { fail(token, "Could not start speech recognition. Check the phone's speech service.") }
  }

  private fun fail(token: Int, message: String) {
    if (!current(token)) return
    val id = sessionId!!
    val promise = pendingStart; pendingStart = null
    finish()
    if (promise != null) promise.reject("ERR_SPEECH", message, null)
    else sendEvent("onError", mapOf("sessionId" to id, "message" to message))
  }
  private fun releaseRecognizer() {
    val old = recognizer; recognizer = null
    try { old?.cancel() } catch (_: Exception) {}
    try { old?.destroy() } catch (_: Exception) {}
  }
  private fun acquireMicrophone(context: Context, owner: String): Boolean {
    // Same main-thread lease as ControlWidgetVoiceService; no second capture can overlap.
    val settings = context.getSharedPreferences("remote_mac_microphone_lease", Context.MODE_PRIVATE)
    val existing = settings.getString("owner", null)
    val now = System.currentTimeMillis()
    if (existing != null && existing != owner && settings.getLong("expires", 0) > now) return false
    if (!settings.edit().putString("owner", owner).putLong("expires", now + 25_000).commit()) return false
    microphoneOwner = owner; microphoneContext = context
    return true
  }
  private fun releaseMicrophone() {
    val owner = microphoneOwner; microphoneOwner = null
    val context = microphoneContext; microphoneContext = null
    if (owner == null || context == null) return
    val settings = context.getSharedPreferences("remote_mac_microphone_lease", Context.MODE_PRIVATE)
    if (settings.getString("owner", null) == owner) settings.edit().remove("owner").remove("expires").apply()
  }
  private fun finish() {
    generation.incrementAndGet(); sessionId = null
    timeout?.let { main.removeCallbacks(it) }; timeout = null
    releaseRecognizer()
    releaseMicrophone()
  }
  private fun cancel() {
    val promise = pendingStart; pendingStart = null
    finish()
    promise?.reject("ERR_SPEECH_CANCELED", "Voice listening canceled.", null)
  }
}
