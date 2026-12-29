import { describe, expect, it } from "vitest";

import {
	countCodePoints,
	insertQuickReplyAtCursor,
	MAX_PHRASE_CODEPOINTS,
	MAX_PHRASES_PER_ACCOUNT,
	normalizePhraseKey,
	normalizePhraseText,
	type QuickReplyItem,
	undoQuickReplyInsert,
	validatePhraseText,
} from "./quick-replies.svelte";

function makeItem(id: string, content: string, order = 0): QuickReplyItem {
	return {
		id,
		title: content.slice(0, 40),
		content,
		categoryId: "uncategorized",
		order,
		visible: true,
		createdAt: 1,
		updatedAt: 1,
	};
}

describe("F11 quick reply draft preservation and undo", () => {
	it("inserts at cursor with clean spacing without discarding existing draft", () => {
		const res = insertQuickReplyAtCursor({
			currentText: "Hey friend",
			replyContent: "see you soon",
			cursorStart: 3,
			cursorEnd: 3,
		});
		expect(res.nextText).toBe("Hey see you soon friend");
		expect(res.previousText).toBe("Hey friend");
		expect(res.nextCursor).toBe("Hey see you soon".length);
	});

	it("restores exact previous draft on undo only if unchanged", () => {
		const snapshot = insertQuickReplyAtCursor({
			currentText: "Draft:",
			replyContent: "On my way!",
		});
		expect(snapshot.nextText).toBe("Draft: On my way!");
		expect(
			undoQuickReplyInsert({ currentText: snapshot.nextText, snapshot }),
		).toBe("Draft:");
		expect(
			undoQuickReplyInsert({
				currentText: `${snapshot.nextText} extra`,
				snapshot,
			}),
		).toBeNull();
	});

	it("preserves multiline phrases when inserted into an existing draft", () => {
		const res = insertQuickReplyAtCursor({
			currentText: "Hello",
			replyContent: "Line 1\nLine 2",
		});
		expect(res.nextText).toBe("Hello Line 1\nLine 2");
	});
});

describe("Saved phrases validation & Unicode handling", () => {
	it("counts Unicode code points accurately for Hindi and emoji", () => {
		expect(countCodePoints("नमस्ते")).toBe(6);
		expect(countCodePoints("Hi 👋🏽")).toBe(5);
		expect(countCodePoints("😀".repeat(5))).toBe(5);
	});

	it("normalizes CRLF and trims edges while preserving internal spacing and newlines", () => {
		expect(normalizePhraseText("  Hi   there\r\nLine 2\rLine 3  ")).toBe(
			"Hi   there\nLine 2\nLine 3",
		);
		expect(normalizePhraseKey("  Hello World  ")).toBe("hello world");
	});

	it("rejects empty and whitespace-only phrases", () => {
		expect(validatePhraseText({ raw: "", existing: [] })).toEqual({
			ok: false,
			reason: "empty",
		});
		expect(validatePhraseText({ raw: "   \n\t  ", existing: [] })).toEqual({
			ok: false,
			reason: "empty",
		});
	});

	it("enforces the 500 Unicode code point maximum without silent truncation", () => {
		const exact = "😀".repeat(MAX_PHRASE_CODEPOINTS);
		const over = "😀".repeat(MAX_PHRASE_CODEPOINTS + 1);
		expect(validatePhraseText({ raw: exact, existing: [] })).toEqual({
			ok: true,
			text: exact,
		});
		expect(validatePhraseText({ raw: over, existing: [] })).toEqual({
			ok: false,
			reason: "too-long",
		});
	});

	it("prevents duplicates after normalization while allowing editing the same phrase", () => {
		const existing = [makeItem("p1", "Hello there")];
		expect(
			validatePhraseText({ raw: "  hello there  ", existing }),
		).toEqual({ ok: false, reason: "duplicate" });
		expect(
			validatePhraseText({
				raw: "  hello there  ",
				existing,
				excludeId: "p1",
			}),
		).toEqual({ ok: true, text: "hello there" });
	});

	it("enforces the 100 phrases per account limit for new entries only", () => {
		const full = Array.from({ length: MAX_PHRASES_PER_ACCOUNT }, (_, i) =>
			makeItem(`p${i}`, `Phrase ${i}`, i),
		);
		expect(validatePhraseText({ raw: "One more", existing: full })).toEqual(
			{ ok: false, reason: "limit-reached" },
		);
		expect(
			validatePhraseText({
				raw: "Updated phrase 0",
				existing: full,
				excludeId: "p0",
			}),
		).toEqual({ ok: true, text: "Updated phrase 0" });
	});
});
