package com.remotemac.widgets

/** Connection ownership is bounded independently of the persistent visible panel. */
internal class FloatingMouseSession(val id: String, private val started: Long, wallStarted: Long) {
  val deadlineAt = wallStarted + MAX_DURATION_MS
  var ready = false; private set
  var ending = false; private set
  var ended = false; private set
  private var endingAt = Long.MAX_VALUE
  private var lastInput = started
  private var sequence = 0
  fun active(now: Long) = !ending && !ended && now >= started && now - started < MAX_DURATION_MS && (!ready || now - lastInput < IDLE_MS)
  fun touch(now: Long): Boolean {
    if (!active(now)) return false
    lastInput = now; return true
  }
  fun setReady(owner: String, value: Boolean, now: Long): Boolean {
    if (owner != id || !active(now)) return false
    ready = value; lastInput = now; return true
  }
  fun event(input: Map<String, Any>, now: Long, wall: Long): Map<String, Any>? {
    if (ended || sequence == Int.MAX_VALUE) return null
    val kind = input["kind"] as? String ?: return null
    val fields = when (kind) {
      "move", "scroll" -> setOf("kind", "dx", "dy")
      "click" -> setOf("kind", "button", "count")
      "down", "up" -> setOf("kind", "button", "pressId")
      "navigate", "arrow" -> setOf("kind", "direction")
      "cancel" -> setOf("kind")
      else -> return null
    }
    if (input.keys != fields) return null
    when (kind) {
      "move", "scroll" -> for (key in listOf("dx", "dy")) {
        val number = (input[key] as? Number)?.toDouble() ?: return null
        if (!number.isFinite() || number !in -160.0..160.0) return null
      }
      "click", "down", "up" -> {
        if (input["button"] !in setOf("left", "right")) return null
        val key = if (kind == "click") "count" else "pressId"
        val value = (input[key] as? Number)?.toDouble() ?: return null
        if (!value.isFinite() || value % 1.0 != 0.0 || value < 1 || value > if (kind == "click") 2 else Int.MAX_VALUE) return null
      }
      "navigate", "arrow" -> if (input["direction"] !in setOf("left", "right", "up", "down")) return null
    }
    // Releases remain deliverable while the shared JS owner is performing bounded cleanup.
    val release = kind == "up" || kind == "cancel"
    if (!release && (!ready || !active(now))) return null
    if (release && !ending && !active(now)) return null
    sequence += 1
    if (!release) lastInput = now
    return input + mapOf("operationId" to id, "sequence" to sequence, "createdAt" to wall)
  }
  fun beginEnding(owner: String, now: Long): Boolean {
    if (owner != id || ending || ended) return false
    ending = true; ready = false; endingAt = minOf(now + CLEANUP_MS, started + MAX_DURATION_MS + CLEANUP_MS)
    return true
  }
  fun endingExpired(now: Long) = ending && now >= endingAt
  fun cleanupRemaining(now: Long) = (endingAt - now).coerceIn(0, CLEANUP_MS)
  fun finish(owner: String): Boolean {
    if (owner != id || ended) return false
    ended = true; ready = false; return true
  }
  companion object { const val MAX_DURATION_MS = 80_000L; const val IDLE_MS = 30_000L; const val CLEANUP_MS = 8_000L }
}

internal data class FloatingMouseBounds(val width: Int, val height: Int, val minX: Int, val minY: Int, val maxX: Int, val maxY: Int) {
  fun clamp(x: Int, y: Int) = x.coerceIn(minX, maxX) to y.coerceIn(minY, maxY)
  companion object {
    fun fit(screenWidth: Int, screenHeight: Int, left: Int, top: Int, right: Int, bottom: Int,
      preferredWidth: Int, preferredHeight: Int, minimumWidth: Int, minimumHeight: Int, margin: Int): FloatingMouseBounds? {
      if (listOf(screenWidth, screenHeight, preferredWidth, preferredHeight, minimumWidth, minimumHeight).any { it <= 0 } ||
        listOf(left, top, right, bottom, margin).any { it < 0 }) return null
      val availableWidth = screenWidth - left - right - margin * 2
      val availableHeight = screenHeight - top - bottom - margin * 2
      if (availableWidth < minimumWidth || availableHeight < minimumHeight) return null
      val width = minOf(preferredWidth, availableWidth); val height = minOf(preferredHeight, availableHeight)
      return FloatingMouseBounds(width, height, left + margin, top + margin,
        screenWidth - right - margin - width, screenHeight - bottom - margin - height)
    }
  }
}

internal object FloatingMouseAdmission {
  fun widgetToggle(action: String?, expected: String, id: Int, data: String?, registered: Boolean, redelivery: Boolean) =
    !redelivery && registered && id > 0 && action == expected && data == "remotemac-widget://mouse/$id"
}
