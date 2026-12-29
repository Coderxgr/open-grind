<script lang="ts">
	import { page } from "$app/state";
	import { untrack } from "svelte";

	import { preferencesSnapshot } from "#lib/app-data/preferences.svelte.ts";
	import { favoriteFoldersStore } from "#lib/browse/phase03/favorite-folders.svelte.ts";
	import { filterPresetsStore } from "#lib/browse/phase03/filter-presets.svelte.ts";
	import { savedLocationsStore } from "#lib/browse/phase03/saved-locations.svelte.ts";
	import DataRefreshControl from "#lib/components/feedback/DataRefreshControl.svelte";
	import LocationGate from "#lib/components/location-chooser/LocationGate.svelte";
	import { registerGhostFixup } from "#lib/components/navigation/stack/screen-root.ts";
	import PageTitle from "#lib/components/shared/PageTitle.svelte";
	import ScrollToTopButton from "#lib/components/shared/ScrollToTopButton.svelte";
	import { gridState } from "#lib/grid/grid-state.svelte.ts";
	import { t } from "#lib/i18n/index.ts";
	import { restoreScrollOnce } from "#lib/util/scroll-restore.svelte.ts";
	import type { RenderedGridProfile } from "#lib/grid/grid.ts";
	import CompactProfileList from "./CompactProfileList.svelte";
	import FavoriteFoldersBar from "./FavoriteFoldersBar.svelte";
	import FolderPickerDialog from "./FolderPickerDialog.svelte";
	import { revealedGridScrollTop, revealInGhostGrid } from "./grid-reveal";
	import Grid from "./Grid.svelte";
	import ProfileComparisonDialog from "./ProfileComparisonDialog.svelte";
	import QuickProfileActionSheet from "./QuickProfileActionSheet.svelte";
	import TopBar from "./top-bar/TopBar.svelte";

	let gridContainer: HTMLElement | null = $state(null);
	let grid: ReturnType<typeof Grid> | undefined = $state();
	let actionProfile = $state<RenderedGridProfile | null>(null);
	let actionOpen = $state(false);
	let folderProfile = $state<RenderedGridProfile | null>(null);
	let folderOpen = $state(false);

	const viewMode = $derived(preferencesSnapshot().browseViewMode);
	const displayProfiles = $derived(
		gridState.filters?.current?.isFavorite === true
			? gridState.profiles.filter((p) =>
					favoriteFoldersStore.matchesFilter(p.id),
				)
			: gridState.profiles,
	);

	function openQuickAction(profile: RenderedGridProfile): void {
		actionProfile = profile;
		actionOpen = true;
	}

	function openFolderPicker(profile: RenderedGridProfile): void {
		folderProfile = profile;
		folderOpen = true;
	}

	$effect(() => {
		const rawPid = page.data.ourProfileId;
		if (rawPid === undefined || rawPid === null) return;
		const pid = String(rawPid);
		untrack(() => {
			void filterPresetsStore.load(pid);
			void favoriteFoldersStore.load(pid);
			void savedLocationsStore.load(pid);
		});
	});

	restoreScrollOnce({
		container: () => gridContainer,
		state: gridState,
		resolveTop: ({ scroller, savedTop }) => {
			const revealId = gridState.consumeReveal();
			if (revealId === null) return savedTop;
			return revealedGridScrollTop({
				scroller,
				savedTop,
				index: gridState.indexInProfiles(revealId),
			});
		},
	});

	$effect(() =>
		registerGhostFixup({
			path: "/",
			fixup: (ghost) => {
				const profileId = gridState.revealProfileId;
				if (profileId === null) return;
				revealInGhostGrid({
					ghost,
					profileId,
					index: gridState.indexInProfiles(profileId),
				});
			},
		}),
	);

	$effect(() =>
		gridState.onStartOver(() => {
			if (gridContainer) gridContainer.scrollTop = 0;
		}),
	);
</script>

<PageTitle page={t("shell.navBar.tabs.browse")} />
<LocationGate heading={t("shell.navBar.tabs.browse")}>
	{#snippet children({ geohash })}
		<main class="screen-nav-host">
			<h1 class="sr-only">{t("shell.navBar.tabs.browse")}</h1>
			<TopBar />
			{#if !gridState.loading && !gridState.error}
				<DataRefreshControl
					container={gridContainer}
					updating={gridState.refreshing}
					failed={gridState.refreshFailed}
					position="top"
					onrefresh={() =>
						void gridState.refresh({ keepLoadedPages: false })}
				/>
			{/if}
			<div
				data-slot="grid-scroller"
				class="pull-scroller scroll-pt-header-clear-17 scroll-pb-nav-clear"
				bind:this={gridContainer}
				onscroll={() =>
					(gridState.scrollY = gridContainer?.scrollTop ?? 0)}
			>
				<div
					data-slot="grid-content"
					data-refresh-content
					class="@container/photo-grid min-h-overscrollable flex flex-col gap-4 px-4 pt-header-clear-17 pb-nav-clear"
				>
					{#if gridState.filters?.current?.isFavorite === true}
						<FavoriteFoldersBar />
					{/if}
					{#if viewMode === "compact"}
						<CompactProfileList
							profiles={displayProfiles}
							onQuickAction={openQuickAction}
						/>
					{:else}
						<Grid
							bind:this={grid}
							{geohash}
							onQuickAction={openQuickAction}
						/>
					{/if}
				</div>
			</div>
			<ScrollToTopButton
				container={gridContainer}
				class="bottom-nav-clear"
				onjump={({ keyboardFocused }) => {
					if (keyboardFocused) grid?.focusFirstCard();
				}}
			/>
		</main>
	{/snippet}
</LocationGate>
<QuickProfileActionSheet
	bind:open={actionOpen}
	profile={actionProfile}
	onOpenFolderPicker={openFolderPicker}
/>
<FolderPickerDialog
	bind:open={folderOpen}
	profileId={folderProfile?.id ?? null}
	isFavorite={folderProfile?.isFavorite ?? false}
/>
<ProfileComparisonDialog />
