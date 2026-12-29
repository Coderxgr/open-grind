import { isVideoContent } from "#lib/components/album/album.ts";
import { sanitizeDownloadFilename } from "#lib/phase05/downloads.ts";

export type DownloadEligibilityStatus =
	| "eligible"
	| "restricted"
	| "unsupported"
	| "unavailable"
	| "permission-unknown"
	| "access-revoked";

export interface DownloadableSlideInput {
	contentId: number;
	contentType: string;
	processing: boolean;
	url: string;
	sourceUrl?: string;
	remainingViews?: number;
}

export type EligibilityResult =
	| {
			eligible: true;
			status: "eligible";
			sourceUrl: string;
			isVideo: boolean;
			mimeType: string;
	  }
	| {
			eligible: false;
			status: Exclude<DownloadEligibilityStatus, "eligible">;
			reason:
				| "access-revoked"
				| "processing"
				| "unavailable"
				| "expiring-restricted"
				| "invalid-url"
				| "unsupported";
	  };

function isValidHttpsDownloadUrl(rawUrl: string): boolean {
	if (!rawUrl.startsWith("https://") || rawUrl.startsWith("https:///")) {
		return false;
	}
	for (let i = 0; i < rawUrl.length; i += 1) {
		const code = rawUrl.charCodeAt(i);
		if (code <= 0x20 || code === 0x7f) return false;
	}
	try {
		const parsed = new URL(rawUrl);
		return (
			parsed.protocol === "https:" &&
			parsed.hostname !== "ogmedia.localhost" &&
			parsed.hostname.includes(".") &&
			!parsed.hostname.startsWith(".") &&
			!parsed.hostname.endsWith(".")
		);
	} catch {
		return false;
	}
}

/**
 * Checks whether an album media item may be downloaded without bypassing
 * album sharing restrictions, processing states, or expiring media limits.
 */
export function evaluateAlbumSlideEligibility({
	slide,
	albumViewable,
	ourAlbum,
}: {
	slide: DownloadableSlideInput;
	albumViewable: boolean;
	ourAlbum: boolean;
}): EligibilityResult {
	if (!albumViewable) {
		return {
			eligible: false,
			status: "access-revoked",
			reason: "access-revoked",
		};
	}
	if (slide.processing) {
		return { eligible: false, status: "unavailable", reason: "processing" };
	}
	const rawUrl = slide.sourceUrl?.trim() || slide.url?.trim() || "";
	if (!rawUrl) {
		return {
			eligible: false,
			status: "unavailable",
			reason: "unavailable",
		};
	}
	// Grindr returns `remainingViews: -1` on unlimited (non-expiring) album items.
	// Fail closed for `0` (exhausted), positive view-limited items on shared albums,
	// and any unexpected negative sentinel other than `-1`.
	if (
		typeof slide.remainingViews === "number" &&
		slide.remainingViews !== -1
	) {
		if (slide.remainingViews <= 0) {
			return {
				eligible: false,
				status: "restricted",
				reason: "expiring-restricted",
			};
		}
		if (!ourAlbum) {
			return {
				eligible: false,
				status: "restricted",
				reason: "expiring-restricted",
			};
		}
	}
	if (!isValidHttpsDownloadUrl(rawUrl)) {
		return {
			eligible: false,
			status: "unsupported",
			reason: "invalid-url",
		};
	}
	const isVideo = isVideoContent(slide.contentType);
	const mimeType =
		slide.contentType.trim() || (isVideo ? "video/mp4" : "image/jpeg");
	return {
		eligible: true,
		status: "eligible",
		sourceUrl: rawUrl,
		isVideo,
		mimeType,
	};
}

/**
 * Checks whether a delivered voice/audio chat message may be downloaded.
 * Rejects pending, unsent, expired, or non-HTTPS messages.
 */
export function evaluateVoiceMessageEligibility({
	url,
	contentType,
	delivered,
	expiresAt,
	nowMs = Date.now(),
}: {
	url: string;
	contentType: string | null;
	delivered: boolean;
	expiresAt: number | null;
	nowMs?: number;
}): EligibilityResult {
	if (!delivered) {
		return {
			eligible: false,
			status: "unavailable",
			reason: "unavailable",
		};
	}
	const rawUrl = url.trim();
	if (!rawUrl) {
		return {
			eligible: false,
			status: "unavailable",
			reason: "unavailable",
		};
	}
	if (expiresAt !== null && expiresAt <= nowMs) {
		return {
			eligible: false,
			status: "restricted",
			reason: "expiring-restricted",
		};
	}
	if (!isValidHttpsDownloadUrl(rawUrl)) {
		return {
			eligible: false,
			status: "unsupported",
			reason: "invalid-url",
		};
	}
	const mimeType = contentType?.trim() || "audio/aac";
	return {
		eligible: true,
		status: "eligible",
		sourceUrl: rawUrl,
		isVideo: false,
		mimeType,
	};
}

export function extensionForMime(mimeType: string, isVideo: boolean): string {
	const normalized = mimeType.toLowerCase().split(";")[0]?.trim() ?? "";
	switch (normalized) {
		case "image/png":
			return "png";
		case "image/webp":
			return "webp";
		case "image/gif":
			return "gif";
		case "image/heic":
		case "image/heif":
			return "heic";
		case "image/jpeg":
		case "image/jpg":
			return "jpg";
		case "video/webm":
			return "webm";
		case "video/quicktime":
			return "mov";
		case "video/mp4":
			return "mp4";
		case "audio/aac":
			return "aac";
		case "audio/mp4":
		case "audio/x-m4a":
		case "audio/m4a":
			return "m4a";
		case "audio/mpeg":
			return "mp3";
		case "audio/ogg":
			return "ogg";
		case "audio/wav":
			return "wav";
		default:
			return isVideo ? "mp4" : "jpg";
	}
}

export function mediaPrefixForMime(
	mimeType: string,
	isVideo: boolean,
): "photo" | "video" | "audio" | "gif" {
	const normalized = mimeType.toLowerCase().split(";")[0]?.trim() ?? "";
	if (normalized.startsWith("audio/")) return "audio";
	if (normalized === "image/gif") return "gif";
	if (isVideo || normalized.startsWith("video/")) return "video";
	return "photo";
}

/**
 * Generates a collision-resistant, privacy-safe filename containing zero
 * account IDs, profile IDs, emails, or personal identifiers.
 */
export function buildSafeAlbumFilename({
	mimeType,
	isVideo,
	index,
	uniqueToken,
}: {
	mimeType: string;
	isVideo: boolean;
	index: number;
	uniqueToken: string;
}): string {
	const ext = extensionForMime(mimeType, isVideo);
	const prefix = mediaPrefixForMime(mimeType, isVideo);
	const cleanToken =
		uniqueToken.replaceAll(/[^a-z0-9]/giu, "").slice(0, 8) || "item";
	const raw = `opengrind-${prefix}-${String(index + 1).padStart(2, "0")}-${cleanToken}.${ext}`;
	return sanitizeDownloadFilename(raw) ?? `opengrind-${prefix}.${ext}`;
}

/**
 * Returns remaining eligible slides in an album excluding already-queued,
 * active, or completed items (and optionally excluding one content ID just queued).
 */
export function remainingEligibleSlides<T extends DownloadableSlideInput>({
	slides,
	albumViewable,
	ourAlbum,
	existingContentIds,
	excludeContentId,
}: {
	slides: readonly T[];
	albumViewable: boolean;
	ourAlbum: boolean;
	existingContentIds: ReadonlySet<number>;
	excludeContentId?: number;
}): { slide: T; sourceUrl: string; isVideo: boolean; mimeType: string }[] {
	const out: {
		slide: T;
		sourceUrl: string;
		isVideo: boolean;
		mimeType: string;
	}[] = [];
	for (const slide of slides) {
		if (
			excludeContentId !== undefined &&
			slide.contentId === excludeContentId
		) {
			continue;
		}
		if (existingContentIds.has(slide.contentId)) {
			continue;
		}
		const check = evaluateAlbumSlideEligibility({
			slide,
			albumViewable,
			ourAlbum,
		});
		if (check.eligible) {
			out.push({
				slide,
				sourceUrl: check.sourceUrl,
				isVideo: check.isVideo,
				mimeType: check.mimeType,
			});
		}
	}
	return out;
}

/* eslint-disable no-restricted-syntax */
export function formatBytesCompact(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
/* eslint-enable no-restricted-syntax */
