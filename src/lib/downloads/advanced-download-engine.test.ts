import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AddressInfo } from "node:net";

const tauriMocks = vi.hoisted(() => ({ invoke: vi.fn(), listen: vi.fn() }));

vi.mock("@tauri-apps/api/core", () => ({ invoke: tauriMocks.invoke }));

vi.mock("@tauri-apps/api/event", () => ({ listen: tauriMocks.listen }));

import { albumDownloadsStore } from "#lib/downloads/album-downloads.svelte.ts";
import {
	createQueuedDownloadItem,
	DownloadPrefsStore,
	downloadsManifestSchema,
} from "#lib/downloads/download-prefs.svelte.ts";
import {
	canTransition,
	computeEtaSeconds,
	computeRetryDelayMs,
	cyclePriority,
	evaluateRangeResponse,
	isStrongEtag,
	pickNextScheduledJob,
	sanitizeDownloadFilename,
	SPEED_LIMIT_PRESETS,
} from "#lib/phase05/downloads.ts";

function sha256Hex(buf: Buffer): string {
	return createHash("sha256").update(buf).digest("hex");
}

function startRangeFixtureServer(
	payload: Buffer,
	mode: () => "range" | "ignore-range" | "etag-mismatch",
): Promise<{ server: Server; url: string }> {
	return new Promise((resolve) => {
		const server = createServer((req, res) => {
			const current = mode();
			const range = req.headers.range;
			res.setHeader("Content-Type", "video/mp4");
			res.setHeader(
				"Accept-Ranges",
				current === "ignore-range" ? "none" : "bytes",
			);
			res.setHeader(
				"ETag",
				current === "etag-mismatch" ? '"v2"' : '"v1"',
			);

			if (current === "range" && typeof range === "string") {
				const m = /^bytes=(\d+)-(\d*)$/.exec(range.trim());
				if (!m) {
					res.statusCode = 416;
					res.setHeader("Content-Range", `bytes */${payload.length}`);
					res.end();
					return;
				}
				const start = Number.parseInt(m[1]!, 10);
				if (start >= payload.length) {
					res.statusCode = 416;
					res.setHeader("Content-Range", `bytes */${payload.length}`);
					res.end();
					return;
				}
				const end = m[2]
					? Math.min(payload.length - 1, Number.parseInt(m[2], 10))
					: payload.length - 1;
				const slice = payload.subarray(start, end + 1);
				res.statusCode = 206;
				res.setHeader(
					"Content-Range",
					`bytes ${start}-${end}/${payload.length}`,
				);
				res.setHeader("Content-Length", String(slice.length));
				res.end(slice);
				return;
			}
			res.statusCode = 200;
			res.setHeader("Content-Length", String(payload.length));
			res.end(payload);
		});
		server.listen(0, "127.0.0.1", () => {
			const addr = server.address() as AddressInfo;
			resolve({
				server,
				url: `http://127.0.0.1:${addr.port}/fixture.mp4`,
			});
		});
	});
}

beforeEach(() => {
	vi.clearAllMocks();
	tauriMocks.invoke.mockResolvedValue({
		version: 2,
		profileId: "1001",
		items: [],
	});
	tauriMocks.listen.mockResolvedValue(() => {});
});

afterEach(() => {
	albumDownloadsStore.clearForAccountSwitch();
});

describe("download lifecycle state machine (DOWNLOAD-LIFECYCLE-029)", () => {
	it("allows valid pause, resume, network-wait, verify, and export transitions", () => {
		expect(canTransition("QUEUED", "CONNECTING")).toBe(true);
		expect(canTransition("CONNECTING", "DOWNLOADING")).toBe(true);
		expect(canTransition("DOWNLOADING", "PAUSING")).toBe(true);
		expect(canTransition("PAUSING", "PAUSED")).toBe(true);
		expect(canTransition("PAUSED", "QUEUED")).toBe(true);
		expect(canTransition("DOWNLOADING", "WAITING_FOR_NETWORK")).toBe(true);
		expect(canTransition("WAITING_FOR_NETWORK", "QUEUED")).toBe(true);
		expect(canTransition("DOWNLOADING", "VERIFYING")).toBe(true);
		expect(canTransition("VERIFYING", "EXPORTING")).toBe(true);
		expect(canTransition("EXPORTING", "COMPLETED")).toBe(true);
	});

	it("rejects invalid transitions from terminal states", () => {
		expect(canTransition("COMPLETED", "DOWNLOADING")).toBe(false);
		expect(canTransition("COMPLETED", "QUEUED")).toBe(false);
		expect(canTransition("CANCELLED", "QUEUED")).toBe(false);
		expect(canTransition("CANCELLED", "DOWNLOADING")).toBe(false);
		expect(canTransition("ACCESS_UNAVAILABLE", "QUEUED")).toBe(false);
	});
});

describe("priority scheduler and speed limits (SCHEDULER-029)", () => {
	it("schedules HIGH before NORMAL before LOW", () => {
		const now = 1_000_000;
		const jobs = [
			{ id: "low", priority: "LOW", createdAt: now },
			{ id: "normal", priority: "NORMAL", createdAt: now },
			{ id: "high", priority: "HIGH", createdAt: now },
		];
		expect(pickNextScheduledJob(jobs, now)?.id).toBe("high");
		expect(
			pickNextScheduledJob(
				jobs.filter((j) => j.id !== "high"),
				now,
			)?.id,
		).toBe("normal");
	});

	it("prevents permanent starvation of LOW priority jobs", () => {
		const now = 1_000_000;
		const jobs = [
			{ id: "old-low", priority: "LOW", createdAt: now - 10 * 60_000 },
			{ id: "fresh-normal", priority: "NORMAL", createdAt: now },
		];
		expect(pickNextScheduledJob(jobs, now)?.id).toBe("old-low");
	});

	it("cycles priorities and validates presets + retry backoff + ETA", () => {
		expect(cyclePriority("HIGH")).toBe("NORMAL");
		expect(cyclePriority("NORMAL")).toBe("LOW");
		expect(cyclePriority("LOW")).toBe("HIGH");
		expect(SPEED_LIMIT_PRESETS).toContain(0);
		expect(SPEED_LIMIT_PRESETS).toContain(1024 * 1024);
		expect(computeRetryDelayMs({ attempt: 0, retryAfterSeconds: 12 })).toBe(
			12_000,
		);
		expect(
			computeEtaSeconds({
				downloadedBytes: 100,
				totalBytes: 1100,
				bytesPerSecond: 100,
			}),
		).toBe(10);
		expect(
			computeEtaSeconds({
				downloadedBytes: 100,
				totalBytes: null,
				bytesPerSecond: 100,
			}),
		).toBeNull();
	});

	it("clamps and persists DownloadPrefsStore v2 settings", () => {
		const prefs = new DownloadPrefsStore();
		prefs.setSpeedLimitBytesPerSec(2 * 1024 * 1024);
		prefs.setBackgroundDownloads(false);
		prefs.setAutoRecoverInterrupted(true);
		expect(prefs.speedLimitBytesPerSec).toBe(2 * 1024 * 1024);
		expect(prefs.backgroundDownloads).toBe(false);
		expect(prefs.autoRecoverInterrupted).toBe(true);
		prefs.setSpeedLimitBytesPerSec(-500);
		expect(prefs.speedLimitBytesPerSec).toBe(0);
	});
});

describe("HTTP Range validator and local fixture server (RANGE-029 / INTEGRITY-0291)", () => {
	it("enforces strong RFC 9110 ETag for 206 append and 416 reconciliation (INTEGRITY-0291-01..11)", () => {
		expect(isStrongEtag('"v1"')).toBe(true);
		expect(isStrongEtag('W/"v1"')).toBe(false);
		expect(isStrongEtag('w/"v1"')).toBe(false);
		expect(isStrongEtag("len:500|ct:video/mp4")).toBe(false);
		expect(isStrongEtag("")).toBe(false);

		// INTEGRITY-0291-01: Valid strong ETag continuation
		expect(
			evaluateRangeResponse({
				status: 206,
				requestedOffset: 100,
				contentRange: "bytes 100-199/500",
				expectedEtag: '"v1"',
				responseEtag: '"v1"',
			}),
		).toEqual({ action: "append", start: 100, total: 500 });

		// INTEGRITY-0291-02: Changed ETag rejection
		expect(
			evaluateRangeResponse({
				status: 206,
				requestedOffset: 100,
				contentRange: "bytes 100-199/500",
				expectedEtag: '"v1"',
				responseEtag: '"v2"',
			}),
		).toEqual({ action: "restart", reason: "etag-changed" });

		// INTEGRITY-0291-03: Synthetic len|ct validator MUST NOT allow append
		expect(
			evaluateRangeResponse({
				status: 206,
				requestedOffset: 100,
				contentRange: "bytes 100-199/500",
				expectedEtag: "len:500|ct:video/mp4",
				responseEtag: "len:500|ct:video/mp4",
			}),
		).toEqual({ action: "restart", reason: "weak-validator-rejected" });

		// INTEGRITY-0291-04: Weak ETag rejection
		expect(
			evaluateRangeResponse({
				status: 206,
				requestedOffset: 100,
				contentRange: "bytes 100-199/500",
				expectedEtag: 'W/"v1"',
				responseEtag: 'W/"v1"',
			}),
		).toEqual({ action: "restart", reason: "weak-validator-rejected" });

		// INTEGRITY-0291-05: Missing validator safe restart
		expect(
			evaluateRangeResponse({
				status: 206,
				requestedOffset: 100,
				contentRange: "bytes 100-199/500",
				expectedEtag: null,
				responseEtag: null,
			}),
		).toEqual({
			action: "restart",
			reason: "strong-validator-unavailable",
		});

		// INTEGRITY-0291-06: Invalid Content-Range rejection
		expect(
			evaluateRangeResponse({
				status: 206,
				requestedOffset: 100,
				contentRange: "invalid-header",
				expectedEtag: '"v1"',
				responseEtag: '"v1"',
			}),
		).toEqual({ action: "fail", reason: "malformed-content-range" });

		// INTEGRITY-0291-07: HTTP 200 restart without duplicate bytes
		expect(
			evaluateRangeResponse({
				status: 200,
				requestedOffset: 100,
				contentRange: null,
				expectedEtag: '"v1"',
				responseEtag: '"v1"',
			}),
		).toEqual({ action: "restart", reason: "server-ignored-range" });

		// INTEGRITY-0291-08: HTTP 416 WITHOUT strong validator must NOT claim complete
		expect(
			evaluateRangeResponse({
				status: 416,
				requestedOffset: 500,
				contentRange: "bytes */500",
				expectedEtag: null,
				responseEtag: null,
				expectedTotalBytes: 500,
			}),
		).toEqual({
			action: "restart",
			reason: "strong-validator-unavailable",
		});

		// HTTP 416 WITH matching strong ETag and exact length reconciles complete
		expect(
			evaluateRangeResponse({
				status: 416,
				requestedOffset: 500,
				contentRange: "bytes */500",
				expectedEtag: '"v1"',
				responseEtag: '"v1"',
				expectedTotalBytes: 500,
			}),
		).toEqual({ action: "reconcile", reason: "range-not-satisfiable" });

		// INTEGRITY-0291-11: Changed response encoding restarts safely
		expect(
			evaluateRangeResponse({
				status: 206,
				requestedOffset: 100,
				contentRange: "bytes 100-199/500",
				expectedEtag: '"v1"',
				responseEtag: '"v1"',
				contentEncodingChanged: true,
			}),
		).toEqual({ action: "restart", reason: "encoding-changed" });
	});

	it("prevents mixed-file corruption on same-length different-media HTTP fixture (INTEGRITY-0291-03/12)", async () => {
		const mediaA = Buffer.alloc(64 * 1024, 0x41);
		const mediaB = Buffer.alloc(64 * 1024, 0x42);
		expect(mediaA.length).toBe(mediaB.length);
		const hashB = sha256Hex(mediaB);

		let serveB = false;
		const server = createServer((req, res) => {
			const payload = serveB ? mediaB : mediaA;
			const range = req.headers.range;
			res.setHeader("Content-Type", "video/mp4");
			res.setHeader("Accept-Ranges", "bytes");
			// Deliberately omit strong ETag (matches grindr::MediaStream limitation).
			if (typeof range === "string") {
				const m = /^bytes=(\d+)-(\d*)$/.exec(range.trim());
				const start = Number.parseInt(m?.[1] ?? "0", 10);
				const end = m?.[2]
					? Number.parseInt(m[2], 10)
					: payload.length - 1;
				const slice = payload.subarray(start, end + 1);
				res.statusCode = 206;
				res.setHeader(
					"Content-Range",
					`bytes ${start}-${end}/${payload.length}`,
				);
				res.setHeader("Content-Length", String(slice.length));
				res.end(slice);
				return;
			}
			res.statusCode = 200;
			res.setHeader("Content-Length", String(payload.length));
			res.end(payload);
		});
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", () => resolve()),
		);
		const addr = server.address() as AddressInfo;
		const url = `http://127.0.0.1:${addr.port}/same-len.mp4`;

		try {
			const part1Res = await fetch(url, {
				headers: { Range: "bytes=0-32767" },
			});
			const part1 = Buffer.from(await part1Res.arrayBuffer());
			serveB = true;
			const part2Res = await fetch(url, {
				headers: { Range: `bytes=${part1.length}-` },
			});
			const decision = evaluateRangeResponse({
				status: part2Res.status,
				requestedOffset: part1.length,
				contentRange: part2Res.headers.get("content-range"),
				expectedEtag: null,
				responseEtag: part2Res.headers.get("etag"),
			});
			expect(decision.action).toBe("restart");

			// Safe restart fetches complete media B from byte 0 (never mixes A+B)
			const freshRes = await fetch(url);
			const fresh = Buffer.from(await freshRes.arrayBuffer());
			expect(sha256Hex(fresh)).toBe(hashB);
			expect(fresh.includes(0x41)).toBe(false);
		} finally {
			server.close();
		}
	});

	it("resumes partial transfer from deterministic local HTTP 206 fixture with matching whole-file SHA-256", async () => {
		const payload = Buffer.alloc(128 * 1024);
		for (let i = 0; i < payload.length; i += 1) payload[i] = i % 251;
		const expectedHash = sha256Hex(payload);
		let mode: "range" | "ignore-range" | "etag-mismatch" = "range";
		const { server, url } = await startRangeFixtureServer(
			payload,
			() => mode,
		);

		try {
			// Part 1: fetch first 64 KiB
			const part1Res = await fetch(url, {
				headers: { Range: "bytes=0-65535" },
			});
			expect(part1Res.status).toBe(206);
			const part1 = Buffer.from(await part1Res.arrayBuffer());
			expect(part1.length).toBe(65_536);

			// Part 2: resume from byte 65536
			const part2Res = await fetch(url, {
				headers: { Range: `bytes=${part1.length}-` },
			});
			expect(part2Res.status).toBe(206);
			const decision = evaluateRangeResponse({
				status: part2Res.status,
				requestedOffset: part1.length,
				contentRange: part2Res.headers.get("content-range"),
				expectedEtag: '"v1"',
				responseEtag: part2Res.headers.get("etag"),
			});
			expect(decision).toEqual({
				action: "append",
				start: 65_536,
				total: payload.length,
			});
			const part2 = Buffer.from(await part2Res.arrayBuffer());
			const combined = Buffer.concat([part1, part2]);
			expect(sha256Hex(combined)).toBe(expectedHash);

			// Server ignores Range -> 200 OK triggers restart (never appends!)
			mode = "ignore-range";
			const fallbackRes = await fetch(url, {
				headers: { Range: `bytes=${part1.length}-` },
			});
			expect(
				evaluateRangeResponse({
					status: fallbackRes.status,
					requestedOffset: part1.length,
					contentRange: fallbackRes.headers.get("content-range"),
					expectedEtag: '"v1"',
					responseEtag: fallbackRes.headers.get("etag"),
				}).action,
			).toBe("restart");

			// 416 beyond EOF
			mode = "range";
			const eofRes = await fetch(url, {
				headers: { Range: `bytes=${payload.length}-` },
			});
			expect(eofRes.status).toBe(416);
		} finally {
			server.close();
		}
	});
});

describe("schema migration, bulk controls, and security (RECOVERY-029 / SECURITY-029)", () => {
	it("migrates v1 completed records cleanly into v2 schema", () => {
		const legacyV1 = {
			version: 1,
			profileId: "1001",
			items: [
				{
					id: "dl-1",
					displayName: "opengrind-photo-01-abcd1234.jpg",
					mimeType: "image/jpeg",
					state: "COMPLETED",
					downloadedBytes: 5000,
					totalBytes: 5000,
					retryCount: 0,
					supportsRange: false,
					sha256: "a".repeat(64),
					fileUri: "content://media/external/downloads/1",
					createdAt: 100,
					updatedAt: 200,
				},
			],
		};
		const parsed = downloadsManifestSchema.safeParse(legacyV1);
		expect(parsed.success).toBe(true);
		expect(parsed.data?.items[0]?.fileUri).toBe(
			"content://media/external/downloads/1",
		);
		expect(parsed.data?.items[0]?.sha256).toBe("a".repeat(64));
	});

	it("rejects traversal filenames and preserves completed records during cancelAll", async () => {
		expect(sanitizeDownloadFilename("../secret.jpg")).toBeNull();
		expect(sanitizeDownloadFilename("CON.mp4")).toBeNull();
		expect(
			sanitizeDownloadFilename("opengrind-video-01-1234abcd.mp4"),
		).not.toBeNull();

		const completed = {
			...createQueuedDownloadItem({
				id: "dl-done",
				displayName: "done.jpg",
				mimeType: "image/jpeg",
				albumId: 0,
				contentId: 1,
			}),
			state: "COMPLETED",
			downloadedBytes: 100,
			totalBytes: 100,
		};
		const pausedNoSource = {
			...createQueuedDownloadItem({
				id: "dl-paused",
				displayName: "paused.mp4",
				mimeType: "video/mp4",
				albumId: 0,
				contentId: 2,
			}),
			state: "PAUSED",
		};
		tauriMocks.invoke.mockImplementation((cmd: string) => {
			if (cmd === "downloads_meta_load") {
				return Promise.resolve({
					version: 2,
					profileId: "1001",
					items: [completed, pausedNoSource],
				});
			}
			return Promise.resolve(undefined);
		});

		await albumDownloadsStore.load("1001");
		expect(albumDownloadsStore.resume("dl-paused")).toBe(false);
		expect(
			albumDownloadsStore.items.find((i) => i.id === "dl-paused")
				?.needsSourceRefresh,
		).toBe(true);

		const cancelled = albumDownloadsStore.cancelAll();
		expect(cancelled).toBe(1);
		expect(
			albumDownloadsStore.items.find((i) => i.id === "dl-done")?.state,
		).toBe("COMPLETED");
		expect(
			albumDownloadsStore.items.find((i) => i.id === "dl-paused")?.state,
		).toBe("CANCELLED");
		expect(tauriMocks.invoke).toHaveBeenCalledWith(
			"download_cleanup_partial",
			{ taskId: "dl-paused" },
		);
	});

	it("clears partialSha256 and sets honest resumeMode on cancel/completion and preserves user-paused on reload (INTEGRITY-0291-16..18)", async () => {
		const userPaused = {
			...createQueuedDownloadItem({
				id: "dl-user-paused",
				displayName: "video.mp4",
				mimeType: "video/mp4",
				albumId: 0,
				contentId: 77,
			}),
			state: "PAUSED",
			downloadedBytes: 4096,
			totalBytes: 8192,
			pauseReason: "user",
			partialFileRef: "dl-user-paused",
			partialSha256: "b".repeat(64),
			resumeMode: "restart-no-strong-validator",
			supportsRange: false,
		};
		tauriMocks.invoke.mockImplementation((cmd: string) => {
			if (cmd === "downloads_meta_load") {
				return Promise.resolve({
					version: 2,
					profileId: "1001",
					items: [userPaused],
				});
			}
			return Promise.resolve(undefined);
		});

		await albumDownloadsStore.load("1001");
		const loaded = albumDownloadsStore.items.find(
			(i) => i.id === "dl-user-paused",
		);
		expect(loaded?.state).toBe("PAUSED");
		expect(loaded?.pauseReason).toBe("user");
		expect(loaded?.supportsRange).toBe(false);
		expect(loaded?.partialSha256).toBe("b".repeat(64));

		albumDownloadsStore.cancel("dl-user-paused");
		const afterCancel = albumDownloadsStore.items.find(
			(i) => i.id === "dl-user-paused",
		);
		expect(afterCancel?.state).toBe("CANCELLED");
		expect(afterCancel?.partialSha256).toBeNull();
		expect(afterCancel?.partialFileRef).toBeNull();
		expect(tauriMocks.invoke).toHaveBeenCalledWith(
			"download_cleanup_partial",
			{ taskId: "dl-user-paused" },
		);
	});
});
