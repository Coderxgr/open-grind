<script lang="ts">
	import CheckIcon from "phosphor-svelte/lib/CheckIcon";

	import {
		preferencesSnapshot,
		setPreferences,
	} from "#lib/app-data/preferences.svelte.ts";
	import {
		THEME_PRESETS,
		type ThemeCategory,
	} from "#lib/appearance/themes.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import { t } from "#lib/i18n/index.ts";

	type Filter = "all" | ThemeCategory;

	let filter = $state<Filter>("all");
	const prefs = $derived(preferencesSnapshot());
	const activeId = $derived(
		prefs.dynamicColorsEnabled || prefs.themeSource === "custom"
			? null
			: prefs.themePresetId,
	);

	const filtered = $derived(
		filter === "all"
			? THEME_PRESETS
			: THEME_PRESETS.filter((preset) => preset.category === filter),
	);

	function selectPreset(id: string): void {
		void setPreferences({
			themeSource: "preset",
			themePresetId: id,
			dynamicColorsEnabled: false,
			activeCustomThemeId: null,
		});
	}
</script>

<div class="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4">
	<div>
		<p class="text-sm font-semibold">
			{t("settings.appearance.presets.title")}
		</p>
		<p class="text-xs text-muted-foreground">
			{t("settings.appearance.presets.description")}
		</p>
	</div>

	<div class="flex gap-1.5 overflow-x-auto pb-1">
		{#each [
			{ id: "all", label: t("settings.appearance.presets.filterAll") },
			{ id: "dark", label: t("settings.appearance.presets.filterDark") },
			{ id: "light", label: t("settings.appearance.presets.filterLight") },
			{
				id: "colorful",
				label: t("settings.appearance.presets.filterColorful"),
			},
			{
				id: "high-contrast",
				label: t("settings.appearance.presets.filterHighContrast"),
			},
		] as chip (chip.id)}
			<Button
				type="button"
				size="sm"
				class="shrink-0"
				variant={filter === chip.id ? "default" : "secondary"}
				onclick={() => (filter = chip.id as Filter)}
			>
				{chip.label}
			</Button>
		{/each}
	</div>

	<div class="grid grid-cols-2 gap-2">
		{#each filtered as preset (preset.id)}
			{@const selected = activeId === preset.id}
			<button
				type="button"
				aria-pressed={selected}
				onclick={() => selectPreset(preset.id)}
				class={[
					"flex flex-col gap-2 rounded-xl border p-2.5 text-start transition-colors",
					{
						"border-primary ring-2 ring-primary/40": selected,
						"border-border": !selected,
					},
				]}
				style:background-color={preset.tokens.background}
				style:color={preset.tokens.foreground}
			>
				<div class="flex items-center justify-between gap-1">
					<span class="truncate text-xs font-semibold">
						{preset.name}
					</span>
					{#if selected}
						<CheckIcon class="size-3.5 shrink-0" />
					{/if}
				</div>
				<div class="flex items-center gap-1">
					<span
						class="size-4 rounded-full border border-white/20"
						style:background-color={preset.tokens.primary}
					></span>
					<span
						class="size-4 rounded-full border border-white/20"
						style:background-color={preset.tokens.card}
					></span>
					<span
						class="size-4 rounded-full border border-white/20"
						style:background-color={preset.tokens.bubbleIn}
					></span>
					<span
						class="size-4 rounded-full border border-white/20"
						style:background-color={preset.tokens.bubbleOut}
					></span>
				</div>
			</button>
		{/each}
	</div>
</div>
