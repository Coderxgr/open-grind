import { describe, expect, it } from "vitest";

import type { SavedLocation } from "#lib/browse/phase03/saved-locations.svelte.ts";
import type { QuickReplyItem } from "#lib/chat/phase02/quick-replies.svelte.ts";
import {
	availableCategoriesOf,
	BACKUP_FORMAT_VERSION,
	type BackupPayload,
	computeAccountScopeTag,
	createEncryptedBackup,
	decryptAndValidateBackup,
	resolveRestoredLocations,
	resolveRestoredPhrases,
} from "./backup.ts";

const TEST_PASSPHRASE = "SyntheticUnitFixture!Passphrase#2026";

const sampleLocations: SavedLocation[] = [
	{
		id: "l1",
		label: "North Park",
		geohash: "ts9z01bcdefg",
		lat: 26.85,
		lon: 75.81,
		order: 0,
		createdAt: 1000,
		isFavorite: true,
		lastUsedAt: 1000,
		updatedAt: 1000,
	},
	{
		id: "l2",
		label: "Station Hub",
		geohash: "ts9z02bcdefg",
		lat: 26.91,
		lon: 75.79,
		order: 1,
		createdAt: 2000,
		isFavorite: false,
		lastUsedAt: 2000,
		updatedAt: 2000,
	},
	{
		id: "l3",
		label: "River Walk",
		geohash: "ts9z03bcdefg",
		lat: 26.88,
		lon: 75.86,
		order: 2,
		createdAt: 3000,
		isFavorite: false,
		lastUsedAt: 3000,
		updatedAt: 3000,
	},
];

const samplePhrases: QuickReplyItem[] = [
	{
		id: "p1",
		title: "Hey",
		content: "Hey! 👋",
		categoryId: "uncategorized",
		order: 0,
		visible: true,
		createdAt: 1000,
		updatedAt: 1000,
	},
	{
		id: "p2",
		title: "Hindi",
		content: "नमस्ते, कैसे हो?",
		categoryId: "uncategorized",
		order: 1,
		visible: true,
		createdAt: 1100,
		updatedAt: 1100,
	},
	{
		id: "p3",
		title: "Multiline",
		content: "Line one\nLine two",
		categoryId: "uncategorized",
		order: 2,
		visible: true,
		createdAt: 1200,
		updatedAt: 1200,
	},
];

describe("Selective Encrypted Backup & Restore v2 (BACKUP-01..16, RESTORE-01..30)", () => {
	it("round-trips all 7 non-empty category combinations with zero plaintext leakage", async () => {
		const combos = [
			[true, true, true],
			[true, false, false],
			[false, true, false],
			[false, false, true],
			[true, true, false],
			[true, false, true],
			[false, true, true],
		] as const;
		const scopeTag = await computeAccountScopeTag("acct-synthetic-1");
		for (const [settings, savedLocations, savedPhrases] of combos) {
			const payload: BackupPayload = {
				version: BACKUP_FORMAT_VERSION,
				createdAt: "2026-12-30T03:00:00.000Z",
				appVersion: "0.1.0-rc.3",
				scope: savedLocations || savedPhrases ? "account" : "global",
				accountScopeTag:
					savedLocations || savedPhrases ? scopeTag : null,
				categories: {
					settings,
					savedLocations,
					savedPhrases,
					appearance: settings,
					grid: settings,
					browsePresets: settings,
					quickReplies: savedPhrases,
					archiveChats: false,
					favoriteFolders: false,
					places: savedLocations,
				},
				...(settings
					? {
							appearance: {
								themePresetId: "amoled-black",
								navBarStyle: "docked" as const,
							},
							grid: {
								profileGridColumns: "4" as const,
								cardDensity: "compact" as const,
							},
							savedPhrasePrefs: {
								showBar: true,
								showAddButton: false,
							},
							downloadPrefs: {
								concurrency: 3,
								wifiOnly: true,
								autoRetry: true,
								notifications: true,
							},
						}
					: {}),
				...(savedLocations ? { places: sampleLocations } : {}),
				...(savedPhrases ? { savedPhrases: samplePhrases } : {}),
			};
			const env = await createEncryptedBackup({
				payload,
				password: TEST_PASSPHRASE,
			});
			const serialized = JSON.stringify(env);
			expect(serialized).not.toContain("North Park");
			expect(serialized).not.toContain("नमस्ते");
			expect(serialized).not.toContain(TEST_PASSPHRASE);

			const restored = await decryptAndValidateBackup({
				rawJson: serialized,
				password: TEST_PASSPHRASE,
			});
			expect(restored.kind).toBe("encrypted");
			const avail = availableCategoriesOf(restored);
			expect(avail).toEqual({
				settings,
				savedLocations,
				savedPhrases,
			});
		}
	}, 30_000);

	it("merges and replaces Saved Locations with deterministic dedup", () => {
		const existing = [sampleLocations[0]!];
		const merged = resolveRestoredLocations({
			existing,
			incoming: sampleLocations,
			mode: "merge",
		});
		expect(merged.added).toBe(2);
		expect(merged.skippedDuplicates).toBe(1);
		expect(merged.next.length).toBe(3);

		const replaced = resolveRestoredLocations({
			existing,
			incoming: [sampleLocations[2]!],
			mode: "replace",
		});
		expect(replaced.next.map((l) => l.id)).toEqual(["l3"]);
	});

	it("merges and replaces Saved Phrases preserving Unicode, emoji, and multiline", () => {
		const existing = [samplePhrases[0]!];
		const merged = resolveRestoredPhrases({
			existing,
			incoming: [
				{ ...samplePhrases[0]!, id: "dup", content: "hey! 👋" },
				samplePhrases[1]!,
				samplePhrases[2]!,
			],
			mode: "merge",
		});
		expect(merged.skippedDuplicates).toBe(1);
		expect(merged.added).toBe(2);
		expect(merged.next.some((p) => p.content === "नमस्ते, कैसे हो?")).toBe(
			true,
		);
		expect(merged.next.some((p) => p.content === "Line one\nLine two")).toBe(
			true,
		);

		const replaced = resolveRestoredPhrases({
			existing,
			incoming: [samplePhrases[1]!],
			mode: "replace",
		});
		expect(replaced.next.length).toBe(1);
		expect(replaced.next[0]?.content).toBe("नमस्ते, कैसे हो?");
	});

	it("computes opaque non-PII account scope tags", async () => {
		const t1 = await computeAccountScopeTag("123456789");
		const t2 = await computeAccountScopeTag("987654321");
		expect(t1).not.toBe(t2);
		expect(t1).not.toContain("123456789");
		expect(t1?.length).toBe(16);
	});
});
