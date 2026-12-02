package com.remotemac.widgets

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.view.View
import com.facebook.react.ReactApplication
import com.facebook.react.ReactInstanceEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import com.facebook.react.jstasks.HeadlessJsTaskEventListener
import java.util.UUID

/** A visible native list owns no connection. Each load/run has a separate bounded JS task. */
class LockScreenNfcService : Service(), HeadlessJsTaskEventListener {
  private val main = Handler(Looper.getMainLooper())
  private var host: ControlPanelHost? = null
  private var view: LockScreenNfcView? = null
  private var windowId: String? = null
  private var closing = false
  private var catalog: LockScreenNfcCatalog? = null
  private var operation: LockScreenNfcSession? = null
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
      if (intent.dataString == "remotemac-lock-nfc://close/$windowId") close("NFC controls closed")
      else if (view == null) stopSelfResult(startId)
      return START_NOT_STICKY
    }
    val next = intent?.let { ControlPanelHosts.take(it, "nfc", flags and (START_FLAG_REDELIVERY or START_FLAG_RETRY) != 0) }
    if (next == null) { if (view == null) stopSelfResult(startId); return START_NOT_STICKY }
    try { showHosted(next) } catch (_: Exception) {
      close("Could not open NFC controls"); next.lease.revoke(next.lease.id); next.closed("Could not open NFC controls. Try again.")
    }
    return START_NOT_STICKY
  }
  private fun showHosted(next: ControlPanelHost) {
    check(next.usable())
    check(LockScreenVoiceService.closeActive("NFC controls opened")) { "Could not close Voice controls" }
    check(FloatingDialService.closeActive("NFC controls opened"))
    check(FloatingMouseService.closeActive("NFC controls opened"))
    WidgetDialService.closeActive("NFC controls opened")
    if (view != null) check(close("NFC controls reopened", stop = false))
    check(next.usable())
    host = next; closing = false; catalog = null; windowId = UUID.randomUUID().toString()
    promote()
    val panel = LockScreenNfcView(next.context, { catalogId, selection -> begin("run", selection, catalogId) }, { begin("catalog") })
    panel.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
      override fun onViewAttachedToWindow(v: View) = Unit
      override fun onViewDetachedFromWindow(v: View) { if (!closing && view === v) close("NFC controls detached") }
    })
    view = panel; check(next.attach(panel)); begin("catalog")
  }
  private fun visible() = !closing && view?.isAttachedToWindow == true && host?.usable() == true
  private fun active(id: String) = operation?.active(id, host?.lease?.id, SystemClock.elapsedRealtime(), visible()) == true
  private fun begin(kind: String, selectionId: String? = null, catalogId: String? = null) {
    if (operation != null || !visible()) return
    if (kind == "run" && ControlWidgetVoiceService.activeWidgetId() != null) { view?.setProgress("Voice control is busy. Try again when it finishes."); return }
    val currentHost = host ?: return
    val session = LockScreenNfcSession.create(UUID.randomUUID().toString(), kind, currentHost.lease.id,
      SystemClock.elapsedRealtime(), System.currentTimeMillis(), catalog, catalogId, selectionId) ?: return
    operation = session
    if (kind == "catalog") { catalog = null; view?.setCatalog(null) }
    view?.setBusy(true, selectionId)
    view?.setProgress(if (kind == "catalog") "Loading saved routines…" else "Starting saved actions…")
    try {
      wakeLock = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "RemoteMac:LockScreenNfc").apply {
        setReferenceCounted(false); acquire(session.duration + 1_000)
      }
      deadline = Runnable { finishSession(session.id, false,
        if (kind == "catalog") "Could not load routines in time. Tap Refresh to try again."
        else "NFC actions timed out. Remaining actions were stopped; check the Mac before running again.") }
        .also { main.postDelayed(it, session.duration) }
      val data = Arguments.createMap().apply {
        putString("operationId", session.id); putString("kind", kind)
        putDouble("createdAt", session.createdAt.toDouble()); putDouble("deadlineAt", session.deadlineAt.toDouble())
        session.catalogId?.let { putString("catalogId", it) }; session.selectionId?.let { putString("selectionId", it) }
      }
      prepareTask(session, HeadlessJsTaskConfig("RemoteMacLockScreenNfc", data, session.duration, true))
    } catch (_: Exception) { finishSession(session.id, false, "Could not start NFC controls. Tap Refresh or Run to try again.") }
  }
  private fun prepareTask(session: LockScreenNfcSession, config: HeadlessJsTaskConfig) {
    val react = checkNotNull(reactHost)
    if (react.currentReactContext != null) { startTask(session, config); return }
    val listener = object : ReactInstanceEventListener {
      override fun onReactContextInitialized(context: ReactContext) { main.post {
        runCatching { react.removeReactInstanceEventListener(this) }
        if (initializing !== this || operation !== session || !active(session.id)) return@post
        initializing = null; starting?.let(main::removeCallbacks); starting = null
        try { startTask(session, config) } catch (_: Exception) { finishSession(session.id, false, "Could not start NFC controls. Try again.") }
      } }
    }
    initializing = listener; react.addReactInstanceEventListener(listener)
    val startup = react.start()
    val monitor = object : Runnable {
      override fun run() {
        if (operation !== session || initializing !== listener) return
        if (!active(session.id) || startup.isFaulted() || startup.isCancelled())
          finishSession(session.id, false, "NFC controls could not start or are no longer visible.")
        else main.postDelayed(this, 250)
      }
    }
    starting = monitor; main.post(monitor)
  }
  private fun startTask(session: LockScreenNfcSession, config: HeadlessJsTaskConfig) {
    if (operation !== session || !active(session.id) || taskId != null) return
    val tasks = HeadlessJsTaskContext.getInstance(checkNotNull(reactHost?.currentReactContext))
    taskContext = tasks; tasks.addTaskEventListener(this); taskId = tasks.startTask(config)
  }
  override fun onHeadlessJsTaskStart(taskId: Int) = Unit
  override fun onHeadlessJsTaskFinish(taskId: Int) {
    if (this.taskId == taskId) operation?.let { finishSession(it.id, false, "NFC task ended without a confirmed result. No automatic retry was run.") }
  }
  private fun publish(id: String, catalogId: String, rows: List<Map<String, Any?>>): Boolean {
    val current = operation ?: return false
    val result = current.publish(id, catalogId, rows, host?.lease?.id, SystemClock.elapsedRealtime(), visible()) ?: return false
    view?.setCatalog(result); view?.setBusy(true)
    return true
  }
  private fun updateProgress(id: String, message: String): Boolean {
    if (!active(id) || message.isBlank()) return false
    view?.setProgress(message); return true
  }
  private fun finishSession(id: String, ok: Boolean, message: String, fromJavaScript: Boolean = false): Boolean {
    val session = operation ?: return false
    if (!session.finish(id)) return false
    operation = null
    val acceptedCatalog = session.kind == "catalog" && ok && !closing && visible() && session.publishedCatalog != null
    if (session.kind == "catalog") {
      catalog = if (acceptedCatalog) session.publishedCatalog else null
      view?.setCatalog(catalog)
    }
    try {
      deadline?.let(main::removeCallbacks); deadline = null
      initializing?.let { runCatching { reactHost?.removeReactInstanceEventListener(it) } }; initializing = null
      starting?.let(main::removeCallbacks); starting = null
      runCatching { taskContext?.removeTaskEventListener(this) }
      taskId?.let { runCatching { taskContext?.finishTask(it) } }; taskId = null; taskContext = null
      runCatching { ControlWidgetActionService.notifyTaskEnded(id) }
      runCatching { sendBroadcast(Intent("com.remotemac.nfc.BACKGROUND_TASK_ENDED").setPackage(packageName)
        .putExtra("scanId", id).putExtra("fromJavaScript", fromJavaScript)) }
      view?.setBusy(false)
      view?.setProgress(if (session.kind == "catalog" && ok && !acceptedCatalog) "Could not load saved routines. Tap Refresh to try again."
        else message.take(500).ifBlank { if (ok) "Completed." else "NFC task stopped. Remaining actions were not run." })
    } finally {
      wakeLock?.let { runCatching { if (it.isHeld) it.release() } }; wakeLock = null
    }
    return true
  }
  private fun close(message: String, stop: Boolean = true): Boolean {
    if (closing) return view?.isAttachedToWindow != true
    closing = true
    operation?.let { finishSession(it.id, false, message) }
    catalog = null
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
  private fun promote() {
    if (Build.VERSION.SDK_INT >= 26) getSystemService(NotificationManager::class.java).createNotificationChannel(
      NotificationChannel(CHANNEL, "NFC controls", NotificationManager.IMPORTANCE_LOW))
    val close = Intent(this, LockScreenNfcService::class.java).setAction(CLOSE).setData(Uri.parse("remotemac-lock-nfc://close/$windowId"))
    val pending = PendingIntent.getService(this, 0, close, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    @Suppress("DEPRECATION")
    val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL) else Notification.Builder(this)
    @Suppress("DEPRECATION")
    val notification = builder.setSmallIcon(android.R.drawable.ic_media_play).setContentTitle("Remote Mac NFC controls")
      .setContentText("Run your saved routines. Close to leave controls.").setVisibility(Notification.VISIBILITY_PRIVATE)
      .setOngoing(true).setCategory(Notification.CATEGORY_SERVICE)
      .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Close", pending).build()
    if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)
    else startForeground(NOTIFICATION_ID, notification)
  }
  override fun onDestroy() {
    close("NFC controls closed", stop = false); runCatching { unregisterReceiver(screenOff) }
    if (instance === this) instance = null
    super.onDestroy()
  }
  companion object {
    private const val CLOSE = "com.remotemac.widgets.CLOSE_LOCK_SCREEN_NFC"
    private const val CHANNEL = "remote_mac_lock_screen_nfc"
    private const val NOTIFICATION_ID = 9210
    private var instance: LockScreenNfcService? = null
    internal fun showInActivity(host: ControlPanelHost) = ControlPanelHosts.show(host, LockScreenNfcService::class.java)
    internal fun closeHost(id: String, message: String) = instance?.takeIf { it.host?.lease?.id == id }?.close(message) ?: true
    fun closeActive(message: String = "NFC controls closed"): Boolean {
      ControlPanelHosts.cancelMode("nfc", message)
      return instance?.close(message) ?: true
    }
    fun isActionActive(id: String) = instance?.active(id) == true
    fun publishCatalog(id: String, catalogId: String, rows: List<Map<String, Any?>>) = instance?.publish(id, catalogId, rows) == true
    fun progress(id: String, message: String) = instance?.updateProgress(id, message) == true
    fun complete(id: String, outcome: Map<String, Any?>): Boolean {
      if (outcome["ok"] !is Boolean || outcome["message"] !is String || outcome.keys.any { it !in setOf("ok", "message") }) return false
      val service = instance ?: return false
      if (!service.active(id)) return false
      return service.finishSession(id, outcome["ok"] as Boolean, outcome["message"] as String, true)
    }
  }
}
