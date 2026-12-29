export const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export type Rgb = { r: number; g: number; b: number };

/**
 * Strictly validates `#RRGGBB` hex colors only.
 * Rejects CSS expressions, URLs, JS strings, named colors, shorthand, and junk.
 */
export function normalizeHexColor(raw: unknown): string | null {
	if (typeof raw !== "string") return null;
	const trimmed = raw.trim();
	if (!HEX_COLOR_RE.test(trimmed)) return null;
	return trimmed.toUpperCase();
}

export function hexToRgb(hex: string): Rgb | null {
	const norm = normalizeHexColor(hex);
	if (!norm) return null;
	return {
		r: Number.parseInt(norm.slice(1, 3), 16),
		g: Number.parseInt(norm.slice(3, 5), 16),
		b: Number.parseInt(norm.slice(5, 7), 16),
	};
}

export function rgbToHex({ r, g, b }: Rgb): string {
	const clamp = (n: number) =>
		Math.max(0, Math.min(255, Math.round(n)))
			.toString(16)
			.padStart(2, "0");
	return `#${clamp(r)}${clamp(g)}${clamp(b)}`.toUpperCase();
}

export function hexWithAlpha(hex: string, alpha: number): string {
	const rgb = hexToRgb(hex);
	if (!rgb) return hex;
	const safeAlpha = Number.isFinite(alpha)
		? Math.max(0, Math.min(1, alpha))
		: 1;
	return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${safeAlpha})`;
}

/** Composites foreground hex color at `alpha` over opaque background hex color. */
export function compositeHexOver(
	fgHex: string,
	bgHex: string,
	alpha: number,
): string {
	const fg = hexToRgb(fgHex);
	const bg = hexToRgb(bgHex);
	if (!fg || !bg) return fgHex;
	const a = Number.isFinite(alpha) ? Math.max(0, Math.min(1, alpha)) : 1;
	return rgbToHex({
		r: fg.r * a + bg.r * (1 - a),
		g: fg.g * a + bg.g * (1 - a),
		b: fg.b * a + bg.b * (1 - a),
	});
}

function linearize(channel: number): number {
	const c = channel / 255;
	return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(hex: string): number {
	const rgb = hexToRgb(hex);
	if (!rgb) return 0;
	return (
		0.2126 * linearize(rgb.r) +
		0.7152 * linearize(rgb.g) +
		0.0722 * linearize(rgb.b)
	);
}

/** WCAG 2.1 contrast ratio between two opaque `#RRGGBB` colors (1.0 - 21.0). */
export function contrastRatio(fgHex: string, bgHex: string): number {
	const l1 = relativeLuminance(fgHex);
	const l2 = relativeLuminance(bgHex);
	const lighter = Math.max(l1, l2);
	const darker = Math.min(l1, l2);
	return (lighter + 0.05) / (darker + 0.05);
}

/** Automatically derives `#000000` or `#FFFFFF` maximizing contrast against `bgHex`. */
export function pickReadableForeground(bgHex: string): "#000000" | "#FFFFFF" {
	const black = "#000000";
	const white = "#ffffff".toUpperCase() as "#FFFFFF";
	const blackRatio = contrastRatio(black, bgHex);
	const whiteRatio = contrastRatio(white, bgHex);
	return blackRatio >= whiteRatio ? black : white;
}

export function contrastRatioWithAlpha({
	fgHex,
	bgHex,
	baseBgHex,
	alpha,
}: {
	fgHex: string;
	bgHex: string;
	baseBgHex: string;
	alpha: number;
}): number {
	const effectiveBg = compositeHexOver(bgHex, baseBgHex, alpha);
	return contrastRatio(fgHex, effectiveBg);
}
