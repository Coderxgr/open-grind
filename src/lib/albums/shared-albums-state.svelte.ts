import { SvelteSet } from "svelte/reactivity";

import {
	accountEpoch,
	accountScoped,
	isAccountEpochCurrent,
} from "#lib/api/account-caches.ts";
import { ApiError } from "#lib/api/api-error.ts";
import {
	getSharedAlbumsFeed,
	removeAlbumShare,
} from "#lib/api/messaging/albums.ts";
import { onProfileBlocked } from "#lib/chat/block-invalidation.ts";
import { forgetAlbumSlides } from "#lib/components/album/album-lightbox.ts";
import { now } from "#lib/util/clock.ts";
import { Generation } from "#lib/util/generation.ts";
import type { PressieSharedAlbum } from "#lib/model/messaging/albums.ts";

export type SharedAlbumsErrorKind =
	| "none"
	| "auth"
	| "unavailable"
	| "network"
	| "unknown";

const FRESH_TTL_MS = 60_000;

export function classifySharedAlbumsError(
	error: unknown,
): SharedAlbumsErrorKind {
	if (error === null || error === undefined) return "none";
	if (error instanceof ApiError) {
		const status = error.response?.status;
		if (status === 401 || status === 403) return "auth";
		if (status === 404 || status === 410 || status === 402)
			return "unavailable";
		if (
			error.kind === "Connect" ||
			error.kind === "NetworkBlocked" ||
			status === 0
		)
			return "network";
		return "unknown";
	}
	if (error instanceof TypeError) return "network";
	return "unknown";
}

export class SharedAlbumsState {
	activeInboxSection = $state<"messages" | "albums">("messages");
	albums = $state<PressieSharedAlbum[] | null>(null);
	error = $state<unknown>(null);
	errorKind = $state<SharedAlbumsErrorKind>("none");
	refreshing = $state(false);
	refreshFailed = $state(false);
	scrollY = $state(0);

	get loading(): boolean {
		return this.albums === null && this.error === null;
	}

	#fetchedAt = 0;
	#generation = new Generation();
	#accountEpoch = accountEpoch();
	#inFlight: { generation: number; done: Promise<void> } | null = null;
	#destroyed = false;
	#unsubscribeBlocked: () => void;

	constructor() {
		this.#unsubscribeBlocked = onProfileBlocked((profileId) => {
			this.forgetOwner(profileId);
		});
	}

	get #stale(): boolean {
		return now() - this.#fetchedAt >= FRESH_TTL_MS;
	}

	#isCurrent(generation: number): boolean {
		return (
			!this.#destroyed &&
			!this.#generation.isStale(generation) &&
			isAccountEpochCurrent(this.#accountEpoch)
		);
	}

	ensureLoaded(): void {
		if (this.#destroyed) return;
		if (this.albums === null || this.#stale) void this.#fetch();
	}

	refresh(): Promise<void> {
		if (this.#destroyed) return Promise.resolve();
		return this.#fetch();
	}

	markSeen(albumId: number): void {
		if (this.albums === null) return;
		this.albums = this.albums.map((album) =>
			album.albumId === albumId && album.hasUnseenContent
				? { ...album, hasUnseenContent: false }
				: album,
		);
	}

	markUnavailable(albumId: number): void {
		forgetAlbumSlides(albumId);
		if (this.albums === null) return;
		this.albums = this.albums.map((album) =>
			album.albumId === albumId
				? { ...album, albumViewable: false, hasUnseenContent: false }
				: album,
		);
	}

	forgetOwner(ownerProfileId: number): void {
		if (this.albums === null) return;
		const removed = this.albums.filter(
			(album) =>
				(album.ownerProfileId ?? album.profile?.profileId) ===
				ownerProfileId,
		);
		if (removed.length === 0) return;
		for (const album of removed) forgetAlbumSlides(album.albumId);
		this.albums = this.albums.filter(
			(album) =>
				(album.ownerProfileId ?? album.profile?.profileId) !==
				ownerProfileId,
		);
	}

	async remove(albumId: number): Promise<void> {
		if (this.#destroyed) return;
		const previous = this.albums;
		const generation = this.#generation.next();
		this.albums =
			previous?.filter((album) => album.albumId !== albumId) ?? null;
		try {
			await removeAlbumShare({ albumId });
			forgetAlbumSlides(albumId);
		} catch (error) {
			if (this.#isCurrent(generation)) {
				this.albums = previous;
			}
			throw error;
		}
	}

	destroy(): void {
		this.#destroyed = true;
		this.#generation.next();
		this.#unsubscribeBlocked();
		this.albums = null;
		this.error = null;
		this.errorKind = "none";
		this.refreshing = false;
		this.refreshFailed = false;
		this.scrollY = 0;
		this.#inFlight = null;
	}

	#fetch(): Promise<void> {
		if (this.#inFlight?.generation === this.#generation.current) {
			return this.#inFlight.done;
		}
		const generation = this.#generation.current;
		const done = this.#load(generation).finally(() => {
			if (this.#inFlight?.done === done) this.#inFlight = null;
		});
		this.#inFlight = { generation, done };
		return done;
	}

	async #load(generation: number): Promise<void> {
		if (this.albums !== null) {
			this.refreshing = true;
			this.refreshFailed = false;
		}
		try {
			const feed = await getSharedAlbumsFeed();
			if (!this.#isCurrent(generation)) return;
			const seen = new SvelteSet<number>();
			const deduped: PressieSharedAlbum[] = [];
			for (const album of feed) {
				if (seen.has(album.albumId)) continue;
				seen.add(album.albumId);
				deduped.push(album);
			}
			this.albums = deduped;
			this.error = null;
			this.errorKind = "none";
			this.refreshFailed = false;
			this.#fetchedAt = now();
		} catch (error) {
			if (!this.#isCurrent(generation)) return;
			const kind = classifySharedAlbumsError(error);
			if (kind === "auth") {
				this.albums = null;
				this.error = error;
				this.errorKind = kind;
				this.refreshFailed = false;
				return;
			}
			if (this.albums === null) {
				this.error = error;
				this.errorKind = kind;
			} else {
				this.refreshFailed = true;
			}
		} finally {
			if (this.#isCurrent(generation)) {
				this.refreshing = false;
			}
		}
	}
}

export const getSharedAlbumsState = accountScoped(
	() => new SharedAlbumsState(),
);
