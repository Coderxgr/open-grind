import z from "zod";

import { fetchRest } from "#lib/api/transport.ts";
import { mediaUrlSchema } from "#lib/model/media.ts";
import { unixTimestampMsSchema } from "#lib/model/types.ts";

const sharedImageEntrySchema = z.object({
	mediaId: z.int().nonnegative(),
	url: mediaUrlSchema.nullable(),
	takenOnGrindr: z.boolean().optional(),
	createdTs: unixTimestampMsSchema.nullable().optional(),
});

const sharedImagesResponseSchema = z.object({
	images: z.array(sharedImageEntrySchema),
});

export interface SharedConversationImage {
	mediaId: number;
	url: string;
	takenOnGrindr: boolean;
	createdTs: number | null;
}

const pressieProfileMiniSchema = z
	.object({
		profileId: z.int().optional(),
		name: z.string().nullable().optional(),
		profileUrl: z.string().nullable().optional(),
	})
	.passthrough();

const pressieSharedAlbumSchema = z.object({
	albumId: z.int(),
	hasUnseenContent: z.boolean().optional().default(false),
	albumViewable: z.boolean().optional().default(true),
	name: z.string().nullable().optional(),
	ownerProfileId: z.int().optional(),
	imageCount: z.int().nonnegative().optional(),
	videoCount: z.int().nonnegative().optional(),
	coverContent: z
		.object({
			location: z.string().nullable().optional(),
			coverContent: z.string().nullable().optional(),
			contentType: z.string().optional(),
		})
		.nullable()
		.optional(),
	profile: pressieProfileMiniSchema.nullable().optional(),
});

const pressieAlbumsFeedResponseSchema = z.object({
	sharedAlbums: z.array(pressieSharedAlbumSchema),
});

export interface ReceivedSharedAlbum {
	albumId: number;
	name: string | null;
	coverUrl: string | null;
	albumViewable: boolean;
	hasUnseenContent: boolean;
	imageCount: number | null;
	videoCount: number | null;
	hasPhoto: boolean;
	hasVideo: boolean;
	ownerProfileId: number;
	source: "feed" | "history";
}

function isValidHttpsUrl(url: string | null | undefined): url is string {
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
 * Fetches ordinary photos shared by the conversation partner via the Grindr
 * shared-images endpoint. Strictly filters to valid HTTPS URLs and never
 * fetches paywall or view-once endpoints.
 */
export async function getImagesSharedWithMe(
	conversationId: string,
): Promise<SharedConversationImage[]> {
	const res = await fetchRest(
		`/v5/chat/media/shared/images/with-me/${encodeURIComponent(conversationId)}`,
	);
	res.assertOk();
	const parsed = res.jsonParsed(sharedImagesResponseSchema);
	return parsed.images.flatMap((img) =>
		isValidHttpsUrl(img.url)
			? [
					{
						mediaId: img.mediaId,
						url: img.url,
						takenOnGrindr: img.takenOnGrindr === true,
						createdTs: img.createdTs ?? null,
					},
				]
			: [],
	);
}

/**
 * Fetches currently shared albums filtered strictly to `partnerProfileId`.
 * NEVER calls `/v3/pressie-albums/feed/paywall/` or synthesizes locked teasers.
 */
export async function getSharedAlbumsFromPartner(
	partnerProfileId: number,
): Promise<ReceivedSharedAlbum[]> {
	const res = await fetchRest("/v3/pressie-albums/feed", {
		method: "POST",
		body: {},
	});
	res.assertOk();
	const parsed = res.jsonParsed(pressieAlbumsFeedResponseSchema);
	const out: ReceivedSharedAlbum[] = [];
	const seen = new Set<number>();
	for (const album of parsed.sharedAlbums) {
		const owner = album.ownerProfileId ?? album.profile?.profileId ?? null;
		if (owner !== partnerProfileId || seen.has(album.albumId)) continue;
		seen.add(album.albumId);
		const rawCover =
			album.coverContent?.location ??
			album.coverContent?.coverContent ??
			null;
		const coverUrl = isValidHttpsUrl(rawCover) ? rawCover : null;
		const imageCount =
			typeof album.imageCount === "number" ? album.imageCount : null;
		const videoCount =
			typeof album.videoCount === "number" ? album.videoCount : null;
		out.push({
			albumId: album.albumId,
			name: album.name?.trim() || null,
			coverUrl,
			albumViewable: album.albumViewable !== false,
			hasUnseenContent: album.hasUnseenContent === true,
			imageCount,
			videoCount,
			hasPhoto: imageCount === null ? true : imageCount > 0,
			hasVideo: videoCount === null ? false : videoCount > 0,
			ownerProfileId: partnerProfileId,
			source: "feed",
		});
	}
	return out;
}
