import { describe, expect, it } from "vitest";

import {
	buildSafeAlbumFilename,
	evaluateAlbumSlideEligibility,
	evaluateVoiceMessageEligibility,
	extensionForMime,
	formatBytesCompact,
	mediaPrefixForMime,
	remainingEligibleSlides,
} from "./album-download-helpers.ts";

describe("Album download eligibility & safety helpers", () => {
	it("allows valid viewable photo and video slides", () => {
		expect(
			evaluateAlbumSlideEligibility({
				slide: {
					contentId: 1,
					contentType: "image/webp",
					processing: false,
					url: "https://cdns.grindr.com/photo.webp",
				},
				albumViewable: true,
				ourAlbum: false,
			}),
		).toEqual({
			eligible: true,
			status: "eligible",
			sourceUrl: "https://cdns.grindr.com/photo.webp",
			isVideo: false,
			mimeType: "image/webp",
		});

		expect(
			evaluateAlbumSlideEligibility({
				slide: {
					contentId: 2,
					contentType: "video/mp4",
					processing: false,
					url: "https://cdns.grindr.com/video.mp4",
				},
				albumViewable: true,
				ourAlbum: true,
			}),
		).toMatchObject({
			eligible: true,
			status: "eligible",
			isVideo: true,
			mimeType: "video/mp4",
		});
	});

	it("rejects revoked access, processing items, empty URLs, non-HTTPS, and expiring non-owned media", () => {
		expect(
			evaluateAlbumSlideEligibility({
				slide: {
					contentId: 1,
					contentType: "image/jpeg",
					processing: false,
					url: "https://cdns.grindr.com/a.jpg",
				},
				albumViewable: false,
				ourAlbum: false,
			}),
		).toEqual({
			eligible: false,
			status: "access-revoked",
			reason: "access-revoked",
		});

		expect(
			evaluateAlbumSlideEligibility({
				slide: {
					contentId: 2,
					contentType: "video/mp4",
					processing: true,
					url: "https://cdns.grindr.com/v.mp4",
				},
				albumViewable: true,
				ourAlbum: true,
			}),
		).toEqual({
			eligible: false,
			status: "unavailable",
			reason: "processing",
		});

		expect(
			evaluateAlbumSlideEligibility({
				slide: {
					contentId: 3,
					contentType: "video/mp4",
					processing: false,
					url: "",
				},
				albumViewable: true,
				ourAlbum: false,
			}),
		).toEqual({
			eligible: false,
			status: "unavailable",
			reason: "unavailable",
		});

		expect(
			evaluateAlbumSlideEligibility({
				slide: {
					contentId: 4,
					contentType: "video/mp4",
					processing: false,
					url: "https://cdns.grindr.com/v.mp4",
					remainingViews: 1,
				},
				albumViewable: true,
				ourAlbum: false,
			}),
		).toEqual({
			eligible: false,
			status: "restricted",
			reason: "expiring-restricted",
		});

		expect(
			evaluateAlbumSlideEligibility({
				slide: {
					contentId: 41,
					contentType: "video/mp4",
					processing: false,
					url: "https://cdns.grindr.com/v.mp4",
					remainingViews: 0,
				},
				albumViewable: true,
				ourAlbum: true,
			}),
		).toEqual({
			eligible: false,
			status: "restricted",
			reason: "expiring-restricted",
		});

		expect(
			evaluateAlbumSlideEligibility({
				slide: {
					contentId: 42,
					contentType: "image/jpeg",
					processing: false,
					url: "https://cdns.grindr.com/unlimited.jpg",
					remainingViews: -1,
				},
				albumViewable: true,
				ourAlbum: false,
			}),
		).toEqual({
			eligible: true,
			status: "eligible",
			sourceUrl: "https://cdns.grindr.com/unlimited.jpg",
			isVideo: false,
			mimeType: "image/jpeg",
		});

		expect(
			evaluateAlbumSlideEligibility({
				slide: {
					contentId: 43,
					contentType: "image/jpeg",
					processing: false,
					url: "https://cdns.grindr.com/bad-neg.jpg",
					remainingViews: -2,
				},
				albumViewable: true,
				ourAlbum: false,
			}),
		).toEqual({
			eligible: false,
			status: "restricted",
			reason: "expiring-restricted",
		});

		expect(
			evaluateAlbumSlideEligibility({
				slide: {
					contentId: 5,
					contentType: "image/jpeg",
					processing: false,
					url: "http://cdns.grindr.com/insecure.jpg",
				},
				albumViewable: true,
				ourAlbum: false,
			}),
		).toEqual({
			eligible: false,
			status: "unsupported",
			reason: "invalid-url",
		});

		expect(
			evaluateAlbumSlideEligibility({
				slide: {
					contentId: 6,
					contentType: "image/jpeg",
					processing: false,
					url: "https:///no-host",
				},
				albumViewable: true,
				ourAlbum: false,
			}),
		).toEqual({
			eligible: false,
			status: "unsupported",
			reason: "invalid-url",
		});

		expect(
			evaluateAlbumSlideEligibility({
				slide: {
					contentId: 8,
					contentType: "image/jpeg",
					processing: false,
					url: "https://ogmedia.localhost/iabc",
				},
				albumViewable: true,
				ourAlbum: false,
			}),
		).toEqual({
			eligible: false,
			status: "unsupported",
			reason: "invalid-url",
		});

		expect(
			evaluateAlbumSlideEligibility({
				slide: {
					contentId: 7,
					contentType: "image/jpeg",
					processing: false,
					url: "https://cdns.grindr.com/valid.jpg",
					sourceUrl: "",
				},
				albumViewable: true,
				ourAlbum: false,
			}),
		).toEqual({
			eligible: true,
			status: "eligible",
			sourceUrl: "https://cdns.grindr.com/valid.jpg",
			isVideo: false,
			mimeType: "image/jpeg",
		});
	});

	it("evaluates voice message eligibility strictly", () => {
		const nowMs = 1_700_000_000_000;
		expect(
			evaluateVoiceMessageEligibility({
				url: "https://cdns.grindr.com/voice.aac",
				contentType: "audio/aac",
				delivered: true,
				expiresAt: nowMs + 60_000,
				nowMs,
			}),
		).toEqual({
			eligible: true,
			status: "eligible",
			sourceUrl: "https://cdns.grindr.com/voice.aac",
			isVideo: false,
			mimeType: "audio/aac",
		});

		expect(
			evaluateVoiceMessageEligibility({
				url: "https://cdns.grindr.com/voice.aac",
				contentType: null,
				delivered: true,
				expiresAt: null,
				nowMs,
			}),
		).toMatchObject({
			eligible: true,
			status: "eligible",
			mimeType: "audio/aac",
		});

		expect(
			evaluateVoiceMessageEligibility({
				url: "https://cdns.grindr.com/voice.aac",
				contentType: "audio/aac",
				delivered: false,
				expiresAt: null,
				nowMs,
			}),
		).toEqual({
			eligible: false,
			status: "unavailable",
			reason: "unavailable",
		});

		expect(
			evaluateVoiceMessageEligibility({
				url: "",
				contentType: "audio/aac",
				delivered: true,
				expiresAt: null,
				nowMs,
			}),
		).toEqual({
			eligible: false,
			status: "unavailable",
			reason: "unavailable",
		});

		expect(
			evaluateVoiceMessageEligibility({
				url: "https://cdns.grindr.com/voice.aac",
				contentType: "audio/aac",
				delivered: true,
				expiresAt: nowMs - 1,
				nowMs,
			}),
		).toEqual({
			eligible: false,
			status: "restricted",
			reason: "expiring-restricted",
		});

		expect(
			evaluateVoiceMessageEligibility({
				url: "http://cdns.grindr.com/voice.aac",
				contentType: "audio/aac",
				delivered: true,
				expiresAt: null,
				nowMs,
			}),
		).toEqual({
			eligible: false,
			status: "unsupported",
			reason: "invalid-url",
		});
	});

	it("prefers in-memory sourceUrl over proxied ogmedia url", () => {
		const res = evaluateAlbumSlideEligibility({
			slide: {
				contentId: 10,
				contentType: "image/jpeg",
				processing: false,
				url: "http://ogmedia.localhost/iabc",
				sourceUrl: "https://cdns.grindr.com/real.jpg",
			},
			albumViewable: true,
			ourAlbum: false,
		});
		expect(res).toEqual({
			eligible: true,
			status: "eligible",
			sourceUrl: "https://cdns.grindr.com/real.jpg",
			isVideo: false,
			mimeType: "image/jpeg",
		});
	});

	it("calculates dynamic remaining eligible slides for mixed photo and video albums", () => {
		const slides = [
			{
				contentId: 1,
				contentType: "image/jpeg",
				processing: false,
				url: "https://cdns.grindr.com/1.jpg",
			},
			{
				contentId: 2,
				contentType: "image/png",
				processing: false,
				url: "https://cdns.grindr.com/2.png",
			},
			{
				contentId: 3,
				contentType: "video/mp4",
				processing: false,
				url: "https://cdns.grindr.com/3.mp4",
				remainingViews: 1,
			},
			{
				contentId: 4,
				contentType: "image/webp",
				processing: false,
				url: "https://cdns.grindr.com/4.webp",
			},
			{
				contentId: 5,
				contentType: "video/webm",
				processing: false,
				url: "https://cdns.grindr.com/5.webm",
			},
		];
		const remaining = remainingEligibleSlides({
			slides,
			albumViewable: true,
			ourAlbum: false,
			existingContentIds: new Set([2]),
			excludeContentId: 1,
		});
		expect(remaining.map((r) => r.slide.contentId)).toEqual([4, 5]);
		expect(remaining[1]?.isVideo).toBe(true);
	});

	it("generates privacy-safe filenames preserving photo, video, gif, and audio extensions without identifiers", () => {
		const name = buildSafeAlbumFilename({
			mimeType: "image/webp",
			isVideo: false,
			index: 0,
			uniqueToken: "ab12-cd34",
		});
		expect(name).toBe("opengrind-photo-01-ab12cd34.webp");

		const audioName = buildSafeAlbumFilename({
			mimeType: "audio/aac",
			isVideo: false,
			index: 0,
			uniqueToken: "zz99",
		});
		expect(audioName).toBe("opengrind-audio-01-zz99.aac");

		const gifName = buildSafeAlbumFilename({
			mimeType: "image/gif",
			isVideo: false,
			index: 2,
			uniqueToken: "g1",
		});
		expect(gifName).toBe("opengrind-gif-03-g1.gif");

		expect(extensionForMime("video/quicktime", true)).toBe("mov");
		expect(extensionForMime("audio/mp4", false)).toBe("m4a");
		expect(extensionForMime("audio/x-m4a", false)).toBe("m4a");
		expect(extensionForMime("audio/mpeg", false)).toBe("mp3");
		expect(extensionForMime("audio/ogg; codecs=opus", false)).toBe("ogg");
		expect(extensionForMime("audio/wav", false)).toBe("wav");

		expect(mediaPrefixForMime("audio/aac", false)).toBe("audio");
		expect(mediaPrefixForMime("image/gif", false)).toBe("gif");
		expect(mediaPrefixForMime("video/mp4", true)).toBe("video");
		expect(mediaPrefixForMime("image/jpeg", false)).toBe("photo");

		expect(formatBytesCompact(1_536)).toBe("1.5 KB");
		expect(formatBytesCompact(2 * 1024 * 1024)).toBe("2.0 MB");
	});
});
