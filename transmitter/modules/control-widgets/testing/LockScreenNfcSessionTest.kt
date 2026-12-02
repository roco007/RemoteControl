package com.remotemac.widgets

private fun action(id: String, runnable: Boolean = true, name: String = "Action") = mapOf<String, Any?>(
  "id" to id, "name" to name, "target" to "server", "runnable" to runnable)
private fun row(id: String, actions: List<Map<String, Any?>>, runnable: Boolean = true) = mapOf<String, Any?>(
  "id" to id, "name" to "Routine", "runnable" to runnable, "actions" to actions)

fun main() {
  val rows = listOf(row("routine", listOf(action("one"), action("phone", false)), true) +
    ("unavailableReason" to "One action requires an unlocked phone."))
  val catalog = checkNotNull(LockScreenNfcCatalog.parse("catalog", rows))
  check(catalog.runnable("routine") && catalog.runnable("one") && !catalog.runnable("phone") && !catalog.runnable("missing"))
  check(catalog.rows.single().actions.size == 2)
  for (bad in listOf(
    listOf(row("routine", listOf(action("routine")))),
    listOf(row("routine", listOf(action("one"), action("one")))),
    listOf(row("one", listOf(action("two"))), row("one", emptyList(), false)),
    listOf(row("routine", listOf(action("one") + ("val" to "https://example.com")))),
    listOf(row("routine", listOf(action("one") + ("target" to "other")))),
    listOf(row("routine", listOf(action("one") + ("runnable" to "true")))),
    listOf(row("routine", listOf(action("one", name = "a".repeat(121))))),
    listOf(row("routine", listOf(action("one"))) + ("unavailableReason" to "a".repeat(181))),
    (0..100).map { row("r$it", emptyList(), false) },
    listOf(row("routine", (0..500).map { action("a$it") }))
  )) check(LockScreenNfcCatalog.parse("catalog", bad) == null)
  check(LockScreenNfcCatalog.parse("catalog", listOf(row("routine", listOf(action("one", name = "😀".repeat(120)))))) != null)
  check(LockScreenNfcCatalog.parse(" ", rows) == null)
  val loading = checkNotNull(LockScreenNfcSession.create("catalog", "catalog", "host", 100, 1000, null, null, null))
  check(loading.deadlineAt == 16_000L)
  check(loading.active("catalog", "host", 101, true))
  check(!loading.active("old", "host", 101, true) && !loading.active("catalog", "old-host", 101, true))
  check(!loading.active("catalog", "host", 101, false))
  check(loading.publish("catalog", "wrong", rows, "host", 102, true) == null)
  check(loading.publish("catalog", "catalog", rows, "host", 102, true) != null)
  check(loading.publish("catalog", "catalog", rows, "host", 103, true) == null) // one catalog per operation
  check(!loading.finish("old") && loading.finish("catalog") && !loading.finish("catalog"))
  check(!loading.active("catalog", "host", 104, true))
  check(LockScreenNfcSession.create("bad", "run", "host", 100, 1000, catalog, "other", "one") == null)
  check(LockScreenNfcSession.create("bad", "run", "host", 100, 1000, catalog, "catalog", "phone") == null)
  check(LockScreenNfcSession.create("bad", "catalog", "host", 100, 1000, catalog, "catalog", "one") == null)
  val run = checkNotNull(LockScreenNfcSession.create("run", "run", "host", 100, 1000, catalog, "catalog", "one"))
  check(run.deadlineAt == 91_000L && run.active("run", "host", 90_099, true))
  check(!run.active("run", "host", 90_100, true) && !run.active("run", "host", 99, true))
  check(run.publish("run", "run", rows, "host", 102, true) == null)
  check(run.finish("run") && !run.active("run", "host", 103, true))
  val late = checkNotNull(LockScreenNfcSession.create("late", "catalog", "new-host", 100, 1000, null, null, null))
  check(late.publish("late", "late", rows, "old-host", 101, true) == null)
  check(late.publish("late", "late", rows, "new-host", 15_100, true) == null)
  println("LockScreenNfcSessionTest: strict read-only catalog, bounded IDs, unavailable selections, exact host, expiry and no late replay passed")
}
