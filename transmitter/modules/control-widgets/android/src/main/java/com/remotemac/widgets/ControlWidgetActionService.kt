package com.remotemac.widgets

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.appwidget.AppWidgetManager
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.IBinder
import android.os.PowerManager
import com.facebook.react.ReactApplication
import com.facebook.react.ReactInstanceEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import com.facebook.react.jstasks.HeadlessJsTaskEventListener

/** One bounded task. JS borrows the existing shared connection; this service has no networking. */
class ControlWidgetActionService : Service(), HeadlessJsTaskEventListener {
  private val main = Handler(Looper.getMainLooper())
  private var operationId: String? = null
  private var deadlineAt = 0L
  private var widgetId = AppWidgetManager.INVALID_APPWIDGET_ID
  private var deadline: Runnable? = null
  private var initializing: ReactInstanceEventListener? = null
  private var taskId: Int? = null
  private var ending = false
  private var wakeLock: PowerManager.WakeLock? = null
  private var taskContext: HeadlessJsTaskContext? = null
  private val reactHost get() = (application as? ReactApplication)?.reactHost
  private val reactContext get() = reactHost?.currentReactContext

  override fun onCreate() { super.onCreate(); instance = this }
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val id = intent?.getStringExtra("operationId").orEmpty()
    val widget = intent?.getIntExtra("widgetId", AppWidgetManager.INVALID_APPWIDGET_ID) ?: AppWidgetManager.INVALID_APPWIDGET_ID
    val action = intent?.getStringExtra("control").orEmpty()
    val created = intent?.getLongExtra("createdAt", 0) ?: 0
    val now = System.currentTimeMillis()
    val settings = ControlWidgets.prefs(this)
    val redelivered = flags and (START_FLAG_REDELIVERY or START_FLAG_RETRY) != 0
    if (ending || operationId != null || !ControlWidgets.exists(this, widget, false) ||
        !WidgetPolicy.action(id, action, created, now, redelivered, settings.getStringSet("seenOperations", emptySet()).orEmpty())) {
      if (operationId == null) stopSelfResult(startId)
      if (ControlWidgets.exists(this, widget, false) && id != operationId)
        ControlWidgets.status(this, widget, if (operationId != null) "Another widget action is running. Try again when it finishes." else "Widget action expired. No automatic retry was sent.")
      return START_NOT_STICKY
    }
    operationId = id; widgetId = widget; deadlineAt = now + LIFETIME_MS
    val seen = settings.getStringSet("seenOperations", emptySet()).orEmpty().toMutableSet()
    seen.add(id); while (seen.size > 32) seen.remove(seen.first())
    if (!settings.edit().putStringSet("seenOperations", seen).putString("pending_$widget", id).commit()) {
      finish(id, false, "Could not save this widget operation. Nothing was sent."); return START_NOT_STICKY
    }
    try {
      promote()
      // React Native's base service shares a non-reference-counted global lock
      // with NFC. Own this bounded lock so another task cannot release ours.
      wakeLock = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "RemoteMac:ControlWidget").apply {
        setReferenceCounted(false); acquire(LIFETIME_MS + 5_000)
      }
      ControlWidgets.status(this, widget, "Contacting your Mac…")
      deadline = Runnable { finish(id, false, "Outcome uncertain: widget action timed out. Check the Mac before retrying.") }
        .also { main.postDelayed(it, LIFETIME_MS) }
      val data = Arguments.createMap().apply {
        putString("operationId", id); putInt("widgetId", widget); putString("action", action); putDouble("deadlineAt", deadlineAt.toDouble())
      }
      prepareTask(id, HeadlessJsTaskConfig("RemoteMacControlWidgetAction", data, LIFETIME_MS, true))
    } catch (_: Exception) {
      finish(id, false, "Could not start. Open Remote Mac to check pairing and permissions.")
    }
    return START_NOT_STICKY
  }

  private fun prepareTask(id: String, config: HeadlessJsTaskConfig) {
    if (reactContext != null) { startWidgetTask(config); return }
    val host = checkNotNull(reactHost)
    val listener = object : ReactInstanceEventListener {
      override fun onReactContextInitialized(context: ReactContext) {
        main.post {
          host.removeReactInstanceEventListener(this)
          if (initializing === this) initializing = null
          if (!ending && operationId == id && instance === this@ControlWidgetActionService) {
            // This callback runs after onStartCommand's try/catch has returned.
            // React can be torn down again between its notification and this post.
            try { startWidgetTask(config) }
            catch (_: Exception) {
              finish(id, false, "Could not start the background task. Open Remote Mac and check the connection before retrying.")
            }
          }
        }
      }
    }
    initializing = listener; host.addReactInstanceEventListener(listener); host.start()
  }

  private fun startWidgetTask(config: HeadlessJsTaskConfig) {
    val context = checkNotNull(reactContext)
    val tasks = HeadlessJsTaskContext.getInstance(context)
    taskContext = tasks; tasks.addTaskEventListener(this)
    taskId = tasks.startTask(config)
  }

  override fun onHeadlessJsTaskStart(taskId: Int) = Unit

  override fun onHeadlessJsTaskFinish(taskId: Int) {
    if (this.taskId == taskId) operationId?.let {
      finish(it, false, "Outcome uncertain: background task ended without confirmation. No automatic retry was sent.")
    }
  }

  private fun finish(id: String, ok: Boolean, message: String, volume: Double? = null, muted: Boolean? = null,
                     stop: Boolean = true, fromJavaScript: Boolean = false): Boolean {
    if (operationId != id || ending) return false
    ending = true; operationId = null
    deadline?.let(main::removeCallbacks); deadline = null
    initializing?.let { runCatching { reactHost?.removeReactInstanceEventListener(it) } }; initializing = null
    taskContext?.removeTaskEventListener(this)
    taskId?.let { runCatching { taskContext?.finishTask(it) } }; taskId = null; taskContext = null
    runCatching {
      val editor = ControlWidgets.prefs(this).edit().remove("pending_$widgetId")
      if (volume != null && muted != null) editor.putFloat("volume_$widgetId", volume.toFloat()).putBoolean("muted_$widgetId", muted)
        .putLong("confirmed_$widgetId", System.currentTimeMillis())
      editor.putString("status_$widgetId", message.take(240).ifBlank { if (ok) "Mac action confirmed." else "Mac action was not confirmed." }).apply()
    }
    // Launcher or React teardown must not prevent lease/wake-lock cleanup.
    runCatching { ControlWidgets.render(this, widgetId, false) }
    runCatching { ControlWidgets.notifyResult(this, widgetId, message) }
    // Existing native gesture/BLE leases release only an exact matching owner.
    // Keep this compatibility event even if the JS runtime failed or never started.
    runCatching {
      sendBroadcast(Intent("com.remotemac.nfc.BACKGROUND_TASK_ENDED").setPackage(packageName)
        .putExtra("scanId", id).putExtra("fromJavaScript", fromJavaScript))
    }
    listeners.toList().forEach { listener -> runCatching { listener(id) } }
    stopForeground(STOP_FOREGROUND_REMOVE)
    wakeLock?.let { if (it.isHeld) it.release() }; wakeLock = null
    if (stop) stopSelf()
    return true
  }

  override fun onDestroy() {
    operationId?.let { finish(it, false, "Outcome uncertain: widget task stopped. No automatic retry was sent.", stop = false) }
    deadline?.let(main::removeCallbacks); deadline = null
    initializing?.let { runCatching { reactHost?.removeReactInstanceEventListener(it) } }; initializing = null
    ending = true; stopForeground(STOP_FOREGROUND_REMOVE)
    taskContext?.removeTaskEventListener(this); taskContext = null
    wakeLock?.let { if (it.isHeld) it.release() }; wakeLock = null
    if (instance === this) instance = null
    super.onDestroy()
  }

  private fun promote() {
    val manager = getSystemService(NotificationManager::class.java)
    if (Build.VERSION.SDK_INT >= 26) manager.createNotificationChannel(NotificationChannel(CHANNEL, "Mac widget controls", NotificationManager.IMPORTANCE_LOW))
    @Suppress("DEPRECATION")
    val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL) else Notification.Builder(this)
    val notification = builder.setSmallIcon(android.R.drawable.stat_sys_upload).setContentTitle("Remote Mac widget")
      .setContentText("Contacting your paired Mac").setOngoing(true).setCategory(Notification.CATEGORY_SERVICE).build()
    if (Build.VERSION.SDK_INT >= 29) startForeground(7404, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)
    else startForeground(7404, notification)
  }

  companion object {
    private const val LIFETIME_MS = 60_000L
    private const val CHANNEL = "remote_mac_widget_actions"
    private var instance: ControlWidgetActionService? = null
    private val listeners = mutableSetOf<(String) -> Unit>()
    fun activeOperation(): String? = instance?.operationId
    fun isActionActive(id: String): Boolean = instance?.let {
      !it.ending && it.operationId == id && System.currentTimeMillis() < it.deadlineAt
    } ?: false
    fun addListener(listener: (String) -> Unit) { listeners.add(listener) }
    fun removeListener(listener: (String) -> Unit) { listeners.remove(listener) }
    fun notifyTaskEnded(id: String) { listeners.toList().forEach { listener -> runCatching { listener(id) } } }
    fun widgetDeleted(widget: Int, message: String = "Widget removed.") { instance?.let { service -> if (service.widgetId == widget) service.operationId?.let { service.finish(it, false, message) } } }
    fun complete(id: String, outcome: Map<String, Any?>): Boolean {
      if (!outcome.keys.all { it in setOf("ok", "message", "volume", "muted") }) return false
      val ok = outcome["ok"] as? Boolean ?: return false
      val message = outcome["message"] as? String ?: return false
      val volume = (outcome["volume"] as? Number)?.toDouble()
      val muted = outcome["muted"] as? Boolean
      if (outcome.containsKey("volume") || outcome.containsKey("muted")) {
        if (volume == null || !volume.isFinite() || volume !in 0.0..100.0 || muted == null) return false
      }
      return instance?.finish(id, ok, message, volume, muted, fromJavaScript = true) ?: false
    }
  }
}
