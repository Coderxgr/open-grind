/**
 * Deterministic, locally generated illustrated cartoon avatars for Demo Mode.
 * Zero network calls, zero external dependencies, zero demographic assumptions.
 */

const MAX_CACHE_ENTRIES = 256;
const avatarCache = new Map<string, string>();

const BACKGROUNDS = [
	"#1e293b",
	"#312e81",
	"#134e4a",
	"#3f2e3e",
	"#1f3a52",
	"#3b2f2f",
	"#27374d",
	"#2d3a3a",
] as const;

const SKIN_TONES = [
	"#f2c9a0",
	"#e0ac69",
	"#c68642",
	"#8d5524",
	"#f6d7c1",
	"#d1a377",
] as const;

const HAIR_COLORS = [
	"#1f1b18",
	"#3b2618",
	"#5c3a21",
	"#7a5230",
	"#2e2a3b",
	"#4a4e69",
] as const;

const SHIRT_COLORS = [
	"#3b82f6",
	"#10b981",
	"#f59e0b",
	"#ec4899",
	"#8b5cf6",
	"#06b6d4",
	"#ef4444",
	"#14b8a6",
] as const;

function hashSeed(input: string): number {
	let h = 0x811c9dc5;
	for (let i = 0; i < input.length; i += 1) {
		h ^= input.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return h >>> 0;
}

function pick<T>(items: readonly T[], hash: number, shift: number): T {
	const index = ((hash >>> shift) ^ (hash >>> (shift + 5))) % items.length;
	return items[index]!;
}

function hairPath(style: number, hair: string): string {
	switch (style % 4) {
		case 0:
			// Short rounded crop
			return `<path d="M26 44c0-17 9-26 22-26s22 9 22 26c-4-7-11-11-22-11s-18 4-22 11z" fill="${hair}"/>`;
		case 1:
			// Side-swept wave
			return `<path d="M24 45c-1-19 10-28 24-28 15 0 25 10 24 27-3-8-10-12-19-12-12 0-17 6-29 13z" fill="${hair}"/>`;
		case 2:
			// Curly crown
			return `<g fill="${hair}"><circle cx="32" cy="30" r="10"/><circle cx="48" cy="24" r="12"/><circle cx="64" cy="30" r="10"/><circle cx="28" cy="40" r="7"/><circle cx="68" cy="40" r="7"/></g>`;
		default:
			// Styled quiff
			return `<path d="M26 46c-2-18 8-30 22-30 9 0 18 4 21 11 2 5 2 12 1 19-4-9-11-14-21-14-11 0-18 5-23 14z" fill="${hair}"/>`;
	}
}

function eyesSvg(variant: number): string {
	if (variant % 3 === 0) {
		return `<circle cx="39" cy="47" r="2.6" fill="#1e1b18"/><circle cx="57" cy="47" r="2.6" fill="#1e1b18"/><circle cx="39.8" cy="46.2" r="0.9" fill="#ffffff"/><circle cx="57.8" cy="46.2" r="0.9" fill="#ffffff"/>`;
	}
	if (variant % 3 === 1) {
		return `<path d="M35.5 47.5c1.2-2.2 5.2-2.2 6.4 0" fill="none" stroke="#1e1b18" stroke-width="2.4" stroke-linecap="round"/><path d="M54.1 47.5c1.2-2.2 5.2-2.2 6.4 0" fill="none" stroke="#1e1b18" stroke-width="2.4" stroke-linecap="round"/>`;
	}
	return `<ellipse cx="39" cy="47" rx="2.7" ry="2.2" fill="#1e1b18"/><ellipse cx="57" cy="47" rx="2.7" ry="2.2" fill="#1e1b18"/>`;
}

function glassesSvg(variant: number): string {
	if (variant % 4 !== 1) return "";
	return `<g fill="none" stroke="#1f2937" stroke-width="2.2"><rect x="31.5" y="42" width="14.5" height="10" rx="4"/><rect x="50" y="42" width="14.5" height="10" rx="4"/><line x1="46" y1="47" x2="50" y2="47"/></g>`;
}

function mouthSvg(variant: number): string {
	if (variant % 3 === 0) {
		return `<path d="M41 56c2.5 3.6 11.5 3.6 14 0" fill="none" stroke="#6b3e2e" stroke-width="2.3" stroke-linecap="round"/>`;
	}
	if (variant % 3 === 1) {
		return `<path d="M42 56.5c2.2 2.4 9.8 2.4 12 0" fill="none" stroke="#6b3e2e" stroke-width="2.2" stroke-linecap="round"/>`;
	}
	return `<path d="M40.5 55.5h15c-0.8 4.8-4 7-7.5 7s-6.7-2.2-7.5-7z" fill="#ffffff" stroke="#6b3e2e" stroke-width="1.8" stroke-linejoin="round"/>`;
}

/**
 * Generates a stable, deterministic illustrated cartoon portrait SVG data URI
 * for the given local seed (typically `mediaHash` or profile ID).
 */
export function demoAvatarForSeed(seed: string): string {
	const key = seed || "default";
	const cached = avatarCache.get(key);
	if (cached) return cached;

	const h = hashSeed(key);
	const bg = pick(BACKGROUNDS, h, 0);
	const skin = pick(SKIN_TONES, h, 3);
	const hair = pick(HAIR_COLORS, h, 7);
	const shirt = pick(SHIRT_COLORS, h, 11);
	const hairStyle = (h >>> 15) & 3;
	const eyeVariant = (h >>> 17) & 3;
	const mouthVariant = (h >>> 19) & 3;
	const glassesVariant = (h >>> 21) & 3;

	const svg =
		`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96" role="img" aria-label="Demo avatar">` +
		`<rect width="96" height="96" fill="${bg}"/>` +
		`<circle cx="78" cy="18" r="18" fill="#ffffff" fill-opacity="0.06"/>` +
		`<circle cx="16" cy="80" r="22" fill="#ffffff" fill-opacity="0.05"/>` +
		`<path d="M16 96c2-17 15-26 32-26s30 9 32 26z" fill="${shirt}"/>` +
		`<rect x="41" y="61" width="14" height="14" rx="5" fill="${skin}"/>` +
		`<ellipse cx="27" cy="48" rx="4.5" ry="6" fill="${skin}"/>` +
		`<ellipse cx="69" cy="48" rx="4.5" ry="6" fill="${skin}"/>` +
		`<ellipse cx="48" cy="46" rx="20" ry="22" fill="${skin}"/>` +
		hairPath(hairStyle, hair) +
		eyesSvg(eyeVariant) +
		glassesSvg(glassesVariant) +
		mouthSvg(mouthVariant) +
		`<path d="M36 72c4 5 20 5 24 0" fill="none" stroke="#ffffff" stroke-opacity="0.28" stroke-width="3" stroke-linecap="round"/>` +
		`</svg>`;

	const uri = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
	if (avatarCache.size >= MAX_CACHE_ENTRIES) {
		const firstKey = avatarCache.keys().next().value;
		if (firstKey !== undefined) avatarCache.delete(firstKey);
	}
	avatarCache.set(key, uri);
	return uri;
}
