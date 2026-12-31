import z from "zod";

import { repairTabOrder } from "#lib/appearance/navigation.ts";
import {
	customThemeSchema,
	hexColorSchema,
	MAX_CUSTOM_THEMES,
	themeTokensSchema,
} from "#lib/appearance/themes.ts";
import { backdropBlurQualitySchema } from "#lib/blur/quality.ts";
import {
	enforceRecentLimit,
	MAX_SAVED_LOCATIONS,
	normalizeCoordKey,
	type SavedLocation,
	savedLocationSchema,
} from "#lib/browse/phase03/saved-locations.svelte.ts";
import {
	MAX_PHRASES_PER_ACCOUNT,
	normalizePhraseKey,
	type QuickReplyItem,
	quickReplyItemSchema,
} from "#lib/chat/phase02/quick-replies.svelte.ts";
import { gridSearchFiltersSchema } from "#lib/model/browse/grid/filters.ts";
import { rightNowFeedFiltersSchema } from "#lib/model/right-now/filters.ts";
import { languageTagSchema } from "#lib/platform/language-sync.ts";
import { unitSystemSchema } from "#lib/util/units.ts";

export const BACKUP_FORMAT_ID = "open-grind-backup";
export const BACKUP_FORMAT_VERSION = 2;
export const LEGACY_UNENCRYPTED_VERSION = 1;
export const MIN_PBKDF2_ITERATIONS = 310_000;
export const MAX_PBKDF2_ITERATIONS = 2_000_000;
export const MIN_BACKUP_PASSWORD_LEN = 12;
export const MAX_BACKUP_FILE_BYTES = 8 * 1024 * 1024; // 8 MiB safety bound

export type BackupCategoryKey =
	| "settings"
	| "savedLocations"
	| "savedPhrases";
export type RestoreConflictMode = "merge" | "replace";

const FORBIDDEN_BACKUP_KEYS = new Set([
	"password",
	"token",
	"accessToken",
	"refreshToken",
	"session",
	"sessionToken",
	"cookies",
	"authCookie",
	"apiKey",
	"fcmSecret",
	"pin",
	"pinHash",
	"pinVerifier",
	"biometricKey",
	"keyring",
	"keystoreKey",
	"lockedChats",
	"privateMessages",
	"backupPassword",
	"encryptionKey",
	"signedUrl",
	"botToken",
	"signingKey",
]);

export const backupCategoriesSchema = z.object({
	settings: z.boolean().optional(),
	savedLocations: z.boolean().optional(),
	savedPhrases: z.boolean().optional(),
	// Legacy v2 sub-category flags preserved for backward compatibility
	appearance: z.boolean().default(false),
	grid: z.boolean().default(false),
	browsePresets: z.boolean().default(false),
	quickReplies: z.boolean().default(false),
	archiveChats: z.boolean().default(false),
	favoriteFolders: z.boolean().default(false),
	places: z.boolean().default(false),
});

export type BackupCategories = z.infer<typeof backupCategoriesSchema>;

export const portableAppearanceSchema = z.object({
	themeSource: z.enum(["preset", "dynamic", "custom"]).optional(),
	themePresetId: z.string().max(64).optional(),
	activeCustomThemeId: z.string().max(128).nullable().optional(),
	customThemes: z
		.array(customThemeSchema)
		.max(MAX_CUSTOM_THEMES)
		.optional(),
	dynamicColorsEnabled: z.boolean().optional(),
	navBarStyle: z.enum(["floating", "docked"]).optional(),
	navTabOrder: z
		.unknown()
		.transform((v) => repairTabOrder(v))
		.optional(),
	showNavLabels: z.boolean().optional(),
	fontFamily: z.enum(["ibm-plex-sans", "system", "serif", "mono"]).optional(),
	fontSizePreset: z.enum(["small", "default", "large", "xl"]).optional(),
	animationMode: z.enum(["normal", "smooth", "reduced"]).optional(),
	chatBubbleShape: z.enum(["rounded", "soft", "compact"]).optional(),
	chatBubbleOpacity: z.number().finite().min(0.75).max(1).optional(),
	chatBubbleCustomIn: hexColorSchema.nullable().optional(),
	chatBubbleCustomOut: hexColorSchema.nullable().optional(),
	customThemeTokens: themeTokensSchema.optional(),
});

export const portableGridSchema = z.object({
	profileGridColumns: z.enum(["2", "3", "4", "5", "auto"]).optional(),
	cardDensity: z.enum(["comfortable", "compact"]).optional(),
	albumGridColumns: z.enum(["2", "3"]).optional(),
	browseViewMode: z.enum(["grid", "compact"]).optional(),
	gridSearchFilters: gridSearchFiltersSchema.optional(),
	rightNowFeedFilters: rightNowFeedFiltersSchema.optional(),
});

export const portableAppSettingsSchema = z.object({
	language: languageTagSchema.nullable().optional(),
	units: unitSystemSchema.optional(),
	backdropBlurQuality: backdropBlurQualitySchema.nullable().optional(),
	hapticFeedback: z.boolean().optional(),
	stayOnline: z.boolean().optional(),
	revealMessageRead: z.boolean().optional(),
	revealProfileViews: z.boolean().optional(),
	giphyConsent: z.boolean().optional(),
	autoUpdateLocation: z.boolean().optional(),
});

export const portableSavedPhrasePrefsSchema = z.object({
	showBar: z.boolean(),
	showAddButton: z.boolean(),
});

export const portableDownloadPrefsSchema = z.object({
	concurrency: z.number().int().min(1).max(5),
	wifiOnly: z.boolean(),
	autoRetry: z.boolean(),
	notifications: z.boolean(),
});

export const portablePrivacyPrefsSchema = z.object({
	screenshotMode: z.enum(["off", "sensitive", "all"]).optional(),
	recentAppsPrivacy: z.boolean().optional(),
	notificationPrivacyMode: z
		.enum(["full", "hide-content", "private"])
		.optional(),
});

export const backupPayloadSchema = z.object({
	version: z.literal(BACKUP_FORMAT_VERSION),
	createdAt: z.string().max(64),
	appVersion: z.string().max(64),
	scope: z.enum(["global", "account"]).optional(),
	accountScopeTag: z.string().max(64).nullable().optional(),
	categories: backupCategoriesSchema,
	appearance: portableAppearanceSchema.optional(),
	grid: portableGridSchema.optional(),
	appSettings: portableAppSettingsSchema.optional(),
	savedPhrasePrefs: portableSavedPhrasePrefsSchema.optional(),
	downloadPrefs: portableDownloadPrefsSchema.optional(),
	privacyPrefs: portablePrivacyPrefsSchema.optional(),
	places: z.array(savedLocationSchema).max(MAX_SAVED_LOCATIONS).optional(),
	savedPhrases: z
		.array(quickReplyItemSchema)
		.max(MAX_PHRASES_PER_ACCOUNT)
		.optional(),
	counts: z
		.object({
			settingsFields: z.number().int().min(0).optional(),
			savedLocations: z.number().int().min(0).optional(),
			savedPhrases: z.number().int().min(0).optional(),
		})
		.optional(),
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
	appearance: portableAppearanceSchema.optional(),
	grid: portableGridSchema.optional(),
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
	if (depth > 10 || obj === null || typeof obj !== "object") return false;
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

/** Computes an opaque non-reversible tag for account-scope verification (no raw PII). */
export async function computeAccountScopeTag(
	profileId: string | number | null | undefined,
): Promise<string | null> {
	if (profileId === null || profileId === undefined) return null;
	const clean = String(profileId).trim();
	if (!clean) return null;
	const data = new TextEncoder().encode(`open-grind-scope-v2:${clean}`);
	// eslint-disable-next-line no-restricted-syntax -- Web Crypto algorithm identifier
	const digest = await crypto.subtle.digest("SHA-256", data);
	const bytes = new Uint8Array(digest);
	return Array.from(bytes.slice(0, 8))
		.map((b) => b.toString(16).padStart(2, "0"))
		.join("");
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

export function availableCategoriesOf(
	result: RestoreParseResult,
): Record<BackupCategoryKey, boolean> {
	if (result.kind === "legacy-unencrypted") {
		return {
			settings: Boolean(
				result.payload.appearance || result.payload.grid,
			),
			savedLocations: false,
			savedPhrases: false,
		};
	}
	const p = result.payload;
	const hasSettings = Boolean(
		p.categories.settings ||
			p.appearance ||
			p.grid ||
			p.appSettings ||
			p.savedPhrasePrefs ||
			p.downloadPrefs ||
			p.privacyPrefs,
	);
	const hasLocations = Boolean(p.categories.savedLocations || p.places);
	const hasPhrases = Boolean(
		p.categories.savedPhrases || p.savedPhrases,
	);
	return {
		settings: hasSettings,
		savedLocations: hasLocations,
		savedPhrases: hasPhrases,
	};
}

/** Deterministic Saved Locations merge/replace preserving favourites & order limits. */
export function resolveRestoredLocations({
	existing,
	incoming,
	mode,
}: {
	existing: readonly SavedLocation[];
	incoming: readonly SavedLocation[];
	mode: RestoreConflictMode;
}): { next: SavedLocation[]; added: number; skippedDuplicates: number } {
	if (mode === "replace") {
		const next = enforceRecentLimit(
			incoming.map((loc, order) => ({ ...loc, order })),
		);
		return { next, added: next.length, skippedDuplicates: 0 };
	}
	const merged = [...existing];
	let added = 0;
	let skippedDuplicates = 0;
	for (const candidate of incoming) {
		const coordKey =
			candidate.lat !== null && candidate.lon !== null
				? normalizeCoordKey(candidate.lat, candidate.lon)
				: null;
		const exists = merged.some((cur) => {
			if (cur.geohash === candidate.geohash) return true;
			if (coordKey && cur.lat !== null && cur.lon !== null) {
				return normalizeCoordKey(cur.lat, cur.lon) === coordKey;
			}
			return false;
		});
		if (exists) {
			skippedDuplicates += 1;
		} else if (merged.length < MAX_SAVED_LOCATIONS) {
			merged.push({ ...candidate, order: merged.length });
			added += 1;
		}
	}
	return {
		next: enforceRecentLimit(merged),
		added,
		skippedDuplicates,
	};
}

/** Deterministic Saved Phrases merge/replace preserving Unicode, emoji, multiline, and limits. */
export function resolveRestoredPhrases({
	existing,
	incoming,
	mode,
}: {
	existing: readonly QuickReplyItem[];
	incoming: readonly QuickReplyItem[];
	mode: RestoreConflictMode;
}): { next: QuickReplyItem[]; added: number; skippedDuplicates: number } {
	if (mode === "replace") {
		const deduped: QuickReplyItem[] = [];
		const seen = new Set<string>();
		for (const item of incoming) {
			const key = normalizePhraseKey(item.content);
			if (!key || seen.has(key)) continue;
			seen.add(key);
			if (deduped.length >= MAX_PHRASES_PER_ACCOUNT) break;
			deduped.push({ ...item, order: deduped.length });
		}
		return { next: deduped, added: deduped.length, skippedDuplicates: 0 };
	}
	const merged = [...existing];
	const seen = new Set(merged.map((r) => normalizePhraseKey(r.content)));
	let added = 0;
	let skippedDuplicates = 0;
	for (const candidate of incoming) {
		const key = normalizePhraseKey(candidate.content);
		if (!key || seen.has(key)) {
			skippedDuplicates += 1;
			continue;
		}
		if (merged.length >= MAX_PHRASES_PER_ACCOUNT) break;
		seen.add(key);
		merged.push({ ...candidate, order: merged.length });
		added += 1;
	}
	return {
		next: merged.map((r, order) => ({ ...r, order })),
		added,
		skippedDuplicates,
	};
}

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
		let decryptedObj: unknown;
		try {
			decryptedObj = JSON.parse(plainText);
		} catch {
			throw new Error("corrupted-backup");
		}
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
