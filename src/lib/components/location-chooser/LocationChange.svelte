<script lang="ts">
	import BookmarkSimpleIcon from "phosphor-svelte/lib/BookmarkSimpleIcon";
	import CheckIcon from "phosphor-svelte/lib/CheckIcon";
	import ClockCounterClockwiseIcon from "phosphor-svelte/lib/ClockCounterClockwiseIcon";
	import CrosshairIcon from "phosphor-svelte/lib/CrosshairIcon";
	import MapPinIcon from "phosphor-svelte/lib/MapPinIcon";
	import MapTrifoldIcon from "phosphor-svelte/lib/MapTrifoldIcon";
	import StarIcon from "phosphor-svelte/lib/StarIcon";

	import { showErrorToast } from "#lib/api/error-toast.ts";
	import {
		preferencesSnapshot,
		setPreferences,
	} from "#lib/app-data/preferences.svelte.ts";
	import {
		isValidCoordinatePair,
		locationCoordinates,
		matchesActiveLocation,
		type SavedLocation,
		savedLocationsStore,
	} from "#lib/browse/phase03/saved-locations.svelte.ts";
	import {
		insideQuickFilterBar,
		quickFilterChips,
	} from "#lib/components/filters/quick-filter-chips.svelte.ts";
	import LocationChooser from "#lib/components/location-chooser/LocationChooser.svelte";
	import SavedPlacesDialog from "#lib/components/location-chooser/SavedPlacesDialog.svelte";
	import { Button } from "#lib/components/ui/button/index.ts";
	import * as DropdownMenu from "#lib/components/ui/dropdown-menu/index.ts";
	import { t } from "#lib/i18n/index.ts";
	import { reportLocationFailure } from "#lib/location/location-feedback.ts";
	import { locationRequest } from "#lib/location/location-request.svelte.ts";
	import { decodeGeohash, encodeGeohash } from "#lib/model/geohash.ts";
	import { isMobilePlatform } from "#lib/platform/os.ts";

	let { class: className }: { class?: import("svelte/elements").ClassValue } =
		$props();

	const chips = insideQuickFilterBar() ? quickFilterChips() : undefined;
	const autoUpdatingId = $props.id();
	const MAX_MENU_FAVORITES = 4;
	const MAX_MENU_RECENTS = 4;

	let menuOpen = $state(false);
	let pinPos: { lat: number; lon: number } | undefined = $state();
	let geoMapPickerOpen = $state(false);
	let savedPlacesOpen = $state(false);
	let switchEpoch = 0;

	const prefs = $derived(preferencesSnapshot());
	const autoUpdateLocation = $derived(prefs.autoUpdateLocation);
	const activeGeohash = $derived(prefs.geohash);
	const gpsAvailable = isMobilePlatform();
	const menuFavorites = $derived(
		savedLocationsStore.favorites.slice(0, MAX_MENU_FAVORITES),
	);
	const menuRecents = $derived(
		savedLocationsStore.recents.slice(0, MAX_MENU_RECENTS),
	);

	async function onSubmit(submission: {
		geohash: string;
		autoUpdateLocation: boolean;
	}): Promise<void> {
		const epoch = ++switchEpoch;
		try {
			await setPreferences(submission);
		} catch (error) {
			if (epoch !== switchEpoch) return;
			console.error(error);
			showErrorToast({
				label: t("common.location.errors.saveFailed"),
				error,
			});
		}
	}

	async function useLiveLocation(): Promise<void> {
		menuOpen = false;
		if (!gpsAvailable) {
			showErrorToast({
				label: t("browse.locationChange.liveLocationUnavailable"),
				error: null,
			});
			return;
		}
		const epoch = ++switchEpoch;
		try {
			const outcome = await locationRequest.run({ prompt: true });
			if (epoch !== switchEpoch) return;
			if (outcome.status === "aborted") return;
			if (outcome.status !== "ok") {
				reportLocationFailure(outcome);
				return;
			}
			const geohash = encodeGeohash({
				lat: outcome.coords.lat,
				lon: outcome.coords.lon,
			});
			await setPreferences({ geohash, autoUpdateLocation: true });
		} catch (error) {
			if (epoch !== switchEpoch) return;
			showErrorToast({
				label: t("browse.locationChange.liveLocationFailed"),
				error,
			});
		}
	}

	function openPicker(): void {
		menuOpen = false;
		const geohash = preferencesSnapshot().geohash;
		pinPos = geohash ? decodeGeohash(geohash) : undefined;
		geoMapPickerOpen = true;
	}

	function openSavedPlaces(): void {
		menuOpen = false;
		savedPlacesOpen = true;
	}

	async function selectSavedPlace(loc: SavedLocation): Promise<void> {
		menuOpen = false;
		const coords = locationCoordinates(loc);
		if (!isValidCoordinatePair(coords.lat, coords.lon)) return;
		const epoch = ++switchEpoch;
		try {
			await setPreferences({
				geohash: loc.geohash,
				autoUpdateLocation: false,
			});
			if (epoch !== switchEpoch) return;
			void savedLocationsStore.markUsed(loc.id);
		} catch (error) {
			if (epoch !== switchEpoch) return;
			showErrorToast({
				label: t("common.location.errors.saveFailed"),
				error,
			});
		}
	}
</script>

<div class="relative flex shrink-0">
	<DropdownMenu.Root bind:open={menuOpen}>
		<DropdownMenu.Trigger>
			{#snippet child({ props })}
				<Button
					{...props}
					variant="secondary"
					class={[
						"relative w-11 overflow-clip transition-none *:absolute *:top-1/2 *:left-1/2 *:flex *:-translate-1/2 *:items-center *:justify-center *:gap-1.5 active:translate-y-px",
						className,
					]}
					aria-label={t("browse.locationChange.a11y.change")}
					aria-describedby={autoUpdateLocation
						? autoUpdatingId
						: undefined}
					{@attach chips?.chip("location")}
				>
					<MapPinIcon weight="fill" />
				</Button>
			{/snippet}
		</DropdownMenu.Trigger>

		<DropdownMenu.Content align="start" class="w-64 rounded-2xl p-1.5">
			<DropdownMenu.Item
				class="min-h-12 gap-2.5 rounded-xl"
				onclick={() => void useLiveLocation()}
			>
				<CrosshairIcon class="size-4 shrink-0 text-primary" />
				<span class="min-w-0 flex-1 truncate">
					{t("browse.locationChange.useLiveLocation")}
				</span>
				{#if autoUpdateLocation}
					<CheckIcon class="size-4 shrink-0 text-primary" />
				{/if}
			</DropdownMenu.Item>

			<DropdownMenu.Item
				class="min-h-12 gap-2.5 rounded-xl"
				onclick={openPicker}
			>
				<MapTrifoldIcon class="size-4 shrink-0 text-muted-foreground" />
				<span class="min-w-0 flex-1 truncate">
					{t("browse.locationChange.chooseOnMap")}
				</span>
			</DropdownMenu.Item>

			{#if menuFavorites.length > 0 || menuRecents.length > 0}
				<DropdownMenu.Separator />
				<DropdownMenu.Label
					class="px-2 py-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase"
				>
					{t("browse.locationChange.savedPlaces")}
				</DropdownMenu.Label>

				{#each menuFavorites as loc (loc.id)}
					{@const isActive =
						!autoUpdateLocation &&
						matchesActiveLocation(loc, activeGeohash)}
					<DropdownMenu.Item
						class="min-h-12 gap-2.5 rounded-xl"
						onclick={() => void selectSavedPlace(loc)}
					>
						<StarIcon
							weight="fill"
							class="size-4 shrink-0 text-primary"
						/>
						<span class="min-w-0 flex-1 truncate">{loc.label}</span>
						{#if isActive}
							<CheckIcon class="size-4 shrink-0 text-primary" />
						{/if}
					</DropdownMenu.Item>
				{/each}

				{#each menuRecents as loc (loc.id)}
					{@const isActive =
						!autoUpdateLocation &&
						matchesActiveLocation(loc, activeGeohash)}
					<DropdownMenu.Item
						class="min-h-12 gap-2.5 rounded-xl"
						onclick={() => void selectSavedPlace(loc)}
					>
						<ClockCounterClockwiseIcon
							class="size-4 shrink-0 text-muted-foreground"
						/>
						<span class="min-w-0 flex-1 truncate">{loc.label}</span>
						{#if isActive}
							<CheckIcon class="size-4 shrink-0 text-primary" />
						{/if}
					</DropdownMenu.Item>
				{/each}
			{/if}

			<DropdownMenu.Separator />
			<DropdownMenu.Item
				class="min-h-12 gap-2.5 rounded-xl"
				onclick={openSavedPlaces}
			>
				<BookmarkSimpleIcon
					class="size-4 shrink-0 text-muted-foreground"
				/>
				<span class="min-w-0 flex-1 truncate">
					{t("browse.locationChange.viewAllSaved")}
				</span>
			</DropdownMenu.Item>
		</DropdownMenu.Content>
	</DropdownMenu.Root>

	{#if autoUpdateLocation}
		<span
			data-slot="tracking-dot"
			class="pointer-events-none absolute inset-e-1.5 top-1.5 size-1 rounded-full bg-destructive"
		>
			<span id={autoUpdatingId} hidden>
				{t("browse.locationChange.a11y.autoUpdating")}
			</span>
		</span>
	{/if}
</div>

<LocationChooser
	{onSubmit}
	onOpenSavedPlaces={() => (savedPlacesOpen = true)}
	bind:open={geoMapPickerOpen}
	bind:pinPos
/>
<SavedPlacesDialog
	bind:open={savedPlacesOpen}
	onSelectLocation={selectSavedPlace}
/>
