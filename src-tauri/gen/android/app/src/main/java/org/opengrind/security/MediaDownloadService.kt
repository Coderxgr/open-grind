package org.opengrind.security

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import org.opengrind.AppActivity
import org.opengrind.R
import org.opengrind.push.NotificationPrivacyMode
import org.opengrind.push.PushNotifier

/**
 * Platform-compliant foreground service keeping user-initiated media downloads
 * alive while active. Stops immediately when active count reaches 0 (paused or
 * idle jobs never keep the service or wake lock alive).
 *
 * Privacy: notifications NEVER expose filenames, thumbnails, sender names,
 * profile IDs, conversation IDs, or media URLs.
 */
class MediaDownloadService : Service() {
	private var wakeLock: PowerManager.WakeLock? = null
	private var foregroundStartId: Int? = null

	override fun onBind(intent: Intent?): IBinder? = null

	override fun onStartCommand(
		intent: Intent?,
		flags: Int,
		startId: Int,
	): Int {
		val active = intent?.getIntExtra(EXTRA_ACTIVE, 0) ?: latestActive
		val paused = intent?.getIntExtra(EXTRA_PAUSED, 0) ?: latestPaused
		val queued = intent?.getIntExtra(EXTRA_QUEUED, 0) ?: latestQueued
		val speedBps = intent?.getLongExtra(EXTRA_SPEED_BPS, 0L) ?: latestSpeedBps

		latestActive = active
		latestPaused = paused
		latestQueued = queued
		latestSpeedBps = speedBps

		if (active <= 0) {
			releaseWakeLock()
			ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
			stopIfLatest(startId)
			return START_NOT_STICKY
		}

		ensureChannel(this)
		val notification = buildNotification(this, active, paused, queued, speedBps)
		val started = runCatching {
			ServiceCompat.startForeground(
				this,
				NOTIFICATION_ID,
				notification,
				if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
					ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
				} else {
					0
				},
			)
		}.isSuccess
		if (!started) {
			releaseWakeLock()
			stopIfLatest(startId)
			return START_NOT_STICKY
		}
		foregroundStartId = startId
		acquireWakeLock()
		return START_NOT_STICKY
	}

	override fun onTimeout(
		startId: Int,
		fgsType: Int,
	) {
		releaseWakeLock()
		foregroundStartId = null
		SecurityController.onSecurityEvent?.invoke("download-service:timeout")
		stopSelf()
	}

	override fun onDestroy() {
		releaseWakeLock()
		foregroundStartId = null
		running = false
		super.onDestroy()
	}

	private fun stopIfLatest(startId: Int) {
		if (stopSelfResult(startId)) {
			foregroundStartId = null
			running = false
		}
	}

	private fun acquireWakeLock() {
		if (wakeLock?.isHeld == true) return
		val power = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
		wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, WAKE_LOCK_TAG).apply {
			setReferenceCounted(false)
			acquire(WAKE_LOCK_TIMEOUT_MS)
		}
	}

	private fun releaseWakeLock() {
		wakeLock?.let {
			if (it.isHeld) runCatching { it.release() }
		}
		wakeLock = null
	}

	companion object {
		private const val CHANNEL_ID = "org.opengrind.downloads"
		private const val NOTIFICATION_ID = 7401
		private const val WAKE_LOCK_TAG = "opengrind:media-downloads"
		private const val WAKE_LOCK_TIMEOUT_MS = 20L * 60L * 1000L
		private const val MIN_NOTIFY_INTERVAL_MS = 450L

		private const val EXTRA_ACTIVE = "active"
		private const val EXTRA_PAUSED = "paused"
		private const val EXTRA_QUEUED = "queued"
		private const val EXTRA_SPEED_BPS = "speed_bps"

		@Volatile private var running = false
		@Volatile private var lastUpdateMs = 0L
		@Volatile private var latestActive = 0
		@Volatile private var latestPaused = 0
		@Volatile private var latestQueued = 0
		@Volatile private var latestSpeedBps = 0L

		fun sync(
			context: Context,
			activeCount: Int,
			pausedCount: Int,
			queuedCount: Int,
			speedBps: Long,
			enabled: Boolean,
		) {
			val safeActive = activeCount.coerceAtLeast(0)
			val safePaused = pausedCount.coerceAtLeast(0)
			val safeQueued = queuedCount.coerceAtLeast(0)
			val safeSpeed = speedBps.coerceAtLeast(0L)

			if (safeActive == 0 || !enabled) {
				if (running) {
					running = false
					lastUpdateMs = 0L
					runCatching {
						context.stopService(Intent(context, MediaDownloadService::class.java))
					}
				}
				val manager = context.getSystemService(NotificationManager::class.java)
				if (!enabled) {
					manager?.cancel(NOTIFICATION_ID)
				} else if (safePaused > 0 && PushNotifier.notificationsPermitted(context)) {
					ensureChannel(context)
					manager?.notify(
						NOTIFICATION_ID,
						buildNotification(context, 0, safePaused, safeQueued, 0L),
					)
				} else {
					manager?.cancel(NOTIFICATION_ID)
				}
				return
			}

			if (!PushNotifier.notificationsPermitted(context)) {
				return
			}

			val now = SystemClock.elapsedRealtime()
			if (running && now - lastUpdateMs < MIN_NOTIFY_INTERVAL_MS) {
				return
			}
			lastUpdateMs = now
			latestActive = safeActive
			latestPaused = safePaused
			latestQueued = safeQueued
			latestSpeedBps = safeSpeed

			val intent = Intent(context, MediaDownloadService::class.java).apply {
				putExtra(EXTRA_ACTIVE, safeActive)
				putExtra(EXTRA_PAUSED, safePaused)
				putExtra(EXTRA_QUEUED, safeQueued)
				putExtra(EXTRA_SPEED_BPS, safeSpeed)
			}
			if (running) {
				ensureChannel(context)
				val manager = context.getSystemService(NotificationManager::class.java)
				manager?.notify(
					NOTIFICATION_ID,
					buildNotification(context, safeActive, safePaused, safeQueued, safeSpeed),
				)
			} else {
				running = true
				val started = runCatching {
					ContextCompat.startForegroundService(context, intent)
				}.isSuccess
				if (!started) {
					running = false
				}
			}
		}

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

		private fun formatSpeed(bps: Long): String = when {
			bps <= 0L -> ""
			bps < 1024L -> "${bps} B/s"
			bps < 1024L * 1024L -> "${bps / 1024L} KB/s"
			else -> String.format("%.1f MB/s", bps / (1024.0 * 1024.0))
		}

		private fun openManagerIntent(context: Context): PendingIntent {
			val intent = Intent(context, AppActivity::class.java).apply {
				flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
				putExtra(PushNotifier.EXTRA_DEEPLINK, "/settings/app/downloads")
			}
			return PendingIntent.getActivity(
				context,
				NOTIFICATION_ID,
				intent,
				PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
			)
		}

		private fun actionIntent(context: Context, action: String, reqCode: Int): PendingIntent {
			val intent = Intent(context, DownloadActionReceiver::class.java).apply {
				this.action = action
			}
			return PendingIntent.getBroadcast(
				context,
				reqCode,
				intent,
				PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
			)
		}

		private fun buildNotification(
			context: Context,
			active: Int,
			paused: Int,
			queued: Int,
			speedBps: Long,
		): Notification {
			val locked = SecurityController.isAppLocked(context)
			val privateMode = SecurityStore.notificationPrivacyMode(context) == NotificationPrivacyMode.Private
			val redact = locked || privateMode

			val title = when {
				redact -> "Open Grind"
				active > 0 -> "$active download${if (active == 1) "" else "s"} in progress"
				else -> "$paused download${if (paused == 1) "" else "s"} paused"
			}
			val speedText = if (!redact) formatSpeed(speedBps) else ""
			val text = when {
				redact && active > 0 -> "Download in progress"
				redact -> "Download paused"
				active > 0 -> {
					val parts = mutableListOf<String>()
					if (queued > 0) parts.add("$queued queued")
					if (speedText.isNotEmpty()) parts.add(speedText)
					if (parts.isEmpty()) "Open Grind" else parts.joinToString(" · ")
				}
				else -> "Tap to resume in Download Manager"
			}

			val publicNotif = NotificationCompat.Builder(context, CHANNEL_ID)
				.setSmallIcon(R.drawable.ic_notification)
				.setContentTitle("Open Grind")
				.setContentText(if (active > 0) "Download in progress" else "Download update")
				.setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
				.build()

			val builder = NotificationCompat.Builder(context, CHANNEL_ID)
				.setSmallIcon(R.drawable.ic_notification)
				.setContentTitle(title)
				.setContentText(text)
				.setContentIntent(openManagerIntent(context))
				.setOnlyAlertOnce(true)
				.setSilent(true)
				.setOngoing(active > 0)
				.setAutoCancel(active == 0)
				.setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
				.setPublicVersion(publicNotif)
				.setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_DEFERRED)

			if (active > 0) {
				builder.setProgress(0, 0, true)
				if (!locked) {
					builder.addAction(
						0,
						"Pause All",
						actionIntent(context, DownloadActionReceiver.ACTION_PAUSE_ALL, 7410),
					)
				}
			} else if (paused > 0 && !locked) {
				builder.addAction(
					0,
					"Resume All",
					actionIntent(context, DownloadActionReceiver.ACTION_RESUME_ALL, 7411),
				)
			}

			return builder.build()
		}
	}
}
