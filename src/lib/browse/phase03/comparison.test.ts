import { beforeEach, describe, expect, it } from "vitest";

import { clearAccountCaches } from "#lib/api/account-caches.ts";
import type { RenderedGridProfile } from "#lib/grid/grid.ts";
import { comparisonStore } from "./comparison.svelte.ts";

function makeProfile(id: number): RenderedGridProfile {
	return {
		type: "rendered",
		id,
		displayName: `User ${id}`,
		age: 25,
		distance: 500,
		profilePhotosHashes: null,
		unread: null,
		onlineUntil: null,
		seen: null,
		isFavorite: false,
		isVisiting: false,
		hasChattedInLast24Hrs: false,
		rightNow: "NOT_ACTIVE",
	};
}

describe("F17 comparison", () => {
	beforeEach(() => {
		comparisonStore.clear();
	});

	it("supports 2-3 unique profiles and blocks duplicates or a 4th profile", () => {
		expect(comparisonStore.addFromGridProfile(makeProfile(1))).toBe(
			"added",
		);
		expect(comparisonStore.canOpen).toBe(false);
		expect(comparisonStore.addFromGridProfile(makeProfile(1))).toBe(
			"duplicate",
		);
		expect(comparisonStore.addFromGridProfile(makeProfile(2))).toBe(
			"added",
		);
		expect(comparisonStore.canOpen).toBe(true);
		expect(comparisonStore.addFromGridProfile(makeProfile(3))).toBe(
			"added",
		);
		expect(comparisonStore.addFromGridProfile(makeProfile(4))).toBe(
			"limit-reached",
		);
		expect(comparisonStore.count).toBe(3);
	});

	it("closes automatically when fewer than 2 profiles remain and clears on account switch", () => {
		comparisonStore.addFromGridProfile(makeProfile(1));
		comparisonStore.addFromGridProfile(makeProfile(2));
		comparisonStore.open = true;
		comparisonStore.remove(2);
		expect(comparisonStore.open).toBe(false);

		clearAccountCaches();
		expect(comparisonStore.count).toBe(0);
	});
});
