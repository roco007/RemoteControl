package com.remotemac.widgets

internal data class FloatingDialAdjustment(val operationId: String, val sequence: Int, val createdAt: Long, val control: String, val steps: Int)

/** A connection is bounded independently of the persistent visible disc. */
internal class FloatingDialSession(val id: String, private val startedAt: Long, wallClock: Long) {
  val deadlineAt = wallClock + MAX_DURATION_MS
  var ready = false
    private set
  private var ended = false
  private var sequence = 0
  private var lastActivity = startedAt
  fun active(now: Long) = !ended && now >= startedAt && now - startedAt < MAX_DURATION_MS &&
    (!ready || now - lastActivity < IDLE_MS)
  fun setReady(owner: String, value: Boolean, now: Long): Boolean {
    if (owner != id || !active(now)) return false
    if (ready != value) { ready = value; lastActivity = now }
    return true
  }
  fun touch(now: Long): Boolean {
    if (!ready || !active(now)) return false
    lastActivity = now; return true
  }
  fun adjustment(control: String, steps: Int, now: Long, wallClock: Long): FloatingDialAdjustment? {
    if (!ready || !active(now) || control !in setOf("volume", "brightness") || steps == 0 || steps !in -16..16) return null
    lastActivity = now
    return FloatingDialAdjustment(id, ++sequence, wallClock, control, steps)
  }
  fun finish(owner: String): Boolean {
    if (owner != id || ended) return false
    ended = true; ready = false; return true
  }
  companion object { const val MAX_DURATION_MS = 80_000L; const val IDLE_MS = 30_000L }
}

internal object FloatingDialAdmission {
  fun widgetToggle(action: String?, expected: String, id: Int, data: String?, registered: Boolean, redelivered: Boolean) =
    action == expected && id > 0 && data == "remotemac-widget://floating/$id" && registered && !redelivered
}

internal data class FloatingDialBounds(val diameter: Int, val height: Int, val minX: Int, val minY: Int, val maxX: Int, val maxY: Int) {
  fun clamp(x: Int, y: Int) = x.coerceIn(minX, maxX) to y.coerceIn(minY, maxY)
  companion object {
    fun fit(width: Int, height: Int, left: Int, top: Int, right: Int, bottom: Int,
      preferredDiameter: Int, controls: Int, margin: Int): FloatingDialBounds? {
      if (listOf(width, height, preferredDiameter).any { it <= 0 } || listOf(left, top, right, bottom, controls, margin).any { it < 0 }) return null
      val diameter = minOf(preferredDiameter, width - left - right - 2 * margin, height - top - bottom - controls - 2 * margin)
      // Separate move/close targets must both fit above the disc.
      if (diameter <= 0 || diameter < controls * 2 + margin) return null
      return FloatingDialBounds(diameter, diameter + controls, left + margin, top + margin,
        width - right - margin - diameter, height - bottom - margin - diameter - controls)
    }
  }
}
