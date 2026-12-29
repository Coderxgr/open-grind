import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
	invoke: vi.fn(() => Promise.resolve(null)),
}));

import { clearDisposableCache, formatBytes } from "./storage.ts";

describe("F27 storage", () => {
	it("formats binary IEC bytes consistently", () => {
		expect(formatBytes(0)).toBe("0 B");
		expect(formatBytes(512)).toBe("512 B");
		expect(formatBytes(1024)).toBe("1.0 KiB");
		expect(formatBytes(16 * 1024 * 1024)).toBe("16.0 MiB");
		expect(formatBytes(256 * 1024 * 1024)).toBe("256 MiB");
		expect(formatBytes(Number.NaN)).toBe("0 B");
	});

	it("rejects disallowed cleanup categories such as app-data", async () => {
		await expect(clearDisposableCache("app-data" as never)).rejects.toThrow(
			"disallowed-cleanup-category",
		);
	});
});
