package com.remotemac.widgets

internal data class LockScreenNotificationAvailability(val runtimePermission: Boolean, val appNotifications: Boolean,
  val channelNotifications: Boolean, val userUnlocked: Boolean) {
  val permission get() = runtimePermission && appNotifications
  val canPost get() = permission && channelNotifications && userUnlocked
}

internal data class LockScreenControlAction(val mode: String, val label: String, val requestCode: Int)

internal object LockScreenControlsPolicy {
  // One allowlist drives both notification actions and their revocation on disable.
  val actions = listOf(LockScreenControlAction("voice", "Voice", 3), LockScreenControlAction("soundLight", "Sound / Light", 0),
    LockScreenControlAction("mouse", "Mouse", 1), LockScreenControlAction("nfc", "NFC", 2))
  /** Android displays at most three action buttons; all sections remain available in the panel. */
  fun shortcuts(order: List<String>) = LockScreenSectionsPolicy.normalize(order).take(3).map { mode ->
    actions.first { it.mode == mode }
  }
  fun status(enabled: Boolean, availability: LockScreenNotificationAvailability) = mapOf(
    "lockScreenControlsEnabled" to enabled,
    // Posting eligibility is deliberately separate from OEM/keyguard visibility.
    "lockScreenNotificationReady" to (enabled && availability.canPost),
    "notificationPermission" to availability.permission,
  )
  fun configure(enabled: Boolean, canPost: () -> Boolean, persist: (Boolean) -> Boolean,
    post: () -> Boolean, cancel: () -> Unit, close: () -> Unit): Boolean {
    if (enabled) {
      if (!runCatching(canPost).getOrDefault(false) || !runCatching { persist(true) }.getOrDefault(false)) return false
      if (runCatching(post).getOrDefault(false)) return true
      // A failed post must not leave a newly enabled preference claiming success.
      runCatching { persist(false) }; runCatching(cancel); runCatching(close)
      return false
    }
    val saved = runCatching { persist(false) }.getOrDefault(false)
    val canceled = runCatching(cancel).isSuccess
    val closed = runCatching(close).isSuccess
    return saved && canceled && closed
  }
  fun shouldRefresh(action: String?) = action == "android.intent.action.BOOT_COMPLETED" ||
    action == "android.intent.action.MY_PACKAGE_REPLACED"
}
