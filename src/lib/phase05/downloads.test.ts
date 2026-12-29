import { describe, expect, it } from "vitest";

import {
	canTransition,
	clampConcurrency,
	computeEtaSeconds,
	computeRetryDelayMs,
	evaluateRangeResponse,
	isRetryableHttpStatus,
	sanitizeDownloadFilename,
} from "./downloads.ts";

describe("F28 downloads", () => {
	it("enforces deterministic state machine transitions", () => {
		expect(canTransition("QUEUED", "CONNECTING")).toBe(true);
		expect(canTransition("DOWNLOADING", "VERIFYING")).toBe(true);
		expect(canTransition("VERIFYING", "FINALIZING")).toBe(true);
		expect(canTransition("FINALIZING", "COMPLETED")).toBe(true);
		expect(canTransition("COMPLETED", "DOWNLOADING")).toBe(false);
		expect(canTransition("QUEUED", "COMPLETED")).toBe(false);
		expect(canTransition("CANCELLED", "QUEUED")).toBe(false);
	});

	it("sanitizes filenames and bounds concurrency (1..5, default 3)", () => {
		expect(sanitizeDownloadFilename("file.bin")).toBe("file.bin");
		expect(sanitizeDownloadFilename("../evil")).toBeNull();
		expect(sanitizeDownloadFilename("a/b.jpg")).toBeNull();
		expect(sanitizeDownloadFilename("NUL.txt")).toBeNull();
		expect(sanitizeDownloadFilename("a\u0000b")).toBeNull();
		expect(clampConcurrency(1)).toBe(1);
		expect(clampConcurrency(5)).toBe(5);
		expect(clampConcurrency(99)).toBe(3);
	});

	it("validates HTTP Range 206, 200, 416, malformed headers, and ETag changes", () => {
		expect(
			evaluateRangeResponse({
				status: 206,
				requestedOffset: 100,
				contentRange: "bytes 100-199/500",
				expectedEtag: '"v1"',
				responseEtag: '"v1"',
			}),
		).toEqual({ action: "append", start: 100, total: 500 });

		expect(
			evaluateRangeResponse({
				status: 206,
				requestedOffset: 100,
				contentRange: "bytes 50-199/500",
				expectedEtag: null,
				responseEtag: null,
			}),
		).toEqual({ action: "restart", reason: "offset-mismatch" });

		expect(
			evaluateRangeResponse({
				status: 206,
				requestedOffset: 100,
				contentRange: "garbage",
				expectedEtag: null,
				responseEtag: null,
			}),
		).toEqual({ action: "fail", reason: "malformed-content-range" });

		expect(
			evaluateRangeResponse({
				status: 200,
				requestedOffset: 100,
				contentRange: null,
				expectedEtag: null,
				responseEtag: null,
			}),
		).toEqual({ action: "restart", reason: "server-ignored-range" });

		expect(
			evaluateRangeResponse({
				status: 416,
				requestedOffset: 500,
				contentRange: "bytes */500",
				expectedEtag: null,
				responseEtag: null,
			}),
		).toEqual({ action: "reconcile", reason: "range-not-satisfiable" });

		expect(
			evaluateRangeResponse({
				status: 206,
				requestedOffset: 100,
				contentRange: "bytes 100-199/500",
				expectedEtag: '"v1"',
				responseEtag: '"v2"',
			}),
		).toEqual({ action: "restart", reason: "etag-changed" });
	});

	it("classifies retryable statuses, backoff delays, and ETA safely", () => {
		expect(isRetryableHttpStatus(429)).toBe(true);
		expect(isRetryableHttpStatus(503)).toBe(true);
		expect(isRetryableHttpStatus(401)).toBe(false);
		expect(isRetryableHttpStatus(403)).toBe(false);
		expect(isRetryableHttpStatus(404)).toBe(false);

		expect(computeRetryDelayMs({ attempt: 0 })).toBe(1_000);
		expect(computeRetryDelayMs({ attempt: 2 })).toBe(4_000);
		expect(computeRetryDelayMs({ attempt: 0, retryAfterSeconds: 15 })).toBe(
			15_000,
		);
		expect(
			computeEtaSeconds({
				downloadedBytes: 500,
				totalBytes: null,
				bytesPerSecond: 100,
			}),
		).toBeNull();
		expect(
			computeEtaSeconds({
				downloadedBytes: 500,
				totalBytes: 1_000,
				bytesPerSecond: 100,
			}),
		).toBe(5);
	});
});
