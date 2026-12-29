package org.opengrind.security

enum class ScreenshotMode(val wire: String) {
	Off("off"),
	SensitiveOnly("sensitive"),
	AllScreens("all");

	companion object {
		fun fromWire(value: String?): ScreenshotMode? =
			entries.firstOrNull { it.wire == value }

		fun fromWireOrDefault(value: String?, fallback: ScreenshotMode = Off): ScreenshotMode =
			fromWire(value) ?: fallback
	}
}

enum class AutoLockTimeout(val wire: String, val durationMs: Long) {
	Immediately("immediately", 0L),
	After30Seconds("30s", 30_000L),
	After1Minute("1m", 60_000L),
	After5Minutes("5m", 300_000L),
	After15Minutes("15m", 900_000L),
	After30Minutes("30m", 1_800_000L);

	companion object {
		fun fromWire(value: String?): AutoLockTimeout? =
			entries.firstOrNull { it.wire == value }

		fun fromWireOrDefault(value: String?, fallback: AutoLockTimeout = Immediately): AutoLockTimeout =
			fromWire(value) ?: fallback
	}
}

enum class SecurityReason {
	PANIC_MODE,
	APP_LOCKED,
	AUTH_OR_PIN_SCREEN,
	SENSITIVE_SCREEN,
	ALL_SCREENS_POLICY,
	RECENT_APPS_COMPAT_FALLBACK,
	RECENT_APPS_POLICY,
	NORMAL,
}

data class SecurityInput(
	val panicActive: Boolean = false,
	val appLocked: Boolean = false,
	val onAuthOrPinScreen: Boolean = false,
	val sensitiveRoute: Boolean = false,
	val screenshotMode: ScreenshotMode = ScreenshotMode.Off,
	val recentAppsPrivacy: Boolean = false,
	val sdkInt: Int = 33,
	val inBackground: Boolean = false,
	val hasPin: Boolean = false,
)

data class EffectiveSecurityState(
	val flagSecureRequired: Boolean,
	val recentsScreenshotDisabled: Boolean,
	val privacyCoverRequired: Boolean,
	val blockAppContent: Boolean,
	val recentsCoupledWithFlagSecure: Boolean,
	val primaryReason: SecurityReason,
)

object RecentAppsCompat {
	const val ANDROID_13_SDK = 33

	fun supportsIndependentRecentsPrivacy(sdkInt: Int): Boolean =
		sdkInt >= ANDROID_13_SDK

	fun requiresFlagSecureFallback(sdkInt: Int, recentAppsPrivacy: Boolean): Boolean =
		recentAppsPrivacy && !supportsIndependentRecentsPrivacy(sdkInt)
}

object SensitiveRouteClassifier {
	private val sensitivePrefixes = listOf(
		"/auth",
		"/chat",
		"/settings/albums",
		"/settings/app/albums",
		"/settings/app/security/app-lock",
		"/settings/app/security/pin",
	)

	fun normalizePath(rawPath: String): String {
		val withoutQuery = rawPath.substringBefore('?').substringBefore('#').trim()
		if (withoutQuery.isEmpty()) return "/"
		val withSlash = if (withoutQuery.startsWith('/')) withoutQuery else "/$withoutQuery"
		return if (withSlash.length > 1) withSlash.trimEnd('/') else withSlash
	}

	fun isSensitive(rawPath: String, mediaOverlayOpen: Boolean = false): Boolean {
		if (mediaOverlayOpen) return true
		val path = normalizePath(rawPath)
		return sensitivePrefixes.any { prefix ->
			path == prefix || path.startsWith("$prefix/")
		}
	}

	fun isAuthOrPinRoute(rawPath: String): Boolean {
		val path = normalizePath(rawPath)
		return path == "/auth" ||
			path.startsWith("/auth/") ||
			path == "/settings/app/security/app-lock" ||
			path.startsWith("/settings/app/security/app-lock/") ||
			path == "/settings/app/security/pin" ||
			path.startsWith("/settings/app/security/pin/")
	}
}

object SecurityPolicy {
	fun evaluate(input: SecurityInput): EffectiveSecurityState {
		val compatFallback = RecentAppsCompat.requiresFlagSecureFallback(
			sdkInt = input.sdkInt,
			recentAppsPrivacy = input.recentAppsPrivacy,
		)
		val recentsDisabled = input.panicActive ||
			input.appLocked ||
			input.onAuthOrPinScreen ||
			input.recentAppsPrivacy ||
			input.screenshotMode == ScreenshotMode.AllScreens ||
			(input.screenshotMode == ScreenshotMode.SensitiveOnly && input.sensitiveRoute)

		// Precedence 1: Active Panic Mode privacy cover
		if (input.panicActive) {
			return EffectiveSecurityState(
				flagSecureRequired = true,
				recentsScreenshotDisabled = true,
				privacyCoverRequired = true,
				blockAppContent = true,
				recentsCoupledWithFlagSecure = compatFallback,
				primaryReason = SecurityReason.PANIC_MODE,
			)
		}

		// Precedence 2: App Lock active or Auth/PIN screen
		if (input.appLocked) {
			return EffectiveSecurityState(
				flagSecureRequired = true,
				recentsScreenshotDisabled = true,
				privacyCoverRequired = input.inBackground && input.recentAppsPrivacy,
				blockAppContent = true,
				recentsCoupledWithFlagSecure = compatFallback,
				primaryReason = SecurityReason.APP_LOCKED,
			)
		}

		if (input.onAuthOrPinScreen) {
			return EffectiveSecurityState(
				flagSecureRequired = true,
				recentsScreenshotDisabled = true,
				privacyCoverRequired = input.inBackground && input.recentAppsPrivacy,
				blockAppContent = false,
				recentsCoupledWithFlagSecure = compatFallback,
				primaryReason = SecurityReason.AUTH_OR_PIN_SCREEN,
			)
		}

		// Precedence 3: Sensitive screen protection
		if (input.screenshotMode == ScreenshotMode.SensitiveOnly && input.sensitiveRoute) {
			return EffectiveSecurityState(
				flagSecureRequired = true,
				recentsScreenshotDisabled = recentsDisabled,
				privacyCoverRequired = input.inBackground && input.recentAppsPrivacy,
				blockAppContent = false,
				recentsCoupledWithFlagSecure = compatFallback,
				primaryReason = SecurityReason.SENSITIVE_SCREEN,
			)
		}

		// Precedence 4: User-configured global policies
		if (input.screenshotMode == ScreenshotMode.AllScreens) {
			return EffectiveSecurityState(
				flagSecureRequired = true,
				recentsScreenshotDisabled = true,
				privacyCoverRequired = input.inBackground && input.recentAppsPrivacy,
				blockAppContent = false,
				recentsCoupledWithFlagSecure = compatFallback,
				primaryReason = SecurityReason.ALL_SCREENS_POLICY,
			)
		}

		if (compatFallback) {
			return EffectiveSecurityState(
				flagSecureRequired = true,
				recentsScreenshotDisabled = true,
				privacyCoverRequired = input.inBackground,
				blockAppContent = false,
				recentsCoupledWithFlagSecure = true,
				primaryReason = SecurityReason.RECENT_APPS_COMPAT_FALLBACK,
			)
		}

		if (input.recentAppsPrivacy) {
			return EffectiveSecurityState(
				flagSecureRequired = false,
				recentsScreenshotDisabled = true,
				privacyCoverRequired = input.inBackground,
				blockAppContent = false,
				recentsCoupledWithFlagSecure = false,
				primaryReason = SecurityReason.RECENT_APPS_POLICY,
			)
		}

		// Precedence 5: Normal behavior
		return EffectiveSecurityState(
			flagSecureRequired = false,
			recentsScreenshotDisabled = false,
			privacyCoverRequired = false,
			blockAppContent = false,
			recentsCoupledWithFlagSecure = false,
			primaryReason = SecurityReason.NORMAL,
		)
	}
}

object AutoLockEvaluator {
	fun shouldLockOnColdStart(appLockEnabled: Boolean, hasPin: Boolean): Boolean =
		appLockEnabled && hasPin

	fun shouldLockOnForeground(
		appLockEnabled: Boolean,
		hasPin: Boolean,
		alreadyLocked: Boolean,
		lockOnBackground: Boolean,
		timeout: AutoLockTimeout,
		backgroundedAtElapsedMs: Long?,
		nowElapsedMs: Long,
	): Boolean {
		if (!appLockEnabled || !hasPin) return false
		if (alreadyLocked) return true
		if (backgroundedAtElapsedMs == null) return false
		if (nowElapsedMs < backgroundedAtElapsedMs) return true
		val elapsed = nowElapsedMs - backgroundedAtElapsedMs
		if (lockOnBackground && timeout == AutoLockTimeout.Immediately) return true
		if (!lockOnBackground && timeout == AutoLockTimeout.Immediately) return false
		return elapsed >= timeout.durationMs
	}

	fun shouldTreatWindowFocusLossAsBackground(
		onAuthOrPinScreen: Boolean,
		recentAppsPrivacy: Boolean,
		panicActive: Boolean,
		appLocked: Boolean,
		biometricInProgress: Boolean,
	): Boolean {
		if (biometricInProgress || appLocked || panicActive) return false
		// Transient system overlays (such as Google Password Manager / Android Autofill)
		// dispatch onWindowFocusChanged(false) without onStop(). Auth/PIN routes already
		// enforce FLAG_SECURE and setRecentsScreenshotEnabled(false); genuine backgrounding
		// remains enforced by onPause()/onStop().
		if (onAuthOrPinScreen) return false
		return recentAppsPrivacy
	}
}
