import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";

import OverlayProbe from "#lib/components/shared/fixtures/OverlayProbe.svelte";
import {
	backGestureEventHandlers,
	runBackGestureHandlers,
	topBackGestureLayer,
} from "#lib/platform/back-gesture-event.svelte.ts";

const isShown = () => screen.queryByRole("dialog")?.dataset.state === "open";

async function openDialog({ dismissible }: { dismissible?: boolean } = {}) {
	const { rerender, unmount } = render(OverlayProbe, {
		overlay: "dialog",
		open: true,
		dismissible,
	});
	await tick();
	expect(isShown()).toBe(true);
	return { rerender, unmount };
}

const pressEscape = () => fireEvent.keyDown(document, { key: "Escape" });

afterEach(() => {
	cleanup();
	backGestureEventHandlers.clear();
});

describe("Dialog", () => {
	it("registers on the overlay layer, consumes one Back event, and lets the next one through", async () => {
		const stackHandler = vi.fn(() => false);
		backGestureEventHandlers.set(stackHandler, "stack");

		await openDialog();

		expect(topBackGestureLayer()).toBe("overlay");
		expect(backGestureEventHandlers.size).toBe(2);

		expect(runBackGestureHandlers()).toBe(true);
		await tick();

		expect(isShown()).toBe(false);
		expect(stackHandler).not.toHaveBeenCalled();
		expect(topBackGestureLayer()).toBe("stack");
		expect(backGestureEventHandlers.size).toBe(1);

		expect(runBackGestureHandlers()).toBe(true);
		expect(stackHandler).toHaveBeenCalledOnce();
	});

	it("closes on Escape and cleans up its Back handler", async () => {
		await openDialog();
		expect(backGestureEventHandlers.size).toBe(1);

		await pressEscape();
		await tick();

		expect(isShown()).toBe(false);
		expect(backGestureEventHandlers.size).toBe(0);
	});

	it("cleans up its Back handler when unmounted while open", async () => {
		const { unmount } = await openDialog();
		expect(backGestureEventHandlers.size).toBe(1);

		unmount();

		expect(backGestureEventHandlers.size).toBe(0);
	});
});
