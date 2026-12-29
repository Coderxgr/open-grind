<script lang="ts">
	import { goto } from "$app/navigation";
	import PlusIcon from "phosphor-svelte/lib/PlusIcon";
	import TrashIcon from "phosphor-svelte/lib/TrashIcon";
	import { onMount } from "svelte";
	import { toast } from "svelte-sonner";

	import {
		type AccountRecord,
		accountsStore,
	} from "#lib/accounts/accounts.svelte.ts";
	import * as AlertDialog from "#lib/components/ui/alert-dialog/index.ts";
	import { Badge } from "#lib/components/ui/badge/index.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import { t } from "#lib/i18n/index.ts";

	let removeTarget = $state<AccountRecord | null>(null);
	let busy = $state(false);

	onMount(() => {
		void accountsStore.load();
	});

	const active = $derived(accountsStore.activeAccount);
	const others = $derived(accountsStore.inactiveAccounts);

	function providerLabel(provider: string): string {
		switch (provider) {
			case "email":
				return t("settings.accounts.providers.email");
			case "google":
				return t("settings.accounts.providers.google");
			case "facebook":
				return t("settings.accounts.providers.facebook");
			case "apple":
				return t("settings.accounts.providers.apple");
			default:
				return t("settings.accounts.providers.unknown");
		}
	}

	function statusLabel(state: string): string {
		switch (state) {
			case "active":
				return t("settings.accounts.statusActive");
			case "expired":
				return t("settings.accounts.statusExpired");
			case "auth-required":
				return t("settings.accounts.statusAuthRequired");
			default:
				return t("settings.accounts.statusDisconnected");
		}
	}

	async function useAccount(acc: AccountRecord): Promise<void> {
		const res = await accountsStore.switchTo(acc.localId);
		if (res === "auth-required") {
			toast.error(t("settings.accounts.authRequiredError"));
		} else if (res === "error") {
			toast.error(t("settings.accounts.switchError"));
		}
	}

	async function addAnother(): Promise<void> {
		if (!accountsStore.canAddMore) {
			toast.error(t("settings.accounts.limitReached"));
			return;
		}
		const ok = await accountsStore.prepareAddAccount();
		if (!ok) {
			toast.error(t("settings.accounts.addError"));
			return;
		}
		await goto("/auth/sign-in?addAccount=1");
	}

	async function reauthAccount(): Promise<void> {
		const ok = await accountsStore.prepareAddAccount();
		if (!ok) {
			toast.error(t("settings.accounts.addError"));
			return;
		}
		await goto("/auth/sign-in?addAccount=1");
	}

	async function confirmRemove(): Promise<void> {
		if (!removeTarget || busy) return;
		busy = true;
		try {
			const res = await accountsStore.removeAccount(removeTarget.localId);
			removeTarget = null;
			if (res.requiresSignIn) {
				await goto("/auth/sign-in");
			}
		} catch {
			toast.error(t("settings.accounts.removeError"));
		} finally {
			busy = false;
		}
	}
</script>

<div class="flex flex-col gap-4">
	{#if active}
		<section class="flex flex-col gap-2">
			<p class="px-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
				{t("settings.accounts.activeSection")}
			</p>
			<div class="flex flex-col gap-2 rounded-2xl border-2 border-primary bg-card p-4">
				<div class="flex items-start justify-between gap-2">
					<div class="min-w-0">
						<p class="truncate text-sm font-semibold">
							{active.displayName}
						</p>
						<p class="truncate text-xs text-muted-foreground">
							{providerLabel(active.authProvider)} · {active.maskedIdentifier}
						</p>
						<p class="mt-0.5 text-xs text-muted-foreground">
							{t("settings.accounts.lastUsed", {
								time: new Date(active.lastUsedAt).toLocaleString(),
							})}
						</p>
					</div>
					<Badge>{statusLabel(active.sessionState)}</Badge>
				</div>
				<div class="flex justify-end pt-1">
					<Button
						type="button"
						size="sm"
						variant="ghost"
						class="gap-1.5 text-destructive"
						onclick={() => (removeTarget = active)}
					>
						<TrashIcon class="size-4" />
						{t("settings.accounts.remove")}
					</Button>
				</div>
			</div>
		</section>
	{/if}

	<section class="flex flex-col gap-2">
		<p class="px-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
			{t("settings.accounts.otherSection")}
		</p>
		{#if others.length === 0}
			<p class="rounded-2xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
				{t("settings.accounts.noOtherAccounts")}
			</p>
		{:else}
			{#each others as acc (acc.localId)}
				<div class="flex flex-col gap-2 rounded-2xl border border-border bg-card p-4">
					<div class="flex items-start justify-between gap-2">
						<div class="min-w-0">
							<p class="truncate text-sm font-medium">
								{acc.displayName}
							</p>
							<p class="truncate text-xs text-muted-foreground">
								{providerLabel(acc.authProvider)} · {acc.maskedIdentifier}
							</p>
							<p class="mt-0.5 text-xs text-muted-foreground">
								{t("settings.accounts.lastUsed", {
									time: new Date(acc.lastUsedAt).toLocaleString(),
								})}
							</p>
						</div>
						<Badge variant="secondary">
							{statusLabel(acc.sessionState)}
						</Badge>
					</div>
					<div class="flex flex-wrap gap-2 pt-1">
						{#if acc.sessionState === "auth-required" || acc.sessionState === "expired"}
							<Button
								type="button"
								size="sm"
								variant="secondary"
								onclick={() => void reauthAccount()}
							>
								{t("settings.accounts.reauthenticate")}
							</Button>
						{:else}
							<Button
								type="button"
								size="sm"
								disabled={accountsStore.switching}
								onclick={() => void useAccount(acc)}
							>
								{t("settings.accounts.use")}
							</Button>
						{/if}
						<Button
							type="button"
							size="sm"
							variant="ghost"
							class="gap-1.5 text-destructive"
							onclick={() => (removeTarget = acc)}
						>
							<TrashIcon class="size-4" />
							{t("settings.accounts.remove")}
						</Button>
					</div>
				</div>
			{/each}
		{/if}
	</section>

	<Button
		type="button"
		variant="outline"
		class="min-h-12 w-full gap-2 rounded-2xl"
		disabled={!accountsStore.canAddMore || accountsStore.switching}
		onclick={() => void addAnother()}
	>
		<PlusIcon class="size-4" />
		{t("settings.accounts.addAnother")}
	</Button>

	{#if !accountsStore.canAddMore}
		<p class="px-1 text-center text-xs text-muted-foreground">
			{t("settings.accounts.limitReached")}
		</p>
	{/if}

	<p class="px-1 text-center text-xs text-muted-foreground">
		{t("settings.accounts.connectionNote")}
	</p>
</div>

<AlertDialog.Root
	bind:open={
		() => removeTarget !== null,
		(v) => {
			if (!v && !busy) removeTarget = null;
		}
	}
>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>
				{t("settings.accounts.removeTitle")}
			</AlertDialog.Title>
			<AlertDialog.Description>
				{t("settings.accounts.removeDescription", {
					name: removeTarget?.displayName ?? "",
				})}
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel disabled={busy}>
				{t("settings.accounts.cancel")}
			</AlertDialog.Cancel>
			<AlertDialog.Action
				disabled={busy}
				onclick={() => void confirmRemove()}
			>
				{t("settings.accounts.remove")}
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
