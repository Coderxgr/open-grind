import { describe, expect, it } from "vitest";

import {
	errorReasonI18nKey,
	formatEtaCompact,
	formatSpeedCompact,
} from "./download-error-labels.ts";
import { NON_RETRYABLE_DOWNLOAD_ERRORS } from "./download-prefs.svelte.ts";

describe("Download error labels, retry classification, and transfer metrics", () => {
	it("maps every sanitized diagnostic code to a specific non-generic reason", () => {
		const specificCodes = [
			"auth-required",
			"access-expired",
			"auth-forbidden",
			"media-not-found",
			"timeout",
			"stall-timeout",
			"network-unavailable",
			"network-error",
			"dns-error",
			"tls-error",
			"redirect-refused",
			"missing-media-url",
			"unsupported-media-source",
			"unsupported-scheme",
			"malformed-media-url",
			"untrusted-media-host",
			"unexpected-content-type",
			"file-integrity-failed",
			"invalid-media-url",
			"client-not-ready",
			"media-too-large",
			"empty-file",
			"incomplete-download",
			"size-mismatch",
			"wifi-required",
			"insufficient-storage",
			"mediastore-insert-failed",
			"mediastore-stream-unavailable",
			"mediastore-finalize-failed",
			"storage-write-failed",
			"reopen-album-to-retry",
			"interrupted",
		];
		for (const code of specificCodes) {
			expect(errorReasonI18nKey(code)).not.toBe(
				"settings.downloadManager.errorReasons.generic",
			);
		}
		expect(errorReasonI18nKey(null)).toBe(
			"settings.downloadManager.errorReasons.generic",
		);
	});

	it("marks auth/permission/storage errors non-retryable and transient failures retryable", () => {
		for (const permanent of [
			"auth-required",
			"access-expired",
			"auth-forbidden",
			"media-not-found",
			"redirect-refused",
			"missing-media-url",
			"unsupported-media-source",
			"unsupported-scheme",
			"malformed-media-url",
			"untrusted-media-host",
			"unexpected-content-type",
			"file-integrity-failed",
			"invalid-media-url",
			"media-too-large",
			"empty-file",
			"insufficient-storage",
			"mediastore-insert-failed",
			"mediastore-finalize-failed",
			"size-mismatch",
			"cancelled",
		]) {
			expect(NON_RETRYABLE_DOWNLOAD_ERRORS.has(permanent)).toBe(true);
		}
		for (const transient of [
			"timeout",
			"stall-timeout",
			"network-error",
			"network-unavailable",
			"rate-limited",
			"server-error",
			"incomplete-download",
		]) {
			expect(NON_RETRYABLE_DOWNLOAD_ERRORS.has(transient)).toBe(false);
		}
	});

	it("formats transfer speed and ETA cleanly", () => {
		expect(formatSpeedCompact(null)).toBeNull();
		expect(formatSpeedCompact(0)).toBeNull();
		expect(formatSpeedCompact(512)).toBe("512 B/s");
		expect(formatSpeedCompact(2048)).toBe("2.0 KB/s");
		expect(formatSpeedCompact(2.5 * 1024 * 1024)).toBe("2.5 MB/s");

		expect(formatEtaCompact(null)).toBeNull();
		expect(formatEtaCompact(0)).toBeNull();
		expect(formatEtaCompact(12)).toBe("12s");
		expect(formatEtaCompact(85)).toBe("1m 25s");
		expect(formatEtaCompact(3720)).toBe("1h 2m");
	});
});
