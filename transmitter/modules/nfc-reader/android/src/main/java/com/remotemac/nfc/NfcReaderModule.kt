package com.remotemac.nfc

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.BroadcastReceiver
import android.content.IntentFilter
import android.nfc.NfcAdapter
import android.nfc.NfcManager
import android.nfc.Tag
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.lang.ref.WeakReference

/** Serial delivery only. All saved actions and connectivity remain in the shared JS runtime. */
class NfcReaderModule : Module() {
  private val main = Handler(Looper.getMainLooper())
  private val pending = NfcScanInbox()
  private var receiverContext: Context? = null
  private val backgroundTaskEnded = object : BroadcastReceiver() {
    override fun onReceive(context: Context?, intent: Intent?) {
      val scanId = intent?.getStringExtra("scanId") ?: return
      if (!destroyed) sendEvent("onBackgroundTaskEnded", mapOf("scanId" to scanId))
    }
  }
  private var readerActivity: WeakReference<Activity>? = null
  private var automatic = false
  private var scanning = false
  private var observing = false
  private var destroyed = false
  private var generation = 0
  private var scanPromise: Promise? = null
  private var timeout: Runnable? = null

  override fun definition() = ModuleDefinition {
    Name("NfcReader")
    Events("onTag", "onError", "onBackgroundTaskEnded")
    OnCreate { main.post {
      if (!destroyed) {
        registerBackgroundTaskReceiver()
        receiveIntent(appContext.currentActivity?.intent, emit = false)
      }
    } }
    AsyncFunction("getStatus") {
      val nfc = adapter()
      mapOf("supported" to (nfc != null), "enabled" to (nfc?.isEnabled == true), "scanning" to scanning)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("start") {
      check(scanPromise == null) { "Finish or cancel the current NFC scan first." }
      automatic = true
      try { enableReader() }
      catch (error: Exception) { automatic = false; disableReader(); throw error }
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("scan") { promise: Promise ->
      if (scanPromise != null) { promise.reject("ERR_NFC_BUSY", "An NFC scan is already in progress.", null); return@AsyncFunction }
      automatic = false
      disableReader()
      scanPromise = promise
      try {
        enableReader()
        val current = generation
        timeout = Runnable {
          if (current == generation) cancelScan("NFC scan timed out. Hold a tag near the phone and try again.", "ERR_NFC_TIMEOUT")
        }.also { main.postDelayed(it, 30_000) }
      } catch (error: Exception) {
        cancelScan(error.message ?: "NFC is unavailable.", "ERR_NFC_UNAVAILABLE")
      }
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("stop") {
      automatic = false
      cancelScan("NFC scan canceled.", "ERR_NFC_CANCELED")
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("getInitialTag") {
      // Mark the actual Intent consumed before returning, including across React remounts.
      receiveIntent(appContext.currentActivity?.intent, emit = false)
      pending.take(System.currentTimeMillis())
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("completeBackgroundTask") { scanId: String, message: String, success: Boolean ->
      NfcBackgroundService.completeTask(scanId, message, success)
    }.runOnQueue(Queues.MAIN)
    OnStartObserving("onTag") { main.post { observing = true } }
    OnStopObserving("onTag") { main.post { observing = false } }
    OnNewIntent { intent -> main.post { if (!destroyed) receiveIntent(intent, emit = true) } }
    OnActivityEntersForeground { main.post {
      if (!destroyed && automatic && scanPromise == null) {
        runCatching { enableReader() }.onFailure { sendEvent("onError", mapOf("message" to (it.message ?: "Could not resume NFC reading."))) }
      }
    } }
    OnActivityEntersBackground { main.post {
      if (scanPromise != null) cancelScan("NFC scan canceled because Remote Mac left the foreground.", "ERR_NFC_CANCELED")
      else disableReader()
    } }
    OnDestroy { main.post {
      destroyed = true; automatic = false; observing = false
      cancelScan("NFC reader closed.", "ERR_NFC_CANCELED")
      pending.clear()
      receiverContext?.let { runCatching { it.unregisterReceiver(backgroundTaskEnded) } }
      receiverContext = null
    } }
  }

  private fun registerBackgroundTaskReceiver() {
    if (receiverContext != null) return
    val context = appContext.reactContext?.applicationContext ?: return
    val filter = IntentFilter(NfcBackgroundService.TASK_ENDED)
    if (Build.VERSION.SDK_INT >= 33) context.registerReceiver(backgroundTaskEnded, filter, Context.RECEIVER_NOT_EXPORTED)
    else { @Suppress("DEPRECATION") context.registerReceiver(backgroundTaskEnded, filter) }
    receiverContext = context
  }

  private fun adapter(): NfcAdapter? {
    val context = appContext.reactContext?.applicationContext ?: return null
    return (context.getSystemService(Context.NFC_SERVICE) as? NfcManager)?.defaultAdapter
  }
  private fun enableReader() {
    check(!destroyed) { "NFC reader is closed." }
    val activity = appContext.currentActivity ?: error("Keep Remote Mac open to scan an NFC tag.")
    check(activity !is NfcDispatchActivity) { "Keep Remote Mac open to scan an NFC tag." }
    check(!activity.isFinishing && !activity.isDestroyed) { "Keep Remote Mac open to scan an NFC tag." }
    val nfc = adapter() ?: error("NFC is not supported on this device.")
    check(nfc.isEnabled) { "Turn on NFC in Android Settings." }
    if (scanning && readerActivity?.get() === activity) return
    disableReader()
    val current = generation
    readerActivity = WeakReference(activity)
    nfc.enableReaderMode(activity, { tag -> main.post {
      if (!destroyed && scanning && current == generation) receive(tag, "reader", emit = true)
    } }, NfcAdapter.FLAG_READER_NFC_A or NfcAdapter.FLAG_READER_NFC_B or NfcAdapter.FLAG_READER_NFC_F or
      NfcAdapter.FLAG_READER_NFC_V or NfcAdapter.FLAG_READER_NFC_BARCODE or NfcAdapter.FLAG_READER_SKIP_NDEF_CHECK, null)
    scanning = true
    Log.i("RemoteMacNFC", "[NFC] Transmitter initialized")
  }
  private fun disableReader() {
    generation += 1
    val previous = readerActivity?.get()
    readerActivity = null; scanning = false
    if (previous != null) runCatching { adapter()?.disableReaderMode(previous) }
  }
  private fun cancelScan(message: String, code: String) {
    timeout?.let(main::removeCallbacks); timeout = null
    val promise = scanPromise; scanPromise = null
    disableReader()
    promise?.reject(code, message, null)
  }
  private fun receiveIntent(intent: Intent?, emit: Boolean) {
    if (appContext.currentActivity is NfcDispatchActivity) return
    val tag = NfcLaunchIntentGuard.takeTag(appContext.currentActivity, intent)
    if (tag != null) receive(tag, "intent", emit)
  }
  private fun receive(tag: Tag, source: String, emit: Boolean) {
    val context = appContext.reactContext?.applicationContext ?: return
    val event = NfcPhysicalScans.read(context, tag, source, explicit = scanPromise != null) ?: return
    val oneShot = scanPromise
    // A newer live or explicit scan supersedes any undrained startup tag too.
    // Retaining the older tag would execute it on an unrelated later foreground.
    pending.record(event, delivered = oneShot != null || (emit && observing))
    if (oneShot != null) {
      scanPromise = null
      timeout?.let(main::removeCallbacks); timeout = null
      disableReader()
      oneShot.resolve(event)
    } else if (emit && observing) sendEvent("onTag", event)
  }
}
