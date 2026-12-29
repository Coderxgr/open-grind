<script lang="ts">
	import LockSimpleIcon from "phosphor-svelte/lib/LockSimpleIcon";
	import { onMount } from "svelte";

	import { showErrorToast } from "#lib/api/error-toast.ts";
	import RadioMark from "#lib/components/shared/RadioMark.svelte";
	import * as AlertDialog from "#lib/components/ui/alert-dialog/index.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import { Input } from "#lib/components/ui/input/index.ts";
	import * as Item from "#lib/components/ui/item/index.ts";
	import { Label } from "#lib/components/ui/label/index.ts";
	import { Spinner } from "#lib/components/ui/spinner/index.ts";
	import SwitchField from "#lib/components/ui/switch-field/SwitchField.svelte";
	import { t } from "#lib/i18n/index.ts";
	import {
		AUTO_LOCK_TIMEOUT_KEYS,
		formatSecurityPinError,
	} from "#lib/security/labels.ts";
	import {
		changeAppPin,
		disableAppLock,
		disableBiometricUnlock,
		enableBiometricUnlock,
		enrollAppPin,
		lockAppNow,
		refreshSecurityState,
		securityState,
		updateAppLockOptions,
	} from "#lib/security/security.svelte.ts";
	import {
		AUTO_LOCK_TIMEOUTS,
		type AutoLockTimeout,
		securityErrorCode,
	} from "#lib/security/types.ts";
	import { cn } from "#lib/util/utils.ts";

	type DialogKind = "enroll" | "change" | "disable" | "biometric" | null;

	let dialog = $state<DialogKind>(null);
	let currentPin = $state("");
	let newPin = $state("");
	let confirmPin = $state("");
	let formError = $state<string | null>(null);
	let busy = $state(false);
	let optionBusy = $state(false);

	const snapshot = $derived(securityState());
	const retrySec = $derived(Math.ceil(snapshot.lockoutRemainingMs / 1000));
	const biometricDesc = $derived.by(() => {
		if (!snapshot.appLockEnabled || !snapshot.hasPin) {
			return t("settings.security.appLock.biometric.requiresPin");
		}
		if (snapshot.biometricStatus === "none-enrolled") {
			return t("settings.security.appLock.biometric.noneEnrolled");
		}
		if (snapshot.biometricStatus !== "available") {
			return t("settings.security.appLock.biometric.unavailable");
		}
		return t("settings.security.appLock.biometric.description");
	});

	onMount(() => {
		void refreshSecurityState();
	});

	function resetForm(): void {
		currentPin = "";
		newPin = "";
		confirmPin = "";
		formError = null;
	}

	function openDialog(kind: DialogKind): void {
		resetForm();
		dialog = kind;
	}

	function sanitizeDigits(raw: string): string {
		return raw.replace(/\D/g, "").slice(0, 12);
	}

	async function submitDialog(): Promise<void> {
		if (busy || dialog === null) return;
		formError = null;
		busy = true;
		try {
			if (dialog === "enroll") {
				await enrollAppPin({
					pinCode: newPin,
					confirmPin,
					autoLockTimeout: snapshot.autoLockTimeout,
					lockOnBackground: snapshot.lockOnBackground,
				});
			} else if (dialog === "change") {
				await changeAppPin({
					currentPin,
					newPin,
					confirmPin,
				});
			} else if (dialog === "disable") {
				await disableAppLock(currentPin);
			} else if (dialog === "biometric") {
				await enableBiometricUnlock({
					currentPin,
					title: t("settings.security.appLock.biometric.promptTitle"),
					subtitle: t(
						"settings.security.appLock.biometric.enrollSubtitle",
					),
					cancelLabel: t("settings.security.appLock.actions.cancel"),
				});
			}
			resetForm();
			dialog = null;
		} catch (error) {
			const code = securityErrorCode(error);
			const refreshed = await refreshSecurityState();
			const secs = Math.ceil(refreshed.lockoutRemainingMs / 1000);
			formError = formatSecurityPinError(code, t, secs);
		} finally {
			busy = false;
		}
	}

	async function updateTimeout(timeout: AutoLockTimeout): Promise<void> {
		if (optionBusy || timeout === snapshot.autoLockTimeout) return;
		optionBusy = true;
		try {
			await updateAppLockOptions({
				autoLockTimeout: timeout,
				lockOnBackground: snapshot.lockOnBackground,
			});
		} catch (error) {
			showErrorToast({
				label: t("settings.security.appLock.errors.saveFailed"),
				error,
			});
		} finally {
			optionBusy = false;
		}
	}

	async function toggleLockOnBackground(next: boolean): Promise<void> {
		if (optionBusy) return;
		optionBusy = true;
		try {
			await updateAppLockOptions({
				autoLockTimeout: snapshot.autoLockTimeout,
				lockOnBackground: next,
			});
		} catch (error) {
			showErrorToast({
				label: t("settings.security.appLock.errors.saveFailed"),
				error,
			});
		} finally {
			optionBusy = false;
		}
	}

	async function toggleBiometric(next: boolean): Promise<void> {
		if (next) {
			openDialog("biometric");
			return;
		}
		optionBusy = true;
		try {
			await disableBiometricUnlock();
		} catch (error) {
			showErrorToast({
				label: t("settings.security.appLock.errors.saveFailed"),
				error,
			});
		} finally {
			optionBusy = false;
		}
	}
</script>

<p class="px-1 text-sm text-muted-foreground">
	{t("settings.security.appLock.description")}
</p>

<div class="mt-3 flex flex-col gap-3">
	<SwitchField
		title={t("settings.security.appLock.enable.title")}
		description={t("settings.security.appLock.enable.description")}
		bind:checked={
			() => snapshot.appLockEnabled && snapshot.hasPin,
			(next) => openDialog(next ? "enroll" : "disable")
		}
	/>

	<div class="flex flex-wrap gap-2">
		{#if !snapshot.hasPin}
			<Button
				type="button"
				class="flex-1"
				onclick={() => openDialog("enroll")}
			>
				{t("settings.security.appLock.actions.setPin")}
			</Button>
		{:else}
			<Button
				type="button"
				variant="outline"
				class="flex-1"
				onclick={() => openDialog("change")}
			>
				{t("settings.security.appLock.actions.changePin")}
			</Button>
			<Button
				type="button"
				variant="outline"
				class="flex-1"
				onclick={() => openDialog("disable")}
			>
				{t("settings.security.appLock.actions.disable")}
			</Button>
			<Button
				type="button"
				variant="secondary"
				class="w-full"
				onclick={() => void lockAppNow()}
			>
				<LockSimpleIcon class="size-4" />
				{t("settings.security.appLock.actions.lockNow")}
			</Button>
		{/if}
	</div>

	<SwitchField
		title={t("settings.security.appLock.biometric.title")}
		description={biometricDesc}
		disabled={
			!snapshot.appLockEnabled ||
			!snapshot.hasPin ||
			snapshot.biometricStatus !== "available"
		}
		busy={optionBusy}
		bind:checked={
			() => snapshot.biometricEnabled,
			(next) => void toggleBiometric(next)
		}
	/>

	<SwitchField
		title={t("settings.security.appLock.lockOnBackground.title")}
		description={t("settings.security.appLock.lockOnBackground.description")}
		disabled={!snapshot.appLockEnabled || !snapshot.hasPin}
		busy={optionBusy}
		bind:checked={
			() => snapshot.lockOnBackground,
			(next) => void toggleLockOnBackground(next)
		}
	/>

	<div class="mt-1">
		<p class="px-1 text-sm font-medium">
			{t("settings.security.appLock.timeout.title")}
		</p>
		<p class="px-1 text-xs text-muted-foreground">
			{t("settings.security.appLock.timeout.description")}
		</p>
		<div
			role="listbox"
			aria-label={t("settings.security.appLock.timeout.title")}
			class="mt-2 flex w-full flex-col overflow-hidden rounded-2xl border border-border"
		>
			{#each AUTO_LOCK_TIMEOUTS as option (option)}
				{@const selected = snapshot.autoLockTimeout === option}
				<button
					type="button"
					role="option"
					aria-selected={selected}
					disabled={
						optionBusy ||
						!snapshot.appLockEnabled ||
						!snapshot.hasPin
					}
					class={cn(
						Item.itemVariants(),
						"rounded-none border-0 text-left -outline-offset-2 not-first:border-t not-first:border-border first:rounded-t-[inherit] last:rounded-b-[inherit] disabled:opacity-60",
					)}
					onclick={() => void updateTimeout(option)}
				>
					<Item.Content>
						<Item.Title>{t(AUTO_LOCK_TIMEOUT_KEYS[option])}</Item.Title>
					</Item.Content>
					<Item.Actions>
						<RadioMark checked={selected} />
					</Item.Actions>
				</button>
			{/each}
		</div>
	</div>
</div>

<p class="mt-3 px-1 text-xs text-muted-foreground">
	{t("settings.security.appLock.status.noRecoveryNote")}
</p>

<AlertDialog.Root
	dismissible={!busy}
	bind:open={
		() => dialog !== null,
		(open) => {
			if (!open && !busy) {
				resetForm();
				dialog = null;
			}
		}
	}
>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>
				{#if dialog === "enroll"}
					{t("settings.security.appLock.actions.setPin")}
				{:else if dialog === "change"}
					{t("settings.security.appLock.actions.changePin")}
				{:else if dialog === "disable"}
					{t("settings.security.appLock.actions.disable")}
				{:else if dialog === "biometric"}
					{t("settings.security.appLock.biometric.title")}
				{/if}
			</AlertDialog.Title>
		</AlertDialog.Header>

		<div class="flex flex-col gap-3">
			{#if dialog === "change" || dialog === "disable" || dialog === "biometric"}
				<div class="flex flex-col gap-1.5">
					<Label for="security-current-pin">
						{t("settings.security.appLock.fields.currentPin")}
					</Label>
					<Input
						id="security-current-pin"
						type="password"
						inputmode="numeric"
						autocomplete="off"
						maxlength={12}
						disabled={busy}
						bind:value={currentPin}
						oninput={() => {
							currentPin = sanitizeDigits(currentPin);
							formError = null;
						}}
					/>
				</div>
			{/if}

			{#if dialog === "enroll" || dialog === "change"}
				<div class="flex flex-col gap-1.5">
					<Label for="security-new-pin">
						{t("settings.security.appLock.fields.newPin")}
					</Label>
					<Input
						id="security-new-pin"
						type="password"
						inputmode="numeric"
						autocomplete="off"
						maxlength={12}
						disabled={busy}
						bind:value={newPin}
						oninput={() => {
							newPin = sanitizeDigits(newPin);
							formError = null;
						}}
					/>
				</div>

				<div class="flex flex-col gap-1.5">
					<Label for="security-confirm-pin">
						{t("settings.security.appLock.fields.confirmPin")}
					</Label>
					<Input
						id="security-confirm-pin"
						type="password"
						inputmode="numeric"
						autocomplete="off"
						maxlength={12}
						disabled={busy}
						bind:value={confirmPin}
						oninput={() => {
							confirmPin = sanitizeDigits(confirmPin);
							formError = null;
						}}
					/>
				</div>
			{/if}

			{#if formError}
				<p role="alert" class="text-sm font-medium text-destructive">
					{formError}
				</p>
			{:else if retrySec > 0 && dialog !== "enroll"}
				<p role="alert" class="text-sm font-medium text-destructive">
					{t("settings.security.appLock.errors.rateLimited", {
						seconds: String(retrySec),
					})}
				</p>
			{/if}
		</div>

		<AlertDialog.Footer>
			<AlertDialog.Cancel
				disabled={busy}
				onclick={() => {
					resetForm();
					dialog = null;
				}}
			>
				{t("settings.security.appLock.actions.cancel")}
			</AlertDialog.Cancel>
			<Button
				type="button"
				disabled={busy}
				onclick={() => void submitDialog()}
			>
				{#if busy}
					<Spinner aria-hidden="true" />
				{/if}
				{#if dialog === "disable"}
					{t("settings.security.appLock.actions.confirmDisable")}
				{:else}
					{t("settings.security.appLock.actions.save")}
				{/if}
			</Button>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
