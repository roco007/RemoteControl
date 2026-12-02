package com.remotemac.bluetooth

import org.junit.Assert.*
import org.junit.Test

class BluetoothExecutionLeaseTest {
  @Test fun `background transport requires a live lease and an already bonded peer`() {
    val lease = BluetoothExecutionLease()
    assertFalse(lease.permitsTransport(false, 0))
    assertFalse(lease.permitsPeer(false, true, 0))
    assertTrue(lease.acquire("scan", 10))
    assertTrue(lease.permitsTransport(false, 11))
    assertFalse(lease.permitsPeer(false, false, 11))
    assertTrue(lease.permitsPeer(false, true, 11))
    assertFalse(lease.permitsTransport(false, 90_010))
    assertFalse(lease.permitsPeer(false, true, 90_010))
  }

  @Test fun `lease expiration and release preserve visible UI eligibility`() {
    val lease = BluetoothExecutionLease()
    assertTrue(lease.permitsTransport(true, 0))
    assertTrue(lease.permitsPeer(true, false, 0))
    assertTrue(lease.acquire("scan", 0))
    assertTrue(lease.release("scan"))
    assertTrue(lease.permitsTransport(true, 100_000))
    assertTrue(lease.permitsPeer(true, false, 100_000))
    assertFalse(lease.permitsTransport(false, 100_000))
  }

  @Test fun `duplicate starts are bounded and wrong completion cannot release a newer scan`() {
    val lease = BluetoothExecutionLease()
    assertFalse(lease.acquire("", 0))
    assertFalse(lease.acquire("x".repeat(129), 0))
    assertTrue(lease.acquire("first", 0))
    assertFalse(lease.acquire("second", 1))
    assertTrue(lease.acquire("first", 89_999))
    assertEquals(90_000, lease.expiresAt)
    assertFalse(lease.acquire("first", 90_000))
    assertFalse(lease.release("second"))
    assertTrue(lease.release("first"))
    assertTrue(lease.acquire("second", 90_001))
    assertFalse(lease.release("first"))
    assertTrue(lease.active(90_002))
  }
}
