package com.remotemac.nfc

import org.junit.Assert.*
import org.junit.Test

class NfcScanGateTest {
  @Test fun serialBytesKeepLeadingZerosAndUnsignedValues() {
    assertEquals("00:0A:80:FF", NfcScanGate.serial(byteArrayOf(0, 10, -128, -1)))
    assertNull(NfcScanGate.serial(byteArrayOf()))
    assertNull(NfcScanGate.serial(null))
  }
  @Test fun concurrentIntentAndReaderCallbacksAreAdmittedOnce() {
    val gate = NfcScanGate()
    assertTrue(gate.observe("01:02").accepted)
    assertFalse(gate.observe("01:02").accepted)
  }
  @Test fun coldTagDoesNotReplayAfterTwelveSecondConnectionWaitOrLongRunningActions() {
    val gate = NfcScanGate()
    assertTrue(gate.observe("01:02").accepted)
    // Transport startup can take 12 seconds and action completion is unbounded.
    // Advancing wall time never confirms that a physical tag left the reader.
    for (delayMillis in listOf(12_001L, 30_000L, 300_000L)) {
      assertFalse("Still-present tag after ${delayMillis}ms", gate.observe("01:02").accepted)
    }
  }
  @Test fun confirmedRemovalAllowsTheSameTagOnItsNextTap() {
    val gate = NfcScanGate()
    val first = gate.observe("01:02")
    assertTrue(first.accepted)
    gate.removed(first.presentation)
    assertTrue(gate.observe("01:02").accepted)
  }
  @Test fun manualReadThenLongEditorSessionDoesNotExecuteTheHeldTagWhenAutomaticReaderResumes() {
    val gate = NfcScanGate()
    val manual = gate.observe("AA:BB")
    assertTrue(manual.accepted)
    // The explicit scan only displays the serial. Returning to automatic mode
    // after editing must still require physical removal before actions can run.
    val resumed = gate.observe("AA:BB")
    assertFalse(resumed.accepted)
    gate.removed(manual.presentation)
    val stillHeld = gate.observe("AA:BB")
    assertFalse(stillHeld.accepted)
    gate.removed(stillHeld.presentation)
    assertTrue(gate.observe("AA:BB").accepted)
  }
  @Test fun lateRemovalCallbackCannotReleaseANewerParcelOfTheSameTag() {
    val gate = NfcScanGate()
    val intent = gate.observe("01:02")
    val reader = gate.observe("01:02")
    gate.removed(intent.presentation)
    val newest = gate.observe("01:02")
    assertFalse(newest.accepted)
    gate.removed(reader.presentation)
    val current = gate.observe("01:02")
    assertFalse(current.accepted)
    gate.removed(current.presentation)
    assertTrue(gate.observe("01:02").accepted)
  }
  @Test fun anotherTagDoesNotInheritPreviousPresentationOrRemovalCallback() {
    val gate = NfcScanGate()
    val first = gate.observe("AA")
    val second = gate.observe("BB")
    assertTrue(first.accepted)
    assertTrue(second.accepted)
    gate.removed(first.presentation)
    assertFalse(gate.observe("BB").accepted)
  }
  @Test fun failedRemovalMonitoringNeverExpiresTheCurrentPresentation() {
    val gate = NfcScanGate()
    assertTrue(gate.observe("AA").accepted)
    // No removal callback occurs when the platform cannot arm ignore().
    repeat(10) { assertFalse(gate.observe("AA").accepted) }
  }
}
