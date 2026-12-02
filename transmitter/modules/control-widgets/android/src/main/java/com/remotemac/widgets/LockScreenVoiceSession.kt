package com.remotemac.widgets

internal class LockScreenVoiceSession(val id: String, val hostId: String, val startedElapsed: Long, val startedAt: Long) {
  private val utterance = VoiceUtteranceSession(id, startedAt)
  val phase get() = utterance.phase
  val deadlineAt get() = utterance.deadlineAt
  private fun owner(id: String, hostId: String?, available: Boolean) = available && this.id == id && this.hostId == hostId
  fun listening(id: String, hostId: String?, elapsed: Long, wall: Long, available: Boolean) =
    owner(id, hostId, available) && phase == "listening" && elapsed - startedElapsed in 0L..VoiceUtteranceSession.LISTEN_MS &&
      wall - startedAt in 0L..VoiceUtteranceSession.LISTEN_MS
  fun acceptFinal(id: String, hostId: String?, raw: String, confidence: Double?, elapsed: Long, wall: Long,
    available: Boolean): VoiceUtteranceSession.Final? = if (listening(id, hostId, elapsed, wall, available))
      utterance.acceptFinal(raw, confidence, wall) else null
  fun dispatchAllowed(id: String, hostId: String?, elapsed: Long, wall: Long, available: Boolean) =
    owner(id, hostId, available) && elapsed - startedElapsed in 0 until VoiceUtteranceSession.MAX_DURATION_MS && utterance.dispatchAllowed(wall)
  fun finish(id: String) = utterance.finish(id)
}
