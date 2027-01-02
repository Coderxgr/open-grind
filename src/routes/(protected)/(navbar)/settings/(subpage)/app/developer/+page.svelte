<script lang="ts">
	import { invoke } from "@tauri-apps/api/core";
	import { version } from "$app/env";
	import CaretRightIcon from "phosphor-svelte/lib/CaretRightIcon";
	import { onDestroy, onMount } from "svelte";

	import { Badge } from "#lib/components/ui/badge/index.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import { Spinner } from "#lib/components/ui/spinner/index.ts";
	import { Switch } from "#lib/components/ui/switch/index.ts";
	import { demoModeStore } from "#lib/demo-mode/demo-mode.svelte.ts";
	import { formatBytesCompact } from "#lib/downloads/album-download-helpers.ts";
	import { t } from "#lib/i18n/index.ts";
	import { openExternalLink } from "#lib/platform/link-opener.ts";
	import {
		type CachedUpdateInfo,
		deriveReleaseChannel,
		type DeveloperAppInfo,
		extractCleanVersion,
		extractInstalledGrindrVersion,
		formatDisplayVersion,
		isUpdateCacheStale,
		loadCachedUpdateCheck,
		type OfficialReleaseSummary,
		type ReleaseEntry,
		saveCachedUpdateCheck,
		type UpdateErrorCode,
	} from "#lib/updates/changelog.ts";
	import {
		buildCachedFromReleases,
		buildFailedAttemptCache,
		channelLabelText,
		classifyUpdateError,
		formatCheckedTimestamp,
		formatInstalledApkSize,
		formatUpdateErrorText,
		isUpdateErrorStatus,
		resolveBuildTypeLabel,
		type UpdateStatus,
		UPSTREAM_RELEASES_PAGE,
	} from "./developer-helpers.ts";
	import UpdateReleaseSections from "./UpdateReleaseSections.svelte";

	let appInfo = $state<DeveloperAppInfo | null>(null);
	let status = $state<UpdateStatus>("idle");
	let cached = $state<CachedUpdateInfo | null>(null);
	let isLive = $state(false);
	let latestVersion = $state<string | null>(null);
	let latestGrindrVersion = $state<string | null>(null);
	let latestDate = $state<string | null>(null);
	let latestSize = $state<number | null>(null);
	let latestApkIsArm64 = $state(false);
	let latestUrl = $state<string>(UPSTREAM_RELEASES_PAGE);
	let latestNotes = $state<string | null>(null);
	let lastCheckedAt = $state<number | null>(null);
	let lastAttemptFailed = $state(false);
	let grindrCache = $state<Record<string, string>>({});
	let officialHistory = $state<ReleaseEntry[]>([]);

	let inFlightOfficial: Promise<void> | null = null;

	const cleanInstalledVersion = $derived(
		extractCleanVersion(appInfo?.versionName ?? version),
	);
	const displayInstalledVersion = $derived(
		formatDisplayVersion(appInfo?.versionName ?? version),
	);
	const installedGrindrVersion = $derived(
		appInfo?.grindrVersion?.trim() ||
			extractInstalledGrindrVersion(version),
	);
	const releaseChannel = $derived(
		deriveReleaseChannel(cleanInstalledVersion),
	);
	const buildNumber = $derived(
		appInfo?.versionCode !== undefined && appInfo?.versionCode !== null
			? String(appInfo.versionCode)
			: null,
	);
	const installedApkSizeText = $derived(formatInstalledApkSize(appInfo));
	const buildTypeLabel = $derived(
		resolveBuildTypeLabel(appInfo, releaseChannel),
	);

	function applyCached(info: CachedUpdateInfo): void {
		cached = info;
		lastCheckedAt = info.checkedAt > 0 ? info.checkedAt : null;
		lastAttemptFailed = Boolean(info.lastAttemptFailed);
		latestVersion = info.releaseVersion;
		latestDate = info.releaseDate;
		latestSize = info.apkIsArm64 === false ? null : info.downloadSizeBytes;
		latestApkIsArm64 = Boolean(info.apkIsArm64 && info.downloadSizeBytes);
		latestUrl = info.releaseUrl ?? UPSTREAM_RELEASES_PAGE;
		latestNotes = info.notes;
		const map = info.grindrVersionByTag ?? {};
		grindrCache = { ...map };
		latestGrindrVersion =
			info.grindrVersion ??
			(info.releaseVersion ? (map[info.releaseVersion] ?? null) : null);
		officialHistory = info.releases ? [...info.releases] : [];
	}

	function handleVisibilityChange(): void {
		if (
			typeof document !== "undefined" &&
			document.visibilityState === "visible" &&
			isUpdateCacheStale(cached, Date.now())
		) {
			void runOfficialCheck(true);
		}
	}

	onMount(async () => {
		demoModeStore.load();
		const storedOfficial = loadCachedUpdateCheck("upstream");
		if (storedOfficial) applyCached(storedOfficial);

		if (typeof document !== "undefined") {
			document.addEventListener(
				"visibilitychange",
				handleVisibilityChange,
			);
		}

		const nativeInfo = await invoke<DeveloperAppInfo>(
			"developer_get_app_info",
		).catch(() => null);
		if (nativeInfo) appInfo = nativeInfo;

		if (isUpdateCacheStale(storedOfficial, Date.now())) {
			if (
				typeof globalThis.navigator !== "undefined" &&
				globalThis.navigator.onLine !== false &&
				!import.meta.env.VITEST
			) {
				void runOfficialCheck(true);
			}
		}
	});

	onDestroy(() => {
		if (typeof document !== "undefined") {
			document.removeEventListener(
				"visibilitychange",
				handleVisibilityChange,
			);
		}
	});

	function persistFailedAttempt(code: UpdateErrorCode): void {
		const updated = buildFailedAttemptCache({
			current: cached,
			source: "upstream",
			code,
			now: Date.now(),
			cleanInstalledVersion,
			releaseChannel,
		});
		saveCachedUpdateCheck(updated, "upstream");
		lastAttemptFailed = true;
		cached = updated;
	}

	async function runOfficialCheck(automatic = false): Promise<void> {
		if (inFlightOfficial) return inFlightOfficial;
		if (
			typeof globalThis.navigator !== "undefined" &&
			globalThis.navigator.onLine === false
		) {
			persistFailedAttempt("network-error");
			status = "offline";
			return;
		}
		if (!automatic || status === "idle") status = "checking";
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
					grindrCache,
					source: "upstream",
				});
				saveCachedUpdateCheck(info, "upstream");
				applyCached(info);
				isLive = true;
				status = isEmpty ? "no-public-release" : "up-to-date";
			} catch (err) {
				isLive = false;
				const classified = classifyUpdateError(err);
				persistFailedAttempt(classified.code);
				status = classified.status;
			} finally {
				inFlightOfficial = null;
			}
		})();
		inFlightOfficial = task;
		return task;
	}

	const isErrorStatus = $derived(isUpdateErrorStatus(status));
	const hasOfficialNotes = $derived(
		Boolean(latestNotes && latestNotes.trim().length > 0),
	);
	const cacheBadge = $derived(
		hasOfficialNotes ? (isLive ? "live" : cached ? "cached" : null) : null,
	);
</script>

<div class="flex flex-col gap-5 pb-24">
	<section class="flex flex-col gap-1.5">
		<h2
			class="px-1 text-xs font-semibold tracking-wider text-muted-foreground uppercase"
		>
			{t("settings.developer.appInfo")}
		</h2>
		<div
			class="flex flex-col divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card"
		>
			<div
				class="flex items-start justify-between gap-3 px-4 py-3 text-sm"
			>
				<span class="shrink-0 text-muted-foreground"
					>{t("settings.developer.appName")}</span
				>
				<span class="text-right font-medium">Open Grind</span>
			</div>
			<div
				class="flex items-start justify-between gap-3 px-4 py-3 text-sm"
			>
				<span class="shrink-0 text-muted-foreground"
					>{t("settings.developer.installedVersion")}</span
				>
				<span
					translate="no"
					class="text-right font-mono font-medium wrap-anywhere"
					>{displayInstalledVersion}</span
				>
			</div>
			<div
				class="flex items-start justify-between gap-3 px-4 py-3 text-sm"
			>
				<span class="shrink-0 text-muted-foreground"
					>{t("settings.developer.buildNumber")}</span
				>
				<span translate="no" class="text-right font-mono font-medium"
					>{buildNumber ?? t("settings.developer.unavailable")}</span
				>
			</div>
			<div
				class="flex items-center justify-between gap-3 px-4 py-3 text-sm"
			>
				<span class="shrink-0 text-muted-foreground"
					>{t("settings.developer.buildType")}</span
				>
				<Badge
					variant="secondary"
					class="max-w-52 text-right whitespace-normal"
					>{buildTypeLabel}</Badge
				>
			</div>
			<div
				class="flex items-start justify-between gap-3 px-4 py-3 text-sm"
			>
				<span class="shrink-0 text-muted-foreground"
					>{t("settings.developer.releaseChannel")}</span
				>
				<span class="text-right font-medium"
					>{channelLabelText(releaseChannel)}</span
				>
			</div>
			<div
				class="flex items-start justify-between gap-3 px-4 py-3 text-sm"
			>
				<span class="shrink-0 text-muted-foreground"
					>{t("settings.developer.grindrVersion")}</span
				>
				<span
					translate="no"
					class="text-right font-mono font-medium wrap-anywhere"
					>{installedGrindrVersion ??
						t("settings.developer.unavailable")}</span
				>
			</div>
			<div
				class="flex items-start justify-between gap-3 px-4 py-3 text-sm"
			>
				<span class="shrink-0 text-muted-foreground"
					>{t("settings.developer.apkSize")}</span
				>
				<span
					translate="no"
					class="text-right font-mono font-medium wrap-anywhere"
					>{installedApkSizeText ??
						t("settings.developer.unavailable")}</span
				>
			</div>
			<div
				class="flex items-start justify-between gap-3 px-4 py-3 text-sm"
			>
				<span class="shrink-0 text-muted-foreground"
					>{t("settings.developer.lastSuccessfulCheck")}</span
				>
				<span
					class="text-right text-xs wrap-anywhere text-muted-foreground"
					>{formatCheckedTimestamp(
						lastCheckedAt,
						lastAttemptFailed,
					)}</span
				>
			</div>
		</div>
	</section>

	<section class="flex flex-col gap-1.5">
		<div class="flex items-center justify-between px-1">
			<h2
				class="text-xs font-semibold tracking-wider text-muted-foreground uppercase"
			>
				{t("settings.developer.softwareUpdate")}
			</h2>
			{#if isLive}
				<Badge variant="secondary"
					>{t("settings.developer.liveBadge")}</Badge
				>
			{:else if cached && lastCheckedAt}
				<Badge variant="outline">
					{isUpdateCacheStale(cached, Date.now())
						? t("settings.developer.staleBadge")
						: t("settings.developer.cachedBadge")}
				</Badge>
			{/if}
		</div>
		<div
			class="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4"
		>
			<div class="flex items-start justify-between gap-3 text-sm">
				<span class="shrink-0 text-muted-foreground"
					>{t("settings.developer.latestVersion")}</span
				>
				<span
					translate="no"
					class="text-right font-mono font-medium wrap-anywhere"
					>{latestVersion ??
						t("settings.developer.unavailable")}</span
				>
			</div>
			<div class="flex items-start justify-between gap-3 text-sm">
				<span class="shrink-0 text-muted-foreground"
					>{t("settings.developer.grindrVersionUsed")}</span
				>
				<span
					translate="no"
					class="text-right font-mono font-medium wrap-anywhere"
					>{latestGrindrVersion ??
						t("settings.developer.notProvided")}</span
				>
			</div>
			<div class="flex items-start justify-between gap-3 text-sm">
				<span class="shrink-0 text-muted-foreground"
					>{t("settings.developer.sourceLabel")}</span
				>
				<span
					translate="no"
					class="text-right font-mono text-xs wrap-anywhere whitespace-pre-line text-muted-foreground"
				>
					{t("settings.developer.officialSourceValue")}
				</span>
			</div>
			<div class="flex items-start justify-between gap-3 text-sm">
				<span class="shrink-0 text-muted-foreground"
					>{t("settings.developer.releaseDate")}</span
				>
				<span class="text-right text-xs"
					>{latestDate ?? t("settings.developer.unavailable")}</span
				>
			</div>
			<div class="flex items-start justify-between gap-3 text-sm">
				<span class="shrink-0 text-muted-foreground"
					>{t("settings.developer.downloadSize")}</span
				>
				<span translate="no" class="text-right font-mono text-xs">
					{latestSize && latestApkIsArm64
						? `${formatBytesCompact(latestSize)} (${t("settings.developer.arm64Suffix")})`
						: t("settings.developer.unavailable")}
				</span>
			</div>

			<p
				class="rounded-xl bg-muted/40 px-3 py-2 text-xs text-muted-foreground"
			>
				{t("settings.developer.officialReferenceNotice")}
			</p>

			<div class="border-t border-border pt-3">
				{#if status === "checking"}
					<div
						class="flex items-center gap-2 text-sm text-muted-foreground"
					>
						<Spinner aria-hidden="true" />
						<span>{t("settings.developer.checking")}</span>
					</div>
				{:else if status === "up-to-date"}
					<p class="text-sm font-medium text-foreground">
						{t("settings.developer.officialLatestRef")}
					</p>
				{:else if status === "no-public-release"}
					<p class="text-sm font-medium text-muted-foreground">
						{t("settings.developer.noPublicRelease")}
					</p>
				{:else if isErrorStatus}
					<p class="mb-2 text-sm text-destructive">
						{formatUpdateErrorText(status, "upstream")}
					</p>
				{/if}

				{#if status !== "checking"}
					<div class="mt-2 flex flex-col gap-2">
						<Button
							type="button"
							class="w-full"
							onclick={() => void runOfficialCheck(false)}
						>
							{isErrorStatus
								? t("settings.developer.retry")
								: t("settings.developer.checkForUpdates")}
						</Button>
						<Button
							type="button"
							variant="outline"
							class="w-full"
							onclick={() => openExternalLink(latestUrl)}
						>
							{t("settings.developer.openOfficialRelease")}
						</Button>
					</div>
				{/if}
			</div>
		</div>
	</section>

	<section class="flex flex-col gap-1.5">
		<h2
			class="px-1 text-xs font-semibold tracking-wider text-muted-foreground uppercase"
		>
			{t("settings.developer.toolsHeading")}
		</h2>
		<div
			class="flex flex-col divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card"
		>
			<div
				class="flex min-h-13 items-center justify-between gap-3 px-4 py-3 text-sm"
			>
				<div class="min-w-0 flex-1">
					<p class="font-medium text-foreground">
						{t("settings.demoMode.title")}
					</p>
					<p class="text-xs text-muted-foreground">
						{t("settings.demoMode.description")}
					</p>
				</div>
				<Switch
					checked={demoModeStore.active}
					onCheckedChange={(checked) =>
						demoModeStore.setEnabled(checked)}
					aria-label={t("settings.demoMode.enableToggle")}
				/>
			</div>
			<a
				href="/settings/app/network"
				class="flex min-h-13 items-center justify-between gap-3 px-4 py-3 text-sm text-foreground transition-colors hover:bg-muted/60 active:bg-muted"
			>
				<span class="min-w-0 flex-1 font-medium">
					{t("settings.storageManager.networkStatus")}
				</span>
				<CaretRightIcon class="size-4 shrink-0 text-muted-foreground" />
			</a>
		</div>
	</section>

	<UpdateReleaseSections
		installedVersion={displayInstalledVersion}
		whatsNewMarkdown={hasOfficialNotes ? (latestNotes ?? "") : null}
		history={officialHistory}
		latestTag={latestVersion}
		sourceBadge={cacheBadge}
	/>
</div>
