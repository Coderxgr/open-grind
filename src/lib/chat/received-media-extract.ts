import {
	evaluateChatImageEligibility,
	evaluateChatVideoEligibility,
	stableMediaId,
} from "#lib/downloads/media-download-contract.ts";
import type { ReceivedSharedAlbum } from "#lib/api/messaging/received-media.ts";
import type { ApiResponseMessage } from "#lib/model/messaging/messages.ts";

export type ReceivedMediaSort = "newest" | "oldest";

export interface ReceivedPhotoItem {
	id: string;
	mediaId: number;
	url: string;
	width: number | null;
	height: number | null;
	timestamp: number;
	takenOnGrindr: boolean;
	eligible: boolean;
	source: "api" | "history";
}

export interface ReceivedVideoItem {
	id: string;
	messageId: string;
	mediaId: number;
	url: string;
	contentType: string;
	timestamp: number;
	durationSeconds: number | null;
	sizeBytes: number | null;
	looping: boolean;
	eligible: boolean;
}

export interface SameSidePhotoItem {
	mediaId: number;
	url: string;
	width?: number;
	height?: number;
	timestamp: number;
}

export function sortByTimestamp<
	T extends { timestamp: number; mediaId: number },
>(items: T[], order: ReceivedMediaSort): T[] {
	const dir = order === "newest" ? -1 : 1;
	return [...items].sort(
		(a, b) =>
			(a.timestamp - b.timestamp) * dir || (a.mediaId - b.mediaId) * dir,
	);
}

export function extractReceivedPhotosFromMessages(
	messages: readonly ApiResponseMessage[],
	partnerProfileId: number,
): ReceivedPhotoItem[] {
	const byId = new Map<number, ReceivedPhotoItem>();
	for (const m of messages) {
		if (m.unsent || m.type !== "Image" || m.senderId !== partnerProfileId) {
			continue;
		}
		const check = evaluateChatImageEligibility({
			url: m.body.url,
			delivered: true,
			unsent: m.unsent,
		});
		if (!check.eligible) continue;
		const mediaId = stableMediaId(check.sourceUrl, m.body.mediaId);
		if (byId.has(mediaId)) continue;
		byId.set(mediaId, {
			id: `photo:${mediaId}`,
			mediaId,
			url: check.sourceUrl,
			width: m.body.width,
			height: m.body.height,
			timestamp: m.body.createdAt ?? m.timestamp,
			takenOnGrindr: m.body.takenOnGrindr === true,
			eligible: true,
			source: "history",
		});
	}
	return [...byId.values()];
}

export function extractReceivedVideosFromMessages(
	messages: readonly ApiResponseMessage[],
	partnerProfileId: number,
): ReceivedVideoItem[] {
	const byId = new Map<number, ReceivedVideoItem>();
	for (const m of messages) {
		if (
			m.unsent ||
			m.senderId !== partnerProfileId ||
			m.type !== "NonExpiringVideo"
		) {
			continue;
		}
		const check = evaluateChatVideoEligibility({
			messageType: m.type,
			isOut: false,
			url: m.body.url ?? null,
			contentType: m.body.contentType ?? null,
			delivered: true,
			unsent: m.unsent,
		});
		if (!check.eligible) continue;
		const mediaId = stableMediaId(check.sourceUrl, m.body.mediaId ?? null);
		if (byId.has(mediaId)) continue;
		byId.set(mediaId, {
			id: `video:${mediaId}`,
			messageId: m.messageId,
			mediaId,
			url: check.sourceUrl,
			contentType: check.mimeType,
			timestamp: m.timestamp,
			durationSeconds: null,
			sizeBytes: null,
			looping: m.body.looping === true,
			eligible: true,
		});
	}
	return [...byId.values()];
}

export function extractSharedAlbumsFromMessages(
	messages: readonly ApiResponseMessage[],
	partnerProfileId: number,
): ReceivedSharedAlbum[] {
	const byId = new Map<number, ReceivedSharedAlbum>();
	for (const m of messages) {
		if (m.unsent || m.type !== "Album" || m.senderId !== partnerProfileId) {
			continue;
		}
		const albumId = m.body.albumId;
		if (byId.has(albumId)) continue;
		byId.set(albumId, {
			albumId,
			name: null,
			coverUrl: m.body.coverUrl,
			albumViewable: m.body.isViewable,
			hasUnseenContent: m.body.hasUnseenContent === true,
			imageCount: null,
			videoCount: null,
			hasPhoto: m.body.hasPhoto === true,
			hasVideo: m.body.hasVideo === true,
			ownerProfileId: partnerProfileId,
			source: "history",
		});
	}
	return [...byId.values()];
}

export function buildSameSidePhotoSequence(
	messages: readonly ApiResponseMessage[],
	ourProfileId: number,
	isOut: boolean,
): SameSidePhotoItem[] {
	const seen = new Set<number>();
	const sequence: SameSidePhotoItem[] = [];
	for (const m of messages) {
		if (m.unsent || m.type !== "Image") continue;
		if ((m.senderId === ourProfileId) !== isOut) continue;
		const check = evaluateChatImageEligibility({
			url: m.body.url,
			delivered: true,
			unsent: m.unsent,
		});
		if (!check.eligible) continue;
		const mediaId = stableMediaId(check.sourceUrl, m.body.mediaId);
		if (seen.has(mediaId)) continue;
		seen.add(mediaId);
		sequence.push({
			mediaId,
			url: check.sourceUrl,
			width: m.body.width ?? undefined,
			height: m.body.height ?? undefined,
			timestamp: m.body.createdAt ?? m.timestamp,
		});
	}
	sequence.sort(
		(a, b) => a.timestamp - b.timestamp || a.mediaId - b.mediaId,
	);
	return sequence;
}
