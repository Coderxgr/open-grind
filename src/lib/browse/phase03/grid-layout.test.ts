import { describe, expect, it } from "vitest";

import {
	DENSITY_METRICS,
	normalizeAlbumGridColumns,
	normalizeCardDensity,
	normalizeProfileGridColumns,
	resolveAutoColumns,
	resolveEffectiveColumns,
} from "./grid-layout.ts";

describe("F13 grid-layout", () => {
	it("normalizes invalid preference values safely", () => {
		expect(normalizeProfileGridColumns("99")).toBe("auto");
		expect(normalizeProfileGridColumns(null)).toBe("auto");
		expect(normalizeProfileGridColumns("5")).toBe("5");
		expect(normalizeCardDensity("dense")).toBe("comfortable");
		expect(normalizeCardDensity("compact")).toBe("compact");
		expect(normalizeAlbumGridColumns("4")).toBe("3");
		expect(normalizeAlbumGridColumns("2")).toBe("2");
	});

	it("computes measurable differences between comfortable and compact density", () => {
		expect(DENSITY_METRICS.comfortable.gapPx).toBeGreaterThan(
			DENSITY_METRICS.compact.gapPx,
		);
		expect(DENSITY_METRICS.comfortable.cardPaddingPx).toBeGreaterThan(
			DENSITY_METRICS.compact.cardPaddingPx,
		);
		expect(DENSITY_METRICS.comfortable.minCardWidthPx).toBeGreaterThan(
			DENSITY_METRICS.compact.minCardWidthPx,
		);
	});

	it("clamps auto columns strictly between 2 and 5", () => {
		expect(
			resolveAutoColumns({
				containerWidthPx: 180,
				density: "comfortable",
			}),
		).toBe(2);
		expect(
			resolveAutoColumns({
				containerWidthPx: 360,
				density: "comfortable",
			}),
		).toBe(3);
		expect(
			resolveAutoColumns({
				containerWidthPx: 500,
				density: "comfortable",
			}),
		).toBe(4);
		expect(
			resolveAutoColumns({
				containerWidthPx: 1200,
				density: "comfortable",
			}),
		).toBe(5);
	});

	it("validates all 10 column x density combinations on a wide viewport", () => {
		const cols = ["2", "3", "4", "5", "auto"] as const;
		const densities = ["comfortable", "compact"] as const;
		for (const setting of cols) {
			for (const density of densities) {
				const layout = resolveEffectiveColumns({
					setting,
					containerWidthPx: 640,
					density,
				});
				if (setting === "auto") {
					expect(layout.effectiveColumns).toBe(5);
				} else {
					expect(layout.effectiveColumns).toBe(Number(setting));
				}
				expect(layout.fallbackApplied).toBe(false);
				expect(layout.cardWidthPx).toBeGreaterThan(0);
			}
		}
	});

	it("discloses narrow-viewport fallback when requested columns cannot safely fit", () => {
		const layout = resolveEffectiveColumns({
			setting: "5",
			containerWidthPx: 320,
			density: "comfortable",
		});
		expect(layout.fallbackApplied).toBe(true);
		expect(layout.effectiveColumns).toBeLessThan(5);
		expect(layout.effectiveColumns).toBeGreaterThanOrEqual(2);
	});
});
