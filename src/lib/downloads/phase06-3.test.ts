import { describe, expect, it } from "vitest";

import { evaluateRangeResponse } from "#lib/phase05/downloads.ts";
import { errorReasonI18nKey } from "./download-error-labels.ts";
import { mediaKindForMime } from "./download-native.ts";
import {
	createQueuedDownloadItem,
	downloadsManifestSchema,
	NON_RETRYABLE_DOWNLOAD_ERRORS,
} from "./download-prefs.svelte.ts";

describe("Phase 06.3 Download Manager enhancements", () => {
	it("maps custom SAF folder errors to specific non-retryable reasons", () => {
		for (const code of [
			"custom-folder-permission-revoked",
			"custom-folder-unavailable",
			"custom-folder-write-failed",
		]) {
			expect(NON_RETRYABLE_DOWNLOAD_ERRORS.has(code)).toBe(true);
			expect(errorReasonI18nKey(code)).not.toBe(
				"settings.downloadManager.errorReasons.generic",
			);
		}
	});

	it("classifies media kinds accurately for thumbnails and icons", () => {
		expect(mediaKindForMime("image/jpeg")).toBe("photo");
		expect(mediaKindForMime("image/webp")).toBe("photo");
		expect(mediaKindForMime("image/gif")).toBe("gif");
		expect(mediaKindForMime("video/mp4")).toBe("video");
		expect(mediaKindForMime("audio/aac; codecs=mp4a")).toBe("audio");
		expect(mediaKindForMime("application/pdf")).toBe("file");
		expect(mediaKindForMime(null)).toBe("file");
	});

	it("persists only non-secret recovery metadata without signed URLs or tokens", () => {
		const item = createQueuedDownloadItem({
			id: "dl-test-1",
			displayName: "opengrind-photo-01-abcd1234.jpg",
			mimeType: "image/jpeg",
			albumId: 42,
			contentId: 7,
			now: 1_700_000_000_000,
		});
		const parsed = downloadsManifestSchema.safeParse({
			version: 1,
			profileId: "1001",
			items: [
				{
					...item,
					destinationKind: "custom",
					destinationLabel: "Pictures/OpenGrind",
					mediaKind: "photo",
				},
			],
		});
		expect(parsed.success).toBe(true);
		const serialized = JSON.stringify(parsed.success ? parsed.data : {});
		expect(serialized).not.toContain("Signature=");
		expect(serialized).not.toContain("Authorization");
		expect(serialized).not.toContain("https://");
		expect(serialized).toContain("Pictures/OpenGrind");
	});

	it("validates HTTP Range responses strictly against offset, ETag, and status", () => {
		expect(
			evaluateRangeResponse({
				status: 206,
				requestedOffset: 1024,
				contentRange: "bytes 1024-2047/4096",
				expectedEtag: '"v1"',
				responseEtag: '"v1"',
			}),
		).toEqual({ action: "append", start: 1024, total: 4096 });

		expect(
			evaluateRangeResponse({
				status: 206,
				requestedOffset: 1024,
				contentRange: "bytes 1024-2047/4096",
				expectedEtag: '"v1"',
				responseEtag: '"v2"',
			}),
		).toEqual({ action: "restart", reason: "etag-changed" });

		expect(
			evaluateRangeResponse({
				status: 200,
				requestedOffset: 1024,
				contentRange: null,
				expectedEtag: null,
				responseEtag: null,
			}),
		).toEqual({ action: "restart", reason: "server-ignored-range" });

		expect(
			evaluateRangeResponse({
				status: 206,
				requestedOffset: 1024,
				contentRange: "bytes 512-2047/4096",
				expectedEtag: null,
				responseEtag: null,
			}),
		).toEqual({
			action: "restart",
			reason: "strong-validator-unavailable",
		});

		expect(
			evaluateRangeResponse({
				status: 206,
				requestedOffset: 1024,
				contentRange: "bytes 512-2047/4096",
				expectedEtag: '"v1"',
				responseEtag: '"v1"',
			}),
		).toEqual({ action: "restart", reason: "offset-mismatch" });

		expect(
			evaluateRangeResponse({
				status: 206,
				requestedOffset: 0,
				contentRange: null,
				expectedEtag: '"v1"',
				responseEtag: '"v1"',
			}),
		).toEqual({ action: "fail", reason: "missing-content-range" });

		expect(
			evaluateRangeResponse({
				status: 416,
				requestedOffset: 4096,
				contentRange: "bytes */4096",
				expectedEtag: '"v1"',
				responseEtag: '"v1"',
				expectedTotalBytes: 4096,
			}),
		).toEqual({ action: "reconcile", reason: "range-not-satisfiable" });

		expect(
			evaluateRangeResponse({
				status: 416,
				requestedOffset: 4096,
				contentRange: "bytes */4096",
				expectedEtag: '"v1"',
				responseEtag: '"v1"',
			}),
		).toEqual({ action: "restart", reason: "range-not-satisfiable" });
	});
});
