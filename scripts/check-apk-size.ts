#!/usr/bin/env bun
/**
 * Automated APK Size & Integrity Regression Gate (APK-OPT-01..06, 20, 21)
 *
 * Inspects an Android APK archive without relying on external ZIP bloat tools:
 * - Verifies exact file size in bytes, MB, and MiB.
 * - Detects non-arm64 ABI directories when --arm64-only is enabled.
 * - Detects duplicate native library filenames.
 * - Detects unreferenced zipflinger / incremental dead holes (> 1 MiB).
 * - Flags >10% regression above an approved baseline and >100 MB review gate.
 */
import { readFileSync, statSync } from "node:fs";
import path from "node:path";

export interface ZipEntryInfo {
	name: string;
	compressedSize: number;
	uncompressedSize: number;
	localHeaderOffset: number;
	compressionMethod: number;
}

export interface ApkAuditResult {
	path: string;
	fileBytes: number;
	fileMB: number;
	fileMiB: number;
	entryCount: number;
	totalCompressedBytes: number;
	totalUncompressedBytes: number;
	unaccountedGapBytes: number;
	abis: string[];
	nativeLibs: string[];
	duplicateNativeLibs: string[];
	warnings: string[];
	failures: string[];
}

function findEocd(buf: Buffer): number {
	const minOffset = Math.max(0, buf.length - 65557);
	for (let i = buf.length - 22; i >= minOffset; i--) {
		if (buf.readUInt32LE(i) === 0x06054b50) return i;
	}
	throw new Error("ZIP End of Central Directory not found");
}

export function parseApkZip(buf: Buffer): {
	entries: ZipEntryInfo[];
	centralDirOffset: number;
} {
	const eocd = findEocd(buf);
	const totalEntries = buf.readUInt16LE(eocd + 10);
	const cdOffset = buf.readUInt32LE(eocd + 16);
	const entries: ZipEntryInfo[] = [];
	let pos = cdOffset;
	for (let i = 0; i < totalEntries; i++) {
		if (buf.readUInt32LE(pos) !== 0x02014b50) {
			throw new Error(
				`Invalid central directory header at offset ${pos}`,
			);
		}
		const compressionMethod = buf.readUInt16LE(pos + 10);
		const compressedSize = buf.readUInt32LE(pos + 20);
		const uncompressedSize = buf.readUInt32LE(pos + 24);
		const nameLen = buf.readUInt16LE(pos + 28);
		const extraLen = buf.readUInt16LE(pos + 30);
		const commentLen = buf.readUInt16LE(pos + 32);
		const localHeaderOffset = buf.readUInt32LE(pos + 42);
		const name = buf
			.subarray(pos + 46, pos + 46 + nameLen)
			.toString("utf8");
		entries.push({
			name,
			compressedSize,
			uncompressedSize,
			localHeaderOffset,
			compressionMethod,
		});
		pos += 46 + nameLen + extraLen + commentLen;
	}
	return { entries, centralDirOffset: cdOffset };
}

export function auditApkBuffer(
	filePath: string,
	buf: Buffer,
	options: {
		arm64Only?: boolean;
		baselineBytes?: number;
		maxWarnIncreasePct?: number;
		reviewGateBytes?: number;
		maxGapBytes?: number;
	} = {},
): ApkAuditResult {
	const {
		arm64Only = true,
		baselineBytes,
		maxWarnIncreasePct = 10,
		reviewGateBytes = 100 * 1000 * 1000,
		maxGapBytes = 1024 * 1024,
	} = options;
	const { entries, centralDirOffset } = parseApkZip(buf);
	const totalCompressedBytes = entries.reduce(
		(s, e) => s + e.compressedSize,
		0,
	);
	const totalUncompressedBytes = entries.reduce(
		(s, e) => s + e.uncompressedSize,
		0,
	);
	const unaccountedGapBytes = Math.max(
		0,
		centralDirOffset - totalCompressedBytes,
	);
	const abis = new Set<string>();
	const nativeLibs: string[] = [];
	const seenLibPaths = new Set<string>();
	const duplicateNativeLibs: string[] = [];

	for (const e of entries) {
		if (e.name.startsWith("lib/")) {
			const parts = e.name.split("/");
			if (parts[1]) abis.add(parts[1]);
			if (e.name.endsWith(".so")) {
				nativeLibs.push(e.name);
				const key = `${parts[1]}/${parts[parts.length - 1]}`;
				if (seenLibPaths.has(key)) {
					duplicateNativeLibs.push(e.name);
				} else {
					seenLibPaths.add(key);
				}
			}
		}
	}

	const warnings: string[] = [];
	const failures: string[] = [];
	if (arm64Only) {
		const extra = [...abis].filter((a) => a !== "arm64-v8a");
		if (extra.length > 0) {
			failures.push(
				`Unexpected ABI directories packaged: ${extra.join(", ")}`,
			);
		}
	}
	if (duplicateNativeLibs.length > 0) {
		failures.push(
			`Duplicate native libraries: ${duplicateNativeLibs.join(", ")}`,
		);
	}
	if (unaccountedGapBytes > maxGapBytes) {
		warnings.push(
			`Large internal archive gap detected: ${unaccountedGapBytes.toLocaleString()} bytes (${(unaccountedGapBytes / 1048576).toFixed(2)} MiB) — likely uncompacted zipflinger/incremental padding`,
		);
	}
	if (buf.length > reviewGateBytes) {
		warnings.push(
			`APK exceeds review gate (${(reviewGateBytes / 1e6).toFixed(1)} MB): ${(buf.length / 1e6).toFixed(2)} MB`,
		);
	}
	if (baselineBytes && baselineBytes > 0) {
		const pct = ((buf.length - baselineBytes) / baselineBytes) * 100;
		if (pct > maxWarnIncreasePct) {
			warnings.push(
				`APK grew by ${pct.toFixed(2)}% over baseline ${baselineBytes.toLocaleString()} bytes (threshold ${maxWarnIncreasePct}%)`,
			);
		}
	}

	return {
		path: filePath,
		fileBytes: buf.length,
		fileMB: Number((buf.length / 1e6).toFixed(2)),
		fileMiB: Number((buf.length / 1048576).toFixed(2)),
		entryCount: entries.length,
		totalCompressedBytes,
		totalUncompressedBytes,
		unaccountedGapBytes,
		abis: [...abis].sort(),
		nativeLibs: nativeLibs.sort(),
		duplicateNativeLibs,
		warnings,
		failures,
	};
}

if (import.meta.main) {
	const args = process.argv.slice(2);
	const apkPath = args.find((a) => !a.startsWith("--"));
	if (!apkPath) {
		console.error(
			"Usage: bun scripts/check-apk-size.ts <path-to-apk> [--baseline-bytes <n>] [--allow-multi-abi] [--json]",
		);
		process.exit(2);
	}
	const baseIdx = args.indexOf("--baseline-bytes");
	const baselineBytes =
		baseIdx !== -1 ? Number(args[baseIdx + 1]) : undefined;
	const arm64Only = !args.includes("--allow-multi-abi");
	const resolved = path.resolve(apkPath);
	const stat = statSync(resolved);
	const buf = readFileSync(resolved);
	const result = auditApkBuffer(resolved, buf, { arm64Only, baselineBytes });
	if (args.includes("--json")) {
		console.log(JSON.stringify(result, null, 2));
	} else {
		console.log(`APK: ${result.path}`);
		console.log(
			`Size: ${stat.size.toLocaleString()} bytes (${result.fileMB} MB / ${result.fileMiB} MiB)`,
		);
		console.log(`Entries: ${result.entryCount}`);
		console.log(
			`Compressed payloads: ${result.totalCompressedBytes.toLocaleString()} bytes | Uncompressed: ${result.totalUncompressedBytes.toLocaleString()} bytes`,
		);
		console.log(
			`Unaccounted gap/overhead: ${result.unaccountedGapBytes.toLocaleString()} bytes`,
		);
		console.log(`ABIs: ${result.abis.join(", ") || "none"}`);
		for (const w of result.warnings) console.warn(`WARN: ${w}`);
		for (const f of result.failures) console.error(`FAIL: ${f}`);
	}
	if (result.failures.length > 0) process.exit(1);
}
