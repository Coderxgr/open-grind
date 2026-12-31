package org.opengrind.security

import android.Manifest
import android.app.Activity
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.SystemClock
import android.provider.MediaStore
import android.provider.Settings
import android.webkit.WebView
import androidx.core.content.FileProvider
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import androidx.core.content.ContextCompat
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Channel
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import org.opengrind.push.NotificationPrivacyMode
import org.opengrind.push.PushNotifier

@InvokeArg
internal class ModeStringArgs {
	lateinit var mode: String
}

@InvokeArg
internal class EnabledBoolArgs {
	var enabled: Boolean = false
}

@InvokeArg
internal class LockedBoolArgs {
	var locked: Boolean = false
}

@InvokeArg
internal class RouteStateArgs {
	lateinit var path: String
	var mediaOverlayOpen: Boolean = false
	var seq: Long = 0L
}

@InvokeArg
internal class AppLockConfigArgs {
	var enabled: Boolean = false
	var hasPin: Boolean = false
	lateinit var autoLockTimeout: String
	var lockOnBackground: Boolean = true
	var bumpConfigVersion: Boolean = false
}

@InvokeArg
internal class BiometricPromptArgs {
	lateinit var title: String
	lateinit var subtitle: String
	lateinit var cancelLabel: String
}

@InvokeArg
internal class SaveMediaArgs {
	lateinit var tempPath: String
	lateinit var displayName: String
	lateinit var mimeType: String
	var category: String? = null
}

@InvokeArg
internal class MediaUriArgs {
	lateinit var uri: String
	var mimeType: String? = null
}

@InvokeArg
internal class DownloadNotifyArgs {
	lateinit var taskId: String
	lateinit var state: String
	var received: Long = 0L
	var total: Long? = null
	var enabled: Boolean = true
}

@InvokeArg
internal class DownloadServiceSyncArgs {
	var activeCount: Int = 0
	var pausedCount: Int = 0
	var queuedCount: Int = 0
	var speedBps: Long = 0L
	var enabled: Boolean = true
}

@InvokeArg
internal class SecurityWatchArgs {
	lateinit var onEvent: Channel
}

@InvokeArg
internal class LockedChatHashesArgs {
	lateinit var hmacKeyBase64: String
	var hashes: Array<String> = emptyArray()
}

@TauriPlugin
class SecurityPlugin(private val activity: Activity) : Plugin(activity) {
	private var eventChannel: Channel? = null

	override fun load(webView: WebView) {
		super.load(webView)
		SecurityController.onSecurityEvent = { event ->
			eventChannel?.send(JSObject().apply { put("event", event) })
		}
		SecurityController.refreshPolicy(activity)
	}

	@Command
	fun watchEvents(invoke: Invoke) {
		eventChannel = invoke.parseArgs(SecurityWatchArgs::class.java).onEvent
		invoke.resolve()
	}

	@Command
	fun getState(invoke: Invoke) {
		invoke.resolve(buildStateObject())
	}

	/**
	 * Material You Dynamic Colors (Android 12 / API 31+).
	 * Uses official system color resources ONLY — zero wallpaper image/pixel access,
	 * zero storage/media permissions.
	 */
	@Command
	fun getDynamicColors(invoke: Invoke) {
		val result = JSObject()
		result.put("apiLevel", Build.VERSION.SDK_INT)
		if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
			result.put("available", false)
			result.put("reason", "requires-api-31")
			invoke.resolve(result)
			return
		}
		try {
			val nightMode = (activity.resources.configuration.uiMode and
				android.content.res.Configuration.UI_MODE_NIGHT_MASK) ==
				android.content.res.Configuration.UI_MODE_NIGHT_YES
			fun hex(resId: Int): String {
				val color = ContextCompat.getColor(activity, resId)
				return String.format("#%06X", 0xFFFFFF and color)
			}
			val palette = JSObject().apply {
				put("accent1_200", hex(android.R.color.system_accent1_200))
				put("accent1_500", hex(android.R.color.system_accent1_500))
				put("accent1_700", hex(android.R.color.system_accent1_700))
				put("accent2_200", hex(android.R.color.system_accent2_200))
				put("accent2_500", hex(android.R.color.system_accent2_500))
				put("neutral1_50", hex(android.R.color.system_neutral1_50))
				put("neutral1_100", hex(android.R.color.system_neutral1_100))
				put("neutral1_800", hex(android.R.color.system_neutral1_800))
				put("neutral1_900", hex(android.R.color.system_neutral1_900))
				put("neutral2_200", hex(android.R.color.system_neutral2_200))
				put("neutral2_700", hex(android.R.color.system_neutral2_700))
			}
			result.put("available", true)
			result.put("isDark", nightMode)
			result.put("palette", palette)
			invoke.resolve(result)
		} catch (_: Exception) {
			result.put("available", false)
			result.put("reason", "palette-unavailable")
			invoke.resolve(result)
		}
	}

	/**
	 * F27: Read-only device storage capacity via StatFs (no unrestricted filesystem scan).
	 */
	@Command
	fun getDeviceStorage(invoke: Invoke) {
		try {
			val stat = android.os.StatFs(android.os.Environment.getDataDirectory().path)
			val total = stat.totalBytes
			val available = stat.availableBytes
			val used = (total - available).coerceAtLeast(0L)
			invoke.resolve(JSObject().apply {
				put("supported", true)
				put("totalBytes", total)
				put("availableBytes", available)
				put("usedBytes", used)
			})
		} catch (_: Exception) {
			invoke.resolve(JSObject().apply {
				put("supported", false)
			})
		}
	}

	/**
	 * F30: Passive, privacy-safe connectivity snapshot (zero polling, zero ping,
	 * zero SSID/IP/MAC/location access, zero extra permissions).
	 */
	@Command
	fun getNetworkStatus(invoke: Invoke) {
		try {
			val cm = activity.getSystemService(android.content.Context.CONNECTIVITY_SERVICE)
				as? android.net.ConnectivityManager
			val active = cm?.activeNetwork
			val caps = active?.let { cm.getNetworkCapabilities(it) }
			if (caps == null) {
				invoke.resolve(JSObject().apply {
					put("available", false)
					put("transport", "none")
					put("metered", false)
					put("internetValidated", false)
					put("captivePortal", false)
					put("vpnActive", false)
					put("apiLevel", Build.VERSION.SDK_INT)
				})
				return
			}
			val transport = when {
				caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
				caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_CELLULAR) -> "cellular"
				caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_ETHERNET) -> "ethernet"
				caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_VPN) -> "vpn"
				else -> "other"
			}
			invoke.resolve(JSObject().apply {
				put("available", true)
				put("transport", transport)
				put("metered", !caps.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_NOT_METERED))
				put("internetValidated", caps.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_VALIDATED))
				put("captivePortal", caps.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_CAPTIVE_PORTAL))
				put("vpnActive", caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_VPN))
				put("apiLevel", Build.VERSION.SDK_INT)
			})
		} catch (_: Exception) {
			invoke.resolve(JSObject().apply {
				put("available", false)
				put("transport", "unknown")
				put("metered", false)
				put("internetValidated", false)
				put("captivePortal", false)
				put("vpnActive", false)
				put("apiLevel", Build.VERSION.SDK_INT)
			})
		}
	}

	@Command
	fun setScreenshotMode(invoke: Invoke) {
		val wire = invoke.parseArgs(ModeStringArgs::class.java).mode
		val mode = ScreenshotMode.fromWire(wire)
			?: return invoke.reject("invalid-screenshot-mode")
		SecurityStore.setScreenshotMode(activity, mode)
		SecurityController.refreshPolicy(activity)
		invoke.resolve(buildStateObject())
	}

	@Command
	fun setRecentAppsPrivacy(invoke: Invoke) {
		val enabled = invoke.parseArgs(EnabledBoolArgs::class.java).enabled
		SecurityStore.setRecentAppsPrivacy(activity, enabled)
		SecurityController.refreshPolicy(activity)
		invoke.resolve(buildStateObject())
	}

	@Command
	fun setPanicModeEnabled(invoke: Invoke) {
		val enabled = invoke.parseArgs(EnabledBoolArgs::class.java).enabled
		SecurityStore.setPanicModeEnabled(activity, enabled)
		SecurityController.refreshPolicy(activity)
		invoke.resolve(buildStateObject())
	}

	@Command
	fun setFaceDownEnabled(invoke: Invoke) {
		val enabled = invoke.parseArgs(EnabledBoolArgs::class.java).enabled
		if (enabled && !SecurityController.hasFaceDownSensor(activity)) {
			return invoke.reject("sensor-unavailable")
		}
		SecurityStore.setFaceDownEnabled(activity, enabled)
		SecurityController.refreshPolicy(activity)
		invoke.resolve(buildStateObject())
	}

	@Command
	fun triggerPanicMode(invoke: Invoke) {
		activity.runOnUiThread {
			SecurityController.activatePanicMode(activity, source = "manual")
		}
		invoke.resolve(buildStateObject())
	}

	@Command
	fun clearPanicCover(invoke: Invoke) {
		activity.runOnUiThread {
			SecurityController.clearPanicCover(activity)
		}
		invoke.resolve(buildStateObject())
	}

	@Command
	fun setNotificationPrivacyMode(invoke: Invoke) {
		val wire = invoke.parseArgs(ModeStringArgs::class.java).mode
		val mode = NotificationPrivacyMode.fromWire(wire)
			?: return invoke.reject("invalid-notification-privacy-mode")
		val previous = SecurityStore.notificationPrivacyMode(activity)
		SecurityStore.setNotificationPrivacyMode(activity, mode)
		if (mode.ordinal > previous.ordinal) {
			PushNotifier.reconcilePrivacy(activity)
		}
		invoke.resolve(buildStateObject())
	}

	@Command
	fun setRouteState(invoke: Invoke) {
		val args = invoke.parseArgs(RouteStateArgs::class.java)
		SecurityController.updateRouteState(args.path, args.mediaOverlayOpen, args.seq)
		invoke.resolve()
	}

	@Command
	fun setAppLockConfig(invoke: Invoke) {
		val args = invoke.parseArgs(AppLockConfigArgs::class.java)
		val timeout = AutoLockTimeout.fromWire(args.autoLockTimeout)
			?: return invoke.reject("invalid-auto-lock-timeout")
		val prevEnabled = SecurityStore.appLockEnabled(activity)
		val prevHasPin = SecurityStore.hasPin(activity)
		SecurityStore.setAppLockConfig(
			context = activity,
			enabled = args.enabled,
			hasPin = args.hasPin,
			autoLockTimeout = timeout,
			lockOnBackground = args.lockOnBackground,
			bumpConfigVersion = args.bumpConfigVersion,
		)
		if (args.bumpConfigVersion || !args.enabled || !args.hasPin) {
			BiometricHelper.invalidate(activity)
		}
		if (!args.enabled || !args.hasPin) {
			SecurityController.setAppLocked(activity, false)
		} else if (!prevEnabled || !prevHasPin) {
			// Keep unlocked right after enrollment; lock takes effect on next background/cold start/panic.
			SecurityController.refreshPolicy(activity)
		} else {
			SecurityController.refreshPolicy(activity)
		}
		invoke.resolve(buildStateObject())
	}

	@Command
	fun setAppLocked(invoke: Invoke) {
		val locked = invoke.parseArgs(LockedBoolArgs::class.java).locked
		SecurityController.setAppLocked(activity, locked)
		invoke.resolve(buildStateObject())
	}

	@Command
	fun getBackoffState(invoke: Invoke) {
		invoke.resolve(buildBackoffObject())
	}

	@Command
	fun recordPinFailure(invoke: Invoke) {
		val current = SecurityStore.backoffState(activity)
		val next = PinBackoff.recordFailure(
			state = current,
			nowElapsedMs = SystemClock.elapsedRealtime(),
			nowWallMs = System.currentTimeMillis(),
		)
		SecurityStore.saveBackoffState(activity, next, SecurityStore.currentBootCount(activity))
		invoke.resolve(buildBackoffObject())
	}

	@Command
	fun recordPinSuccess(invoke: Invoke) {
		SecurityStore.saveBackoffState(activity, PinBackoff.recordSuccess(), SecurityStore.currentBootCount(activity))
		invoke.resolve(buildBackoffObject())
	}

	@Command
	fun biometricStatus(invoke: Invoke) {
		invoke.resolve(JSObject().apply { put("status", BiometricHelper.statusWire(activity)) })
	}

	@Command
	fun enableBiometric(invoke: Invoke) {
		if (!SecurityStore.appLockEnabled(activity) || !SecurityStore.hasPin(activity)) {
			return invoke.reject("pin-required")
		}
		val args = invoke.parseArgs(BiometricPromptArgs::class.java)
		val version = SecurityStore.configVersion(activity)
		SecurityController.setBiometricInProgress(true)
		BiometricHelper.enroll(activity, args.title, args.subtitle, args.cancelLabel, version) { result ->
			SecurityController.setBiometricInProgress(false)
			when (result) {
				BiometricHelper.AuthResult.Success -> invoke.resolve(buildStateObject())
				BiometricHelper.AuthResult.Cancelled -> invoke.reject("cancelled")
				is BiometricHelper.AuthResult.Failed -> invoke.reject(result.code)
			}
		}
	}

	@Command
	fun disableBiometric(invoke: Invoke) {
		BiometricHelper.invalidate(activity)
		invoke.resolve(buildStateObject())
	}

	@Command
	fun authenticateBiometric(invoke: Invoke) {
		if (!SecurityStore.appLockEnabled(activity) || !SecurityStore.hasPin(activity)) {
			return invoke.reject("app-lock-disabled")
		}
		if (!SecurityStore.biometricEnabled(activity)) {
			return invoke.reject("biometric-disabled")
		}
		val args = invoke.parseArgs(BiometricPromptArgs::class.java)
		val version = SecurityStore.configVersion(activity)
		SecurityController.setBiometricInProgress(true)
		BiometricHelper.authenticate(activity, args.title, args.subtitle, args.cancelLabel, version) { result ->
			SecurityController.setBiometricInProgress(false)
			when (result) {
				BiometricHelper.AuthResult.Success -> {
					SecurityStore.saveBackoffState(
						activity,
						PinBackoff.recordSuccess(),
						SecurityStore.currentBootCount(activity),
					)
					SecurityController.setAppLocked(activity, false)
					invoke.resolve(buildStateObject())
				}
				BiometricHelper.AuthResult.Cancelled -> invoke.reject("cancelled")
				is BiometricHelper.AuthResult.Failed -> invoke.reject(result.code)
			}
		}
	}

	@Command
	fun setLockedChatHashes(invoke: Invoke) {
		val args = invoke.parseArgs(LockedChatHashesArgs::class.java)
		SecurityStore.saveLockedChatHashes(
			activity,
			args.hmacKeyBase64,
			args.hashes.toSet(),
		)
		PushNotifier.reconcilePrivacy(activity)
		invoke.resolve()
	}

	@Command
	fun restartApp(invoke: Invoke) {
		invoke.resolve()
		activity.runOnUiThread {
			val intent = Intent.makeRestartActivityTask(activity.componentName)
			activity.startActivity(intent)
			Runtime.getRuntime().exit(0)
		}
	}

	private fun sanitizeDownloadCategory(raw: String?): String = when (raw?.trim()) {
		"Photos", "Videos", "Albums", "GIFs", "Audio", "Backups" -> raw.trim()
		else -> "Albums"
	}

	private fun openGrindLegacyRoot(): File {
		@Suppress("DEPRECATION")
		return File(
			Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
			"OpenGrind",
		)
	}

	private fun resolveAuthorizedLegacyFile(uri: Uri): File? {
		val root = runCatching { openGrindLegacyRoot().canonicalFile }.getOrNull() ?: return null
		val candidate: File? = when (uri.scheme) {
			"file" -> uri.path?.let { File(it) }
			"content" -> {
				val expectedAuthority = "${activity.packageName}.fileprovider"
				if (uri.authority != expectedAuthority) return null
				val segments = uri.pathSegments
				if (segments.size < 2 || segments[0] != "opengrind_downloads") return null
				val rel = segments.drop(1).joinToString(File.separator)
				if (rel.contains("..") || rel.contains('\u0000')) return null
				File(root, rel)
			}
			else -> null
		}
		val canonical = runCatching { candidate?.canonicalFile }.getOrNull() ?: return null
		if (!canonical.path.startsWith(root.path + File.separator)) return null
		if (!canonical.isFile) return null
		return canonical
	}

	private fun providerUriForLegacyFile(file: File): Uri {
		val root = openGrindLegacyRoot().canonicalFile
		val canonical = file.canonicalFile
		if (!canonical.path.startsWith(root.path + File.separator)) {
			throw IllegalStateException("storage-write-failed")
		}
		return FileProvider.getUriForFile(
			activity,
			"${activity.packageName}.fileprovider",
			canonical,
		)
	}

	@Command
	fun saveMediaToDownloads(invoke: Invoke) {
		val args = invoke.parseArgs(SaveMediaArgs::class.java)
		val rawName = args.displayName.trim()
		if (rawName.isEmpty() || rawName.length > 120 || rawName.contains("..") || rawName.contains('/') || rawName.contains('\\') || rawName.any { it.code < 32 }) {
			invoke.reject("invalid-filename")
			return
		}
		val mime = args.mimeType.trim().ifEmpty { "application/octet-stream" }
		val safeCategory = sanitizeDownloadCategory(args.category)
		val relativePath = "${Environment.DIRECTORY_DOWNLOADS}/OpenGrind/$safeCategory"
		val destLabel = "Download/OpenGrind/$safeCategory/"
		Thread {
			val source = File(args.tempPath)
			try {
				val cacheRoot = activity.cacheDir.canonicalFile
				val canonicalSource = source.canonicalFile
				if (!canonicalSource.path.startsWith(cacheRoot.path + File.separator) || !canonicalSource.isFile) {
					invoke.reject("invalid-temp-path")
					return@Thread
				}
				val sizeBytes = canonicalSource.length()
				if (sizeBytes <= 0L) {
					invoke.reject("empty-file")
					return@Thread
				}
				val customTreeUri = SecurityStore.customDownloadTreeUri(activity)
				if (!customTreeUri.isNullOrBlank()) {
					// Never silently fall back to default Downloads if custom folder is inaccessible.
					val saved = DownloadExtras.saveToCustomTree(
						activity,
						canonicalSource,
						rawName,
						mime,
						customTreeUri,
					)
					invoke.resolve(saved)
					return@Thread
				}
				if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
					val resolver = activity.contentResolver
					val values = ContentValues().apply {
						put(MediaStore.MediaColumns.DISPLAY_NAME, rawName)
						put(MediaStore.MediaColumns.MIME_TYPE, mime)
						put(MediaStore.MediaColumns.RELATIVE_PATH, relativePath)
						put(MediaStore.MediaColumns.IS_PENDING, 1)
					}
					val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
						?: throw IllegalStateException("mediastore-insert-failed")
					var finalName = rawName
					try {
						var written = 0L
						resolver.openOutputStream(uri)?.use { out ->
							FileInputStream(canonicalSource).use { input ->
								val buffer = ByteArray(64 * 1024)
								while (true) {
									val read = input.read(buffer)
									if (read <= 0) break
									out.write(buffer, 0, read)
									written += read.toLong()
								}
								out.flush()
							}
						} ?: throw IllegalStateException("mediastore-stream-unavailable")
						if (written != sizeBytes) {
							throw IllegalStateException("size-mismatch")
						}
						val done = ContentValues().apply {
							put(MediaStore.MediaColumns.IS_PENDING, 0)
						}
						val updated = resolver.update(uri, done, null, null)
						if (updated <= 0) {
							throw IllegalStateException("mediastore-finalize-failed")
						}
						resolver.query(
							uri,
							arrayOf(MediaStore.MediaColumns.DISPLAY_NAME),
							null,
							null,
							null,
						)?.use { cursor ->
							if (cursor.moveToFirst()) {
								val idx = cursor.getColumnIndex(MediaStore.MediaColumns.DISPLAY_NAME)
								if (idx >= 0) {
									cursor.getString(idx)?.takeIf { it.isNotBlank() }?.let { finalName = it }
								}
							}
						}
					} catch (e: Exception) {
						runCatching { resolver.delete(uri, null, null) }
						throw e
					}
					invoke.resolve(
						JSObject().apply {
							put("fileUri", uri.toString())
							put("displayName", finalName)
							put("sizeBytes", sizeBytes)
							put("destinationKind", "default")
							put("destinationLabel", destLabel)
						},
					)
				} else {
					val hasLegacyWrite = ContextCompat.checkSelfPermission(
						activity,
						Manifest.permission.WRITE_EXTERNAL_STORAGE,
					) == PackageManager.PERMISSION_GRANTED
					if (!hasLegacyWrite) {
						invoke.reject("legacy-storage-permission-required")
						return@Thread
					}
					val dir = File(openGrindLegacyRoot(), safeCategory)
					if (!dir.exists() && !dir.mkdirs()) {
						throw IllegalStateException("downloads-dir-unavailable")
					}
					val dot = rawName.lastIndexOf('.')
					val stem = if (dot > 0) rawName.substring(0, dot) else rawName
					val ext = if (dot > 0) rawName.substring(dot) else ""
					var dest = File(dir, rawName)
					var counter = 1
					while (dest.exists() && counter < 500) {
						dest = File(dir, "$stem ($counter)$ext")
						counter++
					}
					val tmp = File(dir, "${dest.name}.part")
					try {
						var written = 0L
						FileInputStream(canonicalSource).use { input ->
							FileOutputStream(tmp).use { out ->
								val buffer = ByteArray(64 * 1024)
								while (true) {
									val read = input.read(buffer)
									if (read <= 0) break
									out.write(buffer, 0, read)
									written += read.toLong()
								}
								out.flush()
								out.fd.sync()
							}
						}
						if (written != sizeBytes) {
							throw IllegalStateException("size-mismatch")
						}
						if (!tmp.renameTo(dest)) {
							throw IllegalStateException("rename-failed")
						}
					} catch (e: Exception) {
						runCatching { tmp.delete() }
						throw e
					}
					val contentUri = providerUriForLegacyFile(dest)
					invoke.resolve(
						JSObject().apply {
							put("fileUri", contentUri.toString())
							put("displayName", dest.name)
							put("sizeBytes", sizeBytes)
							put("destinationKind", "default")
							put("destinationLabel", destLabel)
						},
					)
				}
			} catch (e: Exception) {
				val msg = e.message ?: "storage-write-failed"
				val code = when {
					msg.contains("ENOSPC", ignoreCase = true) || msg.contains("No space", ignoreCase = true) -> "insufficient-storage"
					msg == "mediastore-insert-failed" ||
						msg == "mediastore-stream-unavailable" ||
						msg == "mediastore-finalize-failed" ||
						msg == "size-mismatch" ||
						msg == "downloads-dir-unavailable" ||
						msg == "rename-failed" ||
						msg == "custom-folder-permission-revoked" ||
						msg == "custom-folder-unavailable" ||
						msg == "custom-folder-write-failed" -> msg
					else -> "storage-write-failed"
				}
				invoke.reject(code)
			} finally {
				runCatching { source.delete() }
			}
		}.start()
	}

	@Command
	fun openDownloadedFile(invoke: Invoke) {
		val args = invoke.parseArgs(MediaUriArgs::class.java)
		val parsed = runCatching { Uri.parse(args.uri) }.getOrNull()
		if (parsed == null) {
			invoke.reject("invalid-uri")
			return
		}
		val resolvedUri: Uri = when {
			parsed.scheme == "file" -> {
				val legacy = resolveAuthorizedLegacyFile(parsed)
				if (legacy == null) {
					invoke.reject("invalid-uri")
					return
				}
				runCatching { providerUriForLegacyFile(legacy) }.getOrElse {
					invoke.reject("invalid-uri")
					return
				}
			}
			parsed.scheme == "content" && parsed.authority == "${activity.packageName}.fileprovider" -> {
				if (resolveAuthorizedLegacyFile(parsed) == null) {
					invoke.reject("invalid-uri")
					return
				}
				parsed
			}
			parsed.scheme == "content" -> {
				val customTree = SecurityStore.customDownloadTreeUri(activity)
				val isMediaStore = parsed.authority == MediaStore.AUTHORITY
				val isCustomTree = !customTree.isNullOrBlank() && parsed.authority == runCatching { Uri.parse(customTree).authority }.getOrNull()
				if (!isMediaStore && !isCustomTree) {
					invoke.reject("invalid-uri")
					return
				}
				parsed
			}
			else -> {
				invoke.reject("invalid-uri")
				return
			}
		}
		val intent = Intent(Intent.ACTION_VIEW).apply {
			setDataAndType(resolvedUri, args.mimeType?.takeIf { it.isNotBlank() } ?: "*/*")
			addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
		}
		activity.runOnUiThread {
			val ok = runCatching { activity.startActivity(intent) }.isSuccess
			if (ok) invoke.resolve() else invoke.reject("no-handler")
		}
	}

	@Command
	fun deleteDownloadedFile(invoke: Invoke) {
		val args = invoke.parseArgs(MediaUriArgs::class.java)
		val parsed = runCatching { Uri.parse(args.uri) }.getOrNull()
		if (parsed == null) {
			invoke.reject("invalid-uri")
			return
		}
		Thread {
			val deleted = runCatching {
				when {
					parsed.scheme == "file" ||
						(parsed.scheme == "content" && parsed.authority == "${activity.packageName}.fileprovider") -> {
						val legacy = resolveAuthorizedLegacyFile(parsed) ?: return@runCatching false
						legacy.delete()
					}
					parsed.scheme == "content" && parsed.authority == MediaStore.AUTHORITY -> {
						activity.contentResolver.delete(parsed, null, null) >= 0
					}
					parsed.scheme == "content" -> {
						val customTree = SecurityStore.customDownloadTreeUri(activity)
						val treeAuthority = customTree?.let { runCatching { Uri.parse(it).authority }.getOrNull() }
						if (!customTree.isNullOrBlank() && parsed.authority == treeAuthority) {
							android.provider.DocumentsContract.deleteDocument(activity.contentResolver, parsed)
						} else {
							false
						}
					}
					else -> false
				}
			}.getOrDefault(false)
			if (deleted) invoke.resolve() else invoke.reject("delete-failed")
		}.start()
	}

	@Command
	fun pickCustomDownloadFolder(invoke: Invoke) {
		DownloadExtras.pickCustomFolder(activity, invoke)
	}

	@Command
	fun getCustomDownloadFolder(invoke: Invoke) {
		Thread {
			invoke.resolve(DownloadExtras.getCustomFolderStatus(activity))
		}.start()
	}

	@Command
	fun resetCustomDownloadFolder(invoke: Invoke) {
		Thread {
			DownloadExtras.resetCustomFolder(activity)
			invoke.resolve(DownloadExtras.getCustomFolderStatus(activity))
		}.start()
	}

	@Command
	fun loadDownloadThumbnail(invoke: Invoke) {
		val args = invoke.parseArgs(MediaUriArgs::class.java)
		Thread {
			invoke.resolve(DownloadExtras.loadLocalThumbnail(activity, args.uri, args.mimeType))
		}.start()
	}

	@Command
	fun notifyDownloadState(invoke: Invoke) {
		val args = invoke.parseArgs(DownloadNotifyArgs::class.java)
		DownloadNotifier.notifyState(
			context = activity,
			taskId = args.taskId,
			state = args.state,
			received = args.received,
			total = args.total,
			enabled = args.enabled,
		)
		invoke.resolve()
	}

	@Command
	fun syncDownloadService(invoke: Invoke) {
		val args = invoke.parseArgs(DownloadServiceSyncArgs::class.java)
		MediaDownloadService.sync(
			context = activity,
			activeCount = args.activeCount,
			pausedCount = args.pausedCount,
			queuedCount = args.queuedCount,
			speedBps = args.speedBps,
			enabled = args.enabled,
		)
		invoke.resolve()
	}

	@Command
	fun openSystemSettings(invoke: Invoke) {
		val intents = listOf(
			Intent(
				Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
				Uri.fromParts("package", activity.packageName, null),
			),
			Intent(Settings.ACTION_SETTINGS),
		)
		for (intent in intents) {
			if (runCatching { activity.startActivity(intent) }.isSuccess) {
				invoke.resolve()
				return
			}
		}
		invoke.reject("settings-unavailable")
	}

	private fun buildBackoffObject(): JSObject {
		val state = SecurityStore.backoffState(activity)
		val storedBoot = SecurityStore.backoffBootCount(activity)
		val currentBoot = SecurityStore.currentBootCount(activity)
		val sameBoot = storedBoot >= 0 && storedBoot == currentBoot
		val remaining = PinBackoff.remainingMs(
			state = state,
			nowElapsedMs = SystemClock.elapsedRealtime(),
			nowWallMs = System.currentTimeMillis(),
			sameBoot = sameBoot,
		)
		return JSObject().apply {
			put("failedAttempts", state.failedAttempts)
			put("remainingMs", remaining)
		}
	}

	private fun buildPermissionsArray(): JSArray {
		val items = JSArray()
		val notifGranted = PushNotifier.notificationsPermitted(activity)
		items.put(
			JSObject().apply {
				put("id", "notifications")
				put("status", if (notifGranted) "granted" else "denied")
				put("declared", true)
			},
		)
		val micGranted = ContextCompat.checkSelfPermission(
			activity,
			Manifest.permission.RECORD_AUDIO,
		) == PackageManager.PERMISSION_GRANTED
		items.put(
			JSObject().apply {
				put("id", "microphone")
				put("status", if (micGranted) "granted" else "denied")
				put("declared", true)
			},
		)
		for (unused in listOf("camera", "location", "photosMedia")) {
			items.put(
				JSObject().apply {
					put("id", unused)
					put("status", "not-applicable")
					put("declared", false)
				},
			)
		}
		return items
	}

	private fun buildStateObject(): JSObject {
		val effective = SecurityController.evaluate(activity)
		val sdkInt = Build.VERSION.SDK_INT
		val backoff = buildBackoffObject()
		return JSObject().apply {
			put("screenshotMode", SecurityStore.screenshotMode(activity).wire)
			put("recentAppsPrivacy", SecurityStore.recentAppsPrivacy(activity))
			put("recentAppsCoupledWithFlagSecure", !RecentAppsCompat.supportsIndependentRecentsPrivacy(sdkInt))
			put("panicModeEnabled", SecurityStore.panicModeEnabled(activity))
			put("faceDownEnabled", SecurityStore.faceDownEnabled(activity))
			put("faceDownSensorAvailable", SecurityController.hasFaceDownSensor(activity))
			put("notificationPrivacyMode", SecurityStore.notificationPrivacyMode(activity).wire)
			put("appLockEnabled", SecurityStore.appLockEnabled(activity))
			put("hasPin", SecurityStore.hasPin(activity))
			put("biometricEnabled", SecurityStore.biometricEnabled(activity))
			put("biometricStatus", BiometricHelper.statusWire(activity))
			put("autoLockTimeout", SecurityStore.autoLockTimeout(activity).wire)
			put("lockOnBackground", SecurityStore.lockOnBackground(activity))
			put("appLocked", SecurityController.isAppLocked(activity))
			put("flagSecureActive", effective.flagSecureRequired)
			put("recentsScreenshotDisabled", effective.recentsScreenshotDisabled)
			put("primaryReason", effective.primaryReason.name)
			put("sdkInt", sdkInt)
			put("lockedChatsConfigured", SecurityStore.hasLockedChats(activity))
			put("failedAttempts", backoff.getInt("failedAttempts"))
			put("lockoutRemainingMs", backoff.getLong("remainingMs"))
			put("permissions", buildPermissionsArray())
		}
	}
}
