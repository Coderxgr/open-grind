package org.opengrind.security

import android.content.Context
import android.provider.Settings
import org.opengrind.push.NotificationPrivacyMode

object SecurityStore {
	private const val PREFS = "org.opengrind.security"

	private const val KEY_SCREENSHOT_MODE = "screenshot_mode"
	private const val KEY_RECENT_APPS_PRIVACY = "recent_apps_privacy"
	private const val KEY_PANIC_MODE_ENABLED = "panic_mode_enabled"
	private const val KEY_FACE_DOWN_ENABLED = "face_down_enabled"
	private const val KEY_NOTIFICATION_PRIVACY_MODE = "notification_privacy_mode"
	private const val KEY_APP_LOCK_ENABLED = "app_lock_enabled"
	private const val KEY_HAS_PIN = "app_lock_has_pin"
	private const val KEY_BIOMETRIC_ENABLED = "app_lock_biometric_enabled"
	private const val KEY_AUTO_LOCK_TIMEOUT = "app_lock_timeout"
	private const val KEY_LOCK_ON_BACKGROUND = "app_lock_on_background"
	private const val KEY_CONFIG_VERSION = "app_lock_config_version"
	private const val KEY_APP_LOCKED = "runtime_app_locked"
	private const val KEY_BACKGROUNDED_AT = "runtime_backgrounded_at_elapsed"

	private const val KEY_BACKOFF_ATTEMPTS = "pin_backoff_attempts"
	private const val KEY_BACKOFF_UNTIL_ELAPSED = "pin_backoff_until_elapsed"
	private const val KEY_BACKOFF_UNTIL_WALL = "pin_backoff_until_wall"
	private const val KEY_BACKOFF_LAST_DURATION = "pin_backoff_last_duration"
	private const val KEY_BACKOFF_BOOT_COUNT = "pin_backoff_boot_count"

	private const val KEY_BIO_SENTINEL_CIPHERTEXT = "bio_sentinel_ct"
	private const val KEY_BIO_SENTINEL_IV = "bio_sentinel_iv"
	private const val KEY_BIO_BOUND_VERSION = "bio_bound_version"

	private const val KEY_LOCKED_CHAT_HMAC_KEY = "locked_chat_hmac_key"
	private const val KEY_LOCKED_CHAT_HASHES = "locked_chat_hashes"

	private const val KEY_CUSTOM_DOWNLOAD_TREE_URI = "custom_download_tree_uri"
	private const val KEY_CUSTOM_DOWNLOAD_LABEL = "custom_download_label"

	private fun prefs(context: Context) =
		context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

	fun currentBootCount(context: Context): Int = runCatching {
		Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT, -1)
	}.getOrDefault(-1)

	fun screenshotMode(context: Context): ScreenshotMode = runCatching {
		val p = prefs(context)
		if (!p.contains(KEY_SCREENSHOT_MODE)) ScreenshotMode.Off
		else ScreenshotMode.fromWireOrDefault(p.getString(KEY_SCREENSHOT_MODE, null), ScreenshotMode.Off)
	}.getOrDefault(ScreenshotMode.Off)

	fun setScreenshotMode(context: Context, mode: ScreenshotMode) {
		prefs(context).edit().putString(KEY_SCREENSHOT_MODE, mode.wire).commit()
	}

	fun recentAppsPrivacy(context: Context): Boolean = runCatching {
		prefs(context).getBoolean(KEY_RECENT_APPS_PRIVACY, false)
	}.getOrDefault(false)

	fun setRecentAppsPrivacy(context: Context, enabled: Boolean) {
		prefs(context).edit().putBoolean(KEY_RECENT_APPS_PRIVACY, enabled).commit()
	}

	fun panicModeEnabled(context: Context): Boolean = runCatching {
		prefs(context).getBoolean(KEY_PANIC_MODE_ENABLED, false)
	}.getOrDefault(false)

	fun setPanicModeEnabled(context: Context, enabled: Boolean) {
		prefs(context).edit().putBoolean(KEY_PANIC_MODE_ENABLED, enabled).commit()
	}

	fun faceDownEnabled(context: Context): Boolean = runCatching {
		prefs(context).getBoolean(KEY_FACE_DOWN_ENABLED, false)
	}.getOrDefault(false)

	fun setFaceDownEnabled(context: Context, enabled: Boolean) {
		prefs(context).edit().putBoolean(KEY_FACE_DOWN_ENABLED, enabled).commit()
	}

	/**
	 * Reads notification privacy mode safely for cold-start background receivers.
	 * Missing key on fresh install defaults to [NotificationPrivacyMode.Full].
	 * Corrupt/unreadable storage fails closed to [NotificationPrivacyMode.Private].
	 */
	fun notificationPrivacyMode(context: Context): NotificationPrivacyMode = try {
		val p = prefs(context)
		val present = p.contains(KEY_NOTIFICATION_PRIVACY_MODE)
		val raw = if (present) p.getString(KEY_NOTIFICATION_PRIVACY_MODE, null) else null
		NotificationPrivacyMode.fromStored(present, raw)
	} catch (_: Throwable) {
		NotificationPrivacyMode.Private
	}

	fun setNotificationPrivacyMode(context: Context, mode: NotificationPrivacyMode) {
		prefs(context).edit().putString(KEY_NOTIFICATION_PRIVACY_MODE, mode.wire).commit()
	}

	fun appLockEnabled(context: Context): Boolean = runCatching {
		prefs(context).getBoolean(KEY_APP_LOCK_ENABLED, false)
	}.getOrDefault(false)

	fun hasPin(context: Context): Boolean = runCatching {
		prefs(context).getBoolean(KEY_HAS_PIN, false)
	}.getOrDefault(false)

	fun biometricEnabled(context: Context): Boolean = runCatching {
		prefs(context).getBoolean(KEY_BIOMETRIC_ENABLED, false)
	}.getOrDefault(false)

	fun setBiometricEnabled(context: Context, enabled: Boolean) {
		prefs(context).edit().putBoolean(KEY_BIOMETRIC_ENABLED, enabled).commit()
	}

	fun autoLockTimeout(context: Context): AutoLockTimeout = runCatching {
		AutoLockTimeout.fromWireOrDefault(
			prefs(context).getString(KEY_AUTO_LOCK_TIMEOUT, null),
			AutoLockTimeout.Immediately,
		)
	}.getOrDefault(AutoLockTimeout.Immediately)

	fun lockOnBackground(context: Context): Boolean = runCatching {
		prefs(context).getBoolean(KEY_LOCK_ON_BACKGROUND, true)
	}.getOrDefault(true)

	fun configVersion(context: Context): Int = runCatching {
		prefs(context).getInt(KEY_CONFIG_VERSION, 0)
	}.getOrDefault(0)

	fun setAppLockConfig(
		context: Context,
		enabled: Boolean,
		hasPin: Boolean,
		autoLockTimeout: AutoLockTimeout,
		lockOnBackground: Boolean,
		bumpConfigVersion: Boolean,
	): Int {
		val p = prefs(context)
		val nextVersion = if (bumpConfigVersion) p.getInt(KEY_CONFIG_VERSION, 0) + 1 else p.getInt(KEY_CONFIG_VERSION, 0)
		p.edit()
			.putBoolean(KEY_APP_LOCK_ENABLED, enabled)
			.putBoolean(KEY_HAS_PIN, hasPin)
			.putString(KEY_AUTO_LOCK_TIMEOUT, autoLockTimeout.wire)
			.putBoolean(KEY_LOCK_ON_BACKGROUND, lockOnBackground)
			.putInt(KEY_CONFIG_VERSION, nextVersion)
			.apply {
				if (!enabled || !hasPin) {
					putBoolean(KEY_APP_LOCKED, false)
					putBoolean(KEY_BIOMETRIC_ENABLED, false)
				}
			}
			.commit()
		return nextVersion
	}

	fun isAppLocked(context: Context): Boolean = runCatching {
		val p = prefs(context)
		p.getBoolean(KEY_APP_LOCK_ENABLED, false) &&
			p.getBoolean(KEY_HAS_PIN, false) &&
			p.getBoolean(KEY_APP_LOCKED, false)
	}.getOrDefault(false)

	fun setAppLocked(context: Context, locked: Boolean) {
		prefs(context).edit().putBoolean(KEY_APP_LOCKED, locked).commit()
	}

	fun backgroundedAtElapsedMs(context: Context): Long? {
		val p = prefs(context)
		return if (p.contains(KEY_BACKGROUNDED_AT)) p.getLong(KEY_BACKGROUNDED_AT, 0L) else null
	}

	fun setBackgroundedAtElapsedMs(context: Context, elapsedMs: Long?) {
		val edit = prefs(context).edit()
		if (elapsedMs == null) edit.remove(KEY_BACKGROUNDED_AT) else edit.putLong(KEY_BACKGROUNDED_AT, elapsedMs)
		edit.commit()
	}

	fun backoffState(context: Context): BackoffState {
		val p = prefs(context)
		return BackoffState(
			failedAttempts = p.getInt(KEY_BACKOFF_ATTEMPTS, 0),
			lockedUntilElapsedMs = p.getLong(KEY_BACKOFF_UNTIL_ELAPSED, 0L),
			lockedUntilWallMs = p.getLong(KEY_BACKOFF_UNTIL_WALL, 0L),
			lastLockoutDurationMs = p.getLong(KEY_BACKOFF_LAST_DURATION, 0L),
		)
	}

	fun backoffBootCount(context: Context): Int = prefs(context).getInt(KEY_BACKOFF_BOOT_COUNT, -1)

	fun saveBackoffState(context: Context, state: BackoffState, bootCount: Int) {
		prefs(context).edit()
			.putInt(KEY_BACKOFF_ATTEMPTS, state.failedAttempts)
			.putLong(KEY_BACKOFF_UNTIL_ELAPSED, state.lockedUntilElapsedMs)
			.putLong(KEY_BACKOFF_UNTIL_WALL, state.lockedUntilWallMs)
			.putLong(KEY_BACKOFF_LAST_DURATION, state.lastLockoutDurationMs)
			.putInt(KEY_BACKOFF_BOOT_COUNT, bootCount)
			.commit()
	}

	fun saveBiometricSentinel(context: Context, ciphertextBase64: String, ivBase64: String, boundVersion: Int) {
		prefs(context).edit()
			.putString(KEY_BIO_SENTINEL_CIPHERTEXT, ciphertextBase64)
			.putString(KEY_BIO_SENTINEL_IV, ivBase64)
			.putInt(KEY_BIO_BOUND_VERSION, boundVersion)
			.putBoolean(KEY_BIOMETRIC_ENABLED, true)
			.commit()
	}

	data class BiometricSentinel(
		val ciphertextBase64: String,
		val ivBase64: String,
		val boundVersion: Int,
	)

	fun biometricSentinel(context: Context): BiometricSentinel? {
		val p = prefs(context)
		val ct = p.getString(KEY_BIO_SENTINEL_CIPHERTEXT, null) ?: return null
		val iv = p.getString(KEY_BIO_SENTINEL_IV, null) ?: return null
		return BiometricSentinel(ct, iv, p.getInt(KEY_BIO_BOUND_VERSION, -1))
	}

	fun clearBiometricSentinel(context: Context) {
		prefs(context).edit()
			.remove(KEY_BIO_SENTINEL_CIPHERTEXT)
			.remove(KEY_BIO_SENTINEL_IV)
			.remove(KEY_BIO_BOUND_VERSION)
			.putBoolean(KEY_BIOMETRIC_ENABLED, false)
			.commit()
	}

	fun saveLockedChatHashes(context: Context, hmacKeyBase64: String, hashes: Set<String>) {
		prefs(context).edit()
			.putString(KEY_LOCKED_CHAT_HMAC_KEY, hmacKeyBase64)
			.putStringSet(KEY_LOCKED_CHAT_HASHES, hashes.toSet())
			.commit()
	}

	fun lockedChatHmacKeyBase64(context: Context): String? = runCatching {
		prefs(context).getString(KEY_LOCKED_CHAT_HMAC_KEY, null)
	}.getOrNull()

	fun lockedChatHashes(context: Context): Set<String> = runCatching {
		prefs(context).getStringSet(KEY_LOCKED_CHAT_HASHES, null)?.toSet().orEmpty()
	}.getOrDefault(emptySet())

	fun hasLockedChats(context: Context): Boolean = lockedChatHashes(context).isNotEmpty()

	fun customDownloadTreeUri(context: Context): String? = runCatching {
		prefs(context).getString(KEY_CUSTOM_DOWNLOAD_TREE_URI, null)?.takeIf { it.isNotBlank() }
	}.getOrNull()

	fun customDownloadLabel(context: Context): String? = runCatching {
		prefs(context).getString(KEY_CUSTOM_DOWNLOAD_LABEL, null)?.takeIf { it.isNotBlank() }
	}.getOrNull()

	fun setCustomDownloadFolder(context: Context, treeUri: String, label: String) {
		prefs(context).edit()
			.putString(KEY_CUSTOM_DOWNLOAD_TREE_URI, treeUri)
			.putString(KEY_CUSTOM_DOWNLOAD_LABEL, label)
			.commit()
	}

	fun clearCustomDownloadFolder(context: Context) {
		prefs(context).edit()
			.remove(KEY_CUSTOM_DOWNLOAD_TREE_URI)
			.remove(KEY_CUSTOM_DOWNLOAD_LABEL)
			.commit()
	}
}
