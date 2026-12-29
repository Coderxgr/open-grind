import { describe, expect, it } from "vitest";

import {
	MAX_BATCH_UPSTREAM_CONCURRENCY,
	runBoundedBatch,
} from "./batch-operations";

describe("F12 bounded batch operations", () => {
	it("enforces max upstream concurrency <= 3 and tracks partial failures", async () => {
		let inFlight = 0;
		let peak = 0;
		const items = Array.from({ length: 10 }, (_, i) => `c${i}`);
		const progress: number[] = [];

		const summary = await runBoundedBatch({
			items,
			concurrency: 10, // must clamp to 3
			runItem: async (id) => {
				inFlight += 1;
				peak = Math.max(peak, inFlight);
				await new Promise((r) => setTimeout(r, 15));
				inFlight -= 1;
				if (id === "c2" || id === "c7") throw new Error("network");
			},
			onProgress: (p) => progress.push(p.completed),
		});

		expect(peak).toBeLessThanOrEqual(MAX_BATCH_UPSTREAM_CONCURRENCY);
		expect(summary.total).toBe(10);
		expect(summary.succeeded).toBe(8);
		expect(summary.failed).toBe(2);
		expect(summary.failedItems.sort()).toEqual(["c2", "c7"]);
		expect(progress.at(-1)).toBe(10);
	});

	it("stops dispatching new items when cancelled", async () => {
		const ac = new AbortController();
		const seen: string[] = [];
		const summary = await runBoundedBatch({
			items: ["a", "b", "c", "d", "e"],
			concurrency: 1,
			signal: ac.signal,
			runItem: (id) => {
				seen.push(id);
				ac.abort();
				return Promise.resolve();
			},
		});
		expect(seen).toEqual(["a"]);
		expect(summary.cancelled).toBe(true);
		expect(summary.succeeded).toBe(1);
	});
});
