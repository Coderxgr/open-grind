import { SvelteSet } from "svelte/reactivity";

import {
	accountEpoch,
	isAccountEpochCurrent,
	registerAccountCache,
} from "#lib/api/account-caches.ts";
import { blockUser } from "#lib/api/browse/blocks.ts";
import {
	addFavoriteUser,
	removeFavoriteUser,
} from "#lib/api/users/favorites.ts";
import { gridState } from "#lib/grid/grid-state.svelte.ts";
import { comparisonStore } from "./comparison.svelte.ts";
import { favoriteFoldersStore } from "./favorite-folders.svelte.ts";

export type QuickActionKind = "favorite" | "unfavorite" | "block";

export type QuickActionOutcome =
	| { ok: true }
	| { ok: false; code: "busy" | "account-changed" | "failed" };

/**
 * Single-flight profile action coordinator keyed by profile identity.
 * Prevents duplicate taps, conflicting favorite/unfavorite/block races,
 * and cross-account stale response mutations.
 */
class QuickProfileActionsStore {
	readonly inFlight = new SvelteSet<number>();

	constructor() {
		registerAccountCache({ reset: () => this.inFlight.clear() });
	}

	isBusy(profileId: number): boolean {
		return this.inFlight.has(profileId);
	}

	async setFavorite({
		profileId,
		favorite,
	}: {
		profileId: number;
		favorite: boolean;
	}): Promise<QuickActionOutcome> {
		if (this.inFlight.has(profileId)) return { ok: false, code: "busy" };
		const epoch = accountEpoch();
		this.inFlight.add(profileId);
		try {
			if (favorite) {
				await addFavoriteUser({ profileId });
			} else {
				await removeFavoriteUser({ profileId });
			}
			if (!isAccountEpochCurrent(epoch)) {
				return { ok: false, code: "account-changed" };
			}
			gridState.setFavorite({ profileId, isFavorite: favorite });
			if (!favorite) {
				await favoriteFoldersStore.removeProfileMemberships(profileId);
			}
			return { ok: true };
		} catch {
			return { ok: false, code: "failed" };
		} finally {
			if (isAccountEpochCurrent(epoch)) this.inFlight.delete(profileId);
		}
	}

	async block({
		profileId,
	}: {
		profileId: number;
	}): Promise<QuickActionOutcome> {
		if (this.inFlight.has(profileId)) return { ok: false, code: "busy" };
		const epoch = accountEpoch();
		this.inFlight.add(profileId);
		try {
			await blockUser({ profileId });
			if (!isAccountEpochCurrent(epoch)) {
				return { ok: false, code: "account-changed" };
			}
			gridState.removeProfile(profileId);
			await favoriteFoldersStore.removeProfileMemberships(profileId);
			comparisonStore.remove(profileId);
			return { ok: true };
		} catch {
			return { ok: false, code: "failed" };
		} finally {
			if (isAccountEpochCurrent(epoch)) this.inFlight.delete(profileId);
		}
	}
}

export const quickActionsStore = new QuickProfileActionsStore();
