<script lang="ts">
	import {
		preferencesSnapshot,
		setPreferences,
	} from "#lib/app-data/preferences.svelte.ts";
	import {
		type AnimationMode,
		type FontFamily,
		type FontSizePreset,
		systemPrefersReducedMotion,
	} from "#lib/appearance/apply.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import { t } from "#lib/i18n/index.ts";

	const prefs = $derived(preferencesSnapshot());
	const osReduced = $derived(systemPrefersReducedMotion());

	const families: readonly { id: FontFamily; label: string }[] = [
		{ id: "ibm-plex-sans", label: "ibm plex sans" },
		{ id: "system", label: "system" },
		{ id: "serif", label: "serif" },
		{ id: "mono", label: "mono" },
	];

	const sizes: readonly { id: FontSizePreset; label: string }[] = $derived([
		{ id: "small", label: t("settings.appearance.typography.small") },
		{ id: "default", label: t("settings.appearance.typography.default") },
		{ id: "large", label: t("settings.appearance.typography.large") },
		{ id: "xl", label: t("settings.appearance.typography.xl") },
	]);

	const motions: readonly { id: AnimationMode; label: string }[] = $derived([
		{ id: "normal", label: t("settings.appearance.animation.normal") },
		{ id: "smooth", label: t("settings.appearance.animation.smooth") },
		{ id: "reduced", label: t("settings.appearance.animation.reduced") },
	]);
</script>

<div class="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4">
	<div>
		<p class="text-sm font-semibold">
			{t("settings.appearance.typography.title")}
		</p>
		<p class="text-xs text-muted-foreground">
			{t("settings.appearance.typography.description")}
		</p>
	</div>

	<div class="flex flex-wrap gap-1.5">
		{#each families as fam (fam.id)}
			<Button
				type="button"
				size="sm"
				variant={prefs.fontFamily === fam.id ? "default" : "secondary"}
				onclick={() => void setPreferences({ fontFamily: fam.id })}
			>
				{fam.label}
			</Button>
		{/each}
	</div>

	<div class="flex flex-wrap gap-1.5">
		{#each sizes as sz (sz.id)}
			<Button
				type="button"
				size="sm"
				variant={prefs.fontSizePreset === sz.id
					? "default"
					: "secondary"}
				onclick={() => void setPreferences({ fontSizePreset: sz.id })}
			>
				{sz.label}
			</Button>
		{/each}
	</div>

	<div class="rounded-xl border border-border bg-muted/40 p-3">
		<p class="text-sm font-semibold">
			{t("settings.appearance.typography.previewHeading")}
		</p>
		<p class="mt-1 text-xs text-muted-foreground">
			{t("settings.appearance.typography.previewBody")}
		</p>
	</div>
</div>

<div class="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4">
	<div>
		<p class="text-sm font-semibold">
			{t("settings.appearance.animation.title")}
		</p>
		<p class="text-xs text-muted-foreground">
			{t("settings.appearance.animation.description")}
		</p>
	</div>

	<div class="flex flex-wrap gap-1.5">
		{#each motions as m (m.id)}
			<Button
				type="button"
				size="sm"
				variant={prefs.animationMode === m.id ? "default" : "secondary"}
				onclick={() => void setPreferences({ animationMode: m.id })}
			>
				{m.label}
			</Button>
		{/each}
	</div>

	{#if osReduced}
		<p class="rounded-xl border border-border bg-muted/40 p-2 text-xs text-muted-foreground">
			{t("settings.appearance.animation.systemOverride")}
		</p>
	{/if}
</div>
