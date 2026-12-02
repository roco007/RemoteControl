package com.remotemac.widgets

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import kotlin.math.roundToInt

/** Only an explicit click on the visible microphone button starts recording. */
internal class LockScreenVoiceView(context: Context, tap: () -> Unit) : ScrollView(context) {
  private val sage = Color.rgb(220, 229, 213)
  private val charcoal = Color.rgb(28, 32, 28)
  private val stateText = label("Tap to speak", 20f)
  private val status = label("Say one short command for your Mac.", 14f).apply { accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE }
  private val transcript = label("", 17f).apply { visibility = GONE }
  private val microphone = ImageButton(context).apply {
    setImageResource(android.R.drawable.ic_btn_speak_now); imageTintList = ColorStateList.valueOf(charcoal)
    background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(sage) }
    setPadding(dp(30), dp(30), dp(30), dp(30)); contentDescription = "Start voice command"; isFocusable = true
    setOnClickListener { tap() }
  }
  private fun dp(value: Int) = (resources.displayMetrics.density * value).roundToInt()
  private fun label(value: String, size: Float) = TextView(context).apply {
    text = value; textSize = size; gravity = Gravity.CENTER; setTextColor(sage)
  }
  init {
    isFillViewport = true
    val body = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER_HORIZONTAL
      setPadding(dp(20), dp(20), dp(20), dp(20)) }
    body.addView(label("Voice Control", 24f), LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(24) })
    body.addView(microphone, LinearLayout.LayoutParams(dp(112), dp(112)).apply { bottomMargin = dp(18) })
    body.addView(stateText, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(12) })
    body.addView(status, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(18) })
    body.addView(transcript, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(18) })
    body.addView(label("Try “open Safari”, “slide left”, or “play jazz”.", 12f).apply {
      setTextColor(Color.rgb(158, 169, 158))
    }, LinearLayout.LayoutParams(-1, -2))
    addView(body, LayoutParams(-1, -2))
  }
  fun setState(phase: String, message: String) {
    val active = phase == "listening" || phase == "processing"
    stateText.text = when (phase) { "listening" -> "Listening…"; "processing" -> "Working…"; else -> "Tap to speak" }
    microphone.contentDescription = when (phase) {
      "listening" -> "Cancel listening"; "processing" -> "Cancel voice command"; else -> "Start voice command"
    }
    microphone.setImageResource(if (active) android.R.drawable.ic_menu_close_clear_cancel else android.R.drawable.ic_btn_speak_now)
    status.text = message.take(500)
  }
  fun setTranscript(value: String?) { transcript.text = value.orEmpty(); transcript.visibility = if (value.isNullOrBlank()) GONE else VISIBLE }
}
