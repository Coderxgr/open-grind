import { beforeEach, describe, expect, it, vi } from "vitest";

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));

vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));
vi.mock("#lib/api/account-caches.ts", () => ({ clearAccountCaches: vi.fn() }));
vi.mock("#lib/chat/inbox-last-viewed.svelte.ts", () => ({
	inboxLastViewed: { clearStored: vi.fn() },
}));
vi.mock("#lib/interest/taps-last-viewed.ts", () => ({
	tapsLastViewed: { clearStored: vi.fn() },
}));

import { accountsStore, MAX_ACCOUNTS } from "./accounts.svelte.ts";

function makeAccount(i: number, lastUsedAt: number, state = "disconnected") {
	return {
		localId: `acc-${i}`,
		remoteProfileId: `${1000 + i}`,
		displayName: `User ${i}`,
		avatarHash: null,
		authProvider: i % 2 === 0 ? "email" : "google",
		maskedIdentifier: `u***${i}@example.com`,
		credentialRef: `ma-session-acc-${i}`,
		sessionState: state,
		createdAt: 1000 + i,
		lastUsedAt,
		lastRefreshedAt: lastUsedAt,
	};
}

describe("Multi-account store", () => {
	beforeEach(() => {
		invokeMock.mockReset();
	});

	it("tracks active, inactive (sorted by lastUsedAt), mostRecentInactive, and 10-account limit", async () => {
		invokeMock.mockResolvedValueOnce({
			version: 1,
			activeAccountId: "acc-1",
			pendingRestoreAccountId: null,
			accounts: [
				makeAccount(1, 5000, "active"),
				makeAccount(2, 2000),
				makeAccount(3, 4000),
			],
		});

		await accountsStore.load();
		expect(accountsStore.hasMultipleAccounts).toBe(true);
		expect(accountsStore.canAddMore).toBe(true);
		expect(accountsStore.activeAccount?.localId).toBe("acc-1");
		expect(accountsStore.mostRecentInactive?.localId).toBe("acc-3");
		expect(accountsStore.inactiveAccounts.map((a) => a.localId)).toEqual([
			"acc-3",
			"acc-2",
		]);

		// At MAX_ACCOUNTS (10), adding more is blocked
		const full = Array.from({ length: MAX_ACCOUNTS }, (_, i) =>
			makeAccount(i, 1000 + i, i === 0 ? "active" : "disconnected"),
		);
		invokeMock.mockResolvedValueOnce({
			version: 1,
			activeAccountId: "acc-0",
			pendingRestoreAccountId: null,
			accounts: full,
		});
		await accountsStore.load();
		expect(accountsStore.canAddMore).toBe(false);
		expect(await accountsStore.prepareAddAccount()).toBe(false);
	});

	it("switches cleanly and surfaces auth-required on missing/expired target session", async () => {
		invokeMock.mockResolvedValueOnce({
			version: 1,
			activeAccountId: "acc-1",
			pendingRestoreAccountId: null,
			accounts: [makeAccount(1, 5000, "active"), makeAccount(2, 4000)],
		});
		await accountsStore.load();

		invokeMock.mockRejectedValueOnce("auth-required");
		invokeMock.mockResolvedValueOnce({
			version: 1,
			activeAccountId: "acc-1",
			pendingRestoreAccountId: null,
			accounts: [
				makeAccount(1, 5000, "active"),
				makeAccount(2, 4000, "auth-required"),
			],
		});
		expect(await accountsStore.switchTo("acc-2")).toBe("auth-required");

		invokeMock.mockResolvedValueOnce({
			version: 1,
			activeAccountId: "acc-2",
			pendingRestoreAccountId: null,
			accounts: [makeAccount(1, 5000), makeAccount(2, 6000, "active")],
		});
		invokeMock.mockResolvedValueOnce(undefined); // security_restart_app
		expect(await accountsStore.switchTo("acc-2")).toBe("ok");
		expect(invokeMock).toHaveBeenCalledWith("security_restart_app");
	});

	it("clears registry on signOutAll", async () => {
		invokeMock.mockResolvedValueOnce(undefined);
		await accountsStore.signOutAll();
		expect(accountsStore.accounts).toHaveLength(0);
		expect(accountsStore.activeAccount).toBeNull();
	});
});
