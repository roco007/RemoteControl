package com.remotemac.nfc

import android.app.Activity
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.widget.Toast

/** OS NFC entry has no React surface and never launches MainActivity or a browser. */
class NfcDispatchActivity : Activity() {
  private var handled = false
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    handled = savedInstanceState != null || intent?.let(NfcLaunchIntentGuard::fromHistory) == true
  }
  override fun onResume() {
    super.onResume()
    if (!handled) {
      handled = true
      try {
        val tag = NfcLaunchIntentGuard.takeTag(this, intent)
        val scan = tag?.let { NfcPhysicalScans.read(this, it, "intent") }
        if (scan != null) {
          val request = NfcBackgroundService.intent(this, scan)
          // Start while resumed, before finishing this transparent activity.
          val started = if (Build.VERSION.SDK_INT >= 26) startForegroundService(request) else startService(request)
          checkNotNull(started) { "NFC background service could not start." }
        }
      } catch (_: Exception) {
        Toast.makeText(this, "NFC actions could not start. Open Remote Mac to check permissions and pairing.", Toast.LENGTH_LONG).show()
      }
    }
    finish()
    @Suppress("DEPRECATION")
    overridePendingTransition(0, 0)
  }
  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    handled = NfcLaunchIntentGuard.fromHistory(intent)
  }
}
