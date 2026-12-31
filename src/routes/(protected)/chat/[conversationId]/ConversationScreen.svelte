<script lang="ts">
	import { untrack } from "svelte";

	import {
		isConversationBlockedByProfile,
		resolvePostBlockDestination,
	} from "#lib/chat/block-invalidation.ts";
	import { getConversations } from "#lib/chat/conversations-context.svelte.ts";
	import { lockedChatsStore } from "#lib/chat/phase02/locked-chats.svelte.ts";
	import { childSafetyReportShown } from "#lib/components/report/child-safety.ts";
	import ChildSafetyReportButton from "#lib/components/report/ChildSafetyReportButton.svelte";
	import ReportSheet from "#lib/components/report/ReportSheet.svelte";
	import PageTitle from "#lib/components/shared/PageTitle.svelte";
	import { Button } from "#lib/components/ui/button/index.ts";
	import * as Card from "#lib/components/ui/card/index.ts";
	import { t } from "#lib/i18n/index.ts";
	import { dismissOnBackGesture } from "#lib/platform/back-gesture-event.svelte.ts";
	import { setScreenLeaving } from "#lib/platform/back-gesture-event.svelte.ts";
	import { followSoftKeyboard } from "#lib/platform/keyboard-follow.ts";
	import { earlierPathnames, returnTo } from "#lib/util/history.ts";
	import type { MessageDraft } from "#lib/model/messaging/messages.ts";
	import LockedChatsGate from "../LockedChatsGate.svelte";
	import ChatNavBar from "./conversation-nav-bar/ConversationNavBar.svelte";
	import {
		ConversationState,
		setConversationState,
	} from "./conversation-state.svelte";
	import InChatSearchBar from "./InChatSearchBar.svelte";
	import MessageComposer from "./message-composer/MessageComposer.svelte";
	import ConversationMessages from "./messages/ConversationMessages.svelte";
	import ReceivedMediaSheet from "./received-media/ReceivedMediaSheet.svelte";

	let {
		conversationId,
		ourProfileId,
		leaving = false,
	}: {
		conversationId: string;
		ourProfileId: number;
		leaving?: boolean;
	} = $props();

	setScreenLeaving(() => leaving);

	const conversations = getConversations();

	let conversationState = $state(
		untrack(
			() =>
				new ConversationState({
					conversationId,
					ourProfileId,
					conversations,
				}),
		),
	);

	// Synchronous pre-render guard: prevents cached messages, Saved Phrases,
	// composer, search bar, or thumbnails from ever rendering for a blocked chat.
	const isBlockedSync = $derived(
		isConversationBlockedByProfile(conversationId),
	);

	$effect(() => {
		const id = conversationId;
		if (leaving) return;
		if (isConversationBlockedByProfile(id)) {
			returnTo(resolvePostBlockDestination(earlierPathnames()));
		}
	});

	$effect(() => {
		const id = conversationId;
		const profileId = ourProfileId;
		if (leaving) return;

		const state = untrack(() => {
			if (
				id !== conversationState.conversationId ||
				profileId !== conversationState.ourProfileId ||
				conversationState.destroyed
			) {
				const next = new ConversationState({
					conversationId: id,
					ourProfileId: profileId,
					conversations,
				});
				conversationState = next;
				return next;
			}
			return conversationState;
		});

		return () => state.destroy();
	});

	setConversationState(() => conversationState);

	let composerHeight = $state(0);
	let childSafetyReportOpen = $state(false);
	let composer = $state<ReturnType<typeof MessageComposer>>();
	let searchOpen = $state(false);
	let receivedMediaOpen = $state(false);
	let isConversationLocked = $state(false);

	$effect(() => {
		const id = conversationId;
		const profileId = ourProfileId;
		let cancelled = false;
		untrack(() => {
			searchOpen = false;
			receivedMediaOpen = false;
			void lockedChatsStore
				.loadStatus(String(profileId))
				.then(async () => {
					if (cancelled) return;
					const locked = await lockedChatsStore.checkLockedRemote(id);
					if (!cancelled) isConversationLocked = locked;
				});
		});
		return () => {
			cancelled = true;
		};
	});

	const blockedByLock = $derived(
		isConversationLocked && !lockedChatsStore.authorized,
	);

	const searchableMessages = $derived(
		conversationState.messages
			.filter(
				(m): m is typeof m & { type: "Text"; body: { text: string } } =>
					!m.unsent && m.type === "Text",
			)
			.map((m) => ({
				messageId: m.messageId,
				timestamp: m.timestamp,
				text: m.body.text,
			})),
	);

	dismissOnBackGesture({
		active: () => searchOpen,
		dismiss: () => (searchOpen = false),
		layer: "screen",
	});

	dismissOnBackGesture({
		active: () => receivedMediaOpen,
		dismiss: () => (receivedMediaOpen = false),
		layer: "overlay",
	});
</script>

{#if !leaving}
	<PageTitle
		page={blockedByLock
			? t("chat.inboxViews.lockedTitle")
			: conversationState.profile?.name ||
				t("chat.conversation.navBar.a11y.navigation")}
	/>
{/if}
{#if isBlockedSync}
	<Card.Content
		class="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6"
	>
		<p class="text-center text-sm text-muted-foreground">
			{t("chat.conversation.unavailable")}
		</p>
		<Button
			type="button"
			variant="secondary"
			onclick={() =>
				returnTo(resolvePostBlockDestination(earlierPathnames()))}
		>
			{t("shell.backLink.a11y.label")}
		</Button>
	</Card.Content>
{:else}
	<ChatNavBar
		onOpenReceivedMedia={blockedByLock || !conversationState.profile
			? undefined
			: () => (receivedMediaOpen = true)}
		onToggleSearch={blockedByLock
			? undefined
			: () => (searchOpen = !searchOpen)}
	/>
	<Card.Content
		class="relative flex min-h-0 flex-1 flex-col p-0"
		{@attach followSoftKeyboard}
	>
		{#if blockedByLock}
			<LockedChatsGate />
		{:else}
			{#if searchOpen}
				<InChatSearchBar
					messages={searchableMessages}
					hasMore={conversationState.pageKey !== null}
					onLoadOneOlderPage={() => conversationState.loadMore()}
					onClose={() => (searchOpen = false)}
				/>
			{/if}
			{#if childSafetyReportShown() && conversationState.profile}
				{@const profileId = conversationState.profile.profileId}
				<div
					data-slot="child-safety-bar"
					class="absolute inset-x-0 top-(--chat-header-height) z-10 px-4 pt-2"
				>
					<ChildSafetyReportButton
						onclick={() => (childSafetyReportOpen = true)}
					/>
				</div>
				<ReportSheet
					bind:open={childSafetyReportOpen}
					target={{ kind: "message", profileId }}
					initialReason="UNDERAGE"
				/>
			{/if}
			<ConversationMessages
				{composerHeight}
				lockHintShowing={composer?.lockHintShowing() ?? false}
			/>
			<MessageComposer
				bind:this={composer}
				conversationId={conversationState.conversationId}
				onSend={(drafts: MessageDraft[]) =>
					conversationState.send(drafts)}
				disabled={conversationState.loading ||
					conversationState.error !== null}
				replyTo={conversationState.replyTo}
				onCancelReply={() => conversationState.clearReplyTo()}
				{leaving}
				bind:height={composerHeight}
			/>
			<ReceivedMediaSheet
				bind:open={receivedMediaOpen}
				{conversationState}
			/>
		{/if}
	</Card.Content>
{/if}
