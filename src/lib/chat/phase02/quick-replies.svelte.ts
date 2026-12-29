import { invoke } from "@tauri-apps/api/core";
import { untrack } from "svelte";
import z from "zod";

import { registerAccountCache } from "#lib/api/account-caches.ts";

export const UNCATEGORIZED_ID = "uncategorized";
export const MAX_QUICK_REPLY_TITLE = 80;
export const MAX_QUICK_REPLY_CONTENT = 2_000;
export const MAX_PHRASE_CODEPOINTS = 500;
export const MAX_PHRASES_PER_ACCOUNT = 100;

export const quickReplyCategorySchema = z.object({
	id: z.string(),
	name: z.string(),
	order: z.number(),
});

export const quickReplyItemSchema = z.object({
	id: z.string(),
	title: z.string(),
	content: z.string(),
	categoryId: z.string(),
	order: z.number(),
	visible: z.boolean(),
	createdAt: z.number(),
	updatedAt: z.number(),
});

export const quickReplyRecordSchema = z.object({
	version: z.number(),
	profileId: z.string(),
	categories: z.array(quickReplyCategorySchema),
	replies: z.array(quickReplyItemSchema),
});

export type QuickReplyCategory = z.infer<typeof quickReplyCategorySchema>;
export type QuickReplyItem = z.infer<typeof quickReplyItemSchema>;

export type InsertResult = {
	nextText: string;
	nextCursor: number;
	previousText: string;
};

export type PhraseValidationResult =
	| { ok: true; text: string }
	| {
			ok: false;
			reason: "empty" | "too-long" | "duplicate" | "limit-reached";
	  };

/** Counts true Unicode code points (handles emoji surrogate pairs & Hindi properly). */
export function countCodePoints(text: string): number {
	return [...text].length;
}

/** Normalizes line endings and trims edges while preserving internal whitespace & newlines. */
export function normalizePhraseText(raw: string): string {
	return raw.replaceAll("\r\n", "\n").replaceAll("\r", "\n").trim();
}

export function normalizePhraseKey(raw: string): string {
	return normalizePhraseText(raw).toLowerCase();
}

export function validatePhraseText({
	raw,
	existing,
	excludeId,
}: {
	raw: string;
	existing: readonly QuickReplyItem[];
	excludeId?: string;
}): PhraseValidationResult {
	const cleaned = normalizePhraseText(raw);
	if (!cleaned) {
		return { ok: false, reason: "empty" };
	}
	if (countCodePoints(cleaned) > MAX_PHRASE_CODEPOINTS) {
		return { ok: false, reason: "too-long" };
	}
	if (excludeId === undefined && existing.length >= MAX_PHRASES_PER_ACCOUNT) {
		return { ok: false, reason: "limit-reached" };
	}
	const key = cleaned.toLowerCase();
	const dup = existing.some(
		(item) =>
			item.id !== excludeId && normalizePhraseKey(item.content) === key,
	);
	if (dup) {
		return { ok: false, reason: "duplicate" };
	}
	return { ok: true, text: cleaned };
}

/**
 * Inserts a Quick Reply / Saved Phrase at the cursor position without replacing existing draft text.
 */
export function insertQuickReplyAtCursor({
	currentText,
	replyContent,
	cursorStart,
	cursorEnd,
}: {
	currentText: string;
	replyContent: string;
	cursorStart?: number;
	cursorEnd?: number;
}): InsertResult {
	const start = cursorStart ?? currentText.length;
	const end = cursorEnd ?? start;
	const before = currentText.slice(0, start);
	const after = currentText.slice(end);
	const needsLeadingSpace = before.length > 0 && !/\s$/u.test(before);
	const needsTrailingSpace = after.length > 0 && !/^\s/u.test(after);
	const inserted = `${needsLeadingSpace ? " " : ""}${replyContent}${needsTrailingSpace ? " " : ""}`;
	const nextText = `${before}${inserted}${after}`;
	return {
		nextText,
		nextCursor: before.length + inserted.length,
		previousText: currentText,
	};
}

/**
 * Restores previous composer text ONLY if the user has not edited it afterward.
 */
export function undoQuickReplyInsert({
	currentText,
	snapshot,
}: {
	currentText: string;
	snapshot: InsertResult;
}): string | null {
	if (currentText !== snapshot.nextText) return null;
	return snapshot.previousText;
}

function makeId(prefix: string): string {
	return `${prefix}-${crypto.randomUUID()}`;
}

function titleFromPhrase(text: string): string {
	const singleLine = text.replaceAll(/\s+/gu, " ").trim();
	return [...singleLine].slice(0, MAX_QUICK_REPLY_TITLE).join("");
}

class QuickRepliesStore {
	categories = $state<QuickReplyCategory[]>([]);
	replies = $state<QuickReplyItem[]>([]);
	loaded = $state(false);
	#profileId = $state<string | null>(null);
	#epoch = 0;

	constructor() {
		registerAccountCache({ reset: () => this.clearForAccountSwitch() });
	}

	async load(profileId: string): Promise<void> {
		const id = String(profileId);
		untrack(() => {
			if (this.#profileId !== id) {
				this.#profileId = id;
				this.categories = [];
				this.replies = [];
				this.loaded = false;
			}
		});
		const epoch = ++this.#epoch;
		try {
			const raw = await invoke("chat_quick_replies_load", {
				profileId: id,
			});
			if (epoch !== this.#epoch || this.#profileId !== id) return;
			const parsed = quickReplyRecordSchema.safeParse(raw);
			if (parsed.success) {
				this.categories = parsed.data.categories;
				this.replies = [...parsed.data.replies].sort(
					(a, b) => a.order - b.order,
				);
			}
			this.loaded = true;
		} catch {
			if (epoch !== this.#epoch) return;
			this.loaded = true;
		}
	}

	async addCategory(name: string): Promise<QuickReplyCategory | null> {
		const clean = name.trim();
		if (!clean) return null;
		const exists = this.categories.some(
			(c) => c.name.toLowerCase() === clean.toLowerCase(),
		);
		if (exists) return null;
		const cat: QuickReplyCategory = {
			id: makeId("cat"),
			name: clean,
			order: this.categories.length,
		};
		this.categories = [...this.categories, cat];
		await this.#persist();
		return cat;
	}

	async renameCategory(id: string, name: string): Promise<boolean> {
		const clean = name.trim();
		if (!clean || id === UNCATEGORIZED_ID) return false;
		const conflict = this.categories.some(
			(c) => c.id !== id && c.name.toLowerCase() === clean.toLowerCase(),
		);
		if (conflict) return false;
		this.categories = this.categories.map((c) =>
			c.id === id ? { ...c, name: clean } : c,
		);
		await this.#persist();
		return true;
	}

	async deleteCategory(id: string): Promise<void> {
		if (id === UNCATEGORIZED_ID) return;
		this.categories = this.categories
			.filter((c) => c.id !== id)
			.map((c, idx) => ({ ...c, order: idx }));
		this.replies = this.replies.map((r) =>
			r.categoryId === id ? { ...r, categoryId: UNCATEGORIZED_ID } : r,
		);
		await this.#persist();
	}

	async createPhrase(
		rawText: string,
	): Promise<
		| { ok: true; item: QuickReplyItem }
		| {
				ok: false;
				reason:
					| "empty"
					| "too-long"
					| "duplicate"
					| "limit-reached"
					| "storage-failed";
		  }
	> {
		const validation = validatePhraseText({
			raw: rawText,
			existing: this.replies,
		});
		if (!validation.ok) return validation;
		const now = Date.now();
		const item: QuickReplyItem = {
			id: makeId("qr"),
			title: titleFromPhrase(validation.text),
			content: validation.text,
			categoryId: UNCATEGORIZED_ID,
			order: this.replies.length,
			visible: true,
			createdAt: now,
			updatedAt: now,
		};
		const prev = this.replies;
		this.replies = [...prev, item];
		try {
			await this.#persist();
			return { ok: true, item };
		} catch {
			this.replies = prev;
			return { ok: false, reason: "storage-failed" };
		}
	}

	async updatePhrase(
		id: string,
		rawText: string,
	): Promise<
		| { ok: true }
		| {
				ok: false;
				reason:
					| "empty"
					| "too-long"
					| "duplicate"
					| "limit-reached"
					| "storage-failed";
		  }
	> {
		const existing = this.replies.find((r) => r.id === id);
		if (!existing) return { ok: false, reason: "empty" };
		const validation = validatePhraseText({
			raw: rawText,
			existing: this.replies,
			excludeId: id,
		});
		if (!validation.ok) return validation;
		const prev = this.replies;
		this.replies = prev.map((r) =>
			r.id === id
				? {
						...r,
						title: titleFromPhrase(validation.text),
						content: validation.text,
						updatedAt: Date.now(),
					}
				: r,
		);
		try {
			await this.#persist();
			return { ok: true };
		} catch {
			this.replies = prev;
			return { ok: false, reason: "storage-failed" };
		}
	}

	async reorderPhrase(fromId: string, toId: string): Promise<void> {
		if (fromId === toId) return;
		const fromIdx = this.replies.findIndex((r) => r.id === fromId);
		const toIdx = this.replies.findIndex((r) => r.id === toId);
		if (fromIdx === -1 || toIdx === -1) return;
		const next = [...this.replies];
		const [moved] = next.splice(fromIdx, 1);
		next.splice(toIdx, 0, moved!);
		this.replies = next.map((r, order) => ({ ...r, order }));
		await this.#persist();
	}

	async resetAllPhrases(): Promise<void> {
		const prev = this.replies;
		this.replies = [];
		try {
			await this.#persist();
		} catch {
			this.replies = prev;
			throw new Error("storage-failed");
		}
	}

	async createReply({
		title,
		content,
		categoryId = UNCATEGORIZED_ID,
	}: {
		title: string;
		content: string;
		categoryId?: string;
	}): Promise<QuickReplyItem | null> {
		const cleanTitle = title.trim();
		const cleanContent = content.trim();
		if (
			!cleanTitle ||
			!cleanContent ||
			cleanTitle.length > MAX_QUICK_REPLY_TITLE ||
			cleanContent.length > MAX_QUICK_REPLY_CONTENT
		) {
			return null;
		}
		const now = Date.now();
		const validCat =
			categoryId === UNCATEGORIZED_ID ||
			this.categories.some((c) => c.id === categoryId)
				? categoryId
				: UNCATEGORIZED_ID;
		const item: QuickReplyItem = {
			id: makeId("qr"),
			title: cleanTitle,
			content: cleanContent,
			categoryId: validCat,
			order: this.replies.length,
			visible: true,
			createdAt: now,
			updatedAt: now,
		};
		this.replies = [...this.replies, item];
		await this.#persist();
		return item;
	}

	async updateReply(
		id: string,
		patch: Partial<
			Pick<QuickReplyItem, "title" | "content" | "categoryId" | "visible">
		>,
	): Promise<boolean> {
		const existing = this.replies.find((r) => r.id === id);
		if (!existing) return false;
		const nextTitle = (patch.title ?? existing.title).trim();
		const nextContent = (patch.content ?? existing.content).trim();
		if (
			!nextTitle ||
			!nextContent ||
			nextTitle.length > MAX_QUICK_REPLY_TITLE ||
			nextContent.length > MAX_QUICK_REPLY_CONTENT
		) {
			return false;
		}
		this.replies = this.replies.map((r) =>
			r.id === id
				? {
						...r,
						title: nextTitle,
						content: nextContent,
						categoryId: patch.categoryId ?? r.categoryId,
						visible: patch.visible ?? r.visible,
						updatedAt: Date.now(),
					}
				: r,
		);
		await this.#persist();
		return true;
	}

	async duplicateReply(id: string): Promise<QuickReplyItem | null> {
		const existing = this.replies.find((r) => r.id === id);
		if (!existing) return null;
		return this.createReply({
			title: `${existing.title} (2)`.slice(0, MAX_QUICK_REPLY_TITLE),
			content: existing.content,
			categoryId: existing.categoryId,
		});
	}

	async deleteReply(id: string): Promise<void> {
		const prev = this.replies;
		this.replies = prev
			.filter((r) => r.id !== id)
			.map((r, idx) => ({ ...r, order: idx }));
		try {
			await this.#persist();
		} catch {
			this.replies = prev;
			throw new Error("storage-failed");
		}
	}

	async moveReply(id: string, direction: "up" | "down"): Promise<void> {
		const idx = this.replies.findIndex((r) => r.id === id);
		if (idx === -1) return;
		const target = direction === "up" ? idx - 1 : idx + 1;
		if (target < 0 || target >= this.replies.length) return;
		const next = [...this.replies];
		const moved = next[idx]!;
		next[idx] = next[target]!;
		next[target] = moved;
		this.replies = next.map((r, order) => ({ ...r, order }));
		await this.#persist();
	}

	clearForAccountSwitch(): void {
		this.#epoch += 1;
		this.#profileId = null;
		this.categories = [];
		this.replies = [];
		this.loaded = false;
	}

	async #persist(): Promise<void> {
		const profileId = this.#profileId;
		if (!profileId) return;
		const epoch = this.#epoch;
		const saved = await invoke("chat_quick_replies_save", {
			profileId,
			record: {
				version: 1,
				profileId,
				categories: this.categories,
				replies: this.replies,
			},
		});
		const parsed = quickReplyRecordSchema.safeParse(saved);
		if (
			parsed.success &&
			this.#profileId === profileId &&
			this.#epoch === epoch
		) {
			this.categories = parsed.data.categories;
			this.replies = [...parsed.data.replies].sort(
				(a, b) => a.order - b.order,
			);
		}
	}
}

export const quickRepliesStore = new QuickRepliesStore();
