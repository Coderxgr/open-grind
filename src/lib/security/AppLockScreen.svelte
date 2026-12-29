<script lang="ts">
	import BackspaceIcon from "phosphor-svelte/lib/BackspaceIcon";
	import FingerprintIcon from "phosphor-svelte/lib/FingerprintIcon";
	import LockSimpleIcon from "phosphor-svelte/lib/LockSimpleIcon";
	import { onMount } from "svelte";

	import { Button } from "#lib/components/ui/button/index.ts";
	import { Spinner } from "#lib/components/ui/spinner/index.ts";
	import { t } from "#lib/i18n/index.ts";
	import logoSvg from "../../../contrib/logo/open-grind.svg";
	import { formatSecurityPinError } from "./labels";
	import {
		authenticateWithBiometric,
		refreshSecurityState,
		securityState,
		verifyAppPin,
	} from "./security.svelte";
	import { securityErrorCode } from "./types";

	const MAX_PIN = 12;
	const MIN_PIN = 6;
	const KEYPAD = [
		"1",
		"2",
		"3",
		"4",
		"5",
		"6",
		"7",
		"8",
		"9",
		"clear",
		"0",
		"back",
	] as const;

	let pin = $state("");
	let pinBusy = $state(false);
	let bioBusy = $state(false);
	let destroyed = false;
	let errorMessage = $state<string | null>(null);
	let remainingSec = $state(0);

	const snapshot = $derived(securityState());
	const canBiometric = $derived(
		snapshot.biometricEnabled && snapshot.biometricStatus === "available",
	);
	const rateLimited = $derived(remainingSec > 0);

	$effect(() => {
		const ms = snapshot.lockoutRemainingMs;
		remainingSec = ms > 0 ? Math.ceil(ms / 1000) : 0;
	});

	$effect(() => {
		if (remainingSec <= 0) return;
		const timer = setInterval(() => {
			remainingSec = Math.max(0, remainingSec - 1);
			if (remainingSec === 0) {
				errorMessage = null;
			}
		}, 1000);
		return () => clearInterval(timer);
	});

	onMount(() => {
		// Delay auto-biometric briefly so Recents / MIUI transition finishes cleanly.
		const timer = setTimeout(() => {
			if (!destroyed && canBiometric && !rateLimited && !pinBusy) {
				void tryBiometric();
			}
		}, 200);
		return () => {
			destroyed = true;
			clearTimeout(timer);
		};
	});

	function pressDigit(digit: string): void {
		if (pinBusy || rateLimited || pin.length >= MAX_PIN) return;
		errorMessage = null;
		pin += digit;
	}

	function clearPin(): void {
		if (pinBusy) return;
		pin = "";
	}

	function backspace(): void {
		if (pinBusy || pin.length === 0) return;
		pin = pin.slice(0, -1);
	}

	async function submit(): Promise<void> {
		if (pinBusy || rateLimited) return;
		if (pin.length < MIN_PIN) {
			errorMessage = t("settings.security.appLock.errors.invalidFormat");
			return;
		}
		pinBusy = true;
		errorMessage = null;
		const attempt = pin;
		pin = "";
		try {
			await verifyAppPin(attempt);
		} catch (error) {
			if (destroyed) return;
			const code = securityErrorCode(error);
			const refreshed = await refreshSecurityState();
			const secs = Math.ceil(refreshed.lockoutRemainingMs / 1000);
			remainingSec = secs;
			errorMessage =
				formatSecurityPinError(code, t, secs) ||
				t("settings.security.appLock.errors.wrongPin");
		} finally {
			if (!destroyed) pinBusy = false;
		}
	}

	async function tryBiometric(): Promise<void> {
		if (bioBusy || pinBusy || !canBiometric) return;
		bioBusy = true;
		errorMessage = null;
		try {
			await authenticateWithBiometric({
				title: t("settings.security.appLock.biometric.promptTitle"),
				subtitle: t(
					"settings.security.appLock.biometric.promptSubtitle",
				),
				cancelLabel: t("settings.security.appLock.actions.cancel"),
			});
		} catch (error) {
			if (destroyed) return;
			const code = securityErrorCode(error);
			const message = formatSecurityPinError(code, t, remainingSec);
			if (message) errorMessage = message;
		} finally {
			if (!destroyed) bioBusy = false;
		}
	}
</script>

<main
	data-slot="app-lock-screen"
	class="fixed inset-0 z-50 flex flex-col items-center justify-center bg-background px-6 py-8 text-foreground"
	style:padding-top="max(var(--safe-area-top), 2rem)"
	style:padding-bottom="max(var(--safe-area-bottom), 2rem)"
>
	<div class="flex w-full max-w-xs flex-col items-center gap-6">
		<div class="flex flex-col items-center gap-3 text-center">
			<div
				class="flex size-16 items-center justify-center rounded-2xl border border-border bg-card shadow-xs"
			>
				<img src={logoSvg} alt="" class="size-10" aria-hidden="true" />
			</div>
			<div class="flex items-center gap-1.5 text-foreground">
				<LockSimpleIcon class="size-4 text-primary" />
				<h1 class="text-xl font-semibold tracking-tight">
					{t("settings.security.appLock.status.heading")}
				</h1>
			</div>
			<p class="text-sm text-muted-foreground">
				{t("settings.security.appLock.status.subtitle")}
			</p>
		</div>

		<div class="flex w-full flex-col items-center gap-2">
			<input
				type="password"
				inputmode="numeric"
				autocomplete="off"
				aria-label={t("settings.security.appLock.fields.pinInput")}
				maxlength={MAX_PIN}
				disabled={pinBusy || rateLimited}
				bind:value={pin}
				oninput={() => {
					pin = pin.replace(/\D/g, "").slice(0, MAX_PIN);
					errorMessage = null;
				}}
				onkeydown={(event) => {
					if (event.key === "Enter") {
						event.preventDefault();
						void submit();
					}
				}}
				class="h-12 w-full rounded-xl border border-input bg-card px-4 text-center font-mono text-2xl tracking-[0.45em] text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-50"
			/>

			{#if rateLimited}
				<p
					role="alert"
					class="text-center text-sm font-medium text-destructive"
				>
					{t("settings.security.appLock.errors.rateLimited", {
						seconds: String(remainingSec),
					})}
				</p>
			{:else if errorMessage}
				<p
					role="alert"
					class="text-center text-sm font-medium text-destructive"
				>
					{errorMessage}
				</p>
			{/if}
		</div>

		<div
			class="grid w-full grid-cols-3 gap-2.5"
			role="group"
			aria-label={t("settings.security.appLock.fields.pinInput")}
		>
			{#each KEYPAD as key (key)}
				{#if key === "clear"}
					<Button
						type="button"
						variant="outline"
						class="h-14 text-sm font-medium"
						disabled={pinBusy || pin.length === 0}
						onclick={clearPin}
					>
						{t("settings.security.appLock.actions.clear")}
					</Button>
				{:else if key === "back"}
					<Button
						type="button"
						variant="outline"
						class="h-14"
						aria-label={t(
							"settings.security.appLock.actions.backspace",
						)}
						disabled={pinBusy || pin.length === 0}
						onclick={backspace}
					>
						<BackspaceIcon class="size-5" />
					</Button>
				{:else}
					<Button
						type="button"
						variant="secondary"
						class="h-14 text-xl font-semibold"
						disabled={pinBusy || rateLimited}
						onclick={() => pressDigit(key)}
					>
						{key}
					</Button>
				{/if}
			{/each}
		</div>

		<div class="flex w-full flex-col gap-2">
			<Button
				type="button"
				size="lg"
				class="w-full"
				disabled={pinBusy || rateLimited || pin.length < MIN_PIN}
				onclick={() => void submit()}
			>
				{#if pinBusy}
					<Spinner aria-hidden="true" />
				{/if}
				{t("settings.security.appLock.actions.unlock")}
			</Button>

			{#if canBiometric}
				<Button
					type="button"
					variant="outline"
					size="lg"
					class="w-full"
					disabled={bioBusy || pinBusy}
					onclick={() => void tryBiometric()}
				>
					{#if bioBusy}
						<Spinner aria-hidden="true" />
					{:else}
						<FingerprintIcon class="size-5" />
					{/if}
					{t("settings.security.appLock.actions.useBiometric")}
				</Button>
			{/if}
		</div>
	</div>
</main>
