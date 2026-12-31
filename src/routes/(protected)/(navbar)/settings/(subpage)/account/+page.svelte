<script lang="ts">
	import { page } from "$app/state";
	import CaretRightIcon from "phosphor-svelte/lib/CaretRightIcon";

	import * as Item from "#lib/components/ui/item/index.ts";
	import { t } from "#lib/i18n/index.ts";
	import { RovingFocusState } from "#lib/util/roving-focus-state.svelte.ts";
	import AccountGuidanceDialog from "./AccountGuidanceDialog.svelte";

	type GuidanceKind = "email" | "password" | "deleteAccount";

	const EMAIL_PASSWORD_HELP_URL =
		"https://help.grindr.com/hc/en-us/articles/1500008383042-How-to-change-your-email-address-or-password";
	const DELETE_ACCOUNT_HELP_URL =
		"https://help.grindr.com/hc/en-us/articles/1500008669141-How-to-delete-your-account";
	const SUBSCRIPTION_HELP_URL =
		"https://help.grindr.com/hc/en-us/articles/1500008403982-How-to-edit-or-cancel-your-subscription";

	const ROW_KEYS = [
		"privacy",
		"email",
		"password",
		"blocked",
		"hidden",
		"deleteAccount",
	];

	const rows = new RovingFocusState({
		keys: () => ROW_KEYS,
		orientation: "both",
		openerScope: page.url.pathname,
	});

	let activeDialog = $state<GuidanceKind | null>(null);
	let lastDialog = $state<GuidanceKind | null>(null);
	const openerRefs: Partial<Record<GuidanceKind, HTMLButtonElement | null>> =
		{};

	function openDialog(key: GuidanceKind) {
		lastDialog = key;
		activeDialog = key;
	}

	function closeDialog() {
		activeDialog = null;
	}

	function handleCloseAutoFocus(event: Event) {
		if (activeDialog !== null || !lastDialog) return;
		const opener = openerRefs[lastDialog];
		if (opener?.isConnected) {
			event.preventDefault();
			opener.focus({ preventScroll: true });
		}
	}

	const dialogConfig = $derived.by(() => {
		const kind = activeDialog ?? lastDialog;
		if (kind === "email") {
			return {
				title: t("settings.account.guidance.email.title"),
				paragraphs: [
					t("settings.account.guidance.email.bodyOne"),
					t("settings.account.guidance.email.bodyTwo"),
					t("settings.account.guidance.email.bodyThree"),
				],
				helpUrl: EMAIL_PASSWORD_HELP_URL,
			};
		}
		if (kind === "password") {
			return {
				title: t("settings.account.guidance.password.title"),
				paragraphs: [
					t("settings.account.guidance.password.bodyOne"),
					t("settings.account.guidance.password.bodyTwo"),
					t("settings.account.guidance.password.bodyThree"),
					t("settings.account.guidance.password.bodyFour"),
				],
				helpUrl: EMAIL_PASSWORD_HELP_URL,
			};
		}
		if (kind === "deleteAccount") {
			return {
				title: t("settings.account.guidance.deleteAccount.title"),
				paragraphs: [
					t("settings.account.guidance.deleteAccount.bodyOne"),
					t("settings.account.guidance.deleteAccount.bodyTwo"),
					t("settings.account.guidance.deleteAccount.bodyThree"),
					t("settings.account.guidance.deleteAccount.bodyFour"),
					t("settings.account.guidance.deleteAccount.bodyFive"),
				],
				helpUrl: DELETE_ACCOUNT_HELP_URL,
				secondaryUrl: SUBSCRIPTION_HELP_URL,
				secondaryLabel: t(
					"settings.account.guidance.deleteAccount.cancelSubscription",
				),
			};
		}
		return null;
	});
</script>

{#snippet guidanceItem({
	key,
	title,
	destructive = false,
}: {
	key: GuidanceKind;
	title: string;
	destructive?: boolean;
})}
	<Item.Root
		variant="outline"
		class={[
			"cursor-pointer flex-nowrap text-start hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
			{ "text-destructive": destructive },
		]}
	>
		{#snippet child({ props })}
			<button
				type="button"
				bind:this={openerRefs[key]}
				{...props}
				data-slot="account-item-{key}"
				onclick={() => openDialog(key)}
				{@attach rows.item(key)}
			>
				<Item.Content class="min-w-0 flex-1">
					<Item.Title
						class="inline-block max-w-full min-w-0 truncate"
					>
						{title}
					</Item.Title>
				</Item.Content>
				<Item.Actions class="min-w-0 shrink-0">
					<CaretRightIcon
						class="size-4 shrink-0"
						aria-hidden="true"
					/>
				</Item.Actions>
			</button>
		{/snippet}
	</Item.Root>
{/snippet}
{#snippet linkItem({
	key,
	title,
	href,
}: {
	key: string;
	title: string;
	href: string;
})}
	<Item.Root variant="outline" class="flex-nowrap">
		{#snippet child({ props })}
			<a {href} {...props} {@attach rows.item(key)}>
				<Item.Content class="min-w-0 flex-1">
					<Item.Title
						class="inline-block max-w-full min-w-0 truncate"
					>
						{title}
					</Item.Title>
				</Item.Content>
				<Item.Actions class="min-w-0 shrink-0">
					<CaretRightIcon
						class="size-4 shrink-0"
						aria-hidden="true"
					/>
				</Item.Actions>
			</a>
		{/snippet}
	</Item.Root>
{/snippet}
<div class="contents" {@attach rows.container}>
	{@render linkItem({
		key: "privacy",
		title: t("settings.subpage.titles.privacy"),
		href: "/settings/account/privacy",
	})}
	{@render guidanceItem({ key: "email", title: t("settings.account.email") })}
	{@render guidanceItem({
		key: "password",
		title: t("settings.account.password"),
	})}
	{@render linkItem({
		key: "blocked",
		title: t("settings.subpage.titles.blocked"),
		href: "/settings/account/blocked",
	})}
	{@render linkItem({
		key: "hidden",
		title: t("settings.subpage.titles.hidden"),
		href: "/settings/account/hidden",
	})}
	{@render guidanceItem({
		key: "deleteAccount",
		title: t("settings.account.deleteAccount"),
		destructive: true,
	})}
</div>

{#if dialogConfig !== null}
	<AccountGuidanceDialog
		bind:open={
			() => activeDialog !== null,
			(open) => {
				if (!open) closeDialog();
			}
		}
		title={dialogConfig.title}
		paragraphs={dialogConfig.paragraphs}
		helpUrl={dialogConfig.helpUrl}
		secondaryUrl={dialogConfig.secondaryUrl}
		secondaryLabel={dialogConfig.secondaryLabel}
		onCloseAutoFocus={handleCloseAutoFocus}
	/>
{/if}
