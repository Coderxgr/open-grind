import { registerAccountCache } from "#lib/api/account-caches.ts";

export type TranslationLanguage = {
	code: string;
	name: string;
	rtl: boolean;
	modelInstalled: boolean;
	modelSizeBytes: number | null;
};

export type TranslationCapabilities = {
	engineId: string;
	engineName: string;
	available: boolean;
	offlineOnly: true;
	supportsAutoDetect: boolean;
	maxInputChars: number;
	reason: "ok" | "no-engine-bundled" | "model-required";
};

export type TranslationResult =
	| { ok: true; translatedText: string; detectedSourceLang: string | null }
	| {
			ok: false;
			code:
				| "engine-unavailable"
				| "model-required"
				| "unsupported-language"
				| "input-too-long"
				| "cancelled"
				| "failed";
	  };

export interface TranslationProvider {
	getCapabilities(): Promise<TranslationCapabilities>;
	listLanguages(): Promise<TranslationLanguage[]>;
	isModelInstalled(langCode: string): Promise<boolean>;
	translate(input: {
		text: string;
		sourceLang: string;
		targetLang: string;
		signal?: AbortSignal;
	}): Promise<TranslationResult>;
}

const PRIORITIZED_CODES = [
	"en",
	"hi",
	"es",
	"fr",
	"de",
	"it",
	"pt",
	"ar",
	"ru",
	"zh",
	"ja",
	"ko",
	"tr",
	"id",
	"bn",
	"ta",
	"te",
	"mr",
	"ur",
	"pa",
	"gu",
] as const;

export function isRtlLanguage(code: string): boolean {
	return code === "ar" || code === "ur" || code === "he" || code === "fa";
}

function languageName(code: string): string {
	try {
		return (
			new Intl.DisplayNames(["en"], { type: "language" }).of(code) ?? code
		);
	} catch {
		return code;
	}
}

/**
 * Prioritized languages (21 total; English and Hindi first).
 * No cloud fallback is permitted; models remain honestly marked uninstalled
 * until an approved local ARM64 translation engine is authorized and integrated.
 */
export const PRIORITIZED_LANGUAGES: readonly TranslationLanguage[] =
	PRIORITIZED_CODES.map((code) => ({
		code,
		name: languageName(code),
		rtl: isRtlLanguage(code),
		modelInstalled: false,
		modelSizeBytes: null,
	}));

export const MAX_TRANSLATION_INPUT_CHARS = 4_000;

export function evaluateModelStatus(langCode: string): {
	supported: boolean;
	installed: boolean;
	status: "unsupported" | "engine-required" | "not-installed" | "installed";
} {
	const supported = PRIORITIZED_LANGUAGES.some((l) => l.code === langCode);
	if (!supported) {
		return { supported: false, installed: false, status: "unsupported" };
	}
	return { supported: true, installed: false, status: "engine-required" };
}

/**
 * Ensures Locked Chat or App Lock contents never leak through translation previews.
 */
export function isTranslationPreviewSafe({
	isLockedChat,
	appLocked,
}: {
	isLockedChat: boolean;
	appLocked: boolean;
}): boolean {
	return !isLockedChat && !appLocked;
}

/**
 * Memory-only, account-scoped translation preferences and transient cache.
 * Cleared automatically on account switch so no translated text leaks across accounts.
 */
export class TranslationPrefsStore {
	enabled = true;
	defaultTargetLang = "en";
	autoDetect = true;
	wifiOnlyDownloads = true;
	#cache = new Map<string, string>();
	#profileId: string | null = null;

	constructor() {
		registerAccountCache({ reset: () => this.resetForAccountSwitch() });
	}

	setActiveProfile(profileId: string | null): void {
		if (this.#profileId !== profileId) {
			this.#cache.clear();
			this.#profileId = profileId;
		}
	}

	getCacheCount(): number {
		return this.#cache.size;
	}

	clearCache(): void {
		this.#cache.clear();
	}

	resetForAccountSwitch(): void {
		this.#cache.clear();
		this.#profileId = null;
	}
}

export const translationPrefs = new TranslationPrefsStore();

/**
 * Honest offline-only default provider:
 * - Zero network egress (never contacts external translation APIs)
 * - Zero fake translations
 * - Reports `engine-unavailable` cleanly until an approved local engine is integrated
 */
export class UnavailableOfflineTranslationProvider implements TranslationProvider {
	getCapabilities(): Promise<TranslationCapabilities> {
		return Promise.resolve({
			engineId: "none",
			engineName: "none",
			available: false,
			offlineOnly: true,
			supportsAutoDetect: false,
			maxInputChars: MAX_TRANSLATION_INPUT_CHARS,
			reason: "no-engine-bundled",
		});
	}

	listLanguages(): Promise<TranslationLanguage[]> {
		return Promise.resolve([...PRIORITIZED_LANGUAGES]);
	}

	isModelInstalled(): Promise<boolean> {
		return Promise.resolve(false);
	}

	translate({
		text,
		sourceLang,
		targetLang,
		signal,
	}: {
		text: string;
		sourceLang: string;
		targetLang: string;
		signal?: AbortSignal;
	}): Promise<TranslationResult> {
		if (signal?.aborted) {
			return Promise.resolve({ ok: false, code: "cancelled" });
		}
		if (text.length > MAX_TRANSLATION_INPUT_CHARS) {
			return Promise.resolve({ ok: false, code: "input-too-long" });
		}
		const validTarget = PRIORITIZED_LANGUAGES.some(
			(lang) => lang.code === targetLang,
		);
		const validSource =
			sourceLang === "auto" ||
			PRIORITIZED_LANGUAGES.some((lang) => lang.code === sourceLang);
		if (!validTarget || !validSource) {
			return Promise.resolve({ ok: false, code: "unsupported-language" });
		}
		return Promise.resolve({ ok: false, code: "engine-unavailable" });
	}
}

export const translationProvider: TranslationProvider =
	new UnavailableOfflineTranslationProvider();
