import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { clearAccountCaches } from "#lib/api/account-caches.ts";
import { ApiError } from "#lib/api/api-error.ts";
import {
	notifyProfileBlocked,
	notifyProfileUnblocked,
} from "#lib/chat/block-invalidation.ts";
import {
	extractReceivedPhotosFromMessages,
	extractReceivedVideosFromMessages,
	extractSharedAlbumsFromMessages,
	ReceivedMediaState,
} from "#lib/chat/received-media-state.svelte.ts";
import {
	type AlbumSlide,
	createAlbumSlideSizer,
} from "#lib/components/album/album-lightbox.ts";
import type { ApiResponseMessage } from "#lib/model/messaging/messages.ts";

const mocks = vi.hoisted(() => ({
	getImagesSharedWithMe: vi.fn(),
	getSharedAlbumsFromPartner: vi.fn(),
	getAlbumContent: vi.fn(),
	enqueueUnifiedMediaDownload: vi.fn(),
	ensureLoaded: vi.fn(),
	existingContentIdsForAlbum: vi.fn(),
	enqueueRemaining: vi.fn(),
}));

vi.mock("#lib/api/messaging/received-media.ts", () => ({
	getImagesSharedWithMe: mocks.getImagesSharedWithMe,
	getSharedAlbumsFromPartner: mocks.getSharedAlbumsFromPartner,
}));

vi.mock("#lib/api/messaging/albums.ts", () => ({
	getAlbumContent: mocks.getAlbumContent,
}));

vi.mock("#lib/downloads/media-download-contract.ts", async (importOriginal) => {
	const actual =
		await importOriginal<
			typeof import("#lib/downloads/media-download-contract.ts")
		>();
	return {
		...actual,
		enqueueUnifiedMediaDownload: mocks.enqueueUnifiedMediaDownload,
	};
});

vi.mock("#lib/downloads/album-downloads.svelte.ts", () => ({
	albumDownloadsStore: {
		ensureLoaded: mocks.ensureLoaded,
		existingContentIdsForAlbum: mocks.existingContentIdsForAlbum,
		enqueueRemaining: mocks.enqueueRemaining,
	},
}));

const OUR_ID = 1001;
const PARTNER_ID = 2002;
const CONVO_ID = "1001:2002";

function makeImageMsg({
	id,
	mediaId,
	senderId = PARTNER_ID,
	timestamp = 1000,
	url = `https://cdns.grindr.com/images/${mediaId}.jpg`,
	unsent = false,
}: {
	id: string;
	mediaId: number;
	senderId?: number;
	timestamp?: number;
	url?: string;
	unsent?: boolean;
}): ApiResponseMessage {
	if (unsent) {
		return {
			messageId: id,
			conversationId: CONVO_ID,
			senderId,
			timestamp,
			unsent: true,
			type: "Unsent",
			body: null,
			reactions: [],
		} as unknown as ApiResponseMessage;
	}
	return {
		messageId: id,
		conversationId: CONVO_ID,
		senderId,
		timestamp,
		unsent: false,
		type: "Image",
		body: {
			mediaId,
			width: 800,
			height: 600,
			url,
			imageHash: "a".repeat(64),
			takenOnGrindr: false,
			createdAt: timestamp,
		},
		reactions: [],
	} as unknown as ApiResponseMessage;
}

function makeVideoMsg({
	id,
	type,
	senderId = PARTNER_ID,
	mediaId = 500,
	timestamp = 2000,
	url = `https://cdns.grindr.com/videos/${mediaId}.mp4`,
	looping = false,
}: {
	id: string;
	type: "Video" | "PrivateVideo" | "NonExpiringVideo";
	senderId?: number;
	mediaId?: number;
	timestamp?: number;
	url?: string;
	looping?: boolean;
}): ApiResponseMessage {
	return {
		messageId: id,
		conversationId: CONVO_ID,
		senderId,
		timestamp,
		unsent: false,
		type,
		body: { mediaId, url, contentType: "video/mp4", looping },
		reactions: [],
	} as unknown as ApiResponseMessage;
}

function makeAlbumMsg({
	id,
	albumId,
	senderId = PARTNER_ID,
	isViewable = true,
}: {
	id: string;
	albumId: number;
	senderId?: number;
	isViewable?: boolean;
}): ApiResponseMessage {
	return {
		messageId: id,
		conversationId: CONVO_ID,
		senderId,
		timestamp: 3000,
		unsent: false,
		type: "Album",
		body: {
			albumId,
			coverUrl: `https://cdns.grindr.com/albums/${albumId}.jpg`,
			isViewable,
			ownerProfileId: senderId,
			expiresAt: null,
			hasPhoto: true,
			hasVideo: false,
			hasUnseenContent: false,
		},
		reactions: [],
	} as unknown as ApiResponseMessage;
}

function apiErrorWithStatus(status: number): ApiError {
	return new ApiError({
		message: `HTTP ${status}`,
		request: {
			method: "GET",
			path: "/v5/chat/media/shared/images/with-me/1001:2002",
		},
		response: { status, body: "" },
	});
}

beforeEach(() => {
	vi.clearAllMocks();
	mocks.ensureLoaded.mockResolvedValue(undefined);
	mocks.existingContentIdsForAlbum.mockReturnValue(new Set<number>());
	mocks.enqueueUnifiedMediaDownload.mockResolvedValue({
		status: "queued",
		taskId: "t1",
		mimeType: "image/jpeg",
		isVideo: false,
	});
	mocks.enqueueRemaining.mockResolvedValue({
		queued: 2,
		skipped: 0,
		failed: 0,
	});
});

afterEach(() => {
	notifyProfileUnblocked(PARTNER_ID);
	clearAccountCaches();
});

describe("extractors", () => {
	it("extracts only received eligible ordinary photos and deduplicates by mediaId", () => {
		const msgs = [
			makeImageMsg({ id: "m1", mediaId: 10, timestamp: 100 }),
			makeImageMsg({ id: "m2", mediaId: 10, timestamp: 200 }),
			makeImageMsg({ id: "m3", mediaId: 11, senderId: OUR_ID }),
			makeImageMsg({ id: "m4", mediaId: 12, unsent: true }),
			makeImageMsg({
				id: "m5",
				mediaId: 13,
				url: "http://insecure.example/x.jpg",
			}),
		];
		const out = extractReceivedPhotosFromMessages(msgs, PARTNER_ID);
		expect(out.map((p) => p.mediaId)).toEqual([10]);
	});

	it("extracts strictly NonExpiringVideo messages and excludes PrivateVideo and Video", () => {
		const msgs = [
			makeVideoMsg({ id: "v1", type: "PrivateVideo", mediaId: 1 }),
			makeVideoMsg({ id: "v2", type: "Video", mediaId: 2 }),
			makeVideoMsg({
				id: "v3",
				type: "NonExpiringVideo",
				mediaId: 3,
				senderId: OUR_ID,
			}),
			makeVideoMsg({
				id: "v4",
				type: "NonExpiringVideo",
				mediaId: 4,
				looping: true,
			}),
			makeVideoMsg({
				id: "v5",
				type: "NonExpiringVideo",
				mediaId: 4,
				looping: true,
			}),
		];
		const out = extractReceivedVideosFromMessages(msgs, PARTNER_ID);
		expect(out.map((v) => v.mediaId)).toEqual([4]);
		expect(out[0]?.looping).toBe(true);
		expect(out[0]?.durationSeconds).toBeNull();
		expect(out[0]?.sizeBytes).toBeNull();
	});

	it("extracts partner-scoped albums preserving isViewable=false", () => {
		const msgs = [
			makeAlbumMsg({ id: "a1", albumId: 77, isViewable: true }),
			makeAlbumMsg({ id: "a2", albumId: 77, isViewable: true }),
			makeAlbumMsg({ id: "a3", albumId: 88, isViewable: false }),
			makeAlbumMsg({ id: "a4", albumId: 99, senderId: OUR_ID }),
		];
		const out = extractSharedAlbumsFromMessages(msgs, PARTNER_ID);
		expect(out.map((a) => ({ id: a.albumId, v: a.albumViewable }))).toEqual(
			[
				{ id: 77, v: true },
				{ id: 88, v: false },
			],
		);
	});
});

describe("ReceivedMediaState", () => {
	it("loads photos from API and sorts newest/oldest deterministically", async () => {
		mocks.getImagesSharedWithMe.mockResolvedValue([
			{
				mediaId: 1,
				url: "https://cdns.grindr.com/1.jpg",
				createdTs: 1000,
				takenOnGrindr: false,
			},
			{
				mediaId: 2,
				url: "https://cdns.grindr.com/2.jpg",
				createdTs: 2000,
				takenOnGrindr: false,
			},
			{
				mediaId: 2,
				url: "https://cdns.grindr.com/2.jpg",
				createdTs: 2000,
				takenOnGrindr: false,
			},
		]);
		const state = new ReceivedMediaState({
			ourProfileId: OUR_ID,
			partnerProfileId: PARTNER_ID,
			conversationId: CONVO_ID,
			getMessages: () => [],
			loadOneHistoryPage: async () => {},
			hasMoreHistory: () => false,
		});
		await state.loadPhotos();
		expect(state.photosState).toBe("ready");
		expect(state.photosComplete).toBe(true);
		expect(state.photosUsedFallback).toBe(false);
		expect(state.photos.map((p) => p.mediaId)).toEqual([2, 1]);
		state.toggleSort();
		expect(state.photos.map((p) => p.mediaId)).toEqual([1, 2]);
		state.destroy();
	});

	it("sets auth-error without falling back on 401/403", async () => {
		mocks.getImagesSharedWithMe.mockRejectedValue(apiErrorWithStatus(403));
		const state = new ReceivedMediaState({
			ourProfileId: OUR_ID,
			partnerProfileId: PARTNER_ID,
			conversationId: CONVO_ID,
			getMessages: () => [makeImageMsg({ id: "m1", mediaId: 99 })],
			loadOneHistoryPage: async () => {},
			hasMoreHistory: () => false,
		});
		await state.loadPhotos();
		expect(state.photosState).toBe("auth-error");
		expect(state.photos).toEqual([]);
		state.destroy();
	});

	it("falls back to loaded history on network failure and paginates one page at a time", async () => {
		mocks.getImagesSharedWithMe.mockRejectedValue(new Error("offline"));
		let msgs = [makeImageMsg({ id: "m1", mediaId: 10, timestamp: 500 })];
		let hasMore = true;
		const loadOneHistoryPage = vi.fn(() => {
			msgs = [
				...msgs,
				makeImageMsg({ id: "m2", mediaId: 20, timestamp: 400 }),
			];
			hasMore = false;
			return Promise.resolve();
		});
		const state = new ReceivedMediaState({
			ourProfileId: OUR_ID,
			partnerProfileId: PARTNER_ID,
			conversationId: CONVO_ID,
			getMessages: () => msgs,
			loadOneHistoryPage,
			hasMoreHistory: () => hasMore,
		});
		await state.loadPhotos();
		expect(state.photosUsedFallback).toBe(true);
		expect(state.photosComplete).toBe(false);
		expect(state.photos.map((p) => p.mediaId)).toEqual([10]);

		await state.loadOneMoreHistoryPage();
		expect(loadOneHistoryPage).toHaveBeenCalledOnce();
		expect(state.photosComplete).toBe(true);
		expect(state.photos.map((p) => p.mediaId)).toEqual([10, 20]);
		state.destroy();
	});

	it("rejects stale in-flight responses after account cache clear", async () => {
		const deferred =
			Promise.withResolvers<
				{
					mediaId: number;
					url: string;
					createdTs: number;
					takenOnGrindr: boolean;
				}[]
			>();
		mocks.getImagesSharedWithMe.mockReturnValue(deferred.promise);
		const state = new ReceivedMediaState({
			ourProfileId: OUR_ID,
			partnerProfileId: PARTNER_ID,
			conversationId: CONVO_ID,
			getMessages: () => [],
			loadOneHistoryPage: async () => {},
			hasMoreHistory: () => false,
		});
		const pending = state.loadPhotos();
		clearAccountCaches();
		deferred.resolve([
			{
				mediaId: 55,
				url: "https://cdns.grindr.com/55.jpg",
				createdTs: 100,
				takenOnGrindr: false,
			},
		]);
		await pending;
		expect(state.photos).toEqual([]);
		state.destroy();
	});

	it("clears state and marks unavailable on confirmed profile block", async () => {
		mocks.getImagesSharedWithMe.mockResolvedValue([
			{
				mediaId: 1,
				url: "https://cdns.grindr.com/1.jpg",
				createdTs: 1000,
				takenOnGrindr: false,
			},
		]);
		const state = new ReceivedMediaState({
			ourProfileId: OUR_ID,
			partnerProfileId: PARTNER_ID,
			conversationId: CONVO_ID,
			getMessages: () => [],
			loadOneHistoryPage: async () => {},
			hasMoreHistory: () => false,
		});
		await state.loadPhotos();
		expect(state.photos).toHaveLength(1);
		notifyProfileBlocked(PARTNER_ID);
		expect(state.photos).toEqual([]);
		expect(state.photosState).toBe("unavailable");
		expect(state.videosState).toBe("unavailable");
		expect(state.albumsState).toBe("unavailable");
		state.destroy();
	});

	it("keeps per-tab selections independent and skips unavailable albums", async () => {
		mocks.getImagesSharedWithMe.mockResolvedValue([
			{
				mediaId: 1,
				url: "https://cdns.grindr.com/1.jpg",
				createdTs: 1000,
				takenOnGrindr: false,
			},
		]);
		mocks.getSharedAlbumsFromPartner.mockResolvedValue([
			{
				albumId: 10,
				name: "A",
				coverUrl: "https://cdns.grindr.com/a.jpg",
				albumViewable: true,
				hasUnseenContent: false,
				imageCount: 2,
				videoCount: 0,
				hasPhoto: true,
				hasVideo: false,
				ownerProfileId: PARTNER_ID,
				source: "api",
			},
			{
				albumId: 11,
				name: "Locked",
				coverUrl: null,
				albumViewable: false,
				hasUnseenContent: false,
				imageCount: 1,
				videoCount: 0,
				hasPhoto: true,
				hasVideo: false,
				ownerProfileId: PARTNER_ID,
				source: "api",
			},
		]);
		const state = new ReceivedMediaState({
			ourProfileId: OUR_ID,
			partnerProfileId: PARTNER_ID,
			conversationId: CONVO_ID,
			getMessages: () => [],
			loadOneHistoryPage: async () => {},
			hasMoreHistory: () => false,
		});
		await state.loadPhotos();
		state.toggleSelectionMode();
		state.selectAllEligible();
		expect(state.selectedCount).toBe(1);

		state.setTab("albums");
		await state.loadAlbums();
		expect(state.selectedCount).toBe(0);
		state.selectAllEligible();
		expect([...state.selectedAlbums]).toEqual([10]);
		state.markAlbumUnavailable(10);
		expect([...state.selectedAlbums]).toEqual([]);
		state.destroy();
	});

	it("routes batch downloads through enqueueUnifiedMediaDownload and guards duplicate taps", async () => {
		mocks.getImagesSharedWithMe.mockResolvedValue([
			{
				mediaId: 1,
				url: "https://cdns.grindr.com/1.jpg",
				createdTs: 1000,
				takenOnGrindr: false,
			},
			{
				mediaId: 2,
				url: "https://cdns.grindr.com/2.jpg",
				createdTs: 2000,
				takenOnGrindr: false,
			},
		]);
		mocks.enqueueUnifiedMediaDownload
			.mockResolvedValueOnce({
				status: "queued",
				taskId: "t1",
				mimeType: "image/jpeg",
				isVideo: false,
			})
			.mockResolvedValueOnce({
				status: "duplicate",
				mimeType: "image/jpeg",
				isVideo: false,
			});
		const state = new ReceivedMediaState({
			ourProfileId: OUR_ID,
			partnerProfileId: PARTNER_ID,
			conversationId: CONVO_ID,
			getMessages: () => [],
			loadOneHistoryPage: async () => {},
			hasMoreHistory: () => false,
		});
		await state.loadPhotos();
		const [first, second] = await Promise.all([
			state.downloadBatch("all-loaded"),
			state.downloadBatch("all-loaded"),
		]);
		expect(mocks.enqueueUnifiedMediaDownload).toHaveBeenCalledTimes(2);
		expect(first).toEqual({
			queued: 1,
			skipped: 1,
			failed: 0,
			restricted: 0,
			cancelled: 0,
		});
		expect(second.queued).toBe(0);
		state.destroy();
	});
});

describe("createAlbumSlideSizer", () => {
	it("measures lazily, deduplicates concurrent calls, caches dimensions, and skips videos", async () => {
		const controller = new AbortController();
		const slides: AlbumSlide[] = [
			{
				contentId: 1,
				contentType: "image/jpeg",
				url: "https://example.invalid/1.jpg",
				coverUrl: null,
				thumbUrl: "https://example.invalid/1t.jpg",
				statusId: 1,
				processing: false,
				rejectionId: null,
			},
			{
				contentId: 2,
				contentType: "video/mp4",
				url: "https://example.invalid/2.mp4",
				coverUrl: null,
				thumbUrl: "https://example.invalid/2t.jpg",
				statusId: 1,
				processing: false,
				rejectionId: null,
			},
		];
		const items: { src: string; width?: number; height?: number }[] =
			slides.map((s) => ({ src: s.url }));
		const measure = vi.fn(() =>
			Promise.resolve({ width: 1200, height: 900 }),
		);
		const sizer = createAlbumSlideSizer({
			slides,
			items,
			signal: controller.signal,
			measure,
		});
		const [a, b] = await Promise.all([
			sizer.ensureSize(0),
			sizer.ensureSize(0),
		]);
		expect(measure).toHaveBeenCalledOnce();
		expect(a).toEqual({ width: 1200, height: 900 });
		expect(b).toEqual({ width: 1200, height: 900 });
		expect(items[0]?.width).toBe(1200);
		expect(await sizer.ensureSize(1)).toBeNull();
		expect(measure).toHaveBeenCalledOnce();
		controller.abort();
	});
});
