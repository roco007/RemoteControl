package com.remotemac.gestures

/** One bounded handoff; repeated acquisition cannot extend a lost task indefinitely. */
internal class GestureConnectionLease {
  var owner: String? = null; private set
  var expiresAt = 0L; private set
  fun acquire(value: String, now: Long, busy: Boolean): Boolean {
    if (value.isBlank() || value.length > 128 || busy) return false
    if (owner != null) return owner == value && now < expiresAt
    owner = value; expiresAt = now + DURATION_MS
    return true
  }
  fun release(value: String): Boolean {
    if (owner != value) return false
    owner = null; expiresAt = 0
    return true
  }
  fun expired(now: Long): Boolean = owner != null && now >= expiresAt
  companion object { const val DURATION_MS = 90_000L }
}
