import type {
	BackupCategoryKey,
	RestoreConflictMode,
	RestoreParseResult,
} from "./backup.ts";

export type RestoreUiState =
	| "IDLE"
	| "VALIDATING"
	| "READY"
	| "RESTORING"
	| "SUCCESS"
	| "FAILED_ROLLED_BACK"
	| "RECOVERY_REQUIRED";

export interface CategoryRestoreStats {
	category: BackupCategoryKey;
	imported: number;
	updated: number;
	unchanged: number;
	skippedDuplicates: number;
	unsupported: number;
	failed: number;
}

export interface RestoreDiagnostic {
	stage:
		| "plan-validation"
		| "snapshot"
		| "settings-write"
		| "locations-write"
		| "phrases-write"
		| "verification"
		| "account-switch"
		| "rollback";
	category: BackupCategoryKey | "all";
	mode: RestoreConflictMode;
	errorCode: string;
	rollbackVerified: boolean;
}

export interface RestoreOutcome {
	state: "SUCCESS" | "FAILED_ROLLED_BACK" | "RECOVERY_REQUIRED";
	stats: CategoryRestoreStats[];
	summary: string;
	diagnostic?: RestoreDiagnostic;
}

export interface RestorePlan {
	version: number;
	mode: RestoreConflictMode;
	selected: Record<BackupCategoryKey, boolean>;
	encrypted: boolean;
	accountScopeTag: string | null;
	settingsKeysCount: number;
	locationsCount: number;
	phrasesCount: number;
}

const RECOVERY_STORAGE_KEY = "opengrind.backup.recoveryRequired.v1";

/** Never stores decrypted backup contents, passwords, phrases, or coordinates. */
export interface RecoveryMarker {
	at: number;
	stage: RestoreDiagnostic["stage"];
	category: RestoreDiagnostic["category"];
	mode: RestoreConflictMode;
	errorCode: string;
}

export function readRecoveryMarker(): RecoveryMarker | null {
	if (typeof localStorage === "undefined") return null;
	try {
		const raw = localStorage.getItem(RECOVERY_STORAGE_KEY);
		if (!raw) return null;
		const parsed = JSON.parse(raw) as Partial<RecoveryMarker>;
		if (
			typeof parsed.at === "number" &&
			typeof parsed.stage === "string" &&
			typeof parsed.category === "string" &&
			(parsed.mode === "merge" || parsed.mode === "replace") &&
			typeof parsed.errorCode === "string"
		) {
			return parsed as RecoveryMarker;
		}
		return null;
	} catch {
		return null;
	}
}

export function writeRecoveryMarker(marker: RecoveryMarker): void {
	if (typeof localStorage === "undefined") return;
	try {
		localStorage.setItem(RECOVERY_STORAGE_KEY, JSON.stringify(marker));
	} catch {
		// Best-effort durable flag.
	}
}

export function clearRecoveryMarker(): void {
	if (typeof localStorage === "undefined") return;
	try {
		localStorage.removeItem(RECOVERY_STORAGE_KEY);
	} catch {
		// Ignore cleanup errors.
	}
}

/**
 * Strips Svelte 5 `$state` proxies and returns a plain JSON-safe clone
 * so `structuredClone()` can never throw `DataCloneError`.
 */
export function toPlainClone<T>(value: T): T {
	return JSON.parse(JSON.stringify(value)) as T;
}

export const ALLOWED_APPEARANCE_KEYS = new Set([
	"themeSource",
	"themePresetId",
	"activeCustomThemeId",
	"customThemes",
	"dynamicColorsEnabled",
	"navBarStyle",
	"navTabOrder",
	"showNavLabels",
	"fontFamily",
	"fontSizePreset",
	"animationMode",
	"chatBubbleShape",
	"chatBubbleOpacity",
	"chatBubbleCustomIn",
	"chatBubbleCustomOut",
]);

export const ALLOWED_GRID_KEYS = new Set([
	"profileGridColumns",
	"cardDensity",
	"albumGridColumns",
	"browseViewMode",
	"gridSearchFilters",
	"rightNowFeedFilters",
]);

export const ALLOWED_APP_SETTING_KEYS = new Set([
	"language",
	"units",
	"backdropBlurQuality",
	"hapticFeedback",
	"stayOnline",
	"revealMessageRead",
	"revealProfileViews",
	"giphyConsent",
	"autoUpdateLocation",
]);

export function filterAllowlisted<T extends Record<string, unknown>>(
	input: T | undefined,
	allowlist: ReadonlySet<string>,
): { filtered: Record<string, unknown>; unsupported: number } {
	const filtered: Record<string, unknown> = {};
	let unsupported = 0;
	if (!input || typeof input !== "object") return { filtered, unsupported };
	for (const [key, value] of Object.entries(input)) {
		if (value === undefined) continue;
		if (allowlist.has(key)) {
			filtered[key] = toPlainClone(value);
		} else {
			unsupported += 1;
		}
	}
	return { filtered, unsupported };
}

export function buildAndValidateRestorePlan({
	preview,
	selection,
	mode,
	profileId,
}: {
	preview: RestoreParseResult;
	selection: Record<BackupCategoryKey, boolean>;
	mode: RestoreConflictMode;
	profileId: string | null;
}): RestorePlan {
	if (mode !== "merge" && mode !== "replace") {
		throw new Error("invalid-restore-mode");
	}
	if (
		!selection.settings &&
		!selection.savedLocations &&
		!selection.savedPhrases
	) {
		throw new Error("no-category-selected");
	}
	if (
		(selection.savedLocations || selection.savedPhrases) &&
		(!profileId || !profileId.trim())
	) {
		throw new Error("account-required");
	}
	if (preview.kind === "legacy-unencrypted") {
		if (selection.savedLocations || selection.savedPhrases) {
			throw new Error("unsupported-backup-format");
		}
		const aCount = Object.keys(preview.payload.appearance ?? {}).length;
		const gCount = Object.keys(preview.payload.grid ?? {}).length;
		return {
			version: 1,
			mode,
			selected: { ...selection },
			encrypted: false,
			accountScopeTag: null,
			settingsKeysCount: aCount + gCount,
			locationsCount: 0,
			phrasesCount: 0,
		};
	}
	const p = preview.payload;
	const settingsKeysCount =
		Object.keys(p.appearance ?? {}).length +
		Object.keys(p.grid ?? {}).length +
		Object.keys(p.appSettings ?? {}).length +
		Object.keys(p.savedPhrasePrefs ?? {}).length +
		Object.keys(p.downloadPrefs ?? {}).length +
		Object.keys(p.privacyPrefs ?? {}).length;
	return {
		version: p.version,
		mode,
		selected: { ...selection },
		encrypted: true,
		accountScopeTag: p.accountScopeTag ?? null,
		settingsKeysCount,
		locationsCount: p.places?.length ?? 0,
		phrasesCount: p.savedPhrases?.length ?? 0,
	};
}

export function formatRestoreSummary(
	stats: readonly CategoryRestoreStats[],
): string {
	/* eslint-disable no-restricted-syntax -- sanitized structured diagnostic summary tokens */
	const parts: string[] = [];
	for (const s of stats) {
		const label =
			s.category === "settings"
				? "Settings"
				: s.category === "savedLocations"
					? "Saved Locations"
					: "Saved Phrases";
		const details: string[] = [];
		if (s.imported > 0) details.push(`${s.imported} imported`);
		if (s.updated > 0) details.push(`${s.updated} updated`);
		if (s.unchanged > 0) details.push(`${s.unchanged} unchanged`);
		if (s.skippedDuplicates > 0)
			details.push(`${s.skippedDuplicates} duplicates skipped`);
		if (s.unsupported > 0) details.push(`${s.unsupported} unsupported`);
		parts.push(
			details.length > 0 ? `${label} (${details.join(", ")})` : label,
		);
	}
	return parts.join("; ");
	/* eslint-enable no-restricted-syntax */
}
