import { beforeEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
	invoke: (...args: unknown[]) => invokeMock(...args),
}));

import { lockedChatsStore } from "./locked-chats.svelte.ts";

describe("LockedChatsStore stability & isolation (Task 039)", () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		invokeMock.mockResolvedValue({
			hasLockedChats: false,
			authorized: false,
			conversationIds: null,
			storageError: null,
		});
		await lockedChatsStore.clearForAccountSwitch();
	});

	it("transitions through explicit mutually exclusive states (LOCK-039-01..06, 14..15)", async () => {
		expect(lockedChatsStore.viewState({ entryCount: 0 })).toBe(
			"INITIALIZING",
		);

		await lockedChatsStore.loadStatus("100");
		expect(lockedChatsStore.viewState({ entryCount: 0 })).toBe(
			"AUTHENTICATION_REQUIRED",
		);

		invokeMock.mockRejectedValueOnce(new Error("wrong-pin"));
		await expect(
			lockedChatsStore.authorizeWithPin("000000"),
		).rejects.toThrow("wrong-pin");
		expect(lockedChatsStore.authorized).toBe(false);
		expect(lockedChatsStore.viewState({ entryCount: 0 })).toBe(
			"AUTHENTICATION_FAILED",
		);

		invokeMock.mockResolvedValueOnce({
			hasLockedChats: false,
			authorized: true,
			conversationIds: [],
			storageError: null,
		});
		await lockedChatsStore.authorizeWithPin("123456");
		expect(lockedChatsStore.authorized).toBe(true);
		expect(lockedChatsStore.viewState({ entryCount: 0 })).toBe(
			"AUTHENTICATED_EMPTY",
		);
		expect(lockedChatsStore.viewState({ entryCount: 2 })).toBe(
			"AUTHENTICATED_CONTENT",
		);
		expect(
			lockedChatsStore.viewState({ entryCount: 0, loading: true }),
		).toBe("AUTHENTICATED_LOADING");
		expect(lockedChatsStore.viewState({ entryCount: 0, error: true })).toBe(
			"AUTHENTICATED_ERROR",
		);
	});

	it("blocks duplicate concurrent PIN/biometric requests (LOCK-039-07..09)", async () => {
		await lockedChatsStore.loadStatus("100");
		let resolveAuth!: (v: unknown) => void;
		invokeMock.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					resolveAuth = resolve;
				}),
		);
		const first = lockedChatsStore.authorizeWithPin("123456");
		expect(lockedChatsStore.authenticating).toBe(true);
		expect(lockedChatsStore.viewState({ entryCount: 0 })).toBe(
			"AUTHENTICATING",
		);
		await expect(
			lockedChatsStore.authorizeWithPin("123456"),
		).rejects.toThrow("auth-in-progress");
		resolveAuth({
			hasLockedChats: true,
			authorized: true,
			conversationIds: ["c1"],
			storageError: null,
		});
		await first;
		expect(lockedChatsStore.authorized).toBe(true);
		expect(lockedChatsStore.isLocked("c1")).toBe(true);
	});

	it("rejects stale auth callbacks after account switch (LOCK-039-16..17)", async () => {
		await lockedChatsStore.loadStatus("100");
		let resolveOld!: (v: unknown) => void;
		invokeMock.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					resolveOld = resolve;
				}),
		);
		const pending = lockedChatsStore.authorizeWithPin("123456");
		await lockedChatsStore.clearForAccountSwitch();
		await lockedChatsStore.loadStatus("200");

		resolveOld({
			hasLockedChats: true,
			authorized: true,
			conversationIds: ["secret-100"],
			storageError: null,
		});
		await pending;
		expect(lockedChatsStore.profileId).toBe("200");
		expect(lockedChatsStore.authorized).toBe(false);
		expect(lockedChatsStore.isLocked("secret-100")).toBe(false);
	});
});
