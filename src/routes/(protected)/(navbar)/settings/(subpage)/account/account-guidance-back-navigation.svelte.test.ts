// @vitest-environment jsdom

import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const linkOpener = vi.hoisted(() => ({ openExternalLink: vi.fn() }));
const tauriCore = vi.hoisted(() => ({
	backButtonCallback: null as
		| ((payload: { canGoBack: boolean }) => void)
		| null,
	addPluginListener: vi.fn(
		(
			plugin: string,
			event: string,
			callback: (payload: { canGoBack: boolean }) => void,
		) => {
			if (plugin === "app" && event === "back-button") {
				tauriCore.backButtonCallback = callback;
			}
			return Promise.resolve({ unregister: () => Promise.resolve() });
		},
	),
	invoke: vi.fn(() => Promise.resolve()),
}));

vi.mock("@tauri-apps/api/core", async (importOriginal) => ({
	...(await importOriginal<typeof import("@tauri-apps/api/core")>()),
	addPluginListener: tauriCore.addPluginListener,
	invoke: tauriCore.invoke,
}));
vi.mock("#lib/platform/link-opener.ts", () => linkOpener);
vi.mock("$app/state", () => ({
	page: { url: new URL("https://app.opengrind.org/settings/account") },
}));

import {
	backGestureEventHandlers,
	topBackGestureLayer,
} from "#lib/platform/back-gesture-event.svelte.ts";
import { makeStack } from "#lib/platform/system-back-gesture-test-helpers.svelte.ts";
import {
	attachSystemBackGesture,
	installSystemBack,
} from "#lib/platform/system-back-gesture.svelte.ts";
import { resetPlatform, runningOn } from "#lib/test/platform.ts";
import AccountSettingsPage from "./+page.svelte";

const DIALOG_CASES = [
	{
		row: "Email",
		slot: "account-item-email",
		title: "Manage email in the official app",
		helpUrl:
			"https://help.grindr.com/hc/en-us/articles/1500008383042-How-to-change-your-email-address-or-password",
	},
	{
		row: "Password",
		slot: "account-item-password",
		title: "Manage password in the official app",
		helpUrl:
			"https://help.grindr.com/hc/en-us/articles/1500008383042-How-to-change-your-email-address-or-password",
	},
	{
		row: "Delete account",
		slot: "account-item-deleteAccount",
		title: "Delete account in the official app",
		helpUrl:
			"https://help.grindr.com/hc/en-us/articles/1500008669141-How-to-delete-your-account",
	},
] as const;

let historyBackSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
	runningOn("android");
	installSystemBack();
	historyBackSpy = vi
		.spyOn(window.history, "back")
		.mockImplementation(() => {});
	vi.clearAllMocks();
});

afterEach(() => {
	cleanup();
	resetPlatform();
	historyBackSpy.mockRestore();
	delete window.__AndroidOnBackGesture;
	delete window.__AndroidOnBackGestureStart;
	delete window.__AndroidOnBackGestureCancel;
	delete window.__AndroidBack;
	tauriCore.backButtonCallback = null;
	backGestureEventHandlers.clear();
});

describe("OPEN-GRIND-ACCOUNT-DIALOG-NAVIGATION-FIX-032.2", () => {
	it("preserves exact Task 032.1 Account Settings row order and has no Demo Mode overlay", () => {
		const { container } = render(AccountSettingsPage);

		const rowLabels = [
			...container.querySelectorAll('[data-slot="item-title"]'),
		].map((el) => el.textContent?.trim());

		expect(rowLabels).toEqual([
			"Privacy",
			"Email",
			"Password",
			"Blocked Users",
			"Hidden Users",
			"Delete account",
		]);
		expect(
			container.querySelector('[data-slot="account-item-deleteAccount"]')
				?.className,
		).toContain("text-destructive");
		expect(
			document.querySelector('[data-slot="demo-mode-overlay"]'),
		).toBeNull();
	});

	it.each(DIALOG_CASES)(
		"dismisses only $row dialog on Android Back without navigating underlying stack or calling history.back",
		async ({ row, slot, title }) => {
			const { stack, calls } = makeStack();
			const detachStack = attachSystemBackGesture(stack);
			render(AccountSettingsPage);

			const rowButton = screen.getByRole("button", { name: row });
			expect(rowButton.dataset.slot).toBe(slot);

			await fireEvent.click(rowButton);
			await tick();
			expect(screen.getByText(title)).toBeTruthy();
			expect(topBackGestureLayer()).toBe("overlay");
			expect(backGestureEventHandlers.size).toBe(2);

			// Predictive Back gesture must not arm or slide the underlying stack behind the dialog.
			expect(window.__AndroidOnBackGestureStart?.()).toBe(false);
			expect(calls.begin).toBe(0);
			expect(calls.commit).toBe(0);

			// First Android Back (via Tauri back-button event) consumes event and closes dialog only.
			tauriCore.backButtonCallback?.({ canGoBack: true });
			await tick();

			await waitFor(() =>
				expect(screen.queryByRole("dialog")).toBeNull(),
			);
			expect(historyBackSpy).not.toHaveBeenCalled();
			expect(calls.begin).toBe(0);
			expect(calls.commit).toBe(0);
			expect(topBackGestureLayer()).toBe("stack");
			expect(backGestureEventHandlers.size).toBe(1);

			// Second intentional Android Back navigates normally.
			tauriCore.backButtonCallback?.({ canGoBack: true });
			expect(historyBackSpy).toHaveBeenCalledTimes(1);

			detachStack();
			expect(backGestureEventHandlers.size).toBe(0);
		},
	);

	it.each(DIALOG_CASES)(
		"handles repeated Android Back (10x) and Close button (5x) cycles for $row with zero stale listeners",
		async ({ row, slot, title }) => {
			render(AccountSettingsPage);
			const rowButton = screen.getByRole("button", { name: row });

			for (let i = 0; i < 10; i += 1) {
				await fireEvent.click(rowButton);
				await tick();
				expect(screen.getByText(title)).toBeTruthy();
				expect(backGestureEventHandlers.size).toBe(1);

				expect(window.__AndroidOnBackGesture?.()).toBe(false);
				await waitFor(() =>
					expect(screen.queryByRole("dialog")).toBeNull(),
				);
				expect(historyBackSpy).not.toHaveBeenCalled();
				expect(backGestureEventHandlers.size).toBe(0);
			}

			for (let i = 0; i < 5; i += 1) {
				await fireEvent.click(rowButton);
				await tick();
				expect(screen.getByText(title)).toBeTruthy();
				expect(backGestureEventHandlers.size).toBe(1);

				await fireEvent.click(
					screen.getByRole("button", { name: "Close" }),
				);
				await waitFor(() =>
					expect(screen.queryByRole("dialog")).toBeNull(),
				);
				expect(historyBackSpy).not.toHaveBeenCalled();
				expect(backGestureEventHandlers.size).toBe(0);
				expect(
					document.querySelector(`[data-slot="${slot}"]`),
				).not.toBeNull();
			}
		},
	);

	it.each(DIALOG_CASES)(
		"renders Close (left, outline) and Open Help Center (right, primary) in a responsive horizontal footer for $row",
		async ({ row, helpUrl }) => {
			render(AccountSettingsPage);

			await fireEvent.click(screen.getByRole("button", { name: row }));
			await tick();

			const footer = document.querySelector(
				'[data-slot="dialog-footer"]',
			);
			expect(footer).not.toBeNull();
			expect(footer?.className).toContain("flex-row");
			expect(footer?.className).toContain("flex-wrap-reverse");

			const buttons = [...(footer?.querySelectorAll("button") ?? [])];
			expect(buttons.map((b) => b.textContent?.trim())).toEqual([
				"Close",
				"Open Help Center",
			]);
			const closeButton = buttons[0];
			const helpButton = buttons[1];
			if (!closeButton || !helpButton) {
				throw new Error("Expected Close and Open Help Center buttons");
			}

			await fireEvent.click(helpButton);
			expect(linkOpener.openExternalLink).toHaveBeenCalledWith(helpUrl);
			expect(historyBackSpy).not.toHaveBeenCalled();
			// Dialog stays open on Account Settings when opening external browser.
			expect(screen.getByRole("dialog")).toBeTruthy();

			await fireEvent.click(closeButton);
			await waitFor(() =>
				expect(screen.queryByRole("dialog")).toBeNull(),
			);
		},
	);

	it("keeps overlay handler absent after rapid Back presses once dialog is dismissed", async () => {
		const { stack, calls } = makeStack();
		const detachStack = attachSystemBackGesture(stack);
		render(AccountSettingsPage);

		await fireEvent.click(screen.getByRole("button", { name: "Email" }));
		await tick();

		// First Back consumes and closes dialog.
		tauriCore.backButtonCallback?.({ canGoBack: true });
		await tick();
		expect(historyBackSpy).not.toHaveBeenCalled();
		expect(calls.commit).toBe(0);
		expect(topBackGestureLayer()).toBe("stack");

		// Second intentional Back navigates once.
		tauriCore.backButtonCallback?.({ canGoBack: true });
		expect(historyBackSpy).toHaveBeenCalledTimes(1);

		detachStack();
	});

	it("prevents stale overlay listeners when unmounted while a dialog is open", async () => {
		const { unmount } = render(AccountSettingsPage);

		await fireEvent.click(screen.getByRole("button", { name: "Password" }));
		await tick();
		expect(backGestureEventHandlers.size).toBe(1);

		unmount();
		expect(backGestureEventHandlers.size).toBe(0);
	});
});
