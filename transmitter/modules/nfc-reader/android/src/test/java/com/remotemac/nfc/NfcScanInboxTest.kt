package com.remotemac.nfc

import org.junit.Assert.*
import org.junit.Test

class NfcScanInboxTest {
  @Test fun onlyTheLatestStartupScanCanRunAndNothingRemainsForALaterForeground() {
    val inbox = NfcScanInbox()
    inbox.record(mapOf("serialId" to "AA", "detectedAt" to 1000L))
    inbox.record(mapOf("serialId" to "BB", "detectedAt" to 2000L))
    assertEquals("BB", inbox.take(2001L)?.get("serialId"))
    assertNull(inbox.take(10_000L))
  }
  @Test fun expiredStartupScansAreDroppedWithoutLeavingAnActionBehind() {
    val inbox = NfcScanInbox()
    inbox.record(mapOf("serialId" to "AA", "detectedAt" to 1000L))
    assertNull(inbox.take(31_001L))
    assertNull(inbox.take(31_002L))
  }
  @Test fun backwardsClockChangeDoesNotMakeAnOldScanFresh() {
    val inbox = NfcScanInbox()
    inbox.record(mapOf("serialId" to "AA", "detectedAt" to 1000L))
    assertNull(inbox.take(900L))
  }
  @Test fun newerLiveScanClearsAnUndrainedStartupScan() {
    val inbox = NfcScanInbox()
    inbox.record(mapOf("serialId" to "AA", "detectedAt" to 1000L))
    inbox.record(mapOf("serialId" to "BB", "detectedAt" to 2000L), delivered = true)
    assertNull(inbox.take(2001L))
  }
  @Test fun newerOneShotScanClearsAnUndrainedStartupScan() {
    val inbox = NfcScanInbox()
    inbox.record(mapOf("serialId" to "AA", "detectedAt" to 1000L))
    inbox.record(mapOf("serialId" to "BB", "detectedAt" to 2000L), delivered = true)
    assertNull(inbox.take(10_000L))
    assertNull(inbox.take(10_001L))
  }
}
