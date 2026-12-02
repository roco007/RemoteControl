package com.remotemac.widgets

import android.Manifest
import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.net.Uri
import android.provider.Settings
import expo.modules.interfaces.permissions.PermissionsStatus
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class RemoteControlWidgetsModule : Module() {
  private val main = Handler(Looper.getMainLooper())
  @Volatile private var destroyed = false
  private var notificationPermissionRequest: Promise? = null
  private val ended: (String) -> Unit = { id -> if (!destroyed) sendEvent("onWidgetTaskEnded", mapOf("operationId" to id)) }
  private val adjusted: (Map<String, Any>) -> Unit = { event -> if (!destroyed) sendEvent("onDialAdjustment", event) }
  private val mouseInput: (Map<String, Any>) -> Unit = { event -> if (!destroyed) sendEvent("onMouseInput", event) }

  override fun definition() = ModuleDefinition {
    Name("RemoteControlWidgets")
    Events("onWidgetTaskEnded", "onDialAdjustment", "onMouseInput")
    OnCreate { main.post { if (!destroyed) {
      ControlWidgetActionService.addListener(ended); WidgetDialService.addListener(adjusted); FloatingDialService.addListener(adjusted)
      FloatingMouseService.addListener(mouseInput)
      context()?.let { LockScreenControls.refresh(it) }
    } } }
    AsyncFunction("getStatus") {
      val context = context()
      val pin = context != null && Build.VERSION.SDK_INT >= 26 && AppWidgetManager.getInstance(context).isRequestPinAppWidgetSupported
      val status = mutableMapOf<String, Any>("supported" to (context != null), "pinningSupported" to pin,
        "voicePermission" to (context?.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED),
        "dialMode" to (context?.let { ControlWidgets.prefs(it).getString("dialMode", "auto") } ?: "auto"),
        "overlayPermission" to (context?.let { Settings.canDrawOverlays(it) } == true),
        "floatingDiscVisible" to FloatingDialService.isVisible(), "overlayVisible" to FloatingDialService.isVisible(),
        "floatingMouseVisible" to FloatingMouseService.isVisible(),
        "lockScreenVoiceSupported" to true, "lockScreenReorderingSupported" to true)
      // Missing counts mean the launcher query was unavailable, not that no widgets exist.
      context?.let { runCatching { WidgetRemoval.counts(it) }.getOrNull()?.let { counts -> status["widgetCounts"] = counts } }
      if (context != null) {
        LockScreenControls.refresh(context)
        status.putAll(LockScreenControls.status(context))
      } else status.putAll(mapOf("lockScreenControlsEnabled" to false, "lockScreenNotificationReady" to false, "notificationPermission" to false))
      status
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("removeWidgets") { kind: String ->
      val activity = checkNotNull(foregroundActivity()) { "Open Remote Mac and keep it in the foreground to remove widgets." }
      if (kind == "voice" || kind == "all") check(LockScreenVoiceService.closeActive("Voice controls closed for widget removal")) {
        "Could not close Voice controls. Close them before removing widgets."
      }
      if (kind == "all") check(LockScreenNfcService.closeActive("NFC controls closed for widget removal")) {
        "Could not close NFC controls. Close them before removing widgets."
      }
      if (kind == "soundLight" || kind == "all") check(FloatingDialService.closeActive("Disc stopped for widget removal")) {
        "Could not close the floating disc. Try Hide disc before removing widgets."
      }
      if (kind == "mouse" || kind == "all") check(FloatingMouseService.closeActive("Mouse stopped for widget removal")) {
        "Could not close Mouse controls. Try Hide Mouse before removing widgets."
      }
      WidgetRemoval.remove(activity, kind)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("openHomeScreen") {
      val activity = foregroundActivity() ?: return@AsyncFunction false
      runCatching {
        activity.startActivity(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME))
        true
      }.getOrDefault(false)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("setDialMode") { mode: String ->
      val context = context() ?: return@AsyncFunction false
      if (destroyed || mode !in setOf("auto", "tap")) return@AsyncFunction false
      if (!ControlWidgets.prefs(context).edit().putString("dialMode", mode).commit()) return@AsyncFunction false
      runCatching { WidgetDialService.closeActive("Disc controls changed.") }
      val ids = runCatching { AppWidgetManager.getInstance(context).getAppWidgetIds(ControlWidgets.component(context, false)) }.getOrDefault(IntArray(0))
      for (id in ids) {
        runCatching {
          WidgetDialService.invalidateDocument(context, id)
          ControlWidgets.prefs(context).edit().remove("dialTapOnly_$id").apply()
          ControlWidgets.render(context, id, false)
        }
      }
      // Report the saved preference even if one host rejects its redraw; keep
      // processing the other widgets and let the next update retry that host.
      true
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("requestOverlayPermission") {
      val activity = foregroundActivity() ?: return@AsyncFunction false
      if (Settings.canDrawOverlays(activity)) return@AsyncFunction true
      // This opens system Settings only after an explicit button press. Resume never opens the disc.
      runCatching {
        activity.startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:${activity.packageName}")))
        true
      }.getOrDefault(false)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("showFloatingDisc") { promise: Promise ->
      val activity = foregroundActivity()
      if (activity == null) promise.resolve(false)
      else FloatingDialService.show(activity, allowed = { foregroundActivity() != null }) { promise.resolve(it) }
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("requestWidgetNotificationPermission") { promise: Promise ->
      val activity = foregroundActivity()
      if (activity == null || notificationPermissionRequest != null) promise.resolve(false)
      else if (Build.VERSION.SDK_INT < 33 || activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) {
        promise.resolve(LockScreenControls.notificationPermission(activity))
      } else {
        notificationPermissionRequest = promise
        try {
          appContext.permissions?.askForPermissions({ result -> main.post {
            finishNotificationPermission(activity, promise,
              result[Manifest.permission.POST_NOTIFICATIONS]?.status == PermissionsStatus.GRANTED)
          } }, Manifest.permission.POST_NOTIFICATIONS) ?: settleNotificationPermission(promise, false)
        } catch (_: Exception) { settleNotificationPermission(promise, false) }
      }
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("setLockScreenControlsEnabled") { enabled: Boolean ->
      val activity = foregroundActivity() ?: return@AsyncFunction false
      LockScreenControls.setEnabled(activity, enabled)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("openLockScreenNotificationSettings") {
      val activity = foregroundActivity() ?: return@AsyncFunction false
      LockScreenControls.openNotificationSettings(activity)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("hideFloatingDisc") {
      if (foregroundActivity() == null) false else FloatingDialService.closeActive()
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("toggleFloatingDisc") { promise: Promise ->
      val activity = foregroundActivity()
      if (activity == null) promise.resolve(false)
      else FloatingDialService.toggle(activity, allowed = { foregroundActivity() != null }) { promise.resolve(it) }
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("requestVoicePermission") { promise: Promise ->
      val activity = appContext.currentActivity
      if (destroyed || activity == null || activity.isFinishing || !activity.hasWindowFocus()) promise.resolve(false)
      else if (activity.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) promise.resolve(true)
      else {
        try {
          appContext.permissions?.askForPermissions({ result ->
            promise.resolve(result[Manifest.permission.RECORD_AUDIO]?.status == PermissionsStatus.GRANTED)
          }, Manifest.permission.RECORD_AUDIO) ?: promise.resolve(false)
        } catch (_: Exception) { promise.resolve(false) }
      }
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("showFloatingMouse") { promise: Promise ->
      val activity = foregroundActivity()
      if (activity == null) promise.resolve(false)
      else FloatingMouseService.show(activity, allowed = { foregroundActivity() != null }) { promise.resolve(it) }
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("hideFloatingMouse") {
      if (foregroundActivity() == null) false else FloatingMouseService.closeActive()
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("requestPin") { kind: String ->
      val context = appContext.currentActivity ?: return@AsyncFunction false
      if (destroyed || kind !in setOf("voice", "soundLight", "mouse") || Build.VERSION.SDK_INT < 26) return@AsyncFunction false
      val manager = AppWidgetManager.getInstance(context)
      if (!manager.isRequestPinAppWidgetSupported) return@AsyncFunction false
      // True means request accepted. Only the launcher can confirm that a widget was placed.
      manager.requestPinAppWidget(if (kind == "mouse") ControlWidgets.mouseComponent(context) else ControlWidgets.component(context, kind == "voice"), null, null)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("completeAction") { id: String, outcome: Map<String, Any?> ->
      ControlWidgetActionService.complete(id, outcome) || ControlWidgetVoiceService.complete(id, outcome) ||
        FloatingMouseService.complete(id, outcome) || FloatingDialService.complete(id, outcome) || WidgetDialService.complete(id, outcome) ||
        LockScreenNfcService.complete(id, outcome) || LockScreenVoiceService.complete(id, outcome)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("isActionActive") { id: String ->
      ControlWidgetActionService.isActionActive(id) || ControlWidgetVoiceService.isActionActive(id) ||
        FloatingMouseService.isActionActive(id) || FloatingDialService.isActionActive(id) || WidgetDialService.isActionActive(id) ||
        LockScreenNfcService.isActionActive(id) || LockScreenVoiceService.isActionActive(id)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("isLockScreenVoiceActionActive") { id: String, hostId: String ->
      !destroyed && LockScreenVoiceService.isActionActive(id, hostId)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("setDialReady") { id: String, ready: Boolean, message: String ->
      FloatingDialService.setReady(id, ready, message) || WidgetDialService.setReady(id, ready, message)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("setMouseReady") { id: String, ready: Boolean, message: String ->
      FloatingMouseService.setReady(id, ready, message)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("publishLockScreenNfcCatalog") { id: String, catalogId: String, rows: List<Map<String, Any?>> ->
      !destroyed && LockScreenNfcService.publishCatalog(id, catalogId, rows)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("setLockScreenNfcProgress") { id: String, message: String ->
      !destroyed && LockScreenNfcService.progress(id, message)
    }.runOnQueue(Queues.MAIN)
    OnDestroy { destroyed = true; main.post {
      notificationPermissionRequest?.let { settleNotificationPermission(it, false) }
      ControlWidgetActionService.removeListener(ended); WidgetDialService.removeListener(adjusted); FloatingDialService.removeListener(adjusted)
      FloatingMouseService.removeListener(mouseInput)
    } }
  }

  private fun context(): Context? = appContext.reactContext?.applicationContext
  private fun settleNotificationPermission(promise: Promise, granted: Boolean) {
    if (notificationPermissionRequest !== promise) return
    notificationPermissionRequest = null
    promise.resolve(granted)
  }
  private fun finishNotificationPermission(activity: Activity, promise: Promise, granted: Boolean) {
    if (notificationPermissionRequest !== promise) return
    if (!granted) { settleNotificationPermission(promise, false); return }
    // A permission callback can precede focus restoration. The following explicit enable call
    // must run in the same foreground Activity, not during the transient permission dialog.
    val until = SystemClock.uptimeMillis() + 2_500
    val waitForFocus = object : Runnable {
      override fun run() {
        if (notificationPermissionRequest !== promise) return
        if (destroyed || activity.isFinishing || activity.isDestroyed || SystemClock.uptimeMillis() >= until) {
          settleNotificationPermission(promise, false)
        } else if (foregroundActivity() === activity) {
          settleNotificationPermission(promise, LockScreenControls.notificationPermission(activity))
        } else main.postDelayed(this, 50)
      }
    }
    main.post(waitForFocus)
  }
  private fun foregroundActivity(): Activity? = appContext.currentActivity?.takeIf {
    !destroyed && !it.isFinishing && !it.isDestroyed && it.hasWindowFocus()
  }
}
