<script lang="ts">
	import CheckCircleIcon from "phosphor-svelte/lib/CheckCircleIcon";
	import FilmStripIcon from "phosphor-svelte/lib/FilmStripIcon";
	import FolderSimpleLockIcon from "phosphor-svelte/lib/FolderSimpleLockIcon";
	import ImagesIcon from "phosphor-svelte/lib/ImagesIcon";
	import LockSimpleIcon from "phosphor-svelte/lib/LockSimpleIcon";
	import PlayCircleIcon from "phosphor-svelte/lib/PlayCircleIcon";
	import WarningCircleIcon from "phosphor-svelte/lib/WarningCircleIcon";

	import MediaImage from "#lib/components/shared/MediaImage.svelte";
	import { Badge } from "#lib/components/ui/badge/index.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import { Skeleton } from "#lib/components/ui/skeleton/index.ts";
	import { t } from "#lib/i18n/index.ts";
	import { proxyMediaUrl } from "#lib/util/media.ts";
	import type { ReceivedMediaState } from "#lib/chat/received-media-state.svelte.ts";

	let {
		mediaState,
		openingAlbumId,
		onOpenPhoto,
		onOpenVideo,
		onOpenAlbum,
	}: {
		mediaState: ReceivedMediaState;
		openingAlbumId: number | null;
		onOpenPhoto: (index: number) => void;
		onOpenVideo: (index: number) => void;
		onOpenAlbum: (albumId: number) => void;
	} = $props();

	const PHOTO_SKELETONS = [0, 1, 2, 3, 4, 5, 6, 7, 8];
	const ALBUM_SKELETONS = [0, 1, 2, 3];
</script>

{#if mediaState.activeTab === "photos"}
	{#if mediaState.photosState === "loading"}
		<div class="grid grid-cols-3 gap-1.5">
			{#each PHOTO_SKELETONS as i (i)}
				<Skeleton class="aspect-square rounded-lg" />
			{/each}
		</div>
	{:else if mediaState.photosState === "auth-error"}
		<div
			class="flex flex-col items-center justify-center gap-2 py-16 text-center"
		>
			<LockSimpleIcon
				class="size-8 text-muted-foreground"
				aria-hidden="true"
			/>
			<p class="max-w-xs text-sm text-muted-foreground">
				{t("chat.receivedMedia.errors.authFailed")}
			</p>
		</div>
	{:else if mediaState.photosState === "unavailable"}
		<div
			class="flex flex-col items-center justify-center gap-2 py-16 text-center"
		>
			<WarningCircleIcon
				class="size-8 text-muted-foreground"
				aria-hidden="true"
			/>
			<p class="max-w-xs text-sm text-muted-foreground">
				{t("chat.receivedMedia.errors.unavailable")}
			</p>
		</div>
	{:else if mediaState.photosState === "error" && mediaState.photos.length === 0}
		<div
			class="flex flex-col items-center justify-center gap-3 py-16 text-center"
		>
			<WarningCircleIcon
				class="size-8 text-muted-foreground"
				aria-hidden="true"
			/>
			<p class="max-w-xs text-sm text-muted-foreground">
				{t("chat.receivedMedia.errors.loadFailed")}
			</p>
			<Button
				type="button"
				variant="secondary"
				size="sm"
				onclick={() => void mediaState.loadPhotos({ refresh: true })}
			>
				{t("chat.receivedMedia.errors.retry")}
			</Button>
		</div>
	{:else if mediaState.photos.length === 0}
		<div
			class="flex flex-col items-center justify-center gap-2 py-16 text-center"
		>
			<ImagesIcon
				class="size-8 text-muted-foreground"
				aria-hidden="true"
			/>
			<p class="text-sm font-medium">
				{t("chat.receivedMedia.empty.photosTitle")}
			</p>
			<p class="max-w-xs text-xs text-muted-foreground">
				{t("chat.receivedMedia.empty.photosDescription")}
			</p>
		</div>
	{:else}
		<div class="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
			{#each mediaState.photos as photo, idx (photo.id)}
				{@const selected = mediaState.selectedPhotos.has(photo.id)}
				<button
					type="button"
					aria-pressed={mediaState.selectionMode
						? selected
						: undefined}
					aria-label={t("chat.messagePreview.photo")}
					class={[
						"relative aspect-square overflow-hidden rounded-lg bg-card focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none",
						{ "ring-2 ring-primary": selected },
					]}
					onclick={() =>
						mediaState.selectionMode
							? mediaState.toggleItem(photo.id)
							: onOpenPhoto(idx)}
				>
					<MediaImage
						src={proxyMediaUrl(photo.url)}
						class="size-full"
						imgClass="size-full object-cover"
					/>
					{#if mediaState.selectionMode}
						<span
							class={[
								"absolute end-1.5 top-1.5 inline-flex size-6 items-center justify-center rounded-full border",
								{
									"border-primary bg-primary text-primary-foreground":
										selected,
									"border-white/80 bg-black/40 text-transparent":
										!selected,
								},
							]}
							aria-hidden="true"
						>
							<CheckCircleIcon class="size-4" weight="fill" />
						</span>
					{/if}
				</button>
			{/each}
		</div>
	{/if}
{:else if mediaState.activeTab === "videos"}
	{#if mediaState.videosState === "unavailable"}
		<div
			class="flex flex-col items-center justify-center gap-2 py-16 text-center"
		>
			<WarningCircleIcon
				class="size-8 text-muted-foreground"
				aria-hidden="true"
			/>
			<p class="max-w-xs text-sm text-muted-foreground">
				{t("chat.receivedMedia.errors.unavailable")}
			</p>
		</div>
	{:else if mediaState.videos.length === 0}
		<div
			class="flex flex-col items-center justify-center gap-2 py-16 text-center"
		>
			<FilmStripIcon
				class="size-8 text-muted-foreground"
				aria-hidden="true"
			/>
			<p class="text-sm font-medium">
				{t("chat.receivedMedia.empty.videosTitle")}
			</p>
			<p class="max-w-xs text-xs text-muted-foreground">
				{t("chat.receivedMedia.empty.videosDescription")}
			</p>
		</div>
	{:else}
		<div class="grid grid-cols-2 gap-2 sm:grid-cols-3">
			{#each mediaState.videos as video, idx (video.id)}
				{@const selected = mediaState.selectedVideos.has(video.id)}
				<button
					type="button"
					aria-pressed={mediaState.selectionMode
						? selected
						: undefined}
					aria-label={t("chat.messagePreview.video")}
					class={[
						"relative flex aspect-[4/3] flex-col items-center justify-center gap-1.5 overflow-hidden rounded-xl border border-border bg-card p-3 text-center focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none",
						{ "ring-2 ring-primary": selected },
					]}
					onclick={() =>
						mediaState.selectionMode
							? mediaState.toggleItem(video.id)
							: onOpenVideo(idx)}
				>
					<PlayCircleIcon
						class="size-10 text-primary"
						weight="fill"
						aria-hidden="true"
					/>
					<span class="text-xs font-medium">
						{video.looping
							? t("chat.receivedMedia.badges.looping")
							: t("chat.receivedMedia.badges.video")}
					</span>
					<span class="text-xs text-muted-foreground">
						{t("chat.receivedMedia.badges.sizeUnknown")}
					</span>
					{#if mediaState.selectionMode}
						<span
							class={[
								"absolute end-2 top-2 inline-flex size-6 items-center justify-center rounded-full border",
								{
									"border-primary bg-primary text-primary-foreground":
										selected,
									"border-border bg-background/80 text-transparent":
										!selected,
								},
							]}
							aria-hidden="true"
						>
							<CheckCircleIcon class="size-4" weight="fill" />
						</span>
					{/if}
				</button>
			{/each}
		</div>
	{/if}
{:else if mediaState.albumsState === "loading"}
	<div class="grid grid-cols-2 gap-2">
		{#each ALBUM_SKELETONS as i (i)}
			<Skeleton class="aspect-square rounded-xl" />
		{/each}
	</div>
{:else if mediaState.albumsState === "auth-error"}
	<div
		class="flex flex-col items-center justify-center gap-2 py-16 text-center"
	>
		<LockSimpleIcon
			class="size-8 text-muted-foreground"
			aria-hidden="true"
		/>
		<p class="max-w-xs text-sm text-muted-foreground">
			{t("chat.receivedMedia.errors.authFailed")}
		</p>
	</div>
{:else if mediaState.albumsState === "unavailable"}
	<div
		class="flex flex-col items-center justify-center gap-2 py-16 text-center"
	>
		<WarningCircleIcon
			class="size-8 text-muted-foreground"
			aria-hidden="true"
		/>
		<p class="max-w-xs text-sm text-muted-foreground">
			{t("chat.receivedMedia.errors.unavailable")}
		</p>
	</div>
{:else if mediaState.albums.length === 0}
	<div
		class="flex flex-col items-center justify-center gap-2 py-16 text-center"
	>
		<FolderSimpleLockIcon
			class="size-8 text-muted-foreground"
			aria-hidden="true"
		/>
		<p class="text-sm font-medium">
			{t("chat.receivedMedia.empty.albumsTitle")}
		</p>
		<p class="max-w-xs text-xs text-muted-foreground">
			{t("chat.receivedMedia.empty.albumsDescription")}
		</p>
	</div>
{:else}
	<div class="grid grid-cols-2 gap-2 sm:grid-cols-3">
		{#each mediaState.albums as album (album.albumId)}
			{@const selected = mediaState.selectedAlbums.has(album.albumId)}
			{@const itemTotal =
				album.imageCount !== null || album.videoCount !== null
					? (album.imageCount ?? 0) + (album.videoCount ?? 0)
					: null}
			<button
				type="button"
				disabled={!album.albumViewable ||
					openingAlbumId === album.albumId}
				aria-pressed={mediaState.selectionMode ? selected : undefined}
				class={[
					"relative flex flex-col overflow-hidden rounded-xl border border-border bg-card text-start focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none disabled:opacity-60",
					{ "ring-2 ring-primary": selected },
				]}
				onclick={() =>
					mediaState.selectionMode
						? mediaState.toggleItem(album.albumId)
						: onOpenAlbum(album.albumId)}
			>
				<div class="relative aspect-square w-full">
					<MediaImage
						src={proxyMediaUrl(album.coverUrl)}
						class="size-full"
						imgClass="size-full object-cover bg-muted"
					/>
					{#if !album.albumViewable}
						<div
							class="absolute inset-0 flex items-center justify-center bg-black/55 text-white"
						>
							<Badge variant="secondary">
								<LockSimpleIcon
									class="me-1 size-3.5"
									aria-hidden="true"
								/>
								{t("chat.receivedMedia.badges.unavailable")}
							</Badge>
						</div>
					{/if}
					{#if mediaState.selectionMode && album.albumViewable}
						<span
							class={[
								"absolute end-2 top-2 inline-flex size-6 items-center justify-center rounded-full border",
								{
									"border-primary bg-primary text-primary-foreground":
										selected,
									"border-white/80 bg-black/40 text-transparent":
										!selected,
								},
							]}
							aria-hidden="true"
						>
							<CheckCircleIcon class="size-4" weight="fill" />
						</span>
					{/if}
				</div>
				<div class="space-y-0.5 p-2">
					<p class="truncate text-xs font-medium">
						{album.name ?? t("media.album.untitled")}
					</p>
					{#if itemTotal !== null}
						<p class="text-xs text-muted-foreground">
							{t("chat.receivedMedia.counts.items", {
								count: itemTotal,
							})}
						</p>
					{/if}
				</div>
			</button>
		{/each}
	</div>
{/if}
