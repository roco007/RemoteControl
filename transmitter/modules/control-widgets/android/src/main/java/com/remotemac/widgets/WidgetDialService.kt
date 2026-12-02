package com.remotemac.widgets

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.widget.Toast
import com.facebook.react.ReactApplication
import com.facebook.react.ReactInstanceEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import com.facebook.react.jstasks.HeadlessJsTaskEventListener
import java.util.UUID

data class WidgetDialDocument(val ready: Boolean, val operationId: String?, val generation: String, val pendingIntent: PendingIntent)

/** Bounded connection for the launcher's own touch surface. This service creates no window or Activity. */
class WidgetDialService : Service(), HeadlessJsTaskEventListener {
  private val main = Handler(Looper.getMainLooper())
  private var operation: WidgetDialSession? = null
  private var deadline: Runnable? = null
  private var idle: Runnable? = null
  private var initializing: ReactInstanceEventListener? = null
  private var starting: Runnable? = null
  private var taskContext: HeadlessJsTaskContext? = null
  private var taskId: Int? = null
  private var wakeLock: PowerManager.WakeLock? = null
  private var ending = false
  private val reactHost get() = (application as? ReactApplication)?.reactHost

  override fun onCreate() { super.onCreate(); instance = this }
  override fun onBind(intent: Intent?): IBinder? = null
  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val current = operation
    // A launcher may retain a pre-update Remote Compose document until its next redraw.
    // Retire that PendingIntent instead of reviving a second, launcher-owned touch session.
    if (intent?.action == INPUT) {
      current?.let { finish(it.id, "Use the Sound and Light icon to show the floating disc.", render = false) }
      WidgetDialIdentity.parse(intent.dataString)?.widgetId?.let { id ->
        runCatching { invalidateDocument(this, id) }
        runCatching { ControlWidgets.render(this, id, false) }
      }
      stopSelfResult(startId)
      return START_NOT_STICKY
    }
    if (intent?.action == CLOSE) {
      if (current != null && intent.dataString == "remotemac-widget://dial-close/${current.id}") finish(current.id, "Disc disconnected.")
      else if (current == null) stopSelfResult(startId)
      return START_NOT_STICKY
    }
    if (ending || intent?.action != INPUT || flags and (START_FLAG_REDELIVERY or START_FLAG_RETRY) != 0) {
      if (current == null) stopSelfResult(startId)
      return START_NOT_STICKY
    }
    if (current != null && !current.active(SystemClock.elapsedRealtime())) {
      finish(current.id, "Disc session ended. Touch the widget to reconnect."); return START_NOT_STICKY
    }
    val identity = WidgetDialIdentity.parse(intent.dataString)
    if (identity == null || !ControlWidgets.exists(this, identity.widgetId, false) ||
      ControlWidgets.prefs(this).getString("dialMode", "auto") == "tap" ||
      ControlWidgets.prefs(this).getBoolean("dialTapOnly_${identity.widgetId}", false) ||
      identity.control != control(this, identity.widgetId) ||
      !documents.matches(identity, ControlWidgets.prefs(this).getString(key(identity.widgetId), null), current?.id, current?.widgetId)) {
      // A document tied to a dead process cannot resurrect its connection or its queued stroke.
      if (current == null) {
        if (identity?.operationId != null && ControlWidgets.exists(this, identity.widgetId, false))
          runCatching { ControlWidgets.render(this, identity.widgetId, false) }
        stopSelfResult(startId)
      }
      return START_NOT_STICKY
    }
    val policy = policies.getOrPut(identity.uri()) { WidgetDialInputPolicy() }
    val raw = runCatching { intent.getStringExtra("remotecompose_metadata") }.getOrNull()
    val input = policy.accept(raw, System.currentTimeMillis(), current?.ready == true, current == null)
    if (input == null) { if (current == null) stopSelfResult(startId); return START_NOT_STICKY }
    if (input.toggle) {
      ControlWidgets.prefs(this).edit().putBoolean("light_${identity.widgetId}", identity.control == "volume").apply()
      if (current?.touch(SystemClock.elapsedRealtime()) == true) scheduleIdle(current)
      runCatching { ControlWidgets.render(this, identity.widgetId, false) }
      if (current == null) stopSelfResult(startId)
      return START_NOT_STICKY
    }
    if (current == null) {
      if (input.start) begin(identity.widgetId) else stopSelfResult(startId)
    } else if (current.ready) {
      if (input.steps != 0) emitAdjustment(current, identity.control, input.steps, input.createdAt)
      else if (current.touch(SystemClock.elapsedRealtime())) scheduleIdle(current)
    }
    return START_NOT_STICKY
  }

  private fun begin(widgetId: Int) {
    val next = WidgetDialSession(UUID.randomUUID().toString(), widgetId, SystemClock.elapsedRealtime(), System.currentTimeMillis())
    operation = next
    try {
      promote(next)
      // RN's shared headless wake lock can be released by another finishing service.
      wakeLock = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "RemoteMac:WidgetDial").apply {
        setReferenceCounted(false); acquire(85_000)
      }
      deadline = Runnable { finish(next.id, "Disc session ended. Touch the widget to reconnect.") }
        .also { main.postDelayed(it, WidgetDialSession.MAX_DURATION_MS) }
      // This rotates the document immediately, discarding the stroke that requested connection.
      ControlWidgets.render(this, widgetId, false)
      if (operation !== next || ending) return
      val data = Arguments.createMap().apply { putString("operationId", next.id); putDouble("deadlineAt", next.deadlineAt.toDouble()) }
      prepareTask(next, HeadlessJsTaskConfig("RemoteMacDialOverlaySession", data, WidgetDialSession.MAX_DURATION_MS, true))
    } catch (_: Exception) { finish(next.id, "Could not connect the disc. Touch the widget to try again.") }
  }
  private fun scheduleIdle(session: WidgetDialSession) {
    idle?.let(main::removeCallbacks); idle = null
    if (session.ready) idle = Runnable { finish(session.id, "Disc disconnected after 30 seconds without input.") }
      .also { main.postDelayed(it, WidgetDialSession.IDLE_MS) }
  }
  private fun emitAdjustment(session: WidgetDialSession, control: String, steps: Int, createdAt: Long): Boolean {
    if (operation !== session || ending || listeners.isEmpty() || System.currentTimeMillis() - createdAt !in -50L..250L) return false
    val event = session.adjustment(control, steps, SystemClock.elapsedRealtime(), createdAt) ?: return false
    val payload = mapOf("operationId" to event.operationId, "sequence" to event.sequence, "createdAt" to event.createdAt,
      "control" to event.control, "steps" to event.steps)
    // Emit immediately, once. Missing/busy JS drops motion instead of replaying it later.
    var delivered = false
    listeners.toList().forEach { listener -> runCatching { listener(payload); delivered = true } }
    if (delivered) scheduleIdle(session)
    return delivered
  }
  private fun ready(id: String, value: Boolean, message: String): Boolean {
    val session = operation ?: return false
    if (ending || !session.setReady(id, value, SystemClock.elapsedRealtime())) return false
    runCatching { ControlWidgets.prefs(this).edit().putString("status_${session.widgetId}", message.take(160)).apply() }
    // A new document cannot inherit the previous document's unfinished gesture.
    runCatching { ControlWidgets.render(this, session.widgetId, false) }
    if (operation !== session || ending) return false
    scheduleIdle(session)
    return true
  }
  private fun prepareTask(session: WidgetDialSession, config: HeadlessJsTaskConfig) {
    val host = checkNotNull(reactHost)
    if (host.currentReactContext != null) { startTask(session, config); return }
    val listener = object : ReactInstanceEventListener {
      override fun onReactContextInitialized(context: ReactContext) { main.post {
        runCatching { host.removeReactInstanceEventListener(this) }; if (initializing === this) initializing = null
        starting?.let(main::removeCallbacks); starting = null
        if (operation === session && !ending) try { startTask(session, config) }
        catch (_: Exception) { finish(session.id, "Could not connect the disc. Touch the widget to try again.") }
      } }
    }
    initializing = listener; host.addReactInstanceEventListener(listener)
    val startup = host.start()
    val monitor = object : Runnable {
      override fun run() {
        if (operation !== session || ending || initializing !== listener) return
        if (startup.isFaulted() || startup.isCancelled()) finish(session.id, "Could not start the disc connection. Touch the widget to try again.")
        else main.postDelayed(this, 250)
      }
    }
    starting = monitor; main.post(monitor)
  }
  private fun startTask(session: WidgetDialSession, config: HeadlessJsTaskConfig) {
    if (operation !== session || !session.active(SystemClock.elapsedRealtime()) || ending || taskId != null) return
    val tasks = HeadlessJsTaskContext.getInstance(checkNotNull(reactHost?.currentReactContext))
    taskContext = tasks; tasks.addTaskEventListener(this); taskId = tasks.startTask(config)
  }
  override fun onHeadlessJsTaskStart(taskId: Int) = Unit
  override fun onHeadlessJsTaskFinish(taskId: Int) {
    if (this.taskId == taskId) operation?.let { finish(it.id, "Disc session ended. Touch the widget to reconnect.") }
  }
  private fun finish(id: String, message: String, stop: Boolean = true, fromJavaScript: Boolean = false, render: Boolean = true): Boolean {
    val session = operation ?: return false
    if (ending || !session.finish(id)) return false
    // Invalidate native admission before emitting cancellation or finishing queued JS.
    ending = true; operation = null
    try {
      runCatching { removeDocument(this, session.widgetId) }
      deadline?.let(main::removeCallbacks); deadline = null; idle?.let(main::removeCallbacks); idle = null
      initializing?.let { runCatching { reactHost?.removeReactInstanceEventListener(it) } }; initializing = null
      starting?.let(main::removeCallbacks); starting = null
      runCatching { taskContext?.removeTaskEventListener(this) }
      taskId?.let { runCatching { taskContext?.finishTask(it) } }; taskId = null; taskContext = null
      runCatching { sendBroadcast(Intent("com.remotemac.nfc.BACKGROUND_TASK_ENDED").setPackage(packageName)
        .putExtra("scanId", id).putExtra("fromJavaScript", fromJavaScript)) }
      runCatching { ControlWidgetActionService.notifyTaskEnded(id) }
      runCatching { ControlWidgets.prefs(this).edit().putString("status_${session.widgetId}", message.take(160)).apply() }
      if (render) runCatching { ControlWidgets.render(this, session.widgetId, false) }
      runCatching { Toast.makeText(this, message.take(240).ifBlank { "Disc disconnected." }, Toast.LENGTH_LONG).show() }
    } finally {
      runCatching { stopForeground(STOP_FOREGROUND_REMOVE) }
      wakeLock?.let { runCatching { if (it.isHeld) it.release() } }; wakeLock = null
      if (stop) stopSelf()
    }
    return true
  }
  private fun promote(session: WidgetDialSession) {
    val notifications = getSystemService(NotificationManager::class.java)
    if (Build.VERSION.SDK_INT >= 26) notifications.createNotificationChannel(NotificationChannel(CHANNEL, "Widget Sound & Light", NotificationManager.IMPORTANCE_LOW))
    val close = Intent(this, WidgetDialService::class.java).setAction(CLOSE).setData(Uri.parse("remotemac-widget://dial-close/${session.id}"))
    val pending = PendingIntent.getService(this, 0, close, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    @Suppress("DEPRECATION")
    val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL) else Notification.Builder(this)
    @Suppress("DEPRECATION")
    val notification = builder.setSmallIcon(android.R.drawable.ic_media_play).setContentTitle("Remote Mac widget disc")
      .setContentText("Use the disc on your home screen. Disconnect when finished.").setOngoing(true)
      .setCategory(Notification.CATEGORY_SERVICE).setVisibility(Notification.VISIBILITY_PRIVATE)
      .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Disconnect", pending).build()
    if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)
    else startForeground(NOTIFICATION_ID, notification)
  }
  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    operation?.let { runCatching { ControlWidgets.render(this, it.widgetId, false) } }
  }
  override fun onDestroy() {
    operation?.let { finish(it.id, "Disc disconnected.", stop = false) }
    if (instance === this) instance = null
    super.onDestroy()
  }

  companion object {
    const val INPUT = "com.remotemac.widgets.DIAL_INPUT"
    private const val CLOSE = "com.remotemac.widgets.DIAL_CLOSE"
    private const val CHANNEL = "remote_mac_widget_dial"
    private const val NOTIFICATION_ID = 9206
    private var instance: WidgetDialService? = null
    private val listeners = mutableSetOf<(Map<String, Any>) -> Unit>()
    private val policies = mutableMapOf<String, WidgetDialInputPolicy>()
    private val documents = WidgetDialDocumentRegistry()
    private fun key(widgetId: Int) = "dial_document_$widgetId"
    private fun control(context: Context, widgetId: Int) = if (ControlWidgets.prefs(context).getBoolean("light_$widgetId", false)) "brightness" else "volume"
    private fun callback(context: Context, uri: String, flags: Int): PendingIntent? {
      val intent = Intent(context, WidgetDialService::class.java).setAction(INPUT).setData(Uri.parse(uri))
      return if (Build.VERSION.SDK_INT >= 26) PendingIntent.getForegroundService(context, 0, intent, flags)
      else PendingIntent.getService(context, 0, intent, flags)
    }
    private fun removeDocument(context: Context, widgetId: Int) {
      documents.revoke(widgetId)
      runCatching {
        val prefs = ControlWidgets.prefs(context)
        prefs.getString(key(widgetId), null)?.let { uri ->
          policies.remove(uri)
          runCatching { callback(context, uri, PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_MUTABLE)?.cancel() }
        }
        prefs.edit().remove(key(widgetId)).commit()
      }
    }
    /** Every redraw revokes its predecessor, including a stroke already in the host's event queue. */
    fun document(context: Context, widgetId: Int, control: String): WidgetDialDocument {
      require(control in setOf("volume", "brightness") && ControlWidgets.exists(context, widgetId, false))
      removeDocument(context, widgetId)
      val session = instance?.operation?.takeIf { it.widgetId == widgetId && it.active(SystemClock.elapsedRealtime()) }
      val identity = WidgetDialIdentity(widgetId, UUID.randomUUID().toString(), session?.id, control)
      val pending = checkNotNull(callback(context, identity.uri(), PendingIntent.FLAG_CANCEL_CURRENT or PendingIntent.FLAG_MUTABLE))
      check(ControlWidgets.prefs(context).edit().putString(key(widgetId), identity.uri()).commit())
      documents.register(identity)
      policies[identity.uri()] = WidgetDialInputPolicy()
      return WidgetDialDocument(session?.ready == true, session?.id, identity.generation, pending)
    }
    fun invalidateDocument(context: Context, widgetId: Int) {
      removeDocument(context, widgetId)
      instance?.let { service -> service.operation?.takeIf { it.widgetId == widgetId }?.let {
        // Called during renderer fallback: do not recursively render the failed document.
        service.finish(it.id, "Disc switched to tap controls.", render = false)
      } }
    }
    fun addListener(listener: (Map<String, Any>) -> Unit) { listeners.add(listener) }
    fun removeListener(listener: (Map<String, Any>) -> Unit) { listeners.remove(listener) }
    fun isActionActive(id: String) = instance?.operation?.let { it.id == id && it.active(SystemClock.elapsedRealtime()) } == true
    fun activeWidgetId(): Int? = instance?.operation?.widgetId
    fun operationId(widgetId: Int): String? = instance?.operation?.takeIf { it.widgetId == widgetId && it.active(SystemClock.elapsedRealtime()) }?.id
    fun state(widgetId: Int): String = instance?.operation?.takeIf { it.widgetId == widgetId && it.active(SystemClock.elapsedRealtime()) }
      ?.let { if (it.ready) "ready" else "connecting" } ?: "idle"
    fun setReady(id: String, value: Boolean, message: String) = instance?.ready(id, value, message) == true
    fun complete(id: String, outcome: Map<String, Any?>): Boolean {
      if (outcome["ok"] !is Boolean || outcome["message"] !is String || outcome.keys.any { it !in setOf("ok", "message") }) return false
      return instance?.finish(id, outcome["message"] as String, fromJavaScript = true) == true
    }
    fun closeActive(message: String = "Disc disconnected.") { instance?.let { service -> service.operation?.let { service.finish(it.id, message) } } }
    fun widgetDeleted(id: Int, message: String = "Disc widget removed.") { instance?.let { service -> service.operation?.takeIf { it.widgetId == id }?.let { service.finish(it.id, message, render = false) } } }
  }
}
