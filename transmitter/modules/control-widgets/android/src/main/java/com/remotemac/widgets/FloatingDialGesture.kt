package com.remotemac.widgets

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.sign

internal data class FloatingDialInput(val steps: Int = 0, val toggleMode: Boolean = false)
internal data class FloatingDialSample(val x: Double, val y: Double, val time: Long)

/** One physical stroke; a readiness transition, cancellation or second pointer ends it. */
internal class FloatingDialGesture {
  private var ready = false
  private var active = false
  private var center = false
  private var centerX = 0.0
  private var centerY = 0.0
  private var centerRadius = 0.0
  private var deadZone = 0.0
  private var touchSlop = 0.0
  private var downX = 0.0
  private var downY = 0.0
  private var previous: Double? = null
  private var fraction = 0.0

  fun setReady(value: Boolean) {
    if (ready != value) { ready = value; reset() }
  }

  fun reset() { active = false; center = false; previous = null; fraction = 0.0 }

  fun begin(x: Double, y: Double, cx: Double, cy: Double, centerRadius: Double,
    deadZone: Double, touchSlop: Double) {
    reset()
    if (listOf(x, y, cx, cy, centerRadius, deadZone, touchSlop).any { !it.isFinite() } ||
      centerRadius < 0 || deadZone < centerRadius || touchSlop < 0 || !hypot(x - cx, y - cy).isFinite()) return
    centerX = cx; centerY = cy; this.centerRadius = centerRadius
    this.deadZone = deadZone; this.touchSlop = touchSlop
    downX = x; downY = y; active = true
    center = hypot(x - cx, y - cy) <= centerRadius
    if (ready && !center) previous = angle(x, y)
  }

  fun move(x: Double, y: Double, pointers: Int = 1): Int {
    if (!active) return 0
    if (pointers != 1 || !x.isFinite() || !y.isFinite() || !hypot(x - centerX, y - centerY).isFinite()) {
      reset(); return 0
    }
    if (center) {
      if (hypot(x - downX, y - downY) > touchSlop || hypot(x - centerX, y - centerY) > centerRadius) reset()
      return 0
    }
    if (!ready) return 0
    val next = angle(x, y)
    if (next == null) { previous = null; fraction = 0.0; return 0 }
    val old = previous; previous = next
    if (old == null) return 0
    var arc = next - old
    if (arc > PI) arc -= 2 * PI else if (arc < -PI) arc += 2 * PI
    if (abs(arc) > PI / 2 + 1e-9) { fraction = 0.0; return 0 }
    fraction += arc / (2 * PI / 64)
    val steps = (sign(fraction) * floor(abs(fraction) + 1e-9)).toInt().coerceIn(-16, 16)
    fraction -= steps
    if (abs(fraction) < 1e-9) fraction = 0.0
    return steps
  }

  /** One dispatch per MotionEvent; capped excess is discarded, never queued for another event. */
  fun moveBatch(samples: List<FloatingDialSample>, now: Long, pointers: Int = 1): Int {
    if (pointers != 1 || samples.any { !isFresh(it.time, now) || !it.x.isFinite() || !it.y.isFinite() ||
        !hypot(it.x - centerX, it.y - centerY).isFinite() } ||
      samples.zipWithNext().any { (before, after) -> after.time < before.time }) {
      reset(); return 0
    }
    val total = samples.sumOf { move(it.x, it.y, pointers).toLong() }
    if (total !in -16L..16L) fraction = 0.0
    return total.coerceIn(-16L, 16L).toInt()
  }

  fun endBatch(samples: List<FloatingDialSample>, now: Long, pointers: Int = 1): FloatingDialInput {
    val result = FloatingDialInput(moveBatch(samples, now, pointers), samples.isNotEmpty() && active && center)
    reset()
    return result
  }

  private fun angle(x: Double, y: Double): Double? =
    if (hypot(x - centerX, y - centerY) <= deadZone) null else atan2(y - centerY, x - centerX)

  companion object {
    // MotionEvent uses uptimeMillis, which excludes deep sleep; never compare elapsedRealtime here.
    fun isFresh(time: Long, now: Long): Boolean = time >= 0 && now >= time && now - time <= 250
  }
}
