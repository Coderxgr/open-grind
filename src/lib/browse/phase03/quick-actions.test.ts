import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	addFav: vi.fn<() => Promise<void>>(() => Promise.resolve()),
	remFav: vi.fn<() => Promise<void>>(() => Promise.resolve()),
	block: vi.fn<() => Promise<void>>(() => Promise.resolve()),
	setFav: vi.fn(),
	removeProfile: vi.fn(),
	removeMemberships: vi.fn<() => Promise<void>>(() => Promise.resolve()),
	compareRemove: vi.fn(),
}));

vi.mock("#lib/api/users/favorites.ts", () => ({
	addFavoriteUser: mocks.addFav,
	removeFavoriteUser: mocks.remFav,
}));
vi.mock("#lib/api/browse/blocks.ts", () => ({ blockUser: mocks.block }));
vi.mock("#lib/grid/grid-state.svelte.ts", () => ({
	gridState: {
		setFavorite: mocks.setFav,
		removeProfile: mocks.removeProfile,
	},
}));
vi.mock("./favorite-folders.svelte.ts", () => ({
	favoriteFoldersStore: { removeProfileMemberships: mocks.removeMemberships },
}));
vi.mock("./comparison.svelte.ts", () => ({
	comparisonStore: { remove: mocks.compareRemove },
}));

import { clearAccountCaches } from "#lib/api/account-caches.ts";
import { quickActionsStore } from "./quick-actions.svelte.ts";

describe("F16 quick-actions", () => {
	beforeEach(() => {
		clearAccountCaches();
		vi.clearAllMocks();
	});

	it("prevents duplicate concurrent requests via single-flight guard", async () => {
		let resolveFirst!: () => void;
		mocks.addFav.mockImplementationOnce(
			() =>
				new Promise<void>((resolve) => {
					resolveFirst = resolve;
				}),
		);
		const first = quickActionsStore.setFavorite({
			profileId: 42,
			favorite: true,
		});
		const duplicate = await quickActionsStore.setFavorite({
			profileId: 42,
			favorite: true,
		});
		expect(duplicate).toEqual({ ok: false, code: "busy" });
		expect(mocks.addFav).toHaveBeenCalledTimes(1);
		resolveFirst();
		expect(await first).toEqual({ ok: true });
		expect(mocks.setFav).toHaveBeenCalledWith({
			profileId: 42,
			isFavorite: true,
		});
	});

	it("reconciles folders and comparison after confirmed block", async () => {
		const res = await quickActionsStore.block({ profileId: 77 });
		expect(res).toEqual({ ok: true });
		expect(mocks.removeProfile).toHaveBeenCalledWith(77);
		expect(mocks.removeMemberships).toHaveBeenCalledWith(77);
		expect(mocks.compareRemove).toHaveBeenCalledWith(77);
	});
});
