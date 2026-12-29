import { describe, expect, it } from "vitest";

import { classifyConversation } from "./archive.svelte";

describe("F07/F08 deterministic conversation classification", () => {
	it("enforces precedence: locked > archived > inbox", () => {
		const locked = new Set(["c1", "c2"]);
		const archived = new Set(["c2", "c3"]);

		expect(
			classifyConversation({
				conversationId: "c1",
				lockedIds: locked,
				archivedIds: archived,
			}),
		).toBe("locked");
		expect(
			classifyConversation({
				conversationId: "c2",
				lockedIds: locked,
				archivedIds: archived,
			}),
		).toBe("locked");
		expect(
			classifyConversation({
				conversationId: "c3",
				lockedIds: locked,
				archivedIds: archived,
			}),
		).toBe("archived");
		expect(
			classifyConversation({
				conversationId: "c4",
				lockedIds: locked,
				archivedIds: archived,
			}),
		).toBe("inbox");
	});

	it("restores archived classification when a conversation is unlocked", () => {
		const archived = new Set(["c2"]);
		expect(
			classifyConversation({
				conversationId: "c2",
				lockedIds: new Set(["c2"]),
				archivedIds: archived,
			}),
		).toBe("locked");
		expect(
			classifyConversation({
				conversationId: "c2",
				lockedIds: new Set(),
				archivedIds: archived,
			}),
		).toBe("archived");
	});
});
