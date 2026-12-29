package org.opengrind.security

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class FaceDownDetectorTest {
	@Test
	fun requiresUprightOrientationBeforeArming() {
		val detector = FaceDownDetector(stableDurationMs = 900L, cooldownMs = 5_000L)
		assertFalse(detector.onSample(0f, 0f, -9.8f, 0L))
		assertFalse(detector.onSample(0f, 0f, -9.8f, 1_500L))
	}

	@Test
	fun triggersAfterStableFaceDownDuration() {
		val detector = FaceDownDetector(stableDurationMs = 900L, cooldownMs = 5_000L)
		assertFalse(detector.onSample(0f, 0f, 9.8f, 0L))
		assertFalse(detector.onSample(0f, 0f, -9.5f, 1_000L))
		assertFalse(detector.onSample(0f, 0f, -9.5f, 1_899L))
		assertTrue(detector.onSample(0f, 0f, -9.5f, 1_900L))
	}

	@Test
	fun cancelsIfPhoneMovesBeforeDurationElapses() {
		val detector = FaceDownDetector(stableDurationMs = 900L, cooldownMs = 5_000L)
		assertFalse(detector.onSample(0f, 0f, 9.8f, 0L))
		assertFalse(detector.onSample(0f, 0f, -9.5f, 1_000L))
		assertFalse(detector.onSample(0f, 7.0f, -6.0f, 1_500L))
		assertFalse(detector.onSample(0f, 0f, -9.5f, 2_000L))
		assertFalse(detector.onSample(0f, 0f, -9.5f, 2_800L))
		assertTrue(detector.onSample(0f, 0f, -9.5f, 2_900L))
	}

	@Test
	fun preventsRepeatedActivationsDuringCooldown() {
		val detector = FaceDownDetector(stableDurationMs = 900L, cooldownMs = 5_000L)
		assertFalse(detector.onSample(0f, 0f, 9.8f, 0L))
		assertFalse(detector.onSample(0f, 0f, -9.8f, 1_000L))
		assertTrue(detector.onSample(0f, 0f, -9.8f, 1_900L))
		assertFalse(detector.onSample(0f, 0f, -9.8f, 3_000L))
		assertFalse(detector.onSample(0f, 0f, 9.8f, 3_500L))
		assertFalse(detector.onSample(0f, 0f, -9.8f, 4_000L))
		assertFalse(detector.onSample(0f, 0f, -9.8f, 5_000L))
		assertFalse(detector.onSample(0f, 0f, 9.8f, 7_000L))
		assertFalse(detector.onSample(0f, 0f, -9.8f, 7_500L))
		assertTrue(detector.onSample(0f, 0f, -9.8f, 8_400L))
	}

	@Test
	fun ignoresNonFiniteSensorValues() {
		val detector = FaceDownDetector()
		assertFalse(detector.onSample(Float.NaN, 0f, -9.8f, 0L))
		assertFalse(detector.onSample(0f, Float.POSITIVE_INFINITY, -9.8f, 100L))
	}
}
