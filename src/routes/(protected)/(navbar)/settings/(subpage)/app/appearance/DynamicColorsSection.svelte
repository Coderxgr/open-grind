<script lang="ts">
	import { onMount } from "svelte";

	import {
		preferencesSnapshot,
		setPreferences,
	} from "#lib/app-data/preferences.svelte.ts";
	import { appearanceState } from "#lib/appearance/state.svelte.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import { Switch } from "#lib/components/ui/switch/index.ts";
	import { t } from "#lib/i18n/index.ts";

	const prefs = $derived(preferencesSnapshot());
	const status = $derived(appearanceState.dynamicStatus);

	onMount(() => {
		void appearanceState.refreshDynamicColors();
	});

	function toggle(enabled: boolean): void {
		void setPreferences({
			dynamicColorsEnabled: enabled,
			themeSource: enabled ? "dynamic" : "preset",
		});
	}
</script>

<div class="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4">
	<div class="flex items-start justify-between gap-3">
		<div>
			<p class="text-sm font-semibold">
				{t("settings.appearance.dynamicColors.title")}
			</p>
			<p class="text-xs text-muted-foreground">
				{t("settings.appearance.dynamicColors.description")}
			</p>
		</div>
		<Switch
			checked={prefs.dynamicColorsEnabled}
			disabled={!status.available}
			onCheckedChange={toggle}
			aria-label={t("settings.appearance.dynamicColors.enable")}
		/>
	</div>

	<p class="text-xs text-muted-foreground">
		{status.available
			? t("settings.appearance.dynamicColors.available")
			: t("settings.appearance.dynamicColors.unavailable")}
	</p>

	{#if status.available && status.palette}
		<div class="flex flex-wrap items-center gap-1.5">
			{#each [
				status.palette.accent1_500,
				status.palette.accent1_200,
				status.palette.accent2_500,
				status.palette.neutral1_900,
				status.palette.neutral1_50,
			] as swatch, i (i)}
				<span
					class="size-6 rounded-full border border-border"
					style:background-color={swatch}
					title={swatch}
				></span>
			{/each}
			<Button
				type="button"
				size="sm"
				variant="outline"
				class="ms-auto"
				onclick={() => void appearanceState.refreshDynamicColors()}
			>
				{t("settings.appearance.dynamicColors.refresh")}
			</Button>
		</div>
	{/if}
</div>
