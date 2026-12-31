import { accountEpoch } from "#lib/api/account-caches.ts";
import {
	enqueueUnifiedMediaDownload,
	evaluateChatVideoEligibility,
} from "#lib/downloads/media-download-contract.ts";
import {
	countRemainingViewerItems,
	enqueueRemainingViewerItems,
	formatBatchDownloadFeedback,
	type ViewerBatchItem,
} from "#lib/downloads/viewer-batch-helpers.ts";
import { t } from "#lib/i18n/index.ts";
import { extractSourceHttpsUrl, proxyMediaUrl } from "#lib/util/media.ts";
import { applyPhotoSwipeDownload } from "#lib/util/photoswipe/download.ts";
import { openLightbox } from "#lib/util/photoswipe/index.ts";
import type {
	ReceivedPhotoItem,
	ReceivedVideoItem,
} from "#lib/chat/received-media-extract.ts";

export function openReceivedPhotoLightbox({
	items,
	index,
	accountId,
	signal,
	onClosed,
}: {
	items: readonly ReceivedPhotoItem[];
	index: number;
	accountId: string;
	signal: AbortSignal;
	onClosed: () => void;
}): Promise<void> {
	const capturedEpoch = accountEpoch();
	const batchItems: ViewerBatchItem[] = items.map((p, idx) => ({
		origin: "chat-image",
		albumId: 0,
		explicitContentId: p.mediaId,
		rawUrl: p.url,
		isVideoHint: false,
		index: idx,
		eligible: Boolean(p.eligible) && extractSourceHttpsUrl(p.url) !== null,
	}));
	const saveMore = async () => ({
		message: formatBatchDownloadFeedback(
			await enqueueRemainingViewerItems({
				items: batchItems,
				accountId,
				capturedEpoch,
			}),
		),
	});

	return openLightbox({
		items: items.map((p) => ({
			src: proxyMediaUrl(p.url),
			width: p.width ?? undefined,
			height: p.height ?? undefined,
		})),
		index,
		signal,
		onClosed,
		configure: (lightbox) => {
			applyPhotoSwipeDownload(lightbox, {
				canDownload: (pswp) => Boolean(batchItems[pswp.currIndex]?.eligible),
				canDownloadAll: () =>
					countRemainingViewerItems({ items: batchItems }) > 0,
				onDownloadAll: saveMore,
				onSaveMore: saveMore,
				onDownload: async (pswp) => {
					const item = items[pswp.currIndex];
					if (!item?.eligible) {
						return {
							message: t("media.lightbox.downloadUnavailable"),
						};
					}
					const res = await enqueueUnifiedMediaDownload({
						origin: "chat-image",
						explicitContentId: item.mediaId,
						albumId: 0,
						rawUrl: item.url,
						isVideoHint: false,
						index: pswp.currIndex,
						accountProfileId: accountId,
					});
					const remainingCount = countRemainingViewerItems({
						items: batchItems,
						excludeIndex: pswp.currIndex,
						excludeContentId: item.mediaId,
					});
					if (res.status === "queued") {
						return {
							message: t("media.lightbox.downloadQueued"),
							remainingCount,
						};
					}
					if (res.status === "duplicate") {
						return {
							message: t("media.lightbox.downloadAlreadyQueued"),
							remainingCount,
						};
					}
					return {
						message: t("media.lightbox.downloadUnavailable"),
					};
				},
			});
		},
	});
}

export function openReceivedVideoLightbox({
	items,
	index,
	accountId,
	signal,
	onClosed,
}: {
	items: readonly ReceivedVideoItem[];
	index: number;
	accountId: string;
	signal: AbortSignal;
	onClosed: () => void;
}): Promise<void> {
	const capturedEpoch = accountEpoch();
	const batchItems: ViewerBatchItem[] = items.map((v, idx) => ({
		origin: "chat-video",
		albumId: 0,
		explicitContentId: v.mediaId,
		rawUrl: v.url,
		mimeTypeHint: v.contentType,
		isVideoHint: true,
		index: idx,
		eligible: evaluateChatVideoEligibility({
			messageType: "NonExpiringVideo",
			isOut: false,
			url: v.url,
			contentType: v.contentType,
			delivered: true,
		}).eligible,
	}));
	const saveMore = async () => ({
		message: formatBatchDownloadFeedback(
			await enqueueRemainingViewerItems({
				items: batchItems,
				accountId,
				capturedEpoch,
			}),
		),
	});

	return openLightbox({
		items: items.map((v) => ({
			src: proxyMediaUrl(v.url, { as: "video" }),
		})),
		index,
		videoAt: (idx) => {
			const item = items[idx];
			if (!item) return null;
			return {
				src: proxyMediaUrl(item.url, { as: "video" }),
				poster: null,
				loop: item.looping,
			};
		},
		signal,
		onClosed,
		configure: (lightbox) => {
			applyPhotoSwipeDownload(lightbox, {
				canDownload: (pswp) => Boolean(batchItems[pswp.currIndex]?.eligible),
				canDownloadAll: () =>
					countRemainingViewerItems({ items: batchItems }) > 0,
				onDownloadAll: saveMore,
				onSaveMore: saveMore,
				onDownload: async (pswp) => {
					const item = items[pswp.currIndex];
					if (!item?.eligible) {
						return {
							message: t("media.lightbox.downloadUnavailable"),
						};
					}
					const res = await enqueueUnifiedMediaDownload({
						origin: "chat-video",
						explicitContentId: item.mediaId,
						albumId: 0,
						rawUrl: item.url,
						mimeTypeHint: item.contentType,
						isVideoHint: true,
						index: pswp.currIndex,
						accountProfileId: accountId,
					});
					const remainingCount = countRemainingViewerItems({
						items: batchItems,
						excludeIndex: pswp.currIndex,
						excludeContentId: item.mediaId,
					});
					if (res.status === "queued") {
						return {
							message: t("media.lightbox.downloadQueued"),
							remainingCount,
						};
					}
					if (res.status === "duplicate") {
						return {
							message: t("media.lightbox.downloadAlreadyQueued"),
							remainingCount,
						};
					}
					return {
						message: t("media.lightbox.downloadUnavailable"),
					};
				},
			});
		},
	});
}
