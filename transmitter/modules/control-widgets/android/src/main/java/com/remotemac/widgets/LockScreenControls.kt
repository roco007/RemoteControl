package com.remotemac.widgets

import android.Manifest
import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.UserManager
import android.provider.Settings

/** Explicitly enabled notification; never starts a service, wakes the display, or unlocks Android. */
internal object LockScreenControls {
  const val OPEN = "com.remotemac.widgets.OPEN_LOCK_SCREEN_CONTROLS"
  private const val CHANNEL = "remote_mac_lock_screen_controls"
  private const val NOTIFICATION_ID = 9209
  private const val ENABLED = "lockScreenControlsEnabled"
  private const val CHANNEL_DESCRIPTION = "Shortcuts to your first three sections: Voice, Sound / Light, Mouse or NFC. Open the panel for all controls."
  // Even a failed disk write must reject queued buttons after disabling in this process.
  private var disabledForProcess = false

  fun isEnabled(context: Context): Boolean = !disabledForProcess &&
    runCatching { ControlWidgets.prefs(context).getBoolean(ENABLED, false) }.getOrDefault(false)

  private fun availability(context: Context): LockScreenNotificationAvailability = runCatching {
    val manager = context.getSystemService(NotificationManager::class.java)
    LockScreenNotificationAvailability(
      Build.VERSION.SDK_INT < 33 || context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED,
      (Build.VERSION.SDK_INT < 24 || manager.areNotificationsEnabled()) && (Build.VERSION.SDK_INT < 29 || !manager.areNotificationsPaused()),
      Build.VERSION.SDK_INT < 26 || manager.getNotificationChannel(CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE,
      Build.VERSION.SDK_INT < 24 || context.getSystemService(UserManager::class.java).isUserUnlocked,
    )
  }.getOrDefault(LockScreenNotificationAvailability(false, false, false, false))

  fun status(context: Context): Map<String, Boolean> = LockScreenControlsPolicy.status(isEnabled(context), availability(context))
  fun notificationPermission(context: Context) = availability(context).permission

  fun setEnabled(context: Context, enabled: Boolean): Boolean = LockScreenControlsPolicy.configure(enabled,
    { ensureChannel(context); availability(context).canPost },
    { value ->
      if (!value) disabledForProcess = true
      ControlWidgets.prefs(context).edit().putBoolean(ENABLED, value).commit()
    }, { post(context).also { if (it) disabledForProcess = false } },
    { cancel(context) }, { LockScreenControlsActivity.closeActive() })

  fun refresh(context: Context) {
    if (!isEnabled(context)) {
      runCatching { cancel(context) }; runCatching { LockScreenControlsActivity.closeActive() }; return
    }
    if (!availability(context).canPost) { runCatching { cancel(context) }; return }
    runCatching { post(context) }
  }

  private fun ensureChannel(context: Context) {
    if (Build.VERSION.SDK_INT < 26) return
    val manager = context.getSystemService(NotificationManager::class.java)
    manager.getNotificationChannel(CHANNEL)?.let { existing ->
      if (existing.description != CHANNEL_DESCRIPTION) {
        existing.description = CHANNEL_DESCRIPTION
        manager.createNotificationChannel(existing)
      }
      return
    }
    manager.createNotificationChannel(NotificationChannel(CHANNEL, "Lock-screen controls", NotificationManager.IMPORTANCE_DEFAULT).apply {
      description = CHANNEL_DESCRIPTION
      lockscreenVisibility = Notification.VISIBILITY_PUBLIC
      setSound(null, null); enableVibration(false); enableLights(false); setShowBadge(false)
    })
  }
  private fun launch(context: Context, mode: String) = Intent(context, LockScreenControlsActivity::class.java)
    .setAction(OPEN).setData(Uri.parse("remotemac-lock-controls://$mode")).putExtra("mode", mode)
    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)

  private fun pending(context: Context, mode: String): PendingIntent {
    val target = requireNotNull(LockScreenControlsPolicy.actions.firstOrNull { it.mode == mode })
    return PendingIntent.getActivity(context, target.requestCode, launch(context, mode),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }

  private fun action(context: Context, mode: String, label: String): Notification.Action {
    @Suppress("DEPRECATION")
    val builder = Notification.Action.Builder(android.R.drawable.ic_media_play, label, pending(context, mode))
    if (Build.VERSION.SDK_INT >= 31) builder.setAuthenticationRequired(false)
    return builder.build()
  }
  private fun post(context: Context): Boolean {
    ensureChannel(context)
    if (!availability(context).canPost) return false
    val shortcuts = LockScreenControlsPolicy.shortcuts(LockScreenSections.read(context))
    @Suppress("DEPRECATION")
    val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(context, CHANNEL) else Notification.Builder(context)
    builder.setSmallIcon(android.R.drawable.ic_menu_manage).setContentTitle("Remote Mac controls")
      .setContentText("Voice, Sound / Light, Mouse and NFC. Tap to open controls.").setContentIntent(pending(context, shortcuts.first().mode))
      .setVisibility(Notification.VISIBILITY_PUBLIC).setCategory(Notification.CATEGORY_STATUS)
      .setLocalOnly(true).setOngoing(true).setAutoCancel(false).setShowWhen(false).setOnlyAlertOnce(true)
    shortcuts.forEach { target -> builder.addAction(action(context, target.mode, target.label)) }
    context.getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, builder.build())
    return availability(context).canPost
  }
  private fun cancel(context: Context) {
    var failure: Throwable? = null
    runCatching { context.getSystemService(NotificationManager::class.java).cancel(NOTIFICATION_ID) }.onFailure { failure = it }
    for (target in LockScreenControlsPolicy.actions) runCatching {
      PendingIntent.getActivity(context, target.requestCode, launch(context, target.mode),
        PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE)?.cancel()
    }.onFailure { if (failure == null) failure = it }
    failure?.let { throw IllegalStateException("Could not cancel the controls notification.", it) }
  }
  fun openNotificationSettings(activity: Activity): Boolean = runCatching {
    ensureChannel(activity)
    val intent = if (Build.VERSION.SDK_INT >= 26) Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
      .putExtra(Settings.EXTRA_APP_PACKAGE, activity.packageName).putExtra(Settings.EXTRA_CHANNEL_ID, CHANNEL)
    else Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${activity.packageName}"))
    activity.startActivity(intent); true
  }.getOrDefault(false)
}

/** Not direct-boot aware: preferences and pairing remain unavailable before first unlock. */
class LockScreenControlsRefreshReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    if (LockScreenControlsPolicy.shouldRefresh(intent?.action)) LockScreenControls.refresh(context)
  }
}
