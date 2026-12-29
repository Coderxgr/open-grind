import { preferencesSnapshot } from "#lib/app-data/preferences.svelte.ts";
import { applyAppearanceToDocument, resolveEffectiveTheme } from "./apply.ts";
import {
	type DynamicColorsStatus,
	fetchDynamicColors,
	mapDynamicPaletteToTokens,
} from "./dynamic-colors.ts";
import type { ThemeTokens } from "./themes.ts";

class AppearanceState {
	dynamicStatus = $state<DynamicColorsStatus>({
		available: false,
		apiLevel: 0,
	});
	draftTokens = $state<ThemeTokens | null>(null);
	draftIsDark = $state<boolean | null>(null);
	#dynamicLoaded = false;

	async refreshDynamicColors(): Promise<DynamicColorsStatus> {
		const status = await fetchDynamicColors();
		this.dynamicStatus = status;
		this.#dynamicLoaded = true;
		return status;
	}

	ensureDynamicColorsLoaded(): void {
		if (this.#dynamicLoaded) return;
		this.#dynamicLoaded = true;
		void this.refreshDynamicColors();
	}

	setDraftPreview(tokens: ThemeTokens, isDark: boolean): void {
		this.draftTokens = tokens;
		this.draftIsDark = isDark;
	}

	clearDraftPreview(): void {
		this.draftTokens = null;
		this.draftIsDark = null;
	}

	applyCurrent(): void {
		const prefs = preferencesSnapshot();
		const mapped = mapDynamicPaletteToTokens(this.dynamicStatus);
		const resolved =
			this.draftTokens !== null
				? {
						tokens: this.draftTokens,
						isDark: this.draftIsDark ?? true,
						id: "draft-preview",
					}
				: resolveEffectiveTheme({
						source: prefs.dynamicColorsEnabled
							? "dynamic"
							: prefs.themeSource,
						presetId: prefs.themePresetId,
						customThemes: prefs.customThemes,
						activeCustomThemeId: prefs.activeCustomThemeId,
						dynamicTokens: mapped?.tokens ?? null,
						dynamicIsDark: mapped?.isDark ?? true,
					});

		applyAppearanceToDocument({
			tokens: resolved.tokens,
			isDark: resolved.isDark,
			themeId: resolved.id,
			fontFamily: prefs.fontFamily,
			fontSizePreset: prefs.fontSizePreset,
			animationMode: prefs.animationMode,
			chatBubbleShape: prefs.chatBubbleShape,
			chatBubbleOpacity: prefs.chatBubbleOpacity,
			chatBubbleCustomIn: prefs.chatBubbleCustomIn,
			chatBubbleCustomOut: prefs.chatBubbleCustomOut,
		});
	}
}

export const appearanceState = new AppearanceState();
