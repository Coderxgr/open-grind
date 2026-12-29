<script lang="ts">
	import EyeSlashIcon from "phosphor-svelte/lib/EyeSlashIcon";
	import { onMount } from "svelte";

	import { showErrorToast } from "#lib/api/error-toast.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import * as Item from "#lib/components/ui/item/index.ts";
	import SwitchField from "#lib/components/ui/switch-field/SwitchField.svelte";
	import { t } from "#lib/i18n/index.ts";
	import {
		refreshSecurityState,
		securityState,
		setFaceDownEnabled,
		setPanicModeEnabled,
		triggerPanicMode,
	} from "#lib/security/security.svelte.ts";

	let busyPanic = $state(false);
	let busyFaceDown = $state(false);
	const snapshot = $derived(securityState());

	onMount(() => {
		void refreshSecurityState();
	});

	async function togglePanic(next: boolean): Promise<void> {
		if (busyPanic) return;
		busyPanic = true;
		try {
			await setPanicModeEnabled(next);
		} catch (error) {
			showErrorToast({
				label: t("settings.setting.errors.saveFailed"),
				error,
			});
		} finally {
			busyPanic = false;
		}
	}

	async function toggleFaceDown(next: boolean): Promise<void> {
		if (busyFaceDown) return;
		busyFaceDown = true;
		try {
			await setFaceDownEnabled(next);
		} catch (error) {
			showErrorToast({
				label: t("settings.setting.errors.saveFailed"),
				error,
			});
		} finally {
			busyFaceDown = false;
		}
	}
</script>

<p class="px-1 text-sm text-muted-foreground">
	{t("settings.security.panicMode.description")}
</p>

<div class="mt-3 flex flex-col gap-3">
	<SwitchField
		title={t("settings.security.panicMode.enable.title")}
		description={t("settings.security.panicMode.enable.description")}
		busy={busyPanic}
		bind:checked={
			() => snapshot.panicModeEnabled,
			(next) => void togglePanic(next)
		}
	/>

	<SwitchField
		title={t("settings.security.panicMode.faceDown.title")}
		description={snapshot.faceDownSensorAvailable
			? t("settings.security.panicMode.faceDown.description")
			: t("settings.security.panicMode.faceDown.unavailable")}
		disabled={!snapshot.panicModeEnabled || !snapshot.faceDownSensorAvailable}
		busy={busyFaceDown}
		bind:checked={
			() => snapshot.faceDownEnabled,
			(next) => void toggleFaceDown(next)
		}
	/>

	<Item.Root variant="outline" class="flex-col items-stretch gap-3 p-4">
		<Item.Content class="gap-1">
			<Item.Title>
				{t("settings.security.panicMode.activate.title")}
			</Item.Title>
			<Item.Description class="line-clamp-none text-wrap">
				{t("settings.security.panicMode.activate.description")}
			</Item.Description>
		</Item.Content>
		<Button
			type="button"
			variant="secondary"
			class="w-full"
			onclick={() => void triggerPanicMode()}
		>
			<EyeSlashIcon class="size-4" />
			{t("settings.security.panicMode.activate.button")}
		</Button>
	</Item.Root>
</div>

{#if !snapshot.appLockEnabled || !snapshot.hasPin}
	<p class="mt-3 px-1 text-xs text-muted-foreground">
		{t("settings.security.panicMode.pinNotice")}
	</p>
{/if}

<p class="mt-2 px-1 text-xs text-muted-foreground">
	{t("settings.security.panicMode.dataSafety")}
</p>
