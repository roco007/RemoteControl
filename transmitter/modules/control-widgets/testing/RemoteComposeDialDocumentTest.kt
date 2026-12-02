package com.remotemac.widgets

import androidx.compose.remote.core.Operation
import androidx.compose.remote.core.RemoteComposeBuffer
import androidx.compose.remote.core.RemoteContext
import androidx.compose.remote.core.Limits
import androidx.compose.remote.core.operations.Header
import androidx.compose.remote.core.operations.layout.TouchDownModifierOperation
import androidx.compose.remote.core.operations.layout.TouchUpModifierOperation
import androidx.compose.remote.core.operations.layout.TouchCancelModifierOperation
import androidx.compose.remote.core.operations.layout.modifiers.HostActionMetadataOperation
import androidx.compose.remote.core.operations.layout.modifiers.RunActionOperation
import androidx.compose.remote.creation.profile.WidgetsProfileWriterV6
import androidx.compose.remote.creation.profile.RcPlatformProfiles
import java.io.ByteArrayInputStream

fun main() {
  // Android16 platform RunAction permits host callbacks; newer AndroidX defaults differ.
  Limits.ENABLE_RUN_ACTION_HOST_ACTIONS = true
  fun document(ready: Boolean): List<Operation> {
    val writer = WidgetsProfileWriterV6(300, 300, "Sound and Light", RcPlatformProfiles.WIDGETS_V6)
    val bytes = RemoteComposeDialDocument.write(writer, "volume", ready, "Spin to adjust")
    check(bytes.size in 1000..32_000)
    System.getProperty("remotemac.documentOutput")?.let { java.io.File(it, "dial-${if (ready) "ready" else "idle"}-v6.bin").writeBytes(bytes) }
    val buffer = RemoteComposeBuffer(6)
    RemoteComposeBuffer.read(ByteArrayInputStream(bytes), buffer)
    check(Header.peekApiLevel(buffer.buffer) == 6)
    return ArrayList<Operation>().also(buffer::inflateFromBuffer)
  }
  for (ready in listOf(false, true)) {
    val operations = document(ready)
    check(operations.count { it is TouchDownModifierOperation } == 1)
    check(operations.count { it is TouchUpModifierOperation } == 1)
    check(operations.count { it is TouchCancelModifierOperation } == 1)
    check(operations.any { it is RunActionOperation }) // Callback lives in paint, not just touch-up.
    check(operations.count { it is HostActionMetadataOperation } == 1)
  }
  fun host(ready: Boolean = true, width: Int = 300, height: Int = 300): RemoteComposeHostContext {
    val context = RemoteComposeHostContext(width, height)
    context.setTime(1_800_000_000_125L, 1f)
    context.load(RemoteComposeDialDocument.write(
      WidgetsProfileWriterV6(300, 300, "Sound and Light", RcPlatformProfiles.WIDGETS_V6),
      "volume", ready, "Spin to adjust"))
    context.setTime(1_800_000_000_125L, 1f)
    context.paint()
    check(context.metadata.isEmpty()) { "Initial paint emitted ${context.metadata}" }
    return context
  }
  fun RemoteComposeHostContext.time(ms: Int, touch: Boolean = true) {
    setTime(1_800_000_000_125L + ms, 1f + ms / 1000f)
    if (touch) loadFloat(RemoteContext.ID_TOUCH_EVENT_TIME, 1f + ms / 1000f)
  }
  fun RemoteComposeHostContext.last(): List<Double> {
    val fields = metadata.last().split(',').map(String::toDouble)
    check(fields.size == 9) { metadata.last() }
    return fields
  }
  val active = host()
  active.time(0)
  check(active.document!!.touchDown(active, 250f, 150f))
  active.paint()
  check(active.metadata.size == 1) { "Down callback missing: ${active.metadata}" }
  check(active.last().take(7) == listOf(0.0, 1.0, 1.0, 250.0, 150.0, 250.0, 150.0)) { active.metadata.last() }
  active.time(10)
  active.document!!.touchDrag(active, 240f, 170f)
  active.paint()
  check(active.metadata.size == 1) { "Motion was not rate limited" }
  active.time(50)
  active.document!!.touchDrag(active, 220f, 200f)
  active.paint()
  check(active.metadata.size == 2) { "Live move callback missing: ${active.metadata}" }
  check(active.last().take(5) == listOf(1.0, 2.0, 1.0, 220.0, 200.0)) { active.metadata.last() }
  active.time(100, false)
  active.paint()
  check(active.metadata.size == 2) { "Stationary paint replayed motion" }
  active.time(110)
  active.document!!.touchUp(active, 220f, 200f, 0f, 0f)
  active.paint()
  check(active.last()[0] == 2.0 && active.last()[1] == 3.0)
  active.time(150, false)
  active.paint()
  check(active.metadata.size == 3) { "Up callback replayed" }
  active.time(180)
  active.document!!.touchDown(active, 100f, 60f)
  active.paint()
  check(active.last().take(7) == listOf(0.0, 4.0, 2.0, 100.0, 60.0, 100.0, 60.0)) { active.metadata.last() }
  val timestamp = active.last()[7] * 86_400_000 + active.last()[8] * 1000
  check(kotlin.math.abs(timestamp - 1_800_000_000_305.0) < 9) { "Float epoch split lost timestamp precision: $timestamp" }

  val fastTap = host()
  fastTap.time(0)
  fastTap.document!!.touchDown(fastTap, 150f, 150f)
  fastTap.document!!.touchUp(fastTap, 152f, 151f, 0f, 0f)
  fastTap.paint()
  check(fastTap.last().take(7) == listOf(2.0, 1.0, 1.0, 152.0, 151.0, 150.0, 150.0)) { fastTap.metadata.last() }

  val stale = host()
  stale.time(0)
  stale.document!!.touchDown(stale, 250f, 150f)
  stale.paint()
  stale.time(10)
  stale.document!!.touchDrag(stale, 200f, 220f)
  stale.time(500, false)
  stale.paint()
  check(stale.metadata.size == 2 && stale.last()[0] == 3.0) { "Delayed motion must cancel, never refresh: ${stale.metadata}" }
  stale.time(505)
  stale.document!!.touchDrag(stale, 180f, 240f)
  stale.paint()
  check(stale.metadata.size == 2) { "Canceled stroke resumed without DOWN" }
  stale.time(510)
  stale.document!!.touchCancel(stale, 200f, 220f, 0f, 0f)
  stale.paint()
  check(stale.last()[0] == 3.0)

  val staleTap = host()
  staleTap.time(0)
  staleTap.document!!.touchDown(staleTap, 150f, 150f)
  staleTap.document!!.touchUp(staleTap, 150f, 150f, 0f, 0f)
  staleTap.time(500, false)
  staleTap.paint()
  check(staleTap.metadata.size == 1 && staleTap.last()[0] == 3.0) { "Delayed tap was refreshed: ${staleTap.metadata}" }

  val resized = host(width = 600, height = 450)
  resized.time(0)
  resized.document!!.touchDown(resized, 450f, 225f)
  resized.paint()
  check(resized.last().take(7) == listOf(0.0, 1.0, 1.0, 250.0, 150.0, 250.0, 150.0)) { resized.metadata.last() }

  val idle = host(ready = false)
  check(!idle.mRemoteComposeState.hasListener(RemoteContext.ID_CONTINUOUS_SEC)) { "Idle widget polls continuously" }
  idle.time(750)
  idle.document!!.touchDown(idle, 250f, 150f)
  idle.paint()
  idle.time(800)
  idle.document!!.touchDrag(idle, 220f, 200f)
  idle.paint()
  check(idle.metadata.size == 1) { "Idle widget emitted adjustment movement" }
  println("Direct V6 dial: initial/idle silence, live rate-limited move, no stationary replay, quick center tap, stale motion/cancel, and resize coordinates passed.")
}
