package com.remotemac.widgets

import android.content.Context
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import kotlin.math.roundToInt

/** Read-only projection: the only commands exposed here are Refresh and Run a bound selection. */
internal class LockScreenNfcView(context: Context, private val run: (String, String) -> Unit,
  private val refresh: () -> Unit) : LinearLayout(context) {
  private val textColor = Color.rgb(220, 229, 213)
  private val muted = Color.rgb(158, 169, 158)
  private val controls = mutableListOf<Pair<TextView, Boolean>>()
  private val rowStatus = mutableMapOf<String, TextView>()
  private var busy = false
  private var selection: String? = null
  private val status = label("Loading saved routines…", 13f).apply { accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE }
  private val rows = LinearLayout(context).apply { orientation = VERTICAL }
  private val refreshButton = button("Refresh", "Refresh saved NFC routines") { if (!busy) refresh() }
  private fun dp(value: Int) = (resources.displayMetrics.density * value).roundToInt()

  init {
    orientation = VERTICAL
    setPadding(dp(4), dp(12), dp(4), dp(8))
    val heading = LinearLayout(context).apply { orientation = HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
    heading.addView(label("NFC routines", 21f), LayoutParams(0, dp(48), 1f))
    heading.addView(refreshButton, LayoutParams(dp(92), dp(48)))
    addView(heading, LayoutParams(-1, -2))
    addView(label("Run saved routines or individual actions. Unlock your phone and open Remote Mac to edit them.", 12f).apply {
      setTextColor(muted); setPadding(0, dp(4), 0, dp(12))
    }, LayoutParams(-1, -2))
    addView(status, LayoutParams(-1, -2).apply { bottomMargin = dp(12) })
    addView(ScrollView(context).apply { isFillViewport = true; addView(rows, LayoutParams(-1, -2)) }, LayoutParams(-1, 0, 1f))
  }
  private fun label(value: String, size: Float) = TextView(context).apply {
    text = value; textSize = size; setTextColor(textColor); gravity = Gravity.CENTER_VERTICAL
  }
  private fun button(value: String, description: String, click: () -> Unit) = label(value, 13f).apply {
    gravity = Gravity.CENTER; contentDescription = description; isFocusable = true; minimumHeight = dp(48)
    background = GradientDrawable().apply { cornerRadius = dp(10).toFloat(); setColor(Color.rgb(39, 45, 39)) }
    setOnClickListener { click() }
  }
  private fun reason(parent: LinearLayout, text: String?, runnable: Boolean) {
    val value = text ?: if (runnable) return else "No actions are available here."
    parent.addView(label(value, 12f).apply { setTextColor(muted); setPadding(0, dp(4), 0, dp(4)) }, LayoutParams(-1, -2))
  }
  private fun runButton(catalogId: String, id: String, name: String, runnable: Boolean, routine: Boolean): TextView =
    button(if (routine) "Run routine" else "Run", "Run $name") { if (!busy && runnable) run(catalogId, id) }.also {
      controls += it to runnable; it.isEnabled = runnable && !busy; it.alpha = if (it.isEnabled) 1f else 0.4f
    }
  private fun progressRow(parent: LinearLayout, id: String) {
    val view = label("", 12f).apply { visibility = GONE; setPadding(0, dp(5), 0, dp(5)) }
    rowStatus[id] = view; parent.addView(view, LayoutParams(-1, -2))
  }
  fun setCatalog(catalog: LockScreenNfcCatalog?) {
    rows.removeAllViews(); controls.clear(); rowStatus.clear(); selection = null
    if (catalog == null) return
    if (catalog.rows.isEmpty()) {
      rows.addView(label("No saved NFC routines. Add them in Remote Mac, then refresh this list.", 14f), LayoutParams(-1, -2))
      return
    }
    for (row in catalog.rows) {
      val card = LinearLayout(context).apply { orientation = VERTICAL; setPadding(dp(12), dp(10), dp(12), dp(10))
        background = GradientDrawable().apply { cornerRadius = dp(14).toFloat(); setColor(Color.rgb(27, 30, 28)) } }
      val heading = LinearLayout(context).apply { orientation = HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
      val name = label("${row.name}\n${row.actions.size} actions  ▾", 15f).apply { minimumHeight = dp(48); isFocusable = true }
      heading.addView(name, LayoutParams(0, -2, 1f).apply { rightMargin = dp(8) })
      heading.addView(runButton(catalog.id, row.id, row.name, row.runnable, true), LayoutParams(dp(96), dp(48)))
      card.addView(heading, LayoutParams(-1, -2)); reason(card, row.unavailableReason, row.runnable); progressRow(card, row.id)
      val actions = LinearLayout(context).apply { orientation = VERTICAL; visibility = GONE }
      var expanded = false
      name.contentDescription = "Expand ${row.name}, ${row.actions.size} actions"
      name.setOnClickListener {
        expanded = !expanded; actions.visibility = if (expanded) VISIBLE else GONE
        name.text = "${row.name}\n${row.actions.size} actions  ${if (expanded) "▴" else "▾"}"
        name.contentDescription = "${if (expanded) "Collapse" else "Expand"} ${row.name}, ${row.actions.size} actions"
      }
      for (action in row.actions) {
        val body = LinearLayout(context).apply { orientation = VERTICAL; setPadding(0, dp(9), 0, dp(9)) }
        val line = LinearLayout(context).apply { orientation = HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        line.addView(label("${action.name}\n${if (action.target == "server") "Mac" else "Phone / HTTP"}", 13f),
          LayoutParams(0, -2, 1f).apply { rightMargin = dp(8) })
        line.addView(runButton(catalog.id, action.id, action.name, action.runnable, false), LayoutParams(dp(64), dp(48)))
        body.addView(line, LayoutParams(-1, -2)); reason(body, action.unavailableReason, action.runnable); progressRow(body, action.id)
        actions.addView(body, LayoutParams(-1, -2))
      }
      card.addView(actions, LayoutParams(-1, -2))
      rows.addView(card, LayoutParams(-1, -2).apply { bottomMargin = dp(10) })
    }
  }
  fun setBusy(value: Boolean, selectionId: String? = selection) {
    busy = value; selection = selectionId
    refreshButton.isEnabled = !value; refreshButton.alpha = if (value) 0.4f else 1f
    controls.forEach { (button, runnable) -> button.isEnabled = !value && runnable; button.alpha = if (button.isEnabled) 1f else 0.4f }
  }
  fun setProgress(message: String) {
    val text = message.take(500)
    status.text = text
    selection?.let { rowStatus[it] }?.let { it.text = text; it.visibility = VISIBLE }
  }
}
