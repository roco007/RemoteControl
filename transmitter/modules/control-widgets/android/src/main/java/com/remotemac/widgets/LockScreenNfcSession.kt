package com.remotemac.widgets

internal data class LockScreenNfcAction(val id: String, val name: String, val target: String, val runnable: Boolean, val unavailableReason: String?)
internal data class LockScreenNfcRow(val id: String, val name: String, val runnable: Boolean, val unavailableReason: String?, val actions: List<LockScreenNfcAction>)
internal class LockScreenNfcCatalog private constructor(val id: String, val rows: List<LockScreenNfcRow>) {
  fun runnable(selectionId: String) = rows.any { row -> row.id == selectionId && row.runnable ||
    row.actions.any { it.id == selectionId && it.runnable } }
  companion object {
    private val rowKeys = setOf("id", "name", "runnable", "unavailableReason", "actions")
    private val actionKeys = setOf("id", "name", "target", "runnable", "unavailableReason")
    private fun text(value: Any?, max: Int): String? = (value as? String)?.takeIf {
      it.isNotBlank() && it.codePointCount(0, it.length) <= max
    }
    fun parse(id: String, rows: List<Map<String, Any?>>): LockScreenNfcCatalog? {
      if (text(id, 180) == null || rows.size > 100) return null
      val ids = mutableSetOf<String>(); var actionCount = 0
      val parsed = mutableListOf<LockScreenNfcRow>()
      for (row in rows) {
        if (row.keys.any { it !in rowKeys }) return null
        val rowId = text(row["id"], 180) ?: return null
        val name = text(row["name"], 120) ?: return null
        val runnable = row["runnable"] as? Boolean ?: return null
        val reason = if (row.containsKey("unavailableReason")) text(row["unavailableReason"], 180) ?: return null else null
        if (!ids.add(rowId)) return null
        val rawActions = row["actions"] as? List<*> ?: return null
        actionCount += rawActions.size
        if (actionCount > 500) return null
        val actions = mutableListOf<LockScreenNfcAction>()
        for (rawAction in rawActions) {
          val action = rawAction as? Map<*, *> ?: return null
          if (action.keys.any { it !in actionKeys }) return null
          val actionId = text(action["id"], 180) ?: return null
          val actionName = text(action["name"], 120) ?: return null
          val target = (action["target"] as? String)?.takeIf { it == "client" || it == "server" } ?: return null
          val actionRunnable = action["runnable"] as? Boolean ?: return null
          val actionReason = if (action.containsKey("unavailableReason")) text(action["unavailableReason"], 180) ?: return null else null
          if (!ids.add(actionId)) return null
          actions += LockScreenNfcAction(actionId, actionName, target, actionRunnable, actionReason)
        }
        if (runnable != actions.any { it.runnable }) return null
        parsed += LockScreenNfcRow(rowId, name, runnable, reason, actions.toList())
      }
      return LockScreenNfcCatalog(id, parsed.toList())
    }
  }
}
internal class LockScreenNfcSession private constructor(val id: String, val kind: String, val hostId: String,
  val createdAt: Long, val deadlineAt: Long, val catalogId: String?, val selectionId: String?, private val startedAt: Long) {
  val duration get() = if (kind == "catalog") CATALOG_MS else RUN_MS
  private var ended = false
  var publishedCatalog: LockScreenNfcCatalog? = null; private set
  fun active(id: String, hostId: String?, now: Long, available: Boolean) = !ended && available &&
    this.id == id && this.hostId == hostId && now >= startedAt && now - startedAt < duration
  fun publish(id: String, catalogId: String, rows: List<Map<String, Any?>>, hostId: String?, now: Long, available: Boolean): LockScreenNfcCatalog? {
    if (kind != "catalog" || catalogId != this.id || publishedCatalog != null || !active(id, hostId, now, available)) return null
    return LockScreenNfcCatalog.parse(catalogId, rows)?.also { publishedCatalog = it }
  }
  fun finish(id: String): Boolean {
    if (this.id != id || ended) return false
    ended = true
    return true
  }
  companion object {
    const val CATALOG_MS = 15_000L
    const val RUN_MS = 90_000L
    fun create(id: String, kind: String, hostId: String, now: Long, createdAt: Long,
      catalog: LockScreenNfcCatalog?, catalogId: String?, selectionId: String?): LockScreenNfcSession? {
      if (id.isBlank() || id.length > 180 || hostId.isBlank() || hostId.length > 180 || now < 0 ||
        createdAt < 0 || createdAt > Long.MAX_VALUE - RUN_MS || kind !in setOf("catalog", "run")) return null
      if (kind == "catalog" && (catalogId != null || selectionId != null)) return null
      if (kind == "run" && (catalog == null || catalog.id != catalogId || selectionId == null || !catalog.runnable(selectionId))) return null
      return LockScreenNfcSession(id, kind, hostId, createdAt, createdAt + if (kind == "catalog") CATALOG_MS else RUN_MS,
        catalogId, selectionId, now)
    }
  }
}
