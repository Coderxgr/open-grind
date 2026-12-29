import { describe, expect, it } from "vitest";

import {
	contrastRatio,
	contrastRatioWithAlpha,
	normalizeHexColor,
	pickReadableForeground,
} from "./contrast.ts";
import { THEME_PRESETS, themeTokensSchema } from "./themes.ts";

describe("F20/F21 contrast & themes", () => {
	it("provides at least 26 unique, schema-valid theme presets including true AMOLED Black", () => {
		expect(THEME_PRESETS.length).toBeGreaterThanOrEqual(26);
		const ids = new Set(THEME_PRESETS.map((t) => t.id));
		expect(ids.size).toBe(THEME_PRESETS.length);

		for (const preset of THEME_PRESETS) {
			expect(themeTokensSchema.safeParse(preset.tokens).success).toBe(
				true,
			);
		}
		const amoled = THEME_PRESETS.find((t) => t.id === "amoled-black");
		expect(amoled?.tokens.background).toBe("#000000");
	});

	it("validates WCAG contrast (>= 4.5:1) for every preset's core pairs", () => {
		for (const preset of THEME_PRESETS) {
			const t = preset.tokens;
			expect(
				contrastRatio(t.foreground, t.background),
				`${preset.id} fg/bg`,
			).toBeGreaterThanOrEqual(4.5);
			expect(
				contrastRatio(t.cardForeground, t.card),
				`${preset.id} cardFg/card`,
			).toBeGreaterThanOrEqual(4.5);
			expect(
				contrastRatio(t.primaryForeground, t.primary),
				`${preset.id} primaryFg/primary`,
			).toBeGreaterThanOrEqual(4.5);
			expect(
				contrastRatio(t.secondaryForeground, t.secondary),
				`${preset.id} secondaryFg/secondary`,
			).toBeGreaterThanOrEqual(4.5);
			expect(
				contrastRatio(t.mutedForeground, t.card),
				`${preset.id} mutedFg/card`,
			).toBeGreaterThanOrEqual(3.0);
			// Chat bubbles with auto-derived foreground at minimum 0.75 opacity
			const inFg = pickReadableForeground(t.bubbleIn);
			const outFg = pickReadableForeground(t.bubbleOut);
			expect(
				contrastRatioWithAlpha({
					fgHex: inFg,
					bgHex: t.bubbleIn,
					baseBgHex: t.background,
					alpha: 1,
				}),
				`${preset.id} bubbleIn`,
			).toBeGreaterThanOrEqual(4.5);
			expect(
				contrastRatioWithAlpha({
					fgHex: outFg,
					bgHex: t.bubbleOut,
					baseBgHex: t.background,
					alpha: 1,
				}),
				`${preset.id} bubbleOut`,
			).toBeGreaterThanOrEqual(4.5);
		}
	});

	it("rejects CSS/JS injection, URLs, and malformed hex strings", () => {
		expect(normalizeHexColor("#ffd54f")).toBe("#FFD54F");
		expect(normalizeHexColor("url(javascript:alert(1))")).toBeNull();
		expect(normalizeHexColor("red; background: url(https://x)")).toBeNull();
		expect(normalizeHexColor("rgb(0,0,0)")).toBeNull();
		expect(normalizeHexColor("#fff")).toBeNull();
		expect(normalizeHexColor("#1234567")).toBeNull();
		expect(normalizeHexColor(null)).toBeNull();
	});
});
