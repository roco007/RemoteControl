package com.remotemac.nfc

/** One admitted background scan; restarts and busy scans never become a queue. */
internal class NfcBackgroundTaskGate {
  var activeId: String? = null
    private set
  private val completed = linkedSetOf<String>()
  fun begin(id: String, detectedAt: Long, now: Long, redelivered: Boolean): Boolean {
    if (redelivered || activeId != null || id in completed || id.isBlank() || now - detectedAt !in 0..30_000) return false
    activeId = id
    return true
  }
  fun finish(id: String): Boolean {
    if (activeId != id) return false
    activeId = null
    completed.add(id)
    if (completed.size > 32) completed.remove(completed.first())
    return true
  }
}
