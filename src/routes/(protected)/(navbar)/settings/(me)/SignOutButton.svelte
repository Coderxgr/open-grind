<script lang="ts">
	import { goto } from "$app/navigation";
	import CaretRightIcon from "phosphor-svelte/lib/CaretRightIcon";
	import SignOutIcon from "phosphor-svelte/lib/SignOutIcon";
	import { onMount } from "svelte";

	import { accountsStore } from "#lib/accounts/accounts.svelte.ts";
	import { signOut } from "#lib/api/sign-out.ts";
	import * as AlertDialog from "#lib/components/ui/alert-dialog/index.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import * as Item from "#lib/components/ui/item/index.ts";
	import { Spinner } from "#lib/components/ui/spinner/index.ts";
	import { t } from "#lib/i18n/index.ts";
	import ButtonItemContent from "./ButtonItemContent.svelte";

	let attributes: import("svelte/elements").HTMLAttributes<HTMLElement> =
		$props();

	let alertOpen = $state(false);
	let confirmAllOpen = $state(false);
	let signingOut = $state(false);

	onMount(() => {
		void accountsStore.load?.();
	});

	const hasMultiple = $derived(Boolean(accountsStore.hasMultipleAccounts));

	async function confirmSignOut() {
		signingOut = true;
		try {
			if (hasMultiple && accountsStore.activeAccount) {
				const res = await accountsStore.removeAccount(
					accountsStore.activeAccount.localId,
				);
				if (res.requiresSignIn) {
					await goto("/auth/sign-in");
				}
			} else {
				await signOut();
			}
		} finally {
			signingOut = false;
			alertOpen = false;
		}
	}

	async function confirmSignOutAll() {
		signingOut = true;
		try {
			await accountsStore.signOutAll();
			await goto("/auth/sign-in");
		} finally {
			signingOut = false;
			confirmAllOpen = false;
			alertOpen = false;
		}
	}
</script>

<Item.Root
	variant="outline"
	{...attributes}
	class={["rounded-2xl border-border bg-card", attributes.class]}
>
	{#snippet child({ props })}
		<ButtonItemContent
			{...props}
			variant="outline"
			class={[
				props.class,
				"min-h-13 rounded-2xl text-destructive hover:text-destructive",
			]}
			onclick={() => (alertOpen = true)}
		>
			<Item.Media>
				<SignOutIcon weight="fill" class="size-5 text-destructive" />
			</Item.Media>
			<Item.Content class="min-w-0">
				<Item.Title
					class="inline-block w-full min-w-0 truncate text-left font-medium text-destructive"
				>
					{t("common.actions.signOut")}
				</Item.Title>
			</Item.Content>
			<Item.Actions>
				<CaretRightIcon class="size-4 text-destructive/80" />
			</Item.Actions>
		</ButtonItemContent>
	{/snippet}
</Item.Root>
<AlertDialog.Root bind:open={alertOpen} dismissible={!signingOut}>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title
				>{t("settings.me.signOut.title")}</AlertDialog.Title
			>
			<AlertDialog.Description>
				{t("settings.me.signOut.description")}
			</AlertDialog.Description>
		</AlertDialog.Header>
		{#if hasMultiple}
			<div class="flex flex-col gap-2">
				<Button
					type="button"
					size="lg"
					variant="secondary"
					disabled={signingOut}
					onclick={() => void confirmSignOut()}
				>
					{#if signingOut}
						<Spinner aria-hidden="true" />
					{/if}
					{t("settings.accounts.signOutCurrent")}
				</Button>
				<Button
					type="button"
					size="lg"
					variant="destructive"
					disabled={signingOut}
					onclick={() => {
						alertOpen = false;
						confirmAllOpen = true;
					}}
				>
					{t("settings.accounts.signOutAll")}
				</Button>
				<AlertDialog.Cancel size="lg" disabled={signingOut} data-autofocus>
					{t("common.actions.cancel")}
				</AlertDialog.Cancel>
			</div>
		{:else}
			<AlertDialog.Footer>
				<fieldset disabled={signingOut} class="contents">
					<AlertDialog.Cancel size="lg" data-autofocus>
						{t("common.actions.cancel")}
					</AlertDialog.Cancel>
					<AlertDialog.Action
						onclick={() => void confirmSignOut()}
						size="lg"
						aria-busy={signingOut}
					>
						{#if signingOut}
							<Spinner aria-hidden="true" />
						{/if}
						{t("common.actions.continue")}
					</AlertDialog.Action>
				</fieldset>
			</AlertDialog.Footer>
		{/if}
	</AlertDialog.Content>
</AlertDialog.Root>

<AlertDialog.Root bind:open={confirmAllOpen} dismissible={!signingOut}>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>
				{t("settings.accounts.signOutAllTitle")}
			</AlertDialog.Title>
			<AlertDialog.Description>
				{t("settings.accounts.signOutAllDescription")}
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel size="lg" disabled={signingOut}>
				{t("common.actions.cancel")}
			</AlertDialog.Cancel>
			<AlertDialog.Action
				size="lg"
				disabled={signingOut}
				onclick={() => void confirmSignOutAll()}
			>
				{#if signingOut}
					<Spinner aria-hidden="true" />
				{/if}
				{t("settings.accounts.signOutAll")}
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
