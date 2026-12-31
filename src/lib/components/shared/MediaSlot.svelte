<script lang="ts">
	import ArrowCounterClockwiseIcon from "phosphor-svelte/lib/ArrowCounterClockwiseIcon";
	import TrashIcon from "phosphor-svelte/lib/TrashIcon";
	import VideoIcon from "phosphor-svelte/lib/VideoIcon";

	import MediaImage from "#lib/components/shared/MediaImage.svelte";
	import { Button } from "#lib/components/ui/button/index.ts";

	let {
		src,
		alt,
		deleteLabel,
		undoLabel,
		removed = false,
		video = false,
		pending = false,
		held = false,
		badge,
		aspectClass = "aspect-square",
		cover,
		deleteFocusable = true,
		onDelete,
	}: {
		src: string | null;
		alt: string;
		deleteLabel?: string;
		undoLabel?: string;
		removed?: boolean;
		video?: boolean;
		pending?: boolean;
		held?: boolean;
		badge?: string;
		aspectClass?: string;
		cover?: { label: string; onclick: () => void };
		deleteFocusable?: boolean;
		onDelete?: () => void;
	} = $props();
</script>

<div
	data-slot="media-slot"
	class={[
		"relative overflow-hidden rounded-xl transition-[box-shadow,scale]",
		aspectClass,
		{
			"bg-muted": !pending,
			"scale-105 shadow-xl ring-2 ring-ring": held,
			"ring-2 ring-destructive": removed && !held,
		},
	]}
>
	<MediaImage
		{src}
		{alt}
		{pending}
		class={["size-full transition-opacity", { "opacity-40": removed }]}
		tone="photo"
		size="md"
		loading="lazy"
	/>
	{#if badge}
		<span
			data-slot="media-slot-badge"
			class={[
				"pointer-events-none absolute bottom-1.5 left-1.5 rounded-full bg-black/70 px-2 py-0.5 text-2xs font-semibold text-white backdrop-filter-(--bd-chip)",
				{ "opacity-40": removed },
			]}
		>
			{badge}
		</span>
	{/if}
	{#if video}
		<div
			class={[
				"absolute right-1.5 bottom-1.5 flex size-6 items-center justify-center media-chip backdrop-filter-(--bd-chip) transition-opacity",
				{ "opacity-40": removed },
			]}
		>
			<VideoIcon weight="fill" class="size-3.5" />
		</div>
	{/if}
	{#if cover !== undefined}
		<button
			type="button"
			data-slot="media-slot-cover"
			class="absolute inset-0 size-full rounded-xl"
			tabindex={-1}
			aria-label={cover.label}
			onclick={cover.onclick}
		></button>
	{/if}
	{#if onDelete !== undefined}
		<Button
			variant={removed ? "secondary" : "ghost"}
			size="icon-sm"
			class={[
				"absolute top-1.5 right-1.5 size-8 rounded-full",
				{
					"bg-background/85 hover:bg-background": removed,
					"bg-black/60 text-white hover:bg-black/80 hover:text-white":
						!removed,
				},
			]}
			tabindex={deleteFocusable ? undefined : -1}
			onclick={(event) => {
				event.stopPropagation();
				onDelete();
			}}
			aria-label={removed ? (undoLabel ?? deleteLabel) : deleteLabel}
		>
			{#if removed}
				<ArrowCounterClockwiseIcon class="size-4" />
			{:else}
				<TrashIcon class="size-4" />
			{/if}
		</Button>
	{/if}
</div>
