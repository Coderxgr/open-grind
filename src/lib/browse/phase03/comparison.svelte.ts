import { registerAccountCache } from "#lib/api/account-caches.ts";
import { onPanicActivated } from "#lib/security/security.svelte.ts";
import type { RenderedGridProfile } from "#lib/grid/grid.ts";

export const MIN_COMPARISON_PROFILES = 2;
export const MAX_COMPARISON_PROFILES = 3;

export type ComparisonSnapshot = {
	id: number;
	displayName: string | null;
	age: number | null;
	distance: number | null;
	mediaHash: string | null;
	onlineUntil: number | null;
	isFavorite: boolean;
	isVisiting: boolean;
	hadRecentChat: boolean;
	rightNow: RenderedGridProfile["rightNow"];
};

export type ComparisonAddResult = "added" | "duplicate" | "limit-reached";

/**
 * Purely in-memory temporary profile comparison (2-3 profiles max).
 * - Zero additional network requests
 * - Zero persistence or export
 * - Cleared on account switch, App Lock, Panic Mode, or profile block
 */
class ProfileComparisonStore {
	profiles = $state<ComparisonSnapshot[]>([]);
	open = $state(false);

	constructor() {
		registerAccountCache({ reset: () => this.clear() });
		onPanicActivated(() => this.clear());
	}

	get count(): number {
		return this.profiles.length;
	}

	get canOpen(): boolean {
		return this.profiles.length >= MIN_COMPARISON_PROFILES;
	}

	has(profileId: number): boolean {
		return this.profiles.some((p) => p.id === profileId);
	}

	addFromGridProfile(profile: RenderedGridProfile): ComparisonAddResult {
		if (this.has(profile.id)) return "duplicate";
		if (this.profiles.length >= MAX_COMPARISON_PROFILES) {
			return "limit-reached";
		}
		this.profiles = [
			...this.profiles,
			{
				id: profile.id,
				displayName: profile.displayName ?? null,
				age: profile.age ?? null,
				distance: profile.distance ?? null,
				mediaHash: profile.profilePhotosHashes?.[0] ?? null,
				onlineUntil: profile.onlineUntil ?? null,
				isFavorite: profile.isFavorite,
				isVisiting: profile.isVisiting,
				hadRecentChat: profile.hasChattedInLast24Hrs,
				rightNow: profile.rightNow,
			},
		];
		return "added";
	}

	remove(profileId: number): void {
		this.profiles = this.profiles.filter((p) => p.id !== profileId);
		if (this.profiles.length < MIN_COMPARISON_PROFILES) {
			this.open = false;
		}
	}

	clear(): void {
		this.profiles = [];
		this.open = false;
	}
}

export const comparisonStore = new ProfileComparisonStore();
