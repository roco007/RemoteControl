package com.remotemac.nfc

import org.junit.Assert.*
import org.junit.Test

class NfcLaunchPolicyTest {
  @Test fun freshColdNfcTapIsAdmitted() {
    assertFalse(NfcLaunchPolicy.discard(isNfc = true, restored = false, fromHistory = false))
  }
  @Test fun restoredOrHistoryNfcLaunchNeverReplays() {
    assertTrue(NfcLaunchPolicy.discard(isNfc = true, restored = true, fromHistory = false))
    assertTrue(NfcLaunchPolicy.discard(isNfc = true, restored = false, fromHistory = true))
    assertTrue(NfcLaunchPolicy.discard(isNfc = true, restored = true, fromHistory = true))
  }
  @Test fun ordinaryLaunchesAndDeepLinksArePreserved() {
    for (restored in listOf(false, true)) for (history in listOf(false, true)) {
      assertFalse(NfcLaunchPolicy.discard(isNfc = false, restored = restored, fromHistory = history))
    }
  }
}
