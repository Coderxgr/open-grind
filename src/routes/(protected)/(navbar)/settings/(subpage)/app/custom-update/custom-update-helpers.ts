import type { CachedUpdateInfo, ReleaseEntry } from "#lib/updates/changelog.ts";
import type { UpdateProgress } from "#lib/updates/index.ts";
import {
	RELEASES_PAGE,
	type UpdateStatus,
} from "../developer/developer-helpers.ts";

export interface ProjectedUpdateState {
	lastCheckedAt: number | null;
	lastAttemptFailed: boolean;
	latestVersion: string | null;
	latestDate: string | null;
	latestSize: number | null;
	latestApkIsArm64: boolean;
	latestUrl: string;
	latestNotes: string | null;
	grindrCache: Record<string, string>;
	latestGrindrVersion: string | null;
	remoteHistory: ReleaseEntry[] | null;
}

export function projectCachedUpdateState(
	info: CachedUpdateInfo,
): ProjectedUpdateState {
	const map = info.grindrVersionByTag ?? {};
	return {
		lastCheckedAt: info.checkedAt > 0 ? info.checkedAt : null,
		lastAttemptFailed: Boolean(info.lastAttemptFailed),
		latestVersion: info.releaseVersion,
		latestDate: info.releaseDate,
		latestSize: info.apkIsArm64 === false ? null : info.downloadSizeBytes,
		latestApkIsArm64: Boolean(info.apkIsArm64 && info.downloadSizeBytes),
		latestUrl: info.releaseUrl ?? RELEASES_PAGE,
		latestNotes: info.notes,
		grindrCache: { ...map },
		latestGrindrVersion:
			info.grindrVersion ??
			(info.releaseVersion ? (map[info.releaseVersion] ?? null) : null),
		remoteHistory:
			info.releases && info.releases.length > 0 ? info.releases : null,
	};
}

export function resolveCustomCheckStatus(params: {
	isEmpty: boolean;
	isNewer: boolean;
	hasCompatibleAsset: boolean;
}): UpdateStatus {
	if (params.isEmpty) return "no-public-release";
	if (params.isNewer && !params.hasCompatibleAsset)
		return "incompatible-asset";
	return params.isNewer ? "available" : "up-to-date";
}

export function mapUpdateProgressStatus(
	phase: UpdateProgress["phase"],
	hasLatestVersion: boolean,
): UpdateStatus | null {
	if (phase === "downloading" || phase === "verifying") return "downloading";
	if (phase === "ready") return "ready";
	if (phase === "failed") return "failed";
	if (phase === "canceled") return hasLatestVersion ? "available" : "idle";
	return null;
}

export function resolveWhatsNewMarkdown(params: {
	latestNotes: string | null;
	currentRelease: ReleaseEntry | undefined;
	buildFromEntry: (entry: ReleaseEntry) => string;
}): string | null {
	if (params.latestNotes && params.latestNotes.trim().length > 0) {
		return params.latestNotes;
	}
	return params.currentRelease
		? params.buildFromEntry(params.currentRelease)
		: null;
}

export function resolveCacheBadge(
	hasRemoteNotes: boolean,
	isLive: boolean,
	hasCached: boolean,
): "live" | "cached" | null {
	if (!hasRemoteNotes) return null;
	return isLive ? "live" : hasCached ? "cached" : null;
}

export function computeDownloadPercent(
	received: number,
	total: number,
): number {
	return total > 0 ? Math.min(100, Math.round((received / total) * 100)) : 0;
}

export function isNavigatorOffline(): boolean {
	return (
		typeof globalThis.navigator !== "undefined" &&
		globalThis.navigator.onLine === false
	);
}

export function bindVisibilityRefresh(onVisible: () => void): () => void {
	if (typeof document === "undefined") return () => undefined;
	const handler = () => {
		if (document.visibilityState === "visible") onVisible();
	};
	document.addEventListener("visibilitychange", handler);
	return () => document.removeEventListener("visibilitychange", handler);
}

export function canAutoCheckUpdates(
	isStale: boolean,
	isVitest: boolean,
): boolean {
	return isStale && !isVitest && !isNavigatorOffline();
}
