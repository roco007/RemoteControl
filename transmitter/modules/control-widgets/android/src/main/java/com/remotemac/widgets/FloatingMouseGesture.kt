package com.remotemac.widgets

import kotlin.math.abs
import kotlin.math.hypot

internal enum class MouseZone { PAD, LEFT, RIGHT, DOUBLE, NAV_LEFT, NAV_RIGHT, NAV_UP, NAV_DOWN,
  ARROW_LEFT, ARROW_RIGHT, ARROW_UP, ARROW_DOWN, IGNORE }
internal data class MousePoint(val id: Int, val x: Double, val y: Double)
internal data class MouseFrame(val time: Long, val points: List<MousePoint>)
internal data class MouseBounds(val left: Double, val top: Double, val right: Double, val bottom: Double) {
  fun contains(x: Double, y: Double) = x in left..right && y in top..bottom
}

/** Shared drawing and hit-test geometry, in dp. */
internal class MousePanelLayout(val width: Double, val height: Double) {
  private val clickTop = height - 128.0
  val surface = MouseBounds(0.0, 48.0, width, clickTop - 92.0)
  val close = MouseBounds(width - 48.0, 0.0, width, 48.0)
  private fun fourth(index: Int, top: Double, bottom: Double) = MouseBounds(8.0 + index * (width - 16.0) / 4,
    top, 8.0 + (index + 1) * (width - 16.0) / 4, bottom)
  fun navigation(index: Int) = fourth(index, clickTop - 66.0, clickTop - 14.0)
  fun button(zone: MouseZone): MouseBounds {
    val left = (width - 48.0) / 2
    return when (zone) {
      MouseZone.LEFT -> MouseBounds(0.0, clickTop, left, clickTop + 64.0)
      MouseZone.DOUBLE -> MouseBounds(left, clickTop, left + 48.0, clickTop + 64.0)
      else -> MouseBounds(left + 48.0, clickTop, width, clickTop + 64.0)
    }
  }
  fun arrow(index: Int) = fourth(index, height - 56.0, height - 4.0)
  fun role(x: Double, y: Double): Pair<MouseZone, MouseBounds> {
    if (surface.contains(x, y)) return MouseZone.PAD to surface
    for ((index, zone) in NAVIGATION.withIndex()) if (navigation(index).contains(x, y)) return zone to navigation(index)
    for (zone in listOf(MouseZone.LEFT, MouseZone.DOUBLE, MouseZone.RIGHT)) if (button(zone).contains(x, y)) return zone to button(zone)
    for ((index, zone) in ARROWS.withIndex()) if (arrow(index).contains(x, y)) return zone to arrow(index)
    return MouseZone.IGNORE to MouseBounds(0.0, 0.0, width, height)
  }
  companion object {
    val NAVIGATION = listOf(MouseZone.NAV_LEFT, MouseZone.NAV_RIGHT, MouseZone.NAV_UP, MouseZone.NAV_DOWN)
    val ARROWS = listOf(MouseZone.ARROW_LEFT, MouseZone.ARROW_RIGHT, MouseZone.ARROW_UP, MouseZone.ARROW_DOWN)
  }
}

internal class FloatingMouseGesture {
  private data class Contact(var point: MousePoint, var zone: MouseZone, val bounds: MouseBounds,
    val origin: MousePoint, val time: Long, var tappable: Boolean = true, var pressId: Int? = null)
  private val contacts = linkedMapOf<Int, Contact>()
  private var ready = false
  private var active = false
  private var nextPressId = 1
  private var anchorX = 0.0
  private var anchorY = 0.0
  private var motionStarted = false
  private var latestTime = 0L
  private var minimumDownTime = 0L

  fun setReady(value: Boolean, now: Long = 0): List<Map<String, Any>> {
    if (ready == value) return emptyList()
    val released = cancel(now); ready = value
    return released
  }

  fun cancel(now: Long = latestTime): List<Map<String, Any>> {
    minimumDownTime = maxOf(minimumDownTime, now)
    val output = mutableListOf<Map<String, Any>>()
    // Cancel invalidates pending async DOWN admission before an UP could look like a quick click.
    if (active || contacts.isNotEmpty()) output += mapOf("kind" to "cancel")
    output += contacts.values.mapNotNull { release(it) }
    contacts.clear(); active = false; motionStarted = false
    return output
  }

  fun begin(point: MousePoint, zone: MouseZone, bounds: MouseBounds, time: Long, now: Long): List<Map<String, Any>> {
    val output = cancel().toMutableList()
    if (!ready || time < minimumDownTime || !fresh(time, now) || !valid(point)) return output
    active = true; latestTime = time
    output += add(point, zone, bounds, time, now)
    return output
  }

  fun add(point: MousePoint, zone: MouseZone, bounds: MouseBounds, time: Long, now: Long): List<Map<String, Any>> {
    if (!active || !ready) return emptyList()
    if (!fresh(time, now) || time < latestTime || !valid(point) || contacts.containsKey(point.id)) return cancel()
    latestTime = time
    val duplicateButton = button(zone)?.let { button -> contacts.values.any { button(it.zone) == button && it.pressId != null } } == true
    val contact = Contact(point, if (duplicateButton) MouseZone.IGNORE else zone, bounds, point, time)
    contacts[point.id] = contact
    if (pads().size > 2) return cancel()
    val button = button(contact.zone)
    if (pads().size > 1 || button != null || contacts.values.any { it.pressId != null }) pads().forEach { it.tappable = false }
    reanchor()
    if (button != null) {
      if (nextPressId == Int.MAX_VALUE) return cancel()
      val press = nextPressId++; contact.pressId = press
      return listOf(mapOf("kind" to "down", "button" to button, "pressId" to press))
    }
    return emptyList()
  }

  /** All historical samples are admitted before state changes; one event never replays old motion. */
  fun update(frames: List<MouseFrame>, now: Long): List<Map<String, Any>> {
    if (!active || !ready || frames.isEmpty()) return emptyList()
    if (frames.first().time < latestTime || frames.zipWithNext().any { (a, b) -> b.time < a.time } ||
      frames.any { !fresh(it.time, now) || it.points.any { p -> !valid(p) } ||
        it.points.map { p -> p.id }.toSet().size != it.points.size || !it.points.map { p -> p.id }.containsAll(contacts.keys) }) return cancel()
    val output = mutableListOf<Map<String, Any>>()
    for (frame in frames) {
      latestTime = frame.time
      val points = frame.points.associateBy { it.id }
      for (contact in contacts.values) {
        contact.point = points.getValue(contact.point.id)
        if (hypot(contact.point.x - contact.origin.x, contact.point.y - contact.origin.y) > 7.0) contact.tappable = false
      }
      val pads = pads()
      if (pads.isNotEmpty()) {
        val x = pads.sumOf { it.point.x } / pads.size; val y = pads.sumOf { it.point.y } / pads.size
        val dx = x - anchorX; val dy = y - anchorY
        if (abs(dx) > 160 || abs(dy) > 160) {
          pads.forEach { it.tappable = false }; reanchor()
        } else if (motionStarted || hypot(dx, dy) >= if (pads.size == 2) 5.0 else 2.0) {
          motionStarted = true; anchorX = x; anchorY = y
          if (dx != 0.0 || dy != 0.0) appendMotion(output, if (pads.size == 2) "scroll" else "move", dx, dy)
        }
      }
      // Movement precedes a button release, including a held finger sliding off its control.
      for (contact in contacts.values) if (contact.zone != MouseZone.PAD &&
        !contact.bounds.contains(contact.point.x, contact.point.y)) {
        if (contact.pressId != null) { output += cancel(); return output }
        release(contact)?.let(output::add)
        contact.zone = MouseZone.IGNORE; contact.tappable = false
      }
    }
    return output
  }

  fun up(id: Int, time: Long, now: Long): List<Map<String, Any>> {
    if (!active) return emptyList()
    if (!fresh(time, now) || time < latestTime) return cancel()
    val contact = contacts.remove(id) ?: return emptyList()
    latestTime = time
    val released = release(contact)
    val result = when {
      released != null -> listOf(released)
      contact.zone == MouseZone.PAD && contact.tappable && time - contact.time <= 230 &&
        contacts.values.none { it.pressId != null } -> listOf(mapOf("kind" to "click", "button" to "left", "count" to 1))
      contact.zone != MouseZone.PAD && contact.tappable && contact.bounds.contains(contact.point.x, contact.point.y) -> {
        val action = discrete(contact.zone)
        if (action == null) emptyList() else cancel() + action
      }
      else -> emptyList()
    }
    reanchor()
    if (contacts.isEmpty()) active = false
    return result
  }

  /** Accessibility activation keeps the same uniquely identified press/release contract. */
  fun activate(zone: MouseZone): List<Map<String, Any>> {
    if (!ready) return emptyList()
    val output = cancel().toMutableList()
    val button = button(zone)
    if (button != null && nextPressId < Int.MAX_VALUE) {
      val press = nextPressId++
      output += mapOf("kind" to "down", "button" to button, "pressId" to press)
      output += mapOf("kind" to "up", "button" to button, "pressId" to press)
    } else discrete(zone)?.let(output::add)
    return output
  }

  fun pressed(zone: MouseZone) = contacts.values.any { it.zone == zone }
  private fun pads() = contacts.values.filter { it.zone == MouseZone.PAD }
  private fun reanchor() {
    val points = pads(); motionStarted = false
    if (points.isNotEmpty()) { anchorX = points.sumOf { it.point.x } / points.size; anchorY = points.sumOf { it.point.y } / points.size }
  }
  private fun release(contact: Contact): Map<String, Any>? {
    val id = contact.pressId ?: return null
    contact.pressId = null
    return mapOf("kind" to "up", "button" to checkNotNull(button(contact.zone)), "pressId" to id)
  }
  private fun button(zone: MouseZone) = when (zone) { MouseZone.LEFT -> "left"; MouseZone.RIGHT -> "right"; else -> null }
  private fun discrete(zone: MouseZone): Map<String, Any>? = when (zone) {
    MouseZone.DOUBLE -> mapOf("kind" to "click", "button" to "left", "count" to 2)
    MouseZone.NAV_LEFT, MouseZone.NAV_RIGHT, MouseZone.NAV_UP, MouseZone.NAV_DOWN ->
      mapOf("kind" to "navigate", "direction" to zone.name.removePrefix("NAV_").lowercase())
    MouseZone.ARROW_LEFT, MouseZone.ARROW_RIGHT, MouseZone.ARROW_UP, MouseZone.ARROW_DOWN ->
      mapOf("kind" to "arrow", "direction" to zone.name.removePrefix("ARROW_").lowercase())
    else -> null
  }
  private fun valid(point: MousePoint) = point.id >= 0 && point.x.isFinite() && point.y.isFinite()
  private fun appendMotion(output: MutableList<Map<String, Any>>, kind: String, dx: Double, dy: Double) {
    val last = output.lastOrNull()
    if (last?.get("kind") == kind) {
      output[output.lastIndex] = mapOf("kind" to kind, "dx" to ((last["dx"] as Double) + dx).coerceIn(-160.0, 160.0),
        "dy" to ((last["dy"] as Double) + dy).coerceIn(-160.0, 160.0))
    } else output += mapOf("kind" to kind, "dx" to dx, "dy" to dy)
  }
  companion object { fun fresh(time: Long, now: Long) = time >= 0 && now >= time && now - time <= 250 }
}
