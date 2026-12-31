import { toast } from "svelte-sonner";

import { signedInProfileId } from "#lib/api/current-session.ts";
import { giphyOriginalUrl } from "#lib/api/messaging/giphy-link.ts";
import { t } from "#lib/i18n/index.ts";
import { extractSourceHttpsUrl } from "#lib/util/media.ts";
import type { ApiResponseMessage } from "#lib/model/messaging/messages.ts";
import {
	type DownloadEligibilityStatus,
	type EligibilityResult,
	evaluateAlbumSlideEligibility,
} from "./album-download-helpers.ts";
import { albumDownloadsStore } from "./album-downloads.svelte.ts";

export type VideoMessageKind = "Video" | "PrivateVideo" | "NonExpiringVideo";

// eslint-disable-next-line no-restricted-syntax -- API message type discriminator, not UI copy
export const DEFAULT_VIDEO_KIND: VideoMessageKind = "Video";

export type MediaViewerOrigin =
	| "profile"
	| "chat-image"
	| "chat-video"
	| "chat-gif"
	| "chat-voice"
	| "profile-photo-reply"
	| "right-now"
	| "album"
	| "album-editor";

export interface UnifiedMediaDownloadRequest {
	/** Originating viewer surface (never changes backend authorization). */
	origin: MediaViewerOrigin;
	/** Stable explicit API ID (contentId / mediaId) when available. */
	explicitContentId?: number | null;
	/** Album ID (0 for standalone viewer media, null for voice/audio). */
	albumId?: number | null;
	/** Proxied `ogmedia` URL or HTTPS media reference (memory-only, never persisted). */
	rawUrl: string | null | undefined;
	/** Optional MIME hint from API body (`contentType`). */
	mimeTypeHint?: string | null;
	/** Whether media is expected to be a video when MIME hint is absent. */
	isVideoHint?: boolean;
	/** Optional slide index for filename numbering (default 0). */
	index?: number;
	/** Account-scoped local owner ID (NOT a remote sender profile ID). */
	accountProfileId?: string | number | null;
}

export type UnifiedDownloadOutcome =
	| { status: "queued"; taskId: string; mimeType: string; isVideo: boolean }
	| { status: "duplicate"; mimeType: string; isVideo: boolean }
	| {
			status: "ineligible";
			eligibility: DownloadEligibilityStatus;
			reason: string;
	  }
	| { status: "no-session" };

const MIME_BY_EXTENSION: Record<string, string> = {
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	png: "image/png",
	webp: "image/webp",
	gif: "image/gif",
	heic: "image/heic",
	heif: "image/heif",
	mp4: "video/mp4",
	mov: "video/quicktime",
	webm: "video/webm",
	aac: "audio/aac",
	m4a: "audio/mp4",
	mp3: "audio/mpeg",
	ogg: "audio/ogg",
	wav: "audio/wav",
};

/**
 * Infers a MIME type from an HTTPS URL pathname when the API body does not
 * provide `contentType`. Never inspects query parameters or signed tokens.
 */
export function mimeTypeFromUrl(
	url: string,
	fallback: string | null | undefined,
	isVideoHint = false,
): string {
	const cleanedFallback = fallback?.split(";")[0]?.trim().toLowerCase();
	if (
		cleanedFallback &&
		(cleanedFallback.startsWith("image/") ||
			cleanedFallback.startsWith("video/") ||
			cleanedFallback.startsWith("audio/"))
	) {
		return cleanedFallback;
	}
	try {
		const { pathname } = new URL(url);
		const dot = pathname.lastIndexOf(".");
		if (dot >= 0) {
			const ext = pathname.slice(dot + 1).toLowerCase();
			const mapped = MIME_BY_EXTENSION[ext];
			if (mapped) return mapped;
		}
	} catch {
		// Fall through to safe hint-based default.
	}
	return isVideoHint ? "video/mp4" : "image/jpeg";
}

/**
 * Produces a stable unsigned 32-bit FNV-1a identifier from a URL's origin and
 * pathname (excluding volatile signed query params so URL refreshes still
 * deduplicate cleanly). Always returns a non-zero positive integer.
 */
export function stableMediaId(url: string, explicitId?: number | null): number {
	if (
		typeof explicitId === "number" &&
		Number.isFinite(explicitId) &&
		explicitId > 0
	) {
		return Math.trunc(explicitId);
	}
	let key: string;
	try {
		const parsed = new URL(url);
		key = `${parsed.origin}${parsed.pathname}`;
	} catch {
		key = url.split("?")[0] ?? url;
	}
	let hash = 0x811c9dc5;
	for (let i = 0; i < key.length; i += 1) {
		hash ^= key.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193);
	}
	const positive = hash >>> 0;
	return positive === 0 ? 1 : positive;
}

/**
 * Fail-closed eligibility evaluator for chat video messages (`Video`,
 * `PrivateVideo`, `NonExpiringVideo`).
 *
 * Policy:
 * - Sent videos (`isOut === true`) owned by the user are eligible regardless of
 *   remote sender profile ID (none is required).
 * - Explicitly non-expiring videos (`messageType === "NonExpiringVideo"`) are
 *   eligible when delivered, not unsent, and backed by a valid HTTPS URL.
 * - Received `PrivateVideo` and view-limited `Video` messages remain strictly
 *   restricted so expiring/view-once media protections are never bypassed.
 */
export function evaluateChatVideoEligibility({
	messageType,
	isOut,
	url,
	contentType,
	maxViews,
	viewsRemaining,
	delivered,
	unsent = false,
}: {
	messageType: "Video" | "PrivateVideo" | "NonExpiringVideo";
	isOut: boolean;
	url: string | null | undefined;
	contentType?: string | null;
	maxViews?: number | null;
	viewsRemaining?: number | null;
	delivered: boolean;
	unsent?: boolean;
}): EligibilityResult {
	if (!delivered || unsent) {
		return {
			eligible: false,
			status: "unavailable",
			reason: "unavailable",
		};
	}
	const extracted = extractSourceHttpsUrl(url);
	if (!extracted) {
		const trimmed = url?.trim() ?? "";
		return trimmed.length === 0
			? { eligible: false, status: "unavailable", reason: "unavailable" }
			: { eligible: false, status: "unsupported", reason: "invalid-url" };
	}
	const mimeType = mimeTypeFromUrl(extracted.url, contentType, true);
	if (!mimeType.startsWith("video/")) {
		return {
			eligible: false,
			status: "unsupported",
			reason: "unsupported",
		};
	}

	const isOwnerSent = isOut === true;
	const isExplicitNonExpiring = messageType === "NonExpiringVideo";

	if (!isOwnerSent && !isExplicitNonExpiring) {
		if (messageType === "PrivateVideo") {
			return {
				eligible: false,
				status: "restricted",
				reason: "expiring-restricted",
			};
		}
		if (
			(typeof maxViews === "number" && maxViews > 0) ||
			typeof viewsRemaining === "number"
		) {
			return {
				eligible: false,
				status: "restricted",
				reason: "expiring-restricted",
			};
		}
	}

	return {
		eligible: true,
		status: "eligible",
		sourceUrl: extracted.url,
		isVideo: true,
		mimeType,
	};
}

/**
 * Shared eligibility helper for non-expiring chat images and GIFs.
 */
export function evaluateChatImageEligibility({
	url,
	contentType,
	delivered = true,
	unsent = false,
}: {
	url: string | null | undefined;
	contentType?: string | null;
	delivered?: boolean;
	unsent?: boolean;
}): EligibilityResult {
	if (!delivered || unsent) {
		return {
			eligible: false,
			status: "unavailable",
			reason: "unavailable",
		};
	}
	const extracted = extractSourceHttpsUrl(url);
	if (!extracted) {
		const trimmed = url?.trim() ?? "";
		return trimmed.length === 0
			? { eligible: false, status: "unavailable", reason: "unavailable" }
			: { eligible: false, status: "unsupported", reason: "invalid-url" };
	}
	const mimeType = mimeTypeFromUrl(
		extracted.url,
		contentType,
		extracted.isVideo,
	);
	return evaluateAlbumSlideEligibility({
		slide: {
			contentId: stableMediaId(extracted.url),
			contentType: mimeType,
			processing: false,
			url: extracted.url,
			sourceUrl: extracted.url,
		},
		albumViewable: true,
		ourAlbum: true,
	});
}

/**
 * Submits any eligible viewer media through Open Grind's single persistent
 * streaming download store (`albumDownloadsStore`). Never requires a remote
 * sender profile ID; uses only the local signed-in account ID for storage
 * isolation.
 */
export async function enqueueUnifiedMediaDownload(
	request: UnifiedMediaDownloadRequest,
): Promise<UnifiedDownloadOutcome> {
	const extracted = extractSourceHttpsUrl(request.rawUrl);
	if (!extracted) {
		const trimmed = request.rawUrl?.trim() ?? "";
		return {
			status: "ineligible",
			eligibility: trimmed.length === 0 ? "unavailable" : "unsupported",
			reason: trimmed.length === 0 ? "unavailable" : "invalid-url",
		};
	}

	const isVideoHint = request.isVideoHint ?? extracted.isVideo;
	const mimeType = mimeTypeFromUrl(
		extracted.url,
		request.mimeTypeHint,
		isVideoHint,
	);
	const isVideo = mimeType.startsWith("video/");
	const contentId = stableMediaId(extracted.url, request.explicitContentId);

	const resolvedAccount =
		request.accountProfileId !== null &&
		request.accountProfileId !== undefined
			? String(request.accountProfileId)
			: await signedInProfileId().then((id) =>
					id === null ? null : String(id),
				);
	if (!resolvedAccount) {
		return { status: "no-session" };
	}

	const mediaCategory =
		request.origin === "album" || request.origin === "album-editor"
			? "album"
			: request.origin === "chat-gif"
				? "gif"
				: request.origin === "chat-voice"
					? "audio"
					: isVideo
						? "video"
						: "photo";
	const res = await albumDownloadsStore.enqueueSlide({
		profileId: resolvedAccount,
		albumId: request.albumId ?? 0,
		slide: {
			contentId,
			contentType: mimeType,
			processing: false,
			url: extracted.url,
			sourceUrl: extracted.url,
		},
		index: request.index ?? 0,
		albumViewable: true,
		ourAlbum: true,
		mediaCategory,
	});

	if (res.status === "queued") {
		return { status: "queued", taskId: res.item.id, mimeType, isVideo };
	}
	if (res.status === "duplicate") {
		return { status: "duplicate", mimeType, isVideo };
	}
	return {
		status: "ineligible",
		eligibility: "unsupported",
		reason: res.reason,
	};
}

export interface DownloadableChatMedia {
	origin: "chat-image" | "chat-gif" | "chat-video";
	rawUrl: string;
	explicitContentId: number | null;
	mimeTypeHint: string;
	isVideoHint: boolean;
}

export function readOptionalNumber(
	obj: object,
	key: "maxViews" | "viewsRemaining",
): number | undefined {
	if (!(key in obj)) return undefined;
	const value = (obj as Record<string, unknown>)[key];
	return typeof value === "number" ? value : undefined;
}

export function resolveDownloadableChatMediaFromMessage(
	message: ApiResponseMessage,
	isOut: boolean,
	status?: "sent" | "pending" | "error",
): DownloadableChatMedia | null {
	const delivered = status !== "pending" && status !== "error";
	if (message.unsent || !delivered) return null;
	if (message.type === "Image") {
		const check = evaluateChatImageEligibility({
			url: message.body.url,
			delivered,
			unsent: message.unsent,
		});
		if (!check.eligible) return null;
		return {
			origin: "chat-image",
			rawUrl: check.sourceUrl,
			explicitContentId: message.body.mediaId,
			mimeTypeHint: check.mimeType,
			isVideoHint: false,
		};
	}
	if (message.type === "Giphy") {
		const gifUrl = giphyOriginalUrl(message.body);
		const check = evaluateChatImageEligibility({
			url: gifUrl,
			contentType: "image/gif",
			delivered,
			unsent: message.unsent,
		});
		if (!check.eligible) return null;
		return {
			origin: "chat-gif",
			rawUrl: check.sourceUrl,
			explicitContentId: null,
			mimeTypeHint: check.mimeType,
			isVideoHint: false,
		};
	}
	if (
		message.type === "Video" ||
		message.type === "PrivateVideo" ||
		message.type === "NonExpiringVideo"
	) {
		const maxViews =
			"maxViews" in message.body &&
			typeof message.body.maxViews === "number"
				? message.body.maxViews
				: null;
		const viewsRemaining =
			"viewsRemaining" in message.body &&
			typeof message.body.viewsRemaining === "number"
				? message.body.viewsRemaining
				: undefined;
		const check = evaluateChatVideoEligibility({
			messageType: message.type,
			isOut,
			url: message.body.url ?? null,
			contentType: message.body.contentType ?? null,
			maxViews,
			viewsRemaining,
			delivered,
			unsent: message.unsent,
		});
		if (!check.eligible) return null;
		return {
			origin: "chat-video",
			rawUrl: check.sourceUrl,
			explicitContentId: message.body.mediaId ?? null,
			mimeTypeHint: check.mimeType,
			isVideoHint: true,
		};
	}
	return null;
}

export async function queueChatMediaDownload(
	target: DownloadableChatMedia,
): Promise<void> {
	const res = await enqueueUnifiedMediaDownload({
		...target,
		albumId: target.origin === "chat-video" ? null : 0,
	});
	if (res.status === "queued") {
		toast.success(t("media.lightbox.downloadQueued"));
	} else if (res.status === "duplicate") {
		toast.info(t("media.lightbox.downloadAlreadyQueued"));
	} else {
		toast.error(t("media.lightbox.downloadUnavailable"));
	}
}
