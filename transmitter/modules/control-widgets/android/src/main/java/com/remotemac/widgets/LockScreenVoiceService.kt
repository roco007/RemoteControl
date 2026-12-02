package com.remotemac.widgets

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.view.View
import com.facebook.react.ReactApplication
import com.facebook.react.ReactInstanceEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import com.facebook.react.jstasks.HeadlessJsTaskEventListener
import java.util.UUID

/** An idle native host is not a recording. Only its explicit mic click admits one utterance. */
class LockScreenVoiceService : Service(), HeadlessJsTaskEventListener {
  private val main = Handler(Looper.getMainLooper())
  private var host: ControlPanelHost? = null
  private var view: LockScreenVoiceView? = null
  private var windowId: String? = null
  private var closing = false
  private var operation: LockScreenVoiceSession? = null
  private var recognizer: SpeechRecognizer? = null
  private var listeningDeadline: Runnable? = null
  private var deadline: Runnable? = null
  private var initializing: ReactInstanceEventListener? = null
  private var starting: Runnable? = null
  private var taskContext: HeadlessJsTaskContext? = null
  private var taskId: Int? = null
  private var wakeLock: PowerManager.WakeLock? = null
  private val reactHost get() = (application as? ReactApplication)?.reactHost
  private val screenOff = object : BroadcastReceiver() {
    override fun onReceive(context: Context?, intent: Intent?) { if (intent?.action == Intent.ACTION_SCREEN_OFF) close("Screen turned off") }
  }
  override fun onCreate() {
    super.onCreate(); instance = this
    if (Build.VERSION.SDK_INT >= 33) registerReceiver(screenOff, IntentFilter(Intent.ACTION_SCREEN_OFF), RECEIVER_NOT_EXPORTED)
    else { @Suppress("DEPRECATION") registerReceiver(screenOff, IntentFilter(Intent.ACTION_SCREEN_OFF)) }
  }
  override fun onBind(intent: Intent?): IBinder? = null
  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == CLOSE) {
      if (intent.dataString == "remotemac-lock-voice://close/$windowId") close("Voice controls closed")
      else if (view == null) stopSelfResult(startId)
      return START_NOT_STICKY
    }
    val next = intent?.let { ControlPanelHosts.take(it, "voice", flags and (START_FLAG_REDELIVERY or START_FLAG_RETRY) != 0) }
    if (next == null) { if (view == null) stopSelfResult(startId); return START_NOT_STICKY }
    try { showHosted(next) } catch (_: Exception) {
      close("Could not open Voice controls"); next.lease.revoke(next.lease.id); next.closed("Could not open Voice controls. Try again.")
    }
    return START_NOT_STICKY
  }
  private fun showHosted(next: ControlPanelHost) {
    check(next.usable())
    check(FloatingDialService.closeActive("Voice controls opened"))
    check(FloatingMouseService.closeActive("Voice controls opened"))
    check(LockScreenNfcService.closeActive("Voice controls opened"))
    WidgetDialService.closeActive("Voice controls opened")
    if (view != null) check(close("Voice controls reopened", stop = false))
    check(next.usable())
    host = next; closing = false; windowId = UUID.randomUUID().toString()
    promote(false)
    lateinit var panel: LockScreenVoiceView
    panel = LockScreenVoiceView(next.context) { tapMicrophone(next.lease.id, panel) }
    panel.setState("idle", if (hasPermission()) "Say one short command for your Mac." else PERMISSION_MESSAGE)
    panel.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
      override fun onViewAttachedToWindow(v: View) = Unit
      override fun onViewDetachedFromWindow(v: View) { if (!closing && view === v) close("Voice controls detached") }
    })
    view = panel; check(next.attach(panel))
    // Attaching/resuming/reordering never begins capture or starts a JavaScript task.
  }
  private fun visible() = !closing && view?.isAttachedToWindow == true && host?.usable() == true
  private fun hasPermission() = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
  private fun listening(session: LockScreenVoiceSession) = operation === session &&
    session.listening(session.id, host?.lease?.id, SystemClock.elapsedRealtime(), System.currentTimeMillis(), visible())
  private fun active(id: String, hostId: String? = host?.lease?.id) = operation?.dispatchAllowed(id, hostId,
    SystemClock.elapsedRealtime(), System.currentTimeMillis(), visible()) == true

  private fun tapMicrophone(expectedHostId: String, expectedView: View) {
    if (host?.lease?.id != expectedHostId || view !== expectedView || !visible()) return
    operation?.let { finish(it.id, false, cancelMessage(it)); return }
    if (!hasPermission()) { view?.setState("idle", PERMISSION_MESSAGE); return }
    if (ControlWidgetVoiceService.activeWidgetId() != null) {
      view?.setState("idle", "The voice widget is busy. Finish or cancel it before trying here."); return
    }
    val owner = host ?: return
    val session = LockScreenVoiceSession(UUID.randomUUID().toString(), owner.lease.id, SystemClock.elapsedRealtime(), System.currentTimeMillis())
    if (!acquireMicrophone(session.id)) { view?.setState("idle", "The microphone is busy. Finish the other recording before trying again."); return }
    operation = session; view?.setTranscript(null); view?.setState("listening", "Say one command. Tap the microphone again to cancel.")
    try {
      promote(true)
      wakeLock = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "RemoteMac:LockScreenVoice").apply {
        setReferenceCounted(false); acquire(95_000)
      }
      deadline = Runnable { finish(session.id, false, "Voice command outcome uncertain. Check the Mac before retrying.") }
        .also { main.postDelayed(it, VoiceUtteranceSession.MAX_DURATION_MS) }
      listeningDeadline = Runnable { finish(session.id, false, "Listening timed out. Tap the microphone and say one short command.") }
        .also { main.postDelayed(it, VoiceUtteranceSession.LISTEN_MS) }
      listen(session)
    } catch (_: SecurityException) { finish(session.id, false, "Android blocked microphone access. Unlock your phone and check Remote Mac microphone permission.") }
    catch (_: Exception) { finish(session.id, false, "Could not start speech recognition. Check the phone's speech service.") }
  }
  private fun listen(session: LockScreenVoiceSession, forceSystem: Boolean = false) {
    if (!listening(session) || !hasPermission()) return
    val local = !forceSystem && Build.VERSION.SDK_INT >= 31 && SpeechRecognizer.isOnDeviceRecognitionAvailable(this)
    if (!local && !SpeechRecognizer.isRecognitionAvailable(this)) {
      finish(session.id, false, "No speech recognition service is available on this phone."); return
    }
    val next = if (local) SpeechRecognizer.createOnDeviceSpeechRecognizer(this) else SpeechRecognizer.createSpeechRecognizer(this)
    recognizer = next
    fun current() = recognizer === next && listening(session)
    next.setRecognitionListener(object : RecognitionListener {
      override fun onReadyForSpeech(params: Bundle?) = Unit
      override fun onBeginningOfSpeech() = Unit
      override fun onRmsChanged(rmsdB: Float) = Unit
      override fun onBufferReceived(buffer: ByteArray?) = Unit
      override fun onEndOfSpeech() = Unit
      override fun onEvent(eventType: Int, params: Bundle?) = Unit
      override fun onPartialResults(partialResults: Bundle?) = Unit
      override fun onResults(results: Bundle?) {
        if (!current()) return
        val raw = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
        val confidence = results?.getFloatArray(SpeechRecognizer.CONFIDENCE_SCORES)?.firstOrNull()?.toDouble()
        val recognized = session.acceptFinal(session.id, host?.lease?.id, raw, confidence,
          SystemClock.elapsedRealtime(), System.currentTimeMillis(), visible())
        if (recognized == null) { finish(session.id, false, "I didn't hear one clear, short command. Tap the microphone to try again."); return }
        releaseRecognizer(session.id) // Microphone off before React startup or connection acquisition.
        view?.setTranscript(recognized.transcript); view?.setState("processing", "Contacting your paired Mac. Microphone is off. Tap to cancel.")
        try {
          promote(false)
          val data = Arguments.createMap().apply {
            putString("operationId", session.id); putString("hostId", session.hostId); putString("transcript", recognized.transcript)
            putDouble("deadlineAt", session.deadlineAt.toDouble()); recognized.confidence?.let { putDouble("confidence", it) }
          }
          val remaining = (VoiceUtteranceSession.MAX_DURATION_MS - (SystemClock.elapsedRealtime() - session.startedElapsed)).coerceAtMost(70_000)
          check(remaining > 0)
          prepareTask(session, HeadlessJsTaskConfig("RemoteMacLockScreenVoiceAction", data, remaining, true))
        } catch (_: Exception) { finish(session.id, false, "Could not start the voice command. No automatic retry was sent.") }
      }
      override fun onError(error: Int) {
        if (!current()) return
        if (local && error in setOf(SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED, SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE)) {
          destroyRecognizer()
          try { listen(session, forceSystem = true) } catch (_: Exception) { finish(session.id, false, "Could not start the phone's speech recognition service.") }
          return
        }
        finish(session.id, false, when (error) {
          SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> PERMISSION_MESSAGE
          SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "I didn't hear a command. Tap the microphone to try again."
          SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> "The phone's speech service needs internet. Check the phone connection."
          SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> "The microphone is busy. Finish the other recording before trying again."
          SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED, SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE -> "English recognition is unavailable. Check the phone's speech settings."
          else -> "Speech recognition could not finish. Tap the microphone to try again."
        })
      }
    })
    next.startListening(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
      putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
      putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-US"); putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false)
      putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
    })
  }
  private fun prepareTask(session: LockScreenVoiceSession, config: HeadlessJsTaskConfig) {
    val react = checkNotNull(reactHost)
    if (react.currentReactContext != null) { startTask(session, config); return }
    val listener = object : ReactInstanceEventListener {
      override fun onReactContextInitialized(context: ReactContext) { main.post {
        runCatching { react.removeReactInstanceEventListener(this) }
        if (initializing !== this || operation !== session || !active(session.id)) return@post
        initializing = null; starting?.let(main::removeCallbacks); starting = null
        try { startTask(session, config) } catch (_: Exception) { finish(session.id, false, "Could not start the voice command. No automatic retry was sent.") }
      } }
    }
    initializing = listener; react.addReactInstanceEventListener(listener)
    val startup = react.start()
    val monitor = object : Runnable {
      override fun run() {
        if (operation !== session || initializing !== listener) return
        if (!active(session.id) || startup.isFaulted() || startup.isCancelled())
          finish(session.id, false, "Voice command stopped before it could start. No automatic retry was sent.")
        else main.postDelayed(this, 250)
      }
    }
    starting = monitor; main.post(monitor)
  }
  private fun startTask(session: LockScreenVoiceSession, config: HeadlessJsTaskConfig) {
    if (operation !== session || !active(session.id) || taskId != null) return
    val tasks = HeadlessJsTaskContext.getInstance(checkNotNull(reactHost?.currentReactContext))
    taskContext = tasks; tasks.addTaskEventListener(this); taskId = tasks.startTask(config)
  }
  override fun onHeadlessJsTaskStart(taskId: Int) = Unit
  override fun onHeadlessJsTaskFinish(taskId: Int) {
    if (this.taskId == taskId) operation?.let { finish(it.id, false, "Voice command outcome uncertain. Check the Mac before retrying.") }
  }
  private fun acquireMicrophone(id: String): Boolean = runCatching {
    val preferences = getSharedPreferences(MIC_PREFS, Context.MODE_PRIVATE)
    val now = System.currentTimeMillis(); val owner = "lock-screen:$id"
    if (!VoiceUtteranceSession.canAcquireMicrophone(preferences.getString("owner", null), preferences.getLong("expires", 0), owner, now)) false
    else preferences.edit().putString("owner", owner).putLong("expires", now + 25_000).commit()
  }.getOrDefault(false)
  private fun releaseRecognizer(id: String) {
    listeningDeadline?.let(main::removeCallbacks); listeningDeadline = null
    destroyRecognizer()
    runCatching {
      val preferences = getSharedPreferences(MIC_PREFS, Context.MODE_PRIVATE)
      if (preferences.getString("owner", null) == "lock-screen:$id") preferences.edit().remove("owner").remove("expires").apply()
    }
  }
  private fun destroyRecognizer() {
    val old = recognizer; recognizer = null
    runCatching { old?.cancel() }; runCatching { old?.destroy() }
  }
  private fun cancelMessage(session: LockScreenVoiceSession) = if (session.phase == "listening") "Voice listening canceled."
    else "Voice command canceled. It may already have reached the Mac; check before retrying."
  private fun finish(id: String, ok: Boolean, message: String, fromJavaScript: Boolean = false): Boolean {
    val session = operation ?: return false
    if (!session.finish(id)) return false
    operation = null
    try {
      releaseRecognizer(id)
      deadline?.let(main::removeCallbacks); deadline = null
      initializing?.let { runCatching { reactHost?.removeReactInstanceEventListener(it) } }; initializing = null
      starting?.let(main::removeCallbacks); starting = null
      runCatching { taskContext?.removeTaskEventListener(this) }
      taskId?.let { runCatching { taskContext?.finishTask(it) } }; taskId = null; taskContext = null
      runCatching { ControlWidgetActionService.notifyTaskEnded(id) }
      runCatching { sendBroadcast(Intent("com.remotemac.nfc.BACKGROUND_TASK_ENDED").setPackage(packageName)
        .putExtra("scanId", id).putExtra("fromJavaScript", fromJavaScript)) }
      view?.setState("idle", message.take(500).ifBlank { if (ok) "Mac action confirmed." else "Mac action was not confirmed." })
      if (!closing && view != null) runCatching { promote(false) }.onFailure { close("Android stopped Voice controls") }
    } finally {
      wakeLock?.let { runCatching { if (it.isHeld) it.release() } }; wakeLock = null
    }
    return true
  }
  private fun close(message: String, stop: Boolean = true): Boolean {
    if (closing) return view?.isAttachedToWindow != true
    closing = true
    operation?.let { finish(it.id, false, message) }
    val oldHost = host; val oldView = view
    oldHost?.lease?.revoke(oldHost.lease.id)
    oldView?.let { runCatching { oldHost?.detach(it) } }
    if (oldView?.isAttachedToWindow == true) { closing = false; return false }
    view = null; host = null; windowId = null
    runCatching { stopForeground(STOP_FOREGROUND_REMOVE) }
    if (stop) stopSelf()
    oldHost?.closed(message)
    return true
  }
  private fun promote(listening: Boolean) {
    if (Build.VERSION.SDK_INT >= 26) getSystemService(NotificationManager::class.java).createNotificationChannel(
      NotificationChannel(CHANNEL, "Voice controls", NotificationManager.IMPORTANCE_LOW))
    val close = Intent(this, LockScreenVoiceService::class.java).setAction(CLOSE).setData(Uri.parse("remotemac-lock-voice://close/$windowId"))
    val pending = PendingIntent.getService(this, 0, close, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    @Suppress("DEPRECATION")
    val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL) else Notification.Builder(this)
    @Suppress("DEPRECATION")
    val notification = builder.setSmallIcon(android.R.drawable.ic_btn_speak_now)
      .setContentTitle(if (listening) "Remote Mac is listening" else "Remote Mac Voice controls")
      .setContentText(if (listening) "Say one command. Tap the microphone to cancel." else "Microphone is off. Close to leave controls.")
      .setOngoing(true).setCategory(Notification.CATEGORY_SERVICE).setVisibility(Notification.VISIBILITY_PRIVATE)
      .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Close", pending).build()
    if (Build.VERSION.SDK_INT >= 29) {
      val types = ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE or
        (if (listening && Build.VERSION.SDK_INT >= 30) ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE else 0)
      startForeground(NOTIFICATION_ID, notification, types)
    } else startForeground(NOTIFICATION_ID, notification)
  }
  override fun onDestroy() {
    close("Voice controls closed", stop = false); runCatching { unregisterReceiver(screenOff) }
    if (instance === this) instance = null
    super.onDestroy()
  }
  companion object {
    private const val CLOSE = "com.remotemac.widgets.CLOSE_LOCK_SCREEN_VOICE"
    private const val CHANNEL = "remote_mac_lock_screen_voice"
    private const val NOTIFICATION_ID = 9211
    private const val MIC_PREFS = "remote_mac_microphone_lease"
    private const val PERMISSION_MESSAGE = "Unlock your phone and enable microphone access in Remote Mac Settings before using Voice here."
    private var instance: LockScreenVoiceService? = null
    internal fun showInActivity(host: ControlPanelHost) = ControlPanelHosts.show(host, LockScreenVoiceService::class.java)
    internal fun closeHost(id: String, message: String) = instance?.takeIf { it.host?.lease?.id == id }?.close(message) ?: true
    fun closeActive(message: String = "Voice controls closed"): Boolean {
      ControlPanelHosts.cancelMode("voice", message)
      return instance?.close(message) ?: true
    }
    fun isActionActive(id: String) = instance?.active(id) == true
    fun isActionActive(id: String, hostId: String) = instance?.active(id, hostId) == true
    fun complete(id: String, outcome: Map<String, Any?>): Boolean {
      if (outcome["ok"] !is Boolean || outcome["message"] !is String || outcome.keys.any { it !in setOf("ok", "message") }) return false
      val service = instance ?: return false
      if (!service.active(id)) return false
      return service.finish(id, outcome["ok"] as Boolean, outcome["message"] as String, true)
    }
  }
}
