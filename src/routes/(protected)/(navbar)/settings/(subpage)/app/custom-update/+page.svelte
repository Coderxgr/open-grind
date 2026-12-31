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
	const releaseChannel = $derived(deriveReleaseChannel(cleanInstalledVersion));
	const currentRelease = $derived(
		localHistory.find(
			(entry) =>
				extractCleanVersion(entry.versionName) === cleanInstalledVersion,
		),
	);

	function applyCached(info: CachedUpdateInfo): void {
		cached = info;
		lastCheckedAt = info.checkedAt > 0 ? info.checkedAt : null;
		lastAttemptFailed = Boolean(info.lastAttemptFailed);
		latestVersion = info.releaseVersion;
		latestDate = info.releaseDate;
		latestSize = info.apkIsArm64 === false ? null : info.downloadSizeBytes;
		latestApkIsArm64 = Boolean(info.apkIsArm64 && info.downloadSizeBytes);
		latestSource = "custom-fork";
		latestUrl = info.releaseUrl ?? RELEASES_PAGE;
		latestNotes = info.notes;
		const map = info.grindrVersionByTag ?? {};
		grindrCache = { ...map };
		latestGrindrVersion =
			info.grindrVersion ??
			(info.releaseVersion ? (map[info.releaseVersion] ?? null) : null);
		if (info.releases && info.releases.length > 0) {
			remoteHistory = info.releases;
		}
	}

	function handleVisibilityChange(): void {
		if (
			typeof document !== "undefined" &&
			document.visibilityState === "visible" &&
			isUpdateCacheStale(cached, Date.now())
		) {
			void runCustomCheck(true);
		}
	}

	onMount(async () => {
		const storedCustom = loadCachedUpdateCheck("custom-fork");
		if (storedCustom) applyCached(storedCustom);

		if (typeof document !== "undefined") {
			document.addEventListener("visibilitychange", handleVisibilityChange);
		}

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
					if (
						progress.phase === "downloading" ||
						progress.phase === "verifying"
					) {
						status = "downloading";
					} else if (progress.phase === "ready") {
						status = "ready";
					} else if (progress.phase === "failed") {
						status = "failed";
					} else if (progress.phase === "canceled") {
						status = latestVersion ? "available" : "idle";
					}
				});
			}
		}

		if (isUpdateCacheStale(storedCustom, Date.now())) {
			if (
				typeof globalThis.navigator !== "undefined" &&
				globalThis.navigator.onLine !== false &&
				!import.meta.env.VITEST
			) {
				void runCustomCheck(true);
			}
		}
	});

	onDestroy(() => {
		if (typeof document !== "undefined") {
			document.removeEventListener("visibilitychange", handleVisibilityChange);
		}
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
				status = isEmpty
					? "no-public-release"
					: isNewer && !hasCompatibleAsset
						? "incompatible-asset"
						: isNewer
							? "available"
							: "up-to-date";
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
		if (latestSource !== "custom-fork") { status = "incompatible-asset"; return; }
		if (!nativeSupported) { openExternalLink(latestUrl); return; }
		progressReceived = 0; progressTotal = latestSize ?? 0; status = "downloading";
		try { await startUpdateDownload(APP_COMPONENT, { trigger: "manual" }); } catch { status = "failed"; }
	}
	async function cancelDownload(): Promise<void> {
		await cancelUpdateDownload(APP_COMPONENT).catch(() => undefined);
		status = latestVersion ? "available" : "idle";
	}
	async function performInstall(): Promise<void> {
		if (latestSource !== "custom-fork") { status = "incompatible-asset"; return; }
		try { await installUpdate(APP_COMPONENT); } catch { status = "failed"; }
	}
	const isErrorStatus = $derived(isUpdateErrorStatus(status));
	const hasRemoteNotes = $derived(Boolean(latestNotes && latestNotes.trim().length > 0));
	const whatsNewMarkdown = $derived(
		hasRemoteNotes
			? (latestNotes ?? "")
			: currentRelease
				? buildReleaseMarkdownFromEntry(currentRelease, { securityUpdates: t("settings.developer.securityUpdates"), knownIssues: t("settings.developer.knownIssues") })
				: null,
	);
	const combinedHistory = $derived(mergeReleaseHistory(localHistory, remoteHistory));
	const progressPct = $derived(progressTotal > 0 ? Math.min(100, Math.round((progressReceived / progressTotal) * 100)) : 0);
	const cacheBadge = $derived(hasRemoteNotes ? (isLive ? "live" : cached ? "cached" : null) : null);
</script>

<div class="flex flex-col gap-5 pb-24">
	<section class="flex flex-col gap-1.5">
		<div class="flex items-center justify-between px-1">
			<h2 class="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
				{t("settings.customUpdate.heading")}
			</h2>
			{#if isLive}
				<Badge variant="secondary">{t("settings.developer.liveBadge")}</Badge>
			{:else if cached && lastCheckedAt}
				<Badge variant="outline">
					{isUpdateCacheStale(cached, Date.now())
						? t("settings.developer.staleBadge")
						: t("settings.developer.cachedBadge")}
				</Badge>
			{/if}
		</div>
		<div class="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4">
			<p class="text-xs text-muted-foreground">
				{t("settings.customUpdate.description")}
			</p>
			<div class="flex items-start justify-between gap-3 text-sm">
				<span class="shrink-0 text-muted-foreground">{t("settings.developer.installedVersion")}</span>
				<span translate="no" class="text-right font-mono font-medium wrap-anywhere">{displayInstalledVersion}</span>
			</div>
			<div class="flex items-start justify-between gap-3 text-sm">
				<span class="shrink-0 text-muted-foreground">{t("settings.developer.latestVersion")}</span>
				<span translate="no" class="text-right font-mono font-medium wrap-anywhere">{latestVersion ?? t("settings.developer.unavailable")}</span>
			</div>
			<div class="flex items-start justify-between gap-3 text-sm">
				<span class="shrink-0 text-muted-foreground">{t("settings.developer.grindrVersionUsed")}</span>
				<span translate="no" class="text-right font-mono font-medium wrap-anywhere">{latestGrindrVersion ?? t("settings.developer.notProvided")}</span>
			</div>
			<div class="flex items-start justify-between gap-3 text-sm">
				<span class="shrink-0 text-muted-foreground">{t("settings.developer.sourceLabel")}</span>
				<span translate="no" class="text-right font-mono text-xs text-muted-foreground wrap-anywhere">
					{t("settings.customUpdate.sourceValue")}
				</span>
			</div>
			<div class="flex items-start justify-between gap-3 text-sm">
				<span class="shrink-0 text-muted-foreground">{t("settings.developer.releaseDate")}</span>
				<span class="text-right text-xs">{latestDate ?? t("settings.developer.unavailable")}</span>
			</div>
			<div class="flex items-start justify-between gap-3 text-sm">
				<span class="shrink-0 text-muted-foreground">{t("settings.developer.downloadSize")}</span>
				<span translate="no" class="text-right font-mono text-xs">
					{latestSize && latestApkIsArm64
						? `${formatBytesCompact(latestSize)} (${t("settings.developer.arm64Suffix")})`
						: t("settings.developer.unavailable")}
				</span>
			</div>
			<div class="flex items-start justify-between gap-3 text-sm">
				<span class="shrink-0 text-muted-foreground">{t("settings.developer.lastSuccessfulCheck")}</span>
				<span class="text-right text-xs text-muted-foreground wrap-anywhere">{formatCheckedTimestamp(lastCheckedAt, lastAttemptFailed)}</span>
			</div>

			<div class="border-t border-border pt-3">
				{#if status === "checking"}
					<div class="flex items-center gap-2 text-sm text-muted-foreground">
						<Spinner aria-hidden="true" />
						<span>{t("settings.developer.checking")}</span>
					</div>
				{:else if status === "up-to-date"}
					<p class="text-sm font-medium text-foreground">{t("settings.developer.upToDate")}</p>
				{:else if status === "no-public-release"}
					<p class="text-sm font-medium text-muted-foreground">{t("settings.developer.noPublicRelease")}</p>
				{:else if status === "available"}
					<p class="mb-2 text-sm font-semibold text-primary">{t("settings.developer.updateAvailable")}</p>
					<Button type="button" class="w-full" onclick={() => void downloadUpdate()}>
						{nativeSupported ? t("settings.developer.downloadUpdate") : t("settings.customUpdate.openCustomReleases")}
					</Button>
				{:else if status === "downloading"}
					<div class="flex flex-col gap-2">
						<div class="flex justify-between text-xs text-muted-foreground">
							<span>{t("settings.developer.downloading")}</span>
							<span>{progressPct}%</span>
						</div>
						<div class="h-1.5 w-full overflow-hidden rounded-full bg-muted">
							<div class="h-full bg-primary transition-all" style:width="{progressPct}%"></div>
						</div>
						<div class="flex items-center justify-between text-xs text-muted-foreground">
							<span>{formatBytesCompact(progressReceived)}{#if progressTotal > 0} / {formatBytesCompact(progressTotal)}{/if}</span>
							<Button type="button" size="sm" variant="ghost" onclick={() => void cancelDownload()}>
								{t("settings.developer.cancelDownload")}
							</Button>
						</div>
					</div>
				{:else if status === "ready"}
					<p class="mb-2 text-sm font-medium">{t("settings.developer.updateReady")}</p>
					<Button type="button" class="w-full" onclick={() => void performInstall()}>{t("settings.developer.installUpdate")}</Button>
				{:else if isErrorStatus}
					<p class="mb-2 text-sm text-destructive">{formatUpdateErrorText(status, "custom-fork")}</p>
				{/if}

				{#if status !== "checking" && status !== "downloading" && status !== "ready"}
					<Button type="button" variant={status === "available" ? "outline" : "default"} class="mt-2 w-full" onclick={() => void runCustomCheck(false)}>
						{isErrorStatus ? t("settings.developer.retry") : t("settings.developer.checkForUpdates")}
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
