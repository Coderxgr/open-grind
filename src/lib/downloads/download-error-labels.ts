/* eslint-disable no-restricted-syntax */
export function errorReasonI18nKey(code: string | null | undefined) {
	switch (code) {
		case "auth-required":
			return "settings.downloadManager.errorReasons.authRequired" as const;
		case "access-expired":
			return "settings.downloadManager.errorReasons.accessExpired" as const;
		case "auth-forbidden":
			return "settings.downloadManager.errorReasons.authForbidden" as const;
		case "media-not-found":
			return "settings.downloadManager.errorReasons.mediaNotFound" as const;
		case "timeout":
			return "settings.downloadManager.errorReasons.timeout" as const;
		case "stall-timeout":
			return "settings.downloadManager.errorReasons.stallTimeout" as const;
		case "network-unavailable":
			return "settings.downloadManager.errorReasons.networkUnavailable" as const;
		case "network-error":
			return "settings.downloadManager.errorReasons.networkError" as const;
		case "dns-error":
			return "settings.downloadManager.errorReasons.dnsError" as const;
		case "tls-error":
			return "settings.downloadManager.errorReasons.tlsError" as const;
		case "redirect-refused":
			return "settings.downloadManager.errorReasons.redirectRefused" as const;
		case "missing-media-url":
			return "settings.downloadManager.errorReasons.missingMediaUrl" as const;
		case "unsupported-media-source":
			return "settings.downloadManager.errorReasons.unsupportedMediaSource" as const;
		case "unsupported-scheme":
			return "settings.downloadManager.errorReasons.unsupportedScheme" as const;
		case "malformed-media-url":
			return "settings.downloadManager.errorReasons.malformedMediaUrl" as const;
		case "untrusted-media-host":
			return "settings.downloadManager.errorReasons.untrustedMediaHost" as const;
		case "unexpected-content-type":
			return "settings.downloadManager.errorReasons.unexpectedContentType" as const;
		case "file-integrity-failed":
			return "settings.downloadManager.errorReasons.fileIntegrityFailed" as const;
		case "invalid-media-url":
			return "settings.downloadManager.errorReasons.invalidMediaUrl" as const;
		case "client-not-ready":
			return "settings.downloadManager.errorReasons.clientNotReady" as const;
		case "media-too-large":
			return "settings.downloadManager.errorReasons.mediaTooLarge" as const;
		case "empty-file":
			return "settings.downloadManager.errorReasons.emptyFile" as const;
		case "incomplete-download":
			return "settings.downloadManager.errorReasons.incompleteDownload" as const;
		case "size-mismatch":
			return "settings.downloadManager.errorReasons.sizeMismatch" as const;
		case "wifi-required":
			return "settings.downloadManager.errorReasons.wifiRequired" as const;
		case "insufficient-storage":
			return "settings.downloadManager.errorReasons.insufficientStorage" as const;
		case "mediastore-insert-failed":
		case "mediastore-stream-unavailable":
		case "downloads-dir-unavailable":
			return "settings.downloadManager.errorReasons.mediastoreInsertFailed" as const;
		case "mediastore-finalize-failed":
		case "rename-failed":
			return "settings.downloadManager.errorReasons.mediastoreFinalizeFailed" as const;
		case "custom-folder-permission-revoked":
			return "settings.downloadManager.errorReasons.customFolderPermissionRevoked" as const;
		case "custom-folder-unavailable":
			return "settings.downloadManager.errorReasons.customFolderUnavailable" as const;
		case "custom-folder-write-failed":
			return "settings.downloadManager.errorReasons.customFolderWriteFailed" as const;
		case "storage-write-failed":
		case "storage-unavailable":
			return "settings.downloadManager.errorReasons.storageWriteFailed" as const;
		case "reopen-album-to-retry":
			return "settings.downloadManager.errorReasons.reopenAlbumToRetry" as const;
		case "interrupted":
			return "settings.downloadManager.errorReasons.interrupted" as const;
		default:
			return "settings.downloadManager.errorReasons.generic" as const;
	}
}

export function formatSpeedCompact(
	bps: number | null | undefined,
): string | null {
	if (typeof bps !== "number" || !Number.isFinite(bps) || bps <= 0) {
		return null;
	}
	if (bps < 1024) return `${Math.round(bps)} B/s`;
	if (bps < 1024 * 1024) return `${(bps / 1024).toFixed(1)} KB/s`;
	return `${(bps / (1024 * 1024)).toFixed(1)} MB/s`;
}

export function formatSpeedPreset(bps: number, unlimitedLabel: string): string {
	if (bps <= 0) return unlimitedLabel;
	if (bps < 1024 * 1024) return `${Math.round(bps / 1024)} KiB/s`;
	return `${Math.round(bps / (1024 * 1024))} MiB/s`;
}

export function formatEtaCompact(
	seconds: number | null | undefined,
): string | null {
	if (
		typeof seconds !== "number" ||
		!Number.isFinite(seconds) ||
		seconds <= 0
	) {
		return null;
	}
	const s = Math.ceil(seconds);
	if (s < 60) return `${s}s`;
	const m = Math.floor(s / 60);
	const rem = s % 60;
	if (m < 60) return rem > 0 ? `${m}m ${rem}s` : `${m}m`;
	const h = Math.floor(m / 60);
	const remM = m % 60;
	return `${h}h ${remM}m`;
}
/* eslint-enable no-restricted-syntax */
