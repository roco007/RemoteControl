package com.remotemac.nfc

import android.app.Activity
import android.content.Intent
import android.nfc.NfcAdapter
import android.nfc.Tag
import android.os.Build

/** Called before Expo's super.onCreate(null) discards the framework restoration signal. */
object NfcLaunchIntentGuard {
  const val CONSUMED = "com.remotemac.nfc.CONSUMED"
  @Suppress("DEPRECATION")
  private val actions = setOf(NfcAdapter.ACTION_NDEF_DISCOVERED, NfcAdapter.ACTION_TECH_DISCOVERED, NfcAdapter.ACTION_TAG_DISCOVERED)
  fun isNfc(intent: Intent?): Boolean = intent?.action in actions
  fun fromHistory(intent: Intent): Boolean = (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0

  @JvmStatic fun prepare(activity: Activity, restored: Boolean) {
    val intent = activity.intent ?: return
    if (NfcLaunchPolicy.discard(isNfc(intent), restored, fromHistory(intent))) consume(activity, intent)
  }
  fun takeTag(activity: Activity?, intent: Intent?): Tag? {
    if (intent == null || !isNfc(intent) || intent.getBooleanExtra(CONSUMED, false)) return null
    val tag = if (fromHistory(intent)) null else runCatching {
      // Only the OS Tag parcel is accepted, never caller-supplied identifier bytes.
      if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(NfcAdapter.EXTRA_TAG, Tag::class.java)
      else { @Suppress("DEPRECATION") intent.getParcelableExtra<Tag>(NfcAdapter.EXTRA_TAG) }
    }.getOrNull()
    consume(activity, intent)
    return tag
  }
  fun consume(activity: Activity?, intent: Intent) {
    intent.putExtra(CONSUMED, true)
    intent.removeExtra(NfcAdapter.EXTRA_TAG)
    intent.removeExtra(NfcAdapter.EXTRA_ID)
    intent.removeExtra(NfcAdapter.EXTRA_NDEF_MESSAGES)
    if (activity != null && isNfc(activity.intent)) {
      activity.intent = Intent(Intent.ACTION_MAIN).setComponent(activity.componentName).addCategory(Intent.CATEGORY_LAUNCHER)
    }
  }
}
