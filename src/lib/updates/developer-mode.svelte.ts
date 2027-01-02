export const DEVELOPER_MODE_STORAGE_KEY = "opengrind.developerMode.enabled.v1";

const LEGACY_DEVELOPER_MODE_KEYS = [
	"opengrind.developerMode.enabled",
	"opengrind.developer.enabled",
] as const;

function resolveBuildDefault(): boolean {
	if (typeof __DEVELOPER_SETTINGS__ === "boolean") {
		return __DEVELOPER_SETTINGS__;
	}
	return false;
}

/**
 * Device-scoped runtime preference for exposing safe Developer Settings.
 * - Defaults to OFF on public release installations.
 * - Never cleared on account switch or sign-out so user preference survives
 *   restarts, process recreation, and compatible APK upgrades.
 * - Does not enable debuggable runtime, cleartext traffic, or unsafe tools.
 */
class DeveloperModeStore {
	enabled = $state(false);
	#loaded = false;

	load(buildDefault = resolveBuildDefault()): void {
		if (this.#loaded) return;
		this.#loaded = true;
		try {
			const storage = globalThis.localStorage;
			if (!storage) {
				this.enabled = buildDefault;
				return;
			}
			const current = storage.getItem(DEVELOPER_MODE_STORAGE_KEY);
			if (current === "1" || current === "0") {
				this.enabled = current === "1";
				return;
			}
			for (const legacyKey of LEGACY_DEVELOPER_MODE_KEYS) {
				const legacyValue = storage.getItem(legacyKey);
				if (legacyValue === "1" || legacyValue === "0") {
					const parsed = legacyValue === "1";
					storage.setItem(
						DEVELOPER_MODE_STORAGE_KEY,
						parsed ? "1" : "0",
					);
					storage.removeItem(legacyKey);
					this.enabled = parsed;
					return;
				}
				if (legacyValue !== null) {
					storage.removeItem(legacyKey);
				}
			}
			this.enabled = buildDefault;
		} catch {
			this.enabled = buildDefault;
		}
	}

	enable(): void {
		this.setEnabled(true);
	}

	disable(): void {
		this.setEnabled(false);
	}

	setEnabled(next: boolean): void {
		this.#loaded = true;
		this.enabled = next;
		try {
			globalThis.localStorage?.setItem(
				DEVELOPER_MODE_STORAGE_KEY,
				next ? "1" : "0",
			);
		} catch {
			// Keep reactive state updated even if storage is unavailable.
		}
	}

	resetForTests(): void {
		this.#loaded = false;
		this.enabled = false;
	}
}

export const developerModeStore = new DeveloperModeStore();
