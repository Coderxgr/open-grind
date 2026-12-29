<script lang="ts">
	import CopyIcon from "phosphor-svelte/lib/CopyIcon";
	import TrashIcon from "phosphor-svelte/lib/TrashIcon";
	import { untrack } from "svelte";

	import {
		preferencesSnapshot,
		setPreferences,
	} from "#lib/app-data/preferences.svelte.ts";
	import {
		contrastRatio,
		normalizeHexColor,
		pickReadableForeground,
	} from "#lib/appearance/contrast.ts";
	import { appearanceState } from "#lib/appearance/state.svelte.ts";
	import {
		type CustomTheme,
		getThemePreset,
		MAX_CUSTOM_THEMES,
		type ThemeTokens,
	} from "#lib/appearance/themes.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import { Input } from "#lib/components/ui/input/index.ts";
	import { t } from "#lib/i18n/index.ts";

	const prefs = $derived(preferencesSnapshot());

	let name = $state("");
	let previewing = $state(false);
	let errorText = $state<string | null>(null);
	let draft = $state<ThemeTokens>(
		untrack(() => ({
			...getThemePreset(preferencesSnapshot().themePresetId).tokens,
		})),
	);

	const bgFgRatio = $derived(
		contrastRatio(draft.foreground, draft.background),
	);
	const lowContrast = $derived(bgFgRatio < 4.5);

	function updateColor(key: keyof ThemeTokens, raw: string): void {
		const norm = normalizeHexColor(raw);
		if (!norm) {
			errorText = t("settings.appearance.customTheme.invalidHex");
			return;
		}
		errorText = null;
		draft = { ...draft, [key]: norm };
		if (previewing) {
			appearanceState.setDraftPreview(draft, true);
		}
	}

	function togglePreview(): void {
		if (previewing) {
			previewing = false;
			appearanceState.clearDraftPreview();
		} else {
			previewing = true;
			appearanceState.setDraftPreview(draft, true);
		}
	}

	function autoFixContrast(): void {
		draft = {
			...draft,
			foreground: pickReadableForeground(draft.background),
			cardForeground: pickReadableForeground(draft.card),
			popoverForeground: pickReadableForeground(draft.popover),
			primaryForeground: pickReadableForeground(draft.primary),
			secondaryForeground: pickReadableForeground(draft.secondary),
			accentForeground: pickReadableForeground(draft.accent),
		};
		if (previewing) appearanceState.setDraftPreview(draft, true);
	}

	async function saveTheme(): Promise<void> {
		const cleanName = name.trim();
		if (!cleanName || prefs.customThemes.length >= MAX_CUSTOM_THEMES) {
			return;
		}
		const ts = Date.now();
		const created: CustomTheme = {
			id: `custom-${crypto.randomUUID()}`,
			name: cleanName.slice(0, 60),
			baseThemeId: prefs.themePresetId,
			isDark: contrastRatio("#ffffff", draft.background) >= 4.5,
			tokens: {
				...draft,
				primaryForeground: pickReadableForeground(draft.primary),
				secondaryForeground: pickReadableForeground(draft.secondary),
				accentForeground: pickReadableForeground(draft.accent),
			},
			createdAt: ts,
			updatedAt: ts,
		};
		previewing = false;
		appearanceState.clearDraftPreview();
		name = "";
		await setPreferences({
			customThemes: [...prefs.customThemes, created],
			themeSource: "custom",
			activeCustomThemeId: created.id,
			dynamicColorsEnabled: false,
		});
	}

	function applyCustom(id: string): void {
		void setPreferences({
			themeSource: "custom",
			activeCustomThemeId: id,
			dynamicColorsEnabled: false,
		});
	}

	function duplicateCustom(theme: CustomTheme): void {
		if (prefs.customThemes.length >= MAX_CUSTOM_THEMES) return;
		const ts = Date.now();
		const copy: CustomTheme = {
			...theme,
			id: `custom-${crypto.randomUUID()}`,
			name: `${theme.name} Copy`.slice(0, 60),
			tokens: { ...theme.tokens },
			createdAt: ts,
			updatedAt: ts,
		};
		void setPreferences({ customThemes: [...prefs.customThemes, copy] });
	}

	function deleteCustom(id: string): void {
		const next = prefs.customThemes.filter((item) => item.id !== id);
		const clearingActive = prefs.activeCustomThemeId === id;
		void setPreferences({
			customThemes: next,
			...(clearingActive
				? { themeSource: "preset", activeCustomThemeId: null }
				: {}),
		});
	}

	const fields: { key: keyof ThemeTokens; label: string }[] = $derived([
		{ key: "primary", label: t("settings.appearance.customTheme.primary") },
		{
			key: "secondary",
			label: t("settings.appearance.customTheme.secondary"),
		},
		{ key: "accent", label: t("settings.appearance.customTheme.accent") },
		{
			key: "background",
			label: t("settings.appearance.customTheme.background"),
		},
		{ key: "card", label: t("settings.appearance.customTheme.card") },
		{
			key: "foreground",
			label: t("settings.appearance.customTheme.foreground"),
		},
		{
			key: "mutedForeground",
			label: t("settings.appearance.customTheme.mutedForeground"),
		},
		{ key: "border", label: t("settings.appearance.customTheme.border") },
	]);
</script>

<div class="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4">
	<div>
		<p class="text-sm font-semibold">
			{t("settings.appearance.customTheme.title")}
		</p>
		<p class="text-xs text-muted-foreground">
			{t("settings.appearance.customTheme.description")}
		</p>
	</div>

	<Input
		bind:value={name}
		placeholder={t("settings.appearance.customTheme.namePlaceholder")}
	/>

	<div class="grid grid-cols-2 gap-2">
		{#each fields as field (field.key)}
			<label class="flex flex-col gap-1 text-xs">
				<span class="text-muted-foreground">{field.label}</span>
				<div class="flex items-center gap-1.5">
					<input
						type="color"
						value={draft[field.key]}
						oninput={(e) =>
							updateColor(
								field.key,
								(e.currentTarget).value,
							)}
						class="h-8 w-8 shrink-0 cursor-pointer rounded border border-border bg-transparent p-0"
					/>
					<Input
						value={draft[field.key]}
						onchange={(e) =>
							updateColor(
								field.key,
								(e.currentTarget as HTMLInputElement).value,
							)}
						class="h-8 font-mono text-xs"
					/>
				</div>
			</label>
		{/each}
	</div>

	{#if errorText}
		<p class="text-xs text-destructive">{errorText}</p>
	{/if}
	{#if lowContrast}
		<div class="flex items-center justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive/10 p-2 text-xs">
			<span>
				{t("settings.appearance.customTheme.contrastWarning")} ({bgFgRatio.toFixed(1)}:1)
			</span>
			<Button type="button" size="sm" variant="outline" onclick={autoFixContrast}>
				{t("settings.appearance.customTheme.autoFix")}
			</Button>
		</div>
	{/if}

	<div class="flex flex-wrap gap-2">
		<Button type="button" size="sm" variant="secondary" onclick={togglePreview}>
			{previewing
				? t("settings.appearance.customTheme.cancelPreview")
				: t("settings.appearance.customTheme.preview")}
		</Button>
		<Button type="button" size="sm" onclick={() => void saveTheme()}>
			{t("settings.appearance.customTheme.save")}
		</Button>
	</div>

	{#if prefs.customThemes.length > 0}
		<div class="flex flex-col gap-1.5 pt-1">
			{#each prefs.customThemes as theme (theme.id)}
				<div class="flex items-center justify-between gap-2 rounded-xl border border-border p-2">
					<span class="truncate text-xs font-medium">{theme.name}</span>
					<div class="flex gap-1">
						<Button
							type="button"
							size="sm"
							variant={prefs.themeSource === "custom" &&
							prefs.activeCustomThemeId === theme.id
								? "default"
								: "secondary"}
							onclick={() => applyCustom(theme.id)}
						>
							{t("settings.appearance.customTheme.apply")}
						</Button>
						<Button
							type="button"
							size="icon-sm"
							variant="ghost"
							aria-label={t("settings.appearance.customTheme.duplicate")}
							onclick={() => duplicateCustom(theme)}
						>
							<CopyIcon class="size-3.5" />
						</Button>
						<Button
							type="button"
							size="icon-sm"
							variant="ghost"
							aria-label={t("settings.appearance.customTheme.delete")}
							onclick={() => deleteCustom(theme.id)}
						>
							<TrashIcon class="size-3.5" />
						</Button>
					</div>
				</div>
			{/each}
		</div>
	{/if}
</div>
