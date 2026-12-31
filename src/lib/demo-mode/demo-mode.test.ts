import { beforeEach, describe, expect, it } from "vitest";

import { demoModeStore } from "./demo-mode.svelte.ts";

describe("Demo Mode isolation (DEMO-01..18)", () => {
	beforeEach(() => {
		localStorage.clear();
		demoModeStore.disable();
	});

	it("enables and resets synthetic profiles, conversations, phrases, and locations cleanly", () => {
		demoModeStore.enable();
		expect(demoModeStore.active).toBe(true);
		expect(demoModeStore.profiles.length).toBeGreaterThanOrEqual(6);
		expect(demoModeStore.phrases.length).toBe(5);
		expect(demoModeStore.locations.length).toBe(3);

		const beforeCount =
			demoModeStore.conversations[0]!.messages.length;
		expect(demoModeStore.sendLocalMessage("sample-p1", "Hello local!")).toBe(
			true,
		);
		expect(demoModeStore.conversations[0]!.messages.length).toBe(
			beforeCount + 1,
		);

		demoModeStore.toggleFavorite("sample-p2");
		expect(demoModeStore.favoriteIds).toContain("sample-p2");

		demoModeStore.updatePreview({
			gridColumns: "5",
			cardDensity: "compact",
			navStyle: "docked",
		});
		expect(demoModeStore.preview.gridColumns).toBe("5");

		// Exit wipes all temporary demo edits
		demoModeStore.disable();
		expect(demoModeStore.active).toBe(false);
		expect(demoModeStore.conversations[0]!.messages.length).toBe(
			beforeCount,
		);
		expect(demoModeStore.favoriteIds).not.toContain("sample-p2");
		expect(demoModeStore.preview.gridColumns).toBe("3");
		expect(localStorage.getItem("opengrind.demoMode.active.v1")).toBeNull();
	});

	it("ignores mutations when Demo Mode is inactive", () => {
		expect(demoModeStore.sendLocalMessage("sample-p1", "Should fail")).toBe(
			false,
		);
		demoModeStore.toggleFavorite("sample-p3");
		expect(demoModeStore.favoriteIds).not.toContain("sample-p3");
		demoModeStore.updatePreview({ gridColumns: "2" });
		expect(demoModeStore.preview.gridColumns).toBe("3");
	});
});
