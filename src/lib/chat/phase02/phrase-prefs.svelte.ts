const PREFS_KEY = "opengrind.savedPhrases.prefs.v1";

class SavedPhrasePrefsStore {
	showBar = $state(true);
	showAddButton = $state(true);
	#loaded = false;

	load(): void {
		if (this.#loaded) return;
		this.#loaded = true;
		try {
			const raw = globalThis.localStorage?.getItem(PREFS_KEY);
			if (!raw) return;
			const parsed = JSON.parse(raw) as Record<string, unknown>;
			if (typeof parsed.showBar === "boolean") {
				this.showBar = parsed.showBar;
			}
			if (typeof parsed.showAddButton === "boolean") {
				this.showAddButton = parsed.showAddButton;
			}
		} catch {
			// Fall back to safe defaults if stored preferences are unreadable.
		}
	}

	setShowBar(value: boolean): void {
		this.showBar = value;
		this.#save();
	}

	setShowAddButton(value: boolean): void {
		this.showAddButton = value;
		this.#save();
	}

	#save(): void {
		try {
			globalThis.localStorage?.setItem(
				PREFS_KEY,
				JSON.stringify({
					showBar: this.showBar,
					showAddButton: this.showAddButton,
				}),
			);
		} catch {
			// Non-fatal; keep runtime toggle active.
		}
	}
}

export const savedPhrasePrefs = new SavedPhrasePrefsStore();
