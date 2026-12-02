package com.remotemac.widgets

fun main() {
  val installed = mutableMapOf("voice" to mutableSetOf(1, 2), "soundLight" to mutableSetOf(9), "gestures" to mutableSetOf(10), "mouse" to mutableSetOf(11))
  val queries = mutableListOf<String>()
  val before = mutableListOf<Pair<String, Int>>()
  val deleted = mutableListOf<Int>()
  val cleaned = mutableListOf<Pair<String, Int>>()
  val removed = WidgetRemovalPolicy.remove("voice", { kind -> queries.add(kind); installed.getValue(kind).toSet() },
    { kind, id -> before.add(kind to id) }, { id -> deleted.add(id); installed.values.forEach { it.remove(id) } },
    { kind, id -> cleaned.add(kind to id) })
  check(removed == WidgetRemovalResult(2, 2, 0))
  check(queries == listOf("voice", "voice"))
  check(deleted == listOf(1, 2) && before == listOf("voice" to 1, "voice" to 2) && cleaned == before)
  check(installed.getValue("soundLight") == setOf(9) && installed.getValue("gestures") == setOf(10) && installed.getValue("mouse") == setOf(11))

  val mouse = WidgetRemovalPolicy.remove("mouse", { installed.getValue(it).toSet() }, { _, _ -> },
    { id -> check(id == 11); installed.getValue("mouse").remove(id) }, { kind, id -> check(kind == "mouse" && id == 11) })
  check(mouse == WidgetRemovalResult(1, 1, 0) && installed.getValue("soundLight") == setOf(9))

  // One launcher denial cannot prevent other removals, and a thrown call is not proof the ID survived.
  installed["voice"] = mutableSetOf(1, 2); installed["soundLight"] = mutableSetOf(3); installed["gestures"] = mutableSetOf(4)
  installed["mouse"] = mutableSetOf(5)
  cleaned.clear(); deleted.clear()
  val partial = WidgetRemovalPolicy.remove("all", { installed.getValue(it).toSet() }, { _, _ -> }, { id ->
    deleted.add(id)
    if (id == 2) error("launcher refused")
    installed.values.forEach { it.remove(id) }
    if (id == 3) error("binder returned an error after deletion")
    if (id == 4) installed.getValue("voice").add(99) // new widget was not in the removal request
  }, { kind, id -> cleaned.add(kind to id) })
  check(partial == WidgetRemovalResult(5, 4, 2))
  check(deleted == listOf(1, 2, 3, 4, 5) && 99 !in deleted)
  check(cleaned.toSet() == setOf("voice" to 1, "soundLight" to 3, "gestures" to 4, "mouse" to 5))

  // Failed lifecycle cancellation prevents that ID's deletion, but not the next widget.
  val survived = mutableSetOf(1, 2)
  deleted.clear()
  val busy = WidgetRemovalPolicy.remove("voice", { survived.toSet() }, { _, id -> if (id == 1) error("cleanup failed") },
    { id -> deleted.add(id); survived.remove(id) }, { _, _ -> })
  check(busy == WidgetRemovalResult(2, 1, 1) && deleted == listOf(2))

  // No optimistic success or preference cleanup when the verification query is unavailable.
  var queryCount = 0; var cleanupCount = 0; var deletionAttempted = false
  check(runCatching { WidgetRemovalPolicy.remove("voice", {
    if (++queryCount == 2) error("query failed") else setOf(1)
  }, { _, _ -> }, { deletionAttempted = true }, { _, _ -> cleanupCount++ }) }.isFailure)
  check(deletionAttempted && cleanupCount == 0)
  deleted.clear()
  check(runCatching { WidgetRemovalPolicy.remove("all", { kind ->
    if (kind == "gestures") error("initial query failed") else setOf(if (kind == "voice") 1 else 2)
  }, { _, _ -> }, { deleted.add(it) }, { _, _ -> }) }.isFailure)
  check(deleted.isEmpty())
  queryCount = 0
  check(runCatching { WidgetRemovalPolicy.remove("unrelated", { queryCount++; setOf(999) }, { _, _ -> }, {}, { _, _ -> }) }.isFailure)
  check(queryCount == 0)
  val cleanupAttempts = mutableListOf<Int>()
  queryCount = 0
  check(runCatching { WidgetRemovalPolicy.remove("voice", { if (++queryCount == 1) setOf(1, 2) else emptySet() },
    { _, _ -> }, {}, { _, id -> cleanupAttempts.add(id); if (id == 1) error("preference cleanup failed") }) }.isFailure)
  check(cleanupAttempts == listOf(1, 2))
  // Denied/no-op removals must restore fresh controls for initial widgets that really survived.
  val restored = mutableListOf<Pair<String, Int>>()
  val retained = WidgetRemovalPolicy.remove("soundLight", { setOf(7, 8) }, { _, _ -> },
    { id -> if (id == 7) error("launcher refused") }, { _, _ -> error("survivor preferences must remain") },
    { kind, id -> restored.add(kind to id); if (id == 7) error("one redraw failed") })
  check(retained == WidgetRemovalResult(2, 0, 2))
  check(restored == listOf("soundLight" to 7, "soundLight" to 8))
  // A failed verification query stays unknown even when a one-time recovery query can restore a survivor.
  queryCount = 0; restored.clear(); cleanupCount = 0
  check(runCatching { WidgetRemovalPolicy.remove("soundLight", {
    when (++queryCount) { 1 -> setOf(7, 8); 2 -> error("verification unavailable"); else -> setOf(8, 99) }
  }, { _, _ -> }, {}, { _, _ -> cleanupCount++ }, { kind, id -> restored.add(kind to id) }) }.isFailure)
  check(queryCount == 3 && cleanupCount == 0 && restored == listOf("soundLight" to 8))
  val counts = WidgetRemovalPolicy.counts { kind -> if (kind == "voice") setOf(-1, 0, 1, 2) else emptySet() }
  check(counts == mapOf("voice" to 2, "soundLight" to 0, "gestures" to 0, "mouse" to 0))
  println("WidgetRemovalPolicyTest: scoped deletion, partial failures, verification, and unknown outcomes passed")
}
