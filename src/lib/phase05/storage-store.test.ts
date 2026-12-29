import { beforeEach, describe, expect, it, vi } from "vitest";

const storageMocks = vi.hoisted(() => ({
	fetchStorageOverview: vi.fn(),
	fetchDeviceStorage: vi.fn(),
	clearDisposableCache: vi.fn(),
}));

vi.mock("#lib/api/account-caches.ts", () => ({
	registerAccountCache: vi.fn(),
}));

vi.mock("./storage.ts", async (importOriginal) => ({
	...(await importOriginal<typeof import("./storage.ts")>()),
	fetchStorageOverview: storageMocks.fetchStorageOverview,
	fetchDeviceStorage: storageMocks.fetchDeviceStorage,
	clearDisposableCache: storageMocks.clearDisposableCache,
}));

import { storageManagerStore } from "./storage-store.svelte";

const sampleOverview = (cacheBytes: number) => ({
	appCache: {
		id: "app-cache",
		bytes: cacheBytes,
		fileCount: 3,
		partial: false,
		supported: true,
	},
	tempFiles: {
		id: "temp-files",
		bytes: 0,
		fileCount: 0,
		partial: false,
		supported: true,
	},
	appData: {
		id: "app-data",
		bytes: 4_928_307,
		fileCount: 12,
		partial: false,
		supported: true,
	},
	entryLimit: 5000,
	unitBase: "binary" as const,
});

const sampleDevice = {
	supported: true,
	totalBytes: 512_000_000_000,
	availableBytes: 250_000_000_000,
	usedBytes: 262_000_000_000,
};

beforeEach(() => {
	storageManagerStore.reset();
	storageMocks.fetchStorageOverview.mockReset();
	storageMocks.fetchDeviceStorage.mockReset();
	storageMocks.clearDisposableCache.mockReset();
});

describe("storageManagerStore", () => {
	it("retains valid cached overview and device stats while a refresh is pending", async () => {
		storageMocks.fetchStorageOverview.mockResolvedValueOnce(
			sampleOverview(483_000),
		);
		storageMocks.fetchDeviceStorage.mockResolvedValueOnce(sampleDevice);
		await storageManagerStore.refresh();

		let resolveNextOverview!: (
			v: ReturnType<typeof sampleOverview>,
		) => void;
		storageMocks.fetchStorageOverview.mockReturnValueOnce(
			new Promise((resolve) => {
				resolveNextOverview = resolve;
			}),
		);
		storageMocks.fetchDeviceStorage.mockResolvedValueOnce(sampleDevice);

		const pending = storageManagerStore.refresh();
		expect(storageManagerStore.overview?.appCache.bytes).toBe(483_000);
		expect(storageManagerStore.device.supported).toBe(true);
		expect(storageManagerStore.hasLoaded).toBe(true);

		resolveNextOverview(sampleOverview(512_000));
		await pending;
		expect(storageManagerStore.overview?.appCache.bytes).toBe(512_000);
	});

	it("preserves prior stats if a subsequent refresh transiently fails", async () => {
		storageMocks.fetchStorageOverview.mockResolvedValueOnce(
			sampleOverview(483_000),
		);
		storageMocks.fetchDeviceStorage.mockResolvedValueOnce(sampleDevice);
		await storageManagerStore.refresh();

		storageMocks.fetchStorageOverview.mockRejectedValueOnce(
			new Error("io"),
		);
		storageMocks.fetchDeviceStorage.mockResolvedValueOnce({
			supported: false,
		});
		await storageManagerStore.refresh();

		expect(storageManagerStore.overview?.appCache.bytes).toBe(483_000);
		expect(storageManagerStore.device).toEqual(sampleDevice);
	});

	it("deduplicates concurrent non-forced refreshes", async () => {
		let resolveOverview!: (v: ReturnType<typeof sampleOverview>) => void;
		storageMocks.fetchStorageOverview.mockReturnValueOnce(
			new Promise((resolve) => {
				resolveOverview = resolve;
			}),
		);
		storageMocks.fetchDeviceStorage.mockResolvedValueOnce(sampleDevice);

		const p1 = storageManagerStore.refresh();
		const p2 = storageManagerStore.refresh();
		expect(p2).toBe(p1);
		expect(storageMocks.fetchStorageOverview).toHaveBeenCalledTimes(1);

		resolveOverview(sampleOverview(100));
		await p1;
	});

	it("discards stale async refresh results after a forced refresh", async () => {
		let resolveStale!: (v: ReturnType<typeof sampleOverview>) => void;
		storageMocks.fetchStorageOverview.mockReturnValueOnce(
			new Promise((resolve) => {
				resolveStale = resolve;
			}),
		);
		storageMocks.fetchDeviceStorage.mockResolvedValueOnce(sampleDevice);

		const stale = storageManagerStore.refresh();

		storageMocks.fetchStorageOverview.mockResolvedValueOnce(
			sampleOverview(0),
		);
		storageMocks.fetchDeviceStorage.mockResolvedValueOnce(sampleDevice);
		await storageManagerStore.refresh({ force: true });
		expect(storageManagerStore.overview?.appCache.bytes).toBe(0);

		resolveStale(sampleOverview(999_999));
		await stale;
		expect(storageManagerStore.overview?.appCache.bytes).toBe(0);
	});

	it("forces a fresh overview after clearing disposable cache", async () => {
		storageMocks.clearDisposableCache.mockResolvedValueOnce({
			category: "app-cache",
			filesRemoved: 2,
			skippedActive: 0,
			skippedSymlinks: 0,
			failed: 0,
			bytesFreed: 1024,
			partial: false,
		});
		storageMocks.fetchStorageOverview.mockResolvedValueOnce(
			sampleOverview(0),
		);
		storageMocks.fetchDeviceStorage.mockResolvedValueOnce(sampleDevice);

		const result = await storageManagerStore.clearCategory("app-cache");
		expect(result.filesRemoved).toBe(2);
		expect(storageManagerStore.overview?.appCache.bytes).toBe(0);
		expect(storageManagerStore.clearing).toBe(false);
	});
});
