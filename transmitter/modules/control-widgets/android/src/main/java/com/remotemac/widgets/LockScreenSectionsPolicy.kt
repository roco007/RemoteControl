package com.remotemac.widgets

internal object LockScreenSectionsPolicy {
  val defaultOrder = listOf("voice", "soundLight", "mouse", "nfc")
  fun normalize(saved: List<String>?): List<String> =
    (saved.orEmpty().filter { it in defaultOrder }.distinct() + defaultOrder).distinct()
  fun move(order: List<String>, section: String, destination: Int): List<String>? {
    if (order.size != defaultOrder.size || order != normalize(order) || section !in order || destination !in order.indices) return null
    return order.toMutableList().apply { remove(section); add(destination, section) }.toList()
  }
}

internal enum class LockScreenSectionDrop { UNCHANGED, SAVED, FAILED }

/** Only a completed transaction may save. Selection belongs to the Activity, never to this order. */
internal class LockScreenSectionReorder(initial: List<String>, private val persist: (List<String>) -> Boolean) {
  private var saved = LockScreenSectionsPolicy.normalize(initial)
  private var moving: String? = null
  var order: List<String> = saved; private set
  fun begin(section: String): Boolean {
    if (moving != null || section !in saved) return false
    moving = section; order = saved; return true
  }
  fun preview(destination: Int): Boolean {
    val section = moving ?: return false
    order = LockScreenSectionsPolicy.move(order, section, destination) ?: return false
    return true
  }
  fun cancel() { moving = null; order = saved }
  fun drop(): LockScreenSectionDrop {
    if (moving == null) return LockScreenSectionDrop.UNCHANGED
    moving = null
    if (order == saved) return LockScreenSectionDrop.UNCHANGED
    val next = order.toList()
    if (!runCatching { persist(next) }.getOrDefault(false)) { order = saved; return LockScreenSectionDrop.FAILED }
    saved = next; order = saved
    return LockScreenSectionDrop.SAVED
  }
  fun moveBy(section: String, distance: Int): LockScreenSectionDrop {
    cancel()
    val destination = saved.indexOf(section) + distance
    if (distance !in listOf(-1, 1) || section !in saved || destination !in saved.indices || !begin(section)) return LockScreenSectionDrop.UNCHANGED
    preview(destination); return drop()
  }
}
