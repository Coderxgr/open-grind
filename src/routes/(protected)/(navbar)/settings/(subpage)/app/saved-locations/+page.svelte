<script lang="ts">
	import { page } from "$app/state";
	import ArrowDownIcon from "phosphor-svelte/lib/ArrowDownIcon";
	import ArrowUpIcon from "phosphor-svelte/lib/ArrowUpIcon";
	import MapPinIcon from "phosphor-svelte/lib/MapPinIcon";
	import PencilSimpleIcon from "phosphor-svelte/lib/PencilSimpleIcon";
	import StarIcon from "phosphor-svelte/lib/StarIcon";
	import TrashIcon from "phosphor-svelte/lib/TrashIcon";

	import {
		preferencesSnapshot,
		setPreferences,
	} from "#lib/app-data/preferences.svelte.ts";
	import {
		formatCoordinates,
		locationCoordinates,
		savedLocationsStore,
	} from "#lib/browse/phase03/saved-locations.svelte.ts";
	import * as AlertDialog from "#lib/components/ui/alert-dialog/index.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import { Input } from "#lib/components/ui/input/index.ts";
	import { t } from "#lib/i18n/index.ts";
	import { decodeGeohash } from "#lib/model/geohash.ts";

	let newLabel = $state("");
	let renameId = $state<string | null>(null);
	let renameText = $state("");
	let deleteId = $state<string | null>(null);

	$effect(() => {
		const pid = page.data.ourProfileId;
		if (pid === undefined || pid === null) return;
		void savedLocationsStore.load(String(pid));
	});

	const currentGeohash = $derived(preferencesSnapshot().geohash);

	async function saveCurrentLocation(): Promise<void> {
		if (!currentGeohash) return;
		const coords = decodeGeohash(currentGeohash);
		const created = await savedLocationsStore.addLocation({
			label: newLabel,
			geohash: currentGeohash,
			lat: coords.lat,
			lon: coords.lon,
		});
		if (created) newLabel = "";
	}

	async function useLocation(geohash: string): Promise<void> {
		await setPreferences({ geohash, autoUpdateLocation: false });
	}

	async function confirmRename(): Promise<void> {
		if (!renameId) return;
		const ok = await savedLocationsStore.renameLocation(
			renameId,
			renameText,
		);
		if (ok) {
			renameId = null;
			renameText = "";
		}
	}

	async function confirmDelete(): Promise<void> {
		if (!deleteId) return;
		await savedLocationsStore.deleteLocation(deleteId);
		deleteId = null;
	}
</script>

<div class="flex flex-col gap-4">
	<div class="rounded-2xl border border-border bg-card p-4">
		<p class="text-sm text-muted-foreground">
			{t("settings.savedLocations.description")}
		</p>
		<p class="mt-2 text-xs text-muted-foreground">
			{t("settings.savedLocations.backupNotice")}
		</p>
		{#if !currentGeohash}
			<p class="mt-3 text-xs text-muted-foreground">
				{t("settings.savedLocations.noCurrentLocation")}
			</p>
		{:else}
			<div class="mt-3 flex gap-2">
				<Input
					bind:value={newLabel}
					placeholder={t("settings.savedLocations.labelPlaceholder")}
					aria-label={t("settings.savedLocations.labelPlaceholder")}
				/>
				<Button
					type="button"
					onclick={() => void saveCurrentLocation()}
				>
					{t("settings.savedLocations.addCurrent")}
				</Button>
			</div>
		{/if}
	</div>

	{#if savedLocationsStore.locations.length === 0}
		<p class="py-8 text-center text-sm text-muted-foreground">
			{t("settings.savedLocations.empty")}
		</p>
	{:else}
		<div class="flex flex-col gap-2">
			{#each savedLocationsStore.locations as loc, index (loc.id)}
				<div
					class="flex flex-col gap-2 rounded-2xl border border-border bg-card p-3"
				>
					{#if renameId === loc.id}
						<div class="flex gap-2">
							<Input bind:value={renameText} class="flex-1" />
							<Button
								type="button"
								size="sm"
								onclick={() => void confirmRename()}
							>
								{t("settings.savedLocations.save")}
							</Button>
						</div>
					{:else}
						{@const coords = locationCoordinates(loc)}
						<div class="flex items-center gap-2">
							<MapPinIcon
								weight="fill"
								class="size-4 shrink-0 text-primary"
							/>
							<div class="min-w-0 flex-1">
								<p class="truncate text-sm font-medium">
									{loc.label}
								</p>
								<p class="truncate font-mono text-xs text-muted-foreground">
									{formatCoordinates(coords.lat, coords.lon)}
								</p>
							</div>
						</div>
						<div class="flex flex-wrap gap-1.5">
							<Button
								type="button"
								size="sm"
								variant={currentGeohash === loc.geohash
									? "default"
									: "secondary"}
								onclick={() => void useLocation(loc.geohash)}
							>
								{t("settings.savedLocations.select")}
							</Button>
							<Button
								type="button"
								size="icon-sm"
								variant="ghost"
								aria-label={loc.isFavorite
									? t("browse.savedPlaces.unfavorite")
									: t("browse.savedPlaces.favorite")}
								onclick={() =>
									void savedLocationsStore.toggleFavorite(
										loc.id,
									)}
							>
								<StarIcon
									weight={loc.isFavorite ? "fill" : "regular"}
									class={[
										"size-4",
										{ "text-primary": loc.isFavorite },
									]}
								/>
							</Button>
							<Button
								type="button"
								size="icon-sm"
								variant="ghost"
								disabled={index === 0}
								aria-label={t(
									"settings.savedLocations.moveUp",
								)}
								onclick={() =>
									void savedLocationsStore.moveLocation(
										loc.id,
										"up",
									)}
							>
								<ArrowUpIcon class="size-4" />
							</Button>
							<Button
								type="button"
								size="icon-sm"
								variant="ghost"
								disabled={index ===
									savedLocationsStore.locations.length - 1}
								aria-label={t(
									"settings.savedLocations.moveDown",
								)}
								onclick={() =>
									void savedLocationsStore.moveLocation(
										loc.id,
										"down",
									)}
							>
								<ArrowDownIcon class="size-4" />
							</Button>
							<Button
								type="button"
								size="icon-sm"
								variant="ghost"
								aria-label={t(
									"settings.savedLocations.rename",
								)}
								onclick={() => {
									renameId = loc.id;
									renameText = loc.label;
								}}
							>
								<PencilSimpleIcon class="size-4" />
							</Button>
							<Button
								type="button"
								size="icon-sm"
								variant="ghost"
								aria-label={t(
									"settings.savedLocations.delete",
								)}
								onclick={() => (deleteId = loc.id)}
							>
								<TrashIcon class="size-4" />
							</Button>
						</div>
					{/if}
				</div>
			{/each}
		</div>
	{/if}
</div>

<AlertDialog.Root
	bind:open={
		() => deleteId !== null,
		(v) => {
			if (!v) deleteId = null;
		}
	}
>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>
				{t("settings.savedLocations.deleteTitle")}
			</AlertDialog.Title>
			<AlertDialog.Description>
				{t("settings.savedLocations.deleteDescription")}
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel>
				{t("settings.savedLocations.cancel")}
			</AlertDialog.Cancel>
			<AlertDialog.Action onclick={() => void confirmDelete()}>
				{t("settings.savedLocations.delete")}
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
