<script lang="ts">
	import CaretRightIcon from "phosphor-svelte/lib/CaretRightIcon";

	import {
		type AlbumGridColumns,
		type BrowseViewMode,
		type CardDensity,
		preferencesSnapshot,
		type ProfileGridColumns,
		setPreferences,
	} from "#lib/app-data/preferences.svelte.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import * as Item from "#lib/components/ui/item/index.ts";
	import { t } from "#lib/i18n/index.ts";

	const prefs = $derived(preferencesSnapshot());

	const profileColOptions: readonly {
		value: ProfileGridColumns;
		label: string;
	}[] = $derived([
		{ value: "2", label: t("settings.grid.profileColumns.two") },
		{ value: "3", label: t("settings.grid.profileColumns.three") },
		{ value: "4", label: t("settings.grid.profileColumns.four") },
		{ value: "5", label: t("settings.grid.profileColumns.five") },
		{ value: "auto", label: t("settings.grid.profileColumns.auto") },
	]);

	const densityOptions: readonly { value: CardDensity; label: string }[] =
		$derived([
			{
				value: "comfortable",
				label: t("settings.grid.cardDensity.comfortable"),
			},
			{ value: "compact", label: t("settings.grid.cardDensity.compact") },
		]);

	const albumColOptions: readonly { value: AlbumGridColumns; label: string }[] =
		$derived([
			{ value: "2", label: t("settings.grid.albumColumns.two") },
			{ value: "3", label: t("settings.grid.albumColumns.three") },
		]);

	const viewModeOptions: readonly { value: BrowseViewMode; label: string }[] =
		$derived([
			{ value: "grid", label: t("settings.grid.viewMode.grid") },
			{ value: "compact", label: t("settings.grid.viewMode.compact") },
		]);
</script>

<div class="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4">
	<p class="text-sm font-semibold">{t("settings.grid.title")}</p>

	<div class="flex flex-col gap-1.5">
		<p class="text-sm font-medium">
			{t("settings.grid.profileColumns.title")}
		</p>
		<p class="text-xs text-muted-foreground">
			{t("settings.grid.profileColumns.description")}
		</p>
		<div
			role="radiogroup"
			aria-label={t("settings.grid.profileColumns.title")}
			class="flex flex-wrap gap-1.5 pt-1"
		>
			{#each profileColOptions as opt (opt.value)}
				<Button
					type="button"
					size="sm"
					role="radio"
					aria-checked={prefs.profileGridColumns === opt.value}
					variant={prefs.profileGridColumns === opt.value
						? "default"
						: "secondary"}
					onclick={() =>
						void setPreferences({ profileGridColumns: opt.value })}
				>
					{opt.label}
				</Button>
			{/each}
		</div>
	</div>

	<div class="flex flex-col gap-1.5">
		<p class="text-sm font-medium">
			{t("settings.grid.cardDensity.title")}
		</p>
		<p class="text-xs text-muted-foreground">
			{t("settings.grid.cardDensity.description")}
		</p>
		<div
			role="radiogroup"
			aria-label={t("settings.grid.cardDensity.title")}
			class="flex flex-wrap gap-1.5 pt-1"
		>
			{#each densityOptions as opt (opt.value)}
				<Button
					type="button"
					size="sm"
					role="radio"
					aria-checked={prefs.cardDensity === opt.value}
					variant={prefs.cardDensity === opt.value
						? "default"
						: "secondary"}
					onclick={() =>
						void setPreferences({ cardDensity: opt.value })}
				>
					{opt.label}
				</Button>
			{/each}
		</div>
	</div>

	<div class="flex flex-col gap-1.5">
		<p class="text-sm font-medium">
			{t("settings.grid.albumColumns.title")}
		</p>
		<p class="text-xs text-muted-foreground">
			{t("settings.grid.albumColumns.description")}
		</p>
		<div
			role="radiogroup"
			aria-label={t("settings.grid.albumColumns.title")}
			class="flex flex-wrap gap-1.5 pt-1"
		>
			{#each albumColOptions as opt (opt.value)}
				<Button
					type="button"
					size="sm"
					role="radio"
					aria-checked={prefs.albumGridColumns === opt.value}
					variant={prefs.albumGridColumns === opt.value
						? "default"
						: "secondary"}
					onclick={() =>
						void setPreferences({ albumGridColumns: opt.value })}
				>
					{opt.label}
				</Button>
			{/each}
		</div>
	</div>

	<div class="flex flex-col gap-1.5">
		<p class="text-sm font-medium">{t("settings.grid.viewMode.title")}</p>
		<p class="text-xs text-muted-foreground">
			{t("settings.grid.viewMode.description")}
		</p>
		<div
			role="radiogroup"
			aria-label={t("settings.grid.viewMode.title")}
			class="flex flex-wrap gap-1.5 pt-1"
		>
			{#each viewModeOptions as opt (opt.value)}
				<Button
					type="button"
					size="sm"
					role="radio"
					aria-checked={prefs.browseViewMode === opt.value}
					variant={prefs.browseViewMode === opt.value
						? "default"
						: "secondary"}
					onclick={() =>
						void setPreferences({ browseViewMode: opt.value })}
				>
					{opt.label}
				</Button>
			{/each}
		</div>
	</div>
</div>

<Item.Root>
	{#snippet child({ props })}
		<a href="/settings/app/saved-locations" {...props}>
			<Item.Content>
				<Item.Title>{t("settings.savedLocations.title")}</Item.Title>
				<Item.Description>
					{t("settings.savedLocations.description")}
				</Item.Description>
			</Item.Content>
			<Item.Actions>
				<CaretRightIcon class="size-4 text-muted-foreground" />
			</Item.Actions>
		</a>
	{/snippet}
</Item.Root>
