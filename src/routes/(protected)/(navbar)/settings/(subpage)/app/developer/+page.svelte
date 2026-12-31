<script lang="ts">
	import { invoke } from "@tauri-apps/api/core";
	import { version } from "$app/env";
	import { onDestroy, onMount } from "svelte";
	import { SvelteSet } from "svelte/reactivity";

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
		extractInstalledGrindrVersion,
		formatDisplayVersion,
		loadCachedUpdateCheck,
		loadLocalChangelog,
		type OfficialReleaseSummary,
		type ReleaseEntry,
		saveCachedUpdateCheck,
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
		channelLabelText,
		formatCheckedTimestamp,
		formatInstalledApkSize,
		RELEASES_PAGE,
		resolveBuildTypeLabel,
	} from "./developer-helpers.ts";
	import UpdateReleaseSections from "./UpdateReleaseSections.svelte";

	type UpdateStatus =
		| "idle"
		| "checking"
		| "up-to-date"
		| "available"
		| "downloading"
		| "ready"
		| "offline"
		| "failed";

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
	let latestSource = $state<"upstream" | "custom-fork">("custom-fork");
	let latestUrl = $state<string>(RELEASES_PAGE);
	let latestNotes = $state<string | null>(null);
	let lastCheckedAt = $state<number | null>(null);
	let lastAttemptFailed = $state(false);
	let grindrCache = $state<Record<string, string>>({});
	let remoteHistory = $state<ReleaseEntry[]>([]);
	let unlisten: (() => void) | undefined;

	const cleanInstalledVersion = $derived(
		extractCleanVersion(appInfo?.versionName ?? version),
	);
	const displayInstalledVersion = $derived(
		formatDisplayVersion(appInfo?.versionName ?? version),
	);
	const installedGrindrVersion = $derived(
		appInfo?.grindrVersion?.trim() || extractInstalledGrindrVersion(version),
	);
	const releaseChannel = $derived(deriveReleaseChannel(cleanInstalledVersion));
	const currentRelease = $derived(
		localHistory.find(
			(entry) =>
				extractCleanVersion(entry.versionName) === cleanInstalledVersion,
		),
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
	const showDevSigningNotice = $derived(
		!nativeSupported || appInfo?.signerKind === "dev-signed",
	);

	function applyCached(info: CachedUpdateInfo): void {
		cached = info;
		lastCheckedAt = info.checkedAt > 0 ? info.checkedAt : null;
		lastAttemptFailed = Boolean(info.lastAttemptFailed);
		latestVersion = info.releaseVersion;
		latestDate = info.releaseDate;
		latestSize = info.apkIsArm64 === false ? null : info.downloadSizeBytes;
		latestApkIsArm64 = Boolean(info.apkIsArm64 && info.downloadSizeBytes);
		latestSource = info.releaseSource ?? "custom-fork";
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

	onMount(async () => {
		const stored = loadCachedUpdateCheck();
		if (stored) applyCached(stored);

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
	});

	onDestroy(() => {
		unlisten?.();
	});

	function persistFailedAttempt(): void {
		const now = Date.now();
		lastAttemptFailed = true;
		if (cached) {
			const updated: CachedUpdateInfo = {
				...cached,
				lastAttemptAt: now,
				lastAttemptFailed: true,
			};
			cached = updated;
			saveCachedUpdateCheck(updated);
		}
	}

	async function runCheck(): Promise<void> {
		if (status === "checking" || status === "downloading") return;
		if (
			typeof globalThis.navigator !== "undefined" &&
			globalThis.navigator.onLine === false
		) {
			persistFailedAttempt();
			status = "offline";
			return;
		}
		status = "checking";
		try {
			const releases = await invoke<OfficialReleaseSummary[]>(
				"developer_fetch_official_releases",
			);
			const { info, isNewer } = buildCachedFromReleases({
				releases,
				now: Date.now(),
				cleanInstalledVersion,
				displayInstalledVersion,
				releaseChannel,
				grindrCache,
			});
			saveCachedUpdateCheck(info);
			applyCached(info);
			isLive = true;
			status = isNewer ? "available" : "up-to-date";
		} catch {
			isLive = false;
			persistFailedAttempt();
			status =
				typeof globalThis.navigator !== "undefined" &&
				globalThis.navigator.onLine === false
					? "offline"
					: "failed";
		}
	}

	async function downloadUpdate(): Promise<void> {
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
		try {
			await installUpdate(APP_COMPONENT);
		} catch {
			status = "failed";
		}
	}

	const hasRemoteNotes = $derived(
		Boolean(latestNotes && latestNotes.trim().length > 0),
	);
	const whatsNewMarkdown = $derived(
		hasRemoteNotes
			? (latestNotes ?? "")
			: currentRelease
				? buildReleaseMarkdownFromEntry(currentRelease, {
						securityUpdates: t("settings.developer.securityUpdates"),
						knownIssues: t("settings.developer.knownIssues"),
					})
				: null,
	);
	const combinedHistory = $derived.by(() => {
		const seen = new SvelteSet<string>();
		const out: ReleaseEntry[] = [];
		for (const item of [...localHistory, ...remoteHistory]) {
			if (!seen.has(item.versionName)) {
				seen.add(item.versionName);
				out.push(item);
			}
		}
		return out;
	});
	const progressPct = $derived(
		progressTotal > 0
			? Math.min(100, Math.round((progressReceived / progressTotal) * 100))
			: 0,
	);
</script>

<div class="flex flex-col gap-5 pb-24">
	<section class="flex flex-col gap-1.5">
		<h2 class="px-1 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
			{t("settings.developer.appInfo")}
		</h2>
		<div class="flex flex-col divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
			<div class="flex items-start justify-between gap-3 px-4 py-3 text-sm">
				<span class="shrink-0 text-muted-foreground">{t("settings.developer.appName")}</span>
				<span class="text-right font-medium">Open Grind</span>
			</div>
			<div class="flex items-start justify-between gap-3 px-4 py-3 text-sm">
				<span class="shrink-0 text-muted-foreground">{t("settings.developer.installedVersion")}</span>
				<span translate="no" class="text-right font-mono font-medium wrap-anywhere">{displayInstalledVersion}</span>
			</div>
			<div class="flex items-start justify-between gap-3 px-4 py-3 text-sm">
				<span class="shrink-0 text-muted-foreground">{t("settings.developer.buildNumber")}</span>
				<span translate="no" class="text-right font-mono font-medium">{buildNumber ?? t("settings.developer.unavailable")}</span>
			</div>
			<div class="flex items-center justify-between gap-3 px-4 py-3 text-sm">
				<span class="shrink-0 text-muted-foreground">{t("settings.developer.buildType")}</span>
				<Badge variant="secondary" class="max-w-52 whitespace-normal text-right">{buildTypeLabel}</Badge>
			</div>
			<div class="flex items-start justify-between gap-3 px-4 py-3 text-sm">
				<span class="shrink-0 text-muted-foreground">{t("settings.developer.releaseChannel")}</span>
				<span class="text-right font-medium">{channelLabelText(releaseChannel)}</span>
			</div>
			<div class="flex items-start justify-between gap-3 px-4 py-3 text-sm">
				<span class="shrink-0 text-muted-foreground">{t("settings.developer.grindrVersion")}</span>
				<span translate="no" class="text-right font-mono font-medium wrap-anywhere">{installedGrindrVersion ?? t("settings.developer.unavailable")}</span>
			</div>
			<div class="flex items-start justify-between gap-3 px-4 py-3 text-sm">
				<span class="shrink-0 text-muted-foreground">{t("settings.developer.apkSize")}</span>
				<span translate="no" class="text-right font-mono font-medium wrap-anywhere">{installedApkSizeText ?? t("settings.developer.unavailable")}</span>
			</div>
			<div class="flex items-start justify-between gap-3 px-4 py-3 text-sm">
				<span class="shrink-0 text-muted-foreground">{t("settings.developer.lastChecked")}</span>
				<span class="text-right text-xs text-muted-foreground wrap-anywhere">{formatCheckedTimestamp(lastCheckedAt, lastAttemptFailed)}</span>
			</div>
		</div>
	</section>

	<section class="flex flex-col gap-1.5">
		<h2 class="px-1 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
			{t("settings.developer.softwareUpdate")}
		</h2>
		<div class="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4">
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
					{latestSource === "custom-fork"
						? t("settings.developer.sourceCustomFork")
						: t("settings.developer.sourceValue")}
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

			{#if showDevSigningNotice}
				<p class="rounded-xl bg-muted/60 px-3 py-2 text-xs text-muted-foreground">{t("settings.developer.signingNotice")}</p>
			{/if}
			<p class="rounded-xl bg-muted/40 px-3 py-2 text-xs text-muted-foreground">{t("settings.developer.forkNotice")}</p>

			<div class="border-t border-border pt-3">
				{#if status === "checking"}
					<div class="flex items-center gap-2 text-sm text-muted-foreground">
						<Spinner aria-hidden="true" />
						<span>{t("settings.developer.checking")}</span>
					</div>
				{:else if status === "up-to-date"}
					<p class="text-sm font-medium text-foreground">{t("settings.developer.upToDate")}</p>
				{:else if status === "available"}
					<p class="mb-2 text-sm font-semibold text-primary">{t("settings.developer.updateAvailable")}</p>
					<Button type="button" class="w-full" onclick={() => void downloadUpdate()}>
						{nativeSupported ? t("settings.developer.downloadUpdate") : t("settings.developer.openOfficialRelease")}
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
				{:else if status === "offline"}
					<p class="mb-2 text-sm text-destructive">{t("settings.developer.offline")}</p>
				{:else if status === "failed"}
					<p class="mb-2 text-sm text-destructive">{t("settings.developer.checkFailed")}</p>
				{/if}

				{#if status !== "checking" && status !== "downloading" && status !== "ready"}
					<Button type="button" variant={status === "available" ? "outline" : "default"} class="mt-2 w-full" onclick={() => void runCheck()}>
						{status === "failed" || status === "offline" ? t("settings.developer.retry") : t("settings.developer.checkForUpdates")}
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
		sourceBadge={hasRemoteNotes ? (isLive ? "live" : cached ? "cached" : null) : null}
	/>
</div>
