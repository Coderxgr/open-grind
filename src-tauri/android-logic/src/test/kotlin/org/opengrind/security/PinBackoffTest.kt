package org.opengrind.security

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PinBackoffTest {
	@Test
	fun allowsFreeAttemptsBeforeBackoffStarts() {
		var state = BackoffState()
		repeat(3) {
			state = PinBackoff.recordFailure(state, nowElapsedMs = 1_000L, nowWallMs = 10_000L)
			assertEquals(0L, PinBackoff.remainingMs(state, 1_000L, 10_000L, sameBoot = true))
		}
		assertEquals(3, state.failedAttempts)
	}

	@Test
	fun appliesCappedExponentialBackoffAndResetsOnSuccess() {
		var state = BackoffState()
		repeat(4) { state = PinBackoff.recordFailure(state, 1_000L, 10_000L) }
		assertEquals(5_000L, state.lastLockoutDurationMs)
		assertEquals(5_000L, PinBackoff.remainingMs(state, 1_000L, 10_000L, sameBoot = true))
		assertEquals(0L, PinBackoff.remainingMs(state, 6_000L, 15_000L, sameBoot = true))

		repeat(10) { state = PinBackoff.recordFailure(state, 10_000L, 20_000L) }
		assertEquals(PinBackoff.MAX_LOCKOUT_MS, state.lastLockoutDurationMs)

		state = PinBackoff.recordSuccess()
		assertEquals(0, state.failedAttempts)
		assertEquals(0L, PinBackoff.remainingMs(state, 10_000L, 20_000L, sameBoot = true))
	}

	@Test
	fun handlesClockRollbackSafelyAcrossReboots() {
		var state = BackoffState()
		repeat(5) { state = PinBackoff.recordFailure(state, 50_000L, 100_000L) }
		val remaining = PinBackoff.remainingMs(
			state = state,
			nowElapsedMs = 500L,
			nowWallMs = 1_000L,
			sameBoot = false,
		)
		assertTrue(remaining > 0L)
		assertEquals(state.lastLockoutDurationMs, remaining)
	}
}
