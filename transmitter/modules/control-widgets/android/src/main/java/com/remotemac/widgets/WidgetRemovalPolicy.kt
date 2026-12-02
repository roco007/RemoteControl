package com.remotemac.widgets

internal data class WidgetRemovalResult(val requested: Int, val removed: Int, val remaining: Int) {
  fun toMap() = mapOf("requested" to requested, "removed" to removed, "remaining" to remaining)
}

/** Only provider-enumerated IDs enter this operation; callers can never supply widget IDs. */
internal object WidgetRemovalPolicy {
  private val kinds = listOf("voice", "soundLight", "gestures", "mouse")
  private fun selected(kind: String): List<String> {
    require(kind == "all" || kind in kinds) { "Unknown widget kind." }
    return if (kind == "all") kinds else listOf(kind)
  }
  private fun snapshot(kinds: List<String>, query: (String) -> Set<Int>) =
    kinds.associateWith { kind -> query(kind).filter { it > 0 }.toSet() }
  fun counts(query: (String) -> Set<Int>) = snapshot(kinds, query).mapValues { it.value.size }

  fun remove(kind: String, query: (String) -> Set<Int>, beforeDelete: (String, Int) -> Unit,
    delete: (Int) -> Unit, confirmedRemoval: (String, Int) -> Unit,
    restoreSurvivor: (String, Int) -> Unit = { _, _ -> }): WidgetRemovalResult {
    val selected = selected(kind)
    // Finish every initial query before any lifecycle mutation or deletion.
    val initial = snapshot(selected, query)
    val requested = initial.values.sumOf { it.size }
    require(initial.values.flatten().toSet().size == requested) { "Widget provider identities are inconsistent." }
    for ((provider, ids) in initial) for (id in ids) {
      // A partial launcher failure must not stop independent widget removals.
      runCatching { beforeDelete(provider, id); delete(id) }
    }
    // Exceptions here propagate as unknown outcomes. No successful delete call is treated as proof.
    val verified = try { snapshot(selected, query) } catch (failure: Exception) {
      // A failed verification remains unknown. One fresh own-provider query can still repair
      // canceled controls on known survivors; it never retries deletion or claims success.
      for ((provider, ids) in initial) runCatching {
        val survivors = query(provider)
        for (id in ids) if (id in survivors) runCatching { restoreSurvivor(provider, id) }
      }
      throw failure
    }
    for ((provider, ids) in initial) for (id in ids) if (id in verified.getValue(provider)) {
      runCatching { restoreSurvivor(provider, id) }
    }
    val remaining = verified.values.flatten().toSet()
    val removed = initial.flatMap { (provider, ids) -> ids.filter { it !in remaining }.map { provider to it } }
    var cleanupFailure: Throwable? = null
    for ((provider, id) in removed) runCatching { confirmedRemoval(provider, id) }
      .onFailure { if (cleanupFailure == null) cleanupFailure = it }
    cleanupFailure?.let { throw IllegalStateException("Widgets were removed, but their local settings could not be fully cleared.", it) }
    return WidgetRemovalResult(requested, removed.size, remaining.size)
  }
}
