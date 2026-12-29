/* eslint max-lines: ["error", { "max": 640, "skipBlankLines": true, "skipComments": true }] -- Keep download queue state, event wiring, and retry coordination together. */

import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { untrack } from "svelte";
import { SvelteSet } from "svelte/reactivity";

import { registerAccountCache } from "#lib/api/account-caches.ts";
import {
	computeRetryDelayMs,
	type DownloadState,
	MAX_AUTO_RETRIES,
} from "#lib/phase05/downloads.ts";
import {
	buildSafeAlbumFilename,
	type DownloadableSlideInput,
	evaluateAlbumSlideEligibility,
	evaluateVoiceMessageEligibility,
	remainingEligibleSlides,
} from "./album-download-helpers.ts";
import {
	type DownloadThumbnailResult,
	loadLocalDownloadThumbnail,
	mediaKindForMime,
	notifyNativeDownloadState,
} from "./download-native.ts";
import {
	ACTIVE_DOWNLOAD_STATES as ACTIVE_STATES,
	createQueuedDownloadItem,
	type DownloadItem,
	type DownloadLiveMeta,
	downloadPrefs,
	type DownloadProgressWire,
	downloadsManifestSchema,
	type NetworkStatusWire,
	NON_RETRYABLE_DOWNLOAD_ERRORS as NON_RETRYABLE_ERRORS,
	type SavedMediaResponse,
} from "./download-prefs.svelte.ts";

export {
	type DownloadItem,
	downloadPrefs,
	DownloadPrefsStore,
} from "./download-prefs.svelte.ts";

function keyOf(albumId: number, contentId: number): string {
	return `${albumId}:${contentId}`;
}

function isBlockingState(state: string): boolean {
	return state !== "FAILED" && state !== "CANCELLED" && state !== "PAUSED";
}

function notifySafely(
	taskId: string,
	state: string,
	received: number,
	total: number | null,
): void {
	notifyNativeDownloadState({
		taskId,
		state,
		received,
		total,
		enabled: downloadPrefs.notifications,
	});
}

class AlbumDownloadsStore {
	items = $state<DownloadItem[]>([]);
	liveMeta = $state<Record<string, DownloadLiveMeta>>({});
	loaded = $state(false);
	#profileId = $state<string | null>(null);
	#epoch = 0;
	#running = 0;
	// In-memory only: signed media URLs are NEVER persisted to disk.
	#pendingSources = new Map<string, { url: string; isVideo: boolean }>();
	#cancelledIds = new Set<string>();
	#retryTimers = new Map<string, ReturnType<typeof setTimeout>>();
	#progressUnlisten: UnlistenFn | null = null;
	#progressSubscribing = false;
	#thumbnailCache = new Map<string, DownloadThumbnailResult>();

	constructor() {
		registerAccountCache({ reset: () => this.clearForAccountSwitch() });
	}

	#setLiveMeta(id: string, meta: DownloadLiveMeta | null): void {
		if (meta === null) {
			if (!(id in this.liveMeta)) return;
			const next = { ...this.liveMeta };
			delete next[id];
			this.liveMeta = next;
			return;
		}
		this.liveMeta = { ...this.liveMeta, [id]: meta };
	}

	#ensureProgressListener(): void {
		if (this.#progressUnlisten !== null || this.#progressSubscribing) {
			return;
		}
		this.#progressSubscribing = true;
		void listen<DownloadProgressWire>("downloads:progress", (event) => {
			const payload = event.payload;
			if (!payload?.taskId || this.#cancelledIds.has(payload.taskId)) {
				return;
			}
			const existing = this.items.find((it) => it.id === payload.taskId);
			if (!existing || !ACTIVE_STATES.has(existing.state)) return;
			const nextState =
				payload.state === "CONNECTING" ||
				payload.state === "DOWNLOADING" ||
				payload.state === "FINALIZING"
					? payload.state
					: existing.state;
			this.#patch(payload.taskId, {
				state: nextState,
				downloadedBytes: payload.received,
				totalBytes: payload.total ?? existing.totalBytes,
				updatedAt: Date.now(),
			});
			this.#setLiveMeta(payload.taskId, {
				bytesPerSecond: payload.bytesPerSecond ?? null,
				etaSeconds: payload.etaSeconds ?? null,
			});
			notifySafely(
				payload.taskId,
				nextState,
				payload.received,
				payload.total ?? existing.totalBytes ?? null,
			);
		})
			.then((unlisten) => {
				this.#progressUnlisten = unlisten;
			})
			.catch(() => {
				// Non-Tauri environments (e.g. unit tests / browser preview).
			})
			.finally(() => {
				this.#progressSubscribing = false;
			});
	}

	async load(profileId: string): Promise<void> {
		const id = String(profileId);
		untrack(() => {
			if (this.#profileId !== id) {
				this.#resetRuntime();
				this.#profileId = id;
				this.items = [];
				this.liveMeta = {};
				this.loaded = false;
			}
		});
		downloadPrefs.load();
		this.#ensureProgressListener();
		const epoch = ++this.#epoch;
		try {
			const raw = await invoke("downloads_meta_load", { profileId: id });
			if (epoch !== this.#epoch || this.#profileId !== id) return;
			const parsed = downloadsManifestSchema.safeParse(raw);
			if (parsed.success) {
				this.items = parsed.data.items.sort(
					(a, b) => b.createdAt - a.createdAt,
				);
			}
			this.loaded = true;
		} catch {
			if (epoch !== this.#epoch) return;
			this.loaded = true;
		}
	}

	clearForAccountSwitch(): void {
		this.#epoch += 1;
		for (const item of this.items) {
			if (ACTIVE_STATES.has(item.state)) {
				void invoke("album_media_cancel_download", {
					taskId: item.id,
				}).catch(() => {});
			}
		}
		this.#resetRuntime();
		this.#profileId = null;
		this.items = [];
		this.liveMeta = {};
		this.loaded = false;
	}

	#resetRuntime(): void {
		for (const timer of this.#retryTimers.values()) {
			clearTimeout(timer);
		}
		this.#retryTimers.clear();
		this.#pendingSources.clear();
		this.#cancelledIds.clear();
		this.#thumbnailCache.clear();
		this.#running = 0;
	}

	existingContentIdsForAlbum(albumId: number): Set<number> {
		const ids = new SvelteSet<number>();
		for (const item of this.items) {
			if (
				item.albumId === albumId &&
				item.contentId !== null &&
				item.contentId !== undefined &&
				isBlockingState(item.state)
			) {
				ids.add(item.contentId);
			}
		}
		return ids;
	}

	countRemainingEligible({
		albumId,
		slides,
		albumViewable,
		ourAlbum,
		excludeContentId,
	}: {
		albumId: number;
		slides: readonly DownloadableSlideInput[];
		albumViewable: boolean;
		ourAlbum: boolean;
		excludeContentId?: number;
	}): number {
		return remainingEligibleSlides({
			slides,
			albumViewable,
			ourAlbum,
			existingContentIds: this.existingContentIdsForAlbum(albumId),
			excludeContentId,
		}).length;
	}

	#enqueueChecked({
		albumId,
		contentId,
		sourceUrl,
		isVideo,
		mimeType,
		index,
	}: {
		albumId: number | null;
		contentId: number;
		sourceUrl: string;
		isVideo: boolean;
		mimeType: string;
		index: number;
	}): { status: "queued"; item: DownloadItem } | { status: "duplicate" } {
		const dup = this.items.find(
			(it) =>
				(albumId === null
					? it.albumId === null || it.albumId === undefined
					: it.albumId === albumId) &&
				it.contentId === contentId &&
				isBlockingState(it.state),
		);
		if (dup) return { status: "duplicate" };
		const id = `dl-${crypto.randomUUID()}`;
		const displayName = buildSafeAlbumFilename({
			mimeType,
			isVideo,
			index,
			uniqueToken: id.slice(-8),
		});
		const item = createQueuedDownloadItem({
			id,
			displayName,
			mimeType,
			albumId,
			contentId,
		});
		this.#pendingSources.set(id, { url: sourceUrl, isVideo });
		this.items = [item, ...this.items];
		void this.#persist();
		this.#pump();
		return { status: "queued", item };
	}

	async enqueueSlide(opts: {
		profileId: string;
		albumId: number;
		slide: DownloadableSlideInput;
		index: number;
		albumViewable: boolean;
		ourAlbum: boolean;
	}): Promise<
		| { status: "queued"; item: DownloadItem }
		| { status: "duplicate" }
		| { status: "ineligible"; reason: string }
	> {
		await this.ensureLoaded(opts.profileId);
		const check = evaluateAlbumSlideEligibility(opts);
		if (!check.eligible) {
			return { status: "ineligible", reason: check.reason };
		}
		return this.#enqueueChecked({
			albumId: opts.albumId,
			contentId: opts.slide.contentId,
			sourceUrl: check.sourceUrl,
			isVideo: check.isVideo,
			mimeType: check.mimeType,
			index: opts.index,
		});
	}

	async enqueueVoiceMessage(opts: {
		profileId: string;
		mediaId: number;
		url: string;
		contentType: string | null;
		delivered: boolean;
		expiresAt: number | null;
	}): Promise<
		| { status: "queued"; item: DownloadItem }
		| { status: "duplicate" }
		| { status: "ineligible"; reason: string }
	> {
		await this.ensureLoaded(opts.profileId);
		const check = evaluateVoiceMessageEligibility(opts);
		if (!check.eligible) {
			return { status: "ineligible", reason: check.reason };
		}
		return this.#enqueueChecked({
			albumId: null,
			contentId: opts.mediaId,
			sourceUrl: check.sourceUrl,
			isVideo: false,
			mimeType: check.mimeType,
			index: 0,
		});
	}

	async enqueueRemaining(opts: {
		profileId: string;
		albumId: number;
		slides: readonly DownloadableSlideInput[];
		albumViewable: boolean;
		ourAlbum: boolean;
	}): Promise<{ queued: number; skipped: number; failed: number }> {
		await this.ensureLoaded(opts.profileId);
		const existingIds = this.existingContentIdsForAlbum(opts.albumId);
		let queued = 0;
		let skipped = 0;
		let failed = 0;
		for (let idx = 0; idx < opts.slides.length; idx += 1) {
			const slide = opts.slides[idx];
			if (!slide) continue;
			if (existingIds.has(slide.contentId)) {
				skipped += 1;
				continue;
			}
			const res = await this.enqueueSlide({ ...opts, slide, index: idx });
			if (res.status === "queued") queued += 1;
			else if (res.status === "duplicate") skipped += 1;
			else failed += 1;
		}
		return { queued, skipped, failed };
	}

	cancel(id: string): void {
		const item = this.items.find((it) => it.id === id);
		if (!item) return;
		const timer = this.#retryTimers.get(id);
		if (timer) {
			clearTimeout(timer);
			this.#retryTimers.delete(id);
		}
		const wasActive =
			ACTIVE_STATES.has(item.state) || this.#pendingSources.has(id);
		this.#cancelledIds.add(id);
		this.#pendingSources.delete(id);
		if (wasActive) {
			void invoke("album_media_cancel_download", { taskId: id }).catch(
				() => {},
			);
			notifySafely(id, "CANCELLED", 0, null);
		}
		this.#patch(id, {
			state: "CANCELLED",
			errorReason: null,
			updatedAt: Date.now(),
		});
		void this.#persist();
	}

	retry(id: string): boolean {
		const item = this.items.find((it) => it.id === id);
		if (!item || (item.state !== "FAILED" && item.state !== "PAUSED")) {
			return false;
		}
		if (!this.#pendingSources.has(id)) {
			this.#patch(id, {
				errorReason: "reopen-album-to-retry",
				updatedAt: Date.now(),
			});
			void this.#persist();
			return false;
		}
		this.#cancelledIds.delete(id);
		this.#setLiveMeta(id, null);
		this.#patch(id, {
			state: "QUEUED",
			downloadedBytes: 0,
			totalBytes: null,
			errorReason: null,
			updatedAt: Date.now(),
		});
		void this.#persist();
		this.#pump();
		return true;
	}

	removeRecord(id: string): void {
		const timer = this.#retryTimers.get(id);
		if (timer) {
			clearTimeout(timer);
			this.#retryTimers.delete(id);
		}
		this.#pendingSources.delete(id);
		this.#cancelledIds.delete(id);
		this.#thumbnailCache.delete(id);
		this.items = this.items.filter((it) => it.id !== id);
		void this.#persist();
	}

	async loadThumbnail(item: DownloadItem): Promise<DownloadThumbnailResult> {
		if (!item.fileUri) return { kind: "missing", dataUrl: null };
		const epoch = this.#epoch;
		const key = `${this.#profileId ?? ""}:${item.id}:${item.fileUri}`;
		const hit = this.#thumbnailCache.get(key);
		if (hit) return hit;
		const res = await loadLocalDownloadThumbnail({
			fileUri: item.fileUri,
			mimeType: item.mimeType,
		});
		if (epoch === this.#epoch) {
			this.#thumbnailCache.set(key, res);
		}
		return res;
	}

	async deleteCompletedWithFile(id: string): Promise<void> {
		const item = this.items.find((it) => it.id === id);
		if (!item) return;
		if (item.fileUri) {
			try {
				await invoke("download_delete_file", { fileUri: item.fileUri });
			} catch {
				// Still remove record if the external file was already deleted by the user.
			}
		}
		this.removeRecord(id);
	}

	async openCompleted(id: string): Promise<boolean> {
		const item = this.items.find((it) => it.id === id);
		if (!item?.fileUri) return false;
		try {
			await invoke("download_open_file", {
				fileUri: item.fileUri,
				mimeType: item.mimeType,
			});
			return true;
		} catch {
			return false;
		}
	}

	clearCompletedHistory(): void {
		this.items = this.items.filter(
			(it) => it.state !== "COMPLETED" && it.state !== "CANCELLED",
		);
		void this.#persist();
	}

	async ensureLoaded(profileId: string): Promise<void> {
		if (this.#profileId === String(profileId) && this.loaded) return;
		await this.load(profileId);
	}

	isActive(state: string): boolean {
		return ACTIVE_STATES.has(state);
	}

	albumContentKey(albumId: number, contentId: number): string {
		return keyOf(albumId, contentId);
	}

	#patch(id: string, patch: Partial<DownloadItem>): void {
		this.items = this.items.map((it) =>
			it.id === id ? { ...it, ...patch } : it,
		);
	}

	#pump(): void {
		const max = downloadPrefs.concurrency;
		while (this.#running < max) {
			const next = this.items.find(
				(it) =>
					it.state === "QUEUED" && this.#pendingSources.has(it.id),
			);
			if (!next) break;
			void this.#runOne(next.id);
		}
	}

	async #runOne(id: string): Promise<void> {
		const profileId = this.#profileId;
		const source = this.#pendingSources.get(id);
		const epoch = this.#epoch;
		if (!profileId || !source || this.#cancelledIds.has(id)) return;

		this.#running += 1;
		this.#patch(id, {
			state: "CONNECTING" satisfies DownloadState,
			updatedAt: Date.now(),
		});
		try {
			if (downloadPrefs.wifiOnly) {
				try {
					const net = await invoke<NetworkStatusWire>(
						"security_get_network_status",
					);
					if (net.metered === true || net.transport === "cellular") {
						this.#patch(id, {
							state: "FAILED",
							errorReason: "wifi-required",
							updatedAt: Date.now(),
						});
						void this.#persist();
						return;
					}
				} catch {
					// If connectivity probe is unsupported on host, proceed safely.
				}
			}
			if (epoch !== this.#epoch || this.#cancelledIds.has(id)) return;
			const item = this.items.find((it) => it.id === id);
			if (!item) return;

			this.#ensureProgressListener();
			const saved = await invoke<SavedMediaResponse>(
				"album_media_save_to_device",
				{
					profileId,
					url: source.url,
					displayName: item.displayName,
					mimeType: item.mimeType,
					isVideo: source.isVideo,
					taskId: id,
				},
			);
			if (epoch !== this.#epoch || this.#cancelledIds.has(id)) return;

			this.#pendingSources.delete(id);
			this.#setLiveMeta(id, null);
			const now = Date.now();
			this.#patch(id, {
				state: "COMPLETED",
				displayName: saved.displayName,
				downloadedBytes: saved.sizeBytes,
				totalBytes: saved.sizeBytes,
				sha256: saved.sha256,
				fileUri: saved.fileUri,
				destinationKind: saved.destinationKind ?? "default",
				destinationLabel: saved.destinationLabel ?? null,
				mediaKind: mediaKindForMime(item.mimeType),
				errorReason: null,
				completedAt: now,
				updatedAt: now,
			});
			notifySafely(id, "COMPLETED", saved.sizeBytes, saved.sizeBytes);
			void this.#persist();
		} catch (error) {
			if (epoch !== this.#epoch || this.#cancelledIds.has(id)) return;
			this.#setLiveMeta(id, null);
			const reason = (
				typeof error === "string"
					? error
					: error instanceof Error
						? error.message
						: "download-failed"
			).replace(/^Error:\s*/u, "");
			if (reason === "cancelled") {
				this.#pendingSources.delete(id);
				this.#patch(id, {
					state: "CANCELLED",
					errorReason: null,
					updatedAt: Date.now(),
				});
				void this.#persist();
				return;
			}
			const item = this.items.find((it) => it.id === id);
			const canRetry =
				downloadPrefs.autoRetry &&
				!NON_RETRYABLE_ERRORS.has(reason) &&
				item !== undefined &&
				item.retryCount < MAX_AUTO_RETRIES;
			if (canRetry && item) {
				const delay = computeRetryDelayMs({ attempt: item.retryCount });
				this.#patch(id, {
					state: "RETRY_WAIT",
					retryCount: item.retryCount + 1,
					errorReason: reason,
					updatedAt: Date.now(),
				});
				void this.#persist();
				const timer = setTimeout(() => {
					this.#retryTimers.delete(id);
					if (epoch !== this.#epoch || this.#cancelledIds.has(id))
						return;
					this.#patch(id, { state: "QUEUED", updatedAt: Date.now() });
					this.#pump();
				}, delay);
				this.#retryTimers.set(id, timer);
			} else {
				this.#patch(id, {
					state: "FAILED",
					errorReason: reason,
					updatedAt: Date.now(),
				});
				notifySafely(
					id,
					"FAILED",
					item?.downloadedBytes ?? 0,
					item?.totalBytes ?? null,
				);
				void this.#persist();
			}
		} finally {
			this.#running = Math.max(0, this.#running - 1);
			if (epoch === this.#epoch) this.#pump();
		}
	}

	async #persist(): Promise<void> {
		const profileId = this.#profileId;
		if (!profileId) return;
		const epoch = this.#epoch;
		try {
			await invoke("downloads_meta_save", {
				profileId,
				manifest: {
					version: 1,
					profileId,
					items: this.items.slice(0, 200),
				},
			});
		} catch {
			if (epoch !== this.#epoch) return;
		}
	}
}

export const albumDownloadsStore = new AlbumDownloadsStore();
