export type SearchDateFilter = "all" | "today" | "last7d" | "last30d";

export const MAX_SEARCH_OLDER_PAGES_PER_ACTION = 5;
export const SEARCH_DEBOUNCE_MS = 280;

export type SearchableMessage = {
	messageId: string;
	timestamp: number;
	text: string;
};

export type HighlightPart = { text: string; match: boolean };

/**
 * Unicode-aware, case-insensitive, accent-insensitive normalizer.
 * Uses NFD decomposition + combining-mark removal (literal search only; never RegExp).
 */
export function normalizeForSearch(value: string): string {
	return value
		.normalize("NFD")
		.replace(/\p{Diacritic}/gu, "")
		.toLowerCase();
}

export function startOfLocalDay(nowMs: number): number {
	const d = new Date(nowMs);
	d.setHours(0, 0, 0, 0);
	return d.getTime();
}

export function matchesDateFilter({
	timestamp,
	filter,
	nowMs = Date.now(),
}: {
	timestamp: number;
	filter: SearchDateFilter;
	nowMs?: number;
}): boolean {
	if (filter === "all") return true;
	if (!Number.isFinite(timestamp) || timestamp <= 0) return false;
	const dayStart = startOfLocalDay(nowMs);
	if (filter === "today") return timestamp >= dayStart;
	if (filter === "last7d") return timestamp >= dayStart - 6 * 86_400_000;
	if (filter === "last30d") return timestamp >= dayStart - 29 * 86_400_000;
	return true;
}

export function searchMessages<T extends SearchableMessage>({
	messages,
	query,
	dateFilter,
	nowMs = Date.now(),
}: {
	messages: readonly T[];
	query: string;
	dateFilter: SearchDateFilter;
	nowMs?: number;
}): T[] {
	const normalizedQuery = normalizeForSearch(query.trim());
	const seen = new Set<string>();
	const terms = normalizedQuery
		.split(/\s+/u)
		.filter((term) => term.length > 0);
	const results: T[] = [];

	for (const message of messages) {
		if (seen.has(message.messageId)) continue;
		seen.add(message.messageId);
		if (
			!matchesDateFilter({
				timestamp: message.timestamp,
				filter: dateFilter,
				nowMs,
			})
		) {
			continue;
		}
		if (terms.length === 0) {
			results.push(message);
			continue;
		}
		const haystack = normalizeForSearch(message.text);
		if (terms.every((term) => haystack.includes(term))) {
			results.push(message);
		}
	}
	return results;
}

/**
 * Splits original text into highlighted / plain segments while preserving
 * exact original casing, accents, and Unicode characters.
 */
export function highlightMatches(text: string, query: string): HighlightPart[] {
	const trimmed = query.trim();
	if (!trimmed) return [{ text, match: false }];

	const normText = normalizeForSearch(text);
	const normQuery = normalizeForSearch(trimmed);
	if (!normQuery) return [{ text, match: false }];

	// Fast safe literal index search (handles mismatched NFD length gracefully by falling back).
	const parts: HighlightPart[] = [];
	if (normText.length !== text.length) {
		const lowerText = text.toLowerCase();
		const lowerQuery = trimmed.toLowerCase();
		let cursor = 0;
		while (cursor < text.length) {
			const idx = lowerText.indexOf(lowerQuery, cursor);
			if (idx === -1) {
				parts.push({ text: text.slice(cursor), match: false });
				break;
			}
			if (idx > cursor) {
				parts.push({ text: text.slice(cursor, idx), match: false });
			}
			parts.push({
				text: text.slice(idx, idx + lowerQuery.length),
				match: true,
			});
			cursor = idx + lowerQuery.length;
		}
		return parts.length > 0 ? parts : [{ text, match: false }];
	}

	let cursor = 0;
	while (cursor < text.length) {
		const idx = normText.indexOf(normQuery, cursor);
		if (idx === -1) {
			parts.push({ text: text.slice(cursor), match: false });
			break;
		}
		if (idx > cursor) {
			parts.push({ text: text.slice(cursor, idx), match: false });
		}
		parts.push({
			text: text.slice(idx, idx + normQuery.length),
			match: true,
		});
		cursor = idx + normQuery.length;
	}
	return parts.length > 0 ? parts : [{ text, match: false }];
}

export async function loadOlderPagesBounded({
	hasMore,
	loadOnePage,
	maxPages = MAX_SEARCH_OLDER_PAGES_PER_ACTION,
	signal,
}: {
	hasMore: () => boolean;
	loadOnePage: () => Promise<void>;
	maxPages?: number;
	signal?: AbortSignal;
}): Promise<{ pagesLoaded: number; stoppedByLimit: boolean }> {
	const limit = Math.min(
		Math.max(1, maxPages),
		MAX_SEARCH_OLDER_PAGES_PER_ACTION,
	);
	let loaded = 0;
	while (loaded < limit && hasMore()) {
		if (signal?.aborted) break;
		await loadOnePage();
		loaded += 1;
	}
	return {
		pagesLoaded: loaded,
		stoppedByLimit: loaded >= limit && hasMore(),
	};
}
