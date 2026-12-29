package org.opengrind.security

data class BackoffState(
	val failedAttempts: Int = 0,
	val lockedUntilElapsedMs: Long = 0L,
	val lockedUntilWallMs: Long = 0L,
	val lastLockoutDurationMs: Long = 0L,
)

object PinBackoff {
	const val FREE_ATTEMPTS = 3
	const val MAX_LOCKOUT_MS = 15L * 60L * 1_000L

	private val SCHEDULE_MS = longArrayOf(
		5_000L,
		15_000L,
		30_000L,
		60_000L,
		300_000L,
		900_000L,
	)

	fun lockoutDurationMs(failedAttempts: Int): Long {
		if (failedAttempts <= FREE_ATTEMPTS) return 0L
		val index = (failedAttempts - FREE_ATTEMPTS - 1).coerceIn(0, SCHEDULE_MS.lastIndex)
		return SCHEDULE_MS[index].coerceAtMost(MAX_LOCKOUT_MS)
	}

	fun remainingMs(
		state: BackoffState,
		nowElapsedMs: Long,
		nowWallMs: Long,
		sameBoot: Boolean,
	): Long {
		if (state.lastLockoutDurationMs <= 0L) return 0L
		if (sameBoot && state.lockedUntilElapsedMs > 0L) {
			val delta = state.lockedUntilElapsedMs - nowElapsedMs
			return if (delta > 0L) delta.coerceAtMost(MAX_LOCKOUT_MS) else 0L
		}
		if (state.lockedUntilWallMs > 0L) {
			val wallDelta = state.lockedUntilWallMs - nowWallMs
			// If wall clock moved backwards suspiciously beyond max lockout, fail safe to stored duration
			return when {
				wallDelta > state.lastLockoutDurationMs -> state.lastLockoutDurationMs.coerceAtMost(MAX_LOCKOUT_MS)
				wallDelta > 0L -> wallDelta.coerceAtMost(MAX_LOCKOUT_MS)
				else -> 0L
			}
		}
		return state.lastLockoutDurationMs.coerceAtMost(MAX_LOCKOUT_MS)
	}

	fun recordFailure(
		state: BackoffState,
		nowElapsedMs: Long,
		nowWallMs: Long,
	): BackoffState {
		val attempts = (state.failedAttempts + 1).coerceAtLeast(1)
		val duration = lockoutDurationMs(attempts)
		return if (duration <= 0L) {
			BackoffState(
				failedAttempts = attempts,
				lockedUntilElapsedMs = 0L,
				lockedUntilWallMs = 0L,
				lastLockoutDurationMs = 0L,
			)
		} else {
			BackoffState(
				failedAttempts = attempts,
				lockedUntilElapsedMs = nowElapsedMs + duration,
				lockedUntilWallMs = nowWallMs + duration,
				lastLockoutDurationMs = duration,
			)
		}
	}

	fun recordSuccess(): BackoffState = BackoffState()
}
