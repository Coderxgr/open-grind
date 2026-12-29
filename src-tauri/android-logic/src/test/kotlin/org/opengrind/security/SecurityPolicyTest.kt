package org.opengrind.security

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SecurityPolicyTest {
	@Test
	fun screenshotModeParsesKnownAndRejectsInvalidValues() {
		assertEquals(ScreenshotMode.Off, ScreenshotMode.fromWire("off"))
		assertEquals(ScreenshotMode.SensitiveOnly, ScreenshotMode.fromWire("sensitive"))
		assertEquals(ScreenshotMode.AllScreens, ScreenshotMode.fromWire("all"))
		assertNull(ScreenshotMode.fromWire("OFF"))
		assertNull(ScreenshotMode.fromWire("unknown"))
		assertNull(ScreenshotMode.fromWire(null))
		assertEquals(ScreenshotMode.Off, ScreenshotMode.fromWireOrDefault("invalid"))
	}

	@Test
	fun sensitiveRouteClassifierMatchesExpectedRoutes() {
		assertTrue(SensitiveRouteClassifier.isSensitive("/auth/sign-in"))
		assertTrue(SensitiveRouteClassifier.isSensitive("/auth/password-reset"))
		assertTrue(SensitiveRouteClassifier.isSensitive("/chat/12345"))
		assertTrue(SensitiveRouteClassifier.isSensitive("/chat/12345?foo=bar"))
		assertTrue(SensitiveRouteClassifier.isSensitive("/settings/app/albums/abc"))
		assertTrue(SensitiveRouteClassifier.isSensitive("/settings/albums/new"))
		assertTrue(SensitiveRouteClassifier.isSensitive("/settings/app/security/app-lock"))
		assertTrue(SensitiveRouteClassifier.isSensitive("/settings/app/security/app-lock/pin"))
		assertTrue(SensitiveRouteClassifier.isSensitive("/", mediaOverlayOpen = true))

		assertFalse(SensitiveRouteClassifier.isSensitive("/"))
		assertFalse(SensitiveRouteClassifier.isSensitive("/interest/taps"))
		assertFalse(SensitiveRouteClassifier.isSensitive("/settings"))
		assertFalse(SensitiveRouteClassifier.isSensitive("/settings/app/display"))
		assertFalse(SensitiveRouteClassifier.isSensitive("/settings/app/security"))
		assertFalse(SensitiveRouteClassifier.isSensitive("/chatter"))
	}

	@Test
	fun panicModeTakesHighestPrecedenceOverAllSettings() {
		val state = SecurityPolicy.evaluate(
			SecurityInput(
				panicActive = true,
				appLocked = false,
				screenshotMode = ScreenshotMode.Off,
				recentAppsPrivacy = false,
				sdkInt = 34,
			),
		)
		assertTrue(state.flagSecureRequired)
		assertTrue(state.recentsScreenshotDisabled)
		assertTrue(state.privacyCoverRequired)
		assertTrue(state.blockAppContent)
		assertEquals(SecurityReason.PANIC_MODE, state.primaryReason)
	}

	@Test
	fun appLockForcesFlagSecureEvenWhenScreenshotModeIsOff() {
		val state = SecurityPolicy.evaluate(
			SecurityInput(
				appLocked = true,
				screenshotMode = ScreenshotMode.Off,
				recentAppsPrivacy = false,
				sdkInt = 34,
			),
		)
		assertTrue(state.flagSecureRequired)
		assertTrue(state.recentsScreenshotDisabled)
		assertTrue(state.blockAppContent)
		assertEquals(SecurityReason.APP_LOCKED, state.primaryReason)
	}

	@Test
	fun authOrPinScreenForcesFlagSecureInOffMode() {
		val state = SecurityPolicy.evaluate(
			SecurityInput(
				onAuthOrPinScreen = true,
				screenshotMode = ScreenshotMode.Off,
				sdkInt = 34,
			),
		)
		assertTrue(state.flagSecureRequired)
		assertTrue(state.recentsScreenshotDisabled)
		assertFalse(state.blockAppContent)
		assertEquals(SecurityReason.AUTH_OR_PIN_SCREEN, state.primaryReason)
	}

	@Test
	fun sensitiveModeProtectsSensitiveRoutesOnly() {
		val normal = SecurityPolicy.evaluate(
			SecurityInput(
				sensitiveRoute = false,
				screenshotMode = ScreenshotMode.SensitiveOnly,
				sdkInt = 34,
			),
		)
		assertFalse(normal.flagSecureRequired)
		assertEquals(SecurityReason.NORMAL, normal.primaryReason)

		val sensitive = SecurityPolicy.evaluate(
			SecurityInput(
				sensitiveRoute = true,
				screenshotMode = ScreenshotMode.SensitiveOnly,
				sdkInt = 34,
			),
		)
		assertTrue(sensitive.flagSecureRequired)
		assertTrue(sensitive.recentsScreenshotDisabled)
		assertEquals(SecurityReason.SENSITIVE_SCREEN, sensitive.primaryReason)
	}

	@Test
	fun windowFocusLossOnAuthRouteDoesNotTriggerBackgroundCover() {
		assertFalse(
			AutoLockEvaluator.shouldTreatWindowFocusLossAsBackground(
				onAuthOrPinScreen = true,
				recentAppsPrivacy = true,
				panicActive = false,
				appLocked = false,
				biometricInProgress = false,
			),
		)
		assertTrue(
			AutoLockEvaluator.shouldTreatWindowFocusLossAsBackground(
				onAuthOrPinScreen = false,
				recentAppsPrivacy = true,
				panicActive = false,
				appLocked = false,
				biometricInProgress = false,
			),
		)
		assertFalse(
			AutoLockEvaluator.shouldTreatWindowFocusLossAsBackground(
				onAuthOrPinScreen = false,
				recentAppsPrivacy = true,
				panicActive = true,
				appLocked = false,
				biometricInProgress = false,
			),
		)
		assertFalse(
			AutoLockEvaluator.shouldTreatWindowFocusLossAsBackground(
				onAuthOrPinScreen = false,
				recentAppsPrivacy = true,
				panicActive = false,
				appLocked = true,
				biometricInProgress = false,
			),
		)
		assertFalse(
			AutoLockEvaluator.shouldTreatWindowFocusLossAsBackground(
				onAuthOrPinScreen = false,
				recentAppsPrivacy = true,
				panicActive = false,
				appLocked = false,
				biometricInProgress = true,
			),
		)
	}

	@Test
	fun allScreensModeProtectsEveryRoute() {
		val state = SecurityPolicy.evaluate(
			SecurityInput(
				sensitiveRoute = false,
				screenshotMode = ScreenshotMode.AllScreens,
				sdkInt = 34,
			),
		)
		assertTrue(state.flagSecureRequired)
		assertTrue(state.recentsScreenshotDisabled)
		assertEquals(SecurityReason.ALL_SCREENS_POLICY, state.primaryReason)
	}

	@Test
	fun recentAppsPrivacyIsIndependentOnAndroid13PlusAndCoupledOnOlderAndroid() {
		val api34 = SecurityPolicy.evaluate(
			SecurityInput(
				screenshotMode = ScreenshotMode.Off,
				recentAppsPrivacy = true,
				sdkInt = 34,
				inBackground = true,
			),
		)
		assertFalse(api34.flagSecureRequired)
		assertTrue(api34.recentsScreenshotDisabled)
		assertTrue(api34.privacyCoverRequired)
		assertFalse(api34.recentsCoupledWithFlagSecure)
		assertEquals(SecurityReason.RECENT_APPS_POLICY, api34.primaryReason)

		val api31 = SecurityPolicy.evaluate(
			SecurityInput(
				screenshotMode = ScreenshotMode.Off,
				recentAppsPrivacy = true,
				sdkInt = 31,
				inBackground = false,
			),
		)
		assertTrue(api31.flagSecureRequired)
		assertTrue(api31.recentsScreenshotDisabled)
		assertFalse(api31.privacyCoverRequired)
		assertTrue(api31.recentsCoupledWithFlagSecure)
		assertEquals(SecurityReason.RECENT_APPS_COMPAT_FALLBACK, api31.primaryReason)
	}

	@Test
	fun autoLockEvaluatorHandlesColdStartTimeoutAndClockAnomaly() {
		assertTrue(AutoLockEvaluator.shouldLockOnColdStart(appLockEnabled = true, hasPin = true))
		assertFalse(AutoLockEvaluator.shouldLockOnColdStart(appLockEnabled = true, hasPin = false))
		assertFalse(AutoLockEvaluator.shouldLockOnColdStart(appLockEnabled = false, hasPin = true))

		assertTrue(
			AutoLockEvaluator.shouldLockOnForeground(
				appLockEnabled = true,
				hasPin = true,
				alreadyLocked = false,
				lockOnBackground = true,
				timeout = AutoLockTimeout.Immediately,
				backgroundedAtElapsedMs = 1_000L,
				nowElapsedMs = 1_001L,
			),
		)
		assertFalse(
			AutoLockEvaluator.shouldLockOnForeground(
				appLockEnabled = true,
				hasPin = true,
				alreadyLocked = false,
				lockOnBackground = false,
				timeout = AutoLockTimeout.After5Minutes,
				backgroundedAtElapsedMs = 10_000L,
				nowElapsedMs = 20_000L,
			),
		)
		assertTrue(
			AutoLockEvaluator.shouldLockOnForeground(
				appLockEnabled = true,
				hasPin = true,
				alreadyLocked = false,
				lockOnBackground = false,
				timeout = AutoLockTimeout.After5Minutes,
				backgroundedAtElapsedMs = 10_000L,
				nowElapsedMs = 310_000L,
			),
		)
		assertTrue(
			AutoLockEvaluator.shouldLockOnForeground(
				appLockEnabled = true,
				hasPin = true,
				alreadyLocked = false,
				lockOnBackground = false,
				timeout = AutoLockTimeout.After30Minutes,
				backgroundedAtElapsedMs = 50_000L,
				nowElapsedMs = 10_000L,
			),
		)
	}
}
