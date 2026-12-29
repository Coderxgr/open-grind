import type {
	AlbumGridColumns,
	CardDensity,
	ProfileGridColumns,
} from "#lib/app-data/preferences.svelte.ts";

export type GridDensityMetrics = {
	gapPx: number;
	cardPaddingPx: number;
	nameFontPx: number;
	minCardWidthPx: number;
};

export const DENSITY_METRICS: Record<CardDensity, GridDensityMetrics> = {
	comfortable: {
		gapPx: 4,
		cardPaddingPx: 6,
		nameFontPx: 12,
		minCardWidthPx: 104,
	},
	compact: { gapPx: 2, cardPaddingPx: 2, nameFontPx: 11, minCardWidthPx: 84 },
};

export const MIN_AUTO_COLUMNS = 2;
export const MAX_AUTO_COLUMNS = 5;

export function normalizeProfileGridColumns(
	value: unknown,
): ProfileGridColumns {
	if (
		value === "2" ||
		value === "3" ||
		value === "4" ||
		value === "5" ||
		value === "auto"
	) {
		return value;
	}
	return "auto";
}

export function normalizeCardDensity(value: unknown): CardDensity {
	return value === "compact" ? "compact" : "comfortable";
}

export function normalizeAlbumGridColumns(value: unknown): AlbumGridColumns {
	return value === "2" ? "2" : "3";
}

export function resolveAutoColumns({
	containerWidthPx,
	density,
}: {
	containerWidthPx: number;
	density: CardDensity | undefined;
}): number {
	if (!Number.isFinite(containerWidthPx) || containerWidthPx <= 0) {
		return 3;
	}
	const { gapPx, minCardWidthPx } =
		DENSITY_METRICS[normalizeCardDensity(density)];
	const fit = Math.floor(
		(containerWidthPx + gapPx) / (minCardWidthPx + gapPx),
	);
	return Math.max(MIN_AUTO_COLUMNS, Math.min(MAX_AUTO_COLUMNS, fit));
}

export type EffectiveGridLayout = {
	requested: ProfileGridColumns;
	effectiveColumns: number;
	fallbackApplied: boolean;
	cardWidthPx: number;
	gapPx: number;
	cardPaddingPx: number;
};

/**
 * Resolves the actual rendered column count and layout safety fallback.
 * Guarantees deterministic 2-5 columns in both dev and optimized builds.
 */
export function resolveEffectiveColumns({
	setting,
	containerWidthPx,
	density,
}: {
	setting: ProfileGridColumns | undefined;
	containerWidthPx: number;
	density: CardDensity | undefined;
}): EffectiveGridLayout {
	const safeSetting = normalizeProfileGridColumns(setting);
	const safeDensity = normalizeCardDensity(density);
	const metrics = DENSITY_METRICS[safeDensity];
	const maxSafeCols = resolveAutoColumns({
		containerWidthPx,
		density: safeDensity,
	});
	const requestedNum =
		safeSetting === "auto" ? maxSafeCols : Number.parseInt(safeSetting, 10);

	// Safety fallback: prevent unusable sub-minimum cards on ultra-narrow viewports
	// while clearly disclosing fallbackApplied to the user.
	const effectiveColumns =
		containerWidthPx > 0 && requestedNum > maxSafeCols && maxSafeCols >= 2
			? Math.max(2, maxSafeCols)
			: requestedNum;
	const fallbackApplied =
		safeSetting !== "auto" && effectiveColumns < requestedNum;

	const cardWidthPx =
		containerWidthPx > 0
			? Math.max(
					0,
					(containerWidthPx -
						metrics.gapPx * (effectiveColumns - 1)) /
						effectiveColumns,
				)
			: 0;

	return {
		requested: safeSetting,
		effectiveColumns,
		fallbackApplied,
		cardWidthPx,
		gapPx: metrics.gapPx,
		cardPaddingPx: metrics.cardPaddingPx,
	};
}
