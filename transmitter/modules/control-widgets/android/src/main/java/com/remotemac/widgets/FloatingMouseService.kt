package com.remotemac.widgets

import android.app.AppOpsManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.appwidget.AppWidgetManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.content.res.Configuration
import android.graphics.PixelFormat
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.view.WindowInsets
import android.view.WindowManager
import android.widget.Toast
import com.facebook.react.ReactApplication
import com.facebook.react.ReactInstanceEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import com.facebook.react.jstasks.HeadlessJsTaskEventListener
import java.util.UUID
import kotlin.math.roundToInt

/** One persistent transparent window; each connection and wake lock has a separate bounded lifetime. */
class FloatingMouseService : Service(), HeadlessJsTaskEventListener {
  private val main = Handler(Looper.getMainLooper())
  private var root: FloatingMouseView? = null
  private var dial: FloatingMouseView? = null
  private var layout: WindowManager.LayoutParams? = null
  private var bounds: FloatingMouseBounds? = null
  private var widgetId: Int? = null
  private var windowId: String? = null
  private var activityHost: ControlPanelHost? = null
  private var closing = false
  private var operation: FloatingMouseSession? = null
  private var deadline: Runnable? = null
  private var idle: Runnable? = null
  private var cleanup: Runnable? = null
  private var initializing: ReactInstanceEventListener? = null
  private var starting: Runnable? = null
  private var taskContext: HeadlessJsTaskContext? = null
  private var taskId: Int? = null
  private var wakeLock: PowerManager.WakeLock? = null
  private val visibilityRequests = mutableSetOf<String>()
  private val manager get() = getSystemService(WindowManager::class.java)
  private val reactHost get() = (application as? ReactApplication)?.reactHost
  private val screenOff = object : BroadcastReceiver() {
    override fun onReceive(context: Context?, intent: Intent?) {
      if (intent?.action == Intent.ACTION_SCREEN_OFF) {
        if (activityHost != null) close("Screen turned off")
        else operation?.let { finishSession(it.id, "Touch to reconnect") }
      }
    }
  }
  private val permissionChanged = AppOpsManager.OnOpChangedListener { op, pkg ->
    if (op == AppOpsManager.OPSTR_SYSTEM_ALERT_WINDOW && pkg == packageName) main.post {
      if (activityHost == null && !Settings.canDrawOverlays(this)) close("Overlay permission was turned off")
    }
  }

  override fun onCreate() {
    super.onCreate(); instance = this
    getSystemService(AppOpsManager::class.java).startWatchingMode(AppOpsManager.OPSTR_SYSTEM_ALERT_WINDOW, packageName, permissionChanged)
    if (Build.VERSION.SDK_INT >= 33) registerReceiver(screenOff, IntentFilter(Intent.ACTION_SCREEN_OFF), RECEIVER_NOT_EXPORTED)
    else { @Suppress("DEPRECATION") registerReceiver(screenOff, IntentFilter(Intent.ACTION_SCREEN_OFF)) }
  }
  override fun onBind(intent: Intent?): IBinder? = null
  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ControlPanelHosts.SHOW) {
      val host = ControlPanelHosts.take(intent, "mouse", flags and (START_FLAG_REDELIVERY or START_FLAG_RETRY) != 0)
      if (host != null) try { showHosted(host) } catch (_: Exception) {
        close("Could not open controls"); host.lease.revoke(host.lease.id); host.closed("Could not open controls. Try again.")
      }
      else if (root == null && operation == null) stopSelfResult(startId)
      return START_NOT_STICKY
    }
    if (intent?.action == CLOSE) {
      if (intent.dataString == "remotemac-mouse://close/$windowId") close("Mouse closed")
      else if (root == null && operation == null) stopSelfResult(startId)
      return START_NOT_STICKY
    }
    val redelivery = flags and (START_FLAG_REDELIVERY or START_FLAG_RETRY) != 0
    val requestId = intent?.getStringExtra("requestId")
    val request = requestId?.let { requests[it] }
    val apiRequest = request != null && !request.admitted && !redelivery && request.action == intent?.action &&
      intent.dataString == "remotemac-mouse://request/$requestId" && request.allowed()
    val id = intent?.getIntExtra("widgetId", 0) ?: 0
    val widgetRequest = FloatingMouseAdmission.widgetToggle(intent?.action, TOGGLE, id, intent?.dataString,
      id > 0 && runCatching { ControlWidgets.mouseExists(this, id) }.getOrDefault(false), redelivery)
    if (closing || (!apiRequest && !widgetRequest)) {
      requestId?.let { completeRequest(it, false) }
      if (root == null && operation == null) stopSelfResult(startId)
      return START_NOT_STICKY
    }
    if (apiRequest) request!!.admitted = true
    if (intent?.action == TOGGLE && root != null) {
      val hidden = close("Mouse closed")
      requestId?.let { completeRequest(it, hidden) }
      return START_NOT_STICKY
    }
    if (activityHost != null) close("Floating controls opened", stop = false)
    if (!Settings.canDrawOverlays(this)) {
      toast("Open Remote Mac Settings and enable the floating mouse permission.")
      requestId?.let { completeRequest(it, false) }
      if (root == null && operation == null) stopSelfResult(startId)
      return START_NOT_STICKY
    }
    try {
      if (root == null) showWindow(if (widgetRequest) id else request?.widgetId)
      if (requestId != null) {
        visibilityRequests.add(requestId)
        if (isVisible()) completeVisibilityRequests()
      }
    } catch (_: Exception) {
      requestId?.let { completeRequest(it, false) }
      close("Could not show the mouse")
      toast("Could not show the floating mouse. Check its permission in Remote Mac Settings.")
    }
    return START_NOT_STICKY
  }

  private fun dp(value: Int) = (resources.displayMetrics.density * value).roundToInt()
  private fun safeBounds(): FloatingMouseBounds {
    if (Build.VERSION.SDK_INT >= 30) {
      val metrics = manager.currentWindowMetrics
      val insets = metrics.windowInsets.getInsetsIgnoringVisibility(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
      return checkNotNull(FloatingMouseBounds.fit(metrics.bounds.width(), metrics.bounds.height(), insets.left, insets.top,
        insets.right, insets.bottom, dp(340), dp(584), dp(280), dp(424), dp(8)))
    }
    val metrics = resources.displayMetrics
    return checkNotNull(FloatingMouseBounds.fit(metrics.widthPixels, metrics.heightPixels, 0, dp(28), 0, dp(48),
      dp(340), dp(584), dp(280), dp(424), dp(8)))
  }
  private fun showWindow(owner: Int?) {
    check(LockScreenVoiceService.closeActive("Other controls opened")) { "Could not close Voice controls" }
    check(LockScreenNfcService.closeActive("Mouse controls opened")) { "Could not close NFC controls" }
    check(FloatingDialService.closeActive("Mouse controls opened")) { "Could not close the floating disc" }
    WidgetDialService.closeActive("Direct disc connection stopped")
    closing = false; widgetId = owner?.takeIf { it > 0 }; windowId = UUID.randomUUID().toString()
    promote()
    val fit = safeBounds(); bounds = fit
    val preferences = ControlWidgets.prefs(this)
    val view = FloatingMouseView(this, { event -> emitInput(event) }, { touch() }, { dx, dy -> moveBy(dx, dy) }, { close("Mouse closed") })
    view.setStatus("Touch to connect")
    @Suppress("DEPRECATION")
    val params = WindowManager.LayoutParams(fit.width, fit.height,
      if (Build.VERSION.SDK_INT >= 26) WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY else WindowManager.LayoutParams.TYPE_PHONE,
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,
      PixelFormat.TRANSLUCENT).apply {
      gravity = Gravity.TOP or Gravity.LEFT
      if (Build.VERSION.SDK_INT >= 30) { setFitInsetsTypes(0); layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS }
      val fx = preferences.getFloat("floatingMouseX", 1f).takeIf { it.isFinite() }?.coerceIn(0f, 1f) ?: 1f
      val fy = preferences.getFloat("floatingMouseY", 0.3f).takeIf { it.isFinite() }?.coerceIn(0f, 1f) ?: 0.3f
      x = fit.minX + ((fit.maxX - fit.minX) * fx).roundToInt(); y = fit.minY + ((fit.maxY - fit.minY) * fy).roundToInt()
    }
    view.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
      override fun onViewAttachedToWindow(v: View) { redrawIcons(); completeVisibilityRequests() }
      override fun onViewDetachedFromWindow(v: View) { if (!closing && root === v) close("Mouse detached") }
    })
    root = view; dial = view; layout = params
    manager.addView(view, params)
  }
  private fun showHosted(host: ControlPanelHost) {
    check(host.usable())
    check(LockScreenVoiceService.closeActive("Other controls opened")) { "Could not close Voice controls" }
    check(LockScreenNfcService.closeActive("Mouse controls opened"))
    check(FloatingDialService.closeActive("Mouse controls opened"))
    WidgetDialService.closeActive("Direct disc connection stopped")
    if (root != null) check(close("Controls moved to lock screen", stop = false))
    check(host.usable())
    closing = false; widgetId = null; windowId = UUID.randomUUID().toString(); activityHost = host
    promote()
    val view = FloatingMouseView(host.context, { event -> emitInput(event) }, { touch() }, { _, _ -> },
      { close("Mouse closed") }, movable = false)
    view.setStatus(if (operation?.ending == true) "Releasing previous input…" else "Touch to connect")
    view.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
      override fun onViewAttachedToWindow(v: View) = Unit
      override fun onViewDetachedFromWindow(v: View) { if (!closing && root === v) close("Controls detached") }
    })
    root = view; dial = view; layout = null; bounds = null
    check(host.attach(view)); redrawIcons()
  }
  private fun surfaceVisible() = !closing && root?.isAttachedToWindow == true &&
    (activityHost?.usable() ?: Settings.canDrawOverlays(this))
  private fun moveBy(dx: Float, dy: Float) {
    if (closing || !isVisible() || !dx.isFinite() || !dy.isFinite()) return
    val panel = root ?: return; val params = layout ?: return
    bounds?.clamp(params.x + dx.roundToInt(), params.y + dy.roundToInt())?.let {
      params.x = it.first; params.y = it.second
      runCatching { manager.updateViewLayout(panel, params); savePosition() }.onFailure { close("Could not move Mouse controls") }
    }
  }

  private fun savePosition() {
    val fit = bounds ?: return; val params = layout ?: return
    ControlWidgets.prefs(this).edit()
      .putFloat("floatingMouseX", if (fit.maxX == fit.minX) 0f else (params.x - fit.minX).toFloat() / (fit.maxX - fit.minX))
      .putFloat("floatingMouseY", if (fit.maxY == fit.minY) 0f else (params.y - fit.minY).toFloat() / (fit.maxY - fit.minY)).apply()
  }

  private fun touch() {
    if (closing || !surfaceVisible()) return
    if (!getSystemService(PowerManager::class.java).isInteractive) return
    operation?.takeUnless { it.active(SystemClock.elapsedRealtime()) || it.ending }?.let { finishSession(it.id, "Touch to reconnect") }
    if (operation == null) beginSession() else touchExisting()
  }
  private fun touchExisting() { operation?.let { if (it.touch(SystemClock.elapsedRealtime())) scheduleIdle(it) } }
  private fun beginSession() {
    if (operation != null || closing || !surfaceVisible()) return
    if (ControlWidgetVoiceService.activeWidgetId() != null) { dial?.setStatus("Voice control is busy"); return }
    WidgetDialService.closeActive("Direct disc connection stopped")
    val session = FloatingMouseSession(UUID.randomUUID().toString(), SystemClock.elapsedRealtime(), System.currentTimeMillis())
    operation = session; dial?.setReady(false); dial?.setStatus("Connecting…")
    try {
      wakeLock = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "RemoteMac:FloatingMouse").apply {
        setReferenceCounted(false); acquire(89_000)
      }
      deadline = Runnable { finishSession(session.id, "Touch to reconnect") }.also { main.postDelayed(it, FloatingMouseSession.MAX_DURATION_MS) }
      val data = Arguments.createMap().apply { putString("operationId", session.id); putDouble("deadlineAt", session.deadlineAt.toDouble()) }
      prepareTask(session, HeadlessJsTaskConfig("RemoteMacMouseOverlaySession", data, FloatingMouseSession.MAX_DURATION_MS, true))
    } catch (_: Exception) { finishSession(session.id, "Could not connect. Touch to retry") }
  }
  private fun scheduleIdle(session: FloatingMouseSession) {
    idle?.let(main::removeCallbacks); idle = null
    if (session.ready) idle = Runnable { finishSession(session.id, "Touch to reconnect") }.also { main.postDelayed(it, FloatingMouseSession.IDLE_MS) }
  }
  private fun emitInput(input: Map<String, Any>): Boolean {
    val session = operation ?: return false
    val release = input["kind"] == "up" || input["kind"] == "cancel"
    if (listeners.isEmpty() || (!release && (closing || !surfaceVisible() ||
      !getSystemService(PowerManager::class.java).isInteractive))) return false
    val event = session.event(input, SystemClock.elapsedRealtime(), System.currentTimeMillis()) ?: return false
    var delivered = false
    listeners.toList().forEach { listener -> runCatching { listener(event); delivered = true } }
    if (delivered && !release) scheduleIdle(session)
    return delivered
  }

  private fun ready(id: String, value: Boolean, message: String): Boolean {
    val session = operation ?: return false
    if (closing || !surfaceVisible() || !session.setReady(id, value, SystemClock.elapsedRealtime())) return false
    if (!value) dial?.cancelInput()
    dial?.setReady(value); dial?.setStatus(message.take(160)); scheduleIdle(session)
    return true
  }
  private fun prepareTask(session: FloatingMouseSession, config: HeadlessJsTaskConfig) {
    val host = checkNotNull(reactHost)
    if (host.currentReactContext != null) { startTask(session, config); return }
    val listener = object : ReactInstanceEventListener {
      override fun onReactContextInitialized(context: ReactContext) { main.post {
        runCatching { host.removeReactInstanceEventListener(this) }
        if (initializing !== this || operation !== session || closing) return@post
        initializing = null
        starting?.let(main::removeCallbacks); starting = null
        if (operation === session && !closing) try { startTask(session, config) }
        catch (_: Exception) { finishSession(session.id, "Could not connect. Touch to retry") }
      } }
    }
    initializing = listener; host.addReactInstanceEventListener(listener)
    val startup = host.start()
    val monitor = object : Runnable {
      override fun run() {
        if (operation !== session || closing || initializing !== listener) return
        if (startup.isFaulted() || startup.isCancelled()) finishSession(session.id, "Could not connect. Touch to retry")
        else main.postDelayed(this, 250)
      }
    }
    starting = monitor; main.post(monitor)
  }
  private fun startTask(session: FloatingMouseSession, config: HeadlessJsTaskConfig) {
    if (operation !== session || !session.active(SystemClock.elapsedRealtime()) || closing || !surfaceVisible() || taskId != null) return
    val tasks = HeadlessJsTaskContext.getInstance(checkNotNull(reactHost?.currentReactContext))
    taskContext = tasks; tasks.addTaskEventListener(this); taskId = tasks.startTask(config)
  }
  override fun onHeadlessJsTaskStart(taskId: Int) = Unit
  override fun onHeadlessJsTaskFinish(taskId: Int) {
    if (this.taskId == taskId) operation?.let { finishSession(it.id, "Touch to reconnect") }
  }
  /** First stop input and tell JS to release held buttons. Keep its exact lease alive during cleanup. */
  private fun finishSession(id: String, message: String, fromJavaScript: Boolean = false): Boolean {
    val session = operation ?: return false
    if (session.id != id || session.ended) return false
    if (session.beginEnding(id, SystemClock.elapsedRealtime())) {
      deadline?.let(main::removeCallbacks); deadline = null; idle?.let(main::removeCallbacks); idle = null
      cleanup = Runnable { finalizeSession(id, false) }.also {
        main.postDelayed(it, session.cleanupRemaining(SystemClock.elapsedRealtime()))
      }
      // beginEnding precedes these callbacks: up/cancel remain allowed, positive input does not.
      runCatching { dial?.cancelInput() }; runCatching { dial?.setReady(false) }
      runCatching { dial?.setStatus(message.take(160).ifBlank { "Touch to reconnect" }) }
      initializing?.let { runCatching { reactHost?.removeReactInstanceEventListener(it) } }; initializing = null
      starting?.let(main::removeCallbacks); starting = null
      runCatching { ControlWidgetActionService.notifyTaskEnded(id) }
    }
    if (fromJavaScript) finalizeSession(id, true)
    return true
  }
  /** Native ownership is released after JS confirms cleanup, or after the non-renewable 8s grace. */
  private fun finalizeSession(id: String, fromJavaScript: Boolean): Boolean {
    val session = operation ?: return false
    if (!session.finish(id)) return false
    operation = null
    try {
      cleanup?.let(main::removeCallbacks); cleanup = null
      runCatching { taskContext?.removeTaskEventListener(this) }
      taskId?.let { runCatching { taskContext?.finishTask(it) } }; taskId = null; taskContext = null
      runCatching { sendBroadcast(Intent("com.remotemac.nfc.BACKGROUND_TASK_ENDED").setPackage(packageName)
        .putExtra("scanId", id).putExtra("fromJavaScript", fromJavaScript)) }
    } finally {
      wakeLock?.let { runCatching { if (it.isHeld) it.release() } }; wakeLock = null
      if (root == null) { runCatching { stopForeground(STOP_FOREGROUND_REMOVE) }; stopSelf() }
    }
    return true
  }

  private fun close(message: String, stop: Boolean = true): Boolean {
    if (closing) return root?.isAttachedToWindow != true
    closing = true
    operation?.let { finishSession(it.id, message) }
    val panel = root
    val host = activityHost
    host?.lease?.revoke(host.lease.id)
    panel?.let { runCatching { if (host != null) host.detach(it) else manager.removeViewImmediate(it) } }
    if (panel?.isAttachedToWindow == true) { closing = false; dial?.setStatus("Could not close. Try again"); return false }
    root = null; dial = null; layout = null; bounds = null; widgetId = null; windowId = null; activityHost = null
    visibilityRequests.toList().forEach { completeRequest(it, false) }; visibilityRequests.clear()
    redrawIcons()
    if (operation == null) {
      runCatching { stopForeground(STOP_FOREGROUND_REMOVE) }
      if (stop) stopSelf()
    }
    host?.closed(message)
    return true
  }
  private fun completeVisibilityRequests() {
    visibilityRequests.toList().forEach { id ->
      val request = requests[id]
      if (request == null) visibilityRequests.remove(id)
      else if (request.allowed() && isVisible()) { visibilityRequests.remove(id); completeRequest(id, true) }
      else if (!request.allowed()) { visibilityRequests.remove(id); completeRequest(id, false); close("Mouse request canceled") }
    }
  }
  private fun redrawIcons() {
    runCatching { AppWidgetManager.getInstance(this).getAppWidgetIds(ControlWidgets.mouseComponent(this)) }.getOrDefault(IntArray(0))
      .forEach { id -> runCatching { ControlWidgets.renderMouse(this, id) } }
  }
  private fun promote() {
    if (Build.VERSION.SDK_INT >= 26) getSystemService(NotificationManager::class.java)
      .createNotificationChannel(NotificationChannel(CHANNEL, "Floating Mouse", NotificationManager.IMPORTANCE_LOW))
    val close = Intent(this, FloatingMouseService::class.java).setAction(CLOSE).setData(Uri.parse("remotemac-mouse://close/$windowId"))
    val pending = PendingIntent.getService(this, 0, close, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    @Suppress("DEPRECATION")
    val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL) else Notification.Builder(this)
    @Suppress("DEPRECATION")
    val notification = builder.setSmallIcon(android.R.drawable.ic_media_play).setContentTitle("Remote Mac Mouse controls")
      .setContentText("Touch the trackpad to connect. Use × to close.").setOngoing(true).setCategory(Notification.CATEGORY_SERVICE)
      .setVisibility(Notification.VISIBILITY_PRIVATE).addAction(android.R.drawable.ic_menu_close_clear_cancel, "Close", pending).build()
    if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)
    else startForeground(NOTIFICATION_ID, notification)
  }
  private fun toast(message: String) { runCatching { Toast.makeText(this, message, Toast.LENGTH_LONG).show() } }
  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    val panel = root ?: return; val params = layout ?: return
    dial?.cancelInput(); dial?.setReady(false)
    try {
      val old = bounds; val fit = safeBounds(); bounds = fit
      val fx = if (old == null || old.maxX == old.minX) 1f else (params.x - old.minX).toFloat() / (old.maxX - old.minX)
      val fy = if (old == null || old.maxY == old.minY) 0.3f else (params.y - old.minY).toFloat() / (old.maxY - old.minY)
      params.width = fit.width; params.height = fit.height
      params.x = fit.minX + ((fit.maxX - fit.minX) * fx.coerceIn(0f, 1f)).roundToInt()
      params.y = fit.minY + ((fit.maxY - fit.minY) * fy.coerceIn(0f, 1f)).roundToInt()
      manager.updateViewLayout(panel, params); savePosition()
      dial?.setReady(operation?.let { it.ready && it.active(SystemClock.elapsedRealtime()) } == true)
    } catch (_: Exception) { close("Display changed. Reopen Mouse controls") }
  }

  override fun onDestroy() {
    close("Mouse closed", stop = false)
    operation?.let { finalizeSession(it.id, false) }
    runCatching { getSystemService(AppOpsManager::class.java).stopWatchingMode(permissionChanged) }
    runCatching { unregisterReceiver(screenOff) }
    if (instance === this) instance = null
    super.onDestroy()
  }

  companion object {
    const val TOGGLE = "com.remotemac.widgets.FLOATING_MOUSE_TOGGLE"
    private const val SHOW = "com.remotemac.widgets.FLOATING_MOUSE_SHOW"
    private const val CLOSE = "com.remotemac.widgets.FLOATING_MOUSE_CLOSE"
    private const val CHANNEL = "remote_mac_floating_mouse"
    private const val NOTIFICATION_ID = 9208
    private var instance: FloatingMouseService? = null
    private val listeners = mutableSetOf<(Map<String, Any>) -> Unit>()
    private val requestHandler = Handler(Looper.getMainLooper())
    private class Request(val action: String, val widgetId: Int?, val guard: () -> Boolean, val callback: (Boolean) -> Unit) {
      var admitted = false
      fun allowed() = runCatching(guard).getOrDefault(false)
    }
    private val requests = mutableMapOf<String, Request>()
    private fun completeRequest(id: String, success: Boolean) { requests.remove(id)?.let { runCatching { it.callback(success) } } }
    private fun request(context: Context, action: String, widgetId: Int?, allowed: () -> Boolean, callback: (Boolean) -> Unit) {
      if (!runCatching(allowed).getOrDefault(false) || !Settings.canDrawOverlays(context) || requests.size >= 8 ||
        (widgetId != null && !ControlWidgets.mouseExists(context, widgetId))) { callback(false); return }
      val id = UUID.randomUUID().toString()
      requests[id] = Request(action, widgetId, allowed, callback)
      val intent = Intent(context, FloatingMouseService::class.java).setAction(action)
        .setData(Uri.parse("remotemac-mouse://request/$id")).putExtra("requestId", id)
      requestHandler.postDelayed({
        if (requests.containsKey(id)) {
          completeRequest(id, false)
          instance?.let { service -> service.visibilityRequests.remove(id)
            if (service.activityHost == null && !isVisible()) service.close("Mouse request expired") }
        }
      }, 3_000)
      try { if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent) else context.startService(intent) }
      catch (_: Exception) { completeRequest(id, false) }
    }
    fun show(context: Context, widgetId: Int? = null, allowed: () -> Boolean = { true }, callback: (Boolean) -> Unit = {}) =
      request(context, SHOW, widgetId, allowed, callback)
    fun toggle(context: Context, widgetId: Int? = null, allowed: () -> Boolean = { true }, callback: (Boolean) -> Unit = {}) =
      request(context, TOGGLE, widgetId, allowed, callback)
    internal fun showInActivity(host: ControlPanelHost) = ControlPanelHosts.show(host, FloatingMouseService::class.java)
    internal fun closeHost(id: String, message: String) = instance?.takeIf { it.activityHost?.lease?.id == id }?.close(message) ?: true
    fun isVisible() = instance?.let { it.activityHost == null && it.surfaceVisible() } == true
    fun activeWidgetId(): Int? = instance?.widgetId
    fun addListener(listener: (Map<String, Any>) -> Unit) { listeners.add(listener) }
    fun removeListener(listener: (Map<String, Any>) -> Unit) { listeners.remove(listener) }
    fun isActionActive(id: String) = instance?.let { service -> service.operation?.let {
      it.id == id && it.active(SystemClock.elapsedRealtime()) && service.surfaceVisible()
    } == true } == true
    fun setReady(id: String, ready: Boolean, message: String) = instance?.ready(id, ready, message) == true
    fun complete(id: String, outcome: Map<String, Any?>): Boolean {
      if (outcome["ok"] !is Boolean || outcome["message"] !is String || outcome.keys.any { it !in setOf("ok", "message") }) return false
      return instance?.finishSession(id, outcome["message"] as String, fromJavaScript = true) == true
    }
    fun closeActive(message: String = "Mouse closed"): Boolean {
      ControlPanelHosts.cancelMode("mouse", message)
      requests.keys.toList().forEach { completeRequest(it, false) }
      return instance?.close(message) ?: true
    }
    fun widgetDeleted(id: Int, message: String = "Mouse widget removed") {
      ControlPanelHosts.cancelMode("mouse", message)
      instance?.takeIf { it.widgetId == id || it.activityHost != null }?.close(message)
    }
  }
}
