package com.remotemac.widgets

/** Pure admission rules, shared by the Android entry points and host-JVM regression cases. */
internal object WidgetPolicy {
  val actions = setOf("volume_up", "volume_down", "mute", "play_pause", "refresh", "brightness_up", "brightness_down")
  private val idPattern = Regex("[A-Za-z0-9_-]{1,48}")
  fun action(id: String, action: String, createdAt: Long, now: Long, redelivered: Boolean, seen: Set<String>): Boolean =
    idPattern.matches(id) && action in actions && !redelivered && id !in seen && now - createdAt in 0L..10_000L
}

