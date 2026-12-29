import { beforeEach, describe, expect, it, vi } from "vitest";

const { invokeMock } = vi.hoisted(() => ({
	invokeMock: vi.fn((cmd: string, args?: Record<string, unknown>) => {
		if (cmd === "browse_favorite_folders_load") {
			return Promise.resolve({
				version: 1,
				profileId:
					typeof args?.profileId === "string" ? args.profileId : "1",
				folders: [],
				memberships: {},
			});
		}
		if (cmd === "browse_favorite_folders_save") {
			return Promise.resolve(args?.record);
		}
		return Promise.resolve(null);
	}),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));

import {
	favoriteFoldersStore,
	FOLDER_ALL,
	FOLDER_UNFILED,
	normalizeFolderName,
} from "./favorite-folders.svelte.ts";

describe("F15 favorite-folders", () => {
	beforeEach(async () => {
		invokeMock.mockClear();
		favoriteFoldersStore.clearForAccountSwitch();
		await favoriteFoldersStore.load("202");
	});

	it("rejects reserved and blank folder names", () => {
		expect(normalizeFolderName("All")).toBeNull();
		expect(normalizeFolderName("unfiled")).toBeNull();
		expect(normalizeFolderName("   ")).toBeNull();
		expect(normalizeFolderName("Friends")).toBe("Friends");
	});

	it("supports multi-folder memberships, rename preserving links, and safe delete", async () => {
		const f1 = await favoriteFoldersStore.createFolder("Friends");
		const f2 = await favoriteFoldersStore.createFolder("Local");
		expect(f1).not.toBeNull();
		expect(f2).not.toBeNull();
		// Duplicate case-insensitive name rejected
		expect(await favoriteFoldersStore.createFolder("friends")).toBeNull();

		await favoriteFoldersStore.setMemberships({
			profileId: 9001,
			folderIds: [f1!.id, f2!.id],
		});
		expect(favoriteFoldersStore.foldersForProfile(9001)).toEqual([
			f1!.id,
			f2!.id,
		]);

		// Rename preserves membership by stable ID
		expect(await favoriteFoldersStore.renameFolder(f1!.id, "Close")).toBe(
			true,
		);
		expect(favoriteFoldersStore.foldersForProfile(9001)).toContain(f1!.id);

		// Filtering checks
		favoriteFoldersStore.activeFilter = FOLDER_UNFILED;
		expect(favoriteFoldersStore.matchesFilter(9001)).toBe(false);
		expect(favoriteFoldersStore.matchesFilter(9002)).toBe(true);

		favoriteFoldersStore.activeFilter = f1!.id;
		expect(favoriteFoldersStore.matchesFilter(9001)).toBe(true);

		// Delete folder removes only that folder & its membership, keeping f2
		await favoriteFoldersStore.deleteFolder(f1!.id);
		expect(favoriteFoldersStore.activeFilter).toBe(FOLDER_ALL);
		expect(favoriteFoldersStore.foldersForProfile(9001)).toEqual([f2!.id]);

		// Authoritative unfavorite/block removal
		await favoriteFoldersStore.removeProfileMemberships(9001);
		expect(favoriteFoldersStore.foldersForProfile(9001)).toEqual([]);
	});
});
