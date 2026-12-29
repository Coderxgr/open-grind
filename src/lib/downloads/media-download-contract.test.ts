import { describe, expect, it } from "vitest";

import {
	buildSafeAlbumFilename,
	evaluateAlbumSlideEligibility,
	remainingEligibleSlides,
} from "./album-download-helpers.ts";
import {
	evaluateChatImageEligibility,
	evaluateChatVideoEligibility,
	mimeTypeFromUrl,
	stableMediaId,
} from "./media-download-contract.ts";

describe("media-download-contract (Phase 06.1.4)", () => {
	const SIGNED_VIDEO =
		"https://d3lyqctnm3b6pb.cloudfront.net/chat/video-abc.mp4?Expires=1893456000&Signature=xyz";
	const SIGNED_PHOTO =
		"https://cdns.grindr.com/images/profile/1024x1024/abc123?token=foo";
	const GIF_URL = "https://media2.giphy.com/media/abc/giphy.gif";
	const PNG_URL = "https://cdns.grindr.com/images/chat/sample.png";
	const WEBP_URL = "https://cdns.grindr.com/images/chat/sample.webp";

	it("TEST 01 & TEST 04: allows eligible sent video without remote profile ID", () => {
		const res = evaluateChatVideoEligibility({
			messageType: "Video",
			isOut: true,
			url: SIGNED_VIDEO,
			contentType: "video/mp4",
			maxViews: 1,
			viewsRemaining: 1,
			delivered: true,
		});
		expect(res).toEqual({
			eligible: true,
			status: "eligible",
			sourceUrl: SIGNED_VIDEO,
			isVideo: true,
			mimeType: "video/mp4",
		});
	});

	it("TEST 02: allows eligible received NonExpiringVideo", () => {
		const res = evaluateChatVideoEligibility({
			messageType: "NonExpiringVideo",
			isOut: false,
			url: SIGNED_VIDEO,
			contentType: "video/mp4",
			delivered: true,
		});
		expect(res.eligible).toBe(true);
		if (res.eligible) {
			expect(res.mimeType).toBe("video/mp4");
			expect(res.isVideo).toBe(true);
		}
	});

	it("TEST 03 & TEST 54: strictly rejects restricted received PrivateVideo and view-limited Video", () => {
		const priv = evaluateChatVideoEligibility({
			messageType: "PrivateVideo",
			isOut: false,
			url: SIGNED_VIDEO,
			contentType: "video/mp4",
			delivered: true,
		});
		expect(priv).toEqual({
			eligible: false,
			status: "restricted",
			reason: "expiring-restricted",
		});

		const limited = evaluateChatVideoEligibility({
			messageType: "Video",
			isOut: false,
			url: SIGNED_VIDEO,
			contentType: "video/mp4",
			maxViews: 1,
			viewsRemaining: 1,
			delivered: true,
		});
		expect(limited).toEqual({
			eligible: false,
			status: "restricted",
			reason: "expiring-restricted",
		});

		const exhausted = evaluateChatVideoEligibility({
			messageType: "Video",
			isOut: false,
			url: SIGNED_VIDEO,
			contentType: "video/mp4",
			maxViews: null,
			viewsRemaining: 0,
			delivered: true,
		});
		expect(exhausted).toEqual({
			eligible: false,
			status: "restricted",
			reason: "expiring-restricted",
		});
	});

	it("rejects undelivered, unsent, missing, and invalid-scheme chat videos", () => {
		expect(
			evaluateChatVideoEligibility({
				messageType: "Video",
				isOut: true,
				url: SIGNED_VIDEO,
				delivered: false,
			}).eligible,
		).toBe(false);
		expect(
			evaluateChatVideoEligibility({
				messageType: "NonExpiringVideo",
				isOut: false,
				url: SIGNED_VIDEO,
				delivered: true,
				unsent: true,
			}).eligible,
		).toBe(false);
		expect(
			evaluateChatVideoEligibility({
				messageType: "Video",
				isOut: true,
				url: "",
				delivered: true,
			}),
		).toEqual({
			eligible: false,
			status: "unavailable",
			reason: "unavailable",
		});
		expect(
			evaluateChatVideoEligibility({
				messageType: "Video",
				isOut: true,
				url: "http://cdns.grindr.com/insecure.mp4",
				delivered: true,
			}),
		).toEqual({
			eligible: false,
			status: "unsupported",
			reason: "invalid-url",
		});
		expect(
			evaluateChatVideoEligibility({
				messageType: "Video",
				isOut: true,
				url: "blob:http://localhost/video-1",
				delivered: true,
			}),
		).toEqual({
			eligible: false,
			status: "unsupported",
			reason: "invalid-url",
		});
	});

	it("infers accurate MIME types for GIF, PNG, WebP, MOV, WebM, and audio URLs", () => {
		expect(mimeTypeFromUrl(GIF_URL, null)).toBe("image/gif");
		expect(mimeTypeFromUrl(PNG_URL, null)).toBe("image/png");
		expect(mimeTypeFromUrl(WEBP_URL, null)).toBe("image/webp");
		expect(
			mimeTypeFromUrl(
				"https://d3lyqctnm3b6pb.cloudfront.net/clip.mov?sig=1",
				null,
				true,
			),
		).toBe("video/quicktime");
		expect(
			mimeTypeFromUrl(
				"https://d3lyqctnm3b6pb.cloudfront.net/clip.webm",
				null,
				true,
			),
		).toBe("video/webm");
		expect(
			mimeTypeFromUrl(
				"https://d3lyqctnm3b6pb.cloudfront.net/note.m4a",
				null,
			),
		).toBe("audio/mp4");
		expect(
			mimeTypeFromUrl(SIGNED_PHOTO, "image/webp; charset=binary"),
		).toBe("image/webp");
	});

	it("produces stable unsigned dedup IDs across rotating signed query params", () => {
		const a = stableMediaId(
			"https://cdns.grindr.com/images/chat/abc?Expires=100&Signature=one",
		);
		const b = stableMediaId(
			"https://cdns.grindr.com/images/chat/abc?Expires=200&Signature=two",
		);
		expect(a).toBe(b);
		expect(a).toBeGreaterThan(0);
		expect(Number.isInteger(a)).toBe(true);
		expect(stableMediaId(SIGNED_VIDEO, 42)).toBe(42);
	});

	it("TEST 21: decodes ogmedia.localhost HTTPS URLs in chat image eligibility", () => {
		const payload = btoa(SIGNED_PHOTO)
			.replaceAll("+", "-")
			.replaceAll("/", "_")
			.replaceAll("=", "");
		const proxied = `https://ogmedia.localhost/i${payload}`;
		const res = evaluateChatImageEligibility({
			url: proxied,
			delivered: true,
		});
		expect(res.eligible).toBe(true);
		if (res.eligible) {
			expect(res.sourceUrl).toBe(SIGNED_PHOTO);
		}
	});

	it("TEST 11, 15, 16, 17: computes mixed photo/video album remaining eligible count excluding duplicates and restricted items", () => {
		const slides = [
			{
				contentId: 1,
				contentType: "image/jpeg",
				processing: false,
				url: SIGNED_PHOTO,
				sourceUrl: SIGNED_PHOTO,
				remainingViews: -1,
			},
			{
				contentId: 2,
				contentType: "video/mp4",
				processing: false,
				url: SIGNED_VIDEO,
				sourceUrl: SIGNED_VIDEO,
				remainingViews: -1,
			},
			{
				contentId: 3,
				contentType: "video/mp4",
				processing: false,
				url: SIGNED_VIDEO,
				sourceUrl: SIGNED_VIDEO,
				remainingViews: 1, // view-limited on shared album -> MUST exclude
			},
			{
				contentId: 4,
				contentType: "image/jpeg",
				processing: false,
				url: SIGNED_PHOTO,
				sourceUrl: SIGNED_PHOTO,
				remainingViews: -1,
			},
		];
		expect(
			evaluateAlbumSlideEligibility({
				slide: slides[2]!,
				albumViewable: true,
				ourAlbum: false,
			}).eligible,
		).toBe(false);
		const remaining = remainingEligibleSlides({
			slides,
			albumViewable: true,
			ourAlbum: false,
			existingContentIds: new Set([1]),
			excludeContentId: 4,
		});
		expect(remaining.map((r) => r.slide.contentId)).toEqual([2]);
	});

	it("TEST 45: builds safe filenames without profile IDs or remote identifiers", () => {
		const name = buildSafeAlbumFilename({
			mimeType: "image/gif",
			isVideo: false,
			index: 0,
			uniqueToken: "abcd1234",
		});
		expect(name).toBe("opengrind-gif-01-abcd1234.gif");
		expect(name).not.toMatch(/999999999/);
	});
});
