import { describe, expect, it, vi } from "vitest";

import {
	evaluateModelStatus,
	isRtlLanguage,
	isTranslationPreviewSafe,
	MAX_TRANSLATION_INPUT_CHARS,
	PRIORITIZED_LANGUAGES,
	TranslationPrefsStore,
	UnavailableOfflineTranslationProvider,
} from "./translation";

describe("F09 offline translation provider abstraction", () => {
	const provider = new UnavailableOfflineTranslationProvider();

	it("reports offline-only capabilities honestly without claiming bundled engine", async () => {
		const caps = await provider.getCapabilities();
		expect(caps.offlineOnly).toBe(true);
		expect(caps.available).toBe(false);
		expect(caps.supportsAutoDetect).toBe(false);
		expect(caps.reason).toBe("no-engine-bundled");
	});

	it("lists all 21 prioritized languages with English and Hindi first and zero fake installed models", async () => {
		const langs = await provider.listLanguages();
		expect(langs.length).toBe(21);
		expect(langs[0]?.code).toBe("en");
		expect(langs[1]?.code).toBe("hi");
		expect(langs.every((l) => !l.modelInstalled)).toBe(true);
		expect(PRIORITIZED_LANGUAGES.some((l) => l.code === "hi")).toBe(true);
		expect(PRIORITIZED_LANGUAGES.some((l) => l.code === "en")).toBe(true);
		expect(isRtlLanguage("ar")).toBe(true);
		expect(isRtlLanguage("ur")).toBe(true);
		expect(isRtlLanguage("en")).toBe(false);
	});

	it("evaluates model status and locked-chat preview safety honestly", () => {
		expect(evaluateModelStatus("hi")).toEqual({
			supported: true,
			installed: false,
			status: "engine-required",
		});
		expect(evaluateModelStatus("xx-unknown")).toEqual({
			supported: false,
			installed: false,
			status: "unsupported",
		});
		expect(
			isTranslationPreviewSafe({ isLockedChat: true, appLocked: false }),
		).toBe(false);
		expect(
			isTranslationPreviewSafe({ isLockedChat: false, appLocked: true }),
		).toBe(false);
		expect(
			isTranslationPreviewSafe({ isLockedChat: false, appLocked: false }),
		).toBe(true);
	});

	it("handles account switches cleanly without retaining transient cache", () => {
		const store = new TranslationPrefsStore();
		store.setActiveProfile("101");
		expect(store.getCacheCount()).toBe(0);
		store.setActiveProfile("202");
		expect(store.getCacheCount()).toBe(0);
		store.resetForAccountSwitch();
		expect(store.getCacheCount()).toBe(0);
	});

	it("returns structured errors for Unicode/emoji/multiline, supports cancellation, and performs zero network calls", async () => {
		const fetchSpy = vi.spyOn(globalThis, "fetch");
		try {
			const res = await provider.translate({
				text: "नमस्ते 👋\nHello world!",
				sourceLang: "auto",
				targetLang: "hi",
			});
			expect(res).toEqual({ ok: false, code: "engine-unavailable" });

			const badLang = await provider.translate({
				text: "Hello",
				sourceLang: "en",
				targetLang: "xx-invalid",
			});
			expect(badLang).toEqual({
				ok: false,
				code: "unsupported-language",
			});

			const tooLong = await provider.translate({
				text: "a".repeat(MAX_TRANSLATION_INPUT_CHARS + 1),
				sourceLang: "en",
				targetLang: "es",
			});
			expect(tooLong).toEqual({ ok: false, code: "input-too-long" });

			const ac = new AbortController();
			ac.abort();
			const cancelled = await provider.translate({
				text: "Hello",
				sourceLang: "en",
				targetLang: "fr",
				signal: ac.signal,
			});
			expect(cancelled).toEqual({ ok: false, code: "cancelled" });

			expect(fetchSpy).not.toHaveBeenCalled();
		} finally {
			fetchSpy.mockRestore();
		}
	});
});
