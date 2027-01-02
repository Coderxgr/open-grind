<script lang="ts">
	import { invoke } from "@tauri-apps/api/core";
	import { onMount } from "svelte";

	import { Badge } from "#lib/components/ui/badge/index.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import { Spinner } from "#lib/components/ui/spinner/index.ts";
	import { t } from "#lib/i18n/index.ts";
	import {
		type CachedUpdateInfo,
		loadCachedUpdateCheck,
		type OfficialReleaseSummary,
		saveCachedUpdateCheck,
	} from "#lib/updates/changelog.ts";
	import {
		buildCachedFromReleases,
		classifyUpdateError,
		formatCheckedTimestamp,
		type UpdateStatus,
		UPSTREAM_RELEASES_PAGE,
	} from "./developer-helpers.ts";

	let {
		cleanInstalledVersion,
		displayInstalledVersion,
		releaseChannel,
		errorTextFor,
	}: {
		cleanInstalledVersion: string;
		displayInstalledVersion: string;
		releaseChannel: "stable" | "prerelease" | "dev";
		errorTextFor: (state: UpdateStatus) => string;
	} = $props();

	let upstreamCached = $state<CachedUpdateInfo | null>(null);
	let upstreamStatus = $state<UpdateStatus>("idle");
	let upstreamLive = $state(false);
	let inFlight: Promise<void> | null = null;

	onMount(() => {
		const stored = loadCachedUpdateCheck("upstream");
		if (stored) upstreamCached = stored;
	});

	async function runUpstreamCheck(): Promise<void> {
		if (inFlight) return inFlight;
		if (
			typeof globalThis.navigator !== "undefined" &&
			globalThis.navigator.onLine === false
		) {
			upstreamStatus = "offline";
			return;
		}
		upstreamStatus = "checking";
		const task = (async () => {
			try {
				const releases = await invoke<OfficialReleaseSummary[]>(
					"developer_fetch_upstream_releases",
				);
				const { info, isEmpty } = buildCachedFromReleases({
					releases,
					now: Date.now(),
					cleanInstalledVersion,
					displayInstalledVersion,
					releaseChannel,
					grindrCache: upstreamCached?.grindrVersionByTag ?? {},
					source: "upstream",
				});
				saveCachedUpdateCheck(info, "upstream");
				upstreamCached = info;
				upstreamLive = true;
				upstreamStatus = isEmpty ? "no-public-release" : "up-to-date";
			} catch (err) {
				upstreamLive = false;
				const classified = classifyUpdateError(err);
				const now = Date.now();
				const updated: CachedUpdateInfo = upstreamCached
					? {
							...upstreamCached,
							lastAttemptAt: now,
							lastAttemptFailed: true,
							lastErrorCode: classified.code,
						}
					: {
							checkedAt: 0,
							currentVersion: cleanInstalledVersion,
							available: false,
							releaseVersion: null,
							releaseDate: null,
							downloadSizeBytes: null,
							releaseSource: "upstream",
							releaseUrl: UPSTREAM_RELEASES_PAGE,
							notes: null,
							channel: releaseChannel,
							lastAttemptAt: now,
							lastAttemptFailed: true,
							lastErrorCode: classified.code,
						};
				saveCachedUpdateCheck(updated, "upstream");
				upstreamCached = updated;
				upstreamStatus = classified.status;
			} finally {
				inFlight = null;
			}
		})();
		inFlight = task;
		return task;
	}
</script>

<section class="flex flex-col gap-1.5">
	<div class="flex items-center justify-between px-1">
		<h2
			class="text-xs font-semibold tracking-wider text-muted-foreground uppercase"
		>
			{t("settings.developer.upstreamReferenceTitle")}
		</h2>
		{#if upstreamLive}
			<Badge variant="secondary"
				>{t("settings.developer.liveBadge")}</Badge
			>
		{:else if upstreamCached?.checkedAt}
			<Badge variant="outline"
				>{t("settings.developer.cachedBadge")}</Badge
			>
		{/if}
	</div>
	<div
		class="flex flex-col gap-2.5 rounded-2xl border border-border bg-card p-4 text-sm"
	>
		<p class="text-xs text-muted-foreground">
			{t("settings.developer.upstreamReferenceNote")}
		</p>
		<div class="flex items-start justify-between gap-3">
			<span class="shrink-0 text-muted-foreground"
				>{t("settings.developer.latestVersion")}</span
			>
			<span
				translate="no"
				class="text-right font-mono font-medium wrap-anywhere"
				>{upstreamCached?.releaseVersion ??
					t("settings.developer.unavailable")}</span
			>
		</div>
		<div class="flex items-start justify-between gap-3">
			<span class="shrink-0 text-muted-foreground"
				>{t("settings.developer.grindrVersionUsed")}</span
			>
			<span
				translate="no"
				class="text-right font-mono font-medium wrap-anywhere"
				>{upstreamCached?.grindrVersion ??
					t("settings.developer.notProvided")}</span
			>
		</div>
		<div class="flex items-start justify-between gap-3">
			<span class="shrink-0 text-muted-foreground"
				>{t("settings.developer.sourceLabel")}</span
			>
			<span
				translate="no"
				class="text-right font-mono text-xs wrap-anywhere text-muted-foreground"
				>{t("settings.developer.sourceValue")}</span
			>
		</div>
		<div class="flex items-start justify-between gap-3">
			<span class="shrink-0 text-muted-foreground"
				>{t("settings.developer.releaseDate")}</span
			>
			<span class="text-right text-xs"
				>{upstreamCached?.releaseDate ??
					t("settings.developer.unavailable")}</span
			>
		</div>
		<div class="flex items-start justify-between gap-3">
			<span class="shrink-0 text-muted-foreground"
				>{t("settings.developer.lastSuccessfulCheck")}</span
			>
			<span class="text-right text-xs wrap-anywhere text-muted-foreground"
				>{formatCheckedTimestamp(
					upstreamCached?.checkedAt || null,
					Boolean(upstreamCached?.lastAttemptFailed),
				)}</span
			>
		</div>
		{#if upstreamStatus === "checking"}
			<div class="flex items-center gap-2 text-xs text-muted-foreground">
				<Spinner aria-hidden="true" />
				<span>{t("settings.developer.checking")}</span>
			</div>
		{:else if upstreamStatus === "no-public-release"}
			<p class="text-xs text-muted-foreground">
				{t("settings.developer.noPublicRelease")}
			</p>
		{:else if upstreamStatus !== "idle" && upstreamStatus !== "up-to-date"}
			<p class="text-xs text-destructive">
				{errorTextFor(upstreamStatus)}
			</p>
		{/if}
		<Button
			type="button"
			variant="outline"
			class="mt-1 w-full"
			disabled={upstreamStatus === "checking"}
			onclick={() => void runUpstreamCheck()}
		>
			{t("settings.developer.checkUpstream")}
		</Button>
	</div>
</section>
