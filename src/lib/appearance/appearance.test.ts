import { describe, expect, it } from "vitest";

import {
	BUBBLE_RADIUS_MAP,
	clampBubbleOpacity,
	FONT_SCALE_MAP,
	resolveEffectiveTheme,
} from "./apply.ts";
import { mapDynamicPaletteToTokens } from "./dynamic-colors.ts";
import { THEME_PRESETS } from "./themes.ts";

describe("F22/F24/F25/F26 appearance rules", () => {
	it("maps valid Material You palette and rejects unavailable responses", () => {
		expect(
			mapDynamicPaletteToTokens({
				available: false,
				apiLevel: 29,
				reason: "requires-api-31",
			}),
		).toBeNull();

		const mapped = mapDynamicPaletteToTokens({
			available: true,
			apiLevel: 35,
			isDark: true,
			palette: {
				accent1_200: "#A8C7FA",
				accent1_500: "#4285F4",
				accent1_700: "#1967D2",
				accent2_200: "#B8D0EB",
				accent2_500: "#5F7896",
				neutral1_50: "#FAFAFA",
				neutral1_100: "#F0F0F0",
				neutral1_800: "#1F1F24",
				neutral1_900: "#111114",
				neutral2_200: "#C7C7D1",
				neutral2_700: "#42424D",
			},
		});
		expect(mapped).not.toBeNull();
		expect(mapped?.tokens.primary).toBe("#A8C7FA");
		expect(mapped?.tokens.background).toBe("#111114");
	});

	it("enforces theme precedence: custom > dynamic > preset > default", () => {
		const base = THEME_PRESETS[0]!;
		const custom = {
			id: "custom-1",
			name: "Mine",
			baseThemeId: base.id,
			isDark: true,
			tokens: { ...base.tokens, primary: "#123456" },
			createdAt: 1,
			updatedAt: 1,
		};
		expect(
			resolveEffectiveTheme({
				source: "custom",
				presetId: "amoled-black",
				customThemes: [custom],
				activeCustomThemeId: "custom-1",
				dynamicTokens: null,
				dynamicIsDark: true,
			}).id,
		).toBe("custom-1");

		expect(
			resolveEffectiveTheme({
				source: "preset",
				presetId: "non-existent-id",
				customThemes: [],
				activeCustomThemeId: null,
				dynamicTokens: null,
				dynamicIsDark: true,
			}).id,
		).toBe("open-grind-default");
	});

	it("validates typography scales, bubble shapes, and opacity bounds (0.75..1.00)", () => {
		expect(FONT_SCALE_MAP.small).toBe(0.9);
		expect(FONT_SCALE_MAP.default).toBe(1.0);
		expect(FONT_SCALE_MAP.large).toBe(1.15);
		expect(FONT_SCALE_MAP.xl).toBe(1.3);

		expect(BUBBLE_RADIUS_MAP.rounded).not.toBe(BUBBLE_RADIUS_MAP.soft);
		expect(BUBBLE_RADIUS_MAP.soft).not.toBe(BUBBLE_RADIUS_MAP.compact);

		expect(clampBubbleOpacity(0.5)).toBe(0.75);
		expect(clampBubbleOpacity(1.5)).toBe(1);
		expect(clampBubbleOpacity(Number.NaN)).toBe(1);
		expect(clampBubbleOpacity(0.88)).toBe(0.88);
	});
});
