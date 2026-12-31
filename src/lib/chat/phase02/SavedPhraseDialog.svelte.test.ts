// @vitest-environment jsdom

import {
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
	invoke: (...args: unknown[]) => invokeMock(...args),
}));

let testing: typeof import("@testing-library/svelte");

beforeAll(async () => {
	testing = await import("@testing-library/svelte");
	await import("./SavedPhraseDialog.svelte");
}, 90_000);

beforeEach(() => {
	vi.clearAllMocks();
});

afterEach(() => {
	testing.cleanup();
});

describe("SavedPhraseDialog save blink regression", () => {
	it("never flashes duplicate error while saving and closing a new phrase", async () => {
		let resolveSave!: (value: unknown) => void;
		invokeMock.mockImplementation(
			(cmd: string, args: Record<string, unknown>) => {
				if (cmd === "chat_quick_replies_load") {
					return Promise.resolve({
						version: 1,
						profileId: "p1",
						categories: [],
						replies: [],
					});
				}
				if (cmd === "chat_quick_replies_save") {
					return new Promise((resolve) => {
						resolveSave = () => resolve(args.record);
					});
				}
				return Promise.resolve(null);
			},
		);

		const { quickRepliesStore } = await import("./quick-replies.svelte.ts");
		await quickRepliesStore.load("p1");
		const { default: SavedPhraseDialog } =
			await import("./SavedPhraseDialog.svelte");

		testing.render(SavedPhraseDialog, { open: true, mode: "create" });
		const input = testing.screen.getByPlaceholderText("Phrase");
		await testing.fireEvent.input(input, {
			target: { value: "Good morning!" },
		});

		const saveBtn = testing.screen.getByRole("button", { name: "Save" });
		await testing.fireEvent.click(saveBtn);

		// During in-flight persist (optimistic reply already in store): NO duplicate error!
		expect(document.body.textContent).not.toContain("already saved");

		resolveSave(null);
		await new Promise((r) => setTimeout(r, 30));

		// During close / immediately after save: NO duplicate error!
		expect(document.body.textContent).not.toContain("already saved");
	});

	it("shows duplicate error for pre-existing phrase and prevents double-submit", async () => {
		let saveCalls = 0;
		invokeMock.mockImplementation(
			(cmd: string, args: Record<string, unknown>) => {
				if (cmd === "chat_quick_replies_load") {
					return Promise.resolve({
						version: 1,
						profileId: "p2",
						categories: [],
						replies: [
							{
								id: "qr-existing",
								title: "Existing",
								content: "Existing phrase",
								categoryId: "uncategorized",
								order: 0,
								visible: true,
								createdAt: 1000,
								updatedAt: 1000,
							},
						],
					});
				}
				if (cmd === "chat_quick_replies_save") {
					saveCalls += 1;
					return Promise.resolve(args.record);
				}
				return Promise.resolve(null);
			},
		);

		const { quickRepliesStore } = await import("./quick-replies.svelte.ts");
		await quickRepliesStore.load("p2");
		const { default: SavedPhraseDialog } =
			await import("./SavedPhraseDialog.svelte");

		testing.render(SavedPhraseDialog, { open: true, mode: "create" });
		const input = testing.screen.getByPlaceholderText("Phrase");
		await testing.fireEvent.input(input, {
			target: { value: "existing phrase" },
		});
		expect(document.body.textContent).toContain("already saved");
		const saveBtn = testing.screen.getByRole("button", { name: "Save" });
		expect((saveBtn as HTMLButtonElement).disabled).toBe(true);

		// Unique phrase double-click triggers exactly ONE persist call
		await testing.fireEvent.input(input, {
			target: { value: "Unique phrase 👋" },
		});
		await Promise.all([
			testing.fireEvent.click(saveBtn),
			testing.fireEvent.click(saveBtn),
		]);
		await new Promise((r) => setTimeout(r, 30));
		expect(saveCalls).toBe(1);
		expect(document.body.textContent).not.toContain("already saved");
	});
});
