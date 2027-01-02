import { beforeEach, describe, expect, it } from "vitest";

import {
	buildCachedFromReleases,
	classifyUpdateError,
	formatUpdateErrorText,
	RELEASES_PAGE,
	UPSTREAM_RELEASES_PAGE,
} from "../../routes/(protected)/(navbar)/settings/(subpage)/app/developer/developer-helpers.ts";
import {
	AUTO_RETRY_BACKOFF_MS,
	type CachedUpdateInfo,
	CUSTOM_CACHE_KEY,
	isUpdateCacheStale,
	loadCachedUpdateCheck,
	OFFICIAL_CACHE_KEY,
	saveCachedUpdateCheck,
	SIX_HOURS_MS,
} from "./changelog.ts";

function sampleCache(
	overrides: Partial<CachedUpdateInfo> = {},
): CachedUpdateInfo {
	return {
		checkedAt: 1_700_000_000_000,
		currentVersion: "0.1.0-rc.4",
		available: false,
		releaseVersion: "v0.1.0-rc.3",
		releaseDate: "2026-12-29",
		downloadSizeBytes: 27_500_000,
		apkIsArm64: true,
		grindrVersion: "26.29.0.201849",
		releaseSource: "upstream",
		notes: "Upstream notes",
		channel: "prerelease",
		...overrides,
	};
}

describe("Task 034.1 Update Center fixes", () => {
	beforeEach(() => {
		localStorage.clear();
	});

	it("never presents legacy cached upstream metadata as a custom-fork release", () => {
		localStorage.setItem(
			"opengrind.developer.lastUpdateCheck.v1",
			JSON.stringify(sampleCache({ releaseSource: "upstream" })),
		);

		expect(loadCachedUpdateCheck("custom-fork")).toBeNull();
		const upstream = loadCachedUpdateCheck("upstream");
		expect(upstream?.releaseVersion).toBe("v0.1.0-rc.3");
		expect(upstream?.releaseSource).toBe("upstream");
		expect(
			localStorage.getItem("opengrind.developer.lastUpdateCheck.v1"),
		).toBeNull();
	});

	it("keeps custom-fork and upstream caches strictly isolated", () => {
		saveCachedUpdateCheck(
			sampleCache({
				releaseSource: "custom-fork",
				releaseVersion: "v0.1.0-rc.4",
			}),
			"custom-fork",
		);
		saveCachedUpdateCheck(
			sampleCache({
				releaseSource: "upstream",
				releaseVersion: "v0.1.0-rc.3",
			}),
			"upstream",
		);

		expect(loadCachedUpdateCheck("custom-fork")?.releaseVersion).toBe(
			"v0.1.0-rc.4",
		);
		expect(loadCachedUpdateCheck("upstream")?.releaseVersion).toBe(
			"v0.1.0-rc.3",
		);
	});

	it("classifies distinct HTTP/network/metadata error codes accurately", () => {
		expect(classifyUpdateError("repository-unavailable")).toEqual({
			status: "repository-unavailable",
			code: "repository-unavailable",
		});
		expect(classifyUpdateError("auth-required")).toEqual({
			status: "auth-required",
			code: "auth-required",
		});
		expect(classifyUpdateError("rate-limited")).toEqual({
			status: "rate-limited",
			code: "rate-limited",
		});
		expect(classifyUpdateError("invalid-metadata")).toEqual({
			status: "invalid-metadata",
			code: "invalid-metadata",
		});
		expect(classifyUpdateError("incompatible-asset")).toEqual({
			status: "incompatible-asset",
			code: "incompatible-asset",
		});
		expect(classifyUpdateError("signature-mismatch")).toEqual({
			status: "signature-mismatch",
			code: "signature-mismatch",
		});
		expect(classifyUpdateError("network-error")).toEqual({
			status: "offline",
			code: "network-error",
		});
		expect(classifyUpdateError("server-error")).toEqual({
			status: "failed",
			code: "server-error",
		});
	});

	it("marks empty release list as isEmpty without fabricating a version", () => {
		const res = buildCachedFromReleases({
			releases: [],
			now: 1234,
			cleanInstalledVersion: "0.1.0-rc.4",
			displayInstalledVersion: "v0.1.0-rc.4",
			releaseChannel: "prerelease",
			grindrCache: {},
			source: "custom-fork",
		});
		expect(res.isEmpty).toBe(true);
		expect(res.isNewer).toBe(false);
		expect(res.info.releaseVersion).toBeNull();
		expect(res.info.grindrVersion).toBeNull();
	});

	it("never marks upstream reference releases as installable updates", () => {
		const res = buildCachedFromReleases({
			releases: [
				{
					tagName: "v9.9.9",
					name: "v9.9.9",
					body: "Upstream only",
					prerelease: false,
					publishedAt: "2026-12-31T00:00:00Z",
					htmlUrl:
						"https://git.opengrind.org/open-grind/open-grind/releases/tag/v9.9.9",
					apkName: "open-grind-v9.9.9-android-arm64-v8a.apk",
					apkSizeBytes: 30_000_000,
					apkIsArm64: true,
					apkDownloadUrl:
						"https://git.opengrind.org/open-grind/open-grind/releases/download/v9.9.9/a.apk",
					grindrVersion: null,
					releaseSource: "upstream",
				},
			],
			now: 1234,
			cleanInstalledVersion: "0.1.0-rc.4",
			displayInstalledVersion: "v0.1.0-rc.4",
			releaseChannel: "prerelease",
			grindrCache: {},
			source: "upstream",
		});
		expect(res.isNewer).toBe(false);
		expect(res.info.available).toBe(false);
		expect(res.info.grindrVersion).toBeNull();
	});

	it("enforces six-hour staleness and five-minute failure backoff", () => {
		const now = 1_700_000_000_000 + SIX_HOURS_MS;
		expect(isUpdateCacheStale(null, now)).toBe(true);
		expect(
			isUpdateCacheStale(
				sampleCache({
					releaseSource: "custom-fork",
					checkedAt: now - SIX_HOURS_MS + 1000,
				}),
				now,
			),
		).toBe(false);
		expect(
			isUpdateCacheStale(
				sampleCache({
					releaseSource: "custom-fork",
					checkedAt: now - SIX_HOURS_MS,
				}),
				now,
			),
		).toBe(true);
		expect(
			isUpdateCacheStale(
				sampleCache({
					releaseSource: "custom-fork",
					checkedAt: now - SIX_HOURS_MS - 1000,
					lastAttemptFailed: true,
					lastAttemptAt: now - AUTO_RETRY_BACKOFF_MS + 5000,
				}),
				now,
			),
		).toBe(false);
	});

	it("migrates v2 caches to v3 keys and purges cross-source entries (034.2)", () => {
		localStorage.setItem(
			"opengrind.updater.cache.upstream.v2",
			JSON.stringify(
				sampleCache({
					releaseSource: "upstream",
					releaseVersion: "v0.1.0-rc.3",
				}),
			),
		);
		localStorage.setItem(
			CUSTOM_CACHE_KEY,
			JSON.stringify(
				sampleCache({
					releaseSource: "upstream",
					releaseVersion: "v0.1.0-rc.3",
				}),
			),
		);

		const official = loadCachedUpdateCheck("upstream");
		expect(official?.releaseVersion).toBe("v0.1.0-rc.3");
		expect(localStorage.getItem(OFFICIAL_CACHE_KEY)).not.toBeNull();
		expect(
			localStorage.getItem("opengrind.updater.cache.upstream.v2"),
		).toBeNull();

		expect(loadCachedUpdateCheck("custom-fork")).toBeNull();
		expect(localStorage.getItem(CUSTOM_CACHE_KEY)).toBeNull();

		expect(
			formatUpdateErrorText("repository-unavailable", "upstream"),
		).toContain("Official Open Grind");
		expect(
			formatUpdateErrorText("repository-unavailable", "custom-fork"),
		).toContain("Custom release repository");
	});

	it("retires legacy Forgejo custom cache and rejects stale Forgejo release URLs (036)", () => {
		expect(CUSTOM_CACHE_KEY).toBe(
			"opengrind.updater.cache.custom.github.v4",
		);
		expect(RELEASES_PAGE).toBe(
			"https://github.com/Coderxgr/open-grind/releases",
		);
		expect(UPSTREAM_RELEASES_PAGE).toBe(
			"https://git.opengrind.org/open-grind/open-grind/releases",
		);

		localStorage.setItem(
			"opengrind.updater.cache.custom.v3",
			JSON.stringify(
				sampleCache({
					releaseSource: "custom-fork",
					releaseVersion: "v0.1.0-rc.4",
					releaseUrl:
						"https://git.opengrind.org/Coderx/open-grind/releases/tag/v0.1.0-rc.4",
				}),
			),
		);
		expect(loadCachedUpdateCheck("custom-fork")).toBeNull();
		expect(
			localStorage.getItem("opengrind.updater.cache.custom.v3"),
		).toBeNull();

		saveCachedUpdateCheck(
			sampleCache({
				releaseSource: "custom-fork",
				releaseVersion: "v0.1.0-rc.4",
				releaseUrl:
					"https://git.opengrind.org/Coderx/open-grind/releases/tag/v0.1.0-rc.4",
			}),
			"custom-fork",
		);
		expect(loadCachedUpdateCheck("custom-fork")).toBeNull();
		expect(localStorage.getItem(CUSTOM_CACHE_KEY)).toBeNull();
	});
});
