import { invoke } from "@tauri-apps/api/core";
import z from "zod";

import { normalizeHexColor, pickReadableForeground } from "./contrast.ts";
import { hexColorSchema, type ThemeTokens } from "./themes.ts";

const nativePaletteSchema = z.object({
	accent1_200: hexColorSchema,
	accent1_500: hexColorSchema,
	accent1_700: hexColorSchema,
	accent2_200: hexColorSchema,
	accent2_500: hexColorSchema,
	neutral1_50: hexColorSchema,
	neutral1_100: hexColorSchema,
	neutral1_800: hexColorSchema,
	neutral1_900: hexColorSchema,
	neutral2_200: hexColorSchema,
	neutral2_700: hexColorSchema,
});

const dynamicColorsResponseSchema = z.object({
	available: z.boolean(),
	apiLevel: z.number().default(0),
	isDark: z.boolean().optional(),
	reason: z.string().optional(),
	palette: nativePaletteSchema.optional(),
});

export type DynamicColorsStatus = z.infer<typeof dynamicColorsResponseSchema>;

export async function fetchDynamicColors(): Promise<DynamicColorsStatus> {
	try {
		const raw = await invoke("security_get_dynamic_colors");
		const parsed = dynamicColorsResponseSchema.safeParse(raw);
		if (!parsed.success) {
			return {
				available: false,
				apiLevel: 0,
				reason: "invalid-native-response",
			};
		}
		return parsed.data;
	} catch {
		return {
			available: false,
			apiLevel: 0,
			reason: "unsupported-platform",
		};
	}
}

export function mapDynamicPaletteToTokens(
	status: DynamicColorsStatus,
): { tokens: ThemeTokens; isDark: boolean } | null {
	if (!status.available || !status.palette) return null;
	const p = status.palette;
	const isDark = status.isDark ?? true;

	const background = isDark ? p.neutral1_900 : p.neutral1_50;
	const card = isDark ? p.neutral1_800 : p.neutral1_100;
	const primary = isDark ? p.accent1_200 : p.accent1_700;
	const secondary = isDark ? p.neutral2_700 : p.neutral2_200;
	const accent = isDark ? p.accent2_200 : p.accent2_500;
	const foreground = pickReadableForeground(background);
	const mutedForeground = isDark
		? (normalizeHexColor(p.neutral2_200) ?? "#b0b0b8".toUpperCase())
		: (normalizeHexColor(p.neutral2_700) ?? "#475569");
	const border = isDark ? p.neutral2_700 : p.neutral2_200;

	return {
		isDark,
		tokens: {
			background,
			foreground,
			card,
			cardForeground: pickReadableForeground(card),
			popover: card,
			popoverForeground: pickReadableForeground(card),
			primary,
			primaryForeground: pickReadableForeground(primary),
			secondary,
			secondaryForeground: pickReadableForeground(secondary),
			accent,
			accentForeground: pickReadableForeground(accent),
			muted: card,
			mutedForeground,
			border,
			input: border,
			ring: primary,
			destructive: (isDark ? "#f87171" : "#b91c1c").toUpperCase(),
			bubbleIn: isDark ? p.accent2_500 : p.neutral2_200,
			bubbleOut: primary,
		},
	};
}
