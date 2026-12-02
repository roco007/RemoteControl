package com.remotemac.widgets

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.os.Bundle
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import android.view.accessibility.AccessibilityNodeInfo
import kotlin.math.hypot

/** One pointer router owns the complete panel, including button-plus-pad dragging. */
internal class FloatingMouseView(context: Context,
  private val emit: (Map<String, Any>) -> Boolean,
  private val activity: () -> Unit,
  private val moveBy: (Float, Float) -> Unit,
  private val close: () -> Unit,
  private val movable: Boolean = true) : View(context) {
  private val policy = FloatingMouseGesture()
  private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
  private val padColor = Color.rgb(27, 30, 28)
  private val textColor = Color.rgb(230, 234, 228)
  private val muted = Color.rgb(156, 166, 157)
  private val accent = Color.rgb(219, 228, 215)
  private val border = Color.rgb(53, 60, 54)
  private var ready = false
  private var generation = 0L
  private var inputStream = false
  private var status = ""
  private var header = 0 // 1: move, 2: close; pad input cannot migrate into a header drag.
  private var headerPointer = -1
  private var rawX = 0f
  private var rawY = 0f
  private var headerX = 0f
  private var headerY = 0f
  private val clearStatus = Runnable { status = ""; updateDescription(); invalidate() }
  private val density get() = resources.displayMetrics.density
  private val w get() = width / density.toDouble()
  private val h get() = height / density.toDouble()
  private val panelLayout get() = MousePanelLayout(w, h)
  private val navTop get() = navigation(0).top
  private val surface get() = panelLayout.surface
  private val closeBounds get() = panelLayout.close
  private fun navigation(index: Int) = panelLayout.navigation(index)
  private fun button(zone: MouseZone) = panelLayout.button(zone)
  private fun arrow(index: Int) = panelLayout.arrow(index)
  private fun role(x: Double, y: Double) = panelLayout.role(x, y)

  init { isFocusable = true; importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES; updateDescription() }

  fun setReady(value: Boolean) {
    if (ready == value) return
    deliver(policy.setReady(value, SystemClock.uptimeMillis())); ready = value; generation++
    header = 0; headerPointer = -1; inputStream = false
    updateDescription(); invalidate()
  }
  fun setStatus(message: String) {
    removeCallbacks(clearStatus)
    status = message.replace(Regex("\\s+"), " ").trim().take(120)
    updateDescription(); invalidate()
    if (status.isNotEmpty()) postDelayed(clearStatus, 4_000)
  }
  fun cancelInput() = cancelInputAt(SystemClock.uptimeMillis())
  private fun cancelInputAt(time: Long) {
    generation++; header = 0; headerPointer = -1; inputStream = false
    deliver(policy.cancel(time))
    parent?.requestDisallowInterceptTouchEvent(false)
    invalidate()
  }
  private fun deliver(events: List<Map<String, Any>>) {
    var failed = false
    for (event in events) {
      val release = event["kind"] == "up" || event["kind"] == "cancel"
      if (event["kind"] == "cancel") inputStream = false
      if (failed && !release) continue
      if (!runCatching { emit(event) }.getOrDefault(false)) { failed = true; inputStream = false }
    }
    if (failed) policy.cancel().forEach { runCatching { emit(it) } }
    invalidate()
  }
  private fun point(event: MotionEvent, index: Int) = MousePoint(event.getPointerId(index),
    event.getX(index) / density.toDouble(), event.getY(index) / density.toDouble())
  private fun frames(event: MotionEvent): List<MouseFrame> = buildList {
    for (sample in 0 until event.historySize) add(MouseFrame(event.getHistoricalEventTime(sample),
      (0 until event.pointerCount).map { index -> MousePoint(event.getPointerId(index),
        event.getHistoricalX(index, sample) / density.toDouble(), event.getHistoricalY(index, sample) / density.toDouble()) }))
    add(MouseFrame(event.eventTime, (0 until event.pointerCount).map { point(event, it) }))
  }

  override fun onTouchEvent(event: MotionEvent): Boolean {
    val now = SystemClock.uptimeMillis()
    if (event.actionMasked == MotionEvent.ACTION_CANCEL || event.actionMasked == MotionEvent.ACTION_OUTSIDE ||
      !FloatingMouseGesture.fresh(event.eventTime, now)) { cancelInput(); return true }
    if (event.actionMasked == MotionEvent.ACTION_DOWN) {
      cancelInputAt(event.eventTime); parent?.requestDisallowInterceptTouchEvent(true)
      val p = point(event, 0)
      if (p.y in 0.0..48.0) {
        header = if (closeBounds.contains(p.x, p.y)) 2 else if (movable) 1 else 0
        if (header == 0) { parent?.requestDisallowInterceptTouchEvent(false); return true }
        headerPointer = p.id; rawX = event.rawX; rawY = event.rawY; headerX = event.x; headerY = event.y
      } else {
        val (zone, bounds) = role(p.x, p.y)
        inputStream = zone != MouseZone.IGNORE
        deliver(policy.begin(p, zone, bounds, event.eventTime, now))
        if (zone != MouseZone.IGNORE) activity()
      }
      return true
    }
    if (header != 0) {
      if (event.pointerCount != 1 || event.getPointerId(0) != headerPointer ||
        event.actionMasked == MotionEvent.ACTION_POINTER_DOWN || event.actionMasked == MotionEvent.ACTION_POINTER_UP) { cancelInput(); return true }
      if (event.actionMasked == MotionEvent.ACTION_MOVE) {
        if (header == 1) {
          val dx = event.rawX - rawX; val dy = event.rawY - rawY
          rawX = event.rawX; rawY = event.rawY
          moveBy(dx, dy)
        } else if (hypot(event.x - headerX, event.y - headerY) > 7 * density) cancelInput()
      } else if (event.actionMasked == MotionEvent.ACTION_UP) {
        val doClose = header == 2 && closeBounds.contains(event.x / density.toDouble(), event.y / density.toDouble())
        cancelInput()
        if (doClose) close()
      }
      return true
    }
    // A canceled header drag or reset stroke cannot start a connection from its remaining MOVE/UP.
    if (!inputStream) return true
    when (event.actionMasked) {
      MotionEvent.ACTION_MOVE -> { activity(); deliver(policy.update(frames(event), SystemClock.uptimeMillis())) }
      MotionEvent.ACTION_POINTER_DOWN -> {
        activity(); deliver(policy.update(frames(event), SystemClock.uptimeMillis()))
        val p = point(event, event.actionIndex); val (zone, bounds) = role(p.x, p.y)
        deliver(policy.add(p, zone, bounds, event.eventTime, SystemClock.uptimeMillis()))
      }
      MotionEvent.ACTION_POINTER_UP, MotionEvent.ACTION_UP -> {
        activity(); deliver(policy.update(frames(event), SystemClock.uptimeMillis()))
        deliver(policy.up(event.getPointerId(event.actionIndex), event.eventTime, SystemClock.uptimeMillis()))
        if (event.actionMasked == MotionEvent.ACTION_UP) {
          inputStream = false
          parent?.requestDisallowInterceptTouchEvent(false)
        }
      }
    }
    return true
  }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh); cancelInput()
  }
  override fun onDetachedFromWindow() {
    removeCallbacks(clearStatus); cancelInput(); super.onDetachedFromWindow()
  }
  private fun updateDescription() {
    contentDescription = "Touchpad. ${if (ready) "Touch to move. Tap anywhere to click." else "Not connected. Touch to connect."} " +
      "One pad finger moves; two pad fingers scroll. Hold a click button and move another finger on the pad to drag. $status"
  }
  override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
    super.onInitializeAccessibilityNodeInfo(info)
    info.addAction(AccessibilityNodeInfo.AccessibilityAction(ACTION_CLOSE, "Close Mouse panel"))
    if (ready) accessibilityZones.forEachIndexed { index, (_, label) ->
      info.addAction(AccessibilityNodeInfo.AccessibilityAction(ACTION_FIRST + index, label))
    }
  }
  override fun performAccessibilityAction(action: Int, arguments: Bundle?): Boolean {
    if (action == ACTION_CLOSE) { cancelInput(); close(); return true }
    val zone = accessibilityZones.getOrNull(action - ACTION_FIRST)?.first
      ?: return super.performAccessibilityAction(action, arguments)
    val before = generation; val wasReady = ready
    activity()
    if (!wasReady || !ready || before != generation) return false
    deliver(policy.activate(zone)); return true
  }
  private fun text(canvas: Canvas, label: String, x: Double, y: Double, size: Float, color: Int,
    align: Paint.Align = Paint.Align.LEFT) {
    paint.style = Paint.Style.FILL; paint.color = color; paint.textSize = size; paint.textAlign = align
    canvas.drawText(label, x.toFloat(), y.toFloat(), paint)
  }
  private fun rectangle(canvas: Canvas, bounds: MouseBounds, color: Int, radius: Float = 0f) {
    paint.style = Paint.Style.FILL; paint.color = color
    canvas.drawRoundRect(RectF(bounds.left.toFloat(), bounds.top.toFloat(), bounds.right.toFloat(), bounds.bottom.toFloat()), radius, radius, paint)
  }
  private fun divider(canvas: Canvas, x1: Double, y1: Double, x2: Double, y2: Double) {
    paint.color = border; paint.style = Paint.Style.STROKE; paint.strokeWidth = 1f
    canvas.drawLine(x1.toFloat(), y1.toFloat(), x2.toFloat(), y2.toFloat(), paint)
  }
  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    val save = canvas.save(); canvas.scale(density, density)
    rectangle(canvas, MouseBounds(0.0, 0.0, w, h), Color.rgb(16, 18, 17))
    rectangle(canvas, MouseBounds(0.0, 0.0, w, surface.bottom), padColor, 16f)
    text(canvas, "Touchpad", 16.0, 29.0, 12f, muted)
    if (movable) text(canvas, "⠿", 89.0, 29.0, 16f, muted)
    text(canvas, "×", w - 24.0, 32.0, 24f, muted, Paint.Align.CENTER)
    val center = (surface.top + surface.bottom) / 2
    text(canvas, "↖", w / 2, center - 22, 49f, accent, Paint.Align.CENTER)
    text(canvas, if (ready) "Touch to move." else "Touch to connect.", w / 2, center + 16, 21f, textColor, Paint.Align.CENTER)
    val subtitle = status.ifEmpty { if (ready) "Tap anywhere to click." else "Connect to your saved Mac." }
    val limit = ((w - 24) / 6.5).toInt().coerceAtLeast(12)
    text(canvas, if (subtitle.length > limit) subtitle.take(limit - 1) + "…" else subtitle,
      w / 2, center + 41, 11f, muted, Paint.Align.CENTER)
    text(canvas, "ONE FINGER", 16.0, navTop - 12, 8f, muted)
    text(canvas, "Move", 76.0, navTop - 12, 10f, muted)
    text(canvas, "TWO FINGERS", w / 2 + 2, navTop - 12, 8f, muted)
    text(canvas, "Scroll", w / 2 + 71, navTop - 12, 10f, muted)
    for ((index, zone) in navigationZones.withIndex()) {
      val bounds = navigation(index)
      if (policy.pressed(zone)) rectangle(canvas, bounds, border, 7f)
      if (index > 0) divider(canvas, bounds.left, bounds.top + 6, bounds.left, bounds.bottom - 6)
      val x = (bounds.left + bounds.right) / 2
      text(canvas, listOf("←", "→", "↑", "↓")[index], x, navTop + 23, 21f, accent, Paint.Align.CENTER)
      text(canvas, listOf("CTRL + LEFT", "CTRL + RIGHT", "CTRL + UP", "CTRL + DOWN")[index], x, navTop + 40, 8f, muted, Paint.Align.CENTER)
    }
    for (zone in listOf(MouseZone.LEFT, MouseZone.DOUBLE, MouseZone.RIGHT)) {
      val bounds = button(zone)
      if (policy.pressed(zone)) rectangle(canvas, bounds, border, 7f)
      if (zone != MouseZone.LEFT) divider(canvas, bounds.left, bounds.top, bounds.left, bounds.bottom)
      val x = (bounds.left + bounds.right) / 2
      if (zone == MouseZone.DOUBLE) text(canvas, "×2", x, bounds.top + 39, 17f, muted, Paint.Align.CENTER)
      else {
        text(canvas, if (zone == MouseZone.LEFT) "Left click" else "Right click", x, bounds.top + 30, 12f, textColor, Paint.Align.CENTER)
        text(canvas, "Hold to drag", x, bounds.top + 47, 9f, muted, Paint.Align.CENTER)
      }
    }
    divider(canvas, 0.0, button(MouseZone.LEFT).top, w, button(MouseZone.LEFT).top)
    divider(canvas, 0.0, button(MouseZone.LEFT).bottom, w, button(MouseZone.LEFT).bottom)
    for ((index, zone) in arrowZones.withIndex()) {
      val bounds = arrow(index)
      if (policy.pressed(zone)) rectangle(canvas, bounds, border, 7f)
      if (index > 0) divider(canvas, bounds.left, bounds.top + 6, bounds.left, bounds.bottom - 6)
      text(canvas, listOf("←", "→", "↑", "↓")[index], (bounds.left + bounds.right) / 2,
        (bounds.top + bounds.bottom) / 2 + 8, 24f, accent, Paint.Align.CENTER)
    }
    divider(canvas, 0.0, h - 1, w, h - 1)
    canvas.restoreToCount(save)
  }
  companion object {
    private const val ACTION_FIRST = 0x01010000
    private const val ACTION_CLOSE = ACTION_FIRST + 20
    private val navigationZones = MousePanelLayout.NAVIGATION
    private val arrowZones = MousePanelLayout.ARROWS
    private val accessibilityZones = listOf(MouseZone.LEFT to "Left click", MouseZone.DOUBLE to "Double click", MouseZone.RIGHT to "Right click",
      MouseZone.NAV_LEFT to "Control plus left arrow", MouseZone.NAV_RIGHT to "Control plus right arrow",
      MouseZone.NAV_UP to "Control plus up arrow", MouseZone.NAV_DOWN to "Control plus down arrow",
      MouseZone.ARROW_LEFT to "Arrow key left", MouseZone.ARROW_RIGHT to "Arrow key right",
      MouseZone.ARROW_UP to "Arrow key up", MouseZone.ARROW_DOWN to "Arrow key down")
  }
}
