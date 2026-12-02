package com.remotemac.widgets

private const val WALL = 1_728_000_100_000L
private fun metadata(phase: Int, sequence: Int, stroke: Int, x: Int = 250, y: Int = 150,
  downX: Int = 250, downY: Int = 150, second: String = "100") =
  "$phase,$sequence,$stroke,$x,$y,$downX,$downY,20000,$second"

fun main() {
  // Exact Android 16 TextFromFloat(PAD_AFTER_NONE) output retains a decimal point on whole coordinates.
  val platformDown = "0,1,1,250.,150.,250.,150.,20833,28800.125"
  check(WidgetDialMetadata.parse(platformDown)?.createdAt == 1_800_000_000_125L)
  check(WidgetDialMetadata.parse("0.,1.,1.,250.,150.,250.,150.,20833.,28800.125")?.sequence == 1)
  val platform = WidgetDialInputPolicy()
  check(platform.accept(platformDown, 1_800_000_000_125L, true, false)?.steps == 0)
  check(platform.accept("1,2,1,150.,250.,250.,150.,20833,28800.150", 1_800_000_000_150L, true, false)?.steps == 16)
  for (bad in listOf("2.5e2", "Infinity", "-250.", "+250.", ".", "250..", "301.")) {
    check(WidgetDialMetadata.parse(platformDown.replace("250.", bad)) == null)
  }
  // Fresh callbacks are required; epoch split cannot alias a callback an hour later.
  check(WidgetDialMetadata.parse(metadata(0, 1, 1))?.createdAt == WALL)
  for (bad in listOf("", "0,1,1,250,150,250,150,20000", metadata(0,1,1).replace("250", "NaN"),
    metadata(4,1,1), metadata(0,0,1), metadata(0,1,0), metadata(0,1,1,x=301),
    metadata(0,1,1,second="86400"), metadata(0,1,1).replace("20000", "20000.5"))) {
    check(WidgetDialMetadata.parse(bad) == null) { "Admitted malformed metadata: $bad" }
  }
  val idle = WidgetDialInputPolicy()
  check(idle.accept(metadata(0,1,1), WALL + 1251, false, true) == null)
  check(idle.accept(metadata(0,1,1), WALL, false, true) == null) // stale sequence consumed
  check(WidgetDialInputPolicy().accept(metadata(0,1,1), WALL + 3_600_000, false, true) == null)
  check(WidgetDialInputPolicy().accept(metadata(0,1,1), WALL - 51, false, true) == null)
  check(WidgetDialInputPolicy().accept(metadata(0,1,1), WALL + 250, false, true)?.start == true)
  check(WidgetDialInputPolicy().accept(metadata(0,1,1), WALL + 1250, false, true)?.start == true)
  check(WidgetDialInputPolicy().accept(metadata(0,1,1), WALL + 251, true, false) == null)
  check(WidgetDialInputPolicy().accept(metadata(2,1,1,150,150,150,150), WALL + 1250, false, true)?.toggle == true)

  // Connecting never queues a stroke; readiness requires a new DOWN.
  val connecting = WidgetDialInputPolicy()
  check(connecting.accept(metadata(0,1,1), WALL, false, true)?.start == true)
  check(connecting.accept(metadata(1,2,1,x=150,y=250), WALL, true, false) == null)
  check(connecting.accept(metadata(0,3,2), WALL, true, false)?.steps == 0)
  check(connecting.accept(metadata(1,4,2,x=150,y=250), WALL, true, false)?.steps == 16)
  check(connecting.accept(metadata(1,3,2,x=150,y=50), WALL, true, false) == null)
  check(connecting.accept(metadata(1,5,2,x=50,y=150), WALL, true, false)?.steps == 16)
  check(connecting.accept(metadata(1,6,2,x=150,y=50,second="99"), WALL, true, false) == null)
  check(connecting.accept(metadata(1,7,2), WALL, true, false) == null) // delayed gap breaks stroke

  // A new document and a different stroke cannot inherit the old angular origin.
  val replaced = WidgetDialInputPolicy()
  check(replaced.accept(metadata(1,1,2,x=150,y=250), WALL, true, false) == null)
  check(replaced.accept(metadata(0,2,2), WALL, true, false) == null) // out-of-order DOWN rejected
  check(replaced.accept(metadata(1,3,2,x=50,y=150), WALL, true, false) == null)

  // Center taps switch mode, including down+up coalesced into one paint. A ring UP never plays motion.
  val center = WidgetDialInputPolicy()
  check(center.accept(metadata(2,1,1,150,150,150,150), WALL, false, true)?.toggle == true)
  check(center.accept(metadata(2,2,1,150,150,150,150), WALL, false, true) == null)
  check(center.accept(metadata(2,3,2), WALL, true, false) == null)
  check(center.accept(metadata(0,4,3,150,150,150,150), WALL, true, false)?.start == false)
  check(center.accept(metadata(1,5,3,250,150,150,150), WALL, true, false)?.steps == 0)
  check(center.accept(metadata(2,6,3,150,150,150,150), WALL, true, false)?.toggle == false)
  val fastRing = WidgetDialInputPolicy()
  check(fastRing.accept(metadata(2,1,1,x=250,y=156), WALL, false, true)?.start == true)
  check(fastRing.accept(metadata(2,2,1,x=250,y=156), WALL, false, true) == null)
  check(WidgetDialInputPolicy().accept(metadata(2,1,1,x=150,y=250), WALL, false, true) == null)
  check(WidgetDialInputPolicy().accept(metadata(2,1,1,x=250,y=156), WALL, true, false) == null)

  // Counterclockwise movement, cancellation, jumps, and crossing the center never invent angular travel.
  val motion = WidgetDialInputPolicy()
  check(motion.accept(metadata(0,1,1), WALL, true, false)?.steps == 0)
  check(motion.accept(metadata(1,2,1,x=150,y=50), WALL, true, false)?.steps == -16)
  check(motion.accept(metadata(3,3,1), WALL, true, false) == null)
  check(motion.accept(metadata(1,4,1,x=50,y=150), WALL, true, false) == null)
  check(motion.accept(metadata(0,5,2), WALL, true, false)?.steps == 0)
  check(motion.accept(metadata(1,6,2,x=50,y=150), WALL, true, false)?.steps == 0) // half-turn jump
  check(motion.accept(metadata(1,7,2,x=150,y=150), WALL, true, false)?.steps == 0)
  check(motion.accept(metadata(1,8,2,x=150,y=50), WALL, true, false)?.steps == 0) // fresh angular origin
  check(motion.accept(metadata(1,9,2), WALL, true, false)?.steps == 16)
  check(motion.accept(metadata(1,10,2,x=150,y=250,downX=249,downY=149), WALL, true, false)?.steps == 16)
  check(motion.accept(metadata(1,11,2,x=50,y=150,downX=200), WALL, true, false) == null)
  check(motion.accept(metadata(1,12,2,x=150,y=50), WALL, true, false) == null)

  // Authoritative document identity binds all fields and prevents stale-process revival.
  val doc = WidgetDialIdentity(7, "11111111-1111-4111-8111-111111111111", null, "volume")
  check(WidgetDialIdentity.parse(doc.uri()) == doc)
  check(doc.matches(doc.uri(), null, null))
  check(!doc.matches(doc.uri().replace("/7/", "/8/"), null, null))
  check(!doc.matches(doc.uri().replace("volume", "brightness"), null, null))
  check(!doc.matches(doc.uri(), "owner", 7))
  val live = doc.copy(operationId = "22222222-2222-4222-8222-222222222222")
  check(live.matches(live.uri(), live.operationId, 7))
  check(!live.matches(live.uri(), null, null))
  check(!live.matches(live.uri(), live.operationId, 8))
  check(WidgetDialIdentity.parse(doc.uri() + "?widgetId=8") == null)
  // Revocation remains authoritative even if disk removal fails and the old callback was queued.
  val registry = WidgetDialDocumentRegistry()
  check(registry.matches(doc, doc.uri(), null, null)) // fresh cold-start idle tap may connect only
  registry.register(doc)
  registry.revoke(7)
  check(!registry.matches(doc, doc.uri(), null, null)) // simulated failed prefs removal
  registry.register(live)
  check(!registry.matches(doc, doc.uri(), null, null))
  check(registry.matches(live, live.uri(), live.operationId, 7))
  registry.revoke(7)
  check(!registry.matches(live, live.uri(), live.operationId, 7))

  // Rejections do not touch or prolong the native lease; end and readiness invalidate admission.
  val session = WidgetDialSession("owner", 7, 1_000, WALL)
  check(!session.setReady("other", true, 1_001))
  check(session.setReady("owner", true, 1_002))
  check(session.adjustment("bad", 1, 30_000, WALL) == null)
  check(!session.active(31_002))
  val active = WidgetDialSession("owner", 7, 1_000, WALL)
  check(active.setReady("owner", true, 1_001))
  check(active.adjustment("brightness", -1, 2_000, WALL)?.sequence == 1)
  check(active.touch(30_000))
  check(active.active(59_999))
  check(!active.active(60_000))
  check(active.finish("owner"))
  check(!active.setReady("owner", true, 2_000))
  check(!active.finish("owner"))
  val bounded = WidgetDialSession("owner", 7, 1_000, WALL)
  check(!bounded.active(81_000))
  println("WidgetDialSessionTest: all input admission, gesture, identity, and lifetime checks passed")
}
