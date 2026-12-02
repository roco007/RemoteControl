package com.remotemac.nfc

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.widget.Toast
import com.facebook.react.HeadlessJsTaskService
import com.facebook.react.ReactInstanceEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.jstasks.HeadlessJsTaskConfig

/** Bounded JS execution using the app's existing ReactHost and connection manager. */
class NfcBackgroundService : HeadlessJsTaskService() {
  private val main = Handler(Looper.getMainLooper())
  private var deadline: Runnable? = null
  private var initializing: ReactInstanceEventListener? = null
  private var taskId: Int? = null
  private var ending = false

  override fun onCreate() {
    super.onCreate()
    instance = this
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val id = intent?.getStringExtra("scanId").orEmpty()
    val serial = intent?.getStringExtra("serialId").orEmpty()
    val detectedAt = intent?.getLongExtra("detectedAt", 0) ?: 0
    val redelivered = flags and (START_FLAG_REDELIVERY or START_FLAG_RETRY) != 0
    if (ending || !SERIAL.matches(serial) || !gate.begin(id, detectedAt, System.currentTimeMillis(), redelivered)) {
      if (gate.activeId == null) stopSelfResult(startId)
      else if (gate.activeId != id) showResult("An NFC action is already running. Tap again when it finishes.")
      return START_NOT_STICKY
    }
    try {
      promote()
      deadline = Runnable { complete(id, "NFC actions timed out. No automatic retry will run.", false) }
        .also { main.postDelayed(it, LIFETIME_MS) }
      val data = Arguments.createMap().apply {
        putString("scanId", id); putString("serialId", serial); putString("source", "intent")
        putDouble("detectedAt", detectedAt.toDouble())
      }
      prepareTask(id, HeadlessJsTaskConfig("RemoteMacNfc", data, LIFETIME_MS, true))
      Log.i("RemoteMacNFC", "[NFC] Background task admitted")
    } catch (_: Exception) {
      complete(id, "NFC actions could not start. Open Remote Mac to check pairing and permissions.", false)
    }
    // HeadlessJsTaskService's default is START_REDELIVER_INTENT: deliberately bypass it.
    return START_NOT_STICKY
  }

  private fun prepareTask(id: String, config: HeadlessJsTaskConfig) {
    if (reactContext != null) { startTask(config); return }
    // Own this initialization listener so destroying the service also cancels
    // deferred startup. The base startTask cold path otherwise outlives teardown.
    val host = checkNotNull(reactHost) { "Remote Mac requires a React host." }
    acquireWakeLockNow(this)
    val listener = object : ReactInstanceEventListener {
      override fun onReactContextInitialized(context: ReactContext) {
        main.post {
          host.removeReactInstanceEventListener(this)
          if (initializing === this) initializing = null
          if (!ending && gate.activeId == id && instance === this@NfcBackgroundService) startTask(config)
        }
      }
    }
    initializing = listener
    host.addReactInstanceEventListener(listener)
    host.start()
  }

  override fun onHeadlessJsTaskStart(taskId: Int) {
    if (!ending && gate.activeId != null && this.taskId == null) this.taskId = taskId
    super.onHeadlessJsTaskStart(taskId)
  }

  override fun onHeadlessJsTaskFinish(taskId: Int) {
    if (this.taskId == taskId) gate.activeId?.let {
      complete(it, "NFC task ended without a completion result. No automatic retry will run.", false)
    }
    super.onHeadlessJsTaskFinish(taskId)
  }

  private fun complete(id: String, message: String, success: Boolean, stop: Boolean = true, fromJavaScript: Boolean = false): Boolean {
    if (!gate.finish(id)) return false
    ending = true
    deadline?.let(main::removeCallbacks); deadline = null
    initializing?.let { reactHost?.removeReactInstanceEventListener(it) }; initializing = null
    // A private broadcast also releases gesture/BLE ownership if JS failed.
    sendBroadcast(Intent(TASK_ENDED).setPackage(packageName).putExtra("scanId", id).putExtra("fromJavaScript", fromJavaScript))
    Log.i("RemoteMacNFC", if (success) "[NFC] Background actions completed" else "[NFC] Background actions ended")
    showResult(message.take(300).ifBlank { if (success) "NFC actions completed." else "NFC actions could not complete." })
    stopForeground(STOP_FOREGROUND_REMOVE)
    if (stop) stopSelf()
    return true
  }

  override fun onDestroy() {
    gate.activeId?.let { complete(it, "NFC task stopped. No automatic retry will run.", false, stop = false) }
    deadline?.let(main::removeCallbacks); deadline = null
    initializing?.let { reactHost?.removeReactInstanceEventListener(it) }; initializing = null
    ending = true
    stopForeground(STOP_FOREGROUND_REMOVE)
    if (instance === this) instance = null
    super.onDestroy()
  }

  private fun showResult(message: String) { Toast.makeText(applicationContext, message, Toast.LENGTH_LONG).show() }

  private fun promote() {
    val manager = getSystemService(NotificationManager::class.java)
    if (Build.VERSION.SDK_INT >= 26) manager.createNotificationChannel(
      NotificationChannel(CHANNEL, "NFC actions", NotificationManager.IMPORTANCE_LOW)
    )
    @Suppress("DEPRECATION")
    val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL) else Notification.Builder(this)
    val notification = builder.setSmallIcon(android.R.drawable.stat_sys_upload)
      .setContentTitle("Running NFC actions").setContentText("Contacting your Mac in the background")
      .setOngoing(true).setCategory(Notification.CATEGORY_SERVICE).build()
    if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)
    else startForeground(NOTIFICATION_ID, notification)
  }

  companion object {
    const val TASK_ENDED = "com.remotemac.nfc.BACKGROUND_TASK_ENDED"
    private const val LIFETIME_MS = 90_000L
    private const val CHANNEL = "remote_mac_nfc_actions"
    private const val NOTIFICATION_ID = 7303
    private val SERIAL = Regex("(?:[0-9A-F]{2}:)*[0-9A-F]{2}")
    private val gate = NfcBackgroundTaskGate()
    private var instance: NfcBackgroundService? = null

    fun intent(context: Context, scan: Map<String, Any>): Intent = Intent(context, NfcBackgroundService::class.java)
      .putExtra("scanId", scan["scanId"] as String).putExtra("serialId", scan["serialId"] as String)
      .putExtra("detectedAt", scan["detectedAt"] as Long)

    fun completeTask(scanId: String, message: String, success: Boolean): Boolean =
      instance?.complete(scanId, message, success, fromJavaScript = true) ?: false
  }
}
