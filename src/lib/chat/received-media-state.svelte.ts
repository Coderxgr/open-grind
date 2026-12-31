import { SvelteMap, SvelteSet } from "svelte/reactivity";

import {
	accountEpoch,
	isAccountEpochCurrent,
	registerAccountCache,
} from "#lib/api/account-caches.ts";
import { ApiError } from "#lib/api/api-error.ts";
import { getAlbumContent } from "#lib/api/messaging/albums.ts";
import {
	getImagesSharedWithMe,
	getSharedAlbumsFromPartner,
	type ReceivedSharedAlbum,
} from "#lib/api/messaging/received-media.ts";
import { onProfileBlocked } from "#lib/chat/block-invalidation.ts";
import {
	extractReceivedPhotosFromMessages,
	extractReceivedVideosFromMessages,
	extractSharedAlbumsFromMessages,
	type ReceivedMediaSort,
	type ReceivedPhotoItem,
	type ReceivedVideoItem,
	sortByTimestamp,
} from "#lib/chat/received-media-extract.ts";
import {
	evaluateAlbumSlideEligibility,
	remainingEligibleSlides,
} from "#lib/downloads/album-download-helpers.ts";
import { albumDownloadsStore } from "#lib/downloads/album-downloads.svelte.ts";
import { enqueueUnifiedMediaDownload } from "#lib/downloads/media-download-contract.ts";
import type { ApiResponseMessage } from "#lib/model/messaging/messages.ts";

export {
	extractReceivedPhotosFromMessages,
	extractReceivedVideosFromMessages,
	extractSharedAlbumsFromMessages,
	type ReceivedMediaSort,
	type ReceivedPhotoItem,
	type ReceivedVideoItem,
};

export type ReceivedMediaTab = "photos" | "videos" | "albums";
export type TabLoadState =
	| "idle"
	| "loading"
	| "refreshing"
	| "paginating"
	| "ready"
	| "error"
	| "auth-error"
	| "unavailable";

export interface BatchDownloadSummary {
	queued: number;
	skipped: number;
	failed: number;
	restricted: number;
	cancelled: number;
}

export interface BatchPreviewInfo {
	category: ReceivedMediaTab;
	scope: "selected" | "all-loaded";
	eligibleCount: number;
	duplicateCount: number;
	unknownSizeCount: number;
	knownBytes: number;
	isPartialList: boolean;
}

function isAuthError(error: unknown): boolean {
	return (
		error instanceof ApiError &&
		(error.response?.status === 401 || error.response?.status === 403)
	);
}

export class ReceivedMediaState {
	activeTab = $state<ReceivedMediaTab>("photos");
	sortOrder = $state<ReceivedMediaSort>("newest");
	selectionMode = $state(false);

	photosRaw = $state<ReceivedPhotoItem[]>([]);
	videosRaw = $state<ReceivedVideoItem[]>([]);
	albumsRaw = $state<ReceivedSharedAlbum[]>([]);

	photosState = $state<TabLoadState>("idle");
	videosState = $state<TabLoadState>("idle");
	albumsState = $state<TabLoadState>("idle");

	photosUsedFallback = $state(false);
	photosComplete = $state(false);
	albumsUsedFallback = $state(false);
	errorMessage = $state<string | null>(null);
	submitting = $state(false);

	selectedPhotos = new SvelteSet<string>();
	selectedVideos = new SvelteSet<string>();
	selectedAlbums = new SvelteSet<number>();

	readonly photos = $derived(sortByTimestamp(this.photosRaw, this.sortOrder));
	readonly videos = $derived(sortByTimestamp(this.videosRaw, this.sortOrder));
	readonly albums = $derived(
		[...this.albumsRaw].sort((a, b) =>
			this.sortOrder === "newest"
				? b.albumId - a.albumId
				: a.albumId - b.albumId,
		),
	);

	readonly selectedCount = $derived(
		this.activeTab === "photos"
			? this.selectedPhotos.size
			: this.activeTab === "videos"
				? this.selectedVideos.size
				: this.selectedAlbums.size,
	);

	readonly ourProfileId: number;
	readonly partnerProfileId: number;
	readonly conversationId: string;

	#generation = 0;
	#accountEpoch = accountEpoch();
	#getMessages: () => readonly ApiResponseMessage[];
	#loadOneHistoryPage: () => Promise<void>;
	#hasMoreHistory: () => boolean;
	#unregisterAccountCache: () => void;
	#unsubscribeBlocked: () => void;
	#destroyed = false;

	constructor({
		ourProfileId,
		partnerProfileId,
		conversationId,
		getMessages,
		loadOneHistoryPage,
		hasMoreHistory,
	}: {
		ourProfileId: number;
		partnerProfileId: number;
		conversationId: string;
		getMessages: () => readonly ApiResponseMessage[];
		loadOneHistoryPage: () => Promise<void>;
		hasMoreHistory: () => boolean;
	}) {
		this.ourProfileId = ourProfileId;
		this.partnerProfileId = partnerProfileId;
		this.conversationId = conversationId;
		this.#getMessages = getMessages;
		this.#loadOneHistoryPage = loadOneHistoryPage;
		this.#hasMoreHistory = hasMoreHistory;

		this.#unregisterAccountCache = registerAccountCache({
			reset: () => this.clearAll(),
		});
		this.#unsubscribeBlocked = onProfileBlocked((profileId) => {
			if (profileId === this.partnerProfileId) {
				this.clearAll();
				this.photosState = "unavailable";
				this.videosState = "unavailable";
				this.albumsState = "unavailable";
			}
		});
	}

	destroy(): void {
		if (this.#destroyed) return;
		this.#destroyed = true;
		this.#generation += 1;
		this.#unsubscribeBlocked();
		this.#unregisterAccountCache();
	}

	clearAll(): void {
		this.#generation += 1;
		this.photosRaw = [];
		this.videosRaw = [];
		this.albumsRaw = [];
		this.selectedPhotos.clear();
		this.selectedVideos.clear();
		this.selectedAlbums.clear();
		this.selectionMode = false;
		this.photosState = "idle";
		this.videosState = "idle";
		this.albumsState = "idle";
		this.photosComplete = false;
		this.photosUsedFallback = false;
		this.albumsUsedFallback = false;
		this.errorMessage = null;
	}

	#isCurrent(gen: number): boolean {
		return (
			!this.#destroyed &&
			gen === this.#generation &&
			isAccountEpochCurrent(this.#accountEpoch)
		);
	}

	get hasMoreHistory(): boolean {
		return this.#hasMoreHistory();
	}

	setTab(tab: ReceivedMediaTab): void {
		this.activeTab = tab;
		if (tab === "photos" && this.photosState === "idle") {
			void this.loadPhotos();
		} else if (tab === "videos" && this.videosState === "idle") {
			this.refreshVideosFromLoaded();
		} else if (tab === "albums" && this.albumsState === "idle") {
			void this.loadAlbums();
		}
	}

	toggleSort(): void {
		this.sortOrder = this.sortOrder === "newest" ? "oldest" : "newest";
	}

	toggleSelectionMode(): void {
		this.selectionMode = !this.selectionMode;
		if (!this.selectionMode) this.clearActiveSelection();
	}

	clearActiveSelection(): void {
		if (this.activeTab === "photos") this.selectedPhotos.clear();
		else if (this.activeTab === "videos") this.selectedVideos.clear();
		else this.selectedAlbums.clear();
	}

	toggleItem(id: string | number): void {
		if (this.activeTab === "photos" && typeof id === "string") {
			const item = this.photosRaw.find((p) => p.id === id);
			if (!item?.eligible) return;
			if (this.selectedPhotos.has(id)) this.selectedPhotos.delete(id);
			else this.selectedPhotos.add(id);
		} else if (this.activeTab === "videos" && typeof id === "string") {
			const item = this.videosRaw.find((v) => v.id === id);
			if (!item?.eligible) return;
			if (this.selectedVideos.has(id)) this.selectedVideos.delete(id);
			else this.selectedVideos.add(id);
		} else if (this.activeTab === "albums" && typeof id === "number") {
			const album = this.albumsRaw.find((a) => a.albumId === id);
			if (!album?.albumViewable) return;
			if (this.selectedAlbums.has(id)) this.selectedAlbums.delete(id);
			else this.selectedAlbums.add(id);
		}
	}

	selectAllEligible(): void {
		if (this.activeTab === "photos") {
			for (const p of this.photosRaw) {
				if (p.eligible) this.selectedPhotos.add(p.id);
			}
		} else if (this.activeTab === "videos") {
			for (const v of this.videosRaw) {
				if (v.eligible) this.selectedVideos.add(v.id);
			}
		} else {
			for (const a of this.albumsRaw) {
				if (a.albumViewable) this.selectedAlbums.add(a.albumId);
			}
		}
	}

	async loadPhotos({ refresh = false } = {}): Promise<void> {
		if (
			this.photosState === "loading" ||
			this.photosState === "refreshing"
		) {
			return;
		}
		const gen = this.#generation;
		this.errorMessage = null;
		this.photosState =
			refresh && this.photosRaw.length > 0 ? "refreshing" : "loading";
		try {
			const shared = await getImagesSharedWithMe(this.conversationId);
			if (!this.#isCurrent(gen)) return;
			const historyMap = new SvelteMap(
				extractReceivedPhotosFromMessages(
					this.#getMessages(),
					this.partnerProfileId,
				).map((p) => [p.mediaId, p]),
			);
			const seen = new SvelteSet<number>();
			const next: ReceivedPhotoItem[] = [];
			for (const img of shared) {
				if (seen.has(img.mediaId)) continue;
				seen.add(img.mediaId);
				const known = historyMap.get(img.mediaId);
				next.push({
					id: `photo:${img.mediaId}`,
					mediaId: img.mediaId,
					url: img.url,
					width: known?.width ?? null,
					height: known?.height ?? null,
					timestamp: img.createdTs ?? known?.timestamp ?? 0,
					takenOnGrindr: img.takenOnGrindr,
					eligible: true,
					source: "api",
				});
			}
			this.photosRaw = next;
			this.photosUsedFallback = false;
			this.photosComplete = true;
			this.photosState = "ready";
			this.#pruneInvalidSelections();
		} catch (error) {
			if (!this.#isCurrent(gen)) return;
			if (isAuthError(error)) {
				this.photosRaw = [];
				this.selectedPhotos.clear();
				this.photosState = "auth-error";
				return;
			}
			const fallback = extractReceivedPhotosFromMessages(
				this.#getMessages(),
				this.partnerProfileId,
			);
			this.photosRaw = fallback;
			this.photosUsedFallback = true;
			this.photosComplete = !this.#hasMoreHistory();
			this.photosState =
				fallback.length > 0 || !refresh ? "ready" : "error";
			this.errorMessage =
				error instanceof Error ? error.message : "load-failed";
			this.#pruneInvalidSelections();
		}
	}

	refreshVideosFromLoaded(): void {
		this.videosRaw = extractReceivedVideosFromMessages(
			this.#getMessages(),
			this.partnerProfileId,
		);
		this.videosState = "ready";
		this.#pruneInvalidSelections();
	}

	async loadAlbums({ refresh = false } = {}): Promise<void> {
		if (
			this.albumsState === "loading" ||
			this.albumsState === "refreshing"
		) {
			return;
		}
		const gen = this.#generation;
		this.albumsState =
			refresh && this.albumsRaw.length > 0 ? "refreshing" : "loading";
		try {
			const feed = await getSharedAlbumsFromPartner(
				this.partnerProfileId,
			);
			if (!this.#isCurrent(gen)) return;
			this.albumsRaw = feed;
			this.albumsUsedFallback = false;
			this.albumsState = "ready";
			this.#pruneInvalidSelections();
		} catch (error) {
			if (!this.#isCurrent(gen)) return;
			if (isAuthError(error)) {
				this.albumsRaw = [];
				this.selectedAlbums.clear();
				this.albumsState = "auth-error";
				return;
			}
			this.albumsRaw = extractSharedAlbumsFromMessages(
				this.#getMessages(),
				this.partnerProfileId,
			);
			this.albumsUsedFallback = true;
			this.albumsState = "ready";
			this.#pruneInvalidSelections();
		}
	}

	async loadOneMoreHistoryPage(): Promise<void> {
		if (!this.#hasMoreHistory()) return;
		const gen = this.#generation;
		if (this.activeTab === "photos") this.photosState = "paginating";
		if (this.activeTab === "videos") this.videosState = "paginating";
		try {
			await this.#loadOneHistoryPage();
			if (!this.#isCurrent(gen)) return;
			if (this.photosUsedFallback || this.photosState === "paginating") {
				this.photosRaw = extractReceivedPhotosFromMessages(
					this.#getMessages(),
					this.partnerProfileId,
				);
				this.photosComplete = !this.#hasMoreHistory();
				this.photosState = "ready";
			}
			this.videosRaw = extractReceivedVideosFromMessages(
				this.#getMessages(),
				this.partnerProfileId,
			);
			this.videosState = "ready";
			if (this.albumsUsedFallback) {
				this.albumsRaw = extractSharedAlbumsFromMessages(
					this.#getMessages(),
					this.partnerProfileId,
				);
			}
			this.#pruneInvalidSelections();
		} catch {
			if (!this.#isCurrent(gen)) return;
			if (this.activeTab === "photos") this.photosState = "error";
			if (this.activeTab === "videos") this.videosState = "error";
		}
	}

	markAlbumUnavailable(albumId: number): void {
		this.albumsRaw = this.albumsRaw.map((a) =>
			a.albumId === albumId ? { ...a, albumViewable: false } : a,
		);
		this.selectedAlbums.delete(albumId);
	}

	#pruneInvalidSelections(): void {
		const validPhotos = new SvelteSet(
			this.photosRaw.filter((p) => p.eligible).map((p) => p.id),
		);
		for (const id of [...this.selectedPhotos])
			if (!validPhotos.has(id)) this.selectedPhotos.delete(id);
		const validVideos = new SvelteSet(
			this.videosRaw.filter((v) => v.eligible).map((v) => v.id),
		);
		for (const id of [...this.selectedVideos])
			if (!validVideos.has(id)) this.selectedVideos.delete(id);
		const validAlbums = new SvelteSet(
			this.albumsRaw.filter((a) => a.albumViewable).map((a) => a.albumId),
		);
		for (const id of [...this.selectedAlbums])
			if (!validAlbums.has(id)) this.selectedAlbums.delete(id);
	}

	previewBatch(scope: "selected" | "all-loaded"): BatchPreviewInfo {
		if (this.activeTab === "photos" || this.activeTab === "videos") {
			const isPhotos = this.activeTab === "photos";
			const list = isPhotos
				? scope === "selected"
					? this.photos.filter((p) => this.selectedPhotos.has(p.id))
					: this.photos.filter((p) => p.eligible)
				: scope === "selected"
					? this.videos.filter((v) => this.selectedVideos.has(v.id))
					: this.videos.filter((v) => v.eligible);
			const existing = albumDownloadsStore.existingContentIdsForAlbum(0);
			let duplicateCount = 0;
			let eligibleCount = 0;
			for (const item of list) {
				if (existing.has(item.mediaId)) duplicateCount += 1;
				else eligibleCount += 1;
			}
			return {
				category: this.activeTab,
				scope,
				eligibleCount,
				duplicateCount,
				unknownSizeCount: eligibleCount,
				knownBytes: 0,
				isPartialList: isPhotos
					? !this.photosComplete
					: this.#hasMoreHistory(),
			};
		}
		const albums =
			scope === "selected"
				? this.albums.filter((a) => this.selectedAlbums.has(a.albumId))
				: this.albums.filter((a) => a.albumViewable);
		return {
			category: "albums",
			scope,
			eligibleCount: albums.length,
			duplicateCount: 0,
			unknownSizeCount: albums.length,
			knownBytes: 0,
			isPartialList: false,
		};
	}

	async downloadBatch(
		scope: "selected" | "all-loaded",
	): Promise<BatchDownloadSummary> {
		if (this.submitting) {
			return {
				queued: 0,
				skipped: 0,
				failed: 0,
				restricted: 0,
				cancelled: 0,
			};
		}
		this.submitting = true;
		const gen = this.#generation;
		const summary: BatchDownloadSummary = {
			queued: 0,
			skipped: 0,
			failed: 0,
			restricted: 0,
			cancelled: 0,
		};
		try {
			const accountId = String(this.ourProfileId);
			await albumDownloadsStore.ensureLoaded(accountId);
			if (!this.#isCurrent(gen)) return summary;

			if (this.activeTab === "photos") {
				const list =
					scope === "selected"
						? this.photos.filter((p) =>
								this.selectedPhotos.has(p.id),
							)
						: this.photos;
				for (let i = 0; i < list.length; i += 1) {
					if (!this.#isCurrent(gen)) break;
					const item = list[i];
					if (!item?.eligible) {
						summary.restricted += 1;
						continue;
					}
					const res = await enqueueUnifiedMediaDownload({
						origin: "chat-image",
						explicitContentId: item.mediaId,
						albumId: 0,
						rawUrl: item.url,
						isVideoHint: false,
						index: i,
						accountProfileId: accountId,
					});
					if (res.status === "queued") summary.queued += 1;
					else if (res.status === "duplicate") summary.skipped += 1;
					else summary.restricted += 1;
				}
			} else if (this.activeTab === "videos") {
				const list =
					scope === "selected"
						? this.videos.filter((v) =>
								this.selectedVideos.has(v.id),
							)
						: this.videos;
				for (let i = 0; i < list.length; i += 1) {
					if (!this.#isCurrent(gen)) break;
					const item = list[i];
					if (!item?.eligible) {
						summary.restricted += 1;
						continue;
					}
					const res = await enqueueUnifiedMediaDownload({
						origin: "chat-video",
						explicitContentId: item.mediaId,
						albumId: 0,
						rawUrl: item.url,
						mimeTypeHint: item.contentType,
						isVideoHint: true,
						index: i,
						accountProfileId: accountId,
					});
					if (res.status === "queued") summary.queued += 1;
					else if (res.status === "duplicate") summary.skipped += 1;
					else summary.restricted += 1;
				}
			} else {
				const albums =
					scope === "selected"
						? this.albums.filter((a) =>
								this.selectedAlbums.has(a.albumId),
							)
						: this.albums.filter((a) => a.albumViewable);
				for (const album of albums) {
					if (!this.#isCurrent(gen)) break;
					try {
						const content = await getAlbumContent(album.albumId);
						if (!this.#isCurrent(gen)) break;
						if (!content.albumViewable) {
							this.markAlbumUnavailable(album.albumId);
							summary.restricted += 1;
							continue;
						}
						const slides = content.content.map((s) => ({
							...s,
							sourceUrl: s.url,
						}));
						const existingIds =
							albumDownloadsStore.existingContentIdsForAlbum(
								album.albumId,
							);
						const eligibleCount = remainingEligibleSlides({
							slides,
							albumViewable: content.albumViewable,
							ourAlbum: false,
							existingContentIds: existingIds,
						}).length;
						if (eligibleCount === 0) {
							summary.skipped += slides.filter(
								(s) =>
									evaluateAlbumSlideEligibility({
										slide: s,
										albumViewable: content.albumViewable,
										ourAlbum: false,
									}).eligible,
							).length;
							continue;
						}
						const res = await albumDownloadsStore.enqueueRemaining({
							profileId: accountId,
							albumId: album.albumId,
							slides,
							albumViewable: content.albumViewable,
							ourAlbum: false,
						});
						summary.queued += res.queued;
						summary.skipped += res.skipped;
						summary.failed += res.failed;
					} catch (error) {
						if (isAuthError(error)) {
							this.markAlbumUnavailable(album.albumId);
							summary.restricted += 1;
						} else {
							summary.failed += 1;
						}
					}
				}
			}
			this.selectionMode = false;
			this.clearActiveSelection();
			return summary;
		} finally {
			this.submitting = false;
		}
	}
}
