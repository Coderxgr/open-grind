import {
	accountEpoch,
	isAccountEpochCurrent,
} from "#lib/api/account-caches.ts";
import { t } from "#lib/i18n/index.ts";
import { albumDownloadsStore } from "./album-downloads.svelte.ts";
import {
	enqueueUnifiedMediaDownload,
	stableMediaId,
} from "./media-download-contract.ts";

export type ViewerDownloadOrigin = Parameters<
	typeof enqueueUnifiedMediaDownload
>[0]["origin"];

export interface ViewerBatchItem {
	origin: ViewerDownloadOrigin;
	albumId: number | null;
	explicitContentId?: number;
	rawUrl: string;
	mimeTypeHint?: string | null;
	isVideoHint?: boolean;
	index: number;
	eligible: boolean;
}

export function formatBatchDownloadFeedback(res: {
	queued: number;
	skipped: number;
	failed: number;
}): string {
	if (res.skipped > 0 && res.failed > 0) {
		return t("media.lightbox.downloadBatchFull", {
			queued: String(res.queued),
			skipped: String(res.skipped),
			failed: String(res.failed),
		});
	}
	if (res.failed > 0 && res.queued > 0) {
		return t("media.lightbox.downloadBatchPartial", {
			queued: String(res.queued),
			failed: String(res.failed),
		});
	}
	if (res.queued > 0) {
		return t("media.lightbox.downloadBatchQueued", { count: res.queued });
	}
	if (res.skipped > 0) {
		return t("media.lightbox.downloadAlreadyQueued");
	}
	return t("media.lightbox.downloadUnavailable");
}

function contentIdOf(item: ViewerBatchItem): number | null {
	if (
		typeof item.explicitContentId === "number" &&
		Number.isFinite(item.explicitContentId) &&
		item.explicitContentId >= 0
	) {
		return Math.trunc(item.explicitContentId);
	}
	const derived = stableMediaId(item.rawUrl);
	return derived >= 0 ? derived : null;
}

/**
 * Counts remaining eligible items in the current multi-item viewer collection,
 * excluding the currently accepted item and any already-queued/active/completed
 * duplicates in Download Manager for the same scope.
 */
export function countRemainingViewerItems({
	items,
	excludeIndex,
	excludeContentId,
}: {
	items: readonly ViewerBatchItem[];
	excludeIndex?: number;
	excludeContentId?: number | null;
}): number {
	if (items.length <= 1) return 0;
	const seenIds = new Set<string>();
	const existingByAlbum = new Map<number | null, ReadonlySet<number>>();

	const existingFor = (albumId: number | null): ReadonlySet<number> => {
		const cached = existingByAlbum.get(albumId);
		if (cached) return cached;
		if (albumId === null) {
			const set = new Set<number>();
			for (const entry of albumDownloadsStore.items) {
				if (
					(entry.albumId === null || entry.albumId === undefined) &&
					entry.contentId !== null &&
					entry.contentId !== undefined &&
					entry.state !== "FAILED" &&
					entry.state !== "CANCELLED" &&
					entry.state !== "PAUSED"
				) {
					set.add(entry.contentId);
				}
			}
			existingByAlbum.set(albumId, set);
			return set;
		}
		const set = albumDownloadsStore.existingContentIdsForAlbum(albumId);
		existingByAlbum.set(albumId, set);
		return set;
	};

	let count = 0;
	for (let i = 0; i < items.length; i += 1) {
		if (excludeIndex !== undefined && i === excludeIndex) continue;
		const item = items[i];
		if (!item?.eligible) continue;
		const cid = contentIdOf(item);
		if (
			excludeContentId !== undefined &&
			excludeContentId !== null &&
			cid === excludeContentId
		) {
			continue;
		}
		const dedupKey = `${item.albumId ?? "null"}:${cid ?? item.rawUrl}`;
		if (seenIds.has(dedupKey)) continue;
		seenIds.add(dedupKey);
		if (cid !== null && existingFor(item.albumId).has(cid)) continue;
		count += 1;
	}
	return count;
}

/**
 * Enqueues remaining eligible items from the current multi-item viewer while
 * respecting account epoch isolation and existing Download Manager deduplication.
 */
export async function enqueueRemainingViewerItems({
	items,
	accountId,
	capturedEpoch = accountEpoch(),
	excludeIndex,
}: {
	items: readonly ViewerBatchItem[];
	accountId?: string;
	capturedEpoch?: number;
	excludeIndex?: number;
}): Promise<{ queued: number; skipped: number; failed: number }> {
	if (!isAccountEpochCurrent(capturedEpoch)) {
		return { queued: 0, skipped: 0, failed: 0 };
	}
	let queued = 0;
	let skipped = 0;
	let failed = 0;
	const seen = new Set<string>();
	for (let i = 0; i < items.length; i += 1) {
		if (!isAccountEpochCurrent(capturedEpoch)) break;
		if (excludeIndex !== undefined && i === excludeIndex) continue;
		const item = items[i];
		if (!item?.eligible) {
			failed += 1;
			continue;
		}
		const cid = contentIdOf(item);
		const dedupKey = `${item.albumId ?? "null"}:${cid ?? item.rawUrl}`;
		if (seen.has(dedupKey)) continue;
		seen.add(dedupKey);

		const res = await enqueueUnifiedMediaDownload({
			origin: item.origin,
			albumId: item.albumId,
			explicitContentId: item.explicitContentId,
			rawUrl: item.rawUrl,
			mimeTypeHint: item.mimeTypeHint,
			isVideoHint: item.isVideoHint,
			index: item.index,
			accountProfileId: accountId,
		});
		if (res.status === "queued") queued += 1;
		else if (res.status === "duplicate") skipped += 1;
		else failed += 1;
	}
	return { queued, skipped, failed };
}
