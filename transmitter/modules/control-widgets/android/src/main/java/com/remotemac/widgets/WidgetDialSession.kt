package com.remotemac.widgets

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.sign

/** The random document identity lives in the immutable base Intent data, never in host metadata. */
internal data class WidgetDialIdentity(val widgetId: Int, val generation: String, val operationId: String?, val control: String) {
  fun uri() = "remotemac-widget://dial-input/$widgetId/$generation/${operationId ?: "-"}/$control"
  fun matches(currentDocument: String?, activeOperation: String?, activeWidget: Int?) =
    uri() == currentDocument && if (activeOperation == null) operationId == null
    else operationId == activeOperation && widgetId == activeWidget
  companion object {
    private const val UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
    private val format = Regex("^remotemac-widget://dial-input/([1-9][0-9]{0,9})/($UUID)/($UUID|-)/(volume|brightness)$")
    fun parse(uri: String?): WidgetDialIdentity? {
      val parts = uri?.let { format.matchEntire(it) }?.groupValues ?: return null
      val widget = parts[1].toIntOrNull()?.takeIf { it > 0 } ?: return null
      return WidgetDialIdentity(widget, parts[2], parts[3].takeUnless { it == "-" }, parts[4])
    }
  }
}

/** Revocation is synchronous in memory even if durable preference removal fails. */
internal class WidgetDialDocumentRegistry {
  private val documents = mutableMapOf<Int, String?>()
  fun register(identity: WidgetDialIdentity) { documents[identity.widgetId] = identity.uri() }
  fun revoke(widgetId: Int) { documents[widgetId] = null }
  fun matches(identity: WidgetDialIdentity, persisted: String?, owner: String?, widget: Int?): Boolean {
    if (documents.containsKey(identity.widgetId) && documents[identity.widgetId] != identity.uri()) return false
    return identity.matches(persisted, owner, widget)
  }
}

internal data class WidgetDialMetadata(val phase: Int, val sequence: Int, val stroke: Int,
  val x: Double, val y: Double, val downX: Double, val downY: Double, val createdAt: Long) {
  companion object {
    // Android 16's PAD_AFTER_NONE formatter emits whole coordinates as "250.".
    private val decimal = Regex("[0-9]+(?:\\.[0-9]*)?")
    fun parse(raw: String?): WidgetDialMetadata? {
      if (raw == null || raw.length > 512) return null
      val parts = raw.split(',')
      if (parts.size != 9 || parts.any { !decimal.matches(it) }) return null
      val v = parts.map { it.toDoubleOrNull() ?: return null }
      if (v.any { !it.isFinite() } || listOf(0, 1, 2, 7).any { v[it] != floor(v[it]) } ||
        v[0] !in 0.0..3.0 || v[1] !in 1.0..16_777_215.0 || v[2] !in 1.0..16_777_215.0 ||
        (3..6).any { v[it] !in 0.0..300.0 } || v[7] !in 0.0..100_000.0 || v[8] < 0 || v[8] >= 86_400) return null
      return WidgetDialMetadata(v[0].toInt(), v[1].toInt(), v[2].toInt(), v[3], v[4], v[5], v[6],
        ((v[7] * 86_400 + v[8]) * 1_000).toLong())
    }
  }
}

internal data class WidgetDialInput(val createdAt: Long, val start: Boolean = false, val toggle: Boolean = false, val steps: Int = 0)

/** One policy per rendered document. No queued input survives connection or a redraw. */
internal class WidgetDialInputPolicy {
  private var sequence = 0
  private var stroke = 0
  private var admittedStroke: Int? = null
  private var center = false
  private var downX = 0.0
  private var downY = 0.0
  private var ready = false
  private val angle = WidgetDialAngle()
  private fun reset() { admittedStroke = null; center = false; angle.reset() }
  fun accept(raw: String?, now: Long, ready: Boolean, idle: Boolean): WidgetDialInput? {
    if (this.ready != ready) { this.ready = ready; reset() }
    val event = WidgetDialMetadata.parse(raw) ?: run { reset(); return null }
    if (event.sequence <= sequence) return null
    sequence = event.sequence
    // Idle documents use whole epoch seconds to avoid a permanent animation loop. They cannot adjust the Mac.
    val maximumAge = if (ready) 250L else 1_250L
    if (now - event.createdAt !in -50L..maximumAge) { reset(); stroke = maxOf(stroke, event.stroke); return null }
    if (event.stroke < stroke) return null
    val newStroke = event.stroke > stroke
    if (newStroke) { reset(); stroke = event.stroke }
    if (event.phase == 3) { reset(); return null }
    if (event.phase == 0) {
      if (!newStroke) return null
      downX = event.downX; downY = event.downY
      center = centered(downX, downY) && centered(event.x, event.y)
      admittedStroke = event.stroke
      if (!center && ready) angle.begin(event.x, event.y)
      return WidgetDialInput(event.createdAt, start = idle && !center)
    }
    // A fast center down/up can coalesce into one paint. Ring movement never gets this exception.
    if (newStroke && event.phase == 2 && centered(event.downX, event.downY) && centered(event.x, event.y)) {
      reset(); return WidgetDialInput(event.createdAt, toggle = true)
    }
    // A coalesced quick ring tap may request connection only. It never supplies an angular origin.
    if (newStroke && event.phase == 2 && idle && !ready &&
      hypot(event.downX - 150, event.downY - 150) > 62 && hypot(event.x - 150, event.y - 150) > 62 &&
      hypot(event.x - event.downX, event.y - event.downY) <= 12) {
      reset(); return WidgetDialInput(event.createdAt, start = true)
    }
    if (admittedStroke != event.stroke) return null
    if (abs(event.downX - downX) > 1 || abs(event.downY - downY) > 1) { reset(); return null }
    if (center && !centered(event.x, event.y)) center = false
    val toggle = event.phase == 2 && center
    val steps = if (ready && !center && !centered(downX, downY)) angle.move(event.x, event.y) else 0
    if (event.phase == 2) reset()
    return WidgetDialInput(event.createdAt, toggle = toggle, steps = steps)
  }
  private fun centered(x: Double, y: Double) = hypot(x - 150, y - 150) <= 54
}

/** Angular motion outside the center; large jumps and dead-zone crossings reset the origin. */
private class WidgetDialAngle {
  private var previous: Double? = null
  private var fraction = 0.0
  fun reset() { previous = null; fraction = 0.0 }
  fun begin(x: Double, y: Double) { reset(); previous = angle(x, y) }
  fun move(x: Double, y: Double): Int {
    val next = angle(x, y)
    if (next == null) { reset(); return 0 }
    val old = previous; previous = next
    if (old == null) return 0
    var arc = next - old
    if (arc > PI) arc -= 2 * PI else if (arc < -PI) arc += 2 * PI
    if (abs(arc) > PI / 2 + 1e-9) { fraction = 0.0; return 0 }
    fraction += arc / (2 * PI / 64)
    val steps = (sign(fraction) * floor(abs(fraction) + 1e-9)).toInt().coerceIn(-16, 16)
    fraction -= steps
    return steps
  }
  private fun angle(x: Double, y: Double) = if (hypot(x - 150, y - 150) <= 62) null else atan2(y - 150, x - 150)
}

internal data class WidgetDialAdjustment(val operationId: String, val sequence: Int, val createdAt: Long, val control: String, val steps: Int)

internal class WidgetDialSession(val id: String, val widgetId: Int, private val startedAt: Long, wallClock: Long) {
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
  fun adjustment(control: String, steps: Int, now: Long, createdAt: Long): WidgetDialAdjustment? {
    if (!ready || !active(now) || control !in setOf("volume", "brightness") || steps == 0 || steps !in -16..16) return null
    lastActivity = now
    return WidgetDialAdjustment(id, ++sequence, createdAt, control, steps)
  }
  fun finish(owner: String): Boolean {
    if (owner != id || ended) return false
    ended = true; ready = false; return true
  }
  companion object { const val MAX_DURATION_MS = 80_000L; const val IDLE_MS = 30_000L }
}
