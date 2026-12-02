package com.remotemac.gestures

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log

/** Main-thread handoff to the shared JS session, including headless NFC work. */
internal object GestureConnectionOwnership {
  private val main = Handler(Looper.getMainLooper())
  private val lease = GestureConnectionLease()
  private var context: Context? = null
  val owner: String? get() = lease.owner
  val held: Boolean get() = owner != null
  private val expiry = Runnable { if (lease.expired(SystemClock.elapsedRealtime())) owner?.let(::release) }
  private val completion = object : BroadcastReceiver() {
    override fun onReceive(context: Context?, intent: Intent?) {
      if (intent?.action == TASK_ENDED) intent.getStringExtra("scanId")?.let(::release)
    }
  }
  fun acquire(context: Context, value: String): Boolean {
    GestureActions.attach(context)
    if (lease.expired(SystemClock.elapsedRealtime())) owner?.let(::release)
    val service = MotionGestureService.instance
    if (!lease.acquire(value, SystemClock.elapsedRealtime(), GestureActions.pending != null || service?.hasBatch == true)) return false
    Log.i("RemoteMacNFC", "[NFC] Shared connection lease acquired")
    if (this.context == null) {
      val app = context.applicationContext
      val filter = IntentFilter(TASK_ENDED)
      if (Build.VERSION.SDK_INT >= 33) app.registerReceiver(completion, filter, Context.RECEIVER_NOT_EXPORTED)
      else { @Suppress("DEPRECATION") app.registerReceiver(completion, filter) }
      this.context = app
    }
    main.removeCallbacks(expiry)
    main.postDelayed(expiry, (lease.expiresAt - SystemClock.elapsedRealtime()).coerceAtLeast(0))
    // appStateChanged closes/cancels the native socket and sensors synchronously.
    service?.appStateChanged()
    GestureRuntime.emit("onAppState", GestureRuntime.appStateStatus())
    GestureControl.publish(context)
    return true
  }
  fun release(value: String) {
    if (!lease.release(value)) return
    Log.i("RemoteMacNFC", "[NFC] Shared connection lease released")
    main.removeCallbacks(expiry)
    context?.let { GestureControl.restorePolicy(it); GestureControl.publish(it) }
    GestureRuntime.emit("onAppState", GestureRuntime.appStateStatus())
  }
  private const val TASK_ENDED = "com.remotemac.nfc.BACKGROUND_TASK_ENDED"
}
