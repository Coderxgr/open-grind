<script lang="ts">
	import BookmarkSimpleIcon from "phosphor-svelte/lib/BookmarkSimpleIcon";
	import CheckIcon from "phosphor-svelte/lib/CheckIcon";
	import MapPinIcon from "phosphor-svelte/lib/MapPinIcon";
	import PencilSimpleIcon from "phosphor-svelte/lib/PencilSimpleIcon";
	import StarIcon from "phosphor-svelte/lib/StarIcon";
	import TrashIcon from "phosphor-svelte/lib/TrashIcon";
	import XIcon from "phosphor-svelte/lib/XIcon";

	import { preferencesSnapshot } from "#lib/app-data/preferences.svelte.ts";
	import {
		formatCoordinates,
		isValidCoordinatePair,
		locationCoordinates,
		matchesActiveLocation,
		MAX_LOCATION_LABEL_LEN,
		type SavedLocation,
		savedLocationsStore,
	} from "#lib/browse/phase03/saved-locations.svelte.ts";
	import * as AlertDialog from "#lib/components/ui/alert-dialog/index.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import { Input } from "#lib/components/ui/input/index.ts";
	import * as ResponsiveDialog from "#lib/components/ui/responsive-dialog/index.ts";
	import { t } from "#lib/i18n/index.ts";

	let {
		open = $bindable(false),
		onSelectLocation,
	}: {
		open: boolean;
		onSelectLocation: (loc: SavedLocation) => Promise<void> | void;
	} = $props();

	let renameTarget = $state<SavedLocation | null>(null);
	let renameText = $state("");
	let renameError = $state<string | null>(null);
	let deleteTarget = $state<SavedLocation | null>(null);
	let busy = $state(false);

	const prefs = $derived(preferencesSnapshot());
	const activeManualGeohash = $derived(
		prefs.autoUpdateLocation ? null : prefs.geohash,
	);
	const favorites = $derived(savedLocationsStore.favorites);
	const recents = $derived(savedLocationsStore.recents);
	const isEmpty = $derived(favorites.length === 0 && recents.length === 0);

	function openRename(loc: SavedLocation): void {
		renameTarget = loc;
		renameText = loc.label;
		renameError = null;
	}

	async function saveRename(): Promise<void> {
		if (!renameTarget || busy) return;
		const clean = renameText.trim();
		if (!clean || clean.length > MAX_LOCATION_LABEL_LEN) {
			renameError = t("browse.savedPlaces.renameInvalid");
			return;
		}
		busy = true;
		try {
			const ok = await savedLocationsStore.renameLocation(
				renameTarget.id,
				clean,
			);
			if (ok) {
				renameTarget = null;
				renameText = "";
				renameError = null;
			} else {
				renameError = t("browse.savedPlaces.renameInvalid");
			}
		} finally {
			busy = false;
		}
	}

	async function resetNameToCoords(): Promise<void> {
		if (!renameTarget || busy) return;
		busy = true;
		try {
			const ok = await savedLocationsStore.resetLocationName(
				renameTarget.id,
			);
			if (ok) {
				renameTarget = null;
				renameText = "";
				renameError = null;
			}
		} finally {
			busy = false;
		}
	}

	async function confirmDelete(): Promise<void> {
		if (!deleteTarget || busy) return;
		busy = true;
		try {
			await savedLocationsStore.deleteLocation(deleteTarget.id);
			deleteTarget = null;
		} finally {
			busy = false;
		}
	}

	async function handleSelect(loc: SavedLocation): Promise<void> {
		const coords = locationCoordinates(loc);
		if (!isValidCoordinatePair(coords.lat, coords.lon)) return;
		open = false;
		await onSelectLocation(loc);
	}
</script>

{#snippet placeRow(loc: SavedLocation)}
	{@const coords = locationCoordinates(loc)}
	{@const isActive = matchesActiveLocation(loc, activeManualGeohash)}
	<div
		class="flex min-h-14 items-center gap-1 rounded-2xl border border-border bg-card px-2 py-1.5"
	>
		<button
			type="button"
			class="flex min-h-12 min-w-0 flex-1 items-center gap-2.5 rounded-xl px-2 text-left transition-colors hover:bg-accent/50"
			onclick={() => void handleSelect(loc)}
		>
			<MapPinIcon
				weight={isActive ? "fill" : "regular"}
				class={[
					"size-4 shrink-0",
					{
						"text-primary": isActive,
						"text-muted-foreground": !isActive,
					},
				]}
			/>
			<div class="flex min-w-0 flex-1 flex-col">
				<span class="truncate text-sm font-medium text-foreground">
					{loc.label}
				</span>
				<span class="truncate font-mono text-xs text-muted-foreground">
					{formatCoordinates(coords.lat, coords.lon)}
				</span>
			</div>
			{#if isActive}
				<CheckIcon
					class="size-4 shrink-0 text-primary"
					aria-label={t("browse.savedPlaces.active")}
				/>
			{/if}
		</button>

		<div class="flex shrink-0 items-center">
			<Button
				type="button"
				size="icon"
				variant="ghost"
				class="size-12"
				aria-label={loc.isFavorite
					? t("browse.savedPlaces.unfavorite")
					: t("browse.savedPlaces.favorite")}
				onclick={() => void savedLocationsStore.toggleFavorite(loc.id)}
			>
				<StarIcon
					weight={loc.isFavorite ? "fill" : "regular"}
					class={[
						"size-4",
						{
							"text-primary": loc.isFavorite,
							"text-muted-foreground": !loc.isFavorite,
						},
					]}
				/>
			</Button>
			<Button
				type="button"
				size="icon"
				variant="ghost"
				class="size-12"
				aria-label={t("browse.savedPlaces.edit")}
				onclick={() => openRename(loc)}
			>
				<PencilSimpleIcon class="size-4 text-muted-foreground" />
			</Button>
			<Button
				type="button"
				size="icon"
				variant="ghost"
				class="size-12"
				aria-label={t("browse.savedPlaces.delete")}
				onclick={() => (deleteTarget = loc)}
			>
				<TrashIcon class="size-4 text-muted-foreground" />
			</Button>
		</div>
	</div>
{/snippet}

<ResponsiveDialog.Root bind:open>
	<ResponsiveDialog.Content
		class="flex max-h-[85dvh] flex-col gap-3"
		dialogClass="sm:max-w-lg"
		drawerClass="pb-(--safe-area-bottom)"
	>
		<ResponsiveDialog.Header
			class="flex flex-row items-center justify-between gap-2 text-left"
		>
			<div class="flex items-center gap-2">
				<BookmarkSimpleIcon
					weight="fill"
					class="size-5 shrink-0 text-primary"
				/>
				<ResponsiveDialog.Title>
					{t("browse.savedPlaces.title")}
				</ResponsiveDialog.Title>
			</div>
			<Button
				type="button"
				size="icon"
				variant="ghost"
				class="size-12 shrink-0"
				aria-label={t("browse.savedPlaces.close")}
				onclick={() => (open = false)}
			>
				<XIcon class="size-4" />
			</Button>
		</ResponsiveDialog.Header>

		<div class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pr-0.5">
			{#if isEmpty}
				<div
					class="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-border py-10 text-center"
				>
					<BookmarkSimpleIcon class="size-8 text-muted-foreground" />
					<p class="text-sm font-medium text-foreground">
						{t("browse.savedPlaces.emptyTitle")}
					</p>
					<p class="max-w-xs text-xs text-muted-foreground">
						{t("browse.savedPlaces.emptyDescription")}
					</p>
				</div>
			{:else}
				{#if favorites.length > 0}
					<section class="flex flex-col gap-2">
						<p
							class="px-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase"
						>
							{t("browse.savedPlaces.favorites")}
						</p>
						{#each favorites as loc (loc.id)}
							{@render placeRow(loc)}
						{/each}
					</section>
				{/if}

				{#if recents.length > 0}
					<section class="flex flex-col gap-2">
						<p
							class="px-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase"
						>
							{t("browse.savedPlaces.recent")}
						</p>
						{#each recents as loc (loc.id)}
							{@render placeRow(loc)}
						{/each}
					</section>
				{/if}
			{/if}
		</div>
	</ResponsiveDialog.Content>
</ResponsiveDialog.Root>

<AlertDialog.Root
	bind:open={
		() => renameTarget !== null,
		(v) => {
			if (!v && !busy) {
				renameTarget = null;
				renameError = null;
			}
		}
	}
>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>
				{t("browse.savedPlaces.renameTitle")}
			</AlertDialog.Title>
			{#if renameTarget}
				{@const coords = locationCoordinates(renameTarget)}
				<AlertDialog.Description class="font-mono text-xs">
					{formatCoordinates(coords.lat, coords.lon)}
				</AlertDialog.Description>
			{/if}
		</AlertDialog.Header>

		<div class="flex flex-col gap-2">
			<Input
				bind:value={renameText}
				maxlength={MAX_LOCATION_LABEL_LEN}
				placeholder={t("browse.savedPlaces.renamePlaceholder")}
				aria-label={t("browse.savedPlaces.renamePlaceholder")}
				oninput={() => (renameError = null)}
			/>
			{#if renameError}
				<p role="alert" class="text-xs text-destructive">
					{renameError}
				</p>
			{/if}
			<Button
				type="button"
				size="sm"
				variant="ghost"
				class="self-start"
				disabled={busy}
				onclick={() => void resetNameToCoords()}
			>
				{t("browse.savedPlaces.resetName")}
			</Button>
		</div>

		<AlertDialog.Footer>
			<AlertDialog.Cancel disabled={busy}>
				{t("browse.savedPlaces.cancel")}
			</AlertDialog.Cancel>
			<Button
				type="button"
				disabled={busy}
				onclick={() => void saveRename()}
			>
				{t("browse.savedPlaces.save")}
			</Button>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>

<AlertDialog.Root
	bind:open={
		() => deleteTarget !== null,
		(v) => {
			if (!v && !busy) deleteTarget = null;
		}
	}
>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>
				{t("browse.savedPlaces.deleteTitle")}
			</AlertDialog.Title>
			<AlertDialog.Description>
				{t("browse.savedPlaces.deleteDescription", {
					name: deleteTarget?.label ?? "",
				})}
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel disabled={busy}>
				{t("browse.savedPlaces.cancel")}
			</AlertDialog.Cancel>
			<AlertDialog.Action
				disabled={busy}
				onclick={() => void confirmDelete()}
			>
				{t("browse.savedPlaces.delete")}
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
