<script lang="ts">
	import { afterNavigate } from "$app/navigation";
	import { page } from "$app/state";
	import { onDestroy, tick, untrack } from "svelte";

	import { getSharedAlbumsState } from "#lib/albums/shared-albums-state.svelte.ts";
	import { getConversations } from "#lib/chat/conversations-context.svelte.ts";
	import { InboxPhase02Controller } from "#lib/chat/phase02/inbox-controller.svelte.ts";
	import {
		isLockedGateState,
		lockedChatsStore,
	} from "#lib/chat/phase02/locked-chats.svelte.ts";
	import ApiErrorDisplay from "#lib/components/feedback/ApiErrorDisplay.svelte";
	import DataRefreshControl from "#lib/components/feedback/DataRefreshControl.svelte";
	import { escapeMeansBack } from "#lib/components/navigation/escape-back.ts";
	import ScrollToTopButton from "#lib/components/shared/ScrollToTopButton.svelte";
	import { Button } from "#lib/components/ui/button/index.ts";
	import Skeleton from "#lib/components/ui/skeleton/skeleton.svelte";
	import { t } from "#lib/i18n/index.ts";
	import { dismissOnBackGesture } from "#lib/platform/back-gesture-event.svelte.ts";
	import { focusIsLost } from "#lib/platform/reveal-keyboard-focus.ts";
	import { onPanicActivated } from "#lib/security/security.svelte.ts";
	import { below } from "#lib/util/breakpoints.svelte.ts";
	import { leaveDeletedPages } from "#lib/util/deleted-pages.ts";
	import {
		RovingFocusState,
		type RovingKey,
	} from "#lib/util/roving-focus-state.svelte.ts";
	import { restoreScrollOnce } from "#lib/util/scroll-restore.svelte.ts";
	import { SelectionSet } from "#lib/util/selection.svelte.ts";
	import type { ConversationsState } from "#lib/chat/conversations-state.svelte.ts";
	import {
		compensateScrollPadding,
		CONVERSATION_LINK,
		rowOf as findRow,
		rowCells,
	} from "./conversations-list-helpers.ts";
	import ConversationsPagingTail from "./ConversationsPagingTail.svelte";
	import ConversationsSelectionBar from "./ConversationsSelectionBar.svelte";
	import DeleteConversationsDialog from "./DeleteConversationsDialog.svelte";
	import ConversationsFilters from "./filters/ConversationsFilters.svelte";
	import InboxAlbumsGrid from "./InboxAlbumsGrid.svelte";
	import InboxViewTabs from "./InboxViewTabs.svelte";
	import LazyConversation from "./LazyConversation.svelte";
	import LockedChatsGate from "./LockedChatsGate.svelte";
	import { MountQueue } from "./mount-queue";

	let {
		covered = false,
		filtersLocked = false,
		class: className,
	}: {
		covered?: boolean;
		filtersLocked?: boolean;
		class?: import("svelte/elements").ClassValue;
	} = $props();

	const EAGER_COUNT = 10;

	const conversations: ConversationsState = getConversations();
	const mobile = below("split");
	const mountQueue = new MountQueue();
	const phase02 = new InboxPhase02Controller();
	const sharedAlbumsState = $derived(
		typeof conversations.ourProfileId === "number"
			? getSharedAlbumsState(conversations.ourProfileId)
			: null,
	);
	const activeInboxSection = $derived(
		sharedAlbumsState?.activeInboxSection ?? phase02.activeSection,
	);
	function setInboxSection(section: "messages" | "albums") {
		phase02.activeSection = section;
		if (sharedAlbumsState) sharedAlbumsState.activeInboxSection = section;
		exitSelection();
	}

	$effect(() => {
		const rawPid = conversations.ourProfileId;
		if (rawPid === undefined || rawPid === null) return;
		return untrack(() => phase02.loadAccount(String(rawPid)));
	});

	const stopPanicListener = onPanicActivated(() =>
		phase02.onPanic(() => {
			selection.clear();
			selecting = false;
		}),
	);

	onDestroy(() => {
		stopPanicListener();
		phase02.destroy();
		mountQueue.destroy();
	});

	const displayedEntries = $derived(
		phase02.filterEntries(conversations.entries),
	);
	const isLockedView = $derived(phase02.activeView === "locked");
	const lockedViewState = $derived(
		isLockedView
			? lockedChatsStore.viewState({
					entryCount: displayedEntries.length,
					loading: conversations.loading,
					error: Boolean(conversations.error),
				})
			: null,
	);
	const isLockedGateActive = $derived(isLockedGateState(lockedViewState));

	$effect(() => {
		if (!covered) conversations.noteListViewed();
	});

	let container: HTMLDivElement | null = $state(null);

	restoreScrollOnce({ container: () => container, state: conversations });

	const roving = new RovingFocusState({
		keys: () =>
			conversations.entries.map((entry) => entry.data.conversationId),
		orientation: "vertical",
		cells: rowCells,
		primaryCell: (cells) =>
			cells.find((cell) => cell.matches(CONVERSATION_LINK)) ?? cells[0]!,
		restingKey: () => page.params.conversationId ?? null,
	});
	let rows: HTMLDivElement | null = $state(null);

	const rowOf = (conversationId: RovingKey) => findRow(rows, conversationId);

	function focusConversationLink(conversationId: RovingKey) {
		const row = rowOf(conversationId);
		const link =
			row &&
			rowCells(row).find((cell) => cell.matches(CONVERSATION_LINK));
		if (link) link.focus();
		else void roving.focus({ key: conversationId });
	}

	const selection = new SelectionSet<string>();
	let selecting = $state(false);
	let deleteDialogOpen = $state(false);
	let deleteIds: string[] = $state([]);
	let neighborAfterLeavingDeleted: string | null = null;

	afterNavigate(({ to }) => {
		const conversationId = neighborAfterLeavingDeleted;
		neighborAfterLeavingDeleted = null;
		if (
			conversationId !== null &&
			to?.url.pathname === "/chat" &&
			focusIsLost()
		)
			focusConversationLink(conversationId);
	});

	const compensateScroll = () => compensateScrollPadding(() => container);

	const selectedEntries = $derived(
		conversations.entries.filter((entry) =>
			selection.has(entry.data.conversationId),
		),
	);
	const allPinned = $derived(
		selectedEntries.length > 0 &&
			selectedEntries.every((entry) => entry.data.pinned),
	);
	const allMuted = $derived(
		selectedEntries.length > 0 &&
			selectedEntries.every((entry) => entry.data.muted),
	);

	async function enterSelection(conversationId: string) {
		const focused = document.activeElement;
		const byKeyboard =
			focused?.matches(":focus-visible") === true &&
			rowOf(conversationId)?.contains(focused) === true;
		if (!selecting) {
			selecting = true;
			void compensateScroll();
		}
		selection.add(conversationId);
		if (!byKeyboard) return;
		await tick();
		void roving.focus({ key: conversationId });
	}

	function exitSelection() {
		if (selecting) {
			selecting = false;
			void compensateScroll();
		}
		selection.clear();
	}

	$effect(() => {
		if (selecting && (!mobile.current || covered || selection.size === 0)) {
			exitSelection();
		}
	});

	$effect(() => {
		if (!selecting) return;
		const known = new Set(
			conversations.entries.map((entry) => entry.data.conversationId),
		);
		for (const conversationId of selection.values()) {
			if (!known.has(conversationId)) selection.delete(conversationId);
		}
	});

	async function exitSelectionKeepingFocus({
		byKeyboard = document.activeElement?.matches(":focus-visible") === true,
		alongside,
	}: {
		byKeyboard?: boolean;
		alongside?: (conversationIds: string[]) => void;
	} = {}) {
		const conversationId = roving.activeKey;
		const conversationIds = selection.values();
		exitSelection();
		alongside?.(conversationIds);
		if (conversationId === null || !byKeyboard) return;
		await tick();
		if (roving.focusWithin || focusIsLost())
			focusConversationLink(conversationId);
	}

	function exitSelectionOnEscape(event: KeyboardEvent) {
		if (event.key !== "Escape" || !selecting || !escapeMeansBack(event))
			return;
		event.preventDefault();
		void exitSelectionKeepingFocus({ byKeyboard: true });
	}

	dismissOnBackGesture({
		active: () => selecting,
		dismiss: exitSelection,
		layer: "screen",
	});

	const allSelected = $derived(
		phase02.areAllSelected(displayedEntries, selection),
	);

	function pinSelected() {
		const pinned = !allPinned;
		void exitSelectionKeepingFocus({
			alongside: (conversationIds) =>
				void conversations.setPinned({ conversationIds, pinned }),
		});
	}

	function muteSelected() {
		const muted = !allMuted;
		void exitSelectionKeepingFocus({
			alongside: (conversationIds) =>
				void conversations.setMuted({ conversationIds, muted }),
		});
	}

	function requestDelete(conversationIds: string[]) {
		deleteIds = conversationIds;
		deleteDialogOpen = true;
	}

	async function confirmDelete() {
		const confirmedFrom = document.activeElement;
		const byKeyboard = confirmedFrom?.matches(":focus-visible") === true;
		const leavesOpenConversation = deleteIds.some(
			(id) => id === page.params.conversationId,
		);
		exitSelection();
		leaveDeletedPages({
			pathnames: deleteIds.map((id) => `/chat/${id}`),
			parent: "/chat",
		});
		const keys = conversations.entries.map(
			(entry) => entry.data.conversationId,
		);
		const conversationIds = deleteIds.filter((id) => keys.includes(id));
		if (conversationIds.length === 0) return;
		const firstDeleted = keys.findIndex((id) =>
			conversationIds.includes(id),
		);
		void conversations.deleteConversations(conversationIds);
		if (!byKeyboard) return;
		await tick();
		const neighbor = conversations.entries.at(
			Math.min(firstDeleted, conversations.entries.length - 1),
		)?.data.conversationId;
		if (neighbor === undefined) return;
		if (leavesOpenConversation) neighborAfterLeavingDeleted = neighbor;
		else if (document.activeElement === confirmedFrom || focusIsLost())
			focusConversationLink(neighbor);
	}
</script>

<svelte:window onkeydown={exitSelectionOnEscape} />

{#if selecting}
	<ConversationsSelectionBar
		count={selection.size}
		{allPinned}
		{allMuted}
		{allSelected}
		inArchiveView={phase02.activeView === "archived"}
		onSelectAll={() => phase02.toggleSelectAll(displayedEntries, selection)}
		onArchive={() => {
			const ids = selection.values();
			exitSelection();
			void phase02.archiveOrUnarchive(ids);
		}}
		onMarkRead={() => {
			const ids = selection.values();
			exitSelection();
			void phase02.runMarkReadBatch(ids, (id) =>
				conversations.markRead(id),
			);
		}}
		onPin={pinSelected}
		onMute={muteSelected}
		onDelete={() => requestDelete(selection.values())}
		onClose={() => void exitSelectionKeepingFocus()}
	/>
{/if}
<DeleteConversationsDialog
	bind:open={deleteDialogOpen}
	count={deleteIds.length}
	onConfirm={() => void confirmDelete()}
/>

<div class="flex h-full w-full min-w-list-rail flex-col">
	<div class="relative flex min-h-0 flex-1 flex-col">
		<ConversationsFilters
			filters={conversations.filters}
			onchange={(values) => conversations.setFilters(values)}
			hidden={selecting || activeInboxSection === "albums"}
			locked={filtersLocked}
		/>
		{#if activeInboxSection === "messages" && !isLockedGateActive && !conversations.loading && (conversations.entries.length > 0 || !conversations.error)}
			<DataRefreshControl
				container={covered ? null : container}
				updating={conversations.refreshing}
				failed={conversations.refreshFailed}
				position="top"
				onrefresh={() => void conversations.refresh()}
			/>
		{/if}
		<div
			bind:this={container}
			data-slot="conversations-scroller"
			class={[
				"flex min-h-0 flex-1 scroll-pb-nav-clear-above-safe-area flex-col gap-1 overflow-auto overscroll-contain px-4",
				{
					"scroll-pt-header-clear-15 pt-header-clear-15":
						!selecting && activeInboxSection === "messages",
					"pt-safe": activeInboxSection === "albums",
					"scroll-pt-[calc(var(--selection-bar-height)+var(--bar-content-gap))] pt-[calc(var(--selection-bar-height)+var(--bar-content-gap))]":
						selecting,
				},
				className,
			]}
			onscroll={() => {
				if (activeInboxSection === "messages") {
					conversations.scrollY = container?.scrollTop ?? 0;
				}
			}}
		>
			{#if activeInboxSection === "albums"}
				<div
					class="min-h-overscrollable flex flex-col gap-2 pb-nav-clear"
				>
					<InboxViewTabs
						activeSection={activeInboxSection}
						onChangeSection={setInboxSection}
						activeView={phase02.activeView}
						onChangeView={(view) => {
							phase02.activeView = view;
							exitSelection();
						}}
					/>
					<InboxAlbumsGrid
						ourProfileId={conversations.ourProfileId}
					/>
				</div>
			{:else if conversations.loading}
				{#each Array(8)}
					<Skeleton class="h-24.5 w-full shrink-0" />
				{/each}
			{:else if conversations.error && conversations.entries.length === 0}
				<div class="flex flex-1">
					<ApiErrorDisplay
						error={conversations.error}
						onRetry={() => conversations.retry()}
						class="m-auto"
					/>
				</div>
			{:else}
				<div
					data-refresh-content
					class="min-h-overscrollable flex shrink-0 flex-col gap-1 pb-nav-clear"
				>
					{#if !selecting}
						<InboxViewTabs
							activeSection={activeInboxSection}
							onChangeSection={setInboxSection}
							activeView={phase02.activeView}
							onChangeView={(view) => {
								phase02.activeView = view;
								exitSelection();
							}}
							onEnterSelectMode={() => {
								const first =
									phase02.eligibleIds(displayedEntries)[0];
								if (!first) return;
								selecting = true;
								selection.add(first);
							}}
						/>
					{/if}
					{#if phase02.batchProgress}
						<div
							role="status"
							class="flex items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2 text-xs"
						>
							<span>
								{t("chat.inboxViews.batchProgress", {
									completed: String(
										phase02.batchProgress.completed,
									),
									total: String(phase02.batchProgress.total),
								})}
							</span>
							<Button
								type="button"
								size="sm"
								variant="ghost"
								class="h-7 text-xs"
								onclick={() => phase02.cancelBatch()}
							>
								{t("chat.inboxViews.batchCancel")}
							</Button>
						</div>
					{:else if phase02.batchSummary}
						<div
							role="status"
							class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2 text-xs"
						>
							<span>
								{t("chat.inboxViews.batchSummary", {
									total: String(phase02.batchSummary.total),
									succeeded: String(
										phase02.batchSummary.succeeded,
									),
									failed: String(phase02.batchSummary.failed),
								})}
							</span>
							<div class="flex gap-1">
								{#if phase02.batchSummary.failedItems.length > 0}
									<Button
										type="button"
										size="sm"
										variant="secondary"
										class="h-7 text-xs"
										onclick={() =>
											void phase02.runMarkReadBatch(
												phase02.batchSummary!
													.failedItems,
												(id) =>
													conversations.markRead(id),
											)}
									>
										{t("chat.inboxViews.batchRetryFailed")}
									</Button>
								{/if}
								<Button
									type="button"
									size="sm"
									variant="ghost"
									class="h-7 text-xs"
									onclick={() => phase02.dismissSummary()}
								>
									{t("chat.inboxViews.batchDismiss")}
								</Button>
							</div>
						</div>
					{/if}
					{#if lockedViewState === "INITIALIZING"}
						<div
							data-slot="locked-chats-initializing"
							role="status"
							class="mx-auto my-12 flex w-full max-w-xs flex-col items-center gap-3 px-4 py-6 text-center"
						>
							<p class="text-sm text-muted-foreground">
								{t("chat.inboxViews.lockedAuthHeading")}
							</p>
						</div>
					{:else if isLockedGateActive}
						<LockedChatsGate />
					{:else if lockedViewState === "AUTHENTICATED_EMPTY"}
						<div
							data-slot="locked-chats-empty"
							class="flex flex-col items-center gap-1 py-12 text-center"
						>
							<p class="text-sm font-medium">
								{t("chat.inboxViews.lockedEmptyTitle")}
							</p>
							<p class="text-xs text-muted-foreground">
								{t("chat.inboxViews.lockedEmptyDescription")}
							</p>
						</div>
					{:else if displayedEntries.length === 0 && phase02.activeView === "archived"}
						<div
							class="flex flex-col items-center gap-1 py-12 text-center"
						>
							<p class="text-sm font-medium">
								{t("chat.inboxViews.archivedEmptyTitle")}
							</p>
							<p class="text-xs text-muted-foreground">
								{t("chat.inboxViews.archivedEmptyDescription")}
							</p>
						</div>
					{/if}
					{#if !isLockedGateActive}
						<div
							bind:this={rows}
							role="grid"
							aria-label={t("shell.navBar.tabs.inbox")}
							aria-rowcount={conversations.nextPage === null
								? undefined
								: -1}
							class="flex flex-col gap-1 empty:hidden"
							{@attach roving.container}
						>
							{#each displayedEntries as conversation, i (conversation.data.conversationId)}
								{@const conversationId =
									conversation.data.conversationId}
								<div
									data-slot="conversation-row"
									data-conversation-id={conversationId}
									{@attach roving.item(conversationId)}
								>
									<LazyConversation
										{conversation}
										eager={i < EAGER_COUNT}
										queue={mountQueue}
										selection={selecting ? selection : null}
										onEnterSelection={mobile.current &&
										phase02.activeView !== "locked"
											? () =>
													void enterSelection(
														conversationId,
													)
											: undefined}
										onRequestDelete={() =>
											requestDelete([conversationId])}
									/>
								</div>
							{/each}
						</div>
						{#if !isLockedView}
							<ConversationsPagingTail
								paging={conversations.paging}
								hasMore={conversations.nextPage !== null}
								listEmpty={conversations.entries.length === 0}
								filtered={conversations.filters.filtered}
								refreshing={conversations.refreshing}
								suppressAutoSkeleton={conversations.suppressAutoPagingSkeleton}
							/>
						{/if}
					{/if}
				</div>
			{/if}
		</div>
		<ScrollToTopButton
			{container}
			class="bottom-(--nav-clear)"
			onjump={({ keyboardFocused }) => {
				if (keyboardFocused) void roving.focusFirst();
			}}
		/>
	</div>
</div>
