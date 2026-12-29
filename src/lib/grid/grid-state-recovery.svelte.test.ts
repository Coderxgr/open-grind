import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "#lib/api/api-error.ts";

const mocks = vi.hoisted(() => ({
	callMethod: vi.fn(),
	getGrid: vi.fn(),
	clearSessionError: vi.fn(),
	signOutIfSessionLost: vi.fn(() => Promise.resolve()),
}));

vi.mock("#lib/api/methods.ts", async () => {
	const actual = await vi.importActual<typeof import("#lib/api/methods.ts")>(
		"#lib/api/methods.ts",
	);
	return { ...actual, callMethod: mocks.callMethod };
});
vi.mock("#lib/api/session-error-state.svelte.ts", () => ({
	clearSessionError: mocks.clearSessionError,
}));
vi.mock("#lib/api/session-lost.ts", () => ({
	signOutIfSessionLost: mocks.signOutIfSessionLost,
}));
vi.mock("#lib/api/feature-flags-state.svelte.ts", () => ({
	genderFilterFlag: () => false,
	refreshFeatureFlags: () => Promise.resolve(),
}));
vi.mock("#lib/location/auto-location.ts", () => ({
	autoLocation: { resolveGeohash: (g: string) => Promise.resolve(g) },
}));
vi.mock("#lib/app-data/preferences.svelte.ts", () => ({
	preferencesSnapshot: () => ({ geohash: "ts1234" }),
	setPreferences: () => Promise.resolve(),
}));
vi.mock("#lib/presence/presence-gate.ts", () => ({
	staysOnline: () => true,
	showsOnReturn: () => Promise.resolve(false),
}));
vi.mock("./grid", () => ({
	getCachedProfile: () => null,
	getGrid: mocks.getGrid,
	patchCachedProfile: () => {},
	resolveLazyProfile: () => Promise.resolve(null),
	setCachedProfile: () => {},
}));

const { gridState } = await import("./grid-state.svelte.ts");

describe("gridState SessionStale Try again recovery", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		gridState.reset();
	});

	it("calls refresh_session before retrying cascade after SessionStale", async () => {
		const calls: string[] = [];
		mocks.getGrid
			.mockRejectedValueOnce(
				new ApiError({
					message: "Couldn’t refresh your session",
					request: { method: "GET", path: "/v4/cascade" },
					response: null,
					kind: "SessionStale",
				}),
			)
			.mockImplementationOnce(() => {
				calls.push("getGrid");
				return Promise.resolve({
					items: [],
					nextPage: 0,
					shuffled: false,
				});
			});
		mocks.callMethod.mockImplementationOnce(() => {
			calls.push("refresh_session");
			return Promise.resolve({ profileId: "101", restriction: null });
		});

		gridState.load("ts1234");
		await vi.waitFor(() =>
			expect(gridState.error).toBeInstanceOf(ApiError),
		);

		gridState.retry();
		await vi.waitFor(() => expect(gridState.loading).toBe(false));

		expect(calls).toEqual(["refresh_session", "getGrid"]);
		expect(mocks.clearSessionError).toHaveBeenCalledTimes(1);
		expect(gridState.error).toBeNull();
	});

	it("surfaces the real Connect error instead of looping SessionStale", async () => {
		mocks.getGrid.mockRejectedValueOnce(
			new ApiError({
				message: "Couldn’t refresh your session",
				request: { method: "GET", path: "/v4/cascade" },
				response: null,
				kind: "SessionStale",
			}),
		);
		mocks.callMethod.mockRejectedValueOnce({
			kind: "Connect",
			message: "dns lookup failed",
		});

		gridState.load("ts1234");
		await vi.waitFor(() =>
			expect(gridState.error).toBeInstanceOf(ApiError),
		);

		gridState.retry();
		await vi.waitFor(() =>
			expect((gridState.error as ApiError | null)?.kind).toBe("Connect"),
		);

		expect(mocks.getGrid).toHaveBeenCalledTimes(1);
		expect(gridState.error).toBeInstanceOf(ApiError);
	});

	it("handles NotSignedIn cleanly without leaving stale state", async () => {
		mocks.getGrid.mockRejectedValueOnce(
			new ApiError({
				message: "Couldn’t refresh your session",
				request: { method: "GET", path: "/v4/cascade" },
				response: null,
				kind: "SessionStale",
			}),
		);
		mocks.callMethod.mockRejectedValueOnce({ kind: "NotSignedIn" });

		gridState.load("ts1234");
		await vi.waitFor(() =>
			expect(gridState.error).toBeInstanceOf(ApiError),
		);

		gridState.retry();
		await vi.waitFor(() =>
			expect((gridState.error as ApiError | null)?.kind).toBe(
				"NotSignedIn",
			),
		);

		expect(mocks.signOutIfSessionLost).toHaveBeenCalledTimes(1);
	});
});
