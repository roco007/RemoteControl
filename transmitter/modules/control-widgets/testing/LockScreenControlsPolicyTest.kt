package com.remotemac.widgets

fun main() {
  val actions = LockScreenControlsPolicy.actions
  check(actions.map { it.mode } == listOf("voice", "soundLight", "mouse", "nfc"))
  check(actions.map { it.requestCode }.toSet().size == 4)
  check(actions.associate { it.mode to it.requestCode } == mapOf("soundLight" to 0, "mouse" to 1, "nfc" to 2, "voice" to 3))
  check(actions.map { it.label } == listOf("Voice", "Sound / Light", "Mouse", "NFC"))
  check(actions.none { it.mode == "editor" || it.mode == "settings" })
  check(LockScreenControlsPolicy.shortcuts(emptyList()).map { it.mode } == listOf("voice", "soundLight", "mouse"))
  check(LockScreenControlsPolicy.shortcuts(listOf("nfc", "mouse", "voice", "soundLight")).map { it.mode } == listOf("nfc", "mouse", "voice"))
  check(LockScreenControlsPolicy.shortcuts(listOf("nfc", "nfc", "editor")).map { it.mode } == listOf("nfc", "voice", "soundLight"))
  val available = LockScreenNotificationAvailability(true, true, true, true)
  check(available.permission && available.canPost)
  check(!available.copy(runtimePermission = false).permission)
  check(!available.copy(appNotifications = false).permission)
  check(available.copy(channelNotifications = false).permission && !available.copy(channelNotifications = false).canPost)
  check(!available.copy(userUnlocked = false).canPost)
  check(LockScreenControlsPolicy.status(false, available)["lockScreenNotificationReady"] == false)
  check(LockScreenControlsPolicy.status(true, available)["lockScreenNotificationReady"] == true)
  check(LockScreenControlsPolicy.status(true, available.copy(channelNotifications = false))["lockScreenControlsEnabled"] == true)
  val calls = mutableListOf<String>()
  fun configure(enable: Boolean, allowed: Boolean = true, save: Boolean = true, publish: Boolean = true,
    cancelThrows: Boolean = false) = LockScreenControlsPolicy.configure(enable, { allowed },
    { value -> calls.add("save:$value"); save }, { calls.add("post"); publish },
    { calls.add("cancel"); if (cancelThrows) error("notification service unavailable") }, { calls.add("close") })
  check(!configure(true, allowed = false) && calls.isEmpty())
  check(!configure(true, save = false) && calls == listOf("save:true")); calls.clear()
  check(configure(true) && calls == listOf("save:true", "post")); calls.clear()
  check(!configure(true, publish = false) && calls == listOf("save:true", "post", "save:false", "cancel", "close")); calls.clear()
  check(configure(false) && calls == listOf("save:false", "cancel", "close")); calls.clear()
  check(!configure(false, save = false, cancelThrows = true) && calls == listOf("save:false", "cancel", "close"))
  check(LockScreenControlsPolicy.shouldRefresh("android.intent.action.BOOT_COMPLETED"))
  check(LockScreenControlsPolicy.shouldRefresh("android.intent.action.MY_PACKAGE_REPLACED"))
  check(!LockScreenControlsPolicy.shouldRefresh("android.intent.action.LOCKED_BOOT_COMPLETED"))
  check(!LockScreenControlsPolicy.shouldRefresh("com.example.OPEN"))
  println("LockScreenControlsPolicyTest: explicit opt-in, posting gates, rollback, complete disable cleanup and restore allowlist passed")
}
