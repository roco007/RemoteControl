package com.remotemac.nfc

/** Admission follows physical presentation, never elapsed request/connection time. */
internal class NfcScanGate {
  data class Presentation(val serial: String, val revision: Long)
  data class Observation(val accepted: Boolean, val presentation: Presentation)
  private var revision = 0L
  private var current: Presentation? = null
  fun observe(serial: String): Observation {
    val accepted = current?.serial != serial
    val next = Presentation(serial, ++revision)
    current = next
    return Observation(accepted, next)
  }
  /** A late callback from a previous Tag parcel must not release the current one. */
  fun removed(presentation: Presentation) {
    if (current == presentation) current = null
  }
  companion object {
    fun serial(bytes: ByteArray?): String? = bytes?.takeIf { it.isNotEmpty() }?.joinToString(":") {
      (it.toInt() and 0xff).toString(16).padStart(2, '0').uppercase(java.util.Locale.ROOT)
    }
  }
}

internal object NfcLaunchPolicy {
  fun discard(isNfc: Boolean, restored: Boolean, fromHistory: Boolean): Boolean =
    isNfc && (restored || fromHistory)
}

/** Startup handoff is latest-only: superseded scans must not run on a later foreground. */
internal class NfcScanInbox {
  private var pending: Map<String, Any>? = null
  /** Every newer accepted scan supersedes the old handoff, including live delivery. */
  fun record(scan: Map<String, Any>, delivered: Boolean = false) { pending = if (delivered) null else scan }
  fun take(now: Long): Map<String, Any>? {
    val scan = pending; pending = null
    return scan?.takeIf { now - (it["detectedAt"] as Long) in 0..30_000 }
  }
  fun clear() { pending = null }
}
