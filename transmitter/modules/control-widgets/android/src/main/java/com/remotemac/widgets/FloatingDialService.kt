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
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowInsets
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.TextView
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
class FloatingDialService : Service(), HeadlessJsTaskEventListener {
  private val main = Handler(Looper.getMainLooper())
  private var root: FrameLayout? = null
  private var dial: FloatingDialView? = null
  private var layout: WindowManager.LayoutParams? = null
  private var bounds: FloatingDialBounds? = null
  private var widgetId: Int? = null
  private var windowId: String? = null
  private var activityHost: ControlPanelHost? = null
  private var closing = false
  private var movingWindow = false
  private var operation: FloatingDialSession? = null
  private var deadline: Runnable? = null
  private var idle: Runnable? = null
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
      val host = ControlPanelHosts.take(intent, "soundLight", flags and (START_FLAG_REDELIVERY or START_FLAG_RETRY) != 0)
      if (host != null) try { showHosted(host) } catch (_: Exception) {
        close("Could not open controls"); host.lease.revoke(host.lease.id); host.closed("Could not open controls. Try again.")
      }
      else if (root == null) stopSelfResult(startId)
      return START_NOT_STICKY
    }
    if (intent?.action == CLOSE) {
      if (intent.dataString == "remotemac-floating://close/$windowId") close("Disc closed")
      else if (root == null) stopSelfResult(startId)
      return START_NOT_STICKY
    }
    val redelivery = flags and (START_FLAG_REDELIVERY or START_FLAG_RETRY) != 0
    val requestId = intent?.getStringExtra("requestId")
    val request = requestId?.let { requests[it] }
    val apiRequest = request != null && !request.admitted && !redelivery && request.action == intent?.action &&
      intent.dataString == "remotemac-floating://request/$requestId" && request.allowed()
    val id = intent?.getIntExtra("widgetId", 0) ?: 0
    val widgetRequest = FloatingDialAdmission.widgetToggle(intent?.action, TOGGLE, id, intent?.dataString,
      id > 0 && runCatching { ControlWidgets.exists(this, id, false) }.getOrDefault(false), redelivery)
    if (closing || (!apiRequest && !widgetRequest)) {
      requestId?.let { completeRequest(it, false) }
      if (root == null) stopSelfResult(startId)
      return START_NOT_STICKY
    }
    if (apiRequest) request!!.admitted = true
    if (intent?.action == TOGGLE && root != null) {
      val hidden = close("Disc closed")
      requestId?.let { completeRequest(it, hidden) }
      return START_NOT_STICKY
    }
    if (activityHost != null) close("Floating controls opened", stop = false)
    if (!Settings.canDrawOverlays(this)) {
      toast("Open Remote Mac Settings and enable the floating disc permission.")
      requestId?.let { completeRequest(it, false) }
      if (root == null) stopSelfResult(startId)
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
      close("Could not show the disc")
      toast("Could not show the floating disc. Check its permission in Remote Mac Settings.")
    }
    return START_NOT_STICKY
  }

  private fun dp(value: Int) = (resources.displayMetrics.density * value).roundToInt()
  private fun safeBounds(): FloatingDialBounds {
    if (Build.VERSION.SDK_INT >= 30) {
      val metrics = manager.currentWindowMetrics
      val insets = metrics.windowInsets.getInsetsIgnoringVisibility(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
      return checkNotNull(FloatingDialBounds.fit(metrics.bounds.width(), metrics.bounds.height(), insets.left, insets.top,
        insets.right, insets.bottom, dp(300), dp(48), dp(8)))
    }
    val metrics = resources.displayMetrics
    return checkNotNull(FloatingDialBounds.fit(metrics.widthPixels, metrics.heightPixels, 0, dp(28), 0, dp(48), dp(300), dp(48), dp(8)))
  }
  private fun showWindow(owner: Int?) {
    check(LockScreenVoiceService.closeActive("Other controls opened")) { "Could not close Voice controls" }
    check(LockScreenNfcService.closeActive("Sound and Light controls opened")) { "Could not close NFC controls" }
    check(FloatingMouseService.closeActive("Sound and Light controls opened")) { "Could not close Mouse controls" }
    WidgetDialService.closeActive("Direct disc connection stopped")
    closing = false; widgetId = owner?.takeIf { it > 0 }; windowId = UUID.randomUUID().toString()
    promote()
    val fit = safeBounds(); bounds = fit
    val panel = FrameLayout(this).apply { isMotionEventSplittingEnabled = false }
    val preferences = ControlWidgets.prefs(this)
    val mode = preferences.getString("floatingDialControl", null)
      ?: if (widgetId?.let { preferences.getBoolean("light_$it", false) } == true) "brightness" else "volume"
    val view = FloatingDialView(this, mode, { control, steps -> emitAdjustment(control, steps) }, { touch() }, { control ->
      preferences.edit().putString("floatingDialControl", control).apply()
      widgetId?.let { preferences.edit().putBoolean("light_$it", control == "brightness").apply() }
    })
    view.setStatus("Touch to connect")
    panel.addView(view, FrameLayout.LayoutParams(fit.diameter, fit.diameter).apply { topMargin = dp(48) })
    val move = controlButton("⠿", "Move floating disc")
    val closeButton = controlButton("×", "Close floating disc").apply { setOnClickListener { close("Disc closed") } }
    panel.addView(move, FrameLayout.LayoutParams(dp(48), dp(48)).apply { leftMargin = (fit.diameter / 2 - dp(50)).coerceAtLeast(0) })
    panel.addView(closeButton, FrameLayout.LayoutParams(dp(48), dp(48)).apply { leftMargin = fit.diameter / 2 + dp(2) })
    @Suppress("DEPRECATION")
    val params = WindowManager.LayoutParams(fit.diameter, fit.height,
      if (Build.VERSION.SDK_INT >= 26) WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY else WindowManager.LayoutParams.TYPE_PHONE,
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,
      PixelFormat.TRANSLUCENT).apply {
      gravity = Gravity.TOP or Gravity.LEFT
      if (Build.VERSION.SDK_INT >= 30) { setFitInsetsTypes(0); layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS }
      val fx = preferences.getFloat("floatingDialX", 1f).takeIf { it.isFinite() }?.coerceIn(0f, 1f) ?: 1f
      val fy = preferences.getFloat("floatingDialY", 0.3f).takeIf { it.isFinite() }?.coerceIn(0f, 1f) ?: 0.3f
      x = fit.minX + ((fit.maxX - fit.minX) * fx).roundToInt(); y = fit.minY + ((fit.maxY - fit.minY) * fy).roundToInt()
    }
    var downX = 0f; var downY = 0f; var startX = 0; var startY = 0
    move.setOnTouchListener { _, event ->
      when (event.actionMasked) {
        MotionEvent.ACTION_DOWN -> {
          movingWindow = true; downX = event.rawX; downY = event.rawY; startX = params.x; startY = params.y
          view.cancelInput(); view.setReady(false); touchExisting()
        }
        MotionEvent.ACTION_MOVE -> if (movingWindow && event.pointerCount == 1) {
          bounds?.clamp(startX + (event.rawX - downX).roundToInt(), startY + (event.rawY - downY).roundToInt())?.let {
            params.x = it.first; params.y = it.second
            runCatching { manager.updateViewLayout(panel, params) }.onFailure { close("Could not move the disc") }
          }
          touchExisting()
        }
        MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL, MotionEvent.ACTION_POINTER_DOWN -> {
          movingWindow = false; savePosition(); view.setReady(operation?.let { it.ready && it.active(SystemClock.elapsedRealtime()) } == true)
        }
      }
      true
    }
    panel.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
      override fun onViewAttachedToWindow(v: View) { redrawIcons(); completeVisibilityRequests() }
      override fun onViewDetachedFromWindow(v: View) { if (!closing && root === v) close("Disc detached") }
    })
    root = panel; dial = view; layout = params
    manager.addView(panel, params)
  }
  private fun showHosted(host: ControlPanelHost) {
    check(host.usable())
    check(LockScreenVoiceService.closeActive("Other controls opened")) { "Could not close Voice controls" }
    check(LockScreenNfcService.closeActive("Sound and Light controls opened"))
    check(FloatingMouseService.closeActive("Sound and Light controls opened"))
    WidgetDialService.closeActive("Direct disc connection stopped")
    if (root != null) check(close("Controls moved to lock screen", stop = false))
    check(host.usable())
    closing = false; movingWindow = false; widgetId = null; windowId = UUID.randomUUID().toString(); activityHost = host
    promote()
    val preferences = ControlWidgets.prefs(this)
    val view = FloatingDialView(host.context, preferences.getString("floatingDialControl", "volume") ?: "volume",
      { control, steps -> emitAdjustment(control, steps) }, { touch() }, { control ->
        preferences.edit().putString("floatingDialControl", control).apply()
      })
    view.setStatus("Touch to connect")
    val panel = FrameLayout(host.context).apply { isMotionEventSplittingEnabled = false
      addView(view, FrameLayout.LayoutParams(-1, -1)) }
    panel.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
      override fun onViewAttachedToWindow(v: View) = Unit
      override fun onViewDetachedFromWindow(v: View) { if (!closing && root === v) close("Controls detached") }
    })
    root = panel; dial = view; layout = null; bounds = null
    check(host.attach(panel)); redrawIcons()
  }
  private fun surfaceVisible() = !closing && root?.isAttachedToWindow == true &&
    (activityHost?.usable() ?: Settings.canDrawOverlays(this))
  private fun controlButton(label: String, description: String) = TextView(this).apply {
    text = label; textSize = 24f; gravity = Gravity.CENTER; contentDescription = description; isFocusable = true
    setTextColor(Color.rgb(220, 229, 213))
    background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(Color.rgb(28, 32, 28)); setStroke(dp(1), Color.rgb(61, 66, 59)) }
  }
  private fun savePosition() {
    val fit = bounds ?: return; val params = layout ?: return
    ControlWidgets.prefs(this).edit()
      .putFloat("floatingDialX", if (fit.maxX == fit.minX) 0f else (params.x - fit.minX).toFloat() / (fit.maxX - fit.minX))
      .putFloat("floatingDialY", if (fit.maxY == fit.minY) 0f else (params.y - fit.minY).toFloat() / (fit.maxY - fit.minY)).apply()
  }

  private fun touch() {
    if (closing || movingWindow || !surfaceVisible()) return
    if (!getSystemService(PowerManager::class.java).isInteractive) return
    operation?.takeUnless { it.active(SystemClock.elapsedRealtime()) }?.let { finishSession(it.id, "Touch to reconnect") }
    if (operation == null) beginSession() else touchExisting()
  }
  private fun touchExisting() { operation?.let { if (it.touch(SystemClock.elapsedRealtime())) scheduleIdle(it) } }
  private fun beginSession() {
    if (operation != null || closing || !surfaceVisible()) return
    if (ControlWidgetVoiceService.activeWidgetId() != null) { dial?.setStatus("Voice control is busy"); return }
    WidgetDialService.closeActive("Direct disc connection stopped")
    val session = FloatingDialSession(UUID.randomUUID().toString(), SystemClock.elapsedRealtime(), System.currentTimeMillis())
    operation = session; dial?.setReady(false); dial?.setStatus("Connecting…")
    try {
      wakeLock = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "RemoteMac:FloatingDisc").apply {
        setReferenceCounted(false); acquire(85_000)
      }
      deadline = Runnable { finishSession(session.id, "Touch to reconnect") }.also { main.postDelayed(it, FloatingDialSession.MAX_DURATION_MS) }
      val data = Arguments.createMap().apply { putString("operationId", session.id); putDouble("deadlineAt", session.deadlineAt.toDouble()) }
      prepareTask(session, HeadlessJsTaskConfig("RemoteMacDialOverlaySession", data, FloatingDialSession.MAX_DURATION_MS, true))
    } catch (_: Exception) { finishSession(session.id, "Could not connect. Touch to retry") }
  }
  private fun scheduleIdle(session: FloatingDialSession) {
    idle?.let(main::removeCallbacks); idle = null
    if (session.ready) idle = Runnable { finishSession(session.id, "Touch to reconnect") }.also { main.postDelayed(it, FloatingDialSession.IDLE_MS) }
  }
  private fun emitAdjustment(control: String, steps: Int): Boolean {
    val session = operation ?: return false
    if (closing || movingWindow || !surfaceVisible() || listeners.isEmpty()) return false
    val event = session.adjustment(control, steps, SystemClock.elapsedRealtime(), System.currentTimeMillis()) ?: return false
    val payload = mapOf("operationId" to event.operationId, "sequence" to event.sequence, "createdAt" to event.createdAt,
      "control" to event.control, "steps" to event.steps)
    var delivered = false
    listeners.toList().forEach { listener -> runCatching { listener(payload); delivered = true } }
    if (delivered) scheduleIdle(session)
    return delivered
  }
  private fun ready(id: String, value: Boolean, message: String): Boolean {
    val session = operation ?: return false
    if (closing || !surfaceVisible() || !session.setReady(id, value, SystemClock.elapsedRealtime())) return false
    if (!value) dial?.cancelInput()
    dial?.setReady(value && !movingWindow); dial?.setStatus(message.take(160)); scheduleIdle(session)
    return true
  }
  private fun prepareTask(session: FloatingDialSession, config: HeadlessJsTaskConfig) {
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
  private fun startTask(session: FloatingDialSession, config: HeadlessJsTaskConfig) {
    if (operation !== session || !session.active(SystemClock.elapsedRealtime()) || closing || !surfaceVisible() || taskId != null) return
    val tasks = HeadlessJsTaskContext.getInstance(checkNotNull(reactHost?.currentReactContext))
    taskContext = tasks; tasks.addTaskEventListener(this); taskId = tasks.startTask(config)
  }
  override fun onHeadlessJsTaskStart(taskId: Int) = Unit
  override fun onHeadlessJsTaskFinish(taskId: Int) {
    if (this.taskId == taskId) operation?.let { finishSession(it.id, "Touch to reconnect") }
  }
  private fun finishSession(id: String, message: String, fromJavaScript: Boolean = false): Boolean {
    val session = operation ?: return false
    if (!session.finish(id)) return false
    operation = null; dial?.cancelInput(); dial?.setReady(false)
    try {
      deadline?.let(main::removeCallbacks); deadline = null; idle?.let(main::removeCallbacks); idle = null
      initializing?.let { runCatching { reactHost?.removeReactInstanceEventListener(it) } }; initializing = null
      starting?.let(main::removeCallbacks); starting = null
      runCatching { taskContext?.removeTaskEventListener(this) }
      taskId?.let { runCatching { taskContext?.finishTask(it) } }; taskId = null; taskContext = null
      runCatching { sendBroadcast(Intent("com.remotemac.nfc.BACKGROUND_TASK_ENDED").setPackage(packageName)
        .putExtra("scanId", id).putExtra("fromJavaScript", fromJavaScript)) }
      runCatching { ControlWidgetActionService.notifyTaskEnded(id) }
      dial?.setStatus(message.take(160).ifBlank { "Touch to reconnect" })
    } finally {
      wakeLock?.let { runCatching { if (it.isHeld) it.release() } }; wakeLock = null
    }
    return true
  }

  private fun close(message: String, stop: Boolean = true): Boolean {
    if (closing) return root?.isAttachedToWindow != true
    closing = true; movingWindow = false
    operation?.let { finishSession(it.id, message) }
    val panel = root
    val host = activityHost
    host?.lease?.revoke(host.lease.id)
    panel?.let { runCatching { if (host != null) host.detach(it) else manager.removeViewImmediate(it) } }
    if (panel?.isAttachedToWindow == true) { closing = false; dial?.setStatus("Could not close. Try again"); return false }
    root = null; dial = null; layout = null; bounds = null; widgetId = null; windowId = null; activityHost = null
    visibilityRequests.toList().forEach { completeRequest(it, false) }; visibilityRequests.clear()
    redrawIcons()
    runCatching { stopForeground(STOP_FOREGROUND_REMOVE) }
    if (stop) stopSelf()
    host?.closed(message)
    return true
  }
  private fun completeVisibilityRequests() {
    visibilityRequests.toList().forEach { id ->
      val request = requests[id]
      if (request == null) visibilityRequests.remove(id)
      else if (request.allowed() && isVisible()) { visibilityRequests.remove(id); completeRequest(id, true) }
      else if (!request.allowed()) { visibilityRequests.remove(id); completeRequest(id, false); close("Disc request canceled") }
    }
  }
  private fun redrawIcons() {
    runCatching { AppWidgetManager.getInstance(this).getAppWidgetIds(ControlWidgets.component(this, false)) }.getOrDefault(IntArray(0))
      .forEach { id -> runCatching { ControlWidgets.render(this, id, false) } }
  }
  private fun promote() {
    if (Build.VERSION.SDK_INT >= 26) getSystemService(NotificationManager::class.java)
      .createNotificationChannel(NotificationChannel(CHANNEL, "Floating Sound & Light", NotificationManager.IMPORTANCE_LOW))
    val close = Intent(this, FloatingDialService::class.java).setAction(CLOSE).setData(Uri.parse("remotemac-floating://close/$windowId"))
    val pending = PendingIntent.getService(this, 0, close, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    @Suppress("DEPRECATION")
    val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL) else Notification.Builder(this)
    @Suppress("DEPRECATION")
    val notification = builder.setSmallIcon(android.R.drawable.ic_media_play)
      .setContentTitle(if (activityHost == null) "Remote Mac floating disc" else "Remote Mac Sound & Light")
      .setContentText(if (activityHost == null) "Touch the disc to connect. Use × to close." else "Touch the disc to connect. Close to leave controls.")
      .setOngoing(true).setCategory(Notification.CATEGORY_SERVICE)
      .setVisibility(Notification.VISIBILITY_PRIVATE).addAction(android.R.drawable.ic_menu_close_clear_cancel, "Close", pending).build()
    if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)
    else startForeground(NOTIFICATION_ID, notification)
  }
  private fun toast(message: String) { runCatching { Toast.makeText(this, message, Toast.LENGTH_LONG).show() } }
  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    val panel = root ?: return; val params = layout ?: return
    movingWindow = false; dial?.cancelInput(); dial?.setReady(false)
    try {
      val old = bounds; val fit = safeBounds(); bounds = fit
      val fx = if (old == null || old.maxX == old.minX) 1f else (params.x - old.minX).toFloat() / (old.maxX - old.minX)
      val fy = if (old == null || old.maxY == old.minY) 0.3f else (params.y - old.minY).toFloat() / (old.maxY - old.minY)
      params.width = fit.diameter; params.height = fit.height
      params.x = fit.minX + ((fit.maxX - fit.minX) * fx.coerceIn(0f, 1f)).roundToInt()
      params.y = fit.minY + ((fit.maxY - fit.minY) * fy.coerceIn(0f, 1f)).roundToInt()
      dial?.layoutParams = FrameLayout.LayoutParams(fit.diameter, fit.diameter).apply { topMargin = dp(48) }
      for (i in 1..2) panel.getChildAt(i).layoutParams = FrameLayout.LayoutParams(dp(48), dp(48)).apply {
        leftMargin = if (i == 1) (fit.diameter / 2 - dp(50)).coerceAtLeast(0) else fit.diameter / 2 + dp(2)
      }
      manager.updateViewLayout(panel, params); savePosition()
      dial?.setReady(operation?.let { it.ready && it.active(SystemClock.elapsedRealtime()) } == true)
    } catch (_: Exception) { close("Display changed. Reopen the disc") }
  }
  override fun onDestroy() {
    close("Disc closed", stop = false)
    runCatching { getSystemService(AppOpsManager::class.java).stopWatchingMode(permissionChanged) }
    runCatching { unregisterReceiver(screenOff) }
    if (instance === this) instance = null
    super.onDestroy()
  }

  companion object {
    const val TOGGLE = "com.remotemac.widgets.FLOATING_DIAL_TOGGLE"
    private const val SHOW = "com.remotemac.widgets.FLOATING_DIAL_SHOW"
    private const val CLOSE = "com.remotemac.widgets.FLOATING_DIAL_CLOSE"
    private const val CHANNEL = "remote_mac_floating_disc"
    private const val NOTIFICATION_ID = 9207
    private var instance: FloatingDialService? = null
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
        (widgetId != null && !ControlWidgets.exists(context, widgetId, false))) { callback(false); return }
      val id = UUID.randomUUID().toString()
      requests[id] = Request(action, widgetId, allowed, callback)
      val intent = Intent(context, FloatingDialService::class.java).setAction(action)
        .setData(Uri.parse("remotemac-floating://request/$id")).putExtra("requestId", id)
      requestHandler.postDelayed({
        if (requests.containsKey(id)) {
          completeRequest(id, false)
          instance?.let { service -> service.visibilityRequests.remove(id)
            if (service.activityHost == null && !isVisible()) service.close("Disc request expired") }
        }
      }, 3_000)
      try { if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent) else context.startService(intent) }
      catch (_: Exception) { completeRequest(id, false) }
    }
    fun show(context: Context, widgetId: Int? = null, allowed: () -> Boolean = { true }, callback: (Boolean) -> Unit = {}) =
      request(context, SHOW, widgetId, allowed, callback)
    fun toggle(context: Context, widgetId: Int? = null, allowed: () -> Boolean = { true }, callback: (Boolean) -> Unit = {}) =
      request(context, TOGGLE, widgetId, allowed, callback)
    internal fun showInActivity(host: ControlPanelHost) = ControlPanelHosts.show(host, FloatingDialService::class.java)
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
    fun closeActive(message: String = "Disc closed"): Boolean {
      ControlPanelHosts.cancelMode("soundLight", message)
      requests.keys.toList().forEach { completeRequest(it, false) }
      return instance?.close(message) ?: true
    }
    fun widgetDeleted(id: Int, message: String = "Disc widget removed") {
      ControlPanelHosts.cancelMode("soundLight", message)
      instance?.takeIf { it.widgetId == id || it.activityHost != null }?.close(message)
    }
  }
}
