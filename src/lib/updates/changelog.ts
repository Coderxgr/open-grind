import z from "zod";

import rawReleases from "./releases.json";

export const releaseEntrySchema = z.object({
	versionName: z.string(),
	versionCode: z.number().nullable().optional(),
	releaseDate: z.string().nullable(),
	channel: z.enum(["stable", "prerelease", "dev"]),
	whatsNew: z.array(z.string()),
	bugFixes: z.array(z.string()),
	improvements: z.array(z.string()),
	securityUpdates: z.array(z.string()).default([]),
	knownIssues: z.array(z.string()).default([]),
	rawBody: z.string().nullable().optional(),
});

export type ReleaseEntry = z.infer<typeof releaseEntrySchema>;

export interface ParsedReleaseNotes {
	whatsNew: string[];
	bugFixes: string[];
	improvements: string[];
}

export interface DeveloperAppInfo {
	packageName: string;
	versionName: string;
	versionCode: number | null;
	androidBuildType: string | null;
	rustProfile: string;
	isDebuggable: boolean | null;
	signerSha256: string | null;
	signerKind: "dev-signed" | "signed" | "unavailable";
	installedApkSizeBytes: number | null;
	installedApkCount: number | null;
	isSplitApk: boolean | null;
	grindrVersion: string;
}

export type ReleaseSource = "custom-fork" | "upstream";

export type UpdateErrorCode =
	| "network-error"
	| "repository-unavailable"
	| "auth-required"
	| "rate-limited"
	| "invalid-metadata"
	| "incompatible-asset"
	| "signature-mismatch"
	| "server-error"
	| "check-failed";

export interface CachedUpdateInfo {
	checkedAt: number;
	currentVersion: string | null;
	available: boolean;
	releaseVersion: string | null;
	releaseDate: string | null;
	downloadSizeBytes: number | null;
	apkIsArm64?: boolean;
	apkName?: string | null;
	grindrVersion?: string | null;
	grindrVersionByTag?: Record<string, string>;
	releaseSource?: ReleaseSource;
	releaseUrl?: string | null;
	notes: string | null;
	channel: "stable" | "prerelease" | "dev";
	releases?: ReleaseEntry[];
	lastAttemptAt?: number | null;
	lastAttemptFailed?: boolean;
	lastErrorCode?: UpdateErrorCode | null;
}

export interface OfficialReleaseSummary {
	tagName: string;
	name: string;
	body: string;
	prerelease: boolean;
	publishedAt: string | null;
	htmlUrl: string;
	apkName: string | null;
	apkSizeBytes: number | null;
	apkIsArm64?: boolean;
	apkDownloadUrl: string | null;
	grindrVersion?: string | null;
	releaseSource?: "upstream" | "custom-fork";
}

/**
 * Strips the SvelteKit `OpenGrind/<ver>\ngrindr3/<api>;<build>` envelope
 * while keeping canonical SemVer intact for comparisons and channel derivation.
 */
export function extractCleanVersion(raw: string): string {
	const trimmed = raw.trim();
	const firstLine = trimmed.split(/\r?\n/u)[0]?.trim() ?? trimmed;
	const ogMatch = firstLine.match(/^OpenGrind\/([^\s]+)/iu);
	const base = ogMatch ? ogMatch[1]! : firstLine;
	return base.replace(/^v/iu, "").trim();
}

/**
 * Formats a version string for user-facing display (`v0.1.0-rc.3`).
 */
export function formatDisplayVersion(raw: string): string {
	const clean = extractCleanVersion(raw);
	return clean ? `v${clean}` : "";
}

/**
 * Extracts Grindr compatibility version from the Vite/SvelteKit version
 * envelope only as a fallback when native appInfo is unavailable.
 */
export function extractInstalledGrindrVersion(raw: string): string | null {
	const match = raw.match(/grindr3\/([^;\s]+)/iu);
	return match?.[1]?.trim() || null;
}

/**
 * Compares two semver-like tags (`v0.1.0-rc.2.1` vs `0.1.0-rc.3-dev`).
 * Returns >0 if `a` is newer than `b`, <0 if older, 0 if equal.
 */
export function compareVersions(a: string, b: string): number {
	const parse = (raw: string) => {
		const clean = extractCleanVersion(raw);
		const dashIdx = clean.indexOf("-");
		const corePart = dashIdx === -1 ? clean : clean.slice(0, dashIdx);
		const prePart = dashIdx === -1 ? "" : clean.slice(dashIdx + 1);
		const core = corePart
			.split(".")
			.map((seg) => Number.parseInt(seg, 10) || 0);
		return { core, pre: prePart.toLowerCase() };
	};
	const pa = parse(a);
	const pb = parse(b);
	const len = Math.max(pa.core.length, pb.core.length);
	for (let i = 0; i < len; i++) {
		const diff = (pa.core[i] ?? 0) - (pb.core[i] ?? 0);
		if (diff !== 0) return diff;
	}
	if (!pa.pre && !pb.pre) return 0;
	if (!pa.pre) return 1;
	if (!pb.pre) return -1;
	const aBase = pa.pre.replace(/-dev$/iu, "");
	const bBase = pb.pre.replace(/-dev$/iu, "");
	if (aBase === bBase) {
		const aDev = pa.pre.endsWith("-dev");
		const bDev = pb.pre.endsWith("-dev");
		if (aDev === bDev) return 0;
		return aDev ? -1 : 1;
	}
	return aBase.localeCompare(bBase, undefined, { numeric: true });
}

const LEGACY_CACHE_KEY = "opengrind.developer.lastUpdateCheck.v1";
const LEGACY_V2_CACHE_KEYS: Record<ReleaseSource, string> = {
	"custom-fork": "opengrind.updater.cache.custom-fork.v2",
	upstream: "opengrind.updater.cache.upstream.v2",
};
const LEGACY_V3_CUSTOM_CACHE_KEY = "opengrind.updater.cache.custom.v3";

export const CUSTOM_CACHE_KEY = "opengrind.updater.cache.custom.github.v4";
export const OFFICIAL_CACHE_KEY = "opengrind.updater.cache.official.v3";

const CACHE_KEYS: Record<ReleaseSource, string> = {
	"custom-fork": CUSTOM_CACHE_KEY,
	upstream: OFFICIAL_CACHE_KEY,
};

export const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
export const AUTO_RETRY_BACKOFF_MS = 5 * 60 * 1000;

function cacheKeyFor(source: ReleaseSource): string {
	return CACHE_KEYS[source];
}

function parseCachedUpdateInfo(
	raw: string,
	expectedSource: ReleaseSource,
): CachedUpdateInfo | null {
	try {
		const parsed = JSON.parse(raw) as Partial<CachedUpdateInfo>;
		if (typeof parsed.checkedAt !== "number") return null;
		const parsedSource: ReleaseSource =
			parsed.releaseSource === "custom-fork" ? "custom-fork" : "upstream";
		if (parsedSource !== expectedSource) return null;
		// Retire old Forgejo custom-fork cache entries cleanly after GitHub migration.
		if (
			expectedSource === "custom-fork" &&
			typeof parsed.releaseUrl === "string" &&
			parsed.releaseUrl.startsWith("https://git.opengrind.org/Coderx/")
		) {
			return null;
		}
		return {
			checkedAt: parsed.checkedAt,
			currentVersion:
				typeof parsed.currentVersion === "string"
					? parsed.currentVersion
					: null,
			available: Boolean(parsed.available),
			releaseVersion:
				typeof parsed.releaseVersion === "string"
					? parsed.releaseVersion
					: null,
			releaseDate:
				typeof parsed.releaseDate === "string"
					? parsed.releaseDate
					: null,
			downloadSizeBytes:
				typeof parsed.downloadSizeBytes === "number"
					? parsed.downloadSizeBytes
					: null,
			apkIsArm64:
				typeof parsed.apkIsArm64 === "boolean"
					? parsed.apkIsArm64
					: undefined,
			apkName: typeof parsed.apkName === "string" ? parsed.apkName : null,
			grindrVersion:
				typeof parsed.grindrVersion === "string"
					? parsed.grindrVersion
					: null,
			grindrVersionByTag:
				parsed.grindrVersionByTag &&
				typeof parsed.grindrVersionByTag === "object" &&
				!Array.isArray(parsed.grindrVersionByTag)
					? Object.fromEntries(
							Object.entries(parsed.grindrVersionByTag).filter(
								(pair): pair is [string, string] =>
									typeof pair[1] === "string",
							),
						)
					: undefined,
			releaseSource: expectedSource,
			releaseUrl:
				typeof parsed.releaseUrl === "string"
					? parsed.releaseUrl
					: null,
			notes: typeof parsed.notes === "string" ? parsed.notes : null,
			channel:
				parsed.channel === "stable" ||
				parsed.channel === "prerelease" ||
				parsed.channel === "dev"
					? parsed.channel
					: "stable",
			releases: Array.isArray(parsed.releases)
				? parsed.releases
				: undefined,
			lastAttemptAt:
				typeof parsed.lastAttemptAt === "number"
					? parsed.lastAttemptAt
					: null,
			lastAttemptFailed: Boolean(parsed.lastAttemptFailed),
			lastErrorCode:
				parsed.lastErrorCode === "network-error" ||
				parsed.lastErrorCode === "repository-unavailable" ||
				parsed.lastErrorCode === "auth-required" ||
				parsed.lastErrorCode === "rate-limited" ||
				parsed.lastErrorCode === "invalid-metadata" ||
				parsed.lastErrorCode === "incompatible-asset" ||
				parsed.lastErrorCode === "signature-mismatch" ||
				parsed.lastErrorCode === "server-error" ||
				parsed.lastErrorCode === "check-failed"
					? parsed.lastErrorCode
					: null,
		};
	} catch {
		return null;
	}
}

export function deriveReleaseChannel(
	versionName: string,
): "stable" | "prerelease" | "dev" {
	const lower = extractCleanVersion(versionName).toLowerCase();
	if (lower.includes("dev") || lower.includes("nightly")) return "dev";
	if (
		lower.includes("rc") ||
		lower.includes("alpha") ||
		lower.includes("beta")
	) {
		return "prerelease";
	}
	return "stable";
}

export function loadLocalChangelog(): ReleaseEntry[] {
	const parsed = z.array(releaseEntrySchema).safeParse(rawReleases);
	if (!parsed.success) return [];
	return [...parsed.data].sort((a, b) => {
		const da = a.releaseDate ? Date.parse(a.releaseDate) : 0;
		const db = b.releaseDate ? Date.parse(b.releaseDate) : 0;
		return db - da;
	});
}

/**
 * Parses markdown release notes returned by the official Open Grind updater
 * into structured What's New, Bug Fixes, and Improvements lists.
 */
export function parseReleaseNotes(
	markdown: string | null | undefined,
): ParsedReleaseNotes {
	const result: ParsedReleaseNotes = {
		whatsNew: [],
		bugFixes: [],
		improvements: [],
	};
	if (!markdown) return result;
	let section: keyof ParsedReleaseNotes = "whatsNew";
	for (const rawLine of markdown.split(/\r?\n/u)) {
		const line = rawLine.trim();
		if (!line) continue;
		const heading = line.replace(/^#{1,6}\s+/u, "").toLowerCase();
		if (line.startsWith("#")) {
			if (heading.includes("fix") || heading.includes("bug")) {
				section = "bugFixes";
			} else if (
				heading.includes("improv") ||
				heading.includes("perf") ||
				heading.includes("security")
			) {
				section = "improvements";
			} else {
				section = "whatsNew";
			}
			continue;
		}
		const bullet = line.replace(/^[-*•]\s+/u, "").trim();
		if (bullet) {
			result[section].push(bullet);
		}
	}
	return result;
}

export function loadCachedUpdateCheck(
	source: ReleaseSource = "custom-fork",
): CachedUpdateInfo | null {
	try {
		const storage = globalThis.localStorage;
		if (!storage) return null;
		const key = cacheKeyFor(source);
		const raw = storage.getItem(key);
		if (raw) {
			const parsed = parseCachedUpdateInfo(raw, source);
			if (parsed) return parsed;
			// Purge corrupt or cross-source entries stored under this key.
			storage.removeItem(key);
		}
		// Retire obsolete v3 Forgejo custom cache without affecting official upstream cache.
		if (source === "custom-fork") {
			storage.removeItem(LEGACY_V3_CUSTOM_CACHE_KEY);
		}
		// Migrate v2 source-isolated cache ONLY when its embedded source strictly matches.
		const legacyV2Key = LEGACY_V2_CACHE_KEYS[source];
		const legacyV2 = storage.getItem(legacyV2Key);
		if (legacyV2) {
			const migratedV2 = parseCachedUpdateInfo(legacyV2, source);
			storage.removeItem(legacyV2Key);
			if (migratedV2) {
				storage.setItem(key, JSON.stringify(migratedV2));
				return migratedV2;
			}
		}
		// Migrate legacy shared v1 cache ONLY if its source strictly matches;
		// never cross-contaminate official and custom release views.
		const legacy = storage.getItem(LEGACY_CACHE_KEY);
		if (!legacy) return null;
		const migrated = parseCachedUpdateInfo(legacy, source);
		if (migrated) {
			storage.setItem(key, JSON.stringify(migrated));
			storage.removeItem(LEGACY_CACHE_KEY);
			return migrated;
		}
		const otherSource: ReleaseSource =
			source === "upstream" ? "custom-fork" : "upstream";
		const otherMigrated = parseCachedUpdateInfo(legacy, otherSource);
		if (otherMigrated) {
			storage.setItem(
				cacheKeyFor(otherSource),
				JSON.stringify(otherMigrated),
			);
		}
		storage.removeItem(LEGACY_CACHE_KEY);
		return null;
	} catch {
		return null;
	}
}

export function saveCachedUpdateCheck(
	info: CachedUpdateInfo,
	source?: ReleaseSource,
): void {
	try {
		const targetSource: ReleaseSource =
			source ?? info.releaseSource ?? "custom-fork";
		globalThis.localStorage?.setItem(
			cacheKeyFor(targetSource),
			JSON.stringify({ ...info, releaseSource: targetSource }),
		);
	} catch {
		// Non-fatal; keep live UI state active.
	}
}

export function isUpdateCacheStale(
	cache: CachedUpdateInfo | null,
	now: number,
	maxAgeMs: number = SIX_HOURS_MS,
): boolean {
	if (!cache || cache.checkedAt <= 0) return true;
	if (cache.lastAttemptFailed && cache.lastAttemptAt) {
		if (now - cache.lastAttemptAt < AUTO_RETRY_BACKOFF_MS) return false;
	}
	return now - cache.checkedAt >= maxAgeMs;
}
