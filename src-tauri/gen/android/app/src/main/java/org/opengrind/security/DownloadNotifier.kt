package org.opengrind.security

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import org.opengrind.AppActivity
import org.opengrind.R
import org.opengrind.push.NotificationPrivacyMode
import org.opengrind.push.PushNotifier
import java.util.concurrent.ConcurrentHashMap

object DownloadNotifier {
	private const val CHANNEL_ID = "org.opengrind.downloads"
	private const val GROUP_KEY = "org.opengrind.downloads.group"
	private const val SUMMARY_ID = 7400
	private const val MIN_UPDATE_INTERVAL_MS = 450L

	private val lastPostedAt = ConcurrentHashMap<String, Long>()
	private val activeTasks = ConcurrentHashMap.newKeySet<String>()

	private fun ensureChannel(context: Context) {
		if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
		val manager = context.getSystemService(NotificationManager::class.java) ?: return
		if (manager.getNotificationChannel(CHANNEL_ID) != null) return
		val channel = NotificationChannel(
			CHANNEL_ID,
			"Downloads",
			NotificationManager.IMPORTANCE_LOW,
		).apply {
			description = "Open Grind media download progress"
			setShowBadge(false)
			lockscreenVisibility = Notification.VISIBILITY_PRIVATE
		}
		manager.createNotificationChannel(channel)
	}

	private fun openDownloadsPendingIntent(context: Context): PendingIntent {
		val intent = Intent(context, AppActivity::class.java).apply {
			flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
			putExtra(PushNotifier.EXTRA_DEEPLINK, "/settings/app/downloads")
		}
		val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
		return PendingIntent.getActivity(context, SUMMARY_ID, intent, flags)
	}

	private fun notificationId(taskId: String): Int =
		7500 + (taskId.hashCode() and 0x0FFF)

	fun notifyState(
		context: Context,
		taskId: String,
		state: String,
		received: Long,
		total: Long?,
		enabled: Boolean,
	) {
		val manager = NotificationManagerCompat.from(context)
		if (!enabled || !PushNotifier.notificationsPermitted(context)) {
			if (state == "CANCELLED" || state == "COMPLETED" || state == "FAILED") {
				activeTasks.remove(taskId)
				lastPostedAt.remove(taskId)
				manager.cancel(CHANNEL_ID, notificationId(taskId))
				updateSummary(context, manager)
			}
			return
		}
		ensureChannel(context)
		val id = notificationId(taskId)
		val now = SystemClock.elapsedRealtime()
		val isTerminal = state == "COMPLETED" || state == "FAILED" || state == "CANCELLED"

		if (state == "CANCELLED" || state == "PAUSED" || state == "WAITING_FOR_NETWORK") {
			activeTasks.remove(taskId)
			lastPostedAt.remove(taskId)
			manager.cancel(CHANNEL_ID, id)
			updateSummary(context, manager)
			return
		}

		if (!isTerminal) {
			val prev = lastPostedAt[taskId] ?: 0L
			if (now - prev < MIN_UPDATE_INTERVAL_MS) return
			lastPostedAt[taskId] = now
			activeTasks.add(taskId)
		} else {
			activeTasks.remove(taskId)
			lastPostedAt.remove(taskId)
		}

		// Privacy-safe wording: NEVER include filenames, thumbnails, sender names, or account IDs.
		val privacyMode = SecurityStore.notificationPrivacyMode(context)
		val locked = SecurityController.isAppLocked(context)
		val title = when (state) {
			"COMPLETED" -> "Download complete"
			"FAILED" -> "Download failed"
			"FINALIZING" -> "Saving download…"
			"CONNECTING" -> "Connecting…"
			else -> "Downloading media…"
		}
		val contentText = when {
			locked || privacyMode == NotificationPrivacyMode.Private -> "Open Grind"
			state == "COMPLETED" -> "Saved to Downloads"
			state == "FAILED" -> "Tap to view details"
			total != null && total > 0L -> {
				val pct = ((received * 100L) / total).coerceIn(0L, 100L)
				"$pct%"
			}
			received > 0L -> "In progress"
			else -> "Preparing…"
		}

		val publicNotif = NotificationCompat.Builder(context, CHANNEL_ID)
			.setSmallIcon(R.drawable.ic_notification)
			.setContentTitle("Open Grind")
			.setContentText(if (isTerminal) "Download update" else "Download in progress")
			.setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
			.build()

		val builder = NotificationCompat.Builder(context, CHANNEL_ID)
			.setSmallIcon(R.drawable.ic_notification)
			.setContentTitle(if (locked || privacyMode == NotificationPrivacyMode.Private) "Open Grind" else title)
			.setContentText(contentText)
			.setContentIntent(openDownloadsPendingIntent(context))
			.setGroup(GROUP_KEY)
			.setOnlyAlertOnce(true)
			.setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
			.setPublicVersion(publicNotif)
			.setAutoCancel(isTerminal)
			.setOngoing(!isTerminal)

		if (!isTerminal) {
			if (total != null && total > 0L && state == "DOWNLOADING") {
				val pct = ((received * 100L) / total).coerceIn(0L, 100L).toInt()
				builder.setProgress(100, pct, false)
			} else {
				builder.setProgress(0, 0, true)
			}
		}

		runCatching { manager.notify(CHANNEL_ID, id, builder.build()) }
		updateSummary(context, manager)
	}

	private fun updateSummary(context: Context, manager: NotificationManagerCompat) {
		val count = activeTasks.size
		if (count <= 1) {
			manager.cancel(CHANNEL_ID, SUMMARY_ID)
			return
		}
		val summary = NotificationCompat.Builder(context, CHANNEL_ID)
			.setSmallIcon(R.drawable.ic_notification)
			.setContentTitle("Open Grind")
			.setContentText("$count downloads in progress")
			.setGroup(GROUP_KEY)
			.setGroupSummary(true)
			.setOnlyAlertOnce(true)
			.setContentIntent(openDownloadsPendingIntent(context))
			.setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
			.build()
		runCatching { manager.notify(CHANNEL_ID, SUMMARY_ID, summary) }
	}
}
