package com.remotemac.widgets

import kotlin.math.roundToInt

internal object ControlPanelHostPolicy {
  const val OPEN = "com.remotemac.widgets.OPEN_LOCK_SCREEN_CONTROLS"
  fun mode(action: String?, data: String?, value: String?, enabled: Boolean, unlocked: Boolean): String? =
    value?.takeIf { enabled && unlocked && action == OPEN && it in setOf("soundLight", "mouse", "nfc", "voice") &&
      data == "remotemac-lock-controls://$it" }
}

internal class ControlPanelHostLease(val id: String, val mode: String, val issuedAt: Long) {
  private var admitted = false
  private var revoked = false
  fun admit(id: String, mode: String, now: Long, available: Boolean): Boolean {
    if (revoked || admitted || this.id != id || this.mode != mode || !available ||
      now < issuedAt || now - issuedAt > REQUEST_TTL_MS) return false
    admitted = true
    return true
  }
  fun usable(id: String, available: Boolean) = !revoked && admitted && this.id == id && available
  fun revoke(id: String): Boolean {
    if (this.id != id || revoked) return false
    revoked = true
    return true
  }
  companion object { const val REQUEST_TTL_MS = 3_000L }
}

internal data class ControlPanelHostSize(val width: Int, val height: Int) {
  companion object {
    fun fit(mode: String, width: Int, height: Int, density: Float): ControlPanelHostSize? {
      if (mode !in setOf("soundLight", "mouse", "nfc", "voice") || !density.isFinite() || density <= 0 || width <= 0 || height <= 0) return null
      fun dp(value: Int) = (value * density).roundToInt()
      if (mode == "voice") return if (width < dp(280) || height < dp(280)) null
        else ControlPanelHostSize(minOf(width, dp(400)), minOf(height, dp(600)))
      if (mode == "nfc") return if (width < dp(280) || height < dp(240)) null
        else ControlPanelHostSize(minOf(width, dp(560)), height)
      if (mode == "mouse") return if (width < dp(280) || height < dp(424)) null
        else ControlPanelHostSize(minOf(width, dp(340)), minOf(height, dp(584)))
      val size = minOf(width, height, dp(300))
      return if (size < dp(240)) null else ControlPanelHostSize(size, size)
    }
  }
}
