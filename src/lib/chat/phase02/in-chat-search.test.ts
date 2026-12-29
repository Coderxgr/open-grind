import { describe, expect, it } from "vitest";

import {
	highlightMatches,
	loadOlderPagesBounded,
	matchesDateFilter,
	MAX_SEARCH_OLDER_PAGES_PER_ACTION,
	normalizeForSearch,
	searchMessages,
} from "./in-chat-search";

describe("F10 in-chat search and bounded pagination", () => {
	const now = new Date(2026, 11, 28, 15, 0, 0).getTime();
	const messages = [
		{
			messageId: "m1",
			timestamp: now - 30 * 60_000,
			text: "Meet at Café at 9?",
		},
		{
			messageId: "m2",
			timestamp: now - 2 * 86_400_000,
			text: "Namaste dost!",
		},
		{
			messageId: "m3",
			timestamp: now - 10 * 86_400_000,
			text: "Room 402 confirmed 🎉",
		},
		{
			messageId: "m4",
			timestamp: now - 45 * 86_400_000,
			text: "Old cafe message",
		},
		{
			messageId: "m1",
			timestamp: now - 30 * 60_000,
			text: "Meet at Café at 9?",
		},
	];

	it("matches case-insensitively, accent-insensitively, and deduplicates", () => {
		expect(normalizeForSearch("Café")).toBe("cafe");
		const hits = searchMessages({
			messages,
			query: "cafe",
			dateFilter: "all",
			nowMs: now,
		});
		expect(hits.map((h) => h.messageId)).toEqual(["m1", "m4"]);
	});

	it("supports multi-word, numeric, emoji, and non-regex literal input", () => {
		expect(
			searchMessages({
				messages,
				query: "402 🎉",
				dateFilter: "all",
				nowMs: now,
			}).map((h) => h.messageId),
		).toEqual(["m3"]);
		expect(
			searchMessages({
				messages,
				query: "[unclosed(regex",
				dateFilter: "all",
				nowMs: now,
			}),
		).toEqual([]);
	});

	it("applies local date filters and rejects invalid timestamps", () => {
		expect(
			searchMessages({
				messages,
				query: "",
				dateFilter: "today",
				nowMs: now,
			}).map((h) => h.messageId),
		).toEqual(["m1"]);
		expect(
			searchMessages({
				messages,
				query: "",
				dateFilter: "last7d",
				nowMs: now,
			}).map((h) => h.messageId),
		).toEqual(["m1", "m2"]);
		expect(
			searchMessages({
				messages,
				query: "",
				dateFilter: "last30d",
				nowMs: now,
			}).map((h) => h.messageId),
		).toEqual(["m1", "m2", "m3"]);
		expect(
			matchesDateFilter({ timestamp: -1, filter: "today", nowMs: now }),
		).toBe(false);
		expect(
			matchesDateFilter({
				timestamp: Number.NaN,
				filter: "last7d",
				nowMs: now,
			}),
		).toBe(false);
	});

	it("highlights matches while preserving original casing and accents", () => {
		const parts = highlightMatches("Meet at Café!", "cafe");
		expect(parts).toEqual([
			{ text: "Meet at ", match: false },
			{ text: "Café", match: true },
			{ text: "!", match: false },
		]);
	});

	it("bounds older message loading to max 5 pages and supports cancellation", async () => {
		let calls = 0;
		const bounded = await loadOlderPagesBounded({
			hasMore: () => true,
			loadOnePage: () => {
				calls += 1;
				return Promise.resolve();
			},
			maxPages: 25,
		});
		expect(calls).toBe(MAX_SEARCH_OLDER_PAGES_PER_ACTION);
		expect(bounded).toEqual({ pagesLoaded: 5, stoppedByLimit: true });

		const ac = new AbortController();
		let abortedCalls = 0;
		const cancelled = await loadOlderPagesBounded({
			hasMore: () => true,
			loadOnePage: () => {
				abortedCalls += 1;
				ac.abort();
				return Promise.resolve();
			},
			signal: ac.signal,
		});
		expect(abortedCalls).toBe(1);
		expect(cancelled.pagesLoaded).toBe(1);
	});
});
