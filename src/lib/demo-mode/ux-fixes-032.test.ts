// @vitest-environment jsdom

import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const linkOpener = vi.hoisted(() => ({ openExternalLink: vi.fn() }));

const downloadContract = vi.hoisted(() => ({
	enqueueUnifiedMediaDownload: vi.fn(),
	stableMediaId: (url: string, explicit?: number) => {
		if (typeof explicit === "number") return explicit;
		let h = 2166136261;
		for (let i = 0; i < url.length; i += 1) {
			h ^= url.charCodeAt(i);
			h = Math.imul(h, 16777619);
		}
		return (h >>> 0) % 1_000_000_000;
	},
}));

vi.mock("#lib/platform/link-opener.ts", () => linkOpener);
vi.mock("#lib/api/current-session.ts", () => ({
	signedInProfileIdSnapshot: () => 858049792,
	signedInProfileId: () => Promise.resolve(858049792),
}));
vi.mock("#lib/downloads/media-download-contract.ts", () => downloadContract);
vi.mock("$app/state", () => ({
	page: { url: new URL("https://app.opengrind.org/settings/account") },
}));

import { clearAccountCaches } from "#lib/api/account-caches.ts";
import UserAvatar from "#lib/components/profile/UserAvatar.svelte";
import { demoAvatarForSeed } from "#lib/demo-mode/cartoon-avatars.ts";
import { demoModeStore } from "#lib/demo-mode/demo-mode.svelte.ts";
import { albumDownloadsStore } from "#lib/downloads/album-downloads.svelte.ts";
import {
	countRemainingViewerItems,
	enqueueRemainingViewerItems,
	type ViewerBatchItem,
} from "#lib/downloads/viewer-batch-helpers.ts";
import { runningOn } from "#lib/test/platform.ts";
import { profileMediaUrl } from "#lib/util/media.ts";
import AccountSettingsPage from "../../routes/(protected)/(navbar)/settings/(subpage)/account/+page.svelte";

function makeBatchItems(
	count: number,
	eligibleCount = count,
): ViewerBatchItem[] {
	return Array.from({ length: count }, (_, idx) => ({
		origin: "chat-image",
		albumId: 0,
		explicitContentId: 100 + idx,
		rawUrl: `https://cdn.example.com/photo-${idx}.jpg`,
		isVideoHint: false,
		index: idx,
		eligible: idx < eligibleCount,
	}));
}

beforeEach(() => {
	localStorage.clear();
	demoModeStore.disable();
	clearAccountCaches();
	albumDownloadsStore.items = [];
	vi.clearAllMocks();
	runningOn("windows");
});

afterEach(() => {
	cleanup();
	demoModeStore.disable();
	albumDownloadsStore.items = [];
});

describe("OPEN-GRIND-CONSOLIDATED-UX-FIXES-032: Avatar-only Demo Mode", () => {
	it("generates deterministic local SVG cartoon avatars without network URLs", () => {
		const a1 = demoAvatarForSeed("hash-alpha");
		const a2 = demoAvatarForSeed("hash-alpha");
		const b = demoAvatarForSeed("hash-beta");

		expect(a1).toBe(a2);
		expect(a1).not.toBe(b);
		expect(a1.startsWith("data:image/svg+xml;utf8,")).toBe(true);
		expect(a1).not.toContain("http://");
		expect(a1).not.toContain("https://");
	});

	it("replaces profile photo with illustrated avatar when active and restores when disabled", async () => {
		const { container } = render(UserAvatar, {
			props: { mediaHash: "deadbeef" },
		});
		expect(container.querySelector("img")?.src).toBe(
			profileMediaUrl({ mediaHash: "deadbeef", size: "thumb" }),
		);

		demoModeStore.enable();
		await waitFor(() =>
			expect(
				container.querySelector('[data-slot="demo-cartoon-avatar"]'),
			).not.toBeNull(),
		);
		expect(
			container
				.querySelector('[data-slot="demo-cartoon-avatar"]')
				?.getAttribute("src"),
		).toBe(demoAvatarForSeed("deadbeef"));

		demoModeStore.disable();
		await waitFor(() =>
			expect(
				container.querySelector('[data-slot="demo-cartoon-avatar"]'),
			).toBeNull(),
		);
		expect(container.querySelector("img")?.src).toBe(
			profileMediaUrl({ mediaHash: "deadbeef", size: "thumb" }),
		);
	});
});

describe("OPEN-GRIND-CONSOLIDATED-UX-FIXES-032: Save X more calculation", () => {
	it("computes remaining count accurately for 3, 5, single-item, and restricted sets", () => {
		expect(
			countRemainingViewerItems({
				items: makeBatchItems(3),
				excludeIndex: 0,
				excludeContentId: 100,
			}),
		).toBe(2);

		expect(
			countRemainingViewerItems({
				items: makeBatchItems(5),
				excludeIndex: 0,
				excludeContentId: 100,
			}),
		).toBe(4);

		expect(
			countRemainingViewerItems({
				items: makeBatchItems(1),
				excludeIndex: 0,
			}),
		).toBe(0);

		expect(
			countRemainingViewerItems({
				items: makeBatchItems(4, 2),
				excludeIndex: 0,
				excludeContentId: 100,
			}),
		).toBe(1);
	});

	it("excludes already-queued and completed duplicates in the same scope", () => {
		albumDownloadsStore.items = [
			{
				id: "dl-1",
				displayName: "opengrind-photo-01.jpg",
				mimeType: "image/jpeg",
				albumId: 0,
				contentId: 101,
				mediaKind: "image",
				state: "COMPLETED",
				downloadedBytes: 100,
				totalBytes: 100,
				createdAt: 1,
				updatedAt: 1,
			} as never,
		];

		expect(
			countRemainingViewerItems({
				items: makeBatchItems(3),
				excludeIndex: 0,
				excludeContentId: 100,
			}),
		).toBe(1);
	});

	it("enqueues remaining items and aborts cleanly after account switch", async () => {
		downloadContract.enqueueUnifiedMediaDownload.mockResolvedValue({
			status: "queued",
		});

		const res = await enqueueRemainingViewerItems({
			items: makeBatchItems(3),
			accountId: "1",
			excludeIndex: 0,
		});
		expect(res).toEqual({ queued: 2, skipped: 0, failed: 0 });
		expect(
			downloadContract.enqueueUnifiedMediaDownload,
		).toHaveBeenCalledTimes(2);

		vi.clearAllMocks();
		clearAccountCaches();
		const staleRes = await enqueueRemainingViewerItems({
			items: makeBatchItems(3),
			accountId: "1",
			capturedEpoch: 0,
		});
		expect(staleRes).toEqual({ queued: 0, skipped: 0, failed: 0 });
		expect(
			downloadContract.enqueueUnifiedMediaDownload,
		).not.toHaveBeenCalled();
	});
});

describe("OPEN-GRIND-CONSOLIDATED-UX-FIXES-032: Account guidance dialogs", () => {
	it("opens Email, Password, and Delete Account dialogs with official Help Center URLs", async () => {
		render(AccountSettingsPage);

		await fireEvent.click(screen.getByRole("button", { name: "Email" }));
		expect(
			screen.getByText("Manage email in the official app"),
		).toBeTruthy();
		await fireEvent.click(
			screen.getByRole("button", { name: "Open Help Center" }),
		);
		expect(linkOpener.openExternalLink).toHaveBeenLastCalledWith(
			"https://help.grindr.com/hc/en-us/articles/1500008383042-How-to-change-your-email-address-or-password",
		);
		await fireEvent.click(screen.getByRole("button", { name: "Close" }));

		await fireEvent.click(screen.getByRole("button", { name: "Password" }));
		expect(
			screen.getByText("Manage password in the official app"),
		).toBeTruthy();
		await fireEvent.click(screen.getByRole("button", { name: "Close" }));

		await fireEvent.click(
			screen.getByRole("button", { name: "Delete account" }),
		);
		expect(
			screen.getByText("Delete account in the official app"),
		).toBeTruthy();
		await fireEvent.click(
			screen.getByRole("button", { name: "Open Help Center" }),
		);
		expect(linkOpener.openExternalLink).toHaveBeenLastCalledWith(
			"https://help.grindr.com/hc/en-us/articles/1500008669141-How-to-delete-your-account",
		);
		await fireEvent.click(screen.getByRole("button", { name: "Close" }));
	});
});
