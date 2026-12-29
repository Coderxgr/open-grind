<script lang="ts">
	import FingerprintIcon from "phosphor-svelte/lib/FingerprintIcon";
	import LockSimpleIcon from "phosphor-svelte/lib/LockSimpleIcon";

	import { lockedChatsStore } from "#lib/chat/phase02/locked-chats.svelte.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import { Input } from "#lib/components/ui/input/index.ts";
	import { Spinner } from "#lib/components/ui/spinner/index.ts";
	import { t } from "#lib/i18n/index.ts";
	import { securityState } from "#lib/security/security.svelte.ts";

	let {
		onAuthorized,
	}: {
		onAuthorized?: () => void;
	} = $props();

	let pin = $state("");
	let busy = $state(false);
	let errorText = $state<string | null>(null);

	const sec = $derived(securityState());
	const hasAppPin = $derived(sec.appLockEnabled && sec.hasPin);
	const canBiometric = $derived(
		hasAppPin &&
			sec.biometricEnabled &&
			sec.biometricStatus === "available",
	);

	async function unlockWithPin(): Promise<void> {
		if (busy || pin.length < 6) {
			errorText = t("chat.inboxViews.lockedAuthError");
			return;
		}
		busy = true;
		errorText = null;
		const candidate = pin;
		pin = "";
		try {
			await lockedChatsStore.authorizeWithPin(candidate);
			onAuthorized?.();
		} catch {
			errorText = t("chat.inboxViews.lockedAuthError");
		} finally {
			busy = false;
		}
	}

	async function unlockWithBiometric(): Promise<void> {
		if (busy || !canBiometric) return;
		busy = true;
		errorText = null;
		try {
			await lockedChatsStore.authorizeWithBiometric({
				title: t("chat.inboxViews.lockedAuthHeading"),
				subtitle: t("chat.inboxViews.lockedAuthDescription"),
				cancelLabel: t("chat.inboxViews.lockedCancel"),
			});
			onAuthorized?.();
		} catch {
			errorText = t("chat.inboxViews.lockedAuthError");
		} finally {
			busy = false;
		}
	}
</script>

<div
	data-slot="locked-chats-gate"
	class="m-auto flex w-full max-w-xs flex-col items-center gap-4 px-4 py-8 text-center"
>
	<div
		class="flex size-14 items-center justify-center rounded-2xl border border-border bg-card"
	>
		<LockSimpleIcon class="size-7 text-primary" />
	</div>

	<div class="flex flex-col gap-1">
		<h2 class="text-lg font-semibold">
			{t("chat.inboxViews.lockedAuthHeading")}
		</h2>
		<p class="text-sm text-muted-foreground">
			{#if lockedChatsStore.storageError}
				{t("chat.inboxViews.lockedStorageError")}
			{:else if !hasAppPin}
				{t("chat.inboxViews.lockedPinRequired")}
			{:else}
				{t("chat.inboxViews.lockedAuthDescription")}
			{/if}
		</p>
	</div>

	{#if !hasAppPin}
		<Button href="/settings/app/security/app-lock" class="w-full">
			{t("chat.inboxViews.lockedSetupButton")}
		</Button>
	{:else}
		<Input
			type="password"
			inputmode="numeric"
			autocomplete="off"
			maxlength={12}
			aria-label={t("chat.inboxViews.lockedEnterPin")}
			placeholder={t("chat.inboxViews.lockedEnterPin")}
			disabled={busy}
			bind:value={pin}
			oninput={() => {
				pin = pin.replace(/\D/g, "").slice(0, 12);
				errorText = null;
			}}
			onkeydown={(event) => {
				if (event.key === "Enter") {
					event.preventDefault();
					void unlockWithPin();
				}
			}}
			class="text-center font-mono tracking-widest"
		/>
		{#if errorText}
			<p role="alert" class="text-sm text-destructive">{errorText}</p>
		{/if}
		<Button
			type="button"
			class="w-full"
			disabled={busy || pin.length < 6}
			onclick={() => void unlockWithPin()}
		>
			{#if busy}
				<Spinner aria-hidden="true" />
			{/if}
			{t("chat.inboxViews.lockedUnlockButton")}
		</Button>
		{#if canBiometric}
			<Button
				type="button"
				variant="outline"
				class="w-full"
				disabled={busy}
				onclick={() => void unlockWithBiometric()}
			>
				<FingerprintIcon class="size-4" />
				{t("chat.inboxViews.lockedBiometricButton")}
			</Button>
		{/if}
	{/if}
</div>
