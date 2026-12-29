package org.opengrind.security

import android.app.Activity
import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.os.Build
import android.os.SystemClock
import android.util.Base64
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.WebView
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.annotation.MainThread
import org.opengrind.R
import org.opengrind.disguise.Disguise
import org.opengrind.language.NativeLanguage
import org.opengrind.push.PushNotifier
import java.lang.ref.WeakReference
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

object SecurityController {
	private var activityRef: WeakReference<Activity>? = null
	private var webViewRef: WeakReference<WebView>? = null
	private var privacyCoverView: View? = null
	private var faceDownController: FaceDownController? = null

	@Volatile private var panicActive = false
	@Volatile private var appLocked = false
	@Volatile private var currentRoute = "/"
	@Volatile private var mediaOverlayOpen = false
	@Volatile private var inBackground = false
	@Volatile private var biometricInProgress = false
	@Volatile private var lastUnlockedElapsedMs = 0L
	private val routeSeq = AtomicLong(0L)
	private val coldStartInitialized = AtomicBoolean(false)

	fun setBiometricInProgress(active: Boolean) {
		biometricInProgress = active
		activityRef?.get()?.let { activity ->
			activity.runOnUiThread {
				if (active) {
					inBackground = false
					SecurityStore.setBackgroundedAtElapsedMs(activity, null)
				}
				applyEffectivePolicy(activity)
				syncFaceDownSensor(activity)
			}
		}
	}

	@Volatile var onSecurityEvent: ((String) -> Unit)? = null

	fun isAppLocked(context: Context): Boolean =
		if (coldStartInitialized.get()) appLocked else SecurityStore.isAppLocked(context)

	fun isBlockingContent(): Boolean = panicActive || appLocked

	/**
	 * Matches incoming notification conversation IDs against keyed HMAC-SHA256 digests
	 * synced from Rust so cold-start handlers force PRIVATE notifications without storing
	 * plaintext locked conversation IDs in SharedPreferences.
	 */
	fun isLockedChat(context: Context, conversationId: String?): Boolean {
		if (conversationId.isNullOrBlank()) return false
		val hashes = SecurityStore.lockedChatHashes(context)
		if (hashes.isEmpty()) return false
		val keyB64 = SecurityStore.lockedChatHmacKeyBase64(context) ?: return true
		return try {
			val keyBytes = Base64.decode(keyB64, Base64.NO_WRAP)
			val mac = Mac.getInstance("HmacSHA256")
			mac.init(SecretKeySpec(keyBytes, "HmacSHA256"))
			val digest = mac.doFinal(conversationId.toByteArray(Charsets.UTF_8))
			val encoded = Base64.encodeToString(digest, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
			encoded in hashes
		} catch (_: Throwable) {
			// Fail closed: protect notification privacy if HMAC verification fails.
			true
		}
	}

	fun hasFaceDownSensor(context: Context): Boolean {
		val existing = faceDownController
		if (existing != null) return existing.sensorAvailable
		return FaceDownController(context) {}.sensorAvailable
	}

	@MainThread
	fun beforeSuperOnCreate(activity: Activity) {
		activityRef = WeakReference(activity)
		if (coldStartInitialized.compareAndSet(false, true)) {
			val shouldLock = AutoLockEvaluator.shouldLockOnColdStart(
				appLockEnabled = SecurityStore.appLockEnabled(activity),
				hasPin = SecurityStore.hasPin(activity),
			)
			appLocked = shouldLock
			SecurityStore.setAppLocked(activity, shouldLock)
			SecurityStore.setBackgroundedAtElapsedMs(activity, null)
			if (shouldLock) {
				PushNotifier.reconcilePrivacy(activity)
			}
		} else {
			appLocked = SecurityStore.isAppLocked(activity)
		}
		applyEffectivePolicy(activity)
	}

	@MainThread
	fun afterSuperOnCreate(activity: Activity) {
		activityRef = WeakReference(activity)
		installPrivacyCover(activity)
		if (faceDownController == null) {
			faceDownController = FaceDownController(activity) {
				activity.runOnUiThread {
					if (SecurityStore.panicModeEnabled(activity) &&
						SecurityStore.faceDownEnabled(activity) &&
						!inBackground &&
						!panicActive
					) {
						activatePanicMode(activity, source = "face-down")
					}
				}
			}
		}
		applyEffectivePolicy(activity)
	}

	@MainThread
	fun onWebViewCreate(webView: WebView) {
		webViewRef = WeakReference(webView)
	}

	@MainThread
	fun onResume(activity: Activity) {
		activityRef = WeakReference(activity)
		inBackground = false

		val now = SystemClock.elapsedRealtime()
		val bgAt = SecurityStore.backgroundedAtElapsedMs(activity)
		SecurityStore.setBackgroundedAtElapsedMs(activity, null)

		val recentlyUnlocked = lastUnlockedElapsedMs > 0L && now >= lastUnlockedElapsedMs && (now - lastUnlockedElapsedMs) < 1_500L
		val shouldLock = if (biometricInProgress || recentlyUnlocked) {
			appLocked
		} else {
			AutoLockEvaluator.shouldLockOnForeground(
				appLockEnabled = SecurityStore.appLockEnabled(activity),
				hasPin = SecurityStore.hasPin(activity),
				alreadyLocked = appLocked,
				lockOnBackground = SecurityStore.lockOnBackground(activity),
				timeout = SecurityStore.autoLockTimeout(activity),
				backgroundedAtElapsedMs = bgAt,
				nowElapsedMs = now,
			)
		}

		if (shouldLock && !appLocked) {
			appLocked = true
			SecurityStore.setAppLocked(activity, true)
			PushNotifier.reconcilePrivacy(activity)
			notifyFrontend("locked")
		}

		// Clear transient panic cover when returning to foreground; App Lock takes over if enrolled.
		if (panicActive) {
			panicActive = false
			notifyFrontend("panic-cleared")
		}

		applyEffectivePolicy(activity)
		syncFaceDownSensor(activity)
	}

	@MainThread
	fun onPause(activity: Activity) {
		faceDownController?.stop()
		if (!biometricInProgress) {
			inBackground = true
			SecurityStore.setBackgroundedAtElapsedMs(activity, SystemClock.elapsedRealtime())
		}
		applyEffectivePolicy(activity)
	}

	@MainThread
	fun onStop(activity: Activity) {
		BiometricHelper.cancelActive()
		biometricInProgress = false
		inBackground = true
		faceDownController?.stop()
		if (SecurityStore.appLockEnabled(activity) &&
			SecurityStore.hasPin(activity) &&
			SecurityStore.lockOnBackground(activity) &&
			SecurityStore.autoLockTimeout(activity) == AutoLockTimeout.Immediately
		) {
			appLocked = true
			SecurityStore.setAppLocked(activity, true)
			PushNotifier.reconcilePrivacy(activity)
			notifyFrontend("locked")
		}
		applyEffectivePolicy(activity)
	}

	@MainThread
	fun onWindowFocusChanged(activity: Activity, hasFocus: Boolean) {
		if (!hasFocus) {
			val shouldCover = AutoLockEvaluator.shouldTreatWindowFocusLossAsBackground(
				onAuthOrPinScreen = SensitiveRouteClassifier.isAuthOrPinRoute(currentRoute),
				recentAppsPrivacy = SecurityStore.recentAppsPrivacy(activity),
				panicActive = panicActive,
				appLocked = appLocked,
				biometricInProgress = biometricInProgress,
			)
			if (shouldCover) {
				inBackground = true
				applyEffectivePolicy(activity)
			}
		} else if (!panicActive) {
			inBackground = false
			applyEffectivePolicy(activity)
			syncFaceDownSensor(activity)
		}
	}

	@MainThread
	fun onDestroy(activity: Activity) {
		BiometricHelper.cancelActive()
		biometricInProgress = false
		faceDownController?.stop()
		if (activityRef?.get() === activity) {
			privacyCoverView = null
			activityRef = null
			webViewRef = null
		}
	}

	fun evaluate(context: Context): EffectiveSecurityState {
		val screenshotMode = SecurityStore.screenshotMode(context)
		val recentAppsPrivacy = SecurityStore.recentAppsPrivacy(context)
		val sensitiveRoute = SensitiveRouteClassifier.isSensitive(currentRoute, mediaOverlayOpen)
		val onAuthOrPin = SensitiveRouteClassifier.isAuthOrPinRoute(currentRoute)
		return SecurityPolicy.evaluate(
			SecurityInput(
				panicActive = panicActive,
				appLocked = appLocked,
				onAuthOrPinScreen = onAuthOrPin,
				sensitiveRoute = sensitiveRoute,
				screenshotMode = screenshotMode,
				recentAppsPrivacy = recentAppsPrivacy,
				sdkInt = Build.VERSION.SDK_INT,
				inBackground = inBackground,
				hasPin = SecurityStore.hasPin(context),
			),
		)
	}

	fun updateRouteState(path: String, overlayOpen: Boolean, seq: Long) {
		// Reject out-of-order updates to prevent race conditions during rapid navigation.
		while (true) {
			val prev = routeSeq.get()
			if (seq > 0L && seq < prev) return
			val next = if (seq > 0L) seq else prev + 1
			if (routeSeq.compareAndSet(prev, next)) break
		}
		currentRoute = path
		mediaOverlayOpen = overlayOpen
		activityRef?.get()?.let { activity ->
			activity.runOnUiThread { applyEffectivePolicy(activity) }
		}
	}

	fun setAppLocked(context: Context, locked: Boolean) {
		appLocked = locked && SecurityStore.appLockEnabled(context) && SecurityStore.hasPin(context)
		SecurityStore.setAppLocked(context, appLocked)
		if (!appLocked) {
			BiometricHelper.cancelActive()
			biometricInProgress = false
			inBackground = false
			lastUnlockedElapsedMs = SystemClock.elapsedRealtime()
			SecurityStore.setBackgroundedAtElapsedMs(context, null)
		}
		PushNotifier.reconcilePrivacy(context)
		activityRef?.get()?.let { activity ->
			activity.runOnUiThread {
				applyEffectivePolicy(activity)
				syncFaceDownSensor(activity)
			}
		}
		notifyFrontend(if (appLocked) "locked" else "unlocked")
	}

	fun refreshPolicy(context: Context) {
		activityRef?.get()?.let { activity ->
			activity.runOnUiThread {
				applyEffectivePolicy(activity)
				syncFaceDownSensor(activity)
			}
		}
	}

	@MainThread
	fun activatePanicMode(activity: Activity, source: String) {
		panicActive = true
		faceDownController?.stop()
		if (SecurityStore.appLockEnabled(activity) && SecurityStore.hasPin(activity)) {
			appLocked = true
			SecurityStore.setAppLocked(activity, true)
			PushNotifier.reconcilePrivacy(activity)
		}
		applyEffectivePolicy(activity)
		notifyFrontend("panic:$source")
		webViewRef?.get()?.evaluateJavascript("window.__OpenGrindOnPanic?.('$source')", null)
		activity.moveTaskToBack(true)
	}

	@MainThread
	fun clearPanicCover(activity: Activity) {
		panicActive = false
		applyEffectivePolicy(activity)
		syncFaceDownSensor(activity)
	}

	@MainThread
	fun applyEffectivePolicy(activity: Activity) {
		val state = evaluate(activity)
		val window = activity.window
		if (state.flagSecureRequired) {
			window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
		} else {
			window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
		}

		if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
			runCatching {
				activity.setRecentsScreenshotEnabled(!state.recentsScreenshotDisabled)
			}
		}

		val cover = privacyCoverView
		if (cover != null) {
			cover.visibility = if (state.privacyCoverRequired) View.VISIBLE else View.GONE
			if (state.privacyCoverRequired) {
				cover.bringToFront()
			}
		}
	}

	@MainThread
	private fun syncFaceDownSensor(activity: Activity) {
		val shouldRun = SecurityStore.panicModeEnabled(activity) &&
			SecurityStore.faceDownEnabled(activity) &&
			!inBackground &&
			!appLocked &&
			!panicActive
		if (shouldRun) {
			faceDownController?.start()
		} else {
			faceDownController?.stop()
		}
	}

	@MainThread
	private fun installPrivacyCover(activity: Activity) {
		val root = activity.findViewById<ViewGroup>(android.R.id.content) ?: return
		if (privacyCoverView?.parent === root) return
		val density = activity.resources.displayMetrics.density
		val cover = FrameLayout(activity).apply {
			setBackgroundColor(Color.parseColor("#0A0A0A"))
			isClickable = true
			isFocusable = true
			importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
			contentDescription = NativeLanguage.localized(activity).getString(R.string.app_name)
			visibility = View.GONE
		}
		val column = LinearLayout(activity).apply {
			orientation = LinearLayout.VERTICAL
			gravity = Gravity.CENTER
		}
		val icon = ImageView(activity).apply {
			setImageResource(Disguise.current(activity).notificationIcon)
			setColorFilter(Color.parseColor("#E5E5E5"))
		}
		val iconSize = (56 * density).toInt()
		column.addView(icon, LinearLayout.LayoutParams(iconSize, iconSize))
		val label = TextView(activity).apply {
			text = NativeLanguage.localized(activity).getString(R.string.app_name)
			setTextColor(Color.parseColor("#A3A3A3"))
			textSize = 15f
			typeface = Typeface.DEFAULT_BOLD
			setPadding(0, (16 * density).toInt(), 0, 0)
		}
		column.addView(label)
		cover.addView(
			column,
			FrameLayout.LayoutParams(
				ViewGroup.LayoutParams.WRAP_CONTENT,
				ViewGroup.LayoutParams.WRAP_CONTENT,
				Gravity.CENTER,
			),
		)
		root.addView(
			cover,
			ViewGroup.LayoutParams(
				ViewGroup.LayoutParams.MATCH_PARENT,
				ViewGroup.LayoutParams.MATCH_PARENT,
			),
		)
		privacyCoverView = cover
	}

	private fun notifyFrontend(event: String) {
		onSecurityEvent?.invoke(event)
	}
}
