import { describe, expect, it } from "vitest";

import {
	BACKUP_FORMAT_VERSION,
	type BackupPayload,
	buildBackupFilename,
	createEncryptedBackup,
	decryptAndValidateBackup,
	isSupportedBackupFilename,
	MIN_PBKDF2_ITERATIONS,
} from "./backup.ts";

const samplePayload: BackupPayload = {
	version: BACKUP_FORMAT_VERSION,
	createdAt: "2026-12-28T10:00:00.000Z",
	appVersion: "0.1.0-rc.3-dev",
	categories: {
		appearance: true,
		grid: true,
		browsePresets: true,
		quickReplies: true,
		archiveChats: true,
		favoriteFolders: true,
		places: false,
	},
	appearance: {
		themePresetId: "amoled-black",
		navBarStyle: "floating",
		chatBubbleOpacity: 0.9,
	},
	grid: { profileGridColumns: "4", cardDensity: "compact" },
};

describe("F29 encrypted backup & restore", () => {
	it("round-trips AES-256-GCM + PBKDF2-HMAC-SHA256 (310,000 iterations) with unique salts and nonces", async () => {
		const pw = "super-strong-test-passphrase-123";
		const b1 = await createEncryptedBackup({
			payload: samplePayload,
			password: pw,
		});
		const b2 = await createEncryptedBackup({
			payload: samplePayload,
			password: pw,
		});

		expect(b1.alg).toBe("AES-256-GCM");
		expect(b1.kdf).toBe("PBKDF2-HMAC-SHA256");
		expect(b1.iterations).toBeGreaterThanOrEqual(MIN_PBKDF2_ITERATIONS);
		expect(b1.salt).not.toBe(b2.salt);
		expect(b1.nonce).not.toBe(b2.nonce);
		expect(b1.ciphertext).not.toBe(b2.ciphertext);

		const restored = await decryptAndValidateBackup({
			rawJson: JSON.stringify(b1),
			password: pw,
		});
		expect(restored.kind).toBe("encrypted");
		if (restored.kind === "encrypted") {
			expect(restored.payload.categories.places).toBe(false);
			expect(restored.payload.appearance?.themePresetId).toBe(
				"amoled-black",
			);
			expect(restored.payload.grid?.profileGridColumns).toBe("4");
		}
	}, 15_000);

	it("rejects wrong passwords, tampered ciphertext, tampered AAD, weak passwords, and forbidden keys", async () => {
		const pw = "correct-passphrase-9999";
		const env = await createEncryptedBackup({
			payload: samplePayload,
			password: pw,
		});

		// Wrong password
		await expect(
			decryptAndValidateBackup({
				rawJson: JSON.stringify(env),
				password: "wrong-passphrase-9999",
			}),
		).rejects.toThrow("decrypt-failed");

		// Tampered ciphertext
		const badCipher = {
			...env,
			ciphertext:
				env.ciphertext.slice(0, -2) +
				(env.ciphertext.endsWith("AA") ? "BB" : "AA"),
		};
		await expect(
			decryptAndValidateBackup({
				rawJson: JSON.stringify(badCipher),
				password: pw,
			}),
		).rejects.toThrow("decrypt-failed");

		// Tampered AAD metadata (iterations)
		const badAad = { ...env, iterations: env.iterations + 1 };
		await expect(
			decryptAndValidateBackup({
				rawJson: JSON.stringify(badAad),
				password: pw,
			}),
		).rejects.toThrow("decrypt-failed");

		// Weak password
		await expect(
			createEncryptedBackup({
				payload: samplePayload,
				password: "short",
			}),
		).rejects.toThrow("password-too-short");

		// Forbidden secret field
		await expect(
			createEncryptedBackup({
				payload: {
					...samplePayload,
					token: "leak",
				} as unknown as BackupPayload,
				password: pw,
			}),
		).rejects.toThrow("forbidden-backup-field");
	}, 20_000);

	it("supports legacy unencrypted v1 detection with warning and recognizes OpenGrind & GrindFlow filenames", async () => {
		const legacy = await decryptAndValidateBackup({
			rawJson: JSON.stringify({
				version: 1,
				encrypted: false,
				grid: { cardDensity: "compact" },
			}),
			password: null,
		});
		expect(legacy.kind).toBe("legacy-unencrypted");
		if (legacy.kind === "legacy-unencrypted") {
			expect(legacy.warning).toBe("unencrypted-legacy-backup");
		}
		expect(isSupportedBackupFilename(buildBackupFilename())).toBe(true);
		expect(
			isSupportedBackupFilename(
				"GrindFlow-backup-2026-01-01.rgbackup.json",
			),
		).toBe(true);
	});
});
