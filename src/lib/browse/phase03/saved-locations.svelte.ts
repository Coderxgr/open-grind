import { invoke } from "@tauri-apps/api/core";
import { untrack } from "svelte";
import z from "zod";

import { registerAccountCache } from "#lib/api/account-caches.ts";
import { decodeGeohash, geohashSchema } from "#lib/model/geohash.ts";

export const SAVED_LOCATIONS_SCHEMA_VERSION = 1;
export const MAX_SAVED_LOCATIONS = 200;
export const MAX_RECENT_LOCATIONS = 50;
export const MAX_LOCATION_LABEL_LEN = 80;

export function isValidCoordinatePair(
	lat: number | null,
	lon: number | null,
): boolean {
	if (lat === null && lon === null) return true;
	if (lat === null || lon === null) return false;
	return (
		Number.isFinite(lat) &&
		Number.isFinite(lon) &&
		lat >= -90 &&
		lat <= 90 &&
		lon >= -180 &&
		lon <= 180
	);
}

/**
 * Formats coordinates as readable degrees with cardinal direction,
 * e.g. `26.8357° N, 75.8289° E`.
 */
export function formatCoordinates(lat: number, lon: number): string {
	const latDir = lat >= 0 ? "N" : "S";
	const lonDir = lon >= 0 ? "E" : "W";
	return `${Math.abs(lat).toFixed(4)}° ${latDir}, ${Math.abs(lon).toFixed(4)}° ${lonDir}`;
}

/**
 * Normalizes coordinates to 4 decimal places (~11 m) for duplicate detection.
 */
export function normalizeCoordKey(lat: number, lon: number): string {
	const nLat = Math.abs(lat) < 0.00005 ? 0 : lat;
	const nLon = Math.abs(lon) < 0.00005 ? 0 : lon;
	return `${nLat.toFixed(4)},${nLon.toFixed(4)}`;
}

export function locationCoordinates(loc: {
	lat: number | null;
	lon: number | null;
	geohash: string;
}): { lat: number; lon: number } {
	if (
		loc.lat !== null &&
		loc.lon !== null &&
		isValidCoordinatePair(loc.lat, loc.lon)
	) {
		return { lat: loc.lat, lon: loc.lon };
	}
	return decodeGeohash(loc.geohash);
}

export function matchesActiveLocation(
	loc: { lat: number | null; lon: number | null; geohash: string },
	activeGeohash: string | null | undefined,
): boolean {
	if (!activeGeohash) return false;
	if (loc.geohash === activeGeohash) return true;
	try {
		const a = locationCoordinates(loc);
		const b = decodeGeohash(activeGeohash);
		return (
			normalizeCoordKey(a.lat, a.lon) === normalizeCoordKey(b.lat, b.lon)
		);
	} catch {
		return false;
	}
}

export const savedLocationSchema = z
	.object({
		id: z.string().min(1).max(128),
		label: z.string().trim().min(1).max(MAX_LOCATION_LABEL_LEN),
		geohash: geohashSchema,
		lat: z.number().nullable(),
		lon: z.number().nullable(),
		order: z.number(),
		createdAt: z.number(),
		isFavorite: z.boolean().default(false),
		lastUsedAt: z.number().default(0),
		updatedAt: z.number().default(0),
	})
	.refine((loc) => isValidCoordinatePair(loc.lat, loc.lon), {
		message: "invalid-coordinates",
	});

export const savedLocationsRecordSchema = z.object({
	version: z.literal(SAVED_LOCATIONS_SCHEMA_VERSION),
	profileId: z.string(),
	locations: z.array(savedLocationSchema).max(MAX_SAVED_LOCATIONS),
});

export type SavedLocation = z.infer<typeof savedLocationSchema>;

/**
 * Retains ALL favourites and keeps at most `maxRecent` newest non-favourite entries.
 */
export function enforceRecentLimit(
	locations: readonly SavedLocation[],
	maxRecent = MAX_RECENT_LOCATIONS,
): SavedLocation[] {
	const favorites = locations.filter((l) => l.isFavorite);
	const recents = locations
		.filter((l) => !l.isFavorite)
		.sort(
			(a, b) =>
				(b.lastUsedAt || b.createdAt) - (a.lastUsedAt || a.createdAt),
		)
		.slice(0, Math.max(0, maxRecent));
	return [...favorites, ...recents].map((loc, order) => ({ ...loc, order }));
}

function normalizeLoaded(locations: SavedLocation[]): SavedLocation[] {
	return locations.map((loc) => ({
		...loc,
		lastUsedAt: loc.lastUsedAt || loc.createdAt,
		updatedAt: loc.updatedAt || loc.createdAt,
	}));
}

/**
 * Account-scoped Saved Places & Recent Locations store.
 * - Excluded from backups by default (`places: false`).
 * - Never logs precise coordinates.
 * - Never evicts favourite places when enforcing the recent history limit.
 * - Never activates or switches browsing location silently on delete.
 */
class SavedLocationsStore {
	locations = $state<SavedLocation[]>([]);
	loaded = $state(false);
	#profileId = $state<string | null>(null);
	#epoch = 0;

	readonly favorites = $derived(
		[...this.locations]
			.filter((l) => l.isFavorite)
			.sort(
				(a, b) =>
					(b.lastUsedAt || b.updatedAt || b.createdAt) -
					(a.lastUsedAt || a.updatedAt || a.createdAt),
			),
	);

	readonly recents = $derived(
		[...this.locations]
			.filter((l) => !l.isFavorite)
			.sort(
				(a, b) =>
					(b.lastUsedAt || b.createdAt) -
					(a.lastUsedAt || a.createdAt),
			),
	);

	constructor() {
		registerAccountCache({ reset: () => this.clearForAccountSwitch() });
	}

	async load(profileId: string): Promise<void> {
		const id = String(profileId);
		untrack(() => {
			if (this.#profileId !== id) {
				this.#profileId = id;
				this.locations = [];
				this.loaded = false;
			}
		});
		const epoch = ++this.#epoch;
		try {
			const raw = await invoke("browse_saved_locations_load", {
				profileId: id,
			});
			if (epoch !== this.#epoch || this.#profileId !== id) return;
			const parsed = savedLocationsRecordSchema.safeParse(raw);
			this.locations = parsed.success
				? normalizeLoaded(parsed.data.locations)
				: [];
			this.loaded = true;
		} catch {
			if (epoch !== this.#epoch) return;
			this.locations = [];
			this.loaded = true;
		}
	}

	findDuplicate(
		geohash: string,
		lat: number | null,
		lon: number | null,
	): SavedLocation | undefined {
		const coordKey =
			lat !== null && lon !== null && isValidCoordinatePair(lat, lon)
				? normalizeCoordKey(lat, lon)
				: null;
		return this.locations.find((existing) => {
			if (existing.geohash === geohash) return true;
			if (!coordKey) return false;
			const c = locationCoordinates(existing);
			return normalizeCoordKey(c.lat, c.lon) === coordKey;
		});
	}

	async addLocation({
		label,
		geohash,
		lat = null,
		lon = null,
		isFavorite = false,
	}: {
		label: string;
		geohash: string;
		lat?: number | null;
		lon?: number | null;
		isFavorite?: boolean;
	}): Promise<SavedLocation | null> {
		const cleanLabel = label.trim();
		const ghParsed = geohashSchema.safeParse(geohash.trim().toLowerCase());
		if (
			!cleanLabel ||
			cleanLabel.length > MAX_LOCATION_LABEL_LEN ||
			!ghParsed.success ||
			!isValidCoordinatePair(lat, lon) ||
			!this.#profileId
		) {
			return null;
		}
		const now = Date.now();
		const existing = this.findDuplicate(ghParsed.data, lat, lon);
		if (existing) {
			const updated: SavedLocation = {
				...existing,
				isFavorite: existing.isFavorite || isFavorite,
				lastUsedAt: now,
				updatedAt: now,
			};
			this.locations = enforceRecentLimit(
				this.locations.map((l) => (l.id === existing.id ? updated : l)),
			);
			await this.#persist();
			return updated;
		}
		const resolved =
			lat !== null && lon !== null
				? { lat, lon }
				: decodeGeohash(ghParsed.data);
		const item: SavedLocation = {
			id: `loc-${crypto.randomUUID()}`,
			label: cleanLabel,
			geohash: ghParsed.data,
			lat: resolved.lat,
			lon: resolved.lon,
			order: this.locations.length,
			createdAt: now,
			isFavorite,
			lastUsedAt: now,
			updatedAt: now,
		};
		this.locations = enforceRecentLimit([...this.locations, item]);
		await this.#persist();
		return item;
	}

	/**
	 * Records a manually selected location in recent history.
	 * Preserves custom names and favourite status when coordinates already exist.
	 */
	async recordRecent({
		geohash,
		lat,
		lon,
		label,
	}: {
		geohash: string;
		lat: number;
		lon: number;
		label?: string;
	}): Promise<SavedLocation | null> {
		if (!isValidCoordinatePair(lat, lon) || !this.#profileId) return null;
		const ghParsed = geohashSchema.safeParse(geohash.trim().toLowerCase());
		if (!ghParsed.success) return null;
		const now = Date.now();
		const existing = this.findDuplicate(ghParsed.data, lat, lon);
		if (existing) {
			const updated: SavedLocation = {
				...existing,
				lastUsedAt: now,
				updatedAt: now,
			};
			this.locations = enforceRecentLimit(
				this.locations.map((l) => (l.id === existing.id ? updated : l)),
			);
			await this.#persist();
			return updated;
		}
		const defaultLabel =
			label?.trim().slice(0, MAX_LOCATION_LABEL_LEN) ||
			formatCoordinates(lat, lon);
		return this.addLocation({
			label: defaultLabel,
			geohash: ghParsed.data,
			lat,
			lon,
			isFavorite: false,
		});
	}

	async toggleFavorite(id: string): Promise<boolean> {
		const index = this.locations.findIndex((l) => l.id === id);
		if (index === -1) return false;
		const current = this.locations[index]!;
		const nextFavorite = !current.isFavorite;
		const now = Date.now();
		const next = [...this.locations];
		next[index] = { ...current, isFavorite: nextFavorite, updatedAt: now };
		this.locations = enforceRecentLimit(next);
		await this.#persist();
		return nextFavorite;
	}

	async markUsed(id: string): Promise<void> {
		const index = this.locations.findIndex((l) => l.id === id);
		if (index === -1) return;
		const now = Date.now();
		const next = [...this.locations];
		next[index] = { ...next[index]!, lastUsedAt: now };
		this.locations = next;
		await this.#persist();
	}

	async renameLocation(id: string, label: string): Promise<boolean> {
		const cleanLabel = label.trim();
		if (!cleanLabel || cleanLabel.length > MAX_LOCATION_LABEL_LEN) {
			return false;
		}
		const index = this.locations.findIndex((l) => l.id === id);
		if (index === -1) return false;
		const next = [...this.locations];
		next[index] = {
			...next[index]!,
			label: cleanLabel,
			updatedAt: Date.now(),
		};
		this.locations = next;
		await this.#persist();
		return true;
	}

	async resetLocationName(id: string): Promise<boolean> {
		const loc = this.locations.find((l) => l.id === id);
		if (!loc) return false;
		const coords = locationCoordinates(loc);
		return this.renameLocation(
			id,
			formatCoordinates(coords.lat, coords.lon),
		);
	}

	async moveLocation(id: string, direction: "up" | "down"): Promise<void> {
		const index = this.locations.findIndex((l) => l.id === id);
		if (index === -1) return;
		const target = direction === "up" ? index - 1 : index + 1;
		if (target < 0 || target >= this.locations.length) return;
		const next = [...this.locations];
		const [item] = next.splice(index, 1);
		next.splice(target, 0, item!);
		this.locations = next.map((loc, order) => ({ ...loc, order }));
		await this.#persist();
	}

	async deleteLocation(id: string): Promise<void> {
		this.locations = this.locations
			.filter((l) => l.id !== id)
			.map((loc, order) => ({ ...loc, order }));
		await this.#persist();
	}

	clearForAccountSwitch(): void {
		this.#epoch += 1;
		this.#profileId = null;
		this.locations = [];
		this.loaded = false;
	}

	async #persist(): Promise<void> {
		const profileId = this.#profileId;
		if (!profileId) return;
		const epoch = this.#epoch;
		const saved = await invoke("browse_saved_locations_save", {
			profileId,
			record: {
				version: SAVED_LOCATIONS_SCHEMA_VERSION,
				profileId,
				locations: this.locations,
			},
		});
		const parsed = savedLocationsRecordSchema.safeParse(saved);
		if (
			parsed.success &&
			this.#profileId === profileId &&
			this.#epoch === epoch
		) {
			this.locations = normalizeLoaded(parsed.data.locations);
		}
	}
}

export const savedLocationsStore = new SavedLocationsStore();
