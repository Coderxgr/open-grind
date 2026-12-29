<script lang="ts">
	import VideoCameraIcon from "phosphor-svelte/lib/VideoCameraIcon";
	import { untrack } from "svelte";

	import { showErrorToast } from "#lib/api/error-toast.ts";
	import { getSingleMessage } from "#lib/api/messaging/messages.ts";
	import {
		MATURE_CONTENT_SETTING_HREF,
		matureContentCovered,
	} from "#lib/components/mature-content/mature-content.ts";
	import MatureContentBadge from "#lib/components/mature-content/MatureContentBadge.svelte";
	import {
		DEFAULT_VIDEO_KIND,
		enqueueUnifiedMediaDownload,
		evaluateChatVideoEligibility,
		readOptionalNumber,
		type VideoMessageKind,
	} from "#lib/downloads/media-download-contract.ts";
	import { t } from "#lib/i18n/index.ts";
	import { proxyMediaUrl } from "#lib/util/media.ts";
	import { applyPhotoSwipeDownload } from "#lib/util/photoswipe/download.ts";
	import { openLightbox } from "#lib/util/photoswipe/index.ts";
	import type {
		NonExpiringVideoMessage,
		PrivateVideoMessage,
		VideoMessage,
	} from "#lib/model/messaging/messages.ts";
	import { MessageMediaState } from "./message-media.svelte";

	type AnyVideoBody =
		| VideoMessage["body"]
		| PrivateVideoMessage["body"]
		| NonExpiringVideoMessage["body"];

	type LightboxVideo = {
		src: string;
		sourceUrl: string;
		contentType: string | null;
		mediaId: number | null;
		maxViews: number | null;
		viewsRemaining: number | undefined;
		messageType: VideoMessageKind;
		loop: boolean;
	};

	let {
		conversationId,
		messageId,
		message,
		messageType = DEFAULT_VIDEO_KIND,
		delivered,
		isOut,
		unsent = false,
	}: {
		conversationId: string;
		messageId: string;
		message: AnyVideoBody;
		messageType?: VideoMessageKind;
		delivered: boolean;
		isOut: boolean;
		unsent?: boolean;
	} = $props();

	const media = new MessageMediaState();
	const covered = $derived(!isOut && matureContentCovered());
	const isNonExpiring = $derived(messageType === "NonExpiringVideo");

	let viewsRemaining = $derived(
		readOptionalNumber(message, "viewsRemaining") ?? 0,
	);

	const playable = $derived(
		delivered && !unsent && (isNonExpiring || viewsRemaining > 0),
	);

	type PlayerState =
		| { status: "idle" }
		| { status: "loading" }
		| { status: "open"; video: LightboxVideo; viewsLeft: number };

	let player = $state<PlayerState>({ status: "idle" });

	type RefetchedVideo = { video: LightboxVideo; viewsLeft: number };

	function play(event: MouseEvent & { currentTarget: HTMLElement }) {
		if (player.status !== "idle") return;
		if (event.detail > 0) event.currentTarget.blur();
		player = { status: "loading" };
	}

	function finishPlayback(viewsLeft: number) {
		viewsRemaining = viewsLeft;
		player = { status: "idle" };
	}

	async function refetchVideo(): Promise<RefetchedVideo | null> {
		const { message: refetched } = await getSingleMessage({
			conversationId,
			messageId,
		});
		if (
			refetched.type !== "Video" &&
			refetched.type !== "PrivateVideo" &&
			refetched.type !== "NonExpiringVideo"
		) {
			throw new Error(`Expected a video message, got ${refetched.type}`);
		}
		const body = refetched.body;
		const rawUrl = body.url ?? null;
		const src = proxyMediaUrl(rawUrl, { as: "video" });
		if (src === null || rawUrl === null) return null;
		const nextMaxViews = readOptionalNumber(body, "maxViews") ?? null;
		const nextViewsRemaining = readOptionalNumber(body, "viewsRemaining");
		return {
			video: {
				src,
				sourceUrl: rawUrl,
				contentType: body.contentType ?? null,
				mediaId: body.mediaId ?? null,
				maxViews: nextMaxViews,
				viewsRemaining: nextViewsRemaining,
				messageType: refetched.type,
				loop: body.looping === true,
			},
			viewsLeft: nextViewsRemaining ?? 0,
		};
	}

	$effect(() => {
		if (player.status !== "loading") return;
		const controller = new AbortController();
		untrack(refetchVideo)
			.then((refetched) => {
				if (controller.signal.aborted) return;
				if (refetched === null) {
					finishPlayback(0);
					return;
				}
				player = { status: "open", ...refetched };
			})
			.catch((error: unknown) => {
				if (controller.signal.aborted) return;
				console.error(error);
				showErrorToast({
					label: t("chat.message.video.errors.loadFailed"),
					error,
				});
				player = { status: "idle" };
			});
		return () => controller.abort();
	});

	$effect(() => {
		if (player.status !== "open") return;
		const { video, viewsLeft } = player;
		const controller = new AbortController();
		const eligibility = evaluateChatVideoEligibility({
			messageType: video.messageType,
			isOut,
			url: video.sourceUrl,
			contentType: video.contentType,
			maxViews: video.maxViews,
			viewsRemaining: video.viewsRemaining,
			delivered,
			unsent,
		});
		openLightbox({
			items: [video],
			videoAt: () => ({ src: video.src, poster: null, loop: video.loop }),
			configure: (lightbox) => {
				applyPhotoSwipeDownload(lightbox, {
					canDownload: () => eligibility.eligible,
					onDownload: async () => {
						if (!eligibility.eligible) {
							return {
								message: t("media.lightbox.downloadUnavailable"),
							};
						}
						const res = await enqueueUnifiedMediaDownload({
							origin: "chat-video",
							explicitContentId: video.mediaId,
							albumId: null,
							rawUrl: eligibility.sourceUrl,
							mimeTypeHint: eligibility.mimeType,
							isVideoHint: true,
							index: 0,
						});
						if (res.status === "queued") {
							return {
								message: t("media.lightbox.downloadQueued"),
							};
						}
						if (res.status === "duplicate") {
							return {
								message: t(
									"media.lightbox.downloadAlreadyQueued",
								),
							};
						}
						return {
							message: t("media.lightbox.downloadUnavailable"),
						};
					},
				});
			},
			signal: controller.signal,
			onClosed: () => finishPlayback(viewsLeft),
		}).catch((error: unknown) => {
			if (controller.signal.aborted) return;
			console.error(error);
			showErrorToast({
				label: t("chat.message.video.errors.openFailed"),
				error,
			});
			finishPlayback(viewsLeft);
		});
		return () => controller.abort();
	});

	const bubbleClass: import("svelte/elements").ClassValue = $derived([
		"relative flex w-fit items-center gap-2 rounded-xl border border-border bg-input px-4 py-3 text-start font-medium",
		media.cornerClass,
		{ "size-full": media.clone },
	]);
</script>

{#snippet bubbleContent()}
	<VideoCameraIcon size={24} weight="fill" class="shrink-0" />
	<span>
		{isNonExpiring
			? t("chat.messagePreview.video")
			: t("chat.messagePreview.expiringVideo")}
	</span>
	{#if playable && covered}
		<MatureContentBadge />
	{/if}
	{@render media.adornments?.()}
{/snippet}

{#if playable && covered}
	<a
		data-slot="video-message-covered"
		href={MATURE_CONTENT_SETTING_HREF}
		class={bubbleClass}
		{@attach media.attach}
	>
		{@render bubbleContent()}
	</a>
{:else if playable}
	<button
		type="button"
		data-slot="video-message"
		class={[
			bubbleClass,
			{
				"cursor-pointer": player.status === "idle",
				"opacity-50": player.status === "loading",
			},
		]}
		aria-label={t("chat.message.video.a11y.play")}
		aria-disabled={player.status !== "idle"}
		onclick={play}
		ondblclick={(event) => event.preventDefault()}
		{@attach media.attach}
	>
		{@render bubbleContent()}
	</button>
{:else}
	<div
		data-slot={delivered ? "video-message-spent" : "video-message-sending"}
		class={[bubbleClass, { "text-muted-foreground": delivered }]}
		{@attach media.attach}
	>
		{@render bubbleContent()}
	</div>
{/if}
