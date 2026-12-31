// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const transport = vi.hoisted(() => ({
	fetchRest: vi.fn(),
	sceneFaultResponse: vi.fn(),
	uploadFileRest: vi.fn(),
}));

const lightboxMocks = vi.hoisted(() => ({
	forgetAlbumSlides: vi.fn(),
}));

vi.mock("#lib/api/transport.ts", () => transport);
vi.mock("#lib/components/album/album-lightbox.ts", () => lightboxMocks);

import {
	classifySharedAlbumsError,
	getSharedAlbumsState,
	SharedAlbumsState,
} from "#lib/albums/shared-albums-state.svelte.ts";
import { clearAccountCaches } from "#lib/api/account-caches.ts";
import { ApiError } from "#lib/api/api-error.ts";
import {
	getSharedAlbumsFeed,
	markAlbumViewed,
	removeAlbumShare,
	shareAlbum,
	unshareAlbumAll,
} from "#lib/api/messaging/albums.ts";
import { notifyProfileBlocked } from "#lib/chat/block-invalidation.ts";
import {
	ALBUM_EXPIRATION_ORDER,
	ALBUM_NAME_MAX_BYTES,
	AlbumExpiration,
	albumNameByteLength,
} from "#lib/model/messaging/albums.ts";

function makeResponse(status: number, body: unknown = {}) {
	return {
		status,
		ok: status >= 200 && status < 300,
		assertOk() {
			if (status < 200 || status >= 300) {
				throw new ApiError({
					message: `HTTP ${status}`,
					request: { method: "POST", path: "/test" },
					response: { status, body: JSON.stringify(body) },
				});
			}
		},
		jsonParsed<T>(schema: { parse: (val: unknown) => T }): T {
			return schema.parse(body);
		},
	};
}

beforeEach(() => {
	clearAccountCaches();
	vi.clearAllMocks();
	vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe("OPEN-GRIND-ALBUM-MANAGEMENT-UI-031 model and API", () => {
	it("validates UTF-8 byte length for Unicode album names", () => {
		expect(albumNameByteLength("Beach trip")).toBe(10);
		expect(albumNameByteLength("🌊")).toBe(4);
		expect(albumNameByteLength("a".repeat(ALBUM_NAME_MAX_BYTES))).toBe(255);
		expect(albumNameByteLength("🌊".repeat(64))).toBe(256);
		expect(albumNameByteLength("🌊".repeat(64)) > ALBUM_NAME_MAX_BYTES).toBe(
			true,
		);
	});

	it("orders all 5 server-supported sharing expiration options accurately", () => {
		expect(ALBUM_EXPIRATION_ORDER).toEqual([
			"ONE_DAY",
			"ONE_HOUR",
			"TEN_MINUTES",
			"ONCE",
			"INDEFINITE",
		]);
		for (const option of ALBUM_EXPIRATION_ORDER) {
			expect(AlbumExpiration[option]).toBeTypeOf("number");
		}
	});

	it("maps every supported expiration option to /v4/albums/{id}/shares", async () => {
		transport.fetchRest.mockResolvedValue(makeResponse(200));
		for (const expirationType of ALBUM_EXPIRATION_ORDER) {
			await shareAlbum({
				albumId: 10,
				profileIds: [99],
				expirationType,
			});
			expect(transport.fetchRest).toHaveBeenLastCalledWith(
				"/v4/albums/10/shares",
				{
					method: "POST",
					body: {
						profiles: [{ profileId: 99, expirationType }],
					},
				},
			);
		}
	});

	it("reports partial failures accurately in unshareAlbumAll", async () => {
		transport.fetchRest
			.mockResolvedValueOnce(makeResponse(200))
			.mockResolvedValueOnce(makeResponse(500))
			.mockResolvedValueOnce(makeResponse(200));

		const result = await unshareAlbumAll({
			albumId: 42,
			profileIds: [1, 2, 3, 4, 5, 2],
			batchSize: 2,
		});

		expect(result.succeeded).toEqual([1, 2, 5]);
		expect(result.failed).toEqual([3, 4]);
		expect(result.remaining).toEqual([3, 4]);
		expect(result.errors).toHaveLength(1);
	});

	it("deduplicates feed albums, filters non-HTTPS covers, and never calls paywall", async () => {
		transport.fetchRest.mockResolvedValueOnce(
			makeResponse(200, {
				sharedAlbums: [
					{
						albumId: 100,
						hasUnseenContent: true,
						albumViewable: true,
						name: "  Beach day  ",
						coverContent: {
							location: "https://cdn.example.com/cover.jpg",
						},
						profile: { profileId: 7, name: "James" },
					},
					{
						albumId: 100,
						hasUnseenContent: false,
						albumViewable: true,
						name: "Duplicate",
					},
					{
						albumId: 101,
						hasUnseenContent: false,
						albumViewable: true,
						coverContent: {
							location: "http://insecure.example.com/x.jpg",
						},
						profile: { profileId: 8, name: "Noah" },
					},
				],
			}),
		);

		const feed = await getSharedAlbumsFeed();
		expect(transport.fetchRest).toHaveBeenCalledTimes(1);
		expect(transport.fetchRest).toHaveBeenCalledWith(
			"/v3/pressie-albums/feed",
			{ method: "POST", body: {} },
		);
		expect(feed).toHaveLength(2);
		expect(feed[0]?.name).toBe("Beach day");
		expect(feed[0]?.coverContent?.location).toBe(
			"https://cdn.example.com/cover.jpg",
		);
		expect(feed[1]?.coverContent?.location).toBeNull();
	});

	it("calls markAlbumViewed and treats 403 on removeAlbumShare as already gone", async () => {
		transport.fetchRest
			.mockResolvedValueOnce(makeResponse(200))
			.mockResolvedValueOnce(makeResponse(403));

		await markAlbumViewed(55);
		expect(transport.fetchRest).toHaveBeenCalledWith("/v3/albums/55/view");

		await expect(removeAlbumShare({ albumId: 55 })).resolves.toBeUndefined();
		expect(transport.fetchRest).toHaveBeenLastCalledWith(
			"/v1/albums/55/shares/remove",
			{ method: "PUT" },
		);
	});
});

describe("SharedAlbumsState isolation and lifecycle", () => {
	it("classifies network, auth, and unavailable errors distinctly", () => {
		expect(
			classifySharedAlbumsError(
				new ApiError({
					message: "401",
					request: { method: "POST", path: "/x" },
					response: { status: 401, body: "" },
				}),
			),
		).toBe("auth");
		expect(
			classifySharedAlbumsError(
				new ApiError({
					message: "403",
					request: { method: "POST", path: "/x" },
					response: { status: 403, body: "" },
				}),
			),
		).toBe("auth");
		expect(
			classifySharedAlbumsError(
				new ApiError({
					message: "404",
					request: { method: "POST", path: "/x" },
					response: { status: 404, body: "" },
				}),
			),
		).toBe("unavailable");
		expect(classifySharedAlbumsError(new TypeError("Failed to fetch"))).toBe(
			"network",
		);
	});

	it("rejects stale in-flight feed responses after account switch", async () => {
		let resolveFeed!: (val: unknown) => void;
		transport.fetchRest.mockReturnValueOnce(
			new Promise((resolve) => {
				resolveFeed = resolve;
			}),
		);
		const state = getSharedAlbumsState(111);
		const pending = state.refresh();
		clearAccountCaches();
		resolveFeed(
			makeResponse(200, {
				sharedAlbums: [{ albumId: 999, albumViewable: true }],
			}),
		);
		await pending;
		expect(state.albums).toBeNull();
	});

	it("clears unseen flag, marks unavailable, and forgets blocked owners", async () => {
		transport.fetchRest.mockResolvedValueOnce(
			makeResponse(200, {
				sharedAlbums: [
					{
						albumId: 1,
						hasUnseenContent: true,
						albumViewable: true,
						ownerProfileId: 10,
					},
					{
						albumId: 2,
						hasUnseenContent: true,
						albumViewable: true,
						ownerProfileId: 20,
					},
				],
			}),
		);
		const state = new SharedAlbumsState();
		await state.refresh();

		state.markSeen(1);
		expect(state.albums?.[0]?.hasUnseenContent).toBe(false);

		state.markUnavailable(1);
		expect(state.albums?.[0]?.albumViewable).toBe(false);
		expect(lightboxMocks.forgetAlbumSlides).toHaveBeenCalledWith(1);

		notifyProfileBlocked(20);
		expect(state.albums?.map((a) => a.albumId)).toEqual([1]);
		expect(lightboxMocks.forgetAlbumSlides).toHaveBeenCalledWith(2);

		state.destroy();
	});

	it("rolls back removed album on API failure and forgets slides on success", async () => {
		transport.fetchRest
			.mockResolvedValueOnce(
				makeResponse(200, {
					sharedAlbums: [{ albumId: 7, albumViewable: true }],
				}),
			)
			.mockResolvedValueOnce(makeResponse(500))
			.mockResolvedValueOnce(makeResponse(200));

		const state = new SharedAlbumsState();
		await state.refresh();

		await expect(state.remove(7)).rejects.toThrow();
		expect(state.albums?.map((a) => a.albumId)).toEqual([7]);

		await state.remove(7);
		expect(state.albums).toEqual([]);
		expect(lightboxMocks.forgetAlbumSlides).toHaveBeenCalledWith(7);
		state.destroy();
	});
});
