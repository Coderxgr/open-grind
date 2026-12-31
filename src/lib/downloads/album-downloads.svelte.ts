/* eslint max-lines: ["error", { "max": 920, "skipBlankLines": true, "skipComments": true }] -- Keep download queue state, pause/resume, priority scheduling, bulk controls, event wiring, and retry coordination together. */

import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { untrack } from "svelte";
import { SvelteSet } from "svelte/reactivity";

import { registerAccountCache } from "#lib/api/account-caches.ts";
import {
	computeRetryDelayMs,
	cyclePriority,
	type DownloadPriority,
	type DownloadState,
	MAX_AUTO_RETRIES,
	pickNextScheduledJob,
} from "#lib/phase05/downloads.ts";
import { onDownloadNotificationAction } from "#lib/security/security.svelte.ts";
import {
	buildSafeAlbumFilename,
	type DownloadableSlideInput,
	evaluateAlbumSlideEligibility,
	evaluateVoiceMessageEligibility,
	remainingEligibleSlides,
} from "./album-download-helpers.ts";
import {
	cleanupNativePartialFile,
	type DownloadThumbnailResult,
	loadLocalDownloadThumbnail,
	mediaKindForMime,
	notifyNativeDownloadState,
	setNativeSpeedLimit,
	syncNativeDownloadService,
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
	#pendingSources = new Map<
		string,
		{ url: string; isVideo: boolean; mediaCategory: string }
	>();
	#cancelledIds = new Set<string>();
	#pausedIds = new Set<string>();
	#retryTimers = new Map<string, ReturnType<typeof setTimeout>>();
	#progressUnlisten: UnlistenFn | null = null;
	#progressSubscribing = false;
	#thumbnailCache = new Map<string, DownloadThumbnailResult>();
	#globalPaused = false;
	#lastServiceSyncAt = 0;

	constructor() {
		registerAccountCache({ reset: () => this.clearForAccountSwitch() });
		onDownloadNotificationAction((action) => {
			if (action === "pause-all" || action === "service-timeout") {
				this.pauseAll();
			} else if (action === "resume-all") {
				this.resumeAll();
			}
		});
	}

	get aggregateSpeedBps(): number {
		let sum = 0;
		for (const item of this.items) {
			if (ACTIVE_STATES.has(item.state)) {
				const bps = this.liveMeta[item.id]?.bytesPerSecond;
				if (
					typeof bps === "number" &&
					Number.isFinite(bps) &&
					bps > 0
				) {
					sum += bps;
				}
			}
		}
		return sum;
	}

	#syncService(force = false): void {
		const now = Date.now();
		if (!force && now - this.#lastServiceSyncAt < 400) return;
		this.#lastServiceSyncAt = now;
		let activeCount = 0;
		let pausedCount = 0;
		let queuedCount = 0;
		for (const it of this.items) {
			if (ACTIVE_STATES.has(it.state)) activeCount += 1;
			else if (
				it.state === "PAUSED" ||
				it.state === "WAITING_FOR_NETWORK"
			) {
				pausedCount += 1;
			} else if (it.state === "QUEUED") {
				queuedCount += 1;
			}
		}
		syncNativeDownloadService({
			activeCount,
			pausedCount,
			queuedCount,
			speedBps: this.aggregateSpeedBps,
			enabled:
				downloadPrefs.backgroundDownloads &&
				downloadPrefs.notifications,
		});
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
				payload.state === "PAUSED" ||
				payload.state === "VERIFYING" ||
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
			this.#syncService();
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
		setNativeSpeedLimit(downloadPrefs.speedLimitBytesPerSec);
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
		this.#pausedIds.clear();
		this.#thumbnailCache.clear();
		this.#globalPaused = false;
		this.#running = 0;
		this.#syncService(true);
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
		mediaCategory,
	}: {
		albumId: number | null;
		contentId: number;
		sourceUrl: string;
		isVideo: boolean;
		mimeType: string;
		index: number;
		mediaCategory?: string;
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
		const resolvedCategory =
			mediaCategory ??
			(albumId !== null && albumId > 0
				? "album"
				: mediaKindForMime(mimeType));
		const item = createQueuedDownloadItem({
			id,
			displayName,
			mimeType,
			albumId,
			contentId,
			mediaKind: mediaKindForMime(mimeType),
		});
		this.#pendingSources.set(id, {
			url: sourceUrl,
			isVideo,
			mediaCategory: resolvedCategory,
		});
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
		mediaCategory?: string;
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
			mediaCategory:
				opts.mediaCategory ?? (opts.albumId > 0 ? "album" : undefined),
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
			mediaCategory: "audio",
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
		this.#pausedIds.delete(id);
		this.#pendingSources.delete(id);
		cleanupNativePartialFile(id);
		if (wasActive) {
			void invoke("album_media_cancel_download", { taskId: id }).catch(
				() => {},
			);
			notifySafely(id, "CANCELLED", 0, null);
		}
		this.#setLiveMeta(id, null);
		this.#patch(id, {
			state: "CANCELLED",
			errorReason: null,
			pauseReason: null,
			partialFileRef: null,
			partialSha256: null,
			resumeMode: null,
			updatedAt: Date.now(),
		});
		this.#syncService(true);
		void this.#persist();
	}

	pause(id: string): boolean {
		const item = this.items.find((it) => it.id === id);
		if (!item) return false;
		if (item.state === "PAUSED" || item.state === "PAUSING") return true;
		const timer = this.#retryTimers.get(id);
		if (timer) {
			clearTimeout(timer);
			this.#retryTimers.delete(id);
		}
		if (
			item.state === "QUEUED" ||
			item.state === "RETRY_WAIT" ||
			item.state === "WAITING_FOR_NETWORK"
		) {
			this.#pausedIds.add(id);
			this.#setLiveMeta(id, null);
			this.#patch(id, {
				state: "PAUSED",
				pauseReason: "user",
				updatedAt: Date.now(),
			});
			notifySafely(id, "PAUSED", item.downloadedBytes, item.totalBytes);
			this.#syncService(true);
			void this.#persist();
			return true;
		}
		if (ACTIVE_STATES.has(item.state)) {
			this.#pausedIds.add(id);
			this.#patch(id, {
				state: "PAUSING",
				pauseReason: "user",
				updatedAt: Date.now(),
			});
			void invoke("album_media_pause_download", { taskId: id }).catch(
				() => {},
			);
			this.#syncService(true);
			return true;
		}
		return false;
	}

	resume(id: string): boolean {
		const item = this.items.find((it) => it.id === id);
		if (!item) return false;
		if (
			item.state !== "PAUSED" &&
			item.state !== "WAITING_FOR_NETWORK" &&
			item.state !== "FAILED"
		) {
			return false;
		}
		if (!this.#pendingSources.has(id)) {
			this.#patch(id, {
				needsSourceRefresh: true,
				errorReason: "reopen-album-to-retry",
				updatedAt: Date.now(),
			});
			void this.#persist();
			return false;
		}
		this.#globalPaused = false;
		this.#pausedIds.delete(id);
		this.#cancelledIds.delete(id);
		this.#setLiveMeta(id, null);
		this.#patch(id, {
			state: "QUEUED",
			pauseReason: null,
			errorReason: null,
			needsSourceRefresh: false,
			updatedAt: Date.now(),
		});
		this.#syncService(true);
		void this.#persist();
		this.#pump();
		return true;
	}

	pauseAll(): number {
		this.#globalPaused = true;
		let count = 0;
		for (const item of this.items) {
			if (
				item.state === "QUEUED" ||
				item.state === "RETRY_WAIT" ||
				item.state === "WAITING_FOR_NETWORK" ||
				ACTIVE_STATES.has(item.state)
			) {
				if (this.pause(item.id)) count += 1;
			}
		}
		this.#syncService(true);
		return count;
	}

	resumeAll(): number {
		this.#globalPaused = false;
		let count = 0;
		for (const item of this.items) {
			if (
				(item.state === "PAUSED" ||
					item.state === "WAITING_FOR_NETWORK") &&
				this.#pendingSources.has(item.id)
			) {
				if (this.resume(item.id)) count += 1;
			}
		}
		this.#syncService(true);
		return count;
	}

	cancelAll(): number {
		let count = 0;
		for (const item of [...this.items]) {
			if (item.state !== "COMPLETED" && item.state !== "CANCELLED") {
				this.cancel(item.id);
				count += 1;
			}
		}
		this.#globalPaused = false;
		this.#syncService(true);
		return count;
	}

	setPriority(id: string, priority: DownloadPriority): void {
		const item = this.items.find((it) => it.id === id);
		if (!item || item.state === "COMPLETED" || item.state === "CANCELLED") {
			return;
		}
		this.#patch(id, { priority, updatedAt: Date.now() });
		void this.#persist();
	}

	cycleJobPriority(id: string): void {
		const item = this.items.find((it) => it.id === id);
		if (!item) return;
		this.setPriority(id, cyclePriority(item.priority));
	}

	setSpeedLimit(bytesPerSecond: number): void {
		downloadPrefs.setSpeedLimitBytesPerSec(bytesPerSecond);
		setNativeSpeedLimit(downloadPrefs.speedLimitBytesPerSec);
	}

	retry(id: string): boolean {
		return this.resume(id);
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
		if (this.#globalPaused) return;
		const max = downloadPrefs.concurrency;
		while (this.#running < max) {
			const eligible = this.items.filter(
				(it) =>
					it.state === "QUEUED" &&
					this.#pendingSources.has(it.id) &&
					!this.#pausedIds.has(it.id) &&
					!this.#cancelledIds.has(it.id),
			);
			const next = pickNextScheduledJob(eligible);
			if (!next) break;
			void this.#runOne(next.id);
		}
		this.#syncService();
	}

	async #runOne(id: string): Promise<void> {
		const profileId = this.#profileId;
		const source = this.#pendingSources.get(id);
		const epoch = this.#epoch;
		if (
			!profileId ||
			!source ||
			this.#cancelledIds.has(id) ||
			this.#pausedIds.has(id)
		) {
			return;
		}

		this.#running += 1;
		this.#patch(id, {
			state: "CONNECTING" satisfies DownloadState,
			updatedAt: Date.now(),
		});
		this.#syncService(true);
		try {
			if (downloadPrefs.wifiOnly) {
				try {
					const net = await invoke<NetworkStatusWire>(
						"security_get_network_status",
					);
					if (
						net.available === false ||
						net.metered === true ||
						net.transport === "cellular"
					) {
						this.#patch(id, {
							state: "WAITING_FOR_NETWORK",
							pauseReason: "network",
							errorReason: "wifi-required",
							updatedAt: Date.now(),
						});
						notifySafely(id, "WAITING_FOR_NETWORK", 0, null);
						void this.#persist();
						return;
					}
				} catch {
					// If connectivity probe is unsupported on host, proceed safely.
				}
			}
			if (
				epoch !== this.#epoch ||
				this.#cancelledIds.has(id) ||
				this.#pausedIds.has(id)
			) {
				return;
			}
			const item = this.items.find((it) => it.id === id);
			if (!item) return;

			this.#ensureProgressListener();
			const resumeFromPart =
				item.downloadedBytes > 0 && Boolean(item.partialFileRef);
			const saved = await invoke<SavedMediaResponse>(
				"album_media_save_to_device",
				{
					profileId,
					url: source.url,
					displayName: item.displayName,
					mimeType: item.mimeType,
					isVideo: source.isVideo,
					taskId: id,
					mediaCategory: source.mediaCategory,
					resumeFromPart,
					expectedTotalBytes:
						item.expectedTotalBytes ?? item.totalBytes ?? null,
					expectedRepresentation:
						item.representationValidator ?? null,
					expectedPartialSha256: item.partialSha256 ?? null,
				},
			);
			if (epoch !== this.#epoch || this.#cancelledIds.has(id)) return;

			this.#setLiveMeta(id, null);
			const now = Date.now();
			if (saved.outcome === "paused") {
				this.#pausedIds.add(id);
				this.#patch(id, {
					state: "PAUSED",
					downloadedBytes: saved.pausedBytes ?? saved.sizeBytes,
					totalBytes: saved.totalBytes ?? item.totalBytes,
					expectedTotalBytes:
						saved.totalBytes ?? item.expectedTotalBytes ?? null,
					supportsRange: Boolean(saved.supportsRange),
					representationValidator:
						saved.representationValidator ?? null,
					partialSha256: saved.partialSha256 ?? null,
					resumeMode:
						saved.resumeMode ?? "restart-no-strong-validator",
					partialFileRef: id,
					pauseReason: "user",
					updatedAt: now,
				});
				notifySafely(
					id,
					"PAUSED",
					saved.pausedBytes ?? saved.sizeBytes,
					saved.totalBytes ?? item.totalBytes ?? null,
				);
				void this.#persist();
				return;
			}

			this.#pendingSources.delete(id);
			this.#pausedIds.delete(id);
			this.#patch(id, {
				state: "COMPLETED",
				displayName: saved.displayName,
				downloadedBytes: saved.sizeBytes,
				totalBytes: saved.sizeBytes,
				expectedTotalBytes: saved.sizeBytes,
				supportsRange: Boolean(saved.supportsRange),
				representationValidator: saved.representationValidator ?? null,
				partialSha256: null,
				resumeMode: saved.resumeMode ?? "fresh",
				partialFileRef: null,
				pauseReason: null,
				needsSourceRefresh: false,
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
			this.#syncService(true);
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
					version: 2,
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
