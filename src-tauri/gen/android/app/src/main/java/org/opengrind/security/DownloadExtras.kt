package org.opengrind.security

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.provider.DocumentsContract
import android.util.Base64
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import org.opengrind.launchForResult
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.OutputStream

object DownloadExtras {
	private const val MAX_THUMB_PX = 160
	private const val THUMB_JPEG_QUALITY = 72
	private const val COPY_BUFFER_BYTES = 64 * 1024

	fun pickCustomFolder(activity: Activity, invoke: Invoke) {
		val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
			addFlags(
				Intent.FLAG_GRANT_READ_URI_PERMISSION or
					Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
					Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION or
					Intent.FLAG_GRANT_PREFIX_URI_PERMISSION,
			)
		}
		activity.runOnUiThread {
			val launched = runCatching {
				activity.launchForResult(intent) { result ->
					if (result.resultCode != Activity.RESULT_OK) {
						invoke.reject("cancelled")
						return@launchForResult
					}
					val treeUri = result.data?.data
					if (treeUri == null) {
						invoke.reject("invalid-folder")
						return@launchForResult
					}
					val flags =
						Intent.FLAG_GRANT_READ_URI_PERMISSION or
							Intent.FLAG_GRANT_WRITE_URI_PERMISSION
					val persisted = runCatching {
						activity.contentResolver.takePersistableUriPermission(treeUri, flags)
					}.isSuccess
					if (!persisted) {
						invoke.reject("folder-permission-failed")
						return@launchForResult
					}
					val label = resolveTreeLabel(activity, treeUri)
					SecurityStore.setCustomDownloadFolder(activity, treeUri.toString(), label)
					invoke.resolve(
						JSObject().apply {
							put("configured", true)
							put("accessible", true)
							put("label", label)
							put("error", null as String?)
						},
					)
				}
			}
			if (launched.isFailure) {
				invoke.reject("folder-picker-unavailable")
			}
		}
	}

	fun getCustomFolderStatus(context: Context): JSObject {
		val rawUri = SecurityStore.customDownloadTreeUri(context)
		val label = SecurityStore.customDownloadLabel(context)
		if (rawUri.isNullOrBlank()) {
			return JSObject().apply {
				put("configured", false)
				put("accessible", true)
				put("label", null as String?)
				put("error", null as String?)
			}
		}
		val uri = runCatching { Uri.parse(rawUri) }.getOrNull()
		if (uri == null) {
			return JSObject().apply {
				put("configured", true)
				put("accessible", false)
				put("label", label)
				put("error", "custom-folder-unavailable")
			}
		}
		val hasWritePerm = context.contentResolver.persistedUriPermissions.any {
			it.uri == uri && it.isWritePermission
		}
		if (!hasWritePerm) {
			return JSObject().apply {
				put("configured", true)
				put("accessible", false)
				put("label", label)
				put("error", "custom-folder-permission-revoked")
			}
		}
		val accessible = isTreeAccessible(context, uri)
		return JSObject().apply {
			put("configured", true)
			put("accessible", accessible)
			put("label", label ?: resolveTreeLabel(context, uri))
			put("error", if (accessible) null as String? else "custom-folder-unavailable")
		}
	}

	fun resetCustomFolder(context: Context) {
		val rawUri = SecurityStore.customDownloadTreeUri(context)
		if (!rawUri.isNullOrBlank()) {
			val uri = runCatching { Uri.parse(rawUri) }.getOrNull()
			if (uri != null) {
				val flags =
					Intent.FLAG_GRANT_READ_URI_PERMISSION or
						Intent.FLAG_GRANT_WRITE_URI_PERMISSION
				runCatching {
					context.contentResolver.releasePersistableUriPermission(uri, flags)
				}
			}
		}
		SecurityStore.clearCustomDownloadFolder(context)
	}

	private fun isTreeAccessible(context: Context, treeUri: Uri): Boolean = runCatching {
		val docId = DocumentsContract.getTreeDocumentId(treeUri)
		val docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId)
		context.contentResolver.query(
			docUri,
			arrayOf(DocumentsContract.Document.COLUMN_DOCUMENT_ID),
			null,
			null,
			null,
		)?.use { it.moveToFirst() } == true
	}.getOrDefault(false)

	private fun resolveTreeLabel(context: Context, treeUri: Uri): String {
		val queried = runCatching {
			val docId = DocumentsContract.getTreeDocumentId(treeUri)
			val docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId)
			context.contentResolver.query(
				docUri,
				arrayOf(DocumentsContract.Document.COLUMN_DISPLAY_NAME),
				null,
				null,
				null,
			)?.use { cursor ->
				if (cursor.moveToFirst()) cursor.getString(0) else null
			}
		}.getOrNull()
		if (!queried.isNullOrBlank()) return queried
		val docId = runCatching { DocumentsContract.getTreeDocumentId(treeUri) }.getOrNull()
		return docId?.substringAfter(':')?.takeIf { it.isNotBlank() } ?: "Custom folder"
	}

	fun saveToCustomTree(
		context: Context,
		canonicalSource: File,
		rawName: String,
		mime: String,
		treeUriString: String,
	): JSObject {
		val treeUri = runCatching { Uri.parse(treeUriString) }.getOrNull()
			?: throw IllegalStateException("custom-folder-unavailable")
		val resolver = context.contentResolver
		val hasPerm = resolver.persistedUriPermissions.any {
			it.uri == treeUri && it.isWritePermission
		}
		if (!hasPerm) {
			throw IllegalStateException("custom-folder-permission-revoked")
		}
		if (!isTreeAccessible(context, treeUri)) {
			throw IllegalStateException("custom-folder-unavailable")
		}
		val sizeBytes = canonicalSource.length()
		val parentDocId = DocumentsContract.getTreeDocumentId(treeUri)
		val parentUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, parentDocId)
		val targetName = pickCollisionFreeName(context, treeUri, parentDocId, rawName)
		val docUri = runCatching {
			DocumentsContract.createDocument(resolver, parentUri, mime, targetName)
		}.getOrNull() ?: throw IllegalStateException("custom-folder-write-failed")

		try {
			var written = 0L
			val out: OutputStream = resolver.openOutputStream(docUri, "wt")
				?: throw IllegalStateException("custom-folder-write-failed")
			out.use { stream ->
				FileInputStream(canonicalSource).use { input ->
					val buffer = ByteArray(COPY_BUFFER_BYTES)
					while (true) {
						val read = input.read(buffer)
						if (read <= 0) break
						stream.write(buffer, 0, read)
						written += read.toLong()
					}
					stream.flush()
				}
			}
			if (written != sizeBytes) {
				throw IllegalStateException("size-mismatch")
			}
		} catch (e: Exception) {
			runCatching { DocumentsContract.deleteDocument(resolver, docUri) }
			throw e
		}

		val finalName = runCatching {
			resolver.query(
				docUri,
				arrayOf(DocumentsContract.Document.COLUMN_DISPLAY_NAME),
				null,
				null,
				null,
			)?.use { c -> if (c.moveToFirst()) c.getString(0) else null }
		}.getOrNull()?.takeIf { it.isNotBlank() } ?: targetName

		return JSObject().apply {
			put("fileUri", docUri.toString())
			put("displayName", finalName)
			put("sizeBytes", sizeBytes)
			put("destinationKind", "custom")
			put("destinationLabel", SecurityStore.customDownloadLabel(context) ?: "Custom folder")
		}
	}

	private fun pickCollisionFreeName(
		context: Context,
		treeUri: Uri,
		parentDocId: String,
		rawName: String,
	): String {
		val existing = HashSet<String>()
		runCatching {
			val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocId)
			context.contentResolver.query(
				childrenUri,
				arrayOf(DocumentsContract.Document.COLUMN_DISPLAY_NAME),
				null,
				null,
				null,
			)?.use { cursor ->
				while (cursor.moveToNext()) {
					cursor.getString(0)?.let { existing.add(it) }
				}
			}
		}
		if (rawName !in existing) return rawName
		val dot = rawName.lastIndexOf('.')
		val stem = if (dot > 0) rawName.substring(0, dot) else rawName
		val ext = if (dot > 0) rawName.substring(dot) else ""
		var idx = 1
		while (idx < 500) {
			val candidate = "$stem ($idx)$ext"
			if (candidate !in existing) return candidate
			idx++
		}
		return "${System.currentTimeMillis()}-$rawName"
	}

	fun loadLocalThumbnail(context: Context, uriString: String, mimeType: String?): JSObject {
		val mime = mimeType?.lowercase().orEmpty()
		if (mime.startsWith("audio/")) {
			return JSObject().apply {
				put("kind", "audio")
				put("dataUrl", null as String?)
			}
		}
		val isVideo = mime.startsWith("video/")
		val isImage = mime.startsWith("image/")
		if (!isImage && !isVideo) {
			return JSObject().apply {
				put("kind", "file")
				put("dataUrl", null as String?)
			}
		}
		val uri = runCatching { Uri.parse(uriString) }.getOrNull()
		if (uri == null || (uri.scheme != "content" && uri.scheme != "file")) {
			return JSObject().apply {
				put("kind", "missing")
				put("dataUrl", null as String?)
			}
		}
		val bitmap: Bitmap? = if (isVideo) {
			decodeVideoThumbnail(context, uri)
		} else {
			decodeImageThumbnail(context, uri)
		}
		if (bitmap == null) {
			return JSObject().apply {
				put("kind", "missing")
				put("dataUrl", null as String?)
			}
		}
		val encoded = try {
			val scaled = scaleDown(bitmap, MAX_THUMB_PX)
			val out = ByteArrayOutputStream()
			scaled.compress(Bitmap.CompressFormat.JPEG, THUMB_JPEG_QUALITY, out)
			if (scaled !== bitmap) scaled.recycle()
			Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
		} finally {
			bitmap.recycle()
		}
		return JSObject().apply {
			put("kind", if (isVideo) "video" else if (mime == "image/gif") "gif" else "image")
			put("dataUrl", "data:image/jpeg;base64,$encoded")
		}
	}

	private fun decodeImageThumbnail(context: Context, uri: Uri): Bitmap? = runCatching {
		val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
		context.contentResolver.openInputStream(uri)?.use {
			BitmapFactory.decodeStream(it, null, bounds)
		}
		if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return@runCatching null
		var sample = 1
		val maxDim = maxOf(bounds.outWidth, bounds.outHeight)
		while (maxDim / (sample * 2) >= MAX_THUMB_PX) {
			sample *= 2
		}
		val opts = BitmapFactory.Options().apply { inSampleSize = sample }
		context.contentResolver.openInputStream(uri)?.use {
			BitmapFactory.decodeStream(it, null, opts)
		}
	}.getOrNull()

	private fun decodeVideoThumbnail(context: Context, uri: Uri): Bitmap? {
		val retriever = MediaMetadataRetriever()
		return try {
			retriever.setDataSource(context, uri)
			retriever.getFrameAtTime(0L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
		} catch (_: Exception) {
			null
		} finally {
			runCatching { retriever.release() }
		}
	}

	private fun scaleDown(src: Bitmap, maxPx: Int): Bitmap {
		val largest = maxOf(src.width, src.height)
		if (largest <= maxPx) return src
		val ratio = maxPx.toFloat() / largest.toFloat()
		val w = maxOf(1, (src.width * ratio).toInt())
		val h = maxOf(1, (src.height * ratio).toInt())
		return Bitmap.createScaledBitmap(src, w, h, true)
	}
}
