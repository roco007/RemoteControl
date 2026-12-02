package com.remotemac.widgets

/** No Android/JUnit dependency. Compile alongside WidgetPolicy.kt with a host Kotlin/JDK toolchain. */
fun main() {
  val now = 50_000L
  for (action in WidgetPolicy.actions) check(WidgetPolicy.action("operation", action, now, now, false, emptySet()))
  check(!WidgetPolicy.action("operation", "run_command", now, now, false, emptySet()))
  check(!WidgetPolicy.action("operation", "volume_up", now, now, true, emptySet()))
  check(!WidgetPolicy.action("operation", "volume_up", now, now, false, setOf("operation")))
  check(!WidgetPolicy.action("operation", "volume_up", now - 10_001, now, false, emptySet()))
  println("Widget policy: action allowlist, expiry and replay cases passed.")
}
