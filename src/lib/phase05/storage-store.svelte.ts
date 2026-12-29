import { registerAccountCache } from "#lib/api/account-caches.ts";
import {
	type CacheCleanupResult,
	clearDisposableCache,
	type DeviceStorageStats,
	type DisposableCacheCategory,
	fetchDeviceStorage,
	fetchStorageOverview,
	type StorageOverview,
} from "./storage.ts";

class StorageManagerStore {
	overview = $state<StorageOverview | null>(null);
	device = $state<DeviceStorageStats>({ supported: false });
	hasLoaded = $state(false);
	refreshing = $state(false);
	clearing = $state(false);
	lastUpdated = $state<number | null>(null);

	#generation = 0;
	#inFlight: Promise<void> | null = null;

	constructor() {
		registerAccountCache({ reset: () => this.reset() });
	}

	/**
	 * Refreshes device storage and cache statistics while retaining previously
	 * valid values on screen. Deduplicates concurrent non-forced refreshes and
	 * discards stale async responses via generation tracking.
	 */
	refresh({ force = false }: { force?: boolean } = {}): Promise<void> {
		if (!force && this.#inFlight) {
			return this.#inFlight;
		}
		const generation = ++this.#generation;
		this.refreshing = true;
		const run = (async () => {
			try {
				const [ov, dev] = await Promise.all([
					fetchStorageOverview().catch(() => null),
					fetchDeviceStorage(),
				]);
				if (generation !== this.#generation) return;
				if (ov !== null) {
					this.overview = ov;
				}
				if (dev.supported || !this.hasLoaded) {
					this.device = dev;
				}
				this.hasLoaded = true;
				this.lastUpdated = Date.now();
			} finally {
				if (generation === this.#generation) {
					this.refreshing = false;
					this.#inFlight = null;
				}
			}
		})();
		this.#inFlight = run;
		return run;
	}

	/**
	 * Clears a disposable cache category and forces a fresh storage overview so
	 * stale in-flight scans cannot overwrite post-cleanup numbers.
	 */
	async clearCategory(
		category: DisposableCacheCategory,
	): Promise<CacheCleanupResult> {
		this.clearing = true;
		try {
			const result = await clearDisposableCache(category);
			await this.refresh({ force: true });
			return result;
		} finally {
			this.clearing = false;
		}
	}

	reset(): void {
		this.#generation += 1;
		this.#inFlight = null;
		this.overview = null;
		this.device = { supported: false };
		this.hasLoaded = false;
		this.refreshing = false;
		this.clearing = false;
		this.lastUpdated = null;
	}
}

export const storageManagerStore = new StorageManagerStore();
