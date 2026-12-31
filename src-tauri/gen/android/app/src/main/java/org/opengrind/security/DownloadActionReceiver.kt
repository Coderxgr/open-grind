package org.opengrind.security

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Non-exported internal receiver forwarding privacy-safe download notification
 * actions (Pause All / Resume All) to the active WebView/Rust coordinator.
 * Actions are ignored while the app is locked.
 */
class DownloadActionReceiver : BroadcastReceiver() {
	override fun onReceive(context: Context, intent: Intent?) {
		val action = intent?.action ?: return
		if (SecurityController.isAppLocked(context)) {
			return
		}
		when (action) {
			ACTION_PAUSE_ALL ->
				SecurityController.onSecurityEvent?.invoke("download-action:pause-all")
			ACTION_RESUME_ALL ->
				SecurityController.onSecurityEvent?.invoke("download-action:resume-all")
		}
	}

	companion object {
		const val ACTION_PAUSE_ALL = "org.opengrind.security.DOWNLOAD_PAUSE_ALL"
		const val ACTION_RESUME_ALL = "org.opengrind.security.DOWNLOAD_RESUME_ALL"
	}
}
