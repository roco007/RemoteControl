package com.remotemac.bluetooth

/** A named headless task may retain the existing GATT only for a bounded interval. */
internal class BluetoothExecutionLease {
  var owner: String? = null; private set
  var expiresAt = 0L; private set
  fun acquire(value: String, now: Long): Boolean {
    if (value.isBlank() || value.length > 128) return false
    if (owner != null) return owner == value && active(now)
    owner = value; expiresAt = now + DURATION_MS
    return true
  }
  fun active(now: Long): Boolean = owner != null && now < expiresAt
  fun release(value: String): Boolean {
    if (owner != value) return false
    owner = null; expiresAt = 0
    return true
  }
  fun permitsTransport(foreground: Boolean, now: Long): Boolean = foreground || active(now)
  fun permitsPeer(foreground: Boolean, bonded: Boolean, now: Long): Boolean = foreground || (active(now) && bonded)
  companion object { const val DURATION_MS = 90_000L }
}
