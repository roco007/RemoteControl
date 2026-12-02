package com.remotemac.widgets

/** Shared one-utterance state machine; neither surface can replay a final recognition result. */
internal class VoiceUtteranceSession(val id: String, val startedAt: Long) {
  val deadlineAt = startedAt + MAX_DURATION_MS
  var phase = "listening"
    private set
  data class Final(val transcript: String, val confidence: Double?)
  fun acceptFinal(raw: String, confidence: Double?, now: Long): Final? {
    if (phase != "listening" || now - startedAt !in 0L..LISTEN_MS) return null
    val transcript = raw.trim()
    if (transcript.isEmpty() || transcript.length > 320 || transcript.any { it.code < 32 || it.code == 127 }) return null
    if (confidence != null && confidence != -1.0 && (!confidence.isFinite() || confidence !in 0.0..1.0)) return null
    phase = "processing"
    return Final(transcript, confidence?.takeUnless { it == -1.0 })
  }
  fun dispatchAllowed(now: Long) = phase == "processing" && now in startedAt until deadlineAt
  fun finish(operationId: String): Boolean {
    if (id != operationId || phase == "idle") return false
    phase = "idle"; return true
  }
  companion object {
    const val LISTEN_MS = 20_000L
    const val MAX_DURATION_MS = 90_000L
    fun canAcquireMicrophone(owner: String?, expires: Long, requested: String, now: Long) =
      owner == null || owner == requested || expires <= now
  }
}

/** Preserve the launcher-widget API while sharing validation with the lock-screen host. */
internal class VoiceWidgetSession(val id: String, val widgetId: Int, val startedAt: Long) {
  private val utterance = VoiceUtteranceSession(id, startedAt)
  val deadlineAt get() = utterance.deadlineAt
  val phase get() = utterance.phase
  data class Final(val transcript: String, val confidence: Double?)
  fun acceptFinal(raw: String, confidence: Double?, now: Long): Final? =
    utterance.acceptFinal(raw, confidence, now)?.let { Final(it.transcript, it.confidence) }
  fun dispatchAllowed(now: Long) = utterance.dispatchAllowed(now)
  fun finish(operationId: String) = utterance.finish(operationId)
  companion object {
    fun canAcquireMicrophone(owner: String?, expires: Long, requested: String, now: Long) =
      VoiceUtteranceSession.canAcquireMicrophone(owner, expires, requested, now)
  }
}
