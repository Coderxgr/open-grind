// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.hoisted(() => vi.fn());

vi.mock("@tauri-apps/api/core", () => ({
	invoke: invokeMock,
	Channel: class {
		onmessage: ((value: unknown) => void) | null = null;
	},
}));

import { refreshSecurityState } from "#lib/security/security.svelte.ts";
import { DEFAULT_SECURITY_STATE } from "#lib/security/types.ts";
import DashboardPage from "./+page.svelte";

afterEach(() => {
	cleanup();
	invokeMock.mockReset();
});

describe("Privacy Dashboard page", () => {
	it("reflects effective privacy configuration and permission states without exposing secrets", async () => {
		invokeMock.mockResolvedValue({
			...DEFAULT_SECURITY_STATE,
			screenshotMode: "sensitive",
			recentAppsPrivacy: true,
			panicModeEnabled: false,
			faceDownSensorAvailable: true,
			notificationPrivacyMode: "private",
			appLockEnabled: true,
			hasPin: true,
			biometricEnabled: true,
			biometricStatus: "available",
			autoLockTimeout: "5m",
			permissions: [
				{ id: "notifications", status: "granted", declared: true },
				{ id: "microphone", status: "denied", declared: true },
				{ id: "camera", status: "not-applicable", declared: false },
			],
		});

		await refreshSecurityState();
		render(DashboardPage);

		expect(screen.getByText("Sensitive Screens Only")).toBeTruthy();
		expect(screen.getAllByText("Private Notifications").length).toBe(2);
		expect(screen.getByText("Configured")).toBeTruthy();
		expect(screen.getByText("After 5 Minutes")).toBeTruthy();
		expect(screen.getByText("Allowed")).toBeTruthy();
		expect(screen.getByText("Blocked")).toBeTruthy();
		expect(screen.getByText("Not Used")).toBeTruthy();

		// Must never expose PIN hashes or secrets
		expect(document.body.textContent).not.toMatch(/\$argon2id\$/);
	});
});
