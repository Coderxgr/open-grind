import { describe, expect, it } from "vitest";

import {
	CANONICAL_NAV_TABS,
	generateAllTabPermutations,
	isValidTabPermutation,
	moveTab,
	repairTabOrder,
} from "./navigation.ts";

describe("F23 navigation order", () => {
	it("validates all 120 permutations of the 5 canonical tabs", () => {
		const perms = generateAllTabPermutations();
		expect(perms).toHaveLength(120);
		for (const perm of perms) {
			expect(isValidTabPermutation(perm)).toBe(true);
			expect(repairTabOrder(perm)).toEqual(perm);
		}
	});

	it("repairs duplicates, missing tabs, unknown IDs, and corrupted values deterministically", () => {
		expect(repairTabOrder(null)).toEqual([...CANONICAL_NAV_TABS]);
		expect(repairTabOrder(["inbox", "inbox", "bogus", "browse"])).toEqual([
			"inbox",
			"browse",
			"rightNow",
			"interest",
			"me",
		]);
		expect(isValidTabPermutation(["inbox", "inbox", "browse"])).toBe(false);
	});

	it("moves tabs up and down within bounds", () => {
		expect(moveTab(CANONICAL_NAV_TABS, "browse", "up")).toEqual([
			...CANONICAL_NAV_TABS,
		]);
		expect(moveTab(CANONICAL_NAV_TABS, "me", "down")).toEqual([
			...CANONICAL_NAV_TABS,
		]);
		expect(moveTab(CANONICAL_NAV_TABS, "inbox", "up")).toEqual([
			"browse",
			"rightNow",
			"inbox",
			"interest",
			"me",
		]);
	});
});
