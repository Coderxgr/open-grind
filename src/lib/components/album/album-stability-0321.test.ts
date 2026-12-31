// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("#lib/platform/link-opener.ts", () => ({ openExternalLink: vi.fn() }));
vi.mock("$app/state", () => ({
	page: { url: new URL("https://app.opengrind.org/settings/account") },
}));

import {
	type AlbumSlide,
	createAlbumSlideSizer,
	openAlbumLightbox,
} from "#lib/components/album/album-lightbox.ts";
import { runningOn } from "#lib/test/platform.ts";
import AccountSettingsPage from "../../../routes/(protected)/(navbar)/settings/(subpage)/account/+page.svelte";

function makeSlide(
	contentId: number,
	overrides: Partial<AlbumSlide> = {},
): AlbumSlide {
	return {
		contentId,
		contentType: "image/jpeg",
		coverUrl: `https://cdn.example.com/${contentId}-cover.jpg`,
		statusId: 1,
		thumbUrl: `https://cdn.example.com/${contentId}-thumb.jpg`,
		url: `https://cdn.example.com/${contentId}.jpg`,
		processing: false,
		rejectionId: null,
		...overrides,
	};
}

beforeEach(() => {
	runningOn("windows");
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

describe("OPEN-GRIND-DEMO-ACCOUNT-UI-FIX-032.1", () => {
	it("renders Email, Password, and Delete account with consistent rounded flex rows and destructive Delete text", () => {
		render(AccountSettingsPage);

		for (const label of ["Email", "Password", "Delete account"]) {
			const button = screen.getByRole("button", { name: label });
			expect(button.className).toContain("rounded-2xl");
			expect(button.className).toContain("border");
			expect(button.className).toContain("flex");
			expect(button.className).toContain("flex-nowrap");
			expect(button.className).toContain("items-center");
			expect(button.className).toContain("w-full");
			expect(button.querySelector("svg")).not.toBeNull();
		}

		const deleteBtn = screen.getByRole("button", {
			name: "Delete account",
		});
		expect(deleteBtn.className).toContain("text-destructive");

		const emailBtn = screen.getByRole("button", { name: "Email" });
		expect(emailBtn.className).not.toContain("text-destructive");
	});

	it("safely rejects invalid, zero, negative, and NaN dimensions in createAlbumSlideSizer", async () => {
		const controller = new AbortController();
		const measure = vi
			.fn()
			.mockResolvedValueOnce({ width: Number.NaN, height: 100 })
			.mockResolvedValueOnce({ width: -10, height: 200 })
			.mockResolvedValueOnce({ width: 800, height: 1200 });

		const slides = [makeSlide(1), makeSlide(2), makeSlide(3)];
		const items = slides.map((s) => ({ src: s.url }));
		const sizer = createAlbumSlideSizer({
			slides,
			items,
			signal: controller.signal,
			measure,
		});

		expect(await sizer.ensureSize(0)).toBeNull();
		expect(await sizer.ensureSize(1)).toBeNull();
		expect(await sizer.ensureSize(2)).toEqual({ width: 800, height: 1200 });
		expect(await sizer.ensureSize(99)).toBeNull();

		controller.abort();
		expect(await sizer.ensureSize(2)).toBeNull();
	});

	it("rejects empty album collections safely without opening a broken viewer", async () => {
		const controller = new AbortController();
		await expect(
			openAlbumLightbox({
				albumId: 999,
				slides: [],
				signal: controller.signal,
				onClosed: vi.fn(),
			}),
		).rejects.toThrow("This album item is no longer available.");
	});
});
