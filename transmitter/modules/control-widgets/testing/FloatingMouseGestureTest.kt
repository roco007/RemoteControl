package com.remotemac.widgets

fun main() {
  val pad = MouseBounds(0.0, 0.0, 300.0, 250.0)
  val left = MouseBounds(0.0, 300.0, 130.0, 360.0)
  val right = MouseBounds(180.0, 300.0, 310.0, 360.0)
  fun point(id: Int, x: Double, y: Double) = MousePoint(id, x, y)
  fun ready() = FloatingMouseGesture().also { it.setReady(true) }
  fun frame(time: Long, vararg points: MousePoint) = MouseFrame(time, points.toList())
  fun move(dx: Double, dy: Double) = mapOf<String, Any>("kind" to "move", "dx" to dx, "dy" to dy)
  fun scroll(dx: Double, dy: Double) = mapOf<String, Any>("kind" to "scroll", "dx" to dx, "dy" to dy)
  fun scenario(name: String, body: () -> Unit) {
    try { body() } catch (error: Throwable) { throw AssertionError(name, error) }
    println("PASS: $name")
  }
  scenario("one pad finger emits relative dp movement, including outside the initial pad") {
    val g = ready(); g.begin(point(1, 20.0, 30.0), MouseZone.PAD, pad, 100, 100)
    check(g.update(listOf(frame(110, point(1, 25.0, 27.0))), 110) == listOf(move(5.0, -3.0)))
    check(g.update(listOf(frame(120, point(1, 100.0, -10.0))), 120) == listOf(move(75.0, -37.0)))
    check(g.up(1, 125, 125).isEmpty())
  }
  scenario("pad tap clicks once, while long or moved contacts never click") {
    val g = ready(); g.begin(point(1, 20.0, 30.0), MouseZone.PAD, pad, 100, 100)
    check(g.up(1, 150, 150) == listOf(mapOf("kind" to "click", "button" to "left", "count" to 1)))
    check(g.up(1, 150, 150).isEmpty())
    g.begin(point(1, 20.0, 30.0), MouseZone.PAD, pad, 200, 200)
    check(g.up(1, 431, 431).isEmpty())
    g.begin(point(1, 20.0, 30.0), MouseZone.PAD, pad, 500, 500)
    g.update(listOf(frame(510, point(1, 40.0, 30.0))), 510)
    g.update(listOf(frame(520, point(1, 20.0, 30.0))), 520)
    check(g.up(1, 530, 530).isEmpty())
  }
  scenario("two pad fingers scroll by centroid and re-anchor on identity changes") {
    val g = ready(); g.begin(point(1, 20.0, 30.0), MouseZone.PAD, pad, 100, 100)
    g.add(point(2, 80.0, 70.0), MouseZone.PAD, pad, 101, 101)
    check(g.update(listOf(frame(110, point(1, 30.0, 35.0), point(2, 90.0, 75.0))), 110) == listOf(scroll(10.0, 5.0)))
    check(g.up(1, 111, 111).isEmpty())
    check(g.update(listOf(frame(120, point(2, 93.0, 77.0))), 120) == listOf(move(3.0, 2.0)))
    check(g.up(2, 121, 121).isEmpty())
  }
  scenario("held click button and another pad finger drag instead of scrolling or tapping") {
    val g = ready()
    val down = g.begin(point(7, 50.0, 325.0), MouseZone.LEFT, left, 100, 100).single()
    check(down["kind"] == "down" && down["button"] == "left")
    val id = down["pressId"] as Int; check(id > 0)
    g.add(point(3, 20.0, 30.0), MouseZone.PAD, pad, 101, 101)
    check(g.update(listOf(frame(110, point(7, 50.0, 325.0), point(3, 30.0, 35.0))), 110) == listOf(move(10.0, 5.0)))
    check(g.up(3, 115, 115).isEmpty())
    check(g.up(7, 120, 120) == listOf(mapOf("kind" to "up", "button" to "left", "pressId" to id)))
    check(g.up(7, 121, 121).isEmpty())
    val next = g.begin(point(7, 50.0, 325.0), MouseZone.LEFT, left, 200, 200).single()
    check((next["pressId"] as Int) > id)
  }
  scenario("button leaving its region releases and cannot become pad input") {
    val g = ready(); val down = g.begin(point(1, 220.0, 325.0), MouseZone.RIGHT, right, 100, 100).single()
    check(g.update(listOf(frame(110, point(1, 220.0, 200.0))), 110) == listOf(mapOf("kind" to "cancel"), mapOf("kind" to "up", "button" to "right", "pressId" to down["pressId"])))
    check(g.update(listOf(frame(120, point(1, 230.0, 190.0))), 120).isEmpty())
    check(g.up(1, 125, 125).isEmpty())
  }
  scenario("readiness, cancellation and stale frames release holds and require fresh DOWN") {
    val g = ready(); g.begin(point(1, 50.0, 325.0), MouseZone.LEFT, left, 100, 100)
    val canceled = g.setReady(false)
    check(canceled.map { it["kind"] } == listOf("cancel", "up"))
    g.setReady(true)
    check(g.add(point(2, 20.0, 30.0), MouseZone.PAD, pad, 110, 110).isEmpty())
    check(g.update(listOf(frame(120, point(2, 50.0, 30.0))), 120).isEmpty())
    g.begin(point(1, 50.0, 325.0), MouseZone.LEFT, left, 200, 200)
    check(g.update(listOf(frame(201, point(1, 50.0, 325.0))), 500).map { it["kind"] } == listOf("cancel", "up"))
    check(g.up(1, 510, 510).isEmpty())
    g.begin(point(1, 20.0, 30.0), MouseZone.PAD, pad, 600, 600)
    g.cancel(); check(g.up(1, 610, 610).isEmpty())
  }
  scenario("pre-ready strokes and stale DOWN never become clicks after connecting") {
    val g = FloatingMouseGesture()
    g.begin(point(1, 20.0, 30.0), MouseZone.PAD, pad, 100, 100)
    g.setReady(true); check(g.up(1, 120, 120).isEmpty())
    check(g.begin(point(1, 50.0, 325.0), MouseZone.LEFT, left, 100, 400).isEmpty())
    check(g.up(1, 410, 410).isEmpty())
  }
  scenario("three pad fingers cancel and never create navigation or later clicks") {
    val g = ready(); g.begin(point(1, 20.0, 30.0), MouseZone.PAD, pad, 100, 100)
    g.add(point(2, 40.0, 30.0), MouseZone.PAD, pad, 101, 101)
    check(g.add(point(3, 60.0, 30.0), MouseZone.PAD, pad, 102, 102) == listOf(mapOf("kind" to "cancel")))
    check(g.up(1, 103, 103).isEmpty())
  }
  scenario("fresh ordered history coalesces once and discontinuities do not teleport") {
    val g = ready(); g.begin(point(1, 20.0, 30.0), MouseZone.PAD, pad, 100, 100)
    check(g.update(listOf(frame(110, point(1, 25.0, 30.0)), frame(115, point(1, 30.0, 32.0))), 120) == listOf(move(10.0, 2.0)))
    check(g.update(listOf(frame(125, point(1, 500.0, 30.0))), 125).isEmpty())
    check(g.update(listOf(frame(130, point(1, 502.0, 31.0))), 130) == listOf(move(2.0, 1.0)))
    check(g.update(listOf(frame(140, point(1, 505.0, 32.0)), frame(139, point(1, 506.0, 32.0))), 140) == listOf(mapOf("kind" to "cancel")))
  }
  scenario("duplicate pointer identities or missing pointers cancel held buttons") {
    val g = ready(); g.begin(point(1, 50.0, 325.0), MouseZone.LEFT, left, 100, 100)
    check(g.update(listOf(frame(110, point(1, 50.0, 325.0), point(1, 50.0, 325.0))), 110).map { it["kind"] } == listOf("cancel", "up"))
    g.begin(point(1, 50.0, 325.0), MouseZone.LEFT, left, 200, 200)
    check(g.update(listOf(frame(210, point(2, 30.0, 40.0))), 210).map { it["kind"] } == listOf("cancel", "up"))
  }
  scenario("navigation and double-click commit on release without pad click") {
    val g = ready(); g.begin(point(1, 50.0, 325.0), MouseZone.NAV_LEFT, left, 100, 100)
    check(g.up(1, 120, 120).last() == mapOf("kind" to "navigate", "direction" to "left"))
    g.begin(point(1, 50.0, 325.0), MouseZone.DOUBLE, left, 200, 200)
    check(g.up(1, 220, 220).last() == mapOf("kind" to "click", "button" to "left", "count" to 2))
    g.begin(point(1, 50.0, 325.0), MouseZone.DOUBLE, left, 300, 300)
    g.update(listOf(frame(310, point(1, 150.0, 325.0))), 310)
    check(g.up(1, 320, 320).isEmpty())
  }
  scenario("accessibility click uses a unique balanced button pair") {
    val g = ready(); val pair = g.activate(MouseZone.RIGHT)
    check(pair.map { it["kind"] } == listOf("down", "up"))
    check(pair.all { it["button"] == "right" } && pair[0]["pressId"] == pair[1]["pressId"])
    g.setReady(false); check(g.activate(MouseZone.LEFT).isEmpty())
  }
  scenario("queued DOWN before readiness or resize cannot start a new input stroke") {
    val g = FloatingMouseGesture(); g.setReady(true, 200)
    check(g.begin(point(1, 50.0, 325.0), MouseZone.LEFT, left, 199, 205).isEmpty())
    check(g.up(1, 206, 206).isEmpty())
    check(g.begin(point(1, 50.0, 325.0), MouseZone.LEFT, left, 210, 210).single()["kind"] == "down")
    g.cancel(220)
    check(g.begin(point(1, 50.0, 325.0), MouseZone.LEFT, left, 219, 225).isEmpty())
    check(g.begin(point(1, 50.0, 325.0), MouseZone.LEFT, left, 230, 230).single()["kind"] == "down")
  }
  scenario("plain arrows emit arrow on release and accessibility without changing shortcuts") {
    val arrows = listOf(MouseZone.ARROW_LEFT, MouseZone.ARROW_RIGHT, MouseZone.ARROW_UP, MouseZone.ARROW_DOWN)
    val shortcuts = listOf(MouseZone.NAV_LEFT, MouseZone.NAV_RIGHT, MouseZone.NAV_UP, MouseZone.NAV_DOWN)
    for ((index, direction) in listOf("left", "right", "up", "down").withIndex()) {
      val g = ready()
      check(g.begin(point(1, 50.0, 325.0), arrows[index], left, 100, 100).isEmpty())
      check(g.up(1, 110, 110).last() == mapOf("kind" to "arrow", "direction" to direction))
      check(g.up(1, 111, 111).isEmpty())
      check(g.activate(arrows[index]).single() == mapOf("kind" to "arrow", "direction" to direction))
      check(g.activate(shortcuts[index]).single() == mapOf("kind" to "navigate", "direction" to direction))
    }
  }
  scenario("plain arrow cancellation, leaving bounds and readiness reset cannot commit a key") {
    val g = ready()
    g.begin(point(1, 50.0, 325.0), MouseZone.ARROW_LEFT, left, 100, 100)
    g.cancel(105); check(g.up(1, 110, 110).isEmpty())
    g.begin(point(1, 50.0, 325.0), MouseZone.ARROW_RIGHT, left, 200, 200)
    g.update(listOf(frame(210, point(1, 150.0, 325.0))), 210)
    check(g.up(1, 220, 220).isEmpty())
    g.begin(point(1, 50.0, 325.0), MouseZone.ARROW_UP, left, 300, 300)
    g.setReady(false, 305); g.setReady(true, 306)
    check(g.up(1, 310, 310).isEmpty())
    g.setReady(false, 320); check(g.activate(MouseZone.ARROW_DOWN).isEmpty())
  }
  scenario("three control rows have distinct hit targets and fit above the bottom inset") {
    val nav = listOf(MouseZone.NAV_LEFT, MouseZone.NAV_RIGHT, MouseZone.NAV_UP, MouseZone.NAV_DOWN)
    val arrows = listOf(MouseZone.ARROW_LEFT, MouseZone.ARROW_RIGHT, MouseZone.ARROW_UP, MouseZone.ARROW_DOWN)
    for ((width, height) in listOf(280.0 to 424.0, 340.0 to 584.0)) {
      val layout = MousePanelLayout(width, height)
      check(layout.surface.top == 48.0 && layout.surface.bottom - layout.surface.top >= 156.0)
      check(layout.surface.bottom < layout.navigation(0).top)
      check(layout.navigation(0).bottom < layout.button(MouseZone.LEFT).top)
      check(layout.button(MouseZone.LEFT).bottom < layout.arrow(0).top)
      check(layout.arrow(0).bottom <= height - 4.0)
      for (index in 0..3) for ((zone, bounds) in listOf(nav[index] to layout.navigation(index), arrows[index] to layout.arrow(index))) {
        check(bounds.right - bounds.left >= 48.0 && bounds.bottom - bounds.top >= 48.0)
        check(layout.role((bounds.left + bounds.right) / 2, (bounds.top + bounds.bottom) / 2).first == zone)
      }
      for (zone in listOf(MouseZone.LEFT, MouseZone.DOUBLE, MouseZone.RIGHT)) {
        val bounds = layout.button(zone)
        check(bounds.right - bounds.left >= 48.0 && bounds.bottom - bounds.top == 64.0)
        check(layout.role((bounds.left + bounds.right) / 2, (bounds.top + bounds.bottom) / 2).first == zone)
      }
    }
  }
  println("Floating Mouse gesture checks passed.")
}
