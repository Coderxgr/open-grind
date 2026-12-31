<script lang="ts">
	import ArrowClockwiseIcon from "phosphor-svelte/lib/ArrowClockwiseIcon";
	import ArrowsDownUpIcon from "phosphor-svelte/lib/ArrowsDownUpIcon";
	import DownloadSimpleIcon from "phosphor-svelte/lib/DownloadSimpleIcon";
	import XIcon from "phosphor-svelte/lib/XIcon";
	import { untrack } from "svelte";
	import { toast } from "svelte-sonner";

	import { ApiError } from "#lib/api/api-error.ts";
	import { showErrorToast } from "#lib/api/error-toast.ts";
	import {
		type BatchPreviewInfo,
		ReceivedMediaState,
		type ReceivedMediaTab,
	} from "#lib/chat/received-media-state.svelte.ts";
	import {
		loadAlbumSlides,
		openAlbumLightbox,
	} from "#lib/components/album/album-lightbox.ts";
	import * as AlertDialog from "#lib/components/ui/alert-dialog/index.ts";
	import { Badge } from "#lib/components/ui/badge/index.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import * as Sheet from "#lib/components/ui/sheet/index.ts";
	import { t } from "#lib/i18n/index.ts";
	import type { ConversationState } from "../conversation-state.svelte";
	import {
		openReceivedPhotoLightbox,
		openReceivedVideoLightbox,
	} from "./received-media-viewer";
	import ReceivedMediaGrid from "./ReceivedMediaGrid.svelte";

	let {
		open = $bindable(false),
		conversationState,
	}: { open: boolean; conversationState: ConversationState } = $props();

	let mediaState = $state<ReceivedMediaState | null>(null);
	let confirmPreview = $state<BatchPreviewInfo | null>(null);
	let confirmOpen = $state(false);
	let viewerController: AbortController | null = null;
	let openingAlbumId = $state<number | null>(null);

	function abortViewer(): void {
		viewerController?.abort();
		viewerController = null;
	}

	$effect(() => {
		if (!open) {
			abortViewer();
			confirmOpen = false;
			confirmPreview = null;
			return;
		}
		const conv = conversationState;
		const partnerProfileId = conv.profile?.profileId ?? null;
		if (partnerProfileId === null) return;

		const created = new ReceivedMediaState({
			ourProfileId: conv.ourProfileId,
			partnerProfileId,
			conversationId: conv.conversationId,
			getMessages: () => conv.messages,
			loadOneHistoryPage: () => conv.loadMore(),
			hasMoreHistory: () => conv.pageKey !== null,
		});
		untrack(() => {
			mediaState = created;
			void created.loadPhotos();
		});
		return () => {
			abortViewer();
			created.destroy();
			if (mediaState === created) mediaState = null;
		};
	});

	const tabs: { id: ReceivedMediaTab; labelKey: () => string }[] = [
		{ id: "photos", labelKey: () => t("chat.receivedMedia.tabs.photos") },
		{ id: "videos", labelKey: () => t("chat.receivedMedia.tabs.videos") },
		{ id: "albums", labelKey: () => t("chat.receivedMedia.tabs.albums") },
	];

	const activeCountLabel = $derived.by(() => {
		const s = mediaState;
		if (!s) return "";
		if (s.activeTab === "photos") {
			const count = s.photos.length;
			return s.photosComplete
				? t("chat.receivedMedia.counts.loaded", { count })
				: t("chat.receivedMedia.counts.loadedPartial", { count });
		}
		if (s.activeTab === "videos") {
			const count = s.videos.length;
			return s.hasMoreHistory
				? t("chat.receivedMedia.counts.loadedPartial", { count })
				: t("chat.receivedMedia.counts.loaded", { count });
		}
		return t("chat.receivedMedia.counts.loaded", {
			count: s.albums.length,
		});
	});

	const canLoadMore = $derived.by(() => {
		const s = mediaState;
		if (!s || !s.hasMoreHistory) return false;
		return (
			s.activeTab === "videos" ||
			(s.activeTab === "photos" && s.photosUsedFallback) ||
			(s.activeTab === "albums" && s.albumsUsedFallback)
		);
	});

	const activeHasItems = $derived.by(() => {
		const s = mediaState;
		if (!s) return false;
		if (s.activeTab === "photos") return s.photos.some((p) => p.eligible);
		if (s.activeTab === "videos") return s.videos.some((v) => v.eligible);
		return s.albums.some((a) => a.albumViewable);
	});

	function refreshActive(): void {
		const s = mediaState;
		if (!s) return;
		if (s.activeTab === "photos") void s.loadPhotos({ refresh: true });
		else if (s.activeTab === "videos") s.refreshVideosFromLoaded();
		else void s.loadAlbums({ refresh: true });
	}

	function openPhoto(index: number): void {
		const s = mediaState;
		if (!s || s.photos.length === 0) return;
		abortViewer();
		const controller = new AbortController();
		viewerController = controller;
		void openReceivedPhotoLightbox({
			items: s.photos,
			index,
			accountId: String(s.ourProfileId),
			signal: controller.signal,
			onClosed: () => {
				if (viewerController === controller) viewerController = null;
			},
		});
	}

	function openVideo(index: number): void {
		const s = mediaState;
		if (!s || s.videos.length === 0) return;
		abortViewer();
		const controller = new AbortController();
		viewerController = controller;
		void openReceivedVideoLightbox({
			items: s.videos,
			index,
			accountId: String(s.ourProfileId),
			signal: controller.signal,
			onClosed: () => {
				if (viewerController === controller) viewerController = null;
			},
		});
	}

	async function openAlbum(albumId: number): Promise<void> {
		const s = mediaState;
		if (!s || openingAlbumId !== null) return;
		const album = s.albums.find((a) => a.albumId === albumId);
		if (!album?.albumViewable) return;
		openingAlbumId = albumId;
		abortViewer();
		const controller = new AbortController();
		viewerController = controller;
		try {
			const slides = await loadAlbumSlides(albumId);
			if (controller.signal.aborted) return;
			if (slides.length === 0) {
				s.markAlbumUnavailable(albumId);
				toast.error(t("chat.receivedMedia.badges.unavailable"));
				return;
			}
			await openAlbumLightbox({
				albumId,
				slides,
				ourAlbum: false,
				albumViewable: true,
				signal: controller.signal,
				onClosed: () => {
					if (viewerController === controller) {
						viewerController = null;
					}
				},
			});
		} catch (error) {
			if (controller.signal.aborted) return;
			if (
				error instanceof ApiError &&
				(error.response?.status === 401 ||
					error.response?.status === 403)
			) {
				s.markAlbumUnavailable(albumId);
			}
			showErrorToast({
				label: t("media.album.preview.errors.openFailed"),
				error,
			});
		} finally {
			openingAlbumId = null;
		}
	}

	function requestBatch(scope: "selected" | "all-loaded"): void {
		const s = mediaState;
		if (!s) return;
		const preview = s.previewBatch(scope);
		if (preview.eligibleCount === 0 && preview.duplicateCount === 0) {
			toast.info(t("chat.receivedMedia.results.noneQueued"));
			return;
		}
		confirmPreview = preview;
		confirmOpen = true;
	}

	async function executeConfirmedBatch(): Promise<void> {
		const s = mediaState;
		const preview = confirmPreview;
		confirmOpen = false;
		if (!s || !preview) return;
		const summary = await s.downloadBatch(preview.scope);
		const hasIssues =
			summary.skipped > 0 || summary.restricted > 0 || summary.failed > 0;
		if (summary.queued === 0 && !hasIssues) {
			toast.info(t("chat.receivedMedia.results.noneQueued"));
		} else if (hasIssues) {
			toast.info(
				t("chat.receivedMedia.results.summary", {
					queued: String(summary.queued),
					skipped: String(summary.skipped),
					restricted: String(summary.restricted),
					failed: String(summary.failed),
				}),
			);
		} else {
			toast.success(
				t("chat.receivedMedia.results.queued", {
					count: summary.queued,
				}),
			);
		}
		confirmPreview = null;
	}

	function categoryLabel(tab: ReceivedMediaTab): string {
		if (tab === "photos") return t("chat.receivedMedia.tabs.photos");
		if (tab === "videos") return t("chat.receivedMedia.tabs.videos");
		return t("chat.receivedMedia.tabs.albums");
	}
</script>

<Sheet.Root bind:open>
	<Sheet.Content
		side="bottom"
		class="flex h-[92dvh] max-h-[92dvh] flex-col gap-0 overflow-hidden rounded-t-2xl border-t border-border bg-background p-0 pb-(--safe-area-bottom,0px)"
		aria-label={t("chat.receivedMedia.title")}
	>
		<Sheet.Header
			class="flex flex-row items-center gap-2 border-b border-border px-3 py-2.5 text-start"
		>
			<Button
				type="button"
				variant="ghost"
				size="icon"
				aria-label={t("chat.receivedMedia.close")}
				onclick={() => (open = false)}
			>
				<XIcon class="size-5" aria-hidden="true" />
			</Button>
			<div class="min-w-0 flex-1">
				<Sheet.Title class="truncate text-base font-semibold">
					{t("chat.receivedMedia.title")}
				</Sheet.Title>
				{#if conversationState.profile?.name}
					<p class="truncate text-xs text-muted-foreground">
						{conversationState.profile.name}
					</p>
				{/if}
			</div>
			{#if mediaState}
				<Button
					type="button"
					variant="ghost"
					size="icon"
					aria-label={mediaState.sortOrder === "newest"
						? t("chat.receivedMedia.sort.newest")
						: t("chat.receivedMedia.sort.oldest")}
					onclick={() => mediaState?.toggleSort()}
				>
					<ArrowsDownUpIcon class="size-5" aria-hidden="true" />
				</Button>
				<Button
					type="button"
					variant="ghost"
					size="icon"
					aria-label={t("chat.receivedMedia.refresh")}
					onclick={refreshActive}
				>
					<ArrowClockwiseIcon class="size-5" aria-hidden="true" />
				</Button>
				<Button
					type="button"
					variant={mediaState.selectionMode ? "secondary" : "ghost"}
					size="sm"
					onclick={() => mediaState?.toggleSelectionMode()}
				>
					{mediaState.selectionMode
						? t("chat.receivedMedia.done")
						: t("chat.receivedMedia.select")}
				</Button>
			{/if}
		</Sheet.Header>

		{#if mediaState}
			<div
				role="tablist"
				aria-label={t("chat.receivedMedia.title")}
				class="grid grid-cols-3 border-b border-border bg-card/50"
			>
				{#each tabs as tab (tab.id)}
					{@const active = mediaState.activeTab === tab.id}
					<button
						type="button"
						role="tab"
						aria-selected={active}
						class={[
							"min-h-11 px-2 text-sm font-medium transition-colors",
							{
								"border-b-2 border-primary text-foreground":
									active,
								"text-muted-foreground hover:text-foreground":
									!active,
							},
						]}
						onclick={() => mediaState?.setTab(tab.id)}
					>
						{tab.labelKey()}
					</button>
				{/each}
			</div>

			<div
				class="flex items-center justify-between gap-2 border-b border-border/60 px-4 py-1.5 text-xs text-muted-foreground"
			>
				<span>{activeCountLabel}</span>
				<div class="flex items-center gap-2">
					{#if (mediaState.activeTab === "photos" && mediaState.photosUsedFallback) || (mediaState.activeTab === "albums" && mediaState.albumsUsedFallback)}
						<Badge variant="outline" class="text-xs">
							{t("chat.receivedMedia.badges.fallback")}
						</Badge>
					{/if}
					<span>
						{mediaState.sortOrder === "newest"
							? t("chat.receivedMedia.sort.newest")
							: t("chat.receivedMedia.sort.oldest")}
					</span>
				</div>
			</div>

			<div class="min-h-0 flex-1 overflow-y-auto px-3 py-3">
				<ReceivedMediaGrid
					{mediaState}
					{openingAlbumId}
					onOpenPhoto={openPhoto}
					onOpenVideo={openVideo}
					onOpenAlbum={(albumId) => void openAlbum(albumId)}
				/>
				{#if canLoadMore}
					<div class="mt-4 flex justify-center">
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={mediaState.photosState === "paginating" ||
								mediaState.videosState === "paginating"}
							onclick={() =>
								void mediaState?.loadOneMoreHistoryPage()}
						>
							{t("chat.receivedMedia.loadMore")}
						</Button>
					</div>
				{/if}
			</div>

			<div
				class="flex items-center justify-between gap-2 border-t border-border bg-card px-3 py-2.5"
			>
				{#if mediaState.selectionMode}
					<div class="flex min-w-0 items-center gap-1.5">
						<span class="truncate text-xs font-medium">
							{t("chat.receivedMedia.counts.selected", {
								count: mediaState.selectedCount,
							})}
						</span>
						<Button
							type="button"
							variant="ghost"
							size="sm"
							class="h-8 px-2 text-xs"
							onclick={() => mediaState?.selectAllEligible()}
						>
							{t("chat.receivedMedia.selectAllEligible")}
						</Button>
						{#if mediaState.selectedCount > 0}
							<Button
								type="button"
								variant="ghost"
								size="sm"
								class="h-8 px-2 text-xs"
								onclick={() =>
									mediaState?.clearActiveSelection()}
							>
								{t("chat.receivedMedia.clearSelection")}
							</Button>
						{/if}
					</div>
					<Button
						type="button"
						size="sm"
						disabled={mediaState.selectedCount === 0 ||
							mediaState.submitting}
						onclick={() => requestBatch("selected")}
					>
						<DownloadSimpleIcon
							class="me-1.5 size-4"
							aria-hidden="true"
						/>
						{t("chat.receivedMedia.downloadSelected")}
					</Button>
				{:else}
					<span class="truncate text-xs text-muted-foreground">
						{activeCountLabel}
					</span>
					<Button
						type="button"
						size="sm"
						variant="secondary"
						disabled={!activeHasItems || mediaState.submitting}
						onclick={() => requestBatch("all-loaded")}
					>
						<DownloadSimpleIcon
							class="me-1.5 size-4"
							aria-hidden="true"
						/>
						{t("chat.receivedMedia.downloadAll")}
					</Button>
				{/if}
			</div>
		{/if}
	</Sheet.Content>
</Sheet.Root>

<AlertDialog.Root bind:open={confirmOpen}>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>
				{t("chat.receivedMedia.confirm.title")}
			</AlertDialog.Title>
			<AlertDialog.Description>
				{t("chat.receivedMedia.confirm.description")}
			</AlertDialog.Description>
		</AlertDialog.Header>
		{#if confirmPreview}
			<div class="space-y-1.5 text-sm">
				<div class="flex justify-between">
					<span class="text-muted-foreground">
						{t("chat.receivedMedia.confirm.category")}
					</span>
					<span class="font-medium">
						{categoryLabel(confirmPreview.category)}
					</span>
				</div>
				<div class="flex justify-between">
					<span class="text-muted-foreground">
						{t("chat.receivedMedia.confirm.eligible")}
					</span>
					<span class="font-medium">
						{confirmPreview.eligibleCount}
					</span>
				</div>
				<div class="flex justify-between">
					<span class="text-muted-foreground">
						{t("chat.receivedMedia.confirm.duplicates")}
					</span>
					<span class="font-medium">
						{confirmPreview.duplicateCount}
					</span>
				</div>
				<div class="flex justify-between">
					<span class="text-muted-foreground">
						{t("chat.receivedMedia.confirm.unknownSizes")}
					</span>
					<span class="font-medium">
						{confirmPreview.unknownSizeCount}
					</span>
				</div>
				<p class="pt-1 text-xs text-muted-foreground">
					{t("chat.receivedMedia.confirm.destination")}
				</p>
				{#if confirmPreview.isPartialList}
					<p class="text-xs text-amber-600 dark:text-amber-400">
						{t("chat.receivedMedia.confirm.partialWarning")}
					</p>
				{/if}
				{#if confirmPreview.category === "albums"}
					<p class="text-xs text-muted-foreground">
						{t("chat.receivedMedia.confirm.albumWarning")}
					</p>
				{/if}
			</div>
		{/if}
		<AlertDialog.Footer>
			<AlertDialog.Cancel>
				{t("chat.receivedMedia.confirm.cancel")}
			</AlertDialog.Cancel>
			<AlertDialog.Action onclick={() => void executeConfirmedBatch()}>
				{t("chat.receivedMedia.confirm.confirm")}
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
