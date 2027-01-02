<script lang="ts">
	import { invoke } from "@tauri-apps/api/core";
	import { version } from "$app/env";
	import { onDestroy, onMount } from "svelte";

	import { Badge } from "#lib/components/ui/badge/index.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import { Spinner } from "#lib/components/ui/spinner/index.ts";
	import { formatBytesCompact } from "#lib/downloads/album-download-helpers.ts";
	import { t } from "#lib/i18n/index.ts";
	import { openExternalLink } from "#lib/platform/link-opener.ts";
	import {
		type CachedUpdateInfo,
		deriveReleaseChannel,
		type DeveloperAppInfo,
		extractCleanVersion,
		formatDisplayVersion,
		isUpdateCacheStale,
		loadCachedUpdateCheck,
		loadLocalChangelog,
		type OfficialReleaseSummary,
		type ReleaseEntry,
		saveCachedUpdateCheck,
		type UpdateErrorCode,
	} from "#lib/updates/changelog.ts";
	import {
		APP_COMPONENT,
		cancelUpdateDownload,
		getUpdateCapability,
		getUpdateReadiness,
		installUpdate,
		onUpdateProgress,
		startUpdateDownload,
		updatesAvailableHere,
	} from "#lib/updates/index.ts";
	import { buildReleaseMarkdownFromEntry } from "#lib/updates/release-markdown.ts";
	import {
		buildCachedFromReleases,
		buildFailedAttemptCache,
		classifyUpdateError,
		formatCheckedTimestamp,
		formatUpdateErrorText,
		isUpdateErrorStatus,
		mergeReleaseHistory,
		RELEASES_PAGE,
		type UpdateStatus,
	} from "../developer/developer-helpers.ts";
	import UpdateReleaseSections from "../developer/UpdateReleaseSections.svelte";
	import {
		bindVisibilityRefresh,
		canAutoCheckUpdates,
		computeDownloadPercent,
		isNavigatorOffline,
		mapUpdateProgressStatus,
		projectCachedUpdateState,
		resolveCacheBadge,
		resolveCustomCheckStatus,
		resolveWhatsNewMarkdown,
	} from "./custom-update-helpers.ts";

	const localHistory = loadLocalChangelog();

	let appInfo = $state<DeveloperAppInfo | null>(null);
	let status = $state<UpdateStatus>("idle");
	let nativeSupported = $state(false);
	let cached = $state<CachedUpdateInfo | null>(null);
	let isLive = $state(false);
	let progressReceived = $state(0);
	let progressTotal = $state(0);
	let latestVersion = $state<string | null>(null);
	let latestGrindrVersion = $state<string | null>(null);
	let latestDate = $state<string | null>(null);
	let latestSize = $state<number | null>(null);
	let latestApkIsArm64 = $state(false);
	let latestSource = $state<"custom-fork" | "upstream">("custom-fork");
	let latestUrl = $state<string>(RELEASES_PAGE);
	let latestNotes = $state<string | null>(null);
	let lastCheckedAt = $state<number | null>(null);
	let lastAttemptFailed = $state(false);
	let grindrCache = $state<Record<string, string>>({});
	let remoteHistory = $state<ReleaseEntry[]>([]);

	let inFlightCustom: Promise<void> | null = null;
	let unlisten: (() => void) | undefined;

	const cleanInstalledVersion = $derived(
		extractCleanVersion(appInfo?.versionName ?? version),
	);
	const displayInstalledVersion = $derived(
		formatDisplayVersion(appInfo?.versionName ?? version),
	);
	const releaseChannel = $derived(
		deriveReleaseChannel(cleanInstalledVersion),
	);
	const currentRelease = $derived(
		localHistory.find(
			(entry) =>
				extractCleanVersion(entry.versionName) ===
				cleanInstalledVersion,
		),
	);

	function applyCached(info: CachedUpdateInfo): void {
		const next = projectCachedUpdateState(info);
		cached = info;
		lastCheckedAt = next.lastCheckedAt;
		lastAttemptFailed = next.lastAttemptFailed;
		latestVersion = next.latestVersion;
		latestDate = next.latestDate;
		latestSize = next.latestSize;
		latestApkIsArm64 = next.latestApkIsArm64;
		latestSource = "custom-fork";
		latestUrl = next.latestUrl;
		latestNotes = next.latestNotes;
		grindrCache = next.grindrCache;
		latestGrindrVersion = next.latestGrindrVersion;
		if (next.remoteHistory) remoteHistory = next.remoteHistory;
	}

	let stopVisibility: (() => void) | undefined;

	onMount(async () => {
		const storedCustom = loadCachedUpdateCheck("custom-fork");
		if (storedCustom) applyCached(storedCustom);
		stopVisibility = bindVisibilityRefresh(() => {
			if (isUpdateCacheStale(cached, Date.now()))
				void runCustomCheck(true);
		});

		const nativeInfo = await invoke<DeveloperAppInfo>(
			"developer_get_app_info",
		).catch(() => null);
		if (nativeInfo) appInfo = nativeInfo;

		if (updatesAvailableHere()) {
			const cap = await getUpdateCapability().catch(() => null);
			nativeSupported = cap?.state === "supported";
			if (nativeSupported) {
				const readiness = await getUpdateReadiness(APP_COMPONENT).catch(
					() => null,
				);
				if (readiness?.state === "ready") {
					latestVersion = readiness.detail.version;
					status = "ready";
				}
				unlisten = await onUpdateProgress((progress) => {
					if (progress.component !== APP_COMPONENT) return;
					progressReceived = progress.received;
					progressTotal = progress.total;
					const next = mapUpdateProgressStatus(
						progress.phase,
						Boolean(latestVersion),
					);
					if (next) status = next;
				});
			}
		}

		if (
			canAutoCheckUpdates(
				isUpdateCacheStale(storedCustom, Date.now()),
				Boolean(import.meta.env.VITEST),
			)
		) {
			void runCustomCheck(true);
		}
	});

	onDestroy(() => {
		stopVisibility?.();
		unlisten?.();
	});

	function persistFailedAttempt(code: UpdateErrorCode): void {
		const updated = buildFailedAttemptCache({
			current: cached,
			source: "custom-fork",
			code,
			now: Date.now(),
			cleanInstalledVersion,
			releaseChannel,
		});
		saveCachedUpdateCheck(updated, "custom-fork");
		lastAttemptFailed = true;
		cached = updated;
	}

	async function runCustomCheck(automatic = false): Promise<void> {
		if (inFlightCustom) return inFlightCustom;
		if (status === "downloading") return;
		if (isNavigatorOffline()) {
			persistFailedAttempt("network-error");
			status = "offline";
			return;
		}
		if (!automatic || status === "idle") status = "checking";
		const task = (async () => {
			try {
				const releases = await invoke<OfficialReleaseSummary[]>(
					"developer_fetch_official_releases",
				);
				const { info, isNewer, isEmpty, hasCompatibleAsset } =
					buildCachedFromReleases({
						releases,
						now: Date.now(),
						cleanInstalledVersion,
						displayInstalledVersion,
						releaseChannel,
						grindrCache,
						source: "custom-fork",
					});
				saveCachedUpdateCheck(info, "custom-fork");
				applyCached(info);
				isLive = true;
				status = resolveCustomCheckStatus({
					isEmpty,
					isNewer,
					hasCompatibleAsset,
				});
			} catch (err) {
				isLive = false;
				const classified = classifyUpdateError(err);
				persistFailedAttempt(classified.code);
				status = classified.status;
			} finally {
				inFlightCustom = null;
			}
		})();
		inFlightCustom = task;
		return task;
	}

	async function downloadUpdate(): Promise<void> {
		if (latestSource !== "custom-fork") {
			status = "incompatible-asset";
			return;
		}
		if (!nativeSupported) {
			openExternalLink(latestUrl);
			return;
		}
		progressReceived = 0;
		progressTotal = latestSize ?? 0;
		status = "downloading";
		try {
			await startUpdateDownload(APP_COMPONENT, { trigger: "manual" });
		} catch {
			status = "failed";
		}
	}
	async function cancelDownload(): Promise<void> {
		await cancelUpdateDownload(APP_COMPONENT).catch(() => undefined);
		status = latestVersion ? "available" : "idle";
	}
	async function performInstall(): Promise<void> {
		if (latestSource !== "custom-fork") {
			status = "incompatible-asset";
			return;
		}
		try {
			await installUpdate(APP_COMPONENT);
		} catch {
			status = "failed";
		}
	}
	const isErrorStatus = $derived(isUpdateErrorStatus(status));
	const hasRemoteNotes = $derived(
		Boolean(latestNotes && latestNotes.trim().length > 0),
	);
	const whatsNewMarkdown = $derived(
		resolveWhatsNewMarkdown({
			latestNotes,
			currentRelease,
			buildFromEntry: (entry) =>
				buildReleaseMarkdownFromEntry(entry, {
					securityUpdates: t("settings.developer.securityUpdates"),
					knownIssues: t("settings.developer.knownIssues"),
				}),
		}),
	);
	const combinedHistory = $derived(
		mergeReleaseHistory(localHistory, remoteHistory),
	);
	const progressPct = $derived(
		computeDownloadPercent(progressReceived, progressTotal),
	);
	const cacheBadge = $derived(
		resolveCacheBadge(hasRemoteNotes, isLive, Boolean(cached)),
	);
</script>

<div class="flex flex-col gap-5 pb-24">
	<section class="flex flex-col gap-1.5">
		<div class="flex items-center justify-between px-1">
			<h2
				class="text-xs font-semibold tracking-wider text-muted-foreground uppercase"
			>
				{t("settings.customUpdate.heading")}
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
			<p class="text-xs text-muted-foreground">
				{t("settings.customUpdate.description")}
			</p>
			<div class="flex items-start justify-between gap-3 text-sm">
				<span class="shrink-0 text-muted-foreground"
					>{t("settings.developer.installedVersion")}</span
				>
				<span
					translate="no"
					class="text-right font-mono font-medium wrap-anywhere"
					>{displayInstalledVersion}</span
				>
			</div>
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
					class="text-right font-mono text-xs wrap-anywhere text-muted-foreground"
				>
					{t("settings.customUpdate.sourceValue")}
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
			<div class="flex items-start justify-between gap-3 text-sm">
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
						{t("settings.developer.upToDate")}
					</p>
				{:else if status === "no-public-release"}
					<p class="text-sm font-medium text-muted-foreground">
						{t("settings.developer.noPublicRelease")}
					</p>
				{:else if status === "available"}
					<p class="mb-2 text-sm font-semibold text-primary">
						{t("settings.developer.updateAvailable")}
					</p>
					<Button
						type="button"
						class="w-full"
						onclick={() => void downloadUpdate()}
					>
						{nativeSupported
							? t("settings.developer.downloadUpdate")
							: t("settings.customUpdate.openCustomReleases")}
					</Button>
				{:else if status === "downloading"}
					<div class="flex flex-col gap-2">
						<div
							class="flex justify-between text-xs text-muted-foreground"
						>
							<span>{t("settings.developer.downloading")}</span>
							<span>{progressPct}%</span>
						</div>
						<div
							class="h-1.5 w-full overflow-hidden rounded-full bg-muted"
						>
							<div
								class="h-full bg-primary transition-all"
								style:width="{progressPct}%"
							></div>
						</div>
						<div
							class="flex items-center justify-between text-xs text-muted-foreground"
						>
							<span
								>{formatBytesCompact(
									progressReceived,
								)}{#if progressTotal > 0}
									/ {formatBytesCompact(
										progressTotal,
									)}{/if}</span
							>
							<Button
								type="button"
								size="sm"
								variant="ghost"
								onclick={() => void cancelDownload()}
							>
								{t("settings.developer.cancelDownload")}
							</Button>
						</div>
					</div>
				{:else if status === "ready"}
					<p class="mb-2 text-sm font-medium">
						{t("settings.developer.updateReady")}
					</p>
					<Button
						type="button"
						class="w-full"
						onclick={() => void performInstall()}
						>{t("settings.developer.installUpdate")}</Button
					>
				{:else if isErrorStatus}
					<p class="mb-2 text-sm text-destructive">
						{formatUpdateErrorText(status, "custom-fork")}
					</p>
				{/if}

				{#if status !== "checking" && status !== "downloading" && status !== "ready"}
					<Button
						type="button"
						variant={status === "available" ? "outline" : "default"}
						class="mt-2 w-full"
						onclick={() => void runCustomCheck(false)}
					>
						{isErrorStatus
							? t("settings.developer.retry")
							: t("settings.developer.checkForUpdates")}
					</Button>
				{/if}
			</div>
		</div>
	</section>

	<UpdateReleaseSections
		installedVersion={displayInstalledVersion}
		{whatsNewMarkdown}
		history={combinedHistory}
		latestTag={latestVersion}
		sourceBadge={cacheBadge}
	/>
</div>
