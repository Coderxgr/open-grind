<script lang="ts">
	import { onMount } from "svelte";

	import { showErrorToast } from "#lib/api/error-toast.ts";
	import SwitchField from "#lib/components/ui/switch-field/SwitchField.svelte";
	import { t } from "#lib/i18n/index.ts";
	import {
		refreshSecurityState,
		securityState,
		setRecentAppsPrivacy,
	} from "#lib/security/security.svelte.ts";

	let busy = $state(false);
	const snapshot = $derived(securityState());
	const legacyCoupled = $derived(
		snapshot.sdkInt > 0 && snapshot.sdkInt < 33,
	);

	onMount(() => {
		void refreshSecurityState();
	});

	async function toggle(next: boolean): Promise<void> {
		if (busy) return;
		busy = true;
		try {
			await setRecentAppsPrivacy(next);
		} catch (error) {
			showErrorToast({
				label: t("settings.setting.errors.saveFailed"),
				error,
			});
		} finally {
			busy = false;
		}
	}
</script>

<SwitchField
	title={t("settings.security.recentAppsPrivacy.title")}
	description={t("settings.security.recentAppsPrivacy.description")}
	{busy}
	bind:checked={() => snapshot.recentAppsPrivacy, (next) => void toggle(next)}
/>

<p class="mt-3 px-1 text-xs text-muted-foreground">
	{#if legacyCoupled}
		{t("settings.security.recentAppsPrivacy.noteLegacy")}
	{:else}
		{t("settings.security.recentAppsPrivacy.noteAndroid13")}
	{/if}
</p>
