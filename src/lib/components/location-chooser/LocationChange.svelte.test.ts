// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { encodeGeohash } from "#lib/model/geohash.ts";
import { runningOn } from "#lib/test/platform.ts";

const {
	preferencesSnapshotMock,
	setPreferencesMock,
	locationRunMock,
	invokeMock,
} = vi.hoisted(() => ({
	preferencesSnapshotMock: vi.fn(),
	setPreferencesMock: vi.fn(),
	locationRunMock: vi.fn(),
	invokeMock: vi.fn((cmd: string, args?: Record<string, unknown>) => {
		if (cmd === "browse_saved_locations_load") {
			return Promise.resolve({
				version: 1,
				profileId: "1",
				locations: [],
			});
		}
		if (cmd === "browse_saved_locations_save") {
			return Promise.resolve(args?.record);
		}
		return Promise.resolve(null);
	}),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));
vi.mock("#lib/app-data/preferences.svelte.ts", () => ({
	preferencesSnapshot: preferencesSnapshotMock,
	preferencesLoaded: () => true,
	setPreferences: setPreferencesMock,
}));
vi.mock("#lib/location/auto-location.ts", () => ({
	autoLocation: {
		suspend: vi.fn(),
		resume: vi.fn(),
		refreshStaleFix: vi.fn(),
	},
}));
vi.mock("#lib/location/location-request.svelte.ts", () => ({
	locationRequest: {
		run: locationRunMock,
		abort: vi.fn(),
		pending: false,
		lastFix: null,
	},
}));
vi.mock("#lib/util/breakpoints.svelte.ts", () => ({
	above: () => ({ current: true }),
}));

const LocationChange = (await import("./LocationChange.svelte")).default;

const changeLocationButton = () =>
	screen.getByRole("button", { name: "Change location" });
const saveButton = () => screen.getByRole("button", { name: "Save" });
const chooserState = () => screen.queryByRole("dialog")?.dataset.state;
async function clickMenuItem(label: RegExp) {
	const text = await screen.findByText(label);
	const item = text.closest('[role="menuitem"]');
	if (!item) throw new Error(`Missing menuitem for ${label}`);
	await fireEvent.click(item);
}

describe("LocationChange", () => {
	beforeEach(() => {
		runningOn("android");
		preferencesSnapshotMock.mockReturnValue({
			autoUpdateLocation: false,
			geohash: encodeGeohash({ lat: 48.8566, lon: 2.3522 }),
		});
		locationRunMock.mockResolvedValue({
			status: "ok",
			coords: { lat: 28.6139, lon: 77.209 },
		});
	});

	afterEach(() => {
		cleanup();
		vi.resetAllMocks();
	});

	it("opens switcher menu, launches map picker, and preserves reopened chooser during save", async () => {
		const { promise: write, resolve: finishWrite } =
			Promise.withResolvers<void>();
		setPreferencesMock.mockReturnValue(write);
		render(LocationChange);

		await fireEvent.click(changeLocationButton());
		await clickMenuItem(/Choose on map/i);
		await vi.waitFor(() => expect(chooserState()).toBe("open"));

		await fireEvent.click(saveButton());
		await vi.waitFor(() => expect(chooserState()).toBeUndefined());

		await fireEvent.click(changeLocationButton());
		await clickMenuItem(/Choose on map/i);
		await vi.waitFor(() => expect(chooserState()).toBe("open"));

		finishWrite();
		await write;
		await tick();

		expect(setPreferencesMock).toHaveBeenCalledOnce();
		expect(chooserState()).toBe("open");
	});

	it("switches to live location on tap and preserves previous location when denied", async () => {
		setPreferencesMock.mockResolvedValue(undefined);
		render(LocationChange);

		await fireEvent.click(changeLocationButton());
		await clickMenuItem(/Use live location/i);
		await vi.waitFor(() =>
			expect(setPreferencesMock).toHaveBeenCalledWith({
				geohash: encodeGeohash({ lat: 28.6139, lon: 77.209 }),
				autoUpdateLocation: true,
			}),
		);

		setPreferencesMock.mockClear();
		locationRunMock.mockResolvedValueOnce({ status: "denied" });
		await fireEvent.click(changeLocationButton());
		await clickMenuItem(/Use live location/i);
		await tick();
		expect(setPreferencesMock).not.toHaveBeenCalled();
	});
});
