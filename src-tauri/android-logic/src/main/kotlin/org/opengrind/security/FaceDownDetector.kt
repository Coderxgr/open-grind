package org.opengrind.security

import kotlin.math.sqrt

/**
 * Pure orientation detector for optional Panic Mode face-down gesture.
 *
 * Requires the device to start in a non-face-down orientation before arming,
 * hold a stable face-down posture for [stableDurationMs], and respects a
 * [cooldownMs] debounce window to prevent accidental or repeated triggers.
 */
class FaceDownDetector(
	private val faceDownZThreshold: Float = -6.5f,
	private val maxHorizontalAccel: Float = 7.2f,
	private val stableDurationMs: Long = 250L,
	private val cooldownMs: Long = 5_000L,
) {
	private var armed = false
	private var faceDownSinceMs: Long? = null
	private var lastTriggerMs: Long? = null
	private var latched = false

	fun reset() {
		armed = false
		faceDownSinceMs = null
		latched = false
	}

	fun onSample(x: Float, y: Float, z: Float, timestampMs: Long): Boolean {
		if (x.isNaN() || y.isNaN() || z.isNaN()) return false
		if (x.isInfinite() || y.isInfinite() || z.isInfinite()) return false

		val horizontal = sqrt(x * x + y * y)
		val isFaceDown = z <= faceDownZThreshold && horizontal <= maxHorizontalAccel

		if (!isFaceDown) {
			faceDownSinceMs = null
			armed = true
			if (latched) {
				val last = lastTriggerMs
				if (last == null || timestampMs < last || timestampMs - last >= cooldownMs) {
					latched = false
				}
			}
			return false
		}

		// Ignore if not yet seen outside face-down posture or already triggered
		if (!armed || latched) return false

		val last = lastTriggerMs
		if (last != null && timestampMs >= last && timestampMs - last < cooldownMs) {
			return false
		}

		val started = faceDownSinceMs
		if (started == null || timestampMs < started) {
			faceDownSinceMs = timestampMs
			return false
		}

		if (timestampMs - started >= stableDurationMs) {
			latched = true
			lastTriggerMs = timestampMs
			faceDownSinceMs = null
			return true
		}

		return false
	}
}
