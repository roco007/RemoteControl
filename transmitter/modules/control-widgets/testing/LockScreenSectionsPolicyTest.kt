package com.remotemac.widgets

fun main() {
  val defaults = listOf("voice", "soundLight", "mouse", "nfc")
  check(LockScreenSectionsPolicy.defaultOrder == defaults)
  check(LockScreenSectionsPolicy.normalize(null) == defaults)
  check(LockScreenSectionsPolicy.normalize(listOf("nfc", "nfc", "unknown", "mouse")) == listOf("nfc", "mouse", "voice", "soundLight"))
  check(LockScreenSectionsPolicy.normalize(listOf("mouse", "soundLight", "nfc")) == listOf("mouse", "soundLight", "nfc", "voice"))
  check(LockScreenSectionsPolicy.move(defaults, "nfc", 0) == listOf("nfc", "voice", "soundLight", "mouse"))
  check(LockScreenSectionsPolicy.move(defaults, "voice", 3) == listOf("soundLight", "mouse", "nfc", "voice"))
  check(LockScreenSectionsPolicy.move(defaults, "unknown", 0) == null)
  check(LockScreenSectionsPolicy.move(defaults, "voice", -1) == null)
  check(LockScreenSectionsPolicy.move(defaults, "voice", 4) == null)
  check(LockScreenSectionsPolicy.move(listOf("voice", "voice", "mouse", "nfc"), "voice", 1) == null)
  val writes = mutableListOf<List<String>>()
  val order = LockScreenSectionReorder(defaults) { next -> writes += next; true }
  check(order.begin("voice")); check(!order.begin("nfc"))
  check(order.preview(3)); check(order.order == listOf("soundLight", "mouse", "nfc", "voice")); check(writes.isEmpty())
  order.cancel(); check(order.order == defaults && writes.isEmpty())
  check(order.drop() == LockScreenSectionDrop.UNCHANGED)
  check(order.begin("nfc")); check(order.preview(0)); check(order.preview(2))
  check(order.drop() == LockScreenSectionDrop.SAVED)
  check(order.order == listOf("voice", "soundLight", "nfc", "mouse")); check(writes == listOf(order.order))
  check(order.drop() == LockScreenSectionDrop.UNCHANGED && writes.size == 1)
  check(order.begin("nfc")); check(order.preview(0)); order.cancel()
  check(order.order == writes.single())
  check(order.begin("voice")); check(order.preview(0)); check(order.drop() == LockScreenSectionDrop.UNCHANGED && writes.size == 1)
  check(!order.begin("unknown")); check(!order.preview(1))
  var saves = 0
  val failed = LockScreenSectionReorder(defaults) { saves++; false }
  check(failed.begin("voice")); check(failed.preview(2)); check(failed.drop() == LockScreenSectionDrop.FAILED)
  check(failed.order == defaults && saves == 1)
  val throws = LockScreenSectionReorder(defaults) { error("disk failed") }
  check(throws.begin("voice")); check(throws.preview(3)); check(throws.drop() == LockScreenSectionDrop.FAILED)
  check(throws.order == defaults)
  check(order.moveBy("mouse", -1) == LockScreenSectionDrop.SAVED)
  check(order.order == defaults)
  check(order.moveBy("voice", -1) == LockScreenSectionDrop.UNCHANGED)
  check(order.moveBy("voice", 2) == LockScreenSectionDrop.UNCHANGED)
  check(order.moveBy("voice", 1) == LockScreenSectionDrop.SAVED)
  check(order.order == listOf("soundLight", "voice", "mouse", "nfc"))
  check(LockScreenSectionsPolicy.normalize(order.order) == order.order)
  println("LockScreenSectionsPolicyTest: normalization, staged drag, cancel/revert, one-shot persistence, save failure and accessibility moves passed")
}
