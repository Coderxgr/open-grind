package org.opengrind.push

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NotificationPrivacyPolicyTest {
	private val strings = NotificationPrivacyStrings(
		appLabel = "Open Grind",
		genericMessageBody = "New message",
		genericTapBody = "New tap",
		hiddenMessageTitle = "Open Grind",
		hiddenMessageBody = "You have a new message.",
	)

	private val message = PushDecision.Notify(
		kind = PushKind.Message,
		groupKey = "conv-1",
		dedupeKey = "msg-1",
		senderId = "sender-7",
		title = "Alex",
		body = "Meet me at 9?",
		timestamp = 1_700_000_000_000L,
		deeplink = "grindr://conversation?id=conv-1",
	)

	private val tap = PushDecision.Notify(
		kind = PushKind.Tap,
		groupKey = "tap-99",
		dedupeKey = "tap-1",
		senderId = "sender-9",
		title = "Jordan",
		body = "Jordan tapped you",
		timestamp = 1_700_000_000_000L,
		deeplink = "grindr://taps-inbox",
	)

	@Test
	fun missingStoredValueDefaultsFullAndCorruptFailsClosedToPrivate() {
		assertEquals(NotificationPrivacyMode.Full, NotificationPrivacyMode.fromStored(false, null))
		assertEquals(NotificationPrivacyMode.Private, NotificationPrivacyMode.fromStored(true, "corrupt"))
		assertEquals(NotificationPrivacyMode.HideContent, NotificationPrivacyMode.fromStored(true, "hide-content"))
		assertEquals(NotificationPrivacyMode.Private, NotificationPrivacyMode.fromStored(true, "private"))
	}

	@Test
	fun appLockAndLockedChatEnforceStrongestPolicy() {
		assertEquals(
			NotificationPrivacyMode.Private,
			NotificationPrivacyPolicy.effectiveMode(NotificationPrivacyMode.Full, appLocked = true),
		)
		assertEquals(
			NotificationPrivacyMode.Private,
			NotificationPrivacyPolicy.effectiveMode(NotificationPrivacyMode.HideContent, lockedChat = true),
		)
		assertEquals(
			NotificationPrivacyMode.HideContent,
			NotificationPrivacyPolicy.effectiveMode(NotificationPrivacyMode.HideContent, appLocked = false),
		)
	}

	@Test
	fun fullHideContentAndPrivateRedactAppropriately() {
		val full = NotificationPrivacyPolicy.redact(message, NotificationPrivacyMode.Full, strings)
		assertEquals("Alex", full.title)
		assertEquals("Meet me at 9?", full.body)
		assertTrue(full.includeSenderMetadata)
		assertTrue(full.useMessagingStyle)
		assertTrue(full.lockScreenVisibilityPrivate)

		val hideContent = NotificationPrivacyPolicy.redact(message, NotificationPrivacyMode.HideContent, strings)
		assertEquals("Alex", hideContent.title)
		assertEquals("New message", hideContent.body)
		assertFalse(hideContent.body.contains("Meet me"))
		assertTrue(hideContent.includeSenderMetadata)
		assertFalse(hideContent.includeDirectActions)
		assertFalse(hideContent.useMessagingStyle)

		val hideTap = NotificationPrivacyPolicy.redact(tap, NotificationPrivacyMode.HideContent, strings)
		assertEquals("Jordan", hideTap.title)
		assertEquals("New tap", hideTap.body)

		val priv = NotificationPrivacyPolicy.redact(message, NotificationPrivacyMode.Private, strings)
		assertEquals("Open Grind", priv.title)
		assertEquals("You have a new message.", priv.body)
		assertFalse(priv.includeSenderMetadata)
		assertFalse(priv.includeConversationMetadata)
		assertFalse(priv.includeDirectActions)
		assertFalse(priv.useMessagingStyle)
		assertTrue(priv.lockScreenVisibilityPrivate)
	}
}
