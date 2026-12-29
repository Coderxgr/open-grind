import { invoke } from "@tauri-apps/api/core";
import z from "zod";

export type DisposableCacheCategory = "app-cache" | "temp-files";

const categoryStatsSchema = z.object({
	id: z.string(),
	bytes: z.number().nonnegative(),
	fileCount: z.number().nonnegative(),
	partial: z.boolean(),
	supported: z.boolean(),
});

const storageOverviewSchema = z.object({
	appCache: categoryStatsSchema,
	tempFiles: categoryStatsSchema,
	appData: categoryStatsSchema,
	entryLimit: z.number().positive(),
	unitBase: z.enum(["binary", "decimal"]),
});

const cleanupResultSchema = z.object({
	category: z.string(),
	filesRemoved: z.number().nonnegative(),
	skippedActive: z.number().nonnegative(),
	skippedSymlinks: z.number().nonnegative(),
	failed: z.number().nonnegative(),
	bytesFreed: z.number().nonnegative(),
	partial: z.boolean(),
});

const deviceStorageSchema = z.object({
	supported: z.boolean(),
	totalBytes: z.number().nonnegative().optional(),
	availableBytes: z.number().nonnegative().optional(),
	usedBytes: z.number().nonnegative().optional(),
});

export type StorageOverview = z.infer<typeof storageOverviewSchema>;
export type CacheCleanupResult = z.infer<typeof cleanupResultSchema>;
export type DeviceStorageStats = z.infer<typeof deviceStorageSchema>;

/** Binary IEC byte formatting (consistent with Rust `unit_base: "binary"`). */
/* eslint-disable no-restricted-syntax -- IEC binary unit formatting */
export function formatBytes(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
	const units = ["B", "KiB", "MiB", "GiB", "TiB"] as const;
	let value = bytes;
	let idx = 0;
	while (value >= 1024 && idx < units.length - 1) {
		value /= 1024;
		idx += 1;
	}
	return idx === 0
		? `${Math.round(value)} B`
		: `${value.toFixed(value >= 100 ? 0 : 1)} ${units[idx]}`;
}
/* eslint-enable no-restricted-syntax */

export async function fetchStorageOverview(): Promise<StorageOverview> {
	const raw = await invoke("storage_get_overview");
	return storageOverviewSchema.parse(raw);
}

export async function fetchDeviceStorage(): Promise<DeviceStorageStats> {
	try {
		const raw = await invoke("security_get_device_storage");
		const parsed = deviceStorageSchema.safeParse(raw);
		return parsed.success ? parsed.data : { supported: false };
	} catch {
		return { supported: false };
	}
}

export async function clearDisposableCache(
	category: DisposableCacheCategory,
): Promise<CacheCleanupResult> {
	if (category !== "app-cache" && category !== "temp-files") {
		throw new Error("disallowed-cleanup-category");
	}
	const raw = await invoke("storage_clear_cache", { category });
	return cleanupResultSchema.parse(raw);
}
