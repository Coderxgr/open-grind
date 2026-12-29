import { beforeEach, describe, expect, it, vi } from "vitest";

const { invokeMock } = vi.hoisted(() => ({
	invokeMock: vi.fn((cmd: string, args?: Record<string, unknown>) => {
		if (cmd === "browse_presets_load") {
			return Promise.resolve({
				version: 1,
				profileId:
					typeof args?.profileId === "string" ? args.profileId : "1",
				presets: [],
			});
		}
		if (cmd === "browse_presets_save") {
			return Promise.resolve(args?.record);
		}
		return Promise.resolve(null);
	}),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));

import { defaultFilters } from "#lib/model/browse/grid/filters.ts";
import {
	filterPresetsStore,
	sanitizePresetName,
} from "./filter-presets.svelte.ts";

describe("F14 filter-presets", () => {
	beforeEach(async () => {
		invokeMock.mockClear();
		filterPresetsStore.clearForAccountSwitch();
		await filterPresetsStore.load("101");
	});

	it("rejects empty or oversized preset names", () => {
		expect(sanitizePresetName("   ")).toBeNull();
		expect(sanitizePresetName("a".repeat(81))).toBeNull();
		expect(sanitizePresetName("Daily Browse")).toBe("Daily Browse");
	});

	it("creates, duplicates independently, updates, applies, and deletes safely", async () => {
		const base = await filterPresetsStore.createPreset({
			name: "Daily",
			filters: { ...defaultFilters, isOnline: true },
		});
		expect(base).not.toBeNull();

		const copy = await filterPresetsStore.duplicatePreset(base!.id);
		expect(copy).not.toBeNull();
		expect(copy!.id).not.toBe(base!.id);
		expect(copy!.name).toBe("Daily Copy");

		await filterPresetsStore.updatePreset({
			id: copy!.id,
			filters: { ...defaultFilters, isFavorite: true, isOnline: false },
		});
		const reloadedBase = filterPresetsStore.presets.find(
			(p) => p.id === base!.id,
		);
		expect(reloadedBase?.filters.isOnline).toBe(true);
		expect(reloadedBase?.filters.isFavorite).toBe(false);

		const applied = vi.fn();
		expect(filterPresetsStore.applyPreset(copy!.id, applied)).toBe(true);
		expect(applied).toHaveBeenCalledTimes(1);
		expect(filterPresetsStore.activePresetId).toBe(copy!.id);

		await filterPresetsStore.deletePreset(copy!.id);
		expect(filterPresetsStore.activePresetId).toBeNull();
		expect(filterPresetsStore.presets).toHaveLength(1);
	});

	it("isolates presets on account switch", () => {
		filterPresetsStore.clearForAccountSwitch();
		expect(filterPresetsStore.presets).toHaveLength(0);
		expect(filterPresetsStore.activePresetId).toBeNull();
	});
});
