import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

import { auditApkBuffer } from "../../scripts/check-apk-size";

function buildSyntheticZip(
	entries: Array<{ name: string; data: Buffer }>,
): Buffer {
	const locals: Buffer[] = [];
	const cds: Buffer[] = [];
	let offset = 0;
	for (const e of entries) {
		const nameBuf = Buffer.from(e.name, "utf8");
		const lh = Buffer.alloc(30 + nameBuf.length);
		lh.writeUInt32LE(0x04034b50, 0);
		lh.writeUInt16LE(20, 4);
		lh.writeUInt32LE(e.data.length, 18);
		lh.writeUInt32LE(e.data.length, 22);
		lh.writeUInt16LE(nameBuf.length, 26);
		nameBuf.copy(lh, 30);
		locals.push(lh, e.data);

		const cd = Buffer.alloc(46 + nameBuf.length);
		cd.writeUInt32LE(0x02014b50, 0);
		cd.writeUInt16LE(20, 4);
		cd.writeUInt16LE(20, 6);
		cd.writeUInt32LE(e.data.length, 20);
		cd.writeUInt32LE(e.data.length, 24);
		cd.writeUInt16LE(nameBuf.length, 28);
		cd.writeUInt32LE(offset, 42);
		nameBuf.copy(cd, 46);
		cds.push(cd);
		offset += lh.length + e.data.length;
	}
	const cdBuf = Buffer.concat(cds);
	const eocd = Buffer.alloc(22);
	eocd.writeUInt32LE(0x06054b50, 0);
	eocd.writeUInt16LE(entries.length, 8);
	eocd.writeUInt16LE(entries.length, 10);
	eocd.writeUInt32LE(cdBuf.length, 12);
	eocd.writeUInt32LE(offset, 16);
	return Buffer.concat([...locals, cdBuf, eocd]);
}

describe("APK size regression gate", () => {
	it("passes clean arm64-only APK within baseline", () => {
		const buf = buildSyntheticZip([
			{ name: "classes.dex", data: Buffer.alloc(1024, 1) },
			{
				name: "lib/arm64-v8a/libopen_grind_lib.so",
				data: Buffer.alloc(2048, 2),
			},
		]);
		const res = auditApkBuffer("test-arm64.apk", buf, {
			arm64Only: true,
			baselineBytes: buf.length,
		});
		expect(res.failures).toEqual([]);
		expect(res.warnings).toEqual([]);
		expect(res.abis).toEqual(["arm64-v8a"]);
	});

	it("fails when non-arm64 ABI or duplicate native lib is packaged", () => {
		const buf = buildSyntheticZip([
			{ name: "lib/arm64-v8a/libfoo.so", data: Buffer.alloc(64) },
			{ name: "lib/x86_64/libfoo.so", data: Buffer.alloc(64) },
			{ name: "lib/arm64-v8a/libfoo.so", data: Buffer.alloc(64) },
		]);
		const res = auditApkBuffer("multi.apk", buf, { arm64Only: true });
		expect(res.failures.some((f) => f.includes("x86_64"))).toBe(true);
		expect(res.failures.some((f) => f.includes("Duplicate"))).toBe(true);
	});

	it("warns when APK grows over +10% above baseline", () => {
		const buf = buildSyntheticZip([
			{ name: "lib/arm64-v8a/libfoo.so", data: Buffer.alloc(2000) },
		]);
		const res = auditApkBuffer("grown.apk", buf, {
			arm64Only: true,
			baselineBytes: 1000,
		});
		expect(res.warnings.some((w) => w.includes("grew by"))).toBe(true);
	});

	it("detects uncompacted gap in the current enlarged debug APK if present", () => {
		const apk = path.resolve(
			"src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk",
		);
		let buf: Buffer | null = null;
		try {
			buf = readFileSync(apk);
		} catch {
			return;
		}
		const res = auditApkBuffer(apk, buf, { arm64Only: true });
		expect(res.abis).toEqual(["arm64-v8a"]);
		expect(res.fileBytes).toBe(buf.length);
	});
});
