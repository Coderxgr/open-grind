import { SvelteSet } from "svelte/reactivity";
import z from "zod";

import {
	clampConcurrency,
	DEFAULT_CONCURRENCY,
} from "#lib/phase05/downloads.ts";

const PREFS_KEY = "opengrind.phase05.downloadPrefs.v1";

export const downloadRecordSchema = z.object({
	id: z.string(),
	displayName: z.string(),
	mimeType: z.string(),
	state: z.string(),
	downloadedBytes: z.number(),
	totalBytes: z.number().nullable(),
	retryCount: z.number(),
	supportsRange: z.boolean(),
	sha256: z.string().nullable(),
	albumId: z.number().nullable().optional(),
	contentId: z.number().nullable().optional(),
	fileUri: z.string().nullable().optional(),
	errorReason: z.string().nullable().optional(),
	completedAt: z.number().nullable().optional(),
	destinationKind: z.string().nullable().optional(),
	destinationLabel: z.string().nullable().optional(),
	mediaKind: z.string().nullable().optional(),
	createdAt: z.number(),
	updatedAt: z.number(),
});

export const downloadsManifestSchema = z.object({
	version: z.number(),
	profileId: z.string(),
	items: z.array(downloadRecordSchema),
});

export type DownloadItem = z.infer<typeof downloadRecordSchema>;

export interface SavedMediaResponse {
	fileUri: string;
	displayName: string;
	sizeBytes: number;
	sha256: string;
	destinationKind?: string;
	destinationLabel?: string;
}

export interface NetworkStatusWire {
	available?: boolean;
	metered?: boolean;
	transport?: string;
}

export interface DownloadProgressWire {
	taskId: string;
	state?: string;
	received: number;
	total: number | null;
	bytesPerSecond?: number | null;
	etaSeconds?: number | null;
}

export interface DownloadLiveMeta {
	bytesPerSecond: number | null;
	etaSeconds: number | null;
}

export const ACTIVE_DOWNLOAD_STATES = new SvelteSet<string>([
	"CONNECTING",
	"DOWNLOADING",
	"PAUSING",
	"RETRY_WAIT",
	"VERIFYING",
	"FINALIZING",
]);

export const NON_RETRYABLE_DOWNLOAD_ERRORS = new SvelteSet<string>([
	"auth-required",
	"access-expired",
	"auth-forbidden",
	"cancelled",
	"client-not-ready",
	"media-not-found",
	"media-too-large",
	"redirect-refused",
	"missing-media-url",
	"unsupported-media-source",
	"unsupported-scheme",
	"malformed-media-url",
	"untrusted-media-host",
	"unexpected-content-type",
	"file-integrity-failed",
	"invalid-media-url",
	"invalid-filename",
	"insufficient-storage",
	"empty-file",
	"mediastore-insert-failed",
	"mediastore-stream-unavailable",
	"mediastore-finalize-failed",
	"custom-folder-permission-revoked",
	"custom-folder-unavailable",
	"custom-folder-write-failed",
	"size-mismatch",
	"downloads-dir-unavailable",
	"rename-failed",
]);

export class DownloadPrefsStore {
	concurrency = $state<1 | 2 | 3 | 4 | 5>(DEFAULT_CONCURRENCY);
	wifiOnly = $state(false);
	autoRetry = $state(true);
	notifications = $state(true);
	#loaded = false;

	load(): void {
		if (this.#loaded) return;
		this.#loaded = true;
		try {
			const raw = globalThis.localStorage?.getItem(PREFS_KEY);
			if (!raw) return;
			const parsed = JSON.parse(raw) as Record<string, unknown>;
			this.concurrency = clampConcurrency(parsed.concurrency);
			if (typeof parsed.wifiOnly === "boolean") {
				this.wifiOnly = parsed.wifiOnly;
			}
			if (typeof parsed.autoRetry === "boolean") {
				this.autoRetry = parsed.autoRetry;
			}
			if (typeof parsed.notifications === "boolean") {
				this.notifications = parsed.notifications;
			}
		} catch {
			// Fall back to safe defaults if stored preferences are unreadable.
		}
	}

	setConcurrency(value: number): void {
		this.concurrency = clampConcurrency(value);
		this.#save();
	}

	setWifiOnly(value: boolean): void {
		this.wifiOnly = value;
		this.#save();
	}

	setAutoRetry(value: boolean): void {
		this.autoRetry = value;
		this.#save();
	}

	setNotifications(value: boolean): void {
		this.notifications = value;
		this.#save();
	}

	#save(): void {
		try {
			globalThis.localStorage?.setItem(
				PREFS_KEY,
				JSON.stringify({
					concurrency: this.concurrency,
					wifiOnly: this.wifiOnly,
					autoRetry: this.autoRetry,
					notifications: this.notifications,
				}),
			);
		} catch {
			// Non-fatal; keep runtime state active.
		}
	}
}

export function createQueuedDownloadItem({
	id,
	displayName,
	mimeType,
	albumId,
	contentId,
	now = Date.now(),
}: {
	id: string;
	displayName: string;
	mimeType: string;
	albumId: number | null;
	contentId: number;
	now?: number;
}): DownloadItem {
	return {
		id,
		displayName,
		mimeType,
		state: "QUEUED",
		downloadedBytes: 0,
		totalBytes: null,
		retryCount: 0,
		supportsRange: false,
		sha256: null,
		albumId,
		contentId,
		fileUri: null,
		errorReason: null,
		completedAt: null,
		createdAt: now,
		updatedAt: now,
	};
}

export const downloadPrefs = new DownloadPrefsStore();
