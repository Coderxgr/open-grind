import { beforeEach, describe, expect, it, vi } from "vitest";

import { clearAccountCaches } from "#lib/api/account-caches.ts";
import { ReadReceiptQueue } from "../../routes/(protected)/chat/[conversationId]/read-receipts.ts";
import {
	blockedChatConversationIdFromPathname,
	conversationContainsProfile,
	isBlockedChatPathname,
	isConversationBlocked,
	isConversationBlockedByProfile,
	isProfileConfirmedBlocked,
	isUnauthorizedAction403,
	markConversationBlocked,
	notifyProfileBlocked,
	notifyProfileUnblocked,
	onProfileBlocked,
	resolvePostBlockDestination,
	unmarkConversationBlocked,
} from "./block-invalidation.ts";

describe("Task 022.1 block-invalidation, pre-render guard & post-block destination", () => {
	beforeEach(() => clearAccountCaches());

	it("tracks blocked conversations and confirmed-blocked profile IDs across unmounted routes", () => {
		expect(isConversationBlockedByProfile("100:200")).toBe(false);
		expect(isBlockedChatPathname("/chat/100:200")).toBe(false);

		notifyProfileBlocked(200);
		expect(isProfileConfirmedBlocked(200)).toBe(true);
		expect(isConversationBlockedByProfile("100:200")).toBe(true);
		expect(isConversationBlockedByProfile("100:300")).toBe(false);
		expect(isBlockedChatPathname("/chat/100%3A200")).toBe(true);
		expect(isBlockedChatPathname("/chat/100:300")).toBe(false);
		expect(
			blockedChatConversationIdFromPathname("/chat/100%3A200?foo=1"),
		).toBe("100:200");
		expect(blockedChatConversationIdFromPathname("/interest")).toBeNull();

		notifyProfileUnblocked(200);
		expect(isProfileConfirmedBlocked(200)).toBe(false);
		expect(isConversationBlockedByProfile("100:200")).toBe(false);
	});

	it("marks, clears on account switch, and unmarks explicit conversations", () => {
		markConversationBlocked("100:200");
		expect(isConversationBlocked("100:200")).toBe(true);
		expect(conversationContainsProfile("100:200", 200)).toBe(true);
		expect(conversationContainsProfile("100:200", 999)).toBe(false);

		unmarkConversationBlocked("100:200");
		expect(isConversationBlocked("100:200")).toBe(false);

		markConversationBlocked("100:200");
		clearAccountCaches();
		expect(isConversationBlocked("100:200")).toBe(false);
	});

	it("preserves exact originating screen instead of hardcoding /chat", () => {
		notifyProfileBlocked(200);
		expect(
			resolvePostBlockDestination(
				["/chat/100:200", "/interest", "/"],
				200,
			),
		).toBe("/interest");
		expect(
			resolvePostBlockDestination(["/chat/100:200", "/chat", "/"], 200),
		).toBe("/chat");
		expect(
			resolvePostBlockDestination(
				["/profile/200", "/chat/100:200", "/"],
				200,
			),
		).toBe("/");
		expect(
			resolvePostBlockDestination(
				["/chat/100%3A200", "/chat/100:200"],
				200,
			),
		).toBe("/chat");
		expect(
			resolvePostBlockDestination(["/chat/100:300", "/interest"], 200),
		).toBe("/chat/100:300");
	});

	it("executes 36 deterministic block-navigation lifecycle iterations with zero stale destination leaks", () => {
		const origins = [
			"/chat",
			"/interest",
			"/interest?tab=views",
			"/",
			"/chat?view=archived",
			"/chat?view=locked",
		];
		for (let i = 0; i < 36; i++) {
			clearAccountCaches();
			const partnerId = 500 + i;
			const convId = `100:${partnerId}`;
			const origin = origins[i % origins.length]!;
			const originClean = origin.split("?")[0]!;

			// Before block: conversation is allowed.
			expect(isConversationBlockedByProfile(convId)).toBe(false);
			expect(isBlockedChatPathname(`/chat/${convId}`)).toBe(false);

			// Authoritative block succeeds.
			notifyProfileBlocked(partnerId);
			expect(isConversationBlockedByProfile(convId)).toBe(true);
			expect(
				isBlockedChatPathname(`/chat/${encodeURIComponent(convId)}`),
			).toBe(true);

			// Repeated Back history stack always skips blocked chat & profile.
			const dest = resolvePostBlockDestination(
				[`/profile/${partnerId}`, `/chat/${convId}`, origin],
				partnerId,
			);
			expect(dest).toBe(originClean);
			expect(isBlockedChatPathname(dest)).toBe(false);
		}
	});

	it("notifies listeners when a profile is blocked", () => {
		const seen: number[] = [];
		const off = onProfileBlocked((id) => seen.push(id));
		notifyProfileBlocked(42);
		off();
		notifyProfileBlocked(43);
		expect(seen).toEqual([42]);
	});

	it("classifies HTTP 403 unauthorized_action accurately without catching generic errors", () => {
		expect(
			isUnauthorizedAction403({
				status: 403,
				message: "urn:gr:err:unauthorized_action Action not permitted",
			}),
		).toBe(true);
		expect(
			isUnauthorizedAction403({
				status: 403,
				message: "some other forbidden error",
			}),
		).toBe(false);
		expect(isUnauthorizedAction403(new Error("network offline"))).toBe(
			false,
		);
	});

	it("ReadReceiptQueue.destroy({ flush: false }) and cancelAll() do not dispatch read receipts", async () => {
		const markRead = vi.fn().mockResolvedValue(undefined);
		const q = new ReadReceiptQueue({ markRead });
		q.push({ messageId: "m1", timestamp: 100 });
		q.cancelAll();
		await q.flush();
		expect(markRead).not.toHaveBeenCalled();

		q.push({ messageId: "m2", timestamp: 200 });
		q.destroy({ flush: false });
		await q.flush();
		expect(markRead).not.toHaveBeenCalled();
	});
});
