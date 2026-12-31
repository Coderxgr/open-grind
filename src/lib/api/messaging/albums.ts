import z from "zod";

import { cachedFetch } from "#lib/api/cache.ts";
import {
	fetchRest,
	sceneFaultResponse,
	uploadFileRest,
} from "#lib/api/transport.ts";
import { demoUploadAlbumContent } from "#lib/demo/index.ts";
import {
	type AlbumContentOrderRequest,
	albumContentProcessingResponseSchema,
	albumContentSchema,
	albumContentUploadResponseSchema,
	albumDetailsSchema,
	type AlbumExpirationType,
	albumMinSchema,
	type AlbumNameRequest,
	albumNameResponseSchema,
	type AlbumShareRequest,
	albumSharesResponseSchema,
	type AlbumStorageLimits,
	albumStorageLimitsSchema,
	type AlbumUnshareRequest,
	myAlbumsResponseSchema,
	pressieAlbumsFeedResponseSchema,
	type PressieSharedAlbum,
} from "#lib/model/messaging/albums.ts";
import {
	mediaFileDescriptor,
	type MediaFileInspection,
} from "#lib/platform/media-file.ts";
import type { PickedMedia } from "#lib/platform/media-picker.ts";

const albumResponseSchema = z.object({
	...albumMinSchema.shape,
	...albumDetailsSchema.shape,
	content: z.array(
		z.object({
			...albumContentSchema.shape,
			remainingViews: z.int().optional(),
		}),
	),
});

export async function getAlbumContent(albumId: number) {
	return await fetchRest(`/v2/albums/${albumId}`).then((res) =>
		res.jsonParsed(albumResponseSchema),
	);
}

export type AlbumContentResponse = Awaited<ReturnType<typeof getAlbumContent>>;

export async function getMyAlbums() {
	return await fetchRest("/v1/albums").then((res) =>
		res.jsonParsed(myAlbumsResponseSchema),
	);
}

export const getAlbumStorageLimits = cachedFetch(() =>
	fetchRest("/v1/albums/storage").then((res) =>
		res.jsonParsed(albumStorageLimitsSchema),
	),
);

export async function getAlbumContentProcessing({
	albumId,
	contentId,
}: {
	albumId: number;
	contentId: number;
}) {
	return await fetchRest(
		`/v1/albums/${albumId}/content/${contentId}/processing`,
	).then((res) => res.jsonParsed(albumContentProcessingResponseSchema));
}

export async function shareAlbum({
	albumId,
	profileIds,
	expirationType = "INDEFINITE",
}: {
	albumId: number;
	profileIds: number[];
	expirationType?: AlbumExpirationType;
}) {
	await fetchRest(`/v4/albums/${albumId}/shares`, {
		method: "POST",
		body: {
			profiles: profileIds.map((profileId) => ({
				profileId,
				expirationType,
			})),
		} satisfies AlbumShareRequest,
	}).then((res) => res.assertOk());
}

export async function getAlbumShares(albumId: number) {
	return await fetchRest(`/v1/albums/${albumId}/shares`).then((res) =>
		res.jsonParsed(albumSharesResponseSchema),
	);
}

export async function unshareAlbum({
	albumId,
	profileIds,
}: {
	albumId: number;
	profileIds: number[];
}) {
	await fetchRest(`/v1/albums/${albumId}/unshares`, {
		method: "PUT",
		body: {
			profiles: profileIds.map((profileId) => ({
				profileId,
				shareId: crypto.randomUUID(),
			})),
		} satisfies AlbumUnshareRequest,
	}).then((res) => res.assertOk());
}

export interface UnshareAllResult {
	succeeded: number[];
	failed: number[];
	remaining: number[];
	errors: unknown[];
}

export const UNSHARE_ALL_BATCH_SIZE = 50;

/**
 * Withdraws album access for a list of recipients in bounded batches.
 * Never reports full success when any batch fails.
 */
export async function unshareAlbumAll({
	albumId,
	profileIds,
	batchSize = UNSHARE_ALL_BATCH_SIZE,
}: {
	albumId: number;
	profileIds: number[];
	batchSize?: number;
}): Promise<UnshareAllResult> {
	const uniqueIds = [...new Set(profileIds)];
	const succeeded: number[] = [];
	const failed: number[] = [];
	const errors: unknown[] = [];
	const effectiveBatchSize = Math.max(1, batchSize);

	for (let i = 0; i < uniqueIds.length; i += effectiveBatchSize) {
		const batch = uniqueIds.slice(i, i + effectiveBatchSize);
		try {
			await unshareAlbum({ albumId, profileIds: batch });
			succeeded.push(...batch);
		} catch (error) {
			failed.push(...batch);
			errors.push(error);
		}
	}

	return {
		succeeded,
		failed,
		remaining: failed,
		errors,
	};
}

/**
 * Tells the server a viewable shared album was opened, clearing its unseen flag.
 */
export async function markAlbumViewed(albumId: number): Promise<void> {
	await fetchRest(`/v3/albums/${albumId}/view`).then((res) => res.assertOk());
}

/**
 * Drops our own recipient access to an album shared with us.
 * HTTP 403 indicates access is already gone and is treated as complete.
 */
export async function removeAlbumShare({
	albumId,
}: {
	albumId: number;
}): Promise<void> {
	const res = await fetchRest(`/v1/albums/${albumId}/shares/remove`, {
		method: "PUT",
	});
	if (res.status !== 403) res.assertOk();
}

function isValidHttpsCoverUrl(url: string | null | undefined): url is string {
	if (!url || !url.startsWith("https://") || url.startsWith("https:///")) {
		return false;
	}
	try {
		const parsed = new URL(url);
		return (
			parsed.protocol === "https:" &&
			parsed.hostname !== "ogmedia.localhost" &&
			parsed.hostname.includes(".")
		);
	} catch {
		return false;
	}
}

/**
 * Fetches albums shared with the active account for the Inbox Albums tab.
 * Deduplicates by albumId and filters cover URLs to valid HTTPS URLs.
 * NEVER calls `/v3/pressie-albums/feed/paywall/`.
 */
export async function getSharedAlbumsFeed(): Promise<PressieSharedAlbum[]> {
	const res = await fetchRest("/v3/pressie-albums/feed", {
		method: "POST",
		body: {},
	});
	res.assertOk();
	const parsed = res.jsonParsed(pressieAlbumsFeedResponseSchema);
	const seen = new Set<number>();
	const deduped: PressieSharedAlbum[] = [];
	for (const album of parsed.sharedAlbums) {
		if (seen.has(album.albumId)) continue;
		seen.add(album.albumId);
		const rawCover =
			album.coverContent?.location ??
			album.coverContent?.coverContent ??
			null;
		const safeCover = isValidHttpsCoverUrl(rawCover) ? rawCover : null;
		deduped.push({
			...album,
			name: album.name?.trim() || null,
			coverContent: album.coverContent
				? {
						...album.coverContent,
						location: safeCover,
						coverContent: safeCover,
					}
				: null,
		});
	}
	return deduped;
}

export async function createAlbum({
	albumName = null,
}: { albumName?: string | null } = {}) {
	const res = await fetchRest("/v2/albums", {
		method: "POST",
		body: { albumName } satisfies AlbumNameRequest,
	});
	res.assertOk();
	return res.jsonParsed(albumNameResponseSchema);
}

export async function renameAlbum({
	albumId,
	albumName,
}: {
	albumId: number;
	albumName: string | null;
}) {
	const res = await fetchRest(`/v2/albums/${albumId}`, {
		method: "PUT",
		body: { albumName } satisfies AlbumNameRequest,
	});
	res.assertOk();
	return res.jsonParsed(albumNameResponseSchema);
}

export async function deleteAlbum({ albumId }: { albumId: number }) {
	await fetchRest(`/v1/albums/${albumId}`, { method: "DELETE" }).then((res) =>
		res.assertOk(),
	);
}

export async function deleteAlbumContent({
	albumId,
	contentId,
}: {
	albumId: number;
	contentId: number;
}) {
	await fetchRest(`/v1/albums/${albumId}/content/${contentId}`, {
		method: "DELETE",
	}).then((res) => res.assertOk());
}

export async function addDrawerMediaToAlbum({
	albumId,
	mediaIds,
}: {
	albumId: number;
	mediaIds: number[];
}) {
	await fetchRest(
		`/v1/albums/${albumId}/content/chat/list-by-id?isFresh=false`,
		{ method: "POST", body: { ids: mediaIds } },
	).then((res) => res.assertOk());
}

export async function reorderAlbumContent({
	albumId,
	contentIds,
}: {
	albumId: number;
	contentIds: number[];
}) {
	await fetchRest(`/v1/albums/${albumId}/content/order`, {
		method: "POST",
		body: { contentIds } satisfies AlbumContentOrderRequest,
	}).then((res) => res.assertOk());
}

function albumContentQuery(inspection: MediaFileInspection): string {
	if (inspection.kind !== "video") return "";
	const { width, height } = inspection;
	if (width === undefined || height === undefined) return "";
	return `width=${width}&height=${height}&`;
}

export async function uploadAlbumContent({
	albumId,
	media,
	inspection,
	limits,
	profileId,
	onHashed,
}: {
	albumId: number;
	media: PickedMedia;
	inspection: MediaFileInspection;
	limits: Pick<AlbumStorageLimits, "maxContentSize">;
	profileId: number;
	onHashed?: (sha256: string) => void;
}): Promise<{ contentId: number; sha256: string | null }> {
	const path = `/v1/albums/${albumId}/content?${albumContentQuery(inspection)}isFresh=false`;
	if (__DEMO__) {
		(await sceneFaultResponse({ method: "POST", path }))?.assertOk();
		const uploaded = demoUploadAlbumContent({
			albumId,
			kind: inspection.kind,
		});
		onHashed?.(uploaded.sha256);
		return uploaded;
	}
	const file = mediaFileDescriptor(media);
	const { response, sha256 } = await uploadFileRest(path, {
		file,
		part: { name: "content", filename: "" },
		maxBodySize: limits.maxContentSize,
		profileId,
		onHashed,
	});
	const { contentId } = response.jsonParsed(albumContentUploadResponseSchema);
	return { contentId, sha256 };
}
