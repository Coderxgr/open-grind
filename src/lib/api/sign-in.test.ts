import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	events: [] as string[],
	goto: vi.fn(() => {
		mocks.events.push("goto");
		return Promise.resolve();
	}),
	completeAddAccount: vi.fn(() => {
		mocks.events.push("completeAddAccount");
		return Promise.resolve();
	}),
	queueRouteWhileLocked: vi.fn(() => {
		mocks.events.push("queueRouteWhileLocked");
		return true;
	}),
	appLocked: false,
}));

vi.mock("$app/navigation", () => ({ goto: mocks.goto }));
vi.mock("#lib/accounts/accounts.svelte.ts", () => ({
	accountsStore: { completeAddAccount: mocks.completeAddAccount },
}));
vi.mock("#lib/api/account-status-state.svelte.ts", () => ({
	showAccountRestriction: () => false,
	showAccountStatus: vi.fn(),
	showAccountStatusForError: vi.fn(),
}));
vi.mock("#lib/api/error-toast.ts", () => ({ showErrorToast: vi.fn() }));
vi.mock("#lib/api/storage-notice.ts", () => ({
	noticeStorageBackend: () => Promise.resolve(),
}));
vi.mock("#lib/api/users/profiles.ts", () => ({ clearProfileCaches: vi.fn() }));
vi.mock("#lib/security/security.svelte.ts", () => ({
	isAppLocked: () => mocks.appLocked,
	queueRouteWhileLocked: mocks.queueRouteWhileLocked,
}));

import { finishSignIn } from "./sign-in";

beforeEach(() => {
	mocks.events = [];
	mocks.appLocked = false;
	mocks.goto.mockClear();
	mocks.completeAddAccount.mockClear();
	mocks.queueRouteWhileLocked.mockClear();
});

describe("finishSignIn App Lock and account registration ordering", () => {
	it("awaits account registration before navigating home when unlocked", async () => {
		await finishSignIn(
			{ restriction: null },
			{ authProvider: "email", identifierHint: "user@example.com" },
		);

		expect(mocks.completeAddAccount).toHaveBeenCalledWith({
			authProvider: "email",
			identifierHint: "user@example.com",
		});
		expect(mocks.events).toEqual(["completeAddAccount", "goto"]);
		expect(mocks.queueRouteWhileLocked).not.toHaveBeenCalled();
	});

	it("persists the account but queues navigation instead of opening protected UI while locked", async () => {
		mocks.appLocked = true;

		await finishSignIn({ restriction: null }, { authProvider: "google" });

		expect(mocks.completeAddAccount).toHaveBeenCalledWith({
			authProvider: "google",
		});
		expect(mocks.events).toEqual([
			"completeAddAccount",
			"queueRouteWhileLocked",
		]);
		expect(mocks.goto).not.toHaveBeenCalled();
	});
});
