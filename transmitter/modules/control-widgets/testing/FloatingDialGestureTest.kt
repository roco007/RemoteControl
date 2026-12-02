package com.remotemac.widgets

import kotlin.math.cos
import kotlin.math.sin

fun main() {
  fun point(degrees: Double, radius: Double = 100.0) = Pair(
    150.0 + cos(Math.toRadians(degrees)) * radius,
    150.0 + sin(Math.toRadians(degrees)) * radius)
  fun start(g: FloatingDialGesture, degrees: Double = 0.0, radius: Double = 100.0) {
    val p = point(degrees, radius)
    g.begin(p.first, p.second, 150.0, 150.0, 54.0, 62.0, 8.0)
  }
  fun move(g: FloatingDialGesture, degrees: Double, radius: Double = 100.0, pointers: Int = 1): Int {
    val p = point(degrees, radius)
    return g.move(p.first, p.second, pointers)
  }
  fun finish(g: FloatingDialGesture, x: Double, y: Double, pointers: Int = 1) =
    g.endBatch(listOf(FloatingDialSample(x, y, 100L)), 100L, pointers)
  fun ready() = FloatingDialGesture().also { it.setReady(true) }
  fun scenario(name: String, body: () -> Unit) {
    try { body() } catch (error: Throwable) { throw AssertionError(name, error) }
    println("PASS: $name")
  }

  scenario("clockwise and anticlockwise full turns retain all short movements") {
    for (direction in listOf(-1, 1)) {
      val g = ready(); start(g)
      check((1..64).sumOf { move(g, it * 5.625 * direction) } == 64 * direction)
    }
  }
  scenario("angular wrap and sub-step jitter do not reverse or fabricate movement") {
    val g = ready(); start(g, 174.375)
    check(move(g, -174.375) == 2)
    start(g)
    repeat(20) { for (angle in listOf(2.0, -2.0, 3.0, -3.0, 0.0)) check(move(g, angle) == 0) }
    check(move(g, 5.625) == 1)
  }
  scenario("an admitted ring stroke continues outside the original view bounds") {
    val g = ready(); start(g)
    check(move(g, 45.0, radius = 300.0) == 8)
    check(move(g, 90.0, radius = 300.0) == 8)
  }
  scenario("UP applies the final ring displacement exactly once") {
    val g = ready(); start(g)
    val p = point(22.5)
    check(finish(g, p.first, p.second) == FloatingDialInput(steps = 4))
    check(finish(g, p.first, p.second) == FloatingDialInput())
    check(move(g, 45.0) == 0)
  }
  scenario("pre-ready movement is discarded and readiness requires a fresh DOWN") {
    val g = FloatingDialGesture(); start(g)
    check(move(g, 45.0) == 0)
    g.setReady(true)
    check(move(g, 90.0) == 0)
    check(finish(g, 150.0, 250.0) == FloatingDialInput())
    start(g); check(move(g, 45.0) == 8)
    g.setReady(false); g.setReady(true)
    check(move(g, 90.0) == 0)
    start(g); g.setReady(true); check(move(g, 45.0) == 8)
  }
  scenario("center taps switch mode while disconnected without adjusting") {
    val g = FloatingDialGesture(); start(g, radius = 0.0)
    check(g.move(154.0, 150.0) == 0)
    check(finish(g, 154.0, 150.0) == FloatingDialInput(toggleMode = true))
    check(finish(g, 154.0, 150.0) == FloatingDialInput())
  }
  scenario("center excursion or readiness change cannot turn into a later click") {
    val g = ready(); start(g, radius = 0.0)
    check(g.move(170.0, 150.0) == 0)
    check(finish(g, 150.0, 150.0) == FloatingDialInput())
    start(g, radius = 0.0); g.setReady(false)
    check(finish(g, 150.0, 150.0) == FloatingDialInput())
    g.setReady(true); start(g, radius = 53.0)
    check(finish(g, 206.0, 150.0) == FloatingDialInput())
  }
  scenario("ring crossing the center cannot toggle mode or bridge the dead zone") {
    val g = ready(); start(g)
    check(move(g, 4.0) == 0)
    check(g.move(150.0, 150.0) == 0)
    check(move(g, 90.0) == 0)
    check(move(g, 95.625) == 1)
    check(finish(g, 150.0, 150.0) == FloatingDialInput())
  }
  scenario("cancel and multitouch discard the whole stroke until a fresh DOWN") {
    val g = ready(); start(g)
    check(move(g, 20.0, pointers = 2) == 0)
    check(move(g, 45.0) == 0)
    check(finish(g, 150.0, 150.0) == FloatingDialInput())
    start(g); g.reset(); check(move(g, 45.0) == 0)
    start(g, radius = 0.0)
    check(finish(g, 150.0, 150.0, pointers = 2) == FloatingDialInput())
    start(g); check(move(g, 45.0) == 8)
  }
  scenario("invalid coordinates cancel rather than restoring a stale angular origin") {
    val g = ready(); start(g)
    check(g.move(Double.NaN, 200.0) == 0)
    check(move(g, 45.0) == 0)
    g.begin(250.0, 150.0, Double.NaN, 150.0, 54.0, 62.0, 8.0)
    check(move(g, 45.0) == 0)
    g.begin(250.0, 150.0, 150.0, 150.0, 54.0, 20.0, 8.0)
    check(move(g, 45.0) == 0)
  }
  scenario("large discontinuities reset the fraction and keep later steps bounded") {
    val g = ready(); start(g)
    check(move(g, 160.0) == 0)
    check(move(g, 165.625) == 1)
    start(g); check(move(g, 90.0) == 16)
    check(move(g, 0.0) == -16)
  }
  fun sample(degrees: Double, time: Long): FloatingDialSample {
    val p = point(degrees)
    return FloatingDialSample(p.first, p.second, time)
  }
  scenario("one batched event retains its small arcs in a single adjustment") {
    val g = ready(); start(g)
    check(g.moveBatch((1..8).map { sample(it * 5.625, 100L + it) }, 120L) == 8)
    check(g.endBatch(listOf(sample(50.625, 130L), sample(56.25, 140L)), 145L) == FloatingDialInput(steps = 2))
  }
  scenario("batch limit discards excess rather than replaying on a later event") {
    val g = ready(); start(g)
    check(g.moveBatch((1..64).map { sample(it * 5.625, 100L + it) }, 170L) == 16)
    check(g.moveBatch(listOf(sample(365.625, 180L)), 185L) == 1)
  }
  scenario("stale or future batch samples cancel without re-dating old movement") {
    for (batch in listOf(listOf(sample(22.5, 1L), sample(45.0, 300L)),
      listOf(sample(22.5, 301L)), listOf(sample(22.5, 300L), sample(45.0, 299L)))) {
      val g = ready(); start(g)
      check(g.moveBatch(batch, 300L) == 0)
      check(g.moveBatch(listOf(sample(90.0, 310L)), 310L) == 0)
      start(g); check(g.moveBatch(listOf(sample(45.0, 320L)), 320L) == 8)
    }
    val g = ready(); start(g, radius = 0.0)
    check(g.endBatch(listOf(FloatingDialSample(150.0, 150.0, 1L)), 300L) == FloatingDialInput())
    check(FloatingDialGesture.isFresh(50L, 300L))
    check(!FloatingDialGesture.isFresh(49L, 300L))
    check(!FloatingDialGesture.isFresh(301L, 300L))
  }
  println("Floating dial gesture checks passed.")
}
