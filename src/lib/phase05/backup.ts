import z from "zod";

import { repairTabOrder } from "#lib/appearance/navigation.ts";
import { hexColorSchema, themeTokensSchema } from "#lib/appearance/themes.ts";

export const BACKUP_FORMAT_ID = "open-grind-backup";
export const BACKUP_FORMAT_VERSION = 2;
export const LEGACY_UNENCRYPTED_VERSION = 1;
export const MIN_PBKDF2_ITERATIONS = 310_000;
export const MAX_PBKDF2_ITERATIONS = 2_000_000;
export const MIN_BACKUP_PASSWORD_LEN = 12;
export const MAX_BACKUP_FILE_BYTES = 8 * 1024 * 1024; // 8 MiB safety bound

const FORBIDDEN_BACKUP_KEYS = new Set([
	"password",
	"token",
	"accessToken",
	"refreshToken",
	"session",
	"cookies",
	"apiKey",
	"fcmSecret",
	"pin",
	"pinHash",
	"biometricKey",
	"keyring",
	"lockedChats",
	"privateMessages",
	"backupPassword",
	"encryptionKey",
]);

export const backupCategoriesSchema = z.object({
	appearance: z.boolean().default(true),
	grid: z.boolean().default(true),
	browsePresets: z.boolean().default(true),
	quickReplies: z.boolean().default(true),
	archiveChats: z.boolean().default(true),
	favoriteFolders: z.boolean().default(true),
	// Saved locations MUST remain excluded by default (`places: false`).
	places: z.boolean().default(false),
});

export type BackupCategories = z.infer<typeof backupCategoriesSchema>;

export const backupPayloadSchema = z.object({
	version: z.literal(BACKUP_FORMAT_VERSION),
	createdAt: z.string(),
	appVersion: z.string().max(64),
	categories: backupCategoriesSchema,
	appearance: z
		.object({
			themeSource: z.enum(["preset", "dynamic", "custom"]).optional(),
			themePresetId: z.string().max(64).optional(),
			dynamicColorsEnabled: z.boolean().optional(),
			navBarStyle: z.enum(["floating", "docked"]).optional(),
			navTabOrder: z
				.unknown()
				.transform((v) => repairTabOrder(v))
				.optional(),
			showNavLabels: z.boolean().optional(),
			fontFamily: z
				.enum(["ibm-plex-sans", "system", "serif", "mono"])
				.optional(),
			fontSizePreset: z
				.enum(["small", "default", "large", "xl"])
				.optional(),
			animationMode: z.enum(["normal", "smooth", "reduced"]).optional(),
			chatBubbleShape: z.enum(["rounded", "soft", "compact"]).optional(),
			chatBubbleOpacity: z.number().finite().min(0.75).max(1).optional(),
			chatBubbleCustomIn: hexColorSchema.nullable().optional(),
			chatBubbleCustomOut: hexColorSchema.nullable().optional(),
			customThemeTokens: themeTokensSchema.optional(),
		})
		.optional(),
	grid: z
		.object({
			profileGridColumns: z.enum(["2", "3", "4", "5", "auto"]).optional(),
			cardDensity: z.enum(["comfortable", "compact"]).optional(),
			albumGridColumns: z.enum(["2", "3"]).optional(),
			browseViewMode: z.enum(["grid", "compact"]).optional(),
		})
		.optional(),
	places: z.array(z.unknown()).max(50).optional(),
});

export type BackupPayload = z.infer<typeof backupPayloadSchema>;

export const encryptedEnvelopeSchema = z.object({
	format: z.literal(BACKUP_FORMAT_ID),
	version: z.literal(BACKUP_FORMAT_VERSION),
	encrypted: z.literal(true),
	alg: z.literal("AES-256-GCM"),
	kdf: z.literal("PBKDF2-HMAC-SHA256"),
	iterations: z
		.number()
		.int()
		.min(MIN_PBKDF2_ITERATIONS)
		.max(MAX_PBKDF2_ITERATIONS),
	salt: z.string().min(16).max(128),
	nonce: z.string().min(12).max(64),
	createdAt: z.string().max(64),
	ciphertext: z.string().min(16).max(MAX_BACKUP_FILE_BYTES),
});

export type EncryptedBackupEnvelope = z.infer<typeof encryptedEnvelopeSchema>;

const legacyUnencryptedSchema = z.object({
	version: z.literal(LEGACY_UNENCRYPTED_VERSION),
	encrypted: z.literal(false).optional(),
	appearance: z.record(z.string(), z.unknown()).optional(),
	grid: z.record(z.string(), z.unknown()).optional(),
});

function bytesToBase64(bytes: Uint8Array): string {
	let binary = "";
	for (let i = 0; i < bytes.length; i++) {
		binary += String.fromCharCode(bytes[i]!);
	}
	return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
	const binary = atob(b64);
	const buf = new ArrayBuffer(binary.length);
	const out = new Uint8Array(buf);
	for (let i = 0; i < binary.length; i++) {
		out[i] = binary.charCodeAt(i);
	}
	return out;
}

function containsForbiddenKey(obj: unknown, depth = 0): boolean {
	if (depth > 8 || obj === null || typeof obj !== "object") return false;
	for (const [key, value] of Object.entries(obj)) {
		if (FORBIDDEN_BACKUP_KEYS.has(key)) return true;
		if (containsForbiddenKey(value, depth + 1)) return true;
	}
	return false;
}

function buildAad(meta: {
	format: string;
	version: number;
	alg: string;
	kdf: string;
	iterations: number;
}): Uint8Array<ArrayBuffer> {
	const text = `${meta.format}|${meta.version}|${meta.alg}|${meta.kdf}|${meta.iterations}`;
	const encoded = new TextEncoder().encode(text);
	const buf = new ArrayBuffer(encoded.byteLength);
	const out = new Uint8Array(buf);
	out.set(encoded);
	return out;
}

async function deriveAesKey({
	password,
	salt,
	iterations,
}: {
	password: string;
	salt: Uint8Array<ArrayBuffer>;
	iterations: number;
}): Promise<CryptoKey> {
	const pwBytes = new TextEncoder().encode(password);
	const keyMaterial = await crypto.subtle.importKey(
		"raw",
		pwBytes,
		"PBKDF2",
		false,
		["deriveKey"],
	);
	try {
		/* eslint-disable no-restricted-syntax -- Web Crypto algorithm identifiers */
		return await crypto.subtle.deriveKey(
			{ name: "PBKDF2", salt, iterations, hash: "SHA-256" },
			keyMaterial,
			{ name: "AES-GCM", length: 256 },
			false,
			["encrypt", "decrypt"],
		);
		/* eslint-enable no-restricted-syntax */
	} finally {
		pwBytes.fill(0);
	}
}

export function buildBackupFilename(date = new Date()): string {
	const iso = date.toISOString().slice(0, 10);
	const stamp = date.toISOString().slice(11, 19).replaceAll(":", "");
	// eslint-disable-next-line no-restricted-syntax -- canonical backup filename format
	return `OpenGrind-backup-${iso}-${stamp}.rgbackup.json`;
}

export function isSupportedBackupFilename(name: string): boolean {
	return (
		/^OpenGrind-backup-.*\.(rgbackup\.json|json)$/i.test(name) ||
		/^GrindFlow-backup-.*\.(rgbackup\.json|json)$/i.test(name)
	);
}

export async function createEncryptedBackup({
	payload,
	password,
	iterations = MIN_PBKDF2_ITERATIONS,
}: {
	payload: BackupPayload;
	password: string;
	iterations?: number;
}): Promise<EncryptedBackupEnvelope> {
	if (password.length < MIN_BACKUP_PASSWORD_LEN) {
		throw new Error("password-too-short");
	}
	if (
		!Number.isInteger(iterations) ||
		iterations < MIN_PBKDF2_ITERATIONS ||
		iterations > MAX_PBKDF2_ITERATIONS
	) {
		throw new Error("invalid-kdf-iterations");
	}
	if (containsForbiddenKey(payload)) {
		throw new Error("forbidden-backup-field");
	}
	const validated = backupPayloadSchema.parse(payload);
	const saltBuf = new ArrayBuffer(16);
	const nonceBuf = new ArrayBuffer(12);
	const salt = crypto.getRandomValues(new Uint8Array(saltBuf));
	const nonce = crypto.getRandomValues(new Uint8Array(nonceBuf));
	/* eslint-disable no-restricted-syntax -- Web Crypto algorithm identifiers */
	const aad = buildAad({
		format: BACKUP_FORMAT_ID,
		version: BACKUP_FORMAT_VERSION,
		alg: "AES-256-GCM",
		kdf: "PBKDF2-HMAC-SHA256",
		iterations,
	});
	const key = await deriveAesKey({ password, salt, iterations });
	const plaintext = new TextEncoder().encode(JSON.stringify(validated));
	const ciphertextBuf = await crypto.subtle.encrypt(
		{ name: "AES-GCM", iv: nonce, additionalData: aad, tagLength: 128 },
		key,
		plaintext,
	);
	plaintext.fill(0);
	return {
		format: BACKUP_FORMAT_ID,
		version: BACKUP_FORMAT_VERSION,
		encrypted: true,
		alg: "AES-256-GCM",
		kdf: "PBKDF2-HMAC-SHA256",
		iterations,
		salt: bytesToBase64(salt),
		nonce: bytesToBase64(nonce),
		createdAt: validated.createdAt,
		ciphertext: bytesToBase64(new Uint8Array(ciphertextBuf)),
	};
	/* eslint-enable no-restricted-syntax */
}

export type RestoreParseResult =
	| { kind: "encrypted"; payload: BackupPayload; createdAt: string }
	| {
			kind: "legacy-unencrypted";
			warning: "unencrypted-legacy-backup";
			payload: z.infer<typeof legacyUnencryptedSchema>;
	  };

export async function decryptAndValidateBackup({
	rawJson,
	password,
}: {
	rawJson: string;
	password: string | null;
}): Promise<RestoreParseResult> {
	if (rawJson.length > MAX_BACKUP_FILE_BYTES) {
		throw new Error("backup-too-large");
	}
	let parsedJson: unknown;
	try {
		parsedJson = JSON.parse(rawJson);
	} catch {
		throw new Error("invalid-backup-json");
	}

	const envCheck = encryptedEnvelopeSchema.safeParse(parsedJson);
	if (envCheck.success) {
		if (!password) throw new Error("password-required");
		const env = envCheck.data;
		const salt = base64ToBytes(env.salt);
		const nonce = base64ToBytes(env.nonce);
		const ciphertext = base64ToBytes(env.ciphertext);
		if (salt.byteLength !== 16 || nonce.byteLength !== 12) {
			throw new Error("invalid-crypto-params");
		}
		const aad = buildAad({
			format: env.format,
			version: env.version,
			alg: env.alg,
			kdf: env.kdf,
			iterations: env.iterations,
		});
		const key = await deriveAesKey({
			password,
			salt,
			iterations: env.iterations,
		});
		let plainBuf: ArrayBuffer;
		try {
			plainBuf = await crypto.subtle.decrypt(
				{
					// eslint-disable-next-line no-restricted-syntax -- Web Crypto algorithm identifier
					name: "AES-GCM",
					iv: nonce,
					additionalData: aad,
					tagLength: 128,
				},
				key,
				ciphertext,
			);
		} catch {
			throw new Error("decrypt-failed");
		}
		const plainText = new TextDecoder().decode(plainBuf);
		const decryptedObj: unknown = JSON.parse(plainText);
		if (containsForbiddenKey(decryptedObj)) {
			throw new Error("forbidden-backup-field");
		}
		const payload = backupPayloadSchema.parse(decryptedObj);
		return { kind: "encrypted", payload, createdAt: env.createdAt };
	}

	const legacyCheck = legacyUnencryptedSchema.safeParse(parsedJson);
	if (legacyCheck.success) {
		if (containsForbiddenKey(legacyCheck.data)) {
			throw new Error("forbidden-backup-field");
		}
		return {
			kind: "legacy-unencrypted",
			warning: "unencrypted-legacy-backup",
			payload: legacyCheck.data,
		};
	}

	throw new Error("unsupported-backup-format");
}
