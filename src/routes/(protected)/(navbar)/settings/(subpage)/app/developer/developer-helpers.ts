import { formatBytesCompact } from "#lib/downloads/album-download-helpers.ts";
import { t } from "#lib/i18n/index.ts";
import {
	type CachedUpdateInfo,
	compareVersions,
	deriveReleaseChannel,
	type DeveloperAppInfo,
	type OfficialReleaseSummary,
	type ReleaseEntry,
	type ReleaseSource,
	type UpdateErrorCode,
} from "#lib/updates/changelog.ts";

export const RELEASES_PAGE =
	"https://git.opengrind.org/Coderx/open-grind/releases";
export const UPSTREAM_RELEASES_PAGE =
	"https://git.opengrind.org/open-grind/open-grind/releases";

export type UpdateStatus =
	| "idle"
	| "checking"
	| "up-to-date"
	| "available"
	| "downloading"
	| "ready"
	| "no-public-release"
	| "offline"
	| "repository-unavailable"
	| "auth-required"
	| "rate-limited"
	| "invalid-metadata"
	| "incompatible-asset"
	| "signature-mismatch"
	| "failed";

export function classifyUpdateError(err: unknown): {
	status: UpdateStatus;
	code: UpdateErrorCode;
} {
	if (
		typeof globalThis.navigator !== "undefined" &&
		globalThis.navigator.onLine === false
	) {
		return { status: "offline", code: "network-error" };
	}
	const raw = typeof err === "string" ? err : err instanceof Error ? err.message : "";
	const normalized = raw.trim().toLowerCase();
	switch (normalized) {
		case "network-error":
			return { status: "offline", code: "network-error" };
		case "repository-unavailable":
			return {
				status: "repository-unavailable",
				code: "repository-unavailable",
			};
		case "auth-required":
			return { status: "auth-required", code: "auth-required" };
		case "rate-limited":
			return { status: "rate-limited", code: "rate-limited" };
		case "invalid-metadata":
		case "malformed-response":
		case "response-too-large":
			return { status: "invalid-metadata", code: "invalid-metadata" };
		case "incompatible-asset":
			return { status: "incompatible-asset", code: "incompatible-asset" };
		case "signature-mismatch":
			return { status: "signature-mismatch", code: "signature-mismatch" };
		case "server-error":
			return { status: "failed", code: "server-error" };
		default:
			return { status: "failed", code: "check-failed" };
	}
}

export function formatUpdateErrorText(
	state: UpdateStatus,
	source: ReleaseSource = "custom-fork",
): string {
	switch (state) {
		case "offline":
			return t("settings.developer.offline");
		case "repository-unavailable":
			return source === "upstream"
				? t("settings.developer.officialRepositoryUnavailable")
				: t("settings.developer.repositoryUnavailable");
		case "auth-required":
			return t("settings.developer.authRequired");
		case "rate-limited":
			return t("settings.developer.rateLimited");
		case "invalid-metadata":
			return t("settings.developer.invalidMetadata");
		case "incompatible-asset":
			return t("settings.developer.incompatibleAsset");
		case "signature-mismatch":
			return t("settings.developer.signatureMismatch");
		default:
			return t("settings.developer.checkFailed");
	}
}

export function buildFailedAttemptCache(params: {
	current: CachedUpdateInfo | null;
	source: ReleaseSource;
	code: UpdateErrorCode;
	now: number;
	cleanInstalledVersion: string;
	releaseChannel: "stable" | "prerelease" | "dev";
}): CachedUpdateInfo {
	const {
		current,
		source,
		code,
		now,
		cleanInstalledVersion,
		releaseChannel,
	} = params;
	if (current) {
		return {
			...current,
			lastAttemptAt: now,
			lastAttemptFailed: true,
			lastErrorCode: code,
		};
	}
	return {
		checkedAt: 0,
		currentVersion: cleanInstalledVersion,
		available: false,
		releaseVersion: null,
		releaseDate: null,
		downloadSizeBytes: null,
		releaseSource: source,
		releaseUrl:
			source === "upstream" ? UPSTREAM_RELEASES_PAGE : RELEASES_PAGE,
		notes: null,
		channel: releaseChannel,
		lastAttemptAt: now,
		lastAttemptFailed: true,
		lastErrorCode: code,
	};
}

export function isUpdateErrorStatus(state: UpdateStatus): boolean {
	return (
		state === "offline" ||
		state === "repository-unavailable" ||
		state === "auth-required" ||
		state === "rate-limited" ||
		state === "invalid-metadata" ||
		state === "incompatible-asset" ||
		state === "signature-mismatch" ||
		state === "failed"
	);
}

export function mergeReleaseHistory(
	localHistory: readonly ReleaseEntry[],
	remoteHistory: readonly ReleaseEntry[],
): ReleaseEntry[] {
	const seen = new Set<string>();
	const out: ReleaseEntry[] = [];
	for (const item of [...localHistory, ...remoteHistory]) {
		if (!seen.has(item.versionName)) {
			seen.add(item.versionName);
			out.push(item);
		}
	}
	return out;
}

export function toReleaseEntry(rel: OfficialReleaseSummary): ReleaseEntry {
	return {
		versionName: rel.tagName,
		versionCode: null,
		releaseDate: rel.publishedAt ? rel.publishedAt.slice(0, 10) : null,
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

export function formatInstalledApkSize(
	appInfo: DeveloperAppInfo | null,
): string | null {
	const bytes = appInfo?.installedApkSizeBytes;
	if (typeof bytes !== "number" || bytes <= 0) return null;
	const formatted = formatBytesCompact(bytes);
	return appInfo?.isSplitApk
		? `${formatted} (${t("settings.developer.apkSizeSplitSuffix")})`
		: formatted;
}

export function resolveBuildTypeLabel(
	appInfo: DeveloperAppInfo | null,
	releaseChannel: "stable" | "prerelease" | "dev",
): string {
	if (!appInfo) {
		return releaseChannel === "dev"
			? t("settings.developer.buildTypeDebug")
			: t("settings.developer.buildTypeRelease");
	}
	const variant =
		appInfo.androidBuildType?.toLowerCase() ?? appInfo.rustProfile;
	const isDebugVariant =
		variant === "debug" || appInfo.rustProfile === "debug";
	const isDevSigned = appInfo.signerKind === "dev-signed";
	if (isDebugVariant) {
		return isDevSigned
			? t("settings.developer.buildTypeDebugDevSigned")
			: t("settings.developer.buildTypeDebug");
	}
	if (appInfo.isDebuggable) {
		return t("settings.developer.buildTypeReleaseDebuggable");
	}
	return isDevSigned
		? t("settings.developer.buildTypeReleaseDevSigned")
		: t("settings.developer.buildTypeRelease");
}

export function channelLabelText(
	channel: "stable" | "prerelease" | "dev",
): string {
	switch (channel) {
		case "stable":
			return t("settings.developer.channelStable");
		case "prerelease":
			return t("settings.developer.channelPrerelease");
		default:
			return t("settings.developer.channelDev");
	}
}

export function formatCheckedTimestamp(
	lastCheckedAt: number | null,
	lastAttemptFailed: boolean,
): string {
	if (!lastCheckedAt) {
		return lastAttemptFailed
			? t("settings.developer.lastCheckFailed")
			: t("settings.developer.neverChecked");
	}
	const base = new Date(lastCheckedAt).toLocaleString();
	return lastAttemptFailed
		? `${base} (${t("settings.developer.lastCheckFailed")})`
		: base;
}

export function buildCachedFromReleases(params: {
	releases: OfficialReleaseSummary[];
	now: number;
	cleanInstalledVersion: string;
	displayInstalledVersion: string;
	releaseChannel: "stable" | "prerelease" | "dev";
	grindrCache: Record<string, string>;
	source?: ReleaseSource;
}): {
	info: CachedUpdateInfo;
	isNewer: boolean;
	isEmpty: boolean;
	hasCompatibleAsset: boolean;
} {
	const {
		releases,
		now,
		cleanInstalledVersion,
		displayInstalledVersion,
		releaseChannel,
		grindrCache,
		source = "custom-fork",
	} = params;
	const filtered = releases.filter(
		(rel) => (rel.releaseSource ?? source) === source,
	);
	const newest = filtered[0];
	const entries = filtered.map(toReleaseEntry);
	const nextMap: Record<string, string> = { ...grindrCache };
	if (newest?.grindrVersion) {
		nextMap[newest.tagName] = newest.grindrVersion;
	}
	const resolvedGrindr = newest
		? (newest.grindrVersion ?? nextMap[newest.tagName] ?? null)
		: null;
	if (!newest) {
		return {
			isNewer: false,
			isEmpty: true,
			hasCompatibleAsset: false,
			info: {
				checkedAt: now,
				currentVersion: cleanInstalledVersion,
				available: false,
				releaseVersion: null,
				releaseDate: null,
				downloadSizeBytes: null,
				apkIsArm64: false,
				grindrVersion: null,
				grindrVersionByTag: nextMap,
				releaseSource: source,
				releaseUrl:
					source === "upstream"
						? UPSTREAM_RELEASES_PAGE
						: RELEASES_PAGE,
				notes: null,
				channel: releaseChannel,
				releases: entries,
				lastAttemptAt: now,
				lastAttemptFailed: false,
				lastErrorCode: null,
			},
		};
	}
	const isNewer =
		source === "custom-fork" &&
		compareVersions(newest.tagName, cleanInstalledVersion) > 0;
	const hasArm64Asset = Boolean(
		newest.apkIsArm64 !== false && newest.apkSizeBytes,
	);
	return {
		isNewer,
		isEmpty: false,
		hasCompatibleAsset: hasArm64Asset,
		info: {
			checkedAt: now,
			currentVersion: cleanInstalledVersion || displayInstalledVersion,
			available: isNewer,
			releaseVersion: newest.tagName,
			releaseDate: newest.publishedAt
				? newest.publishedAt.slice(0, 10)
				: null,
			downloadSizeBytes: hasArm64Asset ? newest.apkSizeBytes : null,
			apkIsArm64: hasArm64Asset,
			apkName: hasArm64Asset ? newest.apkName : null,
			grindrVersion: resolvedGrindr,
			grindrVersionByTag: nextMap,
			releaseSource: source,
			releaseUrl: newest.htmlUrl,
			notes: newest.body,
			channel: deriveReleaseChannel(newest.tagName),
			releases: entries,
			lastAttemptAt: now,
			lastAttemptFailed: false,
			lastErrorCode: null,
		},
	};
}
