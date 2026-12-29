<script lang="ts">
	import ColumnsIcon from "phosphor-svelte/lib/ColumnsIcon";
	import ListIcon from "phosphor-svelte/lib/ListIcon";
	import SlidersHorizontalIcon from "phosphor-svelte/lib/SlidersHorizontalIcon";
	import SquaresFourIcon from "phosphor-svelte/lib/SquaresFourIcon";

	import {
		preferencesSnapshot,
		setPreferences,
	} from "#lib/app-data/preferences.svelte.ts";
	import { comparisonStore } from "#lib/browse/phase03/comparison.svelte.ts";
	import CommandCenterTrigger from "#lib/components/command-center/CommandCenterTrigger.svelte";
	import QuickFiltersBar from "#lib/components/filters/QuickFiltersBar.svelte";
	import LocationChange from "#lib/components/location-chooser/LocationChange.svelte";
	import { Button } from "#lib/components/ui/button/index.ts";
	import { t } from "#lib/i18n/index.ts";
	import FilterPresetsDialog from "../FilterPresetsDialog.svelte";
	import GridFilters from "../GridFilters.svelte";
	import QuickFilters from "./QuickFilters.svelte";

	let openFilters = $state({ all: false, age: false, position: false });
	let presetsOpen = $state(false);

	const viewMode = $derived(preferencesSnapshot().browseViewMode);

	function toggleViewMode(): void {
		void setPreferences({
			browseViewMode: viewMode === "grid" ? "compact" : "grid",
		});
	}
</script>

<QuickFiltersBar>
	<LocationChange />
	<QuickFilters bind:openFilters />
	<Button
		type="button"
		variant="secondary"
		size="icon"
		class="shrink-0"
		aria-label={t("browse.presets.open")}
		onclick={() => (presetsOpen = true)}
	>
		<SlidersHorizontalIcon class="size-4" />
	</Button>
	<Button
		type="button"
		variant="secondary"
		size="icon"
		class="shrink-0"
		aria-label={t("browse.viewMode.toggleLabel")}
		aria-pressed={viewMode === "compact"}
		onclick={toggleViewMode}
	>
		{#if viewMode === "compact"}
			<SquaresFourIcon class="size-4" />
		{:else}
			<ListIcon class="size-4" />
		{/if}
	</Button>
	{#if comparisonStore.count > 0}
		<Button
			type="button"
			variant="default"
			size="sm"
			class="shrink-0 gap-1"
			onclick={() => (comparisonStore.open = true)}
		>
			<ColumnsIcon class="size-4" />
			{t("browse.comparison.open", { count: comparisonStore.count })}
		</Button>
	{/if}
	<CommandCenterTrigger />
</QuickFiltersBar>
<GridFilters bind:open={openFilters.all} />
<FilterPresetsDialog bind:open={presetsOpen} />
