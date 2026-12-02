package com.remotemac.gestures

import org.junit.Assert.*
import org.junit.Test

class GestureConnectionLeaseTest {
  @Test fun `running and uncertain native work prevents headless handoff`() {
    val lease = GestureConnectionLease()
    assertFalse(lease.acquire("scan", 0, busy = true))
    assertNull(lease.owner)
    assertTrue(lease.acquire("scan", 0, busy = false))
    assertFalse(lease.acquire("other", 1, busy = false))
    assertFalse(lease.release("other"))
    assertEquals("scan", lease.owner)
    assertTrue(lease.release("scan"))
    assertTrue(lease.acquire("next", 2, busy = false))
  }

  @Test fun `repeat acquisition and stale cleanup cannot extend or release another task`() {
    val lease = GestureConnectionLease()
    assertTrue(lease.acquire("first", 10, busy = false))
    assertTrue(lease.acquire("first", 80_000, busy = false))
    assertEquals(90_010, lease.expiresAt)
    assertFalse(lease.expired(90_009))
    assertTrue(lease.expired(90_010))
    assertFalse(lease.acquire("first", 90_010, busy = false))
    assertTrue(lease.release("first"))
    assertTrue(lease.acquire("second", 90_010, busy = false))
    assertFalse(lease.release("first"))
    assertEquals("second", lease.owner)
  }

  @Test fun `empty or unbounded owner cannot acquire native connectivity`() {
    val lease = GestureConnectionLease()
    assertFalse(lease.acquire(" ", 0, busy = false))
    assertFalse(lease.acquire("x".repeat(129), 0, busy = false))
    assertNull(lease.owner)
  }
}
