package com.remotemac.widgets

fun main() {
  val session = LockScreenVoiceSession("voice", "host", 1_000, 10_000)
  check(session.phase == "listening" && session.deadlineAt == 100_000L)
  check(session.listening("voice", "host", 1_001, 10_001, true))
  check(!session.listening("old", "host", 1_001, 10_001, true))
  check(!session.listening("voice", "old-host", 1_001, 10_001, true))
  check(!session.listening("voice", "host", 1_001, 10_001, false))
  check(session.acceptFinal("voice", "old-host", "open Safari", 0.9, 1_002, 10_002, true) == null)
  check(session.acceptFinal("voice", "host", "open Safari", 0.9, 1_002, 10_002, false) == null)
  val result = checkNotNull(session.acceptFinal("voice", "host", "  open Safari  ", -1.0, 1_002, 10_002, true))
  check(result.transcript == "open Safari" && result.confidence == null && session.phase == "processing")
  check(session.acceptFinal("voice", "host", "lock", 0.9, 1_003, 10_003, true) == null)
  check(!session.listening("voice", "host", 1_003, 10_003, true))
  check(session.dispatchAllowed("voice", "host", 1_003, 10_003, true))
  check(!session.dispatchAllowed("voice", "host", 1_003, 10_003, false))
  check(!session.dispatchAllowed("voice", "old-host", 1_003, 10_003, true))
  check(!session.dispatchAllowed("voice", "host", 91_000, 10_003, true)) // monotonic expiry even if wall time changes
  check(!session.dispatchAllowed("voice", "host", 1_003, 100_000, true))
  check(!session.finish("old") && session.finish("voice") && !session.finish("voice"))
  check(!session.dispatchAllowed("voice", "host", 1_004, 10_004, true))
  val canceled = LockScreenVoiceSession("cancel", "host", 1_000, 10_000)
  check(canceled.finish("cancel"))
  check(canceled.acceptFinal("cancel", "host", "lock", 0.9, 1_001, 10_001, true) == null)
  val late = LockScreenVoiceSession("late", "host", 1_000, 10_000)
  check(late.acceptFinal("late", "host", "lock", 0.9, 21_001, 10_001, true) == null)
  check(late.acceptFinal("late", "host", "lock", 0.9, 1_001, 30_001, true) == null)
  check(late.acceptFinal("late", "host", "lock", 0.9, 999, 10_001, true) == null)
  for ((raw, confidence) in listOf(" " to 0.9, "a".repeat(321) to 0.9, "open\nSafari" to 0.9,
    "lock" to Double.NaN, "lock" to 1.1, "lock" to -0.1)) {
    val invalid = LockScreenVoiceSession("invalid", "host", 1_000, 10_000)
    check(invalid.acceptFinal("invalid", "host", raw, confidence, 1_001, 10_001, true) == null)
    check(!invalid.dispatchAllowed("invalid", "host", 1_001, 10_001, true))
  }
  println("LockScreenVoiceSessionTest: exact host, one final, shared transcript validation, canceled callbacks and monotonic deadlines passed")
}
