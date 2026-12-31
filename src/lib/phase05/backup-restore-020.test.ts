import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
	ALLOWED_APP_SETTING_KEYS,
	ALLOWED_APPEARANCE_KEYS,
	ALLOWED_GRID_KEYS,
	buildAndValidateRestorePlan,
	clearRecoveryMarker,
	filterAllowlisted,
	formatRestoreSummary,
	readRecoveryMarker,
	toPlainClone,
	writeRecoveryMarker,
} from "./backup-restore-state.ts";
import {
	type BackupPayload,
	createEncryptedBackup,
	decryptAndValidateBackup,
	resolveRestoredLocations,
	resolveRestoredPhrases,
} from "./backup.ts";

const TEST_PW = "TestBackupPass#2026!";

function samplePayload(): BackupPayload {
	return {
		version: 2,
		createdAt: "2026-12-30T05:00:00.000Z",
		appVersion: "0.1.0-rc.3",
		scope: "account",
		accountScopeTag: "0123456789abcdef",
		categories: {
			settings: true,
			savedLocations: true,
			savedPhrases: true,
			appearance: true,
			grid: true,
			browsePresets: true,
			quickReplies: true,
			archiveChats: false,
			favoriteFolders: false,
			places: true,
		},
		appearance: {
			themePresetId: "midnight",
			navBarStyle: "docked",
			navTabOrder: ["browse", "rightNow", "interest", "inbox"],
			customThemes: [],
		},
		grid: { profileGridColumns: "4", cardDensity: "compact" },
		appSettings: { units: "metric", hapticFeedback: false },
		places: [
			{
				id: "loc-1",
				label: "Home",
				geohash: "ts34g5h6j7k8",
				lat: 26.8357,
				lon: 75.8289,
				order: 0,
				createdAt: 1000,
				isFavorite: true,
				lastUsedAt: 1000,
				updatedAt: 1000,
			},
		],
		savedPhrases: [
			{
				id: "qr-1",
				title: "Hi emoji",
				content: "Hey 👋\nLooking now",
				categoryId: "uncategorized",
				order: 0,
				visible: true,
				createdAt: 1000,
				updatedAt: 1000,
			},
		],
	};
}

describe("Task 020 backup-restore-state & integrity", () => {
	beforeEach(() => clearRecoveryMarker());
	afterEach(() => clearRecoveryMarker());

	it("toPlainClone strips Proxy wrappers safely without DataCloneError", () => {
		const raw = { nested: { arr: [1, 2, 3], flag: true } };
		const proxied = new Proxy(raw, {});
		const cloned = toPlainClone(proxied);
		expect(cloned).toEqual(raw);
		expect(cloned).not.toBe(raw);
	});

	it("filterAllowlisted keeps approved keys and counts unknown/protected keys", () => {
		const res = filterAllowlisted(
			{
				themePresetId: "amber",
				navBarStyle: "floating",
				pinHash: "should-never-pass",
				unknownKey: "skip",
			},
			ALLOWED_APPEARANCE_KEYS,
		);
		expect(res.filtered).toEqual({
			themePresetId: "amber",
			navBarStyle: "floating",
		});
		expect(res.unsupported).toBe(2);
		expect(ALLOWED_GRID_KEYS.has("lockedChats")).toBe(false);
		expect(ALLOWED_APP_SETTING_KEYS.has("accessToken")).toBe(false);
	});

	it("validates plan before any write and blocks legacy v1 account categories", () => {
		expect(() =>
			buildAndValidateRestorePlan({
				preview: {
					kind: "legacy-unencrypted",
					warning: "unencrypted-legacy-backup",
					payload: {
						version: 1,
						appearance: { navBarStyle: "docked" },
					},
				},
				selection: {
					settings: false,
					savedLocations: true,
					savedPhrases: false,
				},
				mode: "merge",
				profileId: "123",
			}),
		).toThrow("unsupported-backup-format");

		const validPlan = buildAndValidateRestorePlan({
			preview: {
				kind: "encrypted",
				payload: samplePayload(),
				createdAt: "2026-12-30T05:00:00.000Z",
			},
			selection: {
				settings: true,
				savedLocations: true,
				savedPhrases: true,
			},
			mode: "merge",
			profileId: "123",
		});
		expect(validPlan.settingsKeysCount).toBe(8);
		expect(validPlan.locationsCount).toBe(1);
		expect(validPlan.phrasesCount).toBe(1);
	});

	it("handles repeated merges idempotently with accurate duplicate counts", () => {
		const p = samplePayload();
		const firstLoc = resolveRestoredLocations({
			existing: [],
			incoming: p.places!,
			mode: "merge",
		});
		expect(firstLoc.added).toBe(1);
		const secondLoc = resolveRestoredLocations({
			existing: firstLoc.next,
			incoming: p.places!,
			mode: "merge",
		});
		expect(secondLoc.added).toBe(0);
		expect(secondLoc.skippedDuplicates).toBe(1);

		const firstPhrases = resolveRestoredPhrases({
			existing: [],
			incoming: p.savedPhrases!,
			mode: "merge",
		});
		expect(firstPhrases.added).toBe(1);
		expect(firstPhrases.next[0]?.content).toBe("Hey 👋\nLooking now");
		const secondPhrases = resolveRestoredPhrases({
			existing: firstPhrases.next,
			incoming: p.savedPhrases!,
			mode: "merge",
		});
		expect(secondPhrases.added).toBe(0);
		expect(secondPhrases.skippedDuplicates).toBe(1);
	});

	it("persists and clears durable recovery marker without storing secrets", () => {
		writeRecoveryMarker({
			at: 123456,
			stage: "locations-write",
			category: "savedLocations",
			mode: "merge",
			errorCode: "storage-write-failed",
		});
		const read = readRecoveryMarker();
		expect(read?.stage).toBe("locations-write");
		clearRecoveryMarker();
		expect(readRecoveryMarker()).toBeNull();
	});

	it("round-trips encrypted v2 backup and rejects wrong password / tampering", async () => {
		const env = await createEncryptedBackup({
			payload: samplePayload(),
			password: TEST_PW,
		});
		const raw = JSON.stringify(env);
		const parsed = await decryptAndValidateBackup({
			rawJson: raw,
			password: TEST_PW,
		});
		expect(parsed.kind).toBe("encrypted");

		await expect(
			decryptAndValidateBackup({
				rawJson: raw,
				password: "WrongPassword#1234",
			}),
		).rejects.toThrow("decrypt-failed");

		const tampered = {
			...env,
			ciphertext: env.ciphertext.slice(0, -4) + "AAAA",
		};
		await expect(
			decryptAndValidateBackup({
				rawJson: JSON.stringify(tampered),
				password: TEST_PW,
			}),
		).rejects.toThrow("decrypt-failed");
	});

	it("formats summary counts cleanly", () => {
		const summary = formatRestoreSummary([
			{
				category: "savedPhrases",
				imported: 2,
				updated: 0,
				unchanged: 1,
				skippedDuplicates: 3,
				unsupported: 0,
				failed: 0,
			},
		]);
		expect(summary).toContain("Saved Phrases");
		expect(summary).toContain("2 imported");
		expect(summary).toContain("3 duplicates skipped");
	});
});
