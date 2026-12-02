package com.remotemac.widgets

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.widget.Toast
import com.facebook.react.ReactApplication
import com.facebook.react.ReactInstanceEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import com.facebook.react.jstasks.HeadlessJsTaskEventListener
import java.util.UUID

/** Started only by a direct, immutable widget PendingIntent. Never starts an Activity. */
class ControlWidgetVoiceService : Service(), HeadlessJsTaskEventListener {
  private val main = Handler(Looper.getMainLooper())
  private var operation: VoiceWidgetSession? = null
  private var recognizer: SpeechRecognizer? = null
  private var listeningDeadline: Runnable? = null
  private var deadline: Runnable? = null
  private var initializing: ReactInstanceEventListener? = null
  private var taskContext: HeadlessJsTaskContext? = null
  private var taskId: Int? = null
  private var wakeLock: PowerManager.WakeLock? = null
  private var ending = false
  private val reactHost get() = (application as? ReactApplication)?.reactHost

  override fun onCreate() { super.onCreate(); instance = this }
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val current = operation
    if (intent?.action == CANCEL) {
      if (current != null && intent.getStringExtra("operationId") == current.id)
        finish(current.id, false, cancelMessage(current))
      else if (current == null) stopSelfResult(startId)
      return START_NOT_STICKY
    }
    val widget = intent?.getIntExtra("widgetId", AppWidgetManager.INVALID_APPWIDGET_ID) ?: AppWidgetManager.INVALID_APPWIDGET_ID
    if (ending || intent?.action != TOGGLE || flags and (START_FLAG_REDELIVERY or START_FLAG_RETRY) != 0 ||
        !ControlWidgets.exists(this, widget, true)) {
      if (current == null) stopSelfResult(startId)
      return START_NOT_STICKY
    }
    if (current != null) {
      if (current.widgetId == widget) finish(current.id, false, cancelMessage(current))
      else toast("Voice is already running. Tap its microphone to cancel.")
      return START_NOT_STICKY
    }
    if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
      toast("Enable microphone access in Remote Mac Settings before using the voice widget.")
      stopSelfResult(startId); return START_NOT_STICKY
    }
    WidgetDialService.closeActive("Disc session ended for Voice Control.")
    FloatingDialService.closeActive("Disc closed for Voice Control.")
    FloatingMouseService.closeActive("Mouse closed for Voice Control.")
    LockScreenNfcService.closeActive("NFC controls closed for Voice Control.")
    LockScreenVoiceService.closeActive("Voice panel closed for the microphone widget.")
    val next = VoiceWidgetSession(UUID.randomUUID().toString(), widget, System.currentTimeMillis())
    if (!acquireMicrophone(next.id)) {
      toast("Voice Control is already using the microphone. Finish it before trying the widget.")
      stopSelfResult(startId); return START_NOT_STICKY
    }
    operation = next
    try {
      promote(next, true)
      wakeLock = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "RemoteMac:VoiceWidget").apply {
        setReferenceCounted(false); acquire(95_000)
      }
      deadline = Runnable { finish(next.id, false, "Voice command outcome uncertain. Check the Mac before retrying.") }
        .also { main.postDelayed(it, 90_000) }
      listeningDeadline = Runnable { finish(next.id, false, "Listening timed out. Tap the microphone and say one short command.") }
        .also { main.postDelayed(it, 20_000) }
      ControlWidgets.render(this, widget, true)
      toast("Listening. Say one command. Tap the microphone again to cancel.")
      listen(next)
    } catch (_: SecurityException) {
      finish(next.id, false, "Android blocked microphone access. Check Remote Mac microphone permission and try the widget again.")
    } catch (_: Exception) {
      finish(next.id, false, "Could not start voice recognition. Check the phone's speech service.")
    }
    return START_NOT_STICKY
  }

  private fun listen(session: VoiceWidgetSession, forceSystem: Boolean = false) {
    if (operation !== session || session.phase != "listening" || ending) return
    val local = !forceSystem && Build.VERSION.SDK_INT >= 31 && SpeechRecognizer.isOnDeviceRecognitionAvailable(this)
    if (!local && !SpeechRecognizer.isRecognitionAvailable(this)) {
      finish(session.id, false, "No speech recognition service is available on this phone."); return
    }
    val next = if (local) SpeechRecognizer.createOnDeviceSpeechRecognizer(this) else SpeechRecognizer.createSpeechRecognizer(this)
    recognizer = next
    fun active() = operation === session && session.phase == "listening" && recognizer === next && !ending
    next.setRecognitionListener(object : RecognitionListener {
      override fun onReadyForSpeech(params: Bundle?) = Unit
      override fun onBeginningOfSpeech() = Unit
      override fun onRmsChanged(rmsdB: Float) = Unit
      override fun onBufferReceived(buffer: ByteArray?) = Unit
      override fun onEndOfSpeech() = Unit
      override fun onEvent(eventType: Int, params: Bundle?) = Unit
      override fun onPartialResults(partialResults: Bundle?) = Unit
      override fun onResults(results: Bundle?) {
        if (!active()) return
        val raw = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
        val confidence = results?.getFloatArray(SpeechRecognizer.CONFIDENCE_SCORES)?.firstOrNull()?.toDouble()
        val recognized = session.acceptFinal(raw, confidence, System.currentTimeMillis())
        if (recognized == null) { finish(session.id, false, "I didn't hear one clear, short command. Tap the microphone to try again."); return }
        // End recording before starting React or borrowing any connection.
        releaseRecognizer(session.id)
        try {
          promote(session, false)
          ControlWidgets.render(this@ControlWidgetVoiceService, session.widgetId, true)
          val data = Arguments.createMap().apply {
            putString("operationId", session.id); putInt("widgetId", session.widgetId)
            putString("transcript", recognized.transcript); putDouble("deadlineAt", session.deadlineAt.toDouble())
            recognized.confidence?.let { putDouble("confidence", it) }
          }
          prepareTask(session, HeadlessJsTaskConfig("RemoteMacVoiceWidgetAction", data, 70_000, true))
        } catch (_: Exception) { finish(session.id, false, "Could not start the voice command. No automatic retry was sent.") }
      }
      override fun onError(error: Int) {
        if (!active()) return
        // A local recognition service may exist without an installed English model.
        // Fall back once before a final result, keeping the original deadline and lease.
        if (local && error in setOf(SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED, SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE)) {
          destroyRecognizer()
          try { listen(session, forceSystem = true) }
          catch (_: Exception) { finish(session.id, false, "Could not start the phone's speech recognition service.") }
          return
        }
        finish(session.id, false, when (error) {
          SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "Microphone permission is required. Enable it in Remote Mac Settings."
          SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "I didn't hear a command. Tap the microphone to try again."
          SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> "The phone's speech service needs internet. Check the phone connection."
          SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> "The microphone is busy. Try again after the other recording finishes."
          SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED, SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE -> "English speech recognition is unavailable. Check the phone's speech settings."
          else -> "Speech recognition could not finish. Tap the microphone to try again."
        })
      }
    })
    next.startListening(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
      putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
      putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-US")
      putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false)
      putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
    })
  }

  private fun prepareTask(session: VoiceWidgetSession, config: HeadlessJsTaskConfig) {
    val host = checkNotNull(reactHost)
    if (host.currentReactContext != null) { startTask(session, config); return }
    val listener = object : ReactInstanceEventListener {
      override fun onReactContextInitialized(context: ReactContext) {
        main.post {
          runCatching { host.removeReactInstanceEventListener(this) }
          if (initializing === this) initializing = null
          if (operation === session && !ending) {
            try { startTask(session, config) }
            catch (_: Exception) { finish(session.id, false, "Could not start the voice command. No automatic retry was sent.") }
          }
        }
      }
    }
    initializing = listener; host.addReactInstanceEventListener(listener); host.start()
  }

  private fun startTask(session: VoiceWidgetSession, config: HeadlessJsTaskConfig) {
    if (operation !== session || !session.dispatchAllowed(System.currentTimeMillis()) || ending) return
    val tasks = HeadlessJsTaskContext.getInstance(checkNotNull(reactHost?.currentReactContext))
    taskContext = tasks; tasks.addTaskEventListener(this); taskId = tasks.startTask(config)
  }
  override fun onHeadlessJsTaskStart(taskId: Int) = Unit
  override fun onHeadlessJsTaskFinish(taskId: Int) {
    if (this.taskId == taskId) operation?.let { finish(it.id, false, "Voice command outcome uncertain. Check the Mac before retrying.") }
  }

  private fun acquireMicrophone(id: String): Boolean {
    // Shared with the in-app speech module; both participants run on the main thread.
    val settings = getSharedPreferences(MIC_PREFS, Context.MODE_PRIVATE)
    val now = System.currentTimeMillis()
    if (!VoiceWidgetSession.canAcquireMicrophone(settings.getString("owner", null), settings.getLong("expires", 0), "widget:$id", now)) return false
    return settings.edit().putString("owner", "widget:$id").putLong("expires", now + 25_000).commit()
  }
  private fun releaseRecognizer(id: String) {
    listeningDeadline?.let(main::removeCallbacks); listeningDeadline = null
    destroyRecognizer()
    val settings = getSharedPreferences(MIC_PREFS, Context.MODE_PRIVATE)
    if (settings.getString("owner", null) == "widget:$id") settings.edit().remove("owner").remove("expires").apply()
  }
  private fun destroyRecognizer() {
    val old = recognizer; recognizer = null
    runCatching { old?.cancel() }; runCatching { old?.destroy() }
  }

  private fun finish(id: String, ok: Boolean, message: String, stop: Boolean = true, fromJavaScript: Boolean = false): Boolean {
    val session = operation ?: return false
    if (ending || !session.finish(id)) return false
    ending = true; operation = null
    releaseRecognizer(id)
    deadline?.let(main::removeCallbacks); deadline = null
    initializing?.let { runCatching { reactHost?.removeReactInstanceEventListener(it) } }; initializing = null
    taskContext?.removeTaskEventListener(this)
    taskId?.let { runCatching { taskContext?.finishTask(it) } }; taskId = null; taskContext = null
    runCatching { ControlWidgets.render(this, session.widgetId, true) }
    runCatching { sendBroadcast(Intent("com.remotemac.nfc.BACKGROUND_TASK_ENDED").setPackage(packageName)
      .putExtra("scanId", id).putExtra("fromJavaScript", fromJavaScript)) }
    ControlWidgetActionService.notifyTaskEnded(id)
    stopForeground(STOP_FOREGROUND_REMOVE)
    wakeLock?.let { if (it.isHeld) it.release() }; wakeLock = null
    val visibleMessage = message.take(240).ifBlank { if (ok) "Mac action confirmed." else "Mac action was not confirmed." }
    toast(visibleMessage)
    runCatching {
      val builder = notificationBuilder().setContentTitle(if (ok) "Remote Mac voice completed" else "Remote Mac voice")
        .setContentText(visibleMessage).setStyle(Notification.BigTextStyle().bigText(visibleMessage)).setOngoing(false)
      if (Build.VERSION.SDK_INT >= 26) builder.setTimeoutAfter(15_000)
      getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, builder.build())
    }
    if (stop) stopSelf()
    return true
  }

  private fun cancelMessage(session: VoiceWidgetSession) = if (session.phase == "listening") "Voice listening canceled."
    else "Voice command canceled. It may already have reached the Mac; check before retrying."
  private fun toast(message: String) { runCatching { Toast.makeText(this, message, Toast.LENGTH_LONG).show() } }
  private fun notificationBuilder(): Notification.Builder {
    val manager = getSystemService(NotificationManager::class.java)
    if (Build.VERSION.SDK_INT >= 26) manager.createNotificationChannel(NotificationChannel(CHANNEL, "Voice widget", NotificationManager.IMPORTANCE_LOW))
    @Suppress("DEPRECATION")
    val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL) else Notification.Builder(this)
    return builder.setSmallIcon(android.R.drawable.ic_btn_speak_now).setCategory(Notification.CATEGORY_SERVICE).setVisibility(Notification.VISIBILITY_PRIVATE)
  }
  private fun promote(session: VoiceWidgetSession, listening: Boolean) {
    val cancel = Intent(this, ControlWidgetVoiceService::class.java).setAction(CANCEL)
      .setData(Uri.parse("remotemac-widget://voice-cancel/${session.id}")).putExtra("operationId", session.id)
    val pending = PendingIntent.getService(this, 0, cancel, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    @Suppress("DEPRECATION")
    val notification = notificationBuilder().setContentTitle(if (listening) "Remote Mac is listening" else "Remote Mac voice command")
      .setContentText(if (listening) "Say one command. Tap the microphone again or Cancel to stop." else "Contacting your paired Mac. Microphone is off.")
      .setOngoing(true).addAction(android.R.drawable.ic_menu_close_clear_cancel, "Cancel", pending).build()
    if (Build.VERSION.SDK_INT >= 29) {
      val types = ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE or
        (if (listening && Build.VERSION.SDK_INT >= 30) ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE else 0)
      startForeground(NOTIFICATION_ID, notification, types)
    } else startForeground(NOTIFICATION_ID, notification)
  }

  override fun onDestroy() {
    operation?.let { finish(it.id, false, if (it.phase == "listening") "Voice listening stopped." else "Voice command outcome uncertain. Check the Mac before retrying.", stop = false) }
    deadline?.let(main::removeCallbacks); deadline = null
    listeningDeadline?.let(main::removeCallbacks); listeningDeadline = null
    initializing?.let { runCatching { reactHost?.removeReactInstanceEventListener(it) } }; initializing = null
    taskContext?.removeTaskEventListener(this); taskContext = null
    wakeLock?.let { if (it.isHeld) it.release() }; wakeLock = null
    if (instance === this) instance = null
    super.onDestroy()
  }
  companion object {
    const val TOGGLE = "com.remotemac.widgets.VOICE_TOGGLE"
    private const val CANCEL = "com.remotemac.widgets.VOICE_CANCEL"
    private const val CHANNEL = "remote_mac_voice_widget"
    private const val NOTIFICATION_ID = 7405
    private const val MIC_PREFS = "remote_mac_microphone_lease"
    private var instance: ControlWidgetVoiceService? = null
    fun activeWidgetId(): Int? = instance?.operation?.widgetId
    fun isActionActive(id: String): Boolean = instance?.let { service ->
      !service.ending && service.operation?.let { it.id == id && it.dispatchAllowed(System.currentTimeMillis()) } == true
    } ?: false
    fun state(widget: Int): String = instance?.operation?.takeIf { it.widgetId == widget }?.phase ?: "idle"
    fun widgetDeleted(widget: Int, message: String = "Voice widget removed.") { instance?.let { service -> service.operation?.takeIf { it.widgetId == widget }?.let { service.finish(it.id, false, message) } } }
    fun complete(id: String, outcome: Map<String, Any?>): Boolean {
      if (!outcome.keys.all { it in setOf("ok", "message", "volume", "muted") }) return false
      val ok = outcome["ok"] as? Boolean ?: return false
      val message = outcome["message"] as? String ?: return false
      if (outcome.containsKey("volume") || outcome.containsKey("muted")) {
        val volume = (outcome["volume"] as? Number)?.toDouble()
        if (volume == null || !volume.isFinite() || volume !in 0.0..100.0 || outcome["muted"] !is Boolean) return false
      }
      return instance?.finish(id, ok, message, fromJavaScript = true) ?: false
    }
  }
}
