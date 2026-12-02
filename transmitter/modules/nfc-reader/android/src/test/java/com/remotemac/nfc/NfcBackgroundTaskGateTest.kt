package com.remotemac.nfc

import org.junit.Assert.*
import org.junit.Test

class NfcBackgroundTaskGateTest {
  @Test fun admitsOneFreshScanAndRejectsParallelOrDuplicateServiceStarts() {
    val gate = NfcBackgroundTaskGate()
    assertTrue(gate.begin("first", 1000, 1001, false))
    assertFalse(gate.begin("first", 1000, 1002, false))
    assertFalse(gate.begin("second", 1002, 1003, false))
    assertEquals("first", gate.activeId)
  }
  @Test fun neverReplaysCompletedOrRedeliveredRequests() {
    val gate = NfcBackgroundTaskGate()
    assertFalse(gate.begin("restored", 1000, 1001, true))
    assertTrue(gate.begin("first", 1000, 1001, false))
    assertTrue(gate.finish("first"))
    assertFalse(gate.begin("first", 1000, 1002, false))
    assertTrue(gate.begin("new-scan", 1002, 1003, false))
  }
  @Test fun staleCompletionCannotStopAnotherTask() {
    val gate = NfcBackgroundTaskGate()
    assertTrue(gate.begin("first", 1000, 1001, false))
    assertFalse(gate.finish("stale"))
    assertEquals("first", gate.activeId)
    assertTrue(gate.finish("first"))
    assertFalse(gate.finish("first"))
  }
  @Test fun staleFutureAndEmptyScansAreRejectedWithoutAnOwner() {
    val gate = NfcBackgroundTaskGate()
    assertFalse(gate.begin("old", 1000, 31_001, false))
    assertFalse(gate.begin("future", 2000, 1000, false))
    assertFalse(gate.begin("", 1000, 1001, false))
    assertNull(gate.activeId)
  }
}
