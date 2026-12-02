package com.remotemac.widgets

fun main() {
  val session = FloatingMouseSession("mouse", 1_000, 10_000)
  val down = mapOf<String, Any>("kind" to "down", "button" to "left", "pressId" to 1)
  check(session.event(down, 1_001, 10_001) == null)
  check(!session.setReady("wrong", true, 1_001))
  check(session.setReady("mouse", true, 1_002))
  check(session.event(down, 1_003, 10_003)?.get("sequence") == 1)
  check(session.event(mapOf("kind" to "move", "dx" to 2.0, "dy" to -3.0), 1_004, 10_004)?.get("operationId") == "mouse")
  for (bad in listOf(mapOf("kind" to "move", "dx" to Double.NaN, "dy" to 0),
    mapOf("kind" to "scroll", "dx" to 161, "dy" to 0), mapOf("kind" to "down", "button" to "middle", "pressId" to 2),
    mapOf("kind" to "up", "button" to "left", "pressId" to 0), mapOf("kind" to "click", "button" to "left", "count" to 3),
    mapOf("kind" to "navigate", "direction" to "unsafe"), down + ("extra" to true))) check(session.event(bad, 30_000, 40_000) == null)
  check(!session.active(31_004)) // invalid input cannot keep a drag session alive
  check(session.beginEnding("mouse", 31_004))
  check(!session.active(31_004) && session.ending)
  check(!session.setReady("mouse", true, 31_005))
  check(session.event(down, 31_005, 40_005) == null)
  check(session.event(mapOf("kind" to "up", "button" to "left", "pressId" to 1), 31_005, 40_005) != null)
  check(session.event(mapOf("kind" to "cancel"), 31_006, 40_006) != null)
  check(!session.endingExpired(39_003) && session.endingExpired(39_004))
  check(!session.beginEnding("mouse", 39_003) && session.cleanupRemaining(39_003) == 1L)
  check(!session.touch(31_007)) // ending never renews a lease or admits a connecting stroke
  check(!session.finish("other") && session.finish("mouse") && !session.finish("mouse"))
  check(session.event(mapOf("kind" to "cancel"), 39_005, 40_007) == null)
  val hard = FloatingMouseSession("hard", 0, 0)
  check(hard.beginEnding("hard", 85_000) && hard.endingExpired(88_000))
  check(!hard.endingExpired(87_999))
  val owner = FloatingMouseSession("new-owner", 0, 0)
  check(!owner.beginEnding("old-owner", 1) && owner.active(1))
  check(owner.setReady("new-owner", true, 1))
  check(owner.event(mapOf("kind" to "navigate", "direction" to "left"), 2, 2)?.get("sequence") == 1)
  check(owner.event(mapOf("kind" to "move", "dx" to 160, "dy" to -160), 3, 3) != null)
  val box = checkNotNull(FloatingMouseBounds.fit(1080, 2400, 0, 90, 0, 90, 1020, 1560, 840, 1080, 24))
  check(box.width == 1020 && box.height == 1560 && box.clamp(-1, -1) == (24 to 114))
  check(box.clamp(9999, 9999) == (36 to 726))
  val compact = checkNotNull(FloatingMouseBounds.fit(1080, 1400, 0, 90, 0, 90, 1020, 1560, 840, 1080, 24))
  check(compact.height == 1172 && compact.minY == compact.maxY)
  check(FloatingMouseBounds.fit(1080, 900, 0, 0, 0, 0, 1020, 1560, 840, 1080, 24) == null)
  check(FloatingMouseAdmission.widgetToggle("toggle", "toggle", 7, "remotemac-widget://mouse/7", true, false))
  check(!FloatingMouseAdmission.widgetToggle("toggle", "toggle", 7, "remotemac-widget://mouse/8", true, false))
  check(!FloatingMouseAdmission.widgetToggle("toggle", "toggle", 0, "remotemac-widget://mouse/0", true, false))
  check(!FloatingMouseAdmission.widgetToggle("toggle", "toggle", 7, "remotemac-widget://mouse/7", true, true))
  val arrows = FloatingMouseSession("arrows", 0, 0)
  check(arrows.event(mapOf("kind" to "arrow", "direction" to "left"), 1, 1) == null)
  check(arrows.setReady("arrows", true, 1))
  for ((index, direction) in listOf("left", "right", "up", "down").withIndex()) {
    val event = checkNotNull(arrows.event(mapOf("kind" to "arrow", "direction" to direction), 2L + index, 2L + index))
    check(event["kind"] == "arrow" && event["direction"] == direction && event["sequence"] == index + 1)
  }
  for (bad in listOf(mapOf("kind" to "arrow"), mapOf("kind" to "arrow", "direction" to "diagonal"),
    mapOf("kind" to "arrow", "direction" to "left", "modifiers" to listOf("control"))))
    check(arrows.event(bad, 29_999, 29_999) == null)
  check(!arrows.active(30_005))
  check(arrows.beginEnding("arrows", 30_005))
  check(arrows.event(mapOf("kind" to "arrow", "direction" to "left"), 30_006, 30_006) == null)
  println("FloatingMouseSessionTest: strict events, release during ending, exact owner, bounded cleanup and geometry passed")
}
