<script lang="ts">
	import { onMount } from "svelte";
	import { toast } from "svelte-sonner";

	import {
		PRIORITIZED_LANGUAGES,
		type TranslationCapabilities,
		translationPrefs,
		translationProvider,
	} from "#lib/chat/phase02/translation.ts";
	import { Badge } from "#lib/components/ui/badge/index.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import { Label } from "#lib/components/ui/label/index.ts";
	import { Switch } from "#lib/components/ui/switch/index.ts";
	import { t } from "#lib/i18n/index.ts";

	let caps = $state<TranslationCapabilities | null>(null);
	let enabled = $state(translationPrefs.enabled);
	let defaultTarget = $state(translationPrefs.defaultTargetLang);
	let autoDetect = $state(translationPrefs.autoDetect);
	let wifiOnly = $state(translationPrefs.wifiOnlyDownloads);
	let cacheCount = $state(translationPrefs.getCacheCount());

	onMount(() => {
		void translationProvider.getCapabilities().then((next) => {
			caps = next;
		});
	});

	function setEnabled(next: boolean): void {
		enabled = next;
		translationPrefs.enabled = next;
	}

	function setTarget(next: string): void {
		defaultTarget = next;
		translationPrefs.defaultTargetLang = next;
	}

	function setAutoDetect(next: boolean): void {
		autoDetect = next;
		translationPrefs.autoDetect = next;
	}

	function setWifiOnly(next: boolean): void {
		wifiOnly = next;
		translationPrefs.wifiOnlyDownloads = next;
	}

	function clearCache(): void {
		translationPrefs.clearCache();
		cacheCount = 0;
		toast.success(t("settings.translation.cacheCleared"));
	}
</script>

<div class="flex flex-col gap-4 pb-24">
	<div class="flex flex-col gap-2 rounded-2xl border border-border bg-card p-4">
		<div class="flex items-center justify-between gap-2">
			<p class="text-sm font-medium">
				{t("settings.translation.engineStatus")}
			</p>
			<Badge variant="outline">
				{caps?.available
					? t("settings.translation.statusReady")
					: t("settings.translation.statusBlocked")}
			</Badge>
		</div>
		<p class="text-xs text-muted-foreground">
			{t("settings.translation.privacyNote")}
		</p>
		{#if !caps?.available}
			<p class="rounded-xl bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
				{t("settings.translation.blockedReason")}
			</p>
		{/if}
	</div>

	<div class="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4">
		<div class="flex items-center justify-between gap-2">
			<span class="text-sm">{t("settings.translation.enableOffline")}</span>
			<Switch
				checked={enabled}
				onCheckedChange={setEnabled}
				aria-label={t("settings.translation.enableOffline")}
			/>
		</div>

		<div class="flex flex-col gap-1 border-t border-border pt-3">
			<Label for="translation-default-target">
				{t("settings.translation.defaultTarget")}
			</Label>
			<select
				id="translation-default-target"
				value={defaultTarget}
				onchange={(e) => setTarget(e.currentTarget.value)}
				class="h-10 rounded-xl border border-input bg-background px-3 text-sm"
			>
				{#each PRIORITIZED_LANGUAGES as lang (lang.code)}
					<option value={lang.code}>{lang.name}</option>
				{/each}
			</select>
		</div>

		<div class="flex items-center justify-between gap-2 border-t border-border pt-3">
			<span class="text-sm">
				{t("settings.translation.autoDetect")}
			</span>
			<Switch
				checked={caps?.supportsAutoDetect ? autoDetect : false}
				disabled={!caps?.supportsAutoDetect}
				onCheckedChange={setAutoDetect}
				aria-label={t("settings.translation.autoDetect")}
			/>
		</div>

		<div class="flex items-center justify-between gap-2 border-t border-border pt-3">
			<span class="text-sm">
				{t("settings.translation.wifiOnlyModels")}
			</span>
			<Switch
				checked={wifiOnly}
				onCheckedChange={setWifiOnly}
				aria-label={t("settings.translation.wifiOnlyModels")}
			/>
		</div>

		<div class="flex items-center justify-between gap-2 border-t border-border pt-3 text-sm">
			<span class="text-muted-foreground">
				{t("settings.translation.storageUsage")}
			</span>
			<span class="font-mono text-xs">{t("settings.translation.storageZero")}</span>
		</div>

		<Button
			type="button"
			size="sm"
			variant="outline"
			disabled={cacheCount === 0}
			onclick={clearCache}
		>
			{t("settings.translation.clearCache")}
		</Button>
	</div>

	<section class="flex flex-col gap-2">
		<p class="px-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
			{t("settings.translation.installedPacks")}
		</p>
		<div class="rounded-2xl border border-dashed border-border bg-card p-4 text-sm text-muted-foreground">
			{t("settings.translation.noPacksInstalled")}
		</div>
	</section>

	<section class="flex flex-col gap-2">
		<p class="px-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
			{t("settings.translation.availablePacks")}
		</p>
		<div class="flex flex-col divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
			{#each PRIORITIZED_LANGUAGES as lang (lang.code)}
				<div class="flex items-center justify-between gap-2 px-4 py-3 text-sm">
					<span class="truncate font-medium">{lang.name}</span>
					<Badge variant="secondary" class="shrink-0">
						{t("settings.translation.engineRequiredBadge")}
					</Badge>
				</div>
			{/each}
		</div>
	</section>
</div>
