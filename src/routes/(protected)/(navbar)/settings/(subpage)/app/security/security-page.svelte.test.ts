// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.hoisted(() =>
	vi.fn().mockRejectedValue(new Error("stub")),
);

vi.mock("@tauri-apps/api/core", () => ({
	invoke: invokeMock,
	Channel: class {
		onmessage: ((value: unknown) => void) | null = null;
	},
}));

import SecurityPage from "./+page.svelte";

afterEach(() => {
	cleanup();
	invokeMock.mockClear();
});

describe("the inline Privacy & Security settings screen", () => {
	it("shows all F01–F05 controls inline without Discreet App Icon or Privacy Dashboard links", () => {
		render(SecurityPage);

		const headings = screen
			.getAllByRole("heading", { level: 2 })
			.map((h) => h.textContent.trim());
		expect(headings).toEqual([
			"Screenshot Protection",
			"Recent Apps Privacy",
			"Panic Mode",
			"Private Notifications",
			"App Lock",
		]);

		// Discreet App Icon and Privacy Dashboard moved to App Settings
		expect(screen.queryAllByRole("link")).toEqual([]);
		expect(
			screen.getByRole("listbox", { name: "Screenshot Protection" }),
		).toBeTruthy();
		expect(
			screen.getByRole("listbox", { name: "Private Notifications" }),
		).toBeTruthy();
		expect(
			screen.getByRole("listbox", { name: "Auto-Lock Timeout" }),
		).toBeTruthy();
		expect(
			screen.getByRole("button", { name: /Hide app now/i }),
		).toBeTruthy();
		expect(screen.getByRole("button", { name: /Set PIN/i })).toBeTruthy();
	});
});
