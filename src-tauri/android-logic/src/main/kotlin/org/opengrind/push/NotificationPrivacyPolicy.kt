package org.opengrind.push

enum class NotificationPrivacyMode(val wire: String) {
	Full("full"),
	HideContent("hide-content"),
	Private("private");

	companion object {
		fun fromWire(value: String?): NotificationPrivacyMode? =
			entries.firstOrNull { it.wire == value }

		/**
		 * Missing key on a fresh install uses [Full] per Phase 01 defaults.
		 * Unrecognized/corrupt stored values fail closed to [Private].
		 */
		fun fromStored(present: Boolean, rawValue: String?): NotificationPrivacyMode {
			if (!present) return Full
			return fromWire(rawValue) ?: Private
		}

		fun mostRestrictive(a: NotificationPrivacyMode, b: NotificationPrivacyMode): NotificationPrivacyMode =
			if (a.ordinal >= b.ordinal) a else b
	}
}

data class NotificationPrivacyStrings(
	val appLabel: String,
	val genericMessageBody: String,
	val genericTapBody: String,
	val hiddenMessageTitle: String,
	val hiddenMessageBody: String,
)

data class RedactedNotification(
	val mode: NotificationPrivacyMode,
	val title: String,
	val body: String,
	val includeSenderMetadata: Boolean,
	val includeConversationMetadata: Boolean,
	val includeDirectActions: Boolean,
	val useMessagingStyle: Boolean,
	val lockScreenVisibilityPrivate: Boolean,
)

object NotificationPrivacyPolicy {
	fun effectiveMode(
		stored: NotificationPrivacyMode,
		appLocked: Boolean = false,
		lockedChat: Boolean = false,
	): NotificationPrivacyMode {
		var effective = stored
		if (appLocked || lockedChat) {
			effective = NotificationPrivacyMode.mostRestrictive(
				effective,
				NotificationPrivacyMode.Private,
			)
		}
		return effective
	}

	fun redact(
		decision: PushDecision.Notify,
		mode: NotificationPrivacyMode,
		strings: NotificationPrivacyStrings,
	): RedactedNotification = when (mode) {
		NotificationPrivacyMode.Full -> RedactedNotification(
			mode = mode,
			title = decision.title,
			body = decision.body,
			includeSenderMetadata = true,
			includeConversationMetadata = true,
			includeDirectActions = true,
			useMessagingStyle = decision.kind == PushKind.Message,
			lockScreenVisibilityPrivate = true,
		)
		NotificationPrivacyMode.HideContent -> RedactedNotification(
			mode = mode,
			title = decision.title,
			body = when (decision.kind) {
				PushKind.Message -> strings.genericMessageBody
				PushKind.Tap -> strings.genericTapBody
			},
			includeSenderMetadata = true,
			includeConversationMetadata = true,
			includeDirectActions = false,
			useMessagingStyle = false,
			lockScreenVisibilityPrivate = true,
		)
		NotificationPrivacyMode.Private -> RedactedNotification(
			mode = mode,
			title = strings.hiddenMessageTitle.ifBlank { strings.appLabel },
			body = strings.hiddenMessageBody,
			includeSenderMetadata = false,
			includeConversationMetadata = false,
			includeDirectActions = false,
			useMessagingStyle = false,
			lockScreenVisibilityPrivate = true,
		)
	}
}
