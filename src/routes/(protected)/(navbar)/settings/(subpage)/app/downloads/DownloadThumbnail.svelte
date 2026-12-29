<script lang="ts">
	import FileIcon from "phosphor-svelte/lib/FileIcon";
	import ImageIcon from "phosphor-svelte/lib/ImageIcon";
	import SpeakerHighIcon from "phosphor-svelte/lib/SpeakerHighIcon";
	import VideoCameraIcon from "phosphor-svelte/lib/VideoCameraIcon";
	import WarningCircleIcon from "phosphor-svelte/lib/WarningCircleIcon";

	import {
		albumDownloadsStore,
		type DownloadItem,
	} from "#lib/downloads/album-downloads.svelte.ts";
	import {
		type DownloadThumbnailResult,
		mediaKindForMime,
	} from "#lib/downloads/download-native.ts";

	let { item }: { item: DownloadItem } = $props();

	let thumb = $state<DownloadThumbnailResult | null>(null);
	const fallbackKind = $derived(mediaKindForMime(item.mimeType));

	$effect(() => {
		const currentId = item.id;
		const currentUri = item.fileUri;
		if (!currentId || !currentUri) {
			thumb = null;
			return;
		}
		let cancelled = false;
		void albumDownloadsStore.loadThumbnail(item).then((result) => {
			if (!cancelled) thumb = result;
		});
		return () => {
			cancelled = true;
		};
	});
</script>

<div class="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border bg-muted text-muted-foreground">
	{#if thumb?.dataUrl}
		<img
			src={thumb.dataUrl}
			alt=""
			class="size-full object-cover"
			loading="lazy"
			decoding="async"
		/>
	{:else if thumb?.kind === "missing"}
		<WarningCircleIcon class="size-5" aria-hidden="true" />
	{:else if fallbackKind === "audio"}
		<SpeakerHighIcon class="size-5" aria-hidden="true" />
	{:else if fallbackKind === "video"}
		<VideoCameraIcon class="size-5" aria-hidden="true" />
	{:else if fallbackKind === "photo" || fallbackKind === "gif"}
		<ImageIcon class="size-5" aria-hidden="true" />
	{:else}
		<FileIcon class="size-5" aria-hidden="true" />
	{/if}
</div>
