import { toast } from "svelte-sonner";

import { signedInProfileId } from "#lib/api/current-session.ts";
import { t } from "#lib/i18n/index.ts";
import { extractSourceHttpsUrl } from "#lib/util/media.ts";
import type { ApiResponseMessage } from "#lib/model/messaging/messages.ts";
import { evaluateVoiceMessageEligibility } from "./album-download-helpers.ts";
import { albumDownloadsStore } from "./album-downloads.svelte.ts";

export interface DownloadableVoiceInfo {
	mediaId: number;
	url: string;
	contentType: string;
	delivered: boolean;
	expiresAt: number | null;
}

export function resolveDownloadableVoice({
	mediaId,
	url,
	contentType,
	delivered,
	expiresAt,
	unsent,
}: {
	mediaId: number;
	url: string;
	contentType: string | null;
	delivered: boolean;
	expiresAt: number | null;
	unsent: boolean;
}): DownloadableVoiceInfo | null {
	if (unsent) return null;
	const sourceUrl = extractSourceHttpsUrl(url)?.url ?? url;
	const check = evaluateVoiceMessageEligibility({
		url: sourceUrl,
		contentType,
		delivered,
		expiresAt,
	});
	if (!check.eligible) return null;
	return {
		mediaId,
		url: check.sourceUrl,
		contentType: check.mimeType,
		delivered,
		expiresAt,
	};
}

export function resolveDownloadableVoiceFromMessage(
	message: ApiResponseMessage,
	status?: "sent" | "pending" | "error",
): DownloadableVoiceInfo | null {
	if (message.type !== "Audio") return null;
	return resolveDownloadableVoice({
		mediaId: message.body.mediaId,
		url: message.body.url,
		contentType: message.body.contentType,
		delivered: status !== "pending" && status !== "error",
		expiresAt: message.body.expiresAt,
		unsent: message.unsent,
	});
}

export async function queueVoiceMessageDownload(
	voice: DownloadableVoiceInfo,
): Promise<void> {
	const profileId = await signedInProfileId();
	if (profileId === null) {
		toast.error(t("media.lightbox.downloadUnavailable"));
		return;
	}
	const res = await albumDownloadsStore.enqueueVoiceMessage({
		profileId: String(profileId),
		...voice,
	});
	if (res.status === "queued") {
		toast.success(t("media.lightbox.downloadQueued"));
	} else if (res.status === "duplicate") {
		toast.info(t("media.lightbox.downloadAlreadyQueued"));
	} else {
		toast.error(t("media.lightbox.downloadUnavailable"));
	}
}
