import { beforeEach, describe, expect, it } from "vitest";

import {
	DEVELOPER_MODE_STORAGE_KEY,
	developerModeStore,
} from "./developer-mode.svelte.ts";

describe("DeveloperModeStore (Task 036.1)", () => {
	beforeEach(() => {
		localStorage.clear();
		developerModeStore.resetForTests();
	});

	it("defaults to OFF on new public installations (DEV-0361-04)", () => {
		developerModeStore.load(false);
		expect(developerModeStore.enabled).toBe(false);
		expect(localStorage.getItem(DEVELOPER_MODE_STORAGE_KEY)).toBeNull();
	});

	it("honors explicit build default when no user preference is saved yet", () => {
		developerModeStore.load(true);
		expect(developerModeStore.enabled).toBe(true);
	});

	it("persists explicit user OFF choice even when build default is ON", () => {
		localStorage.setItem(DEVELOPER_MODE_STORAGE_KEY, "0");
		developerModeStore.load(true);
		expect(developerModeStore.enabled).toBe(false);
	});

	it("toggles reactively and survives restart/re-load (DEV-0361-05, 06, 08)", () => {
		developerModeStore.load(false);
		expect(developerModeStore.enabled).toBe(false);

		developerModeStore.setEnabled(true);
		expect(developerModeStore.enabled).toBe(true);
		expect(localStorage.getItem(DEVELOPER_MODE_STORAGE_KEY)).toBe("1");

		developerModeStore.resetForTests();
		developerModeStore.load(false);
		expect(developerModeStore.enabled).toBe(true);

		developerModeStore.setEnabled(false);
		expect(developerModeStore.enabled).toBe(false);
		expect(localStorage.getItem(DEVELOPER_MODE_STORAGE_KEY)).toBe("0");

		developerModeStore.resetForTests();
		developerModeStore.load(false);
		expect(developerModeStore.enabled).toBe(false);
	});

	it("migrates legacy developer mode preference keys safely (DEV-0361-09)", () => {
		localStorage.setItem("opengrind.developerMode.enabled", "1");
		developerModeStore.load(false);
		expect(developerModeStore.enabled).toBe(true);
		expect(localStorage.getItem(DEVELOPER_MODE_STORAGE_KEY)).toBe("1");
		expect(
			localStorage.getItem("opengrind.developerMode.enabled"),
		).toBeNull();

		localStorage.clear();
		developerModeStore.resetForTests();
		localStorage.setItem("opengrind.developer.enabled", "0");
		developerModeStore.load(true);
		expect(developerModeStore.enabled).toBe(false);
		expect(localStorage.getItem(DEVELOPER_MODE_STORAGE_KEY)).toBe("0");
		expect(localStorage.getItem("opengrind.developer.enabled")).toBeNull();
	});

	it("cleans corrupt legacy values without enabling Developer Mode", () => {
		localStorage.setItem("opengrind.developerMode.enabled", "corrupt");
		developerModeStore.load(false);
		expect(developerModeStore.enabled).toBe(false);
		expect(
			localStorage.getItem("opengrind.developerMode.enabled"),
		).toBeNull();
	});
});
