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
		compareVersions,
		deriveReleaseChannel,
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

	const RELEASES_PAGE =
		"https://git.opengrind.org/open-grind/open-grind/releases";

	const localHistory = loadLocalChangelog();
	const currentRelease = localHistory.find(
		(entry) => entry.versionName === version,
	);
	const releaseChannel = deriveReleaseChannel(version);
	const buildNumber =
		currentRelease?.versionCode !== undefined &&
		currentRelease?.versionCode !== null
			? String(currentRelease.versionCode)
			: null;
	const isDebugBuild = releaseChannel === "dev";

	let status = $state<UpdateStatus>("idle");
	let nativeSupported = $state(false);
	let cached = $state<CachedUpdateInfo | null>(null);
	let isLive = $state(false);
	let progressReceived = $state(0);
	let progressTotal = $state(0);
	let latestVersion = $state<string | null>(null);
	let latestDate = $state<string | null>(null);
	let latestSize = $state<number | null>(null);
	let latestUrl = $state<string>(RELEASES_PAGE);
	let latestNotes = $state<string | null>(null);
	let lastCheckedAt = $state<number | null>(null);
	let remoteHistory = $state<ReleaseEntry[]>([]);
	let unlisten: (() => void) | undefined;

	function toReleaseEntry(rel: OfficialReleaseSummary): ReleaseEntry {
		return {
			versionName: rel.tagName,
			versionCode: null,
			releaseDate: rel.publishedAt
				? rel.publishedAt.slice(0, 10)
				: null,
			channel: rel.prerelease
				? deriveReleaseChannel(rel.tagName) === "dev"
					? "dev"
					: "prerelease"
				: "stable",
			whatsNew: [],
			bugFixes: [],
			improvements: [],
			securityUpdates: [],
			knownIssues: [],
			rawBody: rel.body || null,
		};
	}

	function applyCached(info: CachedUpdateInfo): void {
		cached = info;
		lastCheckedAt = info.checkedAt;
		latestVersion = info.releaseVersion;
		latestDate = info.releaseDate;
		latestSize = info.downloadSizeBytes;
		latestUrl = info.releaseUrl ?? RELEASES_PAGE;
		latestNotes = info.notes;
		if (info.releases && info.releases.length > 0) {
			remoteHistory = info.releases;
		}
	}

	onMount(async () => {
		const stored = loadCachedUpdateCheck();
		if (stored) applyCached(stored);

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

	async function runCheck(): Promise<void> {
		if (status === "checking" || status === "downloading") {
			return;
		}
		if (
			typeof globalThis.navigator !== "undefined" &&
			globalThis.navigator.onLine === false
		) {
			status = "offline";
			return;
		}
		status = "checking";
		try {
			const releases = await invoke<OfficialReleaseSummary[]>(
				"developer_fetch_official_releases",
			);
			const now = Date.now();
			const newest = releases[0];
			const entries = releases.map(toReleaseEntry);
			if (!newest) {
				const info: CachedUpdateInfo = {
					checkedAt: now,
					currentVersion: version,
					available: false,
					releaseVersion: version,
					releaseDate: null,
					downloadSizeBytes: null,
					releaseUrl: RELEASES_PAGE,
					notes: null,
					channel: releaseChannel,
					releases: entries,
				};
				saveCachedUpdateCheck(info);
				applyCached(info);
				isLive = true;
				status = "up-to-date";
				return;
			}
			const isNewer = compareVersions(newest.tagName, version) > 0;
			const info: CachedUpdateInfo = {
				checkedAt: now,
				currentVersion: version,
				available: isNewer,
				releaseVersion: newest.tagName,
				releaseDate: newest.publishedAt
					? newest.publishedAt.slice(0, 10)
					: null,
				downloadSizeBytes: newest.apkSizeBytes,
				releaseUrl: newest.htmlUrl,
				notes: newest.body,
				channel: deriveReleaseChannel(newest.tagName),
				releases: entries,
			};
			saveCachedUpdateCheck(info);
			applyCached(info);
			isLive = true;
			status = isNewer ? "available" : "up-to-date";
		} catch {
			isLive = false;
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

	function channelText(): string {
		switch (releaseChannel) {
			case "stable":
				return t("settings.developer.channelStable");
			case "prerelease":
				return t("settings.developer.channelPrerelease");
			default:
				return t("settings.developer.channelDev");
		}
	}
</script>

<div class="flex flex-col gap-5 pb-24">
	<section class="flex flex-col gap-1.5">
		<h2 class="px-1 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
			{t("settings.developer.appInfo")}
		</h2>
		<div class="flex flex-col divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
			<div class="flex items-center justify-between gap-3 px-4 py-3 text-sm">
				<span class="text-muted-foreground">
					{t("settings.developer.appName")}
				</span>
				<span class="font-medium">Open Grind</span>
			</div>
			<div class="flex items-center justify-between gap-3 px-4 py-3 text-sm">
				<span class="text-muted-foreground">
					{t("settings.developer.installedVersion")}
				</span>
				<span translate="no" class="font-mono font-medium">{version}</span>
			</div>
			<div class="flex items-center justify-between gap-3 px-4 py-3 text-sm">
				<span class="text-muted-foreground">
					{t("settings.developer.buildNumber")}
				</span>
				<span class="font-mono font-medium">
					{buildNumber ?? t("settings.developer.unavailable")}
				</span>
			</div>
			<div class="flex items-center justify-between gap-3 px-4 py-3 text-sm">
				<span class="text-muted-foreground">
					{t("settings.developer.buildType")}
				</span>
				<Badge variant="secondary">
					{isDebugBuild
						? t("settings.developer.buildTypeDebug")
						: t("settings.developer.buildTypeRelease")}
				</Badge>
			</div>
			<div class="flex items-center justify-between gap-3 px-4 py-3 text-sm">
				<span class="text-muted-foreground">
					{t("settings.developer.releaseChannel")}
				</span>
				<span class="font-medium">{channelText()}</span>
			</div>
		</div>
	</section>

	<section class="flex flex-col gap-1.5">
		<h2 class="px-1 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
			{t("settings.developer.softwareUpdate")}
		</h2>
		<div class="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4">
			<div class="flex items-center justify-between gap-2 text-sm">
				<span class="text-muted-foreground">
					{t("settings.developer.currentVersion")}
				</span>
				<span translate="no" class="font-mono font-medium">{version}</span>
			</div>
			<div class="flex items-center justify-between gap-2 text-sm">
				<span class="text-muted-foreground">
					{t("settings.developer.latestVersion")}
				</span>
				<span translate="no" class="font-mono font-medium">
					{latestVersion ?? t("settings.developer.unavailable")}
				</span>
			</div>
			<div class="flex items-center justify-between gap-2 text-sm">
				<span class="text-muted-foreground">
					{t("settings.developer.sourceLabel")}
				</span>
				<span translate="no" class="max-w-44 truncate font-mono text-xs text-muted-foreground">
					{t("settings.developer.sourceValue")}
				</span>
			</div>
			<div class="flex items-center justify-between gap-2 text-sm">
				<span class="text-muted-foreground">
					{t("settings.developer.lastChecked")}
				</span>
				<span class="text-xs text-muted-foreground">
					{lastCheckedAt
						? new Date(lastCheckedAt).toLocaleString()
						: t("settings.developer.neverChecked")}
				</span>
			</div>

			{#if latestDate}
				<div class="flex items-center justify-between gap-2 text-sm">
					<span class="text-muted-foreground">
						{t("settings.developer.releaseDate")}
					</span>
					<span class="text-xs">{latestDate}</span>
				</div>
			{/if}
			{#if latestSize}
				<div class="flex items-center justify-between gap-2 text-sm">
					<span class="text-muted-foreground">
						{t("settings.developer.downloadSize")}
					</span>
					<span class="font-mono text-xs">
						{formatBytesCompact(latestSize)}
					</span>
				</div>
			{/if}

			{#if !nativeSupported}
				<p class="rounded-xl bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
					{t("settings.developer.signingNotice")}
				</p>
			{/if}

			<div class="border-t border-border pt-3">
				{#if status === "checking"}
					<div class="flex items-center gap-2 text-sm text-muted-foreground">
						<Spinner aria-hidden="true" />
						<span>{t("settings.developer.checking")}</span>
					</div>
				{:else if status === "up-to-date"}
					<p class="text-sm font-medium text-foreground">
						{t("settings.developer.upToDate")}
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
							: t("settings.developer.openOfficialRelease")}
					</Button>
				{:else if status === "downloading"}
					<div class="flex flex-col gap-2">
						<div class="flex justify-between text-xs text-muted-foreground">
							<span>{t("settings.developer.downloading")}</span>
							<span>{progressPct}%</span>
						</div>
						<div class="h-1.5 w-full overflow-hidden rounded-full bg-muted">
							<div
								class="h-full bg-primary transition-all"
								style:width="{progressPct}%"
							></div>
						</div>
						<div class="flex items-center justify-between text-xs text-muted-foreground">
							<span>
								{formatBytesCompact(progressReceived)}
								{#if progressTotal > 0}
									/ {formatBytesCompact(progressTotal)}
								{/if}
							</span>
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
					>
						{t("settings.developer.installUpdate")}
					</Button>
				{:else if status === "offline"}
					<p class="mb-2 text-sm text-destructive">
						{t("settings.developer.offline")}
					</p>
				{:else if status === "failed"}
					<p class="mb-2 text-sm text-destructive">
						{t("settings.developer.checkFailed")}
					</p>
				{/if}

				{#if status !== "checking" && status !== "downloading" && status !== "ready"}
					<Button
						type="button"
						variant={status === "available" ? "outline" : "default"}
						class="mt-2 w-full"
						onclick={() => void runCheck()}
					>
						{status === "failed" || status === "offline"
							? t("settings.developer.retry")
							: t("settings.developer.checkForUpdates")}
					</Button>
				{/if}
			</div>
		</div>
	</section>

	<UpdateReleaseSections
		installedVersion={version}
		{whatsNewMarkdown}
		history={combinedHistory}
		latestTag={latestVersion}
		sourceBadge={hasRemoteNotes ? (isLive ? "live" : cached ? "cached" : null) : null}
	/>
</div>
