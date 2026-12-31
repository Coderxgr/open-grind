<script lang="ts">
	import ArrowClockwiseIcon from "phosphor-svelte/lib/ArrowClockwiseIcon";
	import ImageIcon from "phosphor-svelte/lib/ImageIcon";
	import LockSimpleIcon from "phosphor-svelte/lib/LockSimpleIcon";
	import UsersIcon from "phosphor-svelte/lib/UsersIcon";
	import { onDestroy, onMount, untrack } from "svelte";
	import { toast } from "svelte-sonner";

	import { getSharedAlbumsState } from "#lib/albums/shared-albums-state.svelte.ts";
	import {
		accountEpoch,
		isAccountEpochCurrent,
	} from "#lib/api/account-caches.ts";
	import { ApiError } from "#lib/api/api-error.ts";
	import { showErrorToast } from "#lib/api/error-toast.ts";
	import { markAlbumViewed } from "#lib/api/messaging/albums.ts";
	import {
		loadAlbumSlides,
		openAlbumLightbox,
	} from "#lib/components/album/album-lightbox.ts";
	import MediaImage from "#lib/components/shared/MediaImage.svelte";
	import * as AlertDialog from "#lib/components/ui/alert-dialog/index.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import * as Empty from "#lib/components/ui/empty/index.ts";
	import { Skeleton } from "#lib/components/ui/skeleton/index.ts";
	import { t } from "#lib/i18n/index.ts";
	import { proxyMediaUrl } from "#lib/util/media.ts";
	import { observeIntersection } from "#lib/util/observe-intersection.ts";
	import type { PressieSharedAlbum } from "#lib/model/messaging/albums.ts";

	let { ourProfileId }: { ourProfileId: number } = $props();

	const BATCH_SIZE = 24;
	const sharedAlbums = untrack(() => getSharedAlbumsState(ourProfileId));
	const capturedEpoch = accountEpoch();

	let shownCount = $state(BATCH_SIZE);
	let openingAlbumId = $state<number | null>(null);
	let pendingRemove = $state<PressieSharedAlbum | null>(null);
	let removing = $state(false);
	let viewerController: AbortController | null = null;
	let viewerGeneration = 0;
	let destroyed = false;

	const albums = $derived(sharedAlbums.albums);
	const shown = $derived(albums?.slice(0, shownCount) ?? []);

	function abortViewer(): void {
		viewerGeneration += 1;
		viewerController?.abort();
		viewerController = null;
	}

	onMount(() => {
		sharedAlbums.ensureLoaded();
	});

	onDestroy(() => {
		destroyed = true;
		abortViewer();
	});

	function titleFor(album: PressieSharedAlbum): string {
		const sender = album.profile?.name?.trim();
		if (sender) return sender;
		return album.name?.trim() || t("media.album.untitled");
	}

	function subtitleFor(album: PressieSharedAlbum): string | null {
		const sender = album.profile?.name?.trim();
		const albumName = album.name?.trim();
		if (!sender || !albumName) return null;
		return albumName;
	}

	function coverUrlFor(album: PressieSharedAlbum): string | null {
		const raw =
			album.coverContent?.location ??
			album.coverContent?.coverContent ??
			null;
		return raw ? proxyMediaUrl(raw) : null;
	}

	function ariaLabelFor(album: PressieSharedAlbum): string {
		const name = titleFor(album);
		if (!album.albumViewable) {
			return `${name}, ${t("media.albums.inbox.lockedLabel")}`;
		}
		if (album.hasUnseenContent) {
			return t("media.albums.inbox.openAlbumUnseen", { name });
		}
		return t("media.albums.inbox.openAlbum", { name });
	}

	function errorMessageForKind(): string {
		if (sharedAlbums.errorKind === "network") {
			return t("media.albums.inbox.errors.network");
		}
		if (sharedAlbums.errorKind === "auth") {
			return t("media.albums.inbox.errors.auth");
		}
		if (sharedAlbums.errorKind === "unavailable") {
			return t("media.albums.inbox.errors.unavailable");
		}
		return t("media.album.preview.errors.loadFailed");
	}

	async function openSharedAlbum(album: PressieSharedAlbum): Promise<void> {
		if (openingAlbumId !== null) return;
		if (!album.albumViewable) {
			toast.info(t("media.albums.inbox.expiredOrUnavailable"));
			return;
		}
		if (!isAccountEpochCurrent(capturedEpoch)) return;
		openingAlbumId = album.albumId;
		abortViewer();
		const gen = viewerGeneration;
		const controller = new AbortController();
		viewerController = controller;
		const isCurrent = () =>
			!destroyed &&
			gen === viewerGeneration &&
			!controller.signal.aborted &&
			isAccountEpochCurrent(capturedEpoch);
		try {
			const slides = await loadAlbumSlides(album.albumId);
			if (!isCurrent()) return;
			if (slides.length === 0) {
				sharedAlbums.markUnavailable(album.albumId);
				toast.info(t("media.albums.inbox.expiredOrUnavailable"));
				return;
			}
			// Mark viewed only after authorized server load succeeds.
			sharedAlbums.markSeen(album.albumId);
			void markAlbumViewed(album.albumId).catch((err) => {
				console.error(err);
			});
			await openAlbumLightbox({
				albumId: album.albumId,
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
			if (!isCurrent()) return;
			if (
				error instanceof ApiError &&
				(error.response?.status === 401 ||
					error.response?.status === 403 ||
					error.response?.status === 404 ||
					error.response?.status === 410)
			) {
				sharedAlbums.markUnavailable(album.albumId);
				toast.error(t("media.albums.inbox.expiredOrUnavailable"));
				return;
			}
			showErrorToast({
				label: t("media.album.preview.errors.openFailed"),
				error,
			});
		} finally {
			if (
				!destroyed &&
				gen === viewerGeneration &&
				openingAlbumId === album.albumId
			) {
				openingAlbumId = null;
			}
		}
	}

	async function confirmRemove(): Promise<void> {
		const target = pendingRemove;
		if (!target || removing) return;
		removing = true;
		try {
			await sharedAlbums.remove(target.albumId);
			pendingRemove = null;
			toast.success(t("media.albums.inbox.removed"));
		} catch (error) {
			console.error(error);
			showErrorToast({
				label: t("media.albums.inbox.errors.removeFailed"),
				error,
			});
		} finally {
			removing = false;
		}
	}
</script>

{#snippet myAlbumsCard()}
	<a
		href="/settings/albums"
		data-slot="inbox-my-albums-card"
		class="relative flex aspect-3/4 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-card/40 text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
	>
		<LockSimpleIcon class="size-6" />
		<span class="px-1 text-center text-xs font-medium">
			{t("media.albums.inbox.myAlbums")}
		</span>
	</a>
{/snippet}

<div
	data-slot="inbox-albums-grid"
	class="flex flex-1 flex-col gap-3 pt-1"
	aria-busy={sharedAlbums.loading || sharedAlbums.refreshing}
>
	{#if sharedAlbums.refreshing}
		<div
			role="status"
			class="flex items-center justify-end gap-1.5 text-xs text-muted-foreground"
		>
			<ArrowClockwiseIcon class="size-3.5 animate-spin" />
			<span>{t("chat.receivedMedia.refreshing")}</span>
		</div>
	{:else if sharedAlbums.refreshFailed}
		<div
			role="status"
			class="flex items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2 text-xs text-muted-foreground"
		>
			<span>{t("media.albums.inbox.errors.network")}</span>
			<Button
				type="button"
				variant="ghost"
				size="sm"
				class="h-7 shrink-0 text-xs"
				onclick={() => void sharedAlbums.refresh()}
			>
				{t("common.actions.retry")}
			</Button>
		</div>
	{/if}

	{#if sharedAlbums.error !== null && albums === null}
		<div class="grid grid-cols-3 gap-1.5">
			{@render myAlbumsCard()}
		</div>
		<Empty.Root class="py-8">
			<Empty.Header>
				<Empty.Media variant="icon">
					<UsersIcon weight="fill" />
				</Empty.Media>
				<Empty.Title>{errorMessageForKind()}</Empty.Title>
			</Empty.Header>
			<Button
				type="button"
				variant="outline"
				size="sm"
				onclick={() => void sharedAlbums.refresh()}
			>
				{t("common.actions.retry")}
			</Button>
		</Empty.Root>
	{:else if albums === null}
		<div class="grid grid-cols-3 gap-1.5">
			{@render myAlbumsCard()}
			{#each Array(6)}
				<Skeleton class="aspect-3/4 rounded-xl" />
			{/each}
		</div>
	{:else if albums.length === 0}
		<div class="grid grid-cols-3 gap-1.5">
			{@render myAlbumsCard()}
		</div>
		<Empty.Root class="py-8">
			<Empty.Header>
				<Empty.Media variant="icon">
					<UsersIcon weight="fill" />
				</Empty.Media>
				<Empty.Title>{t("media.albums.inbox.emptyTitle")}</Empty.Title>
				<Empty.Description>
					{t("media.albums.inbox.emptyDescription")}
				</Empty.Description>
			</Empty.Header>
		</Empty.Root>
	{:else}
		<div class="grid grid-cols-3 gap-1.5">
			{@render myAlbumsCard()}
			{#each shown as album (album.albumId)}
				{@const cover = coverUrlFor(album)}
				{@const title = titleFor(album)}
				{@const subtitle = subtitleFor(album)}
				{@const unseen = album.hasUnseenContent && album.albumViewable}
				{@const locked = !album.albumViewable}
				{@const loading = openingAlbumId === album.albumId}
				<button
					type="button"
					data-slot="inbox-shared-album-tile"
					data-unseen={unseen ? "true" : undefined}
					data-locked={locked ? "true" : undefined}
					class={[
						"group relative flex aspect-3/4 cursor-pointer flex-col justify-end overflow-hidden rounded-xl bg-muted text-start transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
						{
							"opacity-60": loading,
							"opacity-80": locked && !loading,
						},
					]}
					aria-label={ariaLabelFor(album)}
					disabled={openingAlbumId !== null}
					onclick={() => void openSharedAlbum(album)}
					oncontextmenu={(event) => {
						event.preventDefault();
						pendingRemove = album;
					}}
				>
					{#if cover}
						<MediaImage
							src={cover}
							loading="lazy"
							class="absolute inset-0 size-full rounded-[inherit]"
							imgClass="object-cover"
						/>
					{:else}
						<div
							class="absolute inset-0 flex size-full items-center justify-center bg-muted text-muted-foreground"
						>
							<ImageIcon
								weight="fill"
								class="size-7 opacity-60"
							/>
						</div>
					{/if}

					<div
						class="pointer-events-none relative z-1 flex flex-col bg-linear-to-t from-black/80 via-black/40 to-transparent px-2 pt-6 pb-2 text-white"
					>
						<span
							class="line-clamp-2 text-xs leading-tight font-semibold"
						>
							{title}
						</span>
						{#if subtitle}
							<span
								class="mt-0.5 line-clamp-1 text-2xs leading-tight text-white/80"
							>
								{subtitle}
							</span>
						{/if}
					</div>

					{#if locked}
						<span
							data-slot="inbox-album-locked-badge"
							class="pointer-events-none absolute top-1.5 right-1.5 z-1 flex size-6 items-center justify-center rounded-full bg-black/65 text-white"
							aria-hidden="true"
						>
							<LockSimpleIcon weight="fill" class="size-3.5" />
						</span>
					{/if}

					{#if unseen}
						<span
							data-slot="inbox-album-unseen-border"
							class="pointer-events-none absolute inset-0 z-2 rounded-[inherit] border-2 border-primary"
							aria-hidden="true"
						></span>
					{/if}
				</button>
			{/each}
		</div>

		{#if shownCount < albums.length}
			{#key shownCount}
				<div
					class="h-0"
					use:observeIntersection={{
						handle: () => (shownCount += BATCH_SIZE),
						rootMargin: "400px",
						once: true,
					}}
				></div>
			{/key}
		{/if}
	{/if}
</div>

<AlertDialog.Root
	bind:open={
		() => pendingRemove !== null,
		(open) => {
			if (!open && !removing) pendingRemove = null;
		}
	}
>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>
				{t("media.albums.inbox.removeConfirm.title")}
			</AlertDialog.Title>
			<AlertDialog.Description>
				{t("media.albums.inbox.removeConfirm.description")}
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel disabled={removing}>
				{t("common.actions.cancel")}
			</AlertDialog.Cancel>
			<AlertDialog.Action
				variant="destructive"
				disabled={removing}
				onclick={(event) => {
					event.preventDefault();
					void confirmRemove();
				}}
			>
				{t("media.albums.inbox.removeAlbum")}
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
