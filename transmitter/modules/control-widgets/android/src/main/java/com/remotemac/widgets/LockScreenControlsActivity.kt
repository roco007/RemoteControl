package com.remotemac.widgets

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.os.UserManager
import android.view.Gravity
import android.view.View
import android.view.WindowInsets
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import java.lang.ref.WeakReference
import java.util.UUID
import kotlin.math.roundToInt

/** Explicit notification destination. It never wakes the display or dismisses secure keyguard. */
class LockScreenControlsActivity : Activity() {
  private lateinit var content: FrameLayout
  private lateinit var sections: LockScreenSectionStrip
  private var mode = "soundLight"
  private var resumed = false
  private var current: ActivityHost? = null
  private val main = Handler(Looper.getMainLooper())
  private var screenReceiverRegistered = false
  private val screenOff = object : BroadcastReceiver() {
    override fun onReceive(context: Context?, intent: Intent?) { if (intent?.action == Intent.ACTION_SCREEN_OFF) closePanel() }
  }
  private fun dp(value: Int) = (resources.displayMetrics.density * value).roundToInt()
  private fun launchMode(value: Intent?) = ControlPanelHostPolicy.mode(value?.action, value?.dataString,
    value?.getStringExtra("mode"), LockScreenControls.isEnabled(this),
    getSystemService(UserManager::class.java).isUserUnlocked)

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val selected = launchMode(intent) ?: run { finish(); return }
    active.get()?.takeIf { it !== this }?.closePanel()
    active = WeakReference(this)
    if (Build.VERSION.SDK_INT >= 33) registerReceiver(screenOff, IntentFilter(Intent.ACTION_SCREEN_OFF), RECEIVER_NOT_EXPORTED)
    else { @Suppress("DEPRECATION") registerReceiver(screenOff, IntentFilter(Intent.ACTION_SCREEN_OFF)) }
    screenReceiverRegistered = true
    mode = savedInstanceState?.getString("mode")?.takeIf { it in LockScreenSectionsPolicy.defaultOrder } ?: selected
    if (Build.VERSION.SDK_INT >= 27) setShowWhenLocked(true)
    else { @Suppress("DEPRECATION") window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED) }
    val panel = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setBackgroundColor(Color.rgb(16, 18, 17)) }
    val bar = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
    sections = LockScreenSectionStrip(this, { available() }, { select(it) }, { LockScreenControls.refresh(this) })
    bar.addView(sections, LinearLayout.LayoutParams(0, dp(48), 1f))
    bar.addView(button("×", "Close controls") { closePanel() }, LinearLayout.LayoutParams(dp(48), dp(48)))
    panel.addView(bar, LinearLayout.LayoutParams(-1, dp(48)))
    content = FrameLayout(this).apply { isMotionEventSplittingEnabled = false }
    panel.addView(content, LinearLayout.LayoutParams(-1, 0, 1f))
    setContentView(panel)
    if (Build.VERSION.SDK_INT >= 30) {
      @Suppress("DEPRECATION")
      window.setDecorFitsSystemWindows(false)
      panel.setOnApplyWindowInsetsListener { view, insets ->
        val safe = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
        view.setPadding(safe.left + dp(12), safe.top + dp(8), safe.right + dp(12), safe.bottom + dp(8))
        insets
      }
      panel.requestApplyInsets()
    } else panel.setPadding(dp(12), dp(8), dp(12), dp(8))
    content.addOnLayoutChangeListener { _, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom ->
      if (right - left != oldRight - oldLeft || bottom - top != oldBottom - oldTop) {
        releaseHost("Control panel resized"); showSelected()
      }
    }
    updateTabs()
  }
  private fun button(label: String, description: String, clicked: () -> Unit) = TextView(this).apply {
    text = label; textSize = if (label == "×") 26f else 14f; gravity = Gravity.CENTER
    contentDescription = description; isFocusable = true; setTextColor(Color.rgb(220, 229, 213))
    setOnClickListener { clicked() }
  }
  private fun updateTabs() {
    if (::sections.isInitialized) sections.setSelected(mode)
  }
  private fun select(value: String) {
    if (mode == value) return
    releaseHost("Control switched"); mode = value; updateTabs(); showSelected()
  }
  private fun available() = resumed && hasWindowFocus() && !isFinishing && !isDestroyed &&
    active.get() === this && LockScreenControls.isEnabled(this) &&
    getSystemService(UserManager::class.java).isUserUnlocked && getSystemService(PowerManager::class.java).isInteractive
  private fun showSelected() {
    if (!::content.isInitialized || current != null || !available() || content.width <= 0 || content.height <= 0) return
    val size = ControlPanelHostSize.fit(mode, content.width, content.height, resources.displayMetrics.density)
    if (size == null) {
      content.removeAllViews()
      content.addView(TextView(this).apply { text = "Rotate the phone to make room for these controls."; textSize = 16f
        setTextColor(Color.rgb(220, 229, 213)); gravity = Gravity.CENTER }, FrameLayout.LayoutParams(-1, -1))
      return
    }
    val host = ActivityHost(mode, size.width, size.height)
    current = host
    val shown = when (mode) {
      "voice" -> LockScreenVoiceService.showInActivity(host)
      "mouse" -> FloatingMouseService.showInActivity(host)
      "nfc" -> LockScreenNfcService.showInActivity(host)
      else -> FloatingDialService.showInActivity(host)
    }
    if (!shown) host.closed("Could not open controls. Try again.")
  }
  private fun releaseHost(message: String) {
    if (::sections.isInitialized) sections.cancelReorder()
    val host = current ?: return
    current = null // invalidate identity before service callbacks can close a newer host
    host.lease.revoke(host.lease.id); ControlPanelHosts.cancel(host.lease.id)
    when (host.lease.mode) {
      "voice" -> LockScreenVoiceService.closeHost(host.lease.id, message)
      "mouse" -> FloatingMouseService.closeHost(host.lease.id, message)
      "nfc" -> LockScreenNfcService.closeHost(host.lease.id, message)
      else -> FloatingDialService.closeHost(host.lease.id, message)
    }
    if (::content.isInitialized) content.removeAllViews()
  }
  private fun closePanel() { releaseHost("Controls closed"); finish() }
  private inner class ActivityHost(value: String, private val width: Int, private val height: Int) : ControlPanelHost {
    override val context get() = this@LockScreenControlsActivity
    override val lease = ControlPanelHostLease(UUID.randomUUID().toString(), value, SystemClock.elapsedRealtime())
    override fun available() = current === this && this@LockScreenControlsActivity.available()
    override fun attach(view: View): Boolean {
      if (!usable() || view.parent != null) return false
      content.removeAllViews(); content.addView(view, FrameLayout.LayoutParams(width, height, Gravity.CENTER))
      return true
    }
    override fun detach(view: View) { if (view.parent === content) content.removeView(view) }
    override fun closed(message: String) {
      if (current !== this) return
      releaseHost(message)
      if (!isFinishing) Toast.makeText(context, message.take(160), Toast.LENGTH_SHORT).show()
      finish()
    }
  }
  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    val value = launchMode(intent) ?: run { closePanel(); return }
    setIntent(intent); releaseHost("Control reopened"); mode = value; updateTabs(); showSelected()
  }
  override fun onResume() { super.onResume(); resumed = true; showSelected() }
  override fun onWindowFocusChanged(hasFocus: Boolean) {
    super.onWindowFocusChanged(hasFocus)
    if (hasFocus) showSelected() else releaseHost("Controls are no longer visible")
  }
  override fun onPause() { resumed = false; releaseHost("Controls paused"); super.onPause() }
  override fun onStop() { releaseHost("Controls stopped"); super.onStop() }
  override fun onSaveInstanceState(outState: Bundle) { if (::sections.isInitialized) sections.cancelReorder(); outState.putString("mode", mode); super.onSaveInstanceState(outState) }
  override fun onDestroy() {
    releaseHost("Controls closed")
    if (screenReceiverRegistered) { runCatching { unregisterReceiver(screenOff) }; screenReceiverRegistered = false }
    if (active.get() === this) active.clear()
    super.onDestroy()
  }
  companion object {
    private var active = WeakReference<LockScreenControlsActivity>(null)
    fun closeActive() {
      val activity = active.get() ?: return
      if (Looper.myLooper() == Looper.getMainLooper()) activity.closePanel()
      else activity.main.post { if (active.get() === activity) activity.closePanel() }
    }
  }
}
