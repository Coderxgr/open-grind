// @vitest-environment jsdom

import { cleanup, render } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("#lib/components/album/album-lightbox.ts", () => ({
	loadAlbumSlides: vi.fn(),
	openAlbumLightbox: vi.fn(),
}));

import { albumProcessingPlaceholderUrl } from "#lib/demo/mock/albums.ts";
import {
	bracketCounts,
	restoreCountFormatter,
} from "#lib/i18n/fixtures/count-formatter.ts";
import { setLocale, SOURCE_LOCALE } from "#lib/i18n/index.ts";
import { runningOn } from "#lib/test/platform.ts";
import { resetNowForTesting, setNowForTesting } from "#lib/util/clock.ts";
import type { AlbumContent } from "#lib/model/messaging/albums.ts";
import type { UploadLimits } from "../album-uploads/album-uploads-state.svelte";
import AlbumEditorHeader from "./AlbumEditorHeader.svelte";

const limits: UploadLimits = {
	maxContentSize: 10_000_000,
	maxContentItemsPerAlbum: 10,
	maxVideosPerAlbum: 1,
};

function item({
	contentId,
	processing,
	contentType = "video/mp4",
}: {
	contentId: number;
	processing: boolean;
	contentType?: string;
}): AlbumContent {
	const media = processing
		? albumProcessingPlaceholderUrl
		: `https://example.invalid/${contentId}`;
	return {
		contentId,
		contentType,
		coverUrl: media,
		statusId: processing ? 3 : 1,
		thumbUrl: media,
		url: media,
		processing,
		rejectionId: null,
	};
}

const HEADER_PROPS = {
	albumId: 900,
	albumName: "Studio",
	content: [],
	pending: [],
	limits: null,
	sharedCount: 0,
	updatedAt: "2026-09-01T10:00:00",
	onOpenShares: () => {},
	onRename: () => {},
};

const readyPhotoAndVideo = [
	item({ contentId: 1, processing: false, contentType: "image/jpeg" }),
	item({ contentId: 2, processing: false }),
];

function previewAreaOf(content: AlbumContent[]): string {
	const { container } = render(AlbumEditorHeader, {
		props: { ...HEADER_PROPS, content },
	});
	const area = container.querySelector('[data-slot="album-header-preview"]');
	if (area === null) throw new Error("no preview area");
	return area.outerHTML;
}

beforeEach(() => {
	runningOn("windows");
});

afterEach(async () => {
	cleanup();
	resetNowForTesting();
	restoreCountFormatter();
	await setLocale({ locale: SOURCE_LOCALE });
});

describe("album editor header (Task 031)", () => {
	it("shows the empty album placeholder while every item is processing", () => {
		const processing = previewAreaOf([
			item({ contentId: 1, processing: true }),
			item({ contentId: 2, processing: true }),
		]);
		const empty = previewAreaOf([]);

		expect(empty).toContain('data-slot="empty-media"');
		expect(empty).not.toContain('data-slot="broken-media"');
		expect(processing).toBe(empty);
	});

	it("offers the album preview once any item is ready", () => {
		const area = previewAreaOf([
			item({ contentId: 1, processing: true }),
			item({ contentId: 2, processing: false }),
		]);

		expect(area).toContain('data-slot="album-preview"');
		expect(area).not.toContain('data-slot="empty-media"');
	});

	it("displays album name, privacy hint, items count, and updated timestamp", () => {
		setNowForTesting(() => new Date("2026-10-11T12:00:00").getTime());
		const { getByText, getByRole } = render(AlbumEditorHeader, {
			props: { ...HEADER_PROPS, content: readyPhotoAndVideo, limits },
		});

		expect(getByText("Studio")).toBeTruthy();
		expect(getByText("Only you see the album name")).toBeTruthy();
		expect(getByText("2 items · updated Sep 1")).toBeTruthy();
		expect(getByText("1/10 photos, 1/1 videos")).toBeTruthy();
		expect(getByRole("button", { name: "Rename album" })).toBeTruthy();
	});

	it("displays unavailable state instead of zero when sharing lookup failed", () => {
		const { getByRole } = render(AlbumEditorHeader, {
			props: { ...HEADER_PROPS, sharedCount: 0, sharesUnavailable: true },
		});

		expect(
			getByRole("button", { name: "Shared with (—)" }),
		).toBeTruthy();
	});

	it("formats media usage and share count with the count formatter", () => {
		const bracketed = bracketCounts();
		const { getByRole, getByText } = render(AlbumEditorHeader, {
			props: {
				...HEADER_PROPS,
				content: readyPhotoAndVideo,
				limits,
				sharedCount: 13,
			},
		});

		expect(getByText("[1]/[10] photos, [1]/[1] videos")).toBeTruthy();
		expect(
			getByRole("button", { name: /^Shared with/ }).textContent,
		).toContain(bracketed(13));
	});

	it("badges the preview only with kinds that are ready to show", () => {
		const area = previewAreaOf([
			item({ contentId: 1, processing: true, contentType: "video/mp4" }),
			item({
				contentId: 2,
				processing: false,
				contentType: "image/jpeg",
			}),
		]);

		expect(area).toContain('data-slot="album-preview-photo-badge"');
		expect(area).not.toContain('data-slot="album-preview-video-badge"');
	});
});
