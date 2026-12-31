import { SvelteSet } from "svelte/reactivity";

import {
	accountEpoch,
	isAccountEpochCurrent,
} from "#lib/api/account-caches.ts";
import {
	getAlbumShares,
	shareAlbum,
	unshareAlbum,
} from "#lib/api/messaging/albums.ts";
import { albumShares } from "#lib/chat/album-shares.svelte.ts";
import { Generation } from "#lib/util/generation.ts";
import type { AlbumExpirationType } from "#lib/model/messaging/albums.ts";

export class AlbumShareActions {
	#resolved = new SvelteSet<number>();
	#generation = new Generation();
	#epoch = accountEpoch();

	isResolved(albumId: number): boolean {
		return this.#resolved.has(albumId);
	}

	async load({ albumIds }: { albumIds: number[] }): Promise<void> {
		const generation = this.#generation.next();
		const capturedEpoch = this.#epoch;
		this.#resolved.clear();
		await Promise.all(
			albumIds.map(async (albumId) => {
				let profileIds: number[] = [];
				try {
					({ profileIds } = await getAlbumShares(albumId));
				} catch (err) {
					console.error(err);
				}
				if (
					this.#generation.isStale(generation) ||
					!isAccountEpochCurrent(capturedEpoch)
				) {
					return;
				}
				albumShares.record({ albumId, profileIds });
				this.#resolved.add(albumId);
			}),
		);
	}

	async update({
		albumId,
		profileId,
		shared,
		expirationType,
	}: {
		albumId: number;
		profileId: number;
		shared: boolean;
		expirationType?: AlbumExpirationType;
	}): Promise<void> {
		const wasShared =
			albumShares.isSharedWith({ albumId, profileId }) ?? false;
		albumShares.set({ albumId, profileId, shared });
		try {
			if (shared) {
				if (
					expirationType !== undefined &&
					expirationType !== "INDEFINITE"
				) {
					await shareAlbum({
						albumId,
						profileIds: [profileId],
						expirationType,
					});
				} else {
					await shareAlbum({ albumId, profileIds: [profileId] });
				}
			} else {
				await unshareAlbum({ albumId, profileIds: [profileId] });
			}
		} catch (err) {
			albumShares.set({ albumId, profileId, shared: wasShared });
			throw err;
		}
	}
}
