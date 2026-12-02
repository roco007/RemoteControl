package com.remotemac.widgets

import android.content.Context
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.os.SystemClock
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import kotlin.math.abs
import kotlin.math.roundToInt

/** Tap to select; long-press and drag to stage an order. Only an in-bounds drop commits it. */
internal class LockScreenSectionStrip(context: Context, private val available: () -> Boolean,
  private val select: (String) -> Unit, private val committed: () -> Unit) : LinearLayout(context) {
  private val reorder = LockScreenSectionReorder(LockScreenSections.read(context)) { LockScreenSections.save(context, it) }
  private val slop = ViewConfiguration.get(context).scaledTouchSlop
  private var selected = "voice"
  private var pressedSection: String? = null
  private var pointer = -1
  private var downX = 0f
  private var downY = 0f
  private var dragging = false
  private var longPress: Runnable? = null
  private var admittedAfter = SystemClock.uptimeMillis()
  private fun dp(value: Int) = (resources.displayMetrics.density * value).roundToInt()
  private fun title(section: String) = when (section) { "soundLight" -> "Sound & Light"; "mouse" -> "Mouse"; "nfc" -> "NFC"; else -> "Voice" }

  init {
    orientation = HORIZONTAL; gravity = Gravity.CENTER_VERTICAL; layoutDirection = LAYOUT_DIRECTION_LTR
    isMotionEventSplittingEnabled = false; importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    render()
  }
  fun setSelected(section: String) { selected = section; restyle() }
  fun cancelReorder() = clearInteraction(true)
  private fun clearInteraction(updateAdmission: Boolean) {
    longPress?.let(::removeCallbacks); longPress = null
    val changed = dragging
    pressedSection = null; pointer = -1; dragging = false; reorder.cancel()
    if (updateAdmission) admittedAfter = SystemClock.uptimeMillis()
    parent?.requestDisallowInterceptTouchEvent(false)
    if (changed) render() else restyle()
  }
  private fun render() {
    removeAllViews()
    for (section in reorder.order) {
      val tab = object : TextView(context) {
        override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
          super.onInitializeAccessibilityNodeInfo(info)
          info.className = "android.widget.Button"
          val index = reorder.order.indexOf(section)
          if (index > 0) info.addAction(AccessibilityNodeInfo.AccessibilityAction(MOVE_LEFT, "Move left"))
          if (index < reorder.order.lastIndex) info.addAction(AccessibilityNodeInfo.AccessibilityAction(MOVE_RIGHT, "Move right"))
        }
        override fun performAccessibilityAction(action: Int, arguments: Bundle?): Boolean {
          if (action != MOVE_LEFT && action != MOVE_RIGHT) return super.performAccessibilityAction(action, arguments)
          if (!available()) return false
          cancelReorder()
          val result = reorder.moveBy(section, if (action == MOVE_LEFT) -1 else 1)
          finishDrop(result, section)
          return result != LockScreenSectionDrop.UNCHANGED
        }
      }.apply {
        tag = section; text = title(section); textSize = 12f; gravity = Gravity.CENTER; maxLines = 2
        setPadding(dp(2), 0, dp(2), 0); setTextColor(Color.rgb(220, 229, 213))
        isFocusable = true; importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
        contentDescription = "${title(section)} controls. Long press and drag to reorder."
        setOnClickListener { if (!dragging && available()) select(section) }
      }
      addView(tab, LayoutParams(0, -1, 1f))
    }
    restyle()
  }
  private fun restyle() {
    for (index in 0 until childCount) {
      val tab = getChildAt(index); val section = tab.tag as String
      tab.isSelected = selected == section
      tab.isPressed = pressedSection == section
      tab.alpha = if (dragging && pressedSection != section) 0.65f else 1f
      tab.background = GradientDrawable().apply {
        cornerRadius = dp(12).toFloat()
        setColor(if (selected == section) Color.rgb(39, 45, 39) else Color.TRANSPARENT)
        if (dragging && pressedSection == section) setStroke(dp(2), Color.rgb(186, 218, 164))
      }
    }
  }
  private fun finishDrop(result: LockScreenSectionDrop, focus: String? = null) {
    pressedSection = null; pointer = -1; dragging = false
    parent?.requestDisallowInterceptTouchEvent(false); render()
    if (result == LockScreenSectionDrop.SAVED) { committed(); announceForAccessibility("Section order saved") }
    if (result == LockScreenSectionDrop.FAILED) {
      val message = "Could not save section order. Previous order restored."
      Toast.makeText(context, message, Toast.LENGTH_SHORT).show(); announceForAccessibility(message)
    }
    focus?.let { section -> findViewWithTag<View>(section)?.performAccessibilityAction(AccessibilityNodeInfo.ACTION_ACCESSIBILITY_FOCUS, null) }
  }
  private fun inside(x: Float, y: Float) = x.isFinite() && y.isFinite() && x >= 0f && y >= 0f && x < width && y < height
  private fun sectionAt(x: Float, y: Float): String? {
    if (!inside(x, y)) return null
    return (0 until childCount).map { getChildAt(it) }.firstOrNull { x >= it.left && x < it.right }?.tag as? String
  }
  // Keep ownership in this stable parent while previewing/replacing its tab children.
  override fun onInterceptTouchEvent(event: MotionEvent) = true
  override fun onTouchEvent(event: MotionEvent): Boolean {
    if (event.actionMasked == MotionEvent.ACTION_DOWN) {
      clearInteraction(false)
      if (!available() || event.pointerCount != 1 || event.eventTime < admittedAfter ||
        SystemClock.uptimeMillis() - event.eventTime > 500) return true
      val section = sectionAt(event.x, event.y) ?: return true
      pressedSection = section; pointer = event.getPointerId(0); downX = event.x; downY = event.y
      longPress = Runnable {
        longPress = null
        if (pressedSection != section || pointer < 0 || !available() || !isAttachedToWindow || !reorder.begin(section)) return@Runnable
        dragging = true; parent?.requestDisallowInterceptTouchEvent(true)
        performHapticFeedback(HapticFeedbackConstants.LONG_PRESS); restyle()
        announceForAccessibility("${title(section)}. Drag left or right to move.")
      }.also { postDelayed(it, ViewConfiguration.getLongPressTimeout().toLong()) }
      restyle(); return true
    }
    if (event.actionMasked == MotionEvent.ACTION_CANCEL || event.pointerCount != 1 || !available()) { cancelReorder(); return true }
    if (pointer < 0 || event.getPointerId(0) != pointer) return true
    if (event.actionMasked == MotionEvent.ACTION_MOVE) {
      if (!event.x.isFinite() || !event.y.isFinite()) { cancelReorder(); return true }
      if (!dragging && (abs(event.x - downX) > slop || abs(event.y - downY) > slop)) { cancelReorder(); return true }
      if (dragging && inside(event.x, event.y) && width > 0) {
        val destination = (event.x / width * reorder.order.size).toInt().coerceIn(0, reorder.order.lastIndex)
        if (reorder.order.indexOf(pressedSection) != destination && reorder.preview(destination)) render()
      }
      return true
    }
    if (event.actionMasked == MotionEvent.ACTION_UP) {
      longPress?.let(::removeCallbacks); longPress = null
      val section = pressedSection
      if (dragging && inside(event.x, event.y)) {
        reorder.preview((event.x / width * reorder.order.size).toInt().coerceIn(0, reorder.order.lastIndex))
        finishDrop(reorder.drop())
      }
      else {
        val tap = !dragging && sectionAt(event.x, event.y) == section
        cancelReorder()
        if (tap && section != null) findViewWithTag<View>(section)?.performClick()
      }
      return true
    }
    return true
  }
  override fun onWindowFocusChanged(hasWindowFocus: Boolean) { cancelReorder(); super.onWindowFocusChanged(hasWindowFocus) }
  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) { if (w != oldw || h != oldh) cancelReorder(); super.onSizeChanged(w, h, oldw, oldh) }
  override fun onDetachedFromWindow() { cancelReorder(); super.onDetachedFromWindow() }
  companion object { private const val MOVE_LEFT = 0x00f10001; private const val MOVE_RIGHT = 0x00f10002 }
}
