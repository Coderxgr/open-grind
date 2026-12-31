// @vitest-environment jsdom

import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { api, errorToast, sonner } = vi.hoisted(() => ({
	api: {
		deleteAlbumContent: vi.fn(),
		getAlbumContent: vi.fn(),
		getAlbumShares: vi.fn(),
		getAlbumStorageLimits: () => new Promise<never>(() => {}),
		renameAlbum: vi.fn(),
		reorderAlbumContent: vi.fn(),
		unshareAlbum: vi.fn(),
		unshareAlbumAll: vi.fn(),
	},
	errorToast: { showErrorToast: vi.fn() },
	sonner: { toast: { success: vi.fn(), error: vi.fn() } },
}));

vi.mock("#lib/api/messaging/albums.ts", () => api);
vi.mock("#lib/api/users/profiles.ts", () => ({
	getProfiles: vi.fn().mockResolvedValue([]),
}));
vi.mock("#lib/api/error-toast.ts", () => errorToast);
vi.mock("svelte-sonner", () => sonner);
vi.mock("$app/navigation", () => ({ beforeNavigate: vi.fn(), goto: vi.fn() }));
vi.mock("#lib/components/album/album-lightbox.ts", () => ({
	forgetAlbumSlides: vi.fn(),
	loadAlbumSlides: vi.fn(),
	openAlbumLightbox: vi.fn(),
}));
vi.mock("#lib/components/shared/subpage-actions-context.svelte.ts", () => ({
	setSubpageActions: vi.fn(),
}));

import { ApiError } from "#lib/api/api-error.ts";
import { setLocale, SOURCE_LOCALE } from "#lib/i18n/index.ts";
import { resetPlatform, runningOn } from "#lib/test/platform.ts";
import type { AlbumContent } from "#lib/model/messaging/albums.ts";
import AlbumEditor from "./AlbumEditor.svelte";

function item({
	contentId,
	processing = false,
}: {
	contentId: number;
	processing?: boolean;
}): AlbumContent {
	return {
		contentId,
		contentType: processing ? "video/mp4" : "image/jpeg",
		coverUrl: `https://example.invalid/${contentId}/cover`,
		statusId: processing ? 3 : 1,
		thumbUrl: `https://example.invalid/${contentId}/thumb`,
		url: `https://example.invalid/${contentId}`,
		processing,
		rejectionId: null,
	};
}

function renderEditor(
	content: AlbumContent[],
	albumName: string | null = "Studio",
) {
	return render(AlbumEditor, {
		props: {
			album: {
				albumId: 900,
				albumName,
				sharedCount: 0,
				updatedAt: "2026-09-01T10:00:00",
				content,
			},
			ourProfileId: 1,
		},
	});
}

beforeEach(() => {
	runningOn("windows");
	api.getAlbumShares.mockResolvedValue({ profileIds: [] });
	api.getAlbumContent.mockResolvedValue({
		albumId: 900,
		albumName: "Studio",
		sharedCount: 0,
		updatedAt: "2026-09-01T12:00:00",
		content: [item({ contentId: 2 })],
	});
});

afterEach(async () => {
	cleanup();
	resetPlatform();
	vi.clearAllMocks();
	await setLocale({ locale: SOURCE_LOCALE });
});

describe("album editor (Task 031)", () => {
	it("shows Cover badge on the first ready media item and reorder hint", () => {
		renderEditor([item({ contentId: 1 }), item({ contentId: 2 })]);

		expect(screen.getByText("Cover")).toBeTruthy();
		expect(screen.getByText("Hold a photo to reorder")).toBeTruthy();
	});

	it("opens rename dialog, saves Unicode album name, and updates display", async () => {
		api.renameAlbum.mockResolvedValue({
			albumId: 900,
			albumName: "Beach 🌊",
		});
		renderEditor([item({ contentId: 1 })], "Studio");

		await fireEvent.click(
			screen.getByRole("button", { name: "Rename album" }),
		);
		const input = screen.getByRole("textbox", { name: "Album name" });
		await fireEvent.input(input, { target: { value: "Beach 🌊" } });
		await fireEvent.click(screen.getByRole("button", { name: "Save" }));

		await waitFor(() =>
			expect(api.renameAlbum).toHaveBeenCalledWith({
				albumId: 900,
				albumName: "Beach 🌊",
			}),
		);
		await waitFor(() => expect(screen.getByText("Beach 🌊")).toBeTruthy());
	});

	it("preserves original album name when rename fails", async () => {
		api.renameAlbum.mockRejectedValue(new Error("offline"));
		renderEditor([item({ contentId: 1 })], "Studio");

		await fireEvent.click(
			screen.getByRole("button", { name: "Rename album" }),
		);
		const input = screen.getByRole("textbox", { name: "Album name" });
		await fireEvent.input(input, { target: { value: "New name" } });
		await fireEvent.click(screen.getByRole("button", { name: "Save" }));

		await waitFor(() =>
			expect(errorToast.showErrorToast).toHaveBeenCalledWith(
				expect.objectContaining({ label: "Couldn’t rename album" }),
			),
		);
		expect(screen.getByText("Studio")).toBeTruthy();
	});

	it("requires confirmation before deleting media and reconciles after success", async () => {
		api.deleteAlbumContent.mockResolvedValue(undefined);
		renderEditor([item({ contentId: 1 }), item({ contentId: 2 })]);

		await fireEvent.click(
			screen.getByRole("button", {
				name: "Remove album photo in slot 1",
			}),
		);
		expect(api.deleteAlbumContent).not.toHaveBeenCalled();
		expect(screen.getByText("Delete this photo?")).toBeTruthy();

		await fireEvent.click(screen.getByRole("button", { name: "Delete" }));

		await waitFor(() =>
			expect(api.deleteAlbumContent).toHaveBeenCalledWith({
				albumId: 900,
				contentId: 1,
			}),
		);
		await waitFor(() =>
			expect(sonner.toast.success).toHaveBeenCalledWith(
				"Item removed from album",
			),
		);
	});

	it("explains when a processing video cannot be deleted yet", async () => {
		api.deleteAlbumContent.mockRejectedValue(
			new ApiError({
				message: "HTTP 400",
				request: { method: "DELETE", path: "/v1/albums/900/content/2" },
				response: { status: 400, body: "" },
			}),
		);
		renderEditor([
			item({ contentId: 1 }),
			item({ contentId: 2, processing: true }),
		]);

		await fireEvent.click(
			screen.getByRole("button", {
				name: "Remove album video in slot 2",
			}),
		);
		await fireEvent.click(screen.getByRole("button", { name: "Delete" }));

		await waitFor(() =>
			expect(sonner.toast.error).toHaveBeenCalledWith(
				"This video is still processing. Try removing it again in a moment.",
			),
		);
	});
});
