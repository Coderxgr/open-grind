<script lang="ts">
	import PencilSimpleIcon from "phosphor-svelte/lib/PencilSimpleIcon";
	import UsersIcon from "phosphor-svelte/lib/UsersIcon";

	import {
		albumCoverContent,
		albumDisplayName,
		albumItemCountLabel,
		albumMediaCounts,
		readyAlbumMedia,
	} from "#lib/components/album/album.ts";
	import AlbumPreview from "#lib/components/album/AlbumPreview.svelte";
	import MediaImage from "#lib/components/shared/MediaImage.svelte";
	import { Button } from "#lib/components/ui/button/index.ts";
	import { formatInteger } from "#lib/i18n/format.ts";
	import { t } from "#lib/i18n/index.ts";
	import type { AlbumContent } from "#lib/model/messaging/albums.ts";
	import type {
		PendingUpload,
		UploadLimits,
	} from "../album-uploads/album-uploads-state.svelte";
	import { albumUpdatedLabel } from "./album-updated-label";

	let {
		albumId,
		albumName,
		content,
		pending,
		limits,
		sharedCount,
		sharesUnavailable = false,
		updatedAt,
		onOpenShares,
		onRename,
	}: {
		albumId: number;
		albumName: string;
		content: AlbumContent[];
		pending: PendingUpload[];
		limits: UploadLimits | null;
		sharedCount: number;
		sharesUnavailable?: boolean;
		updatedAt: string;
		onOpenShares: () => void;
		onRename?: () => void;
	} = $props();

	const counts = $derived(albumMediaCounts({ content, pending }));
	const totalItems = $derived(counts.photos + counts.videos);
	const itemsAndUpdated = $derived(
		t("media.albums.editor.header.itemsAndUpdated", {
			items: albumItemCountLabel(totalItems),
			date: albumUpdatedLabel(updatedAt),
		}),
	);
	const usageLabel = $derived(
		limits === null
			? null
			: t("media.albums.editor.header.mediaUsage", {
					photos: formatInteger(counts.photos),
					maxPhotos: formatInteger(limits.maxContentItemsPerAlbum),
					videos: formatInteger(counts.videos),
					maxVideos: formatInteger(limits.maxVideosPerAlbum),
				}),
	);
	const cover = $derived(albumCoverContent(content));
	const readyMedia = $derived(readyAlbumMedia(content));
	const displayName = $derived(albumDisplayName(albumName || null));
	const sharedButtonLabel = $derived(
		sharesUnavailable
			? t("media.albums.editor.header.sharedWithUnavailable")
			: t("media.albums.editor.header.sharedWithCount", {
					total: formatInteger(sharedCount),
				}),
	);
</script>

<div
	data-slot="album-header"
	class="flex items-start gap-3.5 sm:gap-4"
>
	<div
		data-slot="album-header-preview"
		class="w-26 shrink-0 sm:w-30"
	>
		{#if cover === undefined}
			<MediaImage src={null} class="aspect-3/4 w-full rounded-xl" />
		{:else}
			<AlbumPreview
				{albumId}
				coverUrl={cover.thumbUrl}
				hasPhoto={readyMedia.hasPhoto}
				hasVideo={readyMedia.hasVideo}
				ourAlbum
				label={t("media.albums.editor.header.a11y.preview")}
				class="aspect-3/4 w-full"
				contentClass="rounded-xl"
			/>
		{/if}
	</div>

	<div
		data-slot="album-header-fields"
		class="flex min-w-0 flex-1 flex-col gap-1.5 pt-0.5"
	>
		<span
			class="text-xs font-semibold tracking-wider text-muted-foreground uppercase"
		>
			{t("media.albums.editor.header.albumNameLabel")}
		</span>
		<div class="flex items-center gap-2">
			<span
				data-slot="album-header-name"
				class="min-w-0 truncate text-xl font-bold leading-tight text-foreground"
				translate={albumName ? "no" : undefined}
			>
				{displayName}
			</span>
			{#if onRename}
				<button
					type="button"
					data-slot="album-rename-button"
					class="inline-flex size-8 shrink-0 items-center justify-center rounded-full text-primary transition-colors hover:bg-primary/10"
					aria-label={t("media.albums.editor.name.edit")}
					onclick={onRename}
				>
					<PencilSimpleIcon class="size-4.5" />
				</button>
			{/if}
		</div>
		<p class="text-xs text-muted-foreground">
			{t("media.albums.editor.name.hint")}
		</p>
		<p class="text-xs text-muted-foreground">
			{itemsAndUpdated}
		</p>
		{#if usageLabel}
			<p class="text-2xs text-muted-foreground/80">
				{usageLabel}
			</p>
		{/if}
		<div class="pt-1">
			<Button
				type="button"
				variant="secondary"
				size="sm"
				class="min-h-9 w-fit gap-2 rounded-full px-4"
				onclick={onOpenShares}
			>
				<UsersIcon weight="fill" class="size-4" />
				<span>{sharedButtonLabel}</span>
			</Button>
		</div>
	</div>
</div>
