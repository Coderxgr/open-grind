package org.opengrind.security

import android.app.Activity
import android.content.Context
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.util.Base64
import android.util.Log
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.LifecycleOwner
import java.security.KeyStore
import java.security.SecureRandom
import java.util.concurrent.atomic.AtomicBoolean
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

object BiometricHelper {
	private const val TAG = "OpenGrindBio"
	private const val KEYSTORE_PROVIDER = "AndroidKeyStore"
	private const val KEY_ALIAS = "org.opengrind.app_lock.biometric"
	private const val TRANSFORMATION = "AES/GCM/NoPadding"
	private const val GCM_TAG_BITS = 128
	private const val SENTINEL_BYTES = 32
	private const val AUTHENTICATORS = BiometricManager.Authenticators.BIOMETRIC_STRONG

	@Volatile private var activeCancel: (() -> Unit)? = null

	sealed interface AuthResult {
		data object Success : AuthResult
		data object Cancelled : AuthResult
		data class Failed(val code: String) : AuthResult
	}

	fun cancelActive() {
		val cancel = activeCancel
		activeCancel = null
		cancel?.invoke()
	}

	fun statusWire(context: Context): String {
		val manager = BiometricManager.from(context)
		return when (manager.canAuthenticate(AUTHENTICATORS)) {
			BiometricManager.BIOMETRIC_SUCCESS -> "available"
			BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE -> "no-hardware"
			BiometricManager.BIOMETRIC_ERROR_HW_UNAVAILABLE -> "hw-unavailable"
			BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED -> "none-enrolled"
			BiometricManager.BIOMETRIC_ERROR_SECURITY_UPDATE_REQUIRED -> "security-update-required"
			BiometricManager.BIOMETRIC_ERROR_UNSUPPORTED -> "unsupported"
			else -> "unavailable"
		}
	}

	fun invalidate(context: Context) {
		cancelActive()
		runCatching {
			val ks = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }
			if (ks.containsAlias(KEY_ALIAS)) {
				ks.deleteEntry(KEY_ALIAS)
			}
		}
		SecurityStore.clearBiometricSentinel(context)
	}

	private fun makeOnceCallback(
		callback: (AuthResult) -> Unit,
	): (AuthResult) -> Unit {
		val completed = AtomicBoolean(false)
		return { result ->
			if (completed.compareAndSet(false, true)) {
				activeCancel = null
				Log.i(TAG, "result=$result")
				callback(result)
			}
		}
	}

	/**
	 * Launches [action] strictly on the main thread when the activity is RESUMED
	 * and FragmentManager state is NOT saved, preventing AndroidX BiometricPrompt
	 * from silently dropping authentication with "Called after onSaveInstanceState()".
	 */
	private fun runWhenResumed(
		fragmentActivity: FragmentActivity,
		onCancelled: () -> Unit,
		setCancelHook: ((() -> Unit) -> Unit),
		action: () -> Unit,
	) {
		fragmentActivity.runOnUiThread {
			if (fragmentActivity.isFinishing || fragmentActivity.isDestroyed) {
				onCancelled()
				return@runOnUiThread
			}
			val isReady = fragmentActivity.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED) &&
				!fragmentActivity.supportFragmentManager.isStateSaved
			if (isReady) {
				action()
				return@runOnUiThread
			}
			Log.i(TAG, "deferring biometric prompt until ON_RESUME (state=${fragmentActivity.lifecycle.currentState}, saved=${fragmentActivity.supportFragmentManager.isStateSaved})")
			val launched = AtomicBoolean(false)
			lateinit var observer: LifecycleEventObserver
			observer = LifecycleEventObserver { _: LifecycleOwner, event: Lifecycle.Event ->
				if (event == Lifecycle.Event.ON_RESUME && !fragmentActivity.supportFragmentManager.isStateSaved) {
					fragmentActivity.lifecycle.removeObserver(observer)
					if (launched.compareAndSet(false, true)) {
						action()
					}
				} else if (event == Lifecycle.Event.ON_DESTROY) {
					fragmentActivity.lifecycle.removeObserver(observer)
					if (launched.compareAndSet(false, true)) {
						onCancelled()
					}
				}
			}
			setCancelHook {
				fragmentActivity.runOnUiThread {
					fragmentActivity.lifecycle.removeObserver(observer)
				}
				if (launched.compareAndSet(false, true)) {
					onCancelled()
				}
			}
			fragmentActivity.lifecycle.addObserver(observer)
		}
	}

	fun enroll(
		activity: Activity,
		title: String,
		subtitle: String,
		cancelLabel: String,
		configVersion: Int,
		callback: (AuthResult) -> Unit,
	) {
		cancelActive()
		val finish = makeOnceCallback(callback)
		val fragmentActivity = activity as? FragmentActivity
			?: return finish(AuthResult.Failed("unsupported-activity"))
		if (statusWire(activity) != "available") {
			return finish(AuthResult.Failed(statusWire(activity)))
		}
		val cipher = try {
			deleteKeyIfExists()
			val key = generateKey()
			Cipher.getInstance(TRANSFORMATION).apply {
				init(Cipher.ENCRYPT_MODE, key)
			}
		} catch (t: Throwable) {
			Log.w(TAG, "enroll cipher error: ${t.javaClass.simpleName}")
			return finish(AuthResult.Failed("keystore-error"))
		}

		val promptInfo = BiometricPrompt.PromptInfo.Builder()
			.setTitle(title)
			.setSubtitle(subtitle)
			.setNegativeButtonText(cancelLabel)
			.setAllowedAuthenticators(AUTHENTICATORS)
			.build()

		runWhenResumed(
			fragmentActivity = fragmentActivity,
			onCancelled = { finish(AuthResult.Cancelled) },
			setCancelHook = { hook -> activeCancel = hook },
		) {
			try {
				val executor = ContextCompat.getMainExecutor(fragmentActivity)
				val prompt = BiometricPrompt(
					fragmentActivity,
					executor,
					object : BiometricPrompt.AuthenticationCallback() {
						override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
							val authenticatedCipher = result.cryptoObject?.cipher
								?: return finish(AuthResult.Failed("missing-crypto-object"))
							val sentinel = ByteArray(SENTINEL_BYTES)
							SecureRandom().nextBytes(sentinel)
							try {
								val aad = configVersion.toString().toByteArray(Charsets.UTF_8)
								authenticatedCipher.updateAAD(aad)
								val ciphertext = authenticatedCipher.doFinal(sentinel)
								val iv = authenticatedCipher.iv
								SecurityStore.saveBiometricSentinel(
									activity,
									Base64.encodeToString(ciphertext, Base64.NO_WRAP),
									Base64.encodeToString(iv, Base64.NO_WRAP),
									configVersion,
								)
								finish(AuthResult.Success)
							} catch (t: Throwable) {
								Log.w(TAG, "enroll encrypt error: ${t.javaClass.simpleName}")
								invalidate(activity)
								finish(AuthResult.Failed("encrypt-failed"))
							} finally {
								sentinel.fill(0)
							}
						}

						override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
							Log.i(TAG, "enroll errorCode=$errorCode")
							finish(mapError(errorCode))
						}

						override fun onAuthenticationFailed() {
							// BiometricPrompt stays open for retry until lockout or cancel.
						}
					},
				)
				activeCancel = {
					activity.runOnUiThread {
						if (!fragmentActivity.supportFragmentManager.isStateSaved) {
							runCatching { prompt.cancelAuthentication() }
						}
					}
					finish(AuthResult.Cancelled)
				}
				Log.i(TAG, "enroll prompt start")
				prompt.authenticate(promptInfo, BiometricPrompt.CryptoObject(cipher))
			} catch (t: Throwable) {
				Log.w(TAG, "enroll launch error: ${t.javaClass.simpleName}")
				finish(AuthResult.Failed("failed"))
			}
		}
	}

	fun authenticate(
		activity: Activity,
		title: String,
		subtitle: String,
		cancelLabel: String,
		expectedConfigVersion: Int,
		callback: (AuthResult) -> Unit,
	) {
		cancelActive()
		val finish = makeOnceCallback(callback)
		val fragmentActivity = activity as? FragmentActivity
			?: return finish(AuthResult.Failed("unsupported-activity"))
		val sentinel = SecurityStore.biometricSentinel(activity)
		if (sentinel == null || sentinel.boundVersion != expectedConfigVersion) {
			Log.w(TAG, "auth sentinel missing or version mismatch")
			invalidate(activity)
			return finish(AuthResult.Failed("key-invalidated"))
		}
		if (statusWire(activity) != "available") {
			return finish(AuthResult.Failed(statusWire(activity)))
		}
		val cipher = try {
			val key = getKey() ?: run {
				Log.w(TAG, "auth keystore key missing")
				invalidate(activity)
				return finish(AuthResult.Failed("key-invalidated"))
			}
			val iv = Base64.decode(sentinel.ivBase64, Base64.NO_WRAP)
			Cipher.getInstance(TRANSFORMATION).apply {
				init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(GCM_TAG_BITS, iv))
			}
		} catch (_: KeyPermanentlyInvalidatedException) {
			Log.w(TAG, "auth key permanently invalidated")
			invalidate(activity)
			return finish(AuthResult.Failed("key-invalidated"))
		} catch (t: Throwable) {
			Log.w(TAG, "auth cipher error: ${t.javaClass.simpleName}")
			return finish(AuthResult.Failed("keystore-error"))
		}

		val promptInfo = BiometricPrompt.PromptInfo.Builder()
			.setTitle(title)
			.setSubtitle(subtitle)
			.setNegativeButtonText(cancelLabel)
			.setAllowedAuthenticators(AUTHENTICATORS)
			.build()

		runWhenResumed(
			fragmentActivity = fragmentActivity,
			onCancelled = { finish(AuthResult.Cancelled) },
			setCancelHook = { hook -> activeCancel = hook },
		) {
			try {
				val executor = ContextCompat.getMainExecutor(fragmentActivity)
				val prompt = BiometricPrompt(
					fragmentActivity,
					executor,
					object : BiometricPrompt.AuthenticationCallback() {
						override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
							val authenticatedCipher = result.cryptoObject?.cipher
								?: return finish(AuthResult.Failed("missing-crypto-object"))
							var decrypted: ByteArray? = null
							try {
								val ct = Base64.decode(sentinel.ciphertextBase64, Base64.NO_WRAP)
								authenticatedCipher.updateAAD(expectedConfigVersion.toString().toByteArray(Charsets.UTF_8))
								decrypted = authenticatedCipher.doFinal(ct)
								if (decrypted.size != SENTINEL_BYTES) {
									invalidate(activity)
									return finish(AuthResult.Failed("key-invalidated"))
								}
								finish(AuthResult.Success)
							} catch (t: Throwable) {
								Log.w(TAG, "auth decrypt error: ${t.javaClass.simpleName}")
								invalidate(activity)
								finish(AuthResult.Failed("key-invalidated"))
							} finally {
								decrypted?.fill(0)
							}
						}

						override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
							Log.i(TAG, "auth errorCode=$errorCode")
							finish(mapError(errorCode))
						}

						override fun onAuthenticationFailed() {
							// Prompt remains visible until user succeeds, cancels, or locks out.
						}
					},
				)
				activeCancel = {
					activity.runOnUiThread {
						if (!fragmentActivity.supportFragmentManager.isStateSaved) {
							runCatching { prompt.cancelAuthentication() }
						}
					}
					finish(AuthResult.Cancelled)
				}
				Log.i(TAG, "auth prompt start")
				prompt.authenticate(promptInfo, BiometricPrompt.CryptoObject(cipher))
			} catch (t: Throwable) {
				Log.w(TAG, "auth launch error: ${t.javaClass.simpleName}")
				finish(AuthResult.Failed("failed"))
			}
		}
	}

	private fun mapError(errorCode: Int): AuthResult = when (errorCode) {
		BiometricPrompt.ERROR_USER_CANCELED,
		BiometricPrompt.ERROR_NEGATIVE_BUTTON,
		BiometricPrompt.ERROR_CANCELED,
		-> AuthResult.Cancelled
		BiometricPrompt.ERROR_LOCKOUT -> AuthResult.Failed("lockout")
		BiometricPrompt.ERROR_LOCKOUT_PERMANENT -> AuthResult.Failed("lockout-permanent")
		BiometricPrompt.ERROR_NO_BIOMETRICS -> AuthResult.Failed("none-enrolled")
		BiometricPrompt.ERROR_HW_NOT_PRESENT -> AuthResult.Failed("no-hardware")
		BiometricPrompt.ERROR_HW_UNAVAILABLE -> AuthResult.Failed("hw-unavailable")
		else -> AuthResult.Failed("failed")
	}

	private fun deleteKeyIfExists() {
		val ks = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }
		if (ks.containsAlias(KEY_ALIAS)) ks.deleteEntry(KEY_ALIAS)
	}

	private fun getKey(): SecretKey? {
		val ks = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }
		return ks.getKey(KEY_ALIAS, null) as? SecretKey
	}

	private fun generateKey(): SecretKey {
		val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER)
		val builder = KeyGenParameterSpec.Builder(
			KEY_ALIAS,
			KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
		)
			.setBlockModes(KeyProperties.BLOCK_MODE_GCM)
			.setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
			.setKeySize(256)
			.setUserAuthenticationRequired(true)
			.setInvalidatedByBiometricEnrollment(true)
		if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
			builder.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG)
		}
		generator.init(builder.build())
		return generator.generateKey()
	}
}
