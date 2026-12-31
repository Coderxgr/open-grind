<script lang="ts">
	import { onDestroy } from "svelte";

	import { accountEpoch } from "#lib/api/account-caches.ts";
	import { buildSameSidePhotoSequence } from "#lib/chat/received-media-extract.ts";
	import { matureContentCovered } from "#lib/components/mature-content/mature-content.ts";
	import MatureContentCover from "#lib/components/mature-content/MatureContentCover.svelte";
	import MediaImage from "#lib/components/shared/MediaImage.svelte";
	import {
		enqueueUnifiedMediaDownload,
		stableMediaId,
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
	import { attachGalleryLightbox } from "#lib/util/photoswipe/gallery-lightbox.ts";
	import { openLightbox } from "#lib/util/photoswipe/index.ts";
	import { stableSignedUrl } from "#lib/util/signed-url.ts";
	import type { ImageMessage } from "#lib/model/messaging/messages.ts";
	import {
		type ConversationState,
		getConversationState,
	} from "../../conversation-state.svelte";
	import { mediaRenewal } from "./media-renewal";
	import { MeasuredSize, MessageMediaState } from "./message-media.svelte";

	let { message, isOut }: { message: ImageMessage["body"]; isOut: boolean } =
		$props();

	let getConv: (() => ConversationState) | null = null;
	try {
		getConv = getConversationState();
	} catch {
		getConv = null;
	}

	const media = new MessageMediaState();
	const covered = $derived(!isOut && matureContentCovered());
	const renewMedia = mediaRenewal();
	let loadedUrl = $state<string | null>(null);
	const tileUrl = $derived(
		stableSignedUrl({ latest: message.url, loaded: loadedUrl }),
	);
	const src = $derived(proxyMediaUrl(tileUrl));
	const href = $derived(proxyMediaUrl(message.url));

	let failedSrc: string | null = $state(null);
	const failed = $derived(failedSrc === src);

	const size = new MeasuredSize({
		src: () => src,
		fallback: () => message,
		ratioAllowsZero: true,
	});

	let swipeController: AbortController | null = null;
	onDestroy(() => {
		swipeController?.abort();
		swipeController = null;
	});

	function openSameSideSwipe(event: MouseEvent): void {
		if (
			covered ||
			failed ||
			getConv === null ||
			event.button !== 0 ||
			event.metaKey ||
			event.ctrlKey ||
			event.shiftKey ||
			event.altKey
		) {
			return;
		}
		const conv = getConv();
		const sequence = buildSameSidePhotoSequence(
			conv.messages,
			conv.ourProfileId,
			isOut,
		);
		if (sequence.length <= 1) return;
		const currentId = stableMediaId(message.url, message.mediaId);
		const startIndex = sequence.findIndex(
			(item) => item.mediaId === currentId,
		);
		if (startIndex < 0) return;

		event.preventDefault();
		event.stopPropagation();
		swipeController?.abort();
		const controller = new AbortController();
		swipeController = controller;
		const capturedEpoch = accountEpoch();
		const accountId = String(conv.ourProfileId);
		const batchItems: ViewerBatchItem[] = sequence.map((entry, idx) => ({
			origin: "chat-image",
			albumId: 0,
			explicitContentId: entry.mediaId,
			rawUrl: entry.url,
			isVideoHint: false,
			index: idx,
			eligible: extractSourceHttpsUrl(entry.url) !== null,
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

		void openLightbox({
			items: sequence.map(({ url: itemUrl, width, height }) => ({
				src: proxyMediaUrl(itemUrl),
				width,
				height,
			})),
			index: startIndex,
			signal: controller.signal,
			onClosed: () => {
				if (swipeController === controller) swipeController = null;
			},
			configure: (lightbox) => {
				applyPhotoSwipeDownload(lightbox, {
					canDownload: (pswp) =>
						Boolean(batchItems[pswp.currIndex]?.eligible),
					canDownloadAll: () =>
						countRemainingViewerItems({ items: batchItems }) > 0,
					onDownloadAll: saveMore,
					onSaveMore: saveMore,
					onDownload: async (pswp) => {
						const itemSrc =
							pswp.currSlide?.data.src ??
							pswp.getItemData(pswp.currIndex)?.src;
						const current = sequence[pswp.currIndex];
						const res = await enqueueUnifiedMediaDownload({
							origin: "chat-image",
							explicitContentId: current?.mediaId,
							albumId: 0,
							rawUrl: itemSrc,
							index: pswp.currIndex,
							accountProfileId: accountId,
						});
						const remainingCount = countRemainingViewerItems({
							items: batchItems,
							excludeIndex: pswp.currIndex,
							excludeContentId: current?.mediaId,
						});
						if (res.status === "queued") {
							return {
								message: t("media.lightbox.downloadQueued"),
								remainingCount,
							};
						}
						if (res.status === "duplicate") {
							return {
								message: t(
									"media.lightbox.downloadAlreadyQueued",
								),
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

	$effect(() => {
		const gallery = media.el;
		if (!gallery) return;
		return attachGalleryLightbox({ gallery });
	});
</script>

<div class={["relative", media.widthClass]} {@attach media.attach}>
	<svelte:element
		this={covered ? "div" : "a"}
		href={covered || failed ? undefined : href}
		rel={covered ? undefined : "noreferrer"}
		data-pswp-width={size.width ?? undefined}
		data-pswp-height={size.height ?? undefined}
		role={covered ? "group" : undefined}
		aria-label={t("chat.messagePreview.photo")}
		aria-disabled={failed ? "true" : undefined}
		onclick={covered ? undefined : openSameSideSwipe}
		class="item relative block"
	>
		<MediaImage
			{src}
			class={["w-full rounded-lg", media.cornerClass]}
			imgClass="bg-card-foreground/10"
			aspectRatio={size.aspectRatio}
			onload={(image) => {
				loadedUrl = tileUrl;
				size.measure(image);
			}}
			bind:failedSrc
			onexpired={renewMedia}
		/>
		{#if covered}
			<MatureContentCover class={["rounded-lg", media.cornerClass]} />
		{/if}
	</svelte:element>
	{@render media.adornments?.()}
</div>
