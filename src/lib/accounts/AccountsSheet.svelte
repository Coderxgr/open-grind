<script lang="ts">
	import { goto } from "$app/navigation";
	import CheckIcon from "phosphor-svelte/lib/CheckIcon";
	import PlusIcon from "phosphor-svelte/lib/PlusIcon";
	import { toast } from "svelte-sonner";

	import {
		type AccountRecord,
		accountsStore,
	} from "#lib/accounts/accounts.svelte.ts";
	import UserAvatar from "#lib/components/profile/UserAvatar.svelte";
	import { Button } from "#lib/components/ui/button/index.ts";
	import * as ResponsiveDialog from "#lib/components/ui/responsive-dialog/index.ts";
	import { Spinner } from "#lib/components/ui/spinner/index.ts";
	import { t } from "#lib/i18n/index.ts";
	import { ws } from "#lib/ws.svelte.ts";

	let { open = $bindable(false) }: { open: boolean } = $props();

	const active = $derived(accountsStore.activeAccount);
	const others = $derived(accountsStore.inactiveAccounts);
	const isOnline = $derived(ws.status === "connected");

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

	async function handleUse(acc: AccountRecord): Promise<void> {
		const res = await accountsStore.switchTo(acc.localId);
		if (res === "auth-required") {
			toast.error(t("settings.accounts.authRequiredError"));
		} else if (res === "error") {
			toast.error(t("settings.accounts.switchError"));
		} else {
			open = false;
		}
	}

	async function handleAdd(): Promise<void> {
		if (!accountsStore.canAddMore) {
			toast.error(t("settings.accounts.limitReached"));
			return;
		}
		const ok = await accountsStore.prepareAddAccount();
		if (!ok) {
			toast.error(t("settings.accounts.addError"));
			return;
		}
		open = false;
		await goto("/auth/sign-in?addAccount=1");
	}

	function handleManage(): void {
		open = false;
		void goto("/settings/app/accounts");
	}
</script>

<ResponsiveDialog.Root bind:open>
	<ResponsiveDialog.Content
		class="flex max-h-[85dvh] flex-col gap-3"
		dialogClass="sm:max-w-md"
		drawerClass="rounded-t-3xl pb-(--safe-area-bottom)"
	>
		<ResponsiveDialog.Header
			class="flex flex-row items-center justify-between gap-2 text-left"
		>
			<ResponsiveDialog.Title>
				{t("settings.accounts.title")}
			</ResponsiveDialog.Title>
			<Button
				type="button"
				variant="ghost"
				size="sm"
				class="min-h-10 font-medium text-primary"
				onclick={handleManage}
			>
				{t("settings.accounts.manage")}
			</Button>
		</ResponsiveDialog.Header>

		<div
			class="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto pr-0.5"
		>
			{#if active}
				<div
					class="flex min-h-16 items-center gap-3 rounded-2xl border-2 border-primary bg-card p-3"
				>
					<div class="relative size-11 shrink-0">
						<UserAvatar
							mediaHash={active.avatarHash}
							own
							class="size-full *:rounded-full"
							size="md"
						/>
						<span
							class={[
								"absolute inset-e-0 bottom-0 size-3 rounded-full border-2 border-card",
								{
									"bg-green-500": isOnline,
									"bg-muted-foreground": !isOnline,
								},
							]}
						></span>
					</div>
					<div class="min-w-0 flex-1">
						<p
							class="truncate text-sm font-semibold text-foreground"
						>
							{active.displayName}
						</p>
						<p class="truncate text-xs text-muted-foreground">
							{providerLabel(active.authProvider)} · {active.maskedIdentifier}
						</p>
						<p class="text-xs font-medium text-primary">
							{t("settings.accounts.inUse")}
							{#if isOnline}
								· {t("settings.accounts.online")}
							{/if}
						</p>
					</div>
					<span
						class="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground"
						aria-label={t("settings.accounts.inUse")}
					>
						<CheckIcon weight="bold" class="size-4" />
					</span>
				</div>
			{/if}

			{#each others as acc (acc.localId)}
				<div
					class="flex min-h-16 items-center gap-3 rounded-2xl border border-border bg-card p-3"
				>
					<div class="relative size-11 shrink-0">
						<UserAvatar
							mediaHash={acc.avatarHash}
							own
							class="size-full *:rounded-full"
							size="md"
						/>
						<span
							class="absolute inset-e-0 bottom-0 size-3 rounded-full border-2 border-card bg-muted-foreground"
						></span>
					</div>
					<div class="min-w-0 flex-1">
						<p class="truncate text-sm font-medium text-foreground">
							{acc.displayName}
						</p>
						<p class="truncate text-xs text-muted-foreground">
							{providerLabel(acc.authProvider)} · {acc.maskedIdentifier}
						</p>
						<p class="text-xs text-muted-foreground">
							{acc.sessionState === "auth-required"
								? t("settings.accounts.statusAuthRequired")
								: t("settings.accounts.disconnected")}
						</p>
					</div>
					<Button
						type="button"
						size="sm"
						class="min-h-10 shrink-0 rounded-full px-4"
						disabled={accountsStore.switching}
						onclick={() => void handleUse(acc)}
					>
						{#if accountsStore.switching}
							<Spinner aria-hidden="true" />
						{/if}
						{t("settings.accounts.use")}
					</Button>
				</div>
			{/each}

			<Button
				type="button"
				variant="outline"
				class="mt-1 min-h-12 w-full gap-2 rounded-2xl"
				disabled={!accountsStore.canAddMore || accountsStore.switching}
				onclick={() => void handleAdd()}
			>
				<PlusIcon class="size-4" />
				{t("settings.accounts.addAnother")}
			</Button>

			{#if !accountsStore.canAddMore}
				<p class="px-1 text-center text-xs text-muted-foreground">
					{t("settings.accounts.limitReached")}
				</p>
			{/if}

			<p class="px-1 pt-1 text-center text-xs text-muted-foreground">
				{t("settings.accounts.connectionNote")}
			</p>
		</div>
	</ResponsiveDialog.Content>
</ResponsiveDialog.Root>
