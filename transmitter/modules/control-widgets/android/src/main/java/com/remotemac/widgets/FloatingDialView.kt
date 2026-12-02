package com.remotemac.widgets

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.os.Bundle
import android.os.SystemClock
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.accessibility.AccessibilityNodeInfo
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.sin

/** An application-owned circular control. Moving the window belongs to a separate handle. */
internal class FloatingDialView(context: Context, initialMode: String,
  private val adjustment: (String, Int) -> Boolean,
  private val activity: () -> Unit,
  private val modeChanged: (String) -> Unit) : View(context) {
  private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
  private val gesture = FloatingDialGesture()
  private val accent = Color.rgb(220, 229, 213)
  private val muted = Color.rgb(155, 159, 150)
  private val border = Color.rgb(61, 66, 59)
  private val charcoal = Color.rgb(28, 32, 28)
  private var ready = false
  private var mode = if (initialMode == "brightness") "brightness" else "volume"
  private var pointer = -1
  private var travelled = 0
  private var status = ""
  private val clearStatus = Runnable { status = ""; updateDescription(); invalidate() }
  private val cx get() = width / 2f
  private val cy get() = height / 2f
  private val scale get() = min(width, height) / 300f

  init {
    isClickable = true
    isFocusable = true
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
    updateDescription()
  }

  fun setReady(value: Boolean) {
    if (value == ready) return
    ready = value
    gesture.setReady(value)
    cancelStroke()
    updateDescription()
    invalidate()
  }

  /** Geometry can change while disconnected, so cancellation must not depend on readiness. */
  fun cancelInput() {
    cancelStroke()
    parent?.requestDisallowInterceptTouchEvent(false)
    invalidate()
  }

  /** Brief feedback remains inside the center; the disc has no external status panel. */
  fun setStatus(message: String) {
    removeCallbacks(clearStatus)
    status = message.replace(Regex("\\s+"), " ").trim().take(80)
    updateDescription()
    invalidate()
    if (status.isNotEmpty()) postDelayed(clearStatus, 4_000)
  }

  private fun cancelStroke() { gesture.reset(); pointer = -1; travelled = 0 }

  private fun updateDescription() {
    contentDescription = "${if (mode == "volume") "Mac sound" else "Mac display brightness"} dial. " +
      "${if (ready) "Ready." else "Not connected. Touch to connect."} Tap the center to switch. " +
      "Spin clockwise to increase or anticlockwise to decrease." + if (status.isEmpty()) "" else " $status"
  }

  override fun performClick(): Boolean {
    super.performClick()
    cancelStroke()
    mode = if (mode == "volume") "brightness" else "volume"
    modeChanged(mode)
    activity()
    updateDescription()
    performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
    invalidate()
    return true
  }

  private fun applySteps(steps: Int) {
    if (steps == 0) return
    if (ready && adjustment(mode, steps)) travelled = (travelled + steps).coerceIn(-64, 64)
    else cancelStroke()
    invalidate()
  }

  private fun samples(event: MotionEvent, index: Int): List<FloatingDialSample> = buildList {
    for (sample in 0 until event.historySize) add(FloatingDialSample(event.getHistoricalX(index, sample).toDouble(),
      event.getHistoricalY(index, sample).toDouble(), event.getHistoricalEventTime(sample)))
    add(FloatingDialSample(event.getX(index).toDouble(), event.getY(index).toDouble(), event.eventTime))
  }

  override fun onTouchEvent(event: MotionEvent): Boolean {
    val now = SystemClock.uptimeMillis()
    if (event.actionMasked in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_MOVE, MotionEvent.ACTION_UP) &&
      !FloatingDialGesture.isFresh(event.eventTime, now)) {
      cancelStroke()
      if (event.actionMasked == MotionEvent.ACTION_UP) parent?.requestDisallowInterceptTouchEvent(false)
      invalidate()
      return true
    }
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        cancelStroke()
        parent?.requestDisallowInterceptTouchEvent(true)
        if (event.pointerCount == 1) {
          pointer = event.getPointerId(0)
          gesture.begin(event.x.toDouble(), event.y.toDouble(), cx.toDouble(), cy.toDouble(),
            (54 * scale).toDouble(), (62 * scale).toDouble(), ViewConfiguration.get(context).scaledTouchSlop.toDouble())
        }
        // Begin first: even a synchronous ready callback must discard this connecting stroke.
        activity()
        invalidate()
      }
      MotionEvent.ACTION_MOVE -> {
        val index = event.findPointerIndex(pointer)
        if (event.pointerCount != 1 || index < 0) cancelStroke()
        else {
          activity()
          // Preserve small arcs, while emitting once so overlapping asynchronous sends lose no substeps.
          if (pointer >= 0) applySteps(gesture.moveBatch(samples(event, index), now))
        }
      }
      MotionEvent.ACTION_UP -> {
        val index = event.findPointerIndex(pointer)
        if (index >= 0 && event.pointerCount == 1) {
          activity()
          val result = gesture.endBatch(samples(event, index), now)
          applySteps(result.steps)
          if (result.toggleMode) performClick()
        }
        cancelStroke()
        parent?.requestDisallowInterceptTouchEvent(false)
        invalidate()
      }
      MotionEvent.ACTION_POINTER_DOWN, MotionEvent.ACTION_POINTER_UP -> { cancelStroke(); invalidate() }
      MotionEvent.ACTION_CANCEL, MotionEvent.ACTION_OUTSIDE -> {
        cancelStroke()
        parent?.requestDisallowInterceptTouchEvent(false)
        invalidate()
      }
    }
    // Keep ownership after DOWN even when the pointer moves beyond the disc or connection drops.
    return true
  }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    cancelStroke()
  }

  override fun onDetachedFromWindow() {
    removeCallbacks(clearStatus)
    cancelStroke()
    parent?.requestDisallowInterceptTouchEvent(false)
    super.onDetachedFromWindow()
  }

  override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
    super.onInitializeAccessibilityNodeInfo(info)
    if (ready) {
      info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_FORWARD)
      info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_BACKWARD)
    }
  }

  override fun performAccessibilityAction(action: Int, arguments: Bundle?): Boolean {
    val steps = when (action) {
      AccessibilityNodeInfo.ACTION_SCROLL_FORWARD -> 4
      AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD -> -4
      else -> 0
    }
    if (steps == 0) return super.performAccessibilityAction(action, arguments)
    cancelStroke()
    val wasReady = ready
    activity()
    return wasReady && ready && adjustment(mode, steps)
  }

  private fun text(canvas: Canvas, value: String, y: Float, size: Float, color: Int) {
    paint.style = Paint.Style.FILL
    paint.color = color
    paint.textSize = size * scale
    paint.textAlign = Paint.Align.CENTER
    canvas.drawText(value, cx, y, paint)
  }

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    paint.style = Paint.Style.FILL
    paint.color = charcoal
    canvas.drawCircle(cx, cy, 147 * scale, paint)
    paint.color = border
    paint.style = Paint.Style.STROKE
    paint.strokeWidth = scale
    canvas.drawCircle(cx, cy, 133 * scale, paint)
    for (index in 0 until 48) {
      val angle = index * 2 * PI / 48 - PI / 2
      val ordinal = if (travelled >= 0) index else (48 - index) % 48
      paint.color = if (ready && ordinal < abs(travelled) * 48 / 64) accent else muted
      paint.strokeWidth = 2 * scale
      canvas.drawLine(cx + cos(angle).toFloat() * 115 * scale, cy + sin(angle).toFloat() * 115 * scale,
        cx + cos(angle).toFloat() * 126 * scale, cy + sin(angle).toFloat() * 126 * scale, paint)
    }
    paint.style = Paint.Style.FILL
    paint.color = accent
    canvas.drawCircle(cx, cy, 54 * scale, paint)
    text(canvas, if (mode == "volume") "♪" else "☼", cy - 9 * scale, 31f, charcoal)
    text(canvas, if (mode == "volume") "Sound" else "Light", cy + 16 * scale, 17f, charcoal)
    val hint = status.ifEmpty { if (ready) "TAP TO SWITCH" else "TOUCH TO CONNECT" }
    text(canvas, if (hint.length > 24) hint.take(21) + "…" else hint, cy + 32 * scale, 6f, charcoal)
  }
}
