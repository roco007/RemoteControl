package com.remotemac.widgets

import android.content.Context

/** This preference only arranges controls; it cannot change NFC mappings or execute any action. */
internal object LockScreenSections {
  private const val KEY = "lockScreenSectionOrderV1"
  fun read(context: Context): List<String> {
    val raw = runCatching { ControlWidgets.prefs(context).getString(KEY, null) }.getOrNull()
    return LockScreenSectionsPolicy.normalize(raw?.takeIf { it.length <= 256 }?.split(','))
  }
  fun save(context: Context, order: List<String>): Boolean {
    if (order.size != LockScreenSectionsPolicy.defaultOrder.size || order != LockScreenSectionsPolicy.normalize(order)) return false
    val prefs = ControlWidgets.prefs(context)
    val previous = runCatching { prefs.getString(KEY, null) }.getOrElse { return false }
    if (runCatching { prefs.edit().putString(KEY, order.joinToString(",")).commit() }.getOrDefault(false)) return true
    // SharedPreferences may update its in-memory map even when a disk commit fails.
    runCatching { prefs.edit().apply { if (previous == null) remove(KEY) else putString(KEY, previous) }.commit() }
    return false
  }
}
