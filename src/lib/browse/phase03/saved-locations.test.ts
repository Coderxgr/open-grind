import { beforeEach, describe, expect, it, vi } from "vitest";

const { invokeMock } = vi.hoisted(() => ({
	invokeMock: vi.fn((cmd: string, args?: Record<string, unknown>) => {
		if (cmd === "browse_saved_locations_load") {
			return Promise.resolve({
				version: 1,
				profileId:
					typeof args?.profileId === "string" ? args.profileId : "1",
				locations: [],
			});
		}
		if (cmd === "browse_saved_locations_save") {
			return Promise.resolve(args?.record);
		}
		return Promise.resolve(null);
	}),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));

import { encodeGeohash } from "#lib/model/geohash.ts";
import {
	enforceRecentLimit,
	formatCoordinates,
	isValidCoordinatePair,
	matchesActiveLocation,
	MAX_RECENT_LOCATIONS,
	normalizeCoordKey,
	type SavedLocation,
	savedLocationsStore,
} from "./saved-locations.svelte.ts";

describe("Saved locations & Location Switcher store", () => {
	beforeEach(async () => {
		invokeMock.mockClear();
		savedLocationsStore.clearForAccountSwitch();
		await savedLocationsStore.load("303");
	});

	it("validates coordinate ranges and formats readable coordinates", () => {
		expect(isValidCoordinatePair(null, null)).toBe(true);
		expect(isValidCoordinatePair(28.6139, 77.209)).toBe(true);
		expect(isValidCoordinatePair(-90, -180)).toBe(true);
		expect(isValidCoordinatePair(90, 180)).toBe(true);
		expect(isValidCoordinatePair(91, 0)).toBe(false);
		expect(isValidCoordinatePair(0, -181)).toBe(false);
		expect(isValidCoordinatePair(Number.NaN, 0)).toBe(false);
		expect(isValidCoordinatePair(Number.POSITIVE_INFINITY, 0)).toBe(false);
		expect(isValidCoordinatePair(10, null)).toBe(false);

		expect(formatCoordinates(26.8357, 75.8289)).toBe(
			"26.8357° N, 75.8289° E",
		);
		expect(formatCoordinates(-33.8688, -151.2093)).toBe(
			"33.8688° S, 151.2093° W",
		);
		expect(normalizeCoordKey(26.83571, 75.82891)).toBe(
			normalizeCoordKey(26.83574, 75.82894),
		);
	});

	it("adds, renames (Unicode), resets name, favourites, reorders, deletes, and isolates accounts", async () => {
		const ghA = encodeGeohash({ lat: 28.6139, lon: 77.209 });
		const ghB = encodeGeohash({ lat: 28.7041, lon: 77.1025 });
		const a = await savedLocationsStore.addLocation({
			label: "Home",
			geohash: ghA,
			lat: 28.6139,
			lon: 77.209,
		});
		const b = await savedLocationsStore.addLocation({
			label: "Work",
			geohash: ghB,
			lat: 28.7041,
			lon: 77.1025,
		});
		expect(a).not.toBeNull();
		expect(b).not.toBeNull();

		// Invalid coordinates rejected
		expect(
			await savedLocationsStore.addLocation({
				label: "Bad",
				geohash: ghA,
				lat: 120,
				lon: 0,
			}),
		).toBeNull();

		// Toggle favourite moves item into favorites list and removes from recents
		expect(await savedLocationsStore.toggleFavorite(a!.id)).toBe(true);
		expect(savedLocationsStore.favorites).toHaveLength(1);
		expect(savedLocationsStore.recents).toHaveLength(1);

		// Re-selecting matching coordinates preserves custom name and favourite status
		const deduped = await savedLocationsStore.recordRecent({
			geohash: ghA,
			lat: 28.6139,
			lon: 77.209,
		});
		expect(deduped?.id).toBe(a!.id);
		expect(deduped?.label).toBe("Home");
		expect(deduped?.isFavorite).toBe(true);
		expect(savedLocationsStore.locations).toHaveLength(2);

		// Active match check
		expect(matchesActiveLocation(deduped!, ghA)).toBe(true);
		expect(matchesActiveLocation(deduped!, ghB)).toBe(false);

		// Rename with Unicode & reject blank
		expect(await savedLocationsStore.renameLocation(a!.id, "   ")).toBe(
			false,
		);
		expect(
			await savedLocationsStore.renameLocation(a!.id, "मेरा घर 🏠"),
		).toBe(true);
		expect(
			savedLocationsStore.locations.find((l) => l.id === a!.id)?.label,
		).toBe("मेरा घर 🏠");

		// Reset name to default coordinate label
		expect(await savedLocationsStore.resetLocationName(a!.id)).toBe(true);
		expect(
			savedLocationsStore.locations.find((l) => l.id === a!.id)?.label,
		).toBe("28.6139° N, 77.2090° E");

		await savedLocationsStore.moveLocation(b!.id, "up");
		expect(savedLocationsStore.locations[0]?.id).toBe(b!.id);

		await savedLocationsStore.deleteLocation(b!.id);
		expect(savedLocationsStore.locations).toHaveLength(1);

		savedLocationsStore.clearForAccountSwitch();
		expect(savedLocationsStore.locations).toHaveLength(0);
	});

	it("keeps all favourites when enforcing the 50-recent limit", () => {
		const favs: SavedLocation[] = [0, 1, 2].map((i) => ({
			id: `fav-${i}`,
			label: `Fav ${i}`,
			geohash: encodeGeohash({ lat: 10 + i, lon: 10 }),
			lat: 10 + i,
			lon: 10,
			order: i,
			createdAt: 100 + i,
			isFavorite: true,
			lastUsedAt: 100 + i,
			updatedAt: 100 + i,
		}));
		const recents: SavedLocation[] = Array.from({ length: 65 }, (_, i) => ({
			id: `rec-${i}`,
			label: `Rec ${i}`,
			geohash: encodeGeohash({ lat: 20 + i * 0.1, lon: 70 }),
			lat: 20 + i * 0.1,
			lon: 70,
			order: 10 + i,
			createdAt: 1000 + i,
			isFavorite: false,
			lastUsedAt: 1000 + i,
			updatedAt: 1000 + i,
		}));

		const trimmed = enforceRecentLimit(
			[...favs, ...recents],
			MAX_RECENT_LOCATIONS,
		);
		expect(trimmed.filter((l) => l.isFavorite)).toHaveLength(3);
		expect(trimmed.filter((l) => !l.isFavorite)).toHaveLength(
			MAX_RECENT_LOCATIONS,
		);
		// Oldest recents (0..14) evicted; newest (64) kept
		expect(trimmed.some((l) => l.id === "rec-0")).toBe(false);
		expect(trimmed.some((l) => l.id === "rec-64")).toBe(true);
	});

	it("hydrates legacy v1 saved locations without new fields", async () => {
		const gh = encodeGeohash({ lat: 19.076, lon: 72.8777 });
		invokeMock.mockResolvedValueOnce({
			version: 1,
			profileId: "404",
			locations: [
				{
					id: "old-1",
					label: "Legacy Spot",
					geohash: gh,
					lat: 19.076,
					lon: 72.8777,
					order: 0,
					createdAt: 1700000000000,
				},
			],
		});
		await savedLocationsStore.load("404");
		expect(savedLocationsStore.locations).toHaveLength(1);
		expect(savedLocationsStore.locations[0]?.isFavorite).toBe(false);
		expect(savedLocationsStore.locations[0]?.lastUsedAt).toBe(
			1700000000000,
		);
	});
});
