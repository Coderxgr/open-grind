import { formatBytesCompact } from "#lib/downloads/album-download-helpers.ts";
import { t } from "#lib/i18n/index.ts";
import {
	type CachedUpdateInfo,
	compareVersions,
	deriveReleaseChannel,
	type DeveloperAppInfo,
	type OfficialReleaseSummary,
	type ReleaseEntry,
} from "#lib/updates/changelog.ts";

export const RELEASES_PAGE =
	"https://git.opengrind.org/Coderx/open-grind/releases";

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
	const isDebugVariant = variant === "debug" || appInfo.rustProfile === "debug";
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
}): { info: CachedUpdateInfo; isNewer: boolean } {
	const {
		releases,
		now,
		cleanInstalledVersion,
		displayInstalledVersion,
		releaseChannel,
		grindrCache,
	} = params;
	const newest = releases[0];
	const entries = releases.map(toReleaseEntry);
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
			info: {
				checkedAt: now,
				currentVersion: cleanInstalledVersion,
				available: false,
				releaseVersion: displayInstalledVersion,
				releaseDate: null,
				downloadSizeBytes: null,
				apkIsArm64: false,
				grindrVersion: null,
				grindrVersionByTag: nextMap,
				releaseSource: "custom-fork",
				releaseUrl: RELEASES_PAGE,
				notes: null,
				channel: releaseChannel,
				releases: entries,
				lastAttemptAt: now,
				lastAttemptFailed: false,
			},
		};
	}
	const isNewer = compareVersions(newest.tagName, cleanInstalledVersion) > 0;
	const hasArm64Asset = Boolean(
		newest.apkIsArm64 !== false && newest.apkSizeBytes,
	);
	return {
		isNewer,
		info: {
			checkedAt: now,
			currentVersion: cleanInstalledVersion,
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
			releaseSource: newest.releaseSource ?? "custom-fork",
			releaseUrl: newest.htmlUrl,
			notes: newest.body,
			channel: deriveReleaseChannel(newest.tagName),
			releases: entries,
			lastAttemptAt: now,
			lastAttemptFailed: false,
		},
	};
}
