import {
	hexWithAlpha,
	normalizeHexColor,
	pickReadableForeground,
} from "./contrast.ts";
import {
	type CustomTheme,
	DEFAULT_THEME_ID,
	getThemePreset,
	type ThemeTokens,
} from "./themes.ts";

export type FontFamily = "ibm-plex-sans" | "system" | "serif" | "mono";
export type FontSizePreset = "small" | "default" | "large" | "xl";
export type AnimationMode = "normal" | "smooth" | "reduced";
export type ChatBubbleShape = "rounded" | "soft" | "compact";
export type ThemeSource = "preset" | "dynamic" | "custom";

export const FONT_SCALE_MAP: Record<FontSizePreset, number> = {
	small: 0.9,
	default: 1.0,
	large: 1.15,
	xl: 1.3,
};

export const BUBBLE_RADIUS_MAP: Record<ChatBubbleShape, string> = {
	rounded: "22px",
	soft: "14px",
	compact: "8px",
};

export function clampBubbleOpacity(raw: unknown): number {
	if (typeof raw !== "number" || !Number.isFinite(raw)) return 1;
	return Math.max(0.75, Math.min(1, raw));
}

export function resolveEffectiveTheme({
	source,
	presetId,
	customThemes,
	activeCustomThemeId,
	dynamicTokens,
	dynamicIsDark,
}: {
	source: ThemeSource;
	presetId: string;
	customThemes: readonly CustomTheme[];
	activeCustomThemeId: string | null;
	dynamicTokens: ThemeTokens | null;
	dynamicIsDark: boolean;
}): { tokens: ThemeTokens; isDark: boolean; id: string } {
	// Precedence: 1. Custom -> 2. Dynamic -> 3. Preset -> 4. Default
	if (source === "custom" && activeCustomThemeId) {
		const found = customThemes.find((t) => t.id === activeCustomThemeId);
		if (found) {
			return { tokens: found.tokens, isDark: found.isDark, id: found.id };
		}
	}
	if (source === "dynamic" && dynamicTokens) {
		return {
			tokens: dynamicTokens,
			isDark: dynamicIsDark,
			id: "dynamic-material-you",
		};
	}
	const preset = getThemePreset(presetId || DEFAULT_THEME_ID);
	return { tokens: preset.tokens, isDark: preset.isDark, id: preset.id };
}

export function systemPrefersReducedMotion(): boolean {
	if (typeof window === "undefined" || !window.matchMedia) return false;
	return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function effectiveAnimationMode(
	preferred: AnimationMode,
): AnimationMode {
	// OS Reduce Motion strictly takes precedence.
	if (systemPrefersReducedMotion()) return "reduced";
	return preferred;
}

export function applyAppearanceToDocument({
	tokens,
	isDark,
	themeId,
	fontFamily,
	fontSizePreset,
	animationMode,
	chatBubbleShape,
	chatBubbleOpacity,
	chatBubbleCustomIn,
	chatBubbleCustomOut,
}: {
	tokens: ThemeTokens;
	isDark: boolean;
	themeId: string;
	fontFamily: FontFamily;
	fontSizePreset: FontSizePreset;
	animationMode: AnimationMode;
	chatBubbleShape: ChatBubbleShape;
	chatBubbleOpacity: number;
	chatBubbleCustomIn: string | null;
	chatBubbleCustomOut: string | null;
}): void {
	if (typeof document === "undefined") return;
	const root = document.documentElement;
	const s = root.style;

	root.dataset.theme = themeId;
	root.dataset.themeMode = isDark ? "dark" : "light";
	root.classList.toggle("dark", isDark);
	root.dataset.fontFamily = fontFamily;
	root.dataset.animationMode = effectiveAnimationMode(animationMode);

	// Strictly set validated `#RRGGBB` tokens only — zero arbitrary CSS.
	s.setProperty("--background", tokens.background);
	s.setProperty("--foreground", tokens.foreground);
	s.setProperty("--card", tokens.card);
	s.setProperty("--card-foreground", tokens.cardForeground);
	s.setProperty("--popover", tokens.popover);
	s.setProperty("--popover-foreground", tokens.popoverForeground);
	s.setProperty("--primary", tokens.primary);
	s.setProperty("--primary-foreground", tokens.primaryForeground);
	s.setProperty("--secondary", tokens.secondary);
	s.setProperty("--secondary-foreground", tokens.secondaryForeground);
	s.setProperty("--accent", tokens.accent);
	s.setProperty("--accent-foreground", tokens.accentForeground);
	s.setProperty("--muted", tokens.muted);
	s.setProperty("--muted-foreground", tokens.mutedForeground);
	s.setProperty("--border", tokens.border);
	s.setProperty("--input", tokens.input);
	s.setProperty("--ring", tokens.ring);
	s.setProperty("--destructive", tokens.destructive);

	const scale = FONT_SCALE_MAP[fontSizePreset] ?? 1;
	s.setProperty("--app-font-scale", String(scale));
	s.setProperty("--text-scale", String(scale));

	const opacity = clampBubbleOpacity(chatBubbleOpacity);
	const inHex = normalizeHexColor(chatBubbleCustomIn) ?? tokens.bubbleIn;
	const outHex = normalizeHexColor(chatBubbleCustomOut) ?? tokens.bubbleOut;
	s.setProperty("--chat-bubble-radius", BUBBLE_RADIUS_MAP[chatBubbleShape]);
	s.setProperty("--chat-bubble-opacity", String(opacity));
	s.setProperty("--message-bubble-in", hexWithAlpha(inHex, opacity));
	s.setProperty("--message-bubble-out", hexWithAlpha(outHex, opacity));
	s.setProperty("--chat-bubble-in-fg", pickReadableForeground(inHex));
	s.setProperty("--chat-bubble-out-fg", pickReadableForeground(outHex));
}
