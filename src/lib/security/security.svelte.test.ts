// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.hoisted(() => vi.fn());

vi.mock("@tauri-apps/api/core", () => ({
	invoke: invokeMock,
	Channel: class {
		onmessage: ((value: unknown) => void) | null = null;
	},
}));

import {
	consumePendingRouteAfterUnlock,
	isAppLocked,
	onPanicActivated,
	queueRouteWhileLocked,
	refreshSecurityState,
	triggerPanicMode,
	verifyAppPin,
} from "./security.svelte";
import { DEFAULT_SECURITY_STATE } from "./types";

beforeEach(() => {
	invokeMock.mockReset();
});

describe("security state store", () => {
	it("queues deep links while locked and delivers them only after unlock", async () => {
		invokeMock.mockResolvedValueOnce({
			...DEFAULT_SECURITY_STATE,
			appLockEnabled: true,
			hasPin: true,
			appLocked: true,
		});
		await refreshSecurityState();
		expect(isAppLocked()).toBe(true);

		expect(queueRouteWhileLocked("/chat/42")).toBe(true);

		invokeMock.mockResolvedValueOnce({
			...DEFAULT_SECURITY_STATE,
			appLockEnabled: true,
			hasPin: true,
			appLocked: false,
		});
		await verifyAppPin("123456");
		expect(isAppLocked()).toBe(false);
		expect(consumePendingRouteAfterUnlock()).toBeNull();
	});

	it("does not queue routes when unlocked", async () => {
		invokeMock.mockResolvedValueOnce({
			...DEFAULT_SECURITY_STATE,
			appLocked: false,
		});
		await refreshSecurityState();
		expect(queueRouteWhileLocked("/chat/99")).toBe(false);
	});

	it("notifies panic listeners immediately when triggered", async () => {
		const listener = vi.fn();
		const stop = onPanicActivated(listener);
		invokeMock.mockResolvedValueOnce({
			...DEFAULT_SECURITY_STATE,
			panicModeEnabled: true,
		});
		await triggerPanicMode();
		expect(listener).toHaveBeenCalledOnce();
		stop();
	});
});
