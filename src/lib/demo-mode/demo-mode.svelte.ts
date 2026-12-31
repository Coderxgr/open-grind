import {
	type DemoConversation,
	type DemoLocation,
	type DemoProfile,
	INITIAL_DEMO_CONVERSATIONS,
	INITIAL_DEMO_LOCATIONS,
	INITIAL_DEMO_PHRASES,
	INITIAL_DEMO_PROFILES,
} from "./fixtures.ts";

const DEMO_MODE_KEY = "opengrind.demoMode.active.v1";

export interface DemoPreviewSettings {
	gridColumns: "2" | "3" | "4" | "5" | "auto";
	cardDensity: "comfortable" | "compact";
	navStyle: "floating" | "docked";
	themePreview: "amber" | "slate" | "emerald";
}

const DEFAULT_PREVIEW: DemoPreviewSettings = {
	gridColumns: "3",
	cardDensity: "comfortable",
	navStyle: "floating",
	themePreview: "amber",
};

function cloneConversations(): DemoConversation[] {
	return INITIAL_DEMO_CONVERSATIONS.map((c) => ({
		...c,
		messages: c.messages.map((m) => ({ ...m })),
	}));
}

/**
 * Isolated runtime Demo Mode store.
 * - Never touches real accounts, credentials, preferences, or caches.
 * - Never transmits network requests or real chat messages.
 * - Exiting wipes all temporary demo state and increments epoch to invalidate stale actions.
 */
class DemoModeStore {
	active = $state(false);
	#loaded = false;
	#epoch = 0;

	profiles = $state<DemoProfile[]>([...INITIAL_DEMO_PROFILES]);
	conversations = $state<DemoConversation[]>(cloneConversations());
	favoriteIds = $state<string[]>(["sample-p1", "sample-p4"]);
	phrases = $state<string[]>([...INITIAL_DEMO_PHRASES]);
	locations = $state<DemoLocation[]>(
		INITIAL_DEMO_LOCATIONS.map((l) => ({ ...l })),
	);
	preview = $state<DemoPreviewSettings>({ ...DEFAULT_PREVIEW });

	load(): void {
		if (this.#loaded) return;
		this.#loaded = true;
		try {
			this.active =
				globalThis.localStorage?.getItem(DEMO_MODE_KEY) === "1";
		} catch {
			this.active = false;
		}
	}

	enable(): void {
		this.#epoch += 1;
		this.active = true;
		this.#resetFixtures();
		try {
			globalThis.localStorage?.setItem(DEMO_MODE_KEY, "1");
		} catch {
			// Keep runtime demo active even if storage is unavailable.
		}
	}

	disable(): void {
		this.#epoch += 1;
		this.active = false;
		this.#resetFixtures();
		try {
			globalThis.localStorage?.removeItem(DEMO_MODE_KEY);
		} catch {
			// Non-fatal.
		}
	}

	setEnabled(next: boolean): void {
		if (next) this.enable();
		else this.disable();
	}

	toggleFavorite(profileId: string): void {
		if (!this.active) return;
		if (this.favoriteIds.includes(profileId)) {
			this.favoriteIds = this.favoriteIds.filter(
				(id) => id !== profileId,
			);
		} else {
			this.favoriteIds = [...this.favoriteIds, profileId];
		}
	}

	sendLocalMessage(profileId: string, rawText: string): boolean {
		if (!this.active) return false;
		const text = rawText.trim();
		if (!text) return false;
		const currentEpoch = this.#epoch;
		const now = new Date();
		const time = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
		const msgId = `dm-local-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
		const existing = this.conversations.find(
			(c) => c.profileId === profileId,
		);
		if (existing) {
			this.conversations = this.conversations.map((c) =>
				c.profileId === profileId && this.#epoch === currentEpoch
					? {
							...c,
							unread: 0,
							messages: [
								...c.messages,
								{ id: msgId, outgoing: true, text, time },
							],
						}
					: c,
			);
		} else {
			this.conversations = [
				...this.conversations,
				{
					profileId,
					unread: 0,
					messages: [{ id: msgId, outgoing: true, text, time }],
				},
			];
		}
		return true;
	}

	updatePreview(patch: Partial<DemoPreviewSettings>): void {
		if (!this.active) return;
		this.preview = { ...this.preview, ...patch };
	}

	#resetFixtures(): void {
		this.profiles = [...INITIAL_DEMO_PROFILES];
		this.conversations = cloneConversations();
		this.favoriteIds = ["sample-p1", "sample-p4"];
		this.phrases = [...INITIAL_DEMO_PHRASES];
		this.locations = INITIAL_DEMO_LOCATIONS.map((l) => ({ ...l }));
		this.preview = { ...DEFAULT_PREVIEW };
	}
}

export const demoModeStore = new DemoModeStore();
