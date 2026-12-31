// @vitest-environment jsdom

import { cleanup, render } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
	getMyAlbums: vi.fn(),
	getAlbumShares: vi.fn(),
	shareAlbum: vi.fn(),
	unshareAlbum: vi.fn(),
}));
const toastError = vi.hoisted(() => vi.fn());

vi.mock("#lib/api/messaging/albums.ts", () => api);
vi.mock("svelte-sonner", () => ({ toast: { error: toastError } }));
vi.mock("../../../conversation-state.svelte", () => ({
	getConversationState: () => () => ({ profile: { profileId: PEER } }),
}));

import { clearAccountCaches } from "#lib/api/account-caches.ts";
import { albumShares } from "#lib/chat/album-shares.svelte.ts";
import { demoMyAlbums } from "#lib/demo/mock/albums.ts";
import { runningOn } from "#lib/test/platform.ts";
import type { TabSelection } from "../tabs";
import ComposerAlbumsTab from "./ComposerAlbumsTab.svelte";

const PEER = 100001;
const SHARED_ALBUM = 901;
const UNSHARED_ALBUM = 900;
const LOCKED_ALBUM = 902;

const albums = demoMyAlbums().albums;
const onClose = vi.fn<() => void>();
let selections: TabSelection[];
let answerShares: () => void;

function tile(albumId: number): HTMLButtonElement {
	const index = albums.findIndex((album) => album.albumId === albumId);
	const tiles = document.querySelectorAll<HTMLButtonElement>(
		'[data-slot="album-tile"]',
	);
	const found = tiles[index];
	if (found === undefined) throw new Error(`no tile for album ${albumId}`);
	return found;
}

function isBadgedShared(albumId: number): boolean {
	return (
		tile(albumId).querySelector('[data-slot="album-shared-badge"]') !== null
	);
}

const armed = () => selections.at(-1);

async function mount() {
	const rendered = render(ComposerAlbumsTab, {
		props: {
			onClose,
			onSelectionChange: (selection: TabSelection) => {
				selections.push(selection);
			},
		},
	});
	await tick();
	await tick();
	return rendered.component;
}

async function settle() {
	answerShares();
	await tick();
	await tick();
}

beforeEach(() => {
	albumShares.clear();
	selections = [];
	onClose.mockReset();
	toastError.mockReset();
	for (const mock of Object.values(api)) mock.mockReset();
	api.getMyAlbums.mockResolvedValue({ albums });
	api.shareAlbum.mockResolvedValue(undefined);
	api.unshareAlbum.mockResolvedValue(undefined);
	const answers: (() => void)[] = [];
	answerShares = () => answers.forEach((answer) => answer());
	api.getAlbumShares.mockImplementation(
		(albumId: number) =>
			new Promise<{ profileIds: number[] }>((resolve) => {
				answers.push(() =>
					resolve({
						profileIds: albumId === SHARED_ALBUM ? [PEER] : [],
					}),
				);
			}),
	);
	vi.spyOn(console, "error").mockImplementation(() => {});
	runningOn("windows");
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

describe("composer albums tab", () => {
	it("keeps tiles shut until their share status is known", async () => {
		await mount();
		expect(tile(UNSHARED_ALBUM).getAttribute("aria-disabled")).toBe("true");
		expect(tile(SHARED_ALBUM).getAttribute("aria-disabled")).toBe("true");

		tile(UNSHARED_ALBUM).click();
		await tick();
		expect(armed()).toBeUndefined();

		await settle();
		expect(tile(UNSHARED_ALBUM).getAttribute("aria-disabled")).toBe(
			"false",
		);
		expect(tile(SHARED_ALBUM).getAttribute("aria-disabled")).toBe("false");
		expect(tile(LOCKED_ALBUM).getAttribute("aria-disabled")).toBe("true");
		expect(isBadgedShared(SHARED_ALBUM)).toBe(true);
		expect(isBadgedShared(UNSHARED_ALBUM)).toBe(false);
	});

	it("picking a shared album arms Unshare and dims the unshared ones", async () => {
		await mount();
		await settle();

		tile(SHARED_ALBUM).click();
		await tick();

		expect(armed()).toEqual({ count: 1, action: "unshare" });
		expect(tile(UNSHARED_ALBUM).getAttribute("aria-disabled")).toBe("true");
		expect(tile(UNSHARED_ALBUM).className).toContain("opacity-50");
	});

	it("picking an unshared album arms Share and dims the shared ones", async () => {
		await mount();
		await settle();

		tile(UNSHARED_ALBUM).click();
		await tick();
		expect(armed()).toEqual({ count: 1, action: "share" });
		expect(tile(SHARED_ALBUM).getAttribute("aria-disabled")).toBe("true");
		expect(tile(SHARED_ALBUM).className).toContain("opacity-50");

		tile(UNSHARED_ALBUM).click();
		await tick();
		expect(armed()).toEqual({ count: 0, action: "share" });
		expect(tile(SHARED_ALBUM).getAttribute("aria-disabled")).toBe("false");
	});

	it("locks every tile while an unshare is in flight and keeps the drawer open", async () => {
		let finish!: () => void;
		api.unshareAlbum.mockReturnValue(
			new Promise<void>((resolve) => {
				finish = resolve;
			}),
		);
		const component = await mount();
		await settle();

		tile(SHARED_ALBUM).click();
		await tick();
		component.submitSelection();
		await tick();

		expect(api.unshareAlbum).toHaveBeenCalledWith({
			albumId: SHARED_ALBUM,
			profileIds: [PEER],
		});
		expect(api.shareAlbum).not.toHaveBeenCalled();
		expect(onClose).not.toHaveBeenCalled();
		expect(armed()).toEqual({ count: 0, action: "share" });
		for (const albumId of [UNSHARED_ALBUM, SHARED_ALBUM, LOCKED_ALBUM]) {
			expect(tile(albumId).getAttribute("aria-disabled")).toBe("true");
			expect(tile(albumId).className).toContain("opacity-50");
		}

		finish();
		await tick();
		await tick();
		expect(tile(UNSHARED_ALBUM).getAttribute("aria-disabled")).toBe(
			"false",
		);
		expect(tile(SHARED_ALBUM).getAttribute("aria-disabled")).toBe("false");
		expect(tile(UNSHARED_ALBUM).className).not.toContain("opacity-50");
		expect(isBadgedShared(SHARED_ALBUM)).toBe(false);
	});

	it("submits a share selection to the share endpoint", async () => {
		const component = await mount();
		await settle();

		tile(UNSHARED_ALBUM).click();
		await tick();
		component.submitSelection();

		expect(api.shareAlbum).toHaveBeenCalledWith({
			albumId: UNSHARED_ALBUM,
			profileIds: [PEER],
		});
		expect(api.unshareAlbum).not.toHaveBeenCalled();
	});

	it("rolls back the badge and says so when a share fails", async () => {
		api.shareAlbum.mockRejectedValue(new Error("403"));
		const component = await mount();
		await settle();

		tile(UNSHARED_ALBUM).click();
		await tick();
		component.submitSelection();

		await vi.waitFor(() =>
			expect(toastError).toHaveBeenCalledWith("Couldn’t share album"),
		);
		await tick();
		expect(isBadgedShared(UNSHARED_ALBUM)).toBe(false);
		expect(onClose).not.toHaveBeenCalled();
	});

	it("exposes all 5 supported expiration durations and submits the selected one", async () => {
		const component = await mount();
		await settle();

		const expiry = component.expiryControl();
		expect(expiry).not.toBeNull();
		expect(expiry!.options.map((o) => o.value)).toEqual([
			"ONE_DAY",
			"ONE_HOUR",
			"TEN_MINUTES",
			"ONCE",
			"INDEFINITE",
		]);

		expiry!.select("ONE_HOUR");
		await tick();
		expect(api.shareAlbum).not.toHaveBeenCalled();
		expect(component.expiryControl()?.selected).toBe("ONE_HOUR");

		tile(UNSHARED_ALBUM).click();
		await tick();
		component.submitSelection();

		await vi.waitFor(() =>
			expect(api.shareAlbum).toHaveBeenCalledWith({
				albumId: UNSHARED_ALBUM,
				profileIds: [PEER],
				expirationType: "ONE_HOUR",
			}),
		);
	});

	it("rolls back the badge, the lock and the selection when an unshare fails", async () => {
		api.unshareAlbum.mockRejectedValue(new Error("403"));
		const component = await mount();
		await settle();

		tile(SHARED_ALBUM).click();
		await tick();
		component.submitSelection();
		await tick();
		await tick();

		expect(isBadgedShared(SHARED_ALBUM)).toBe(true);
		expect(toastError).toHaveBeenCalledWith("Couldn’t unshare album");
		expect(tile(SHARED_ALBUM).getAttribute("aria-disabled")).toBe("false");
		expect(tile(SHARED_ALBUM).getAttribute("aria-pressed")).toBe("true");
		expect(armed()).toEqual({ count: 1, action: "unshare" });
	});

	it("renders a single authoritative rounded card in a 3-column grid without duplicate selection borders", async () => {
		const single = {
			...albums[0]!,
			albumId: UNSHARED_ALBUM,
			isShareable: true,
		};
		api.getMyAlbums.mockResolvedValue({ albums: [single] });
		await mount();
		await settle();

		const grid = document.querySelector<HTMLElement>(
			'[data-slot="composer-albums-grid"]',
		);
		expect(grid).not.toBeNull();
		expect(grid!.className).toContain("grid-cols-3");
		expect(grid!.className).toContain("@max-grid3/albums-grid:grid-cols-2");
		expect(grid!.className).toContain("overflow-y-auto");
		expect(grid!.hasAttribute("data-vaul-no-drag")).toBe(true);

		const card = grid!.firstElementChild as HTMLButtonElement;
		expect(card.dataset.slot).toBe("album-tile");
		expect(card.className).toContain("w-full");
		expect(card.className).toContain("rounded-xl");
		expect(card.className).toContain("overflow-hidden");
		expect(card.className).not.toContain("ring-2");

		const cover = card.firstElementChild;
		expect(cover?.className).toContain("rounded-[inherit]");
		expect(
			card.querySelector('[data-slot="selection-overlay"]'),
		).toBeNull();

		const classesBefore = card.className;
		card.click();
		await tick();

		expect(card.className).toBe(classesBefore);
		const overlays = card.querySelectorAll(
			'[data-slot="selection-overlay"]',
		);
		expect(overlays).toHaveLength(1);
		expect(overlays[0]!.className).toContain("bg-primary/15");
		expect(overlays[0]!.className).toContain("ring-2");
		expect(overlays[0]!.className).toContain("ring-primary");
		expect(overlays[0]!.className).toContain("ring-inset");
		expect(overlays[0]!.className).not.toContain("bg-primary/50");
		expect(
			card.querySelector('[data-slot="selection-check"]'),
		).not.toBeNull();

		card.click();
		await tick();
		expect(
			card.querySelector('[data-slot="selection-overlay"]'),
		).toBeNull();
		expect(card.className).toBe(classesBefore);
	});

	it("renders 2, 3, and multiple album rows inside the grid container", async () => {
		for (const count of [2, 3, 6]) {
			cleanup();
			const subset = Array.from({ length: count }, (_, i) => ({
				...albums[0]!,
				albumId: 2000 + i,
				albumName:
					i === 0
						? "A Very Long Album Name That Should Truncate Cleanly"
						: i === 1
							? null
							: `Album ${i + 1}`,
				isShareable: true,
			}));
			api.getMyAlbums.mockResolvedValue({ albums: subset });
			await mount();
			await settle();

			const tiles = document.querySelectorAll('[data-slot="album-tile"]');
			expect(tiles).toHaveLength(count);
			const longLabel = tiles[0]!.querySelector(
				'[data-slot="badge"] span',
			);
			expect(longLabel?.className).toContain("truncate");
			expect(tiles[1]!.textContent).toContain("Untitled Album");
		}
	});

	it("invalidates stale selections when the active account epoch changes", async () => {
		const component = await mount();
		await settle();

		tile(UNSHARED_ALBUM).click();
		await tick();
		expect(armed()).toEqual({ count: 1, action: "share" });

		clearAccountCaches();
		await tick();

		component.submitSelection();
		await tick();
		expect(api.shareAlbum).not.toHaveBeenCalled();
		expect(armed()).toEqual({ count: 0, action: "share" });
	});
});
