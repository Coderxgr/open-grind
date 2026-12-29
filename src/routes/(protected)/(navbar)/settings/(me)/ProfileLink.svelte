<script lang="ts">
	import { goto } from "$app/navigation";
	import PlusIcon from "phosphor-svelte/lib/PlusIcon";
	import { onMount } from "svelte";
	import { toast } from "svelte-sonner";

	import { accountsStore } from "#lib/accounts/accounts.svelte.ts";
	import AccountsSheet from "#lib/accounts/AccountsSheet.svelte";
	import { getProfile } from "#lib/api/users/profiles.ts";
	import BrokenUserAvatar from "#lib/components/profile/BrokenUserAvatar.svelte";
	import DisplayName from "#lib/components/profile/DisplayName.svelte";
	import UserAvatar from "#lib/components/profile/UserAvatar.svelte";
	import * as Item from "#lib/components/ui/item/index.ts";
	import { Skeleton } from "#lib/components/ui/skeleton/index.ts";
	import { t } from "#lib/i18n/index.ts";

	let {
		id,
		...attributes
	}: { id: number } & Omit<
		import("svelte/elements").HTMLAttributes<HTMLElement>,
		"id"
	> = $props();

	let accountsOpen = $state(false);

	const myProfile = $derived(getProfile(id));
	const myProfilePhotos = $derived(
		myProfile.then((profile) => profile.medias),
	);
	const hasMultiple = $derived(accountsStore.hasMultipleAccounts);
	const switchPreview = $derived(accountsStore.mostRecentInactive);

	onMount(() => {
		void accountsStore.load();
	});

	$effect(() => {
		const pid = String(id);
		void myProfile
			.then((profile) => {
				if (profile.displayName) {
					void accountsStore.syncActiveProfile({
						remoteProfileId: pid,
						displayName: profile.displayName,
						avatarHash: profile.medias[0]?.mediaHash ?? null,
					});
				}
			})
			.catch(() => {});
	});

	async function handleContextualAction(): Promise<void> {
		if (hasMultiple) {
			accountsOpen = true;
			return;
		}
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
</script>

<div
	class="flex items-stretch overflow-hidden rounded-full border border-border bg-card"
	{...attributes}
>
	<Item.Root variant="default" class="min-w-0 flex-1 border-0 bg-transparent">
		{#snippet child({ props })}
			<a
				href="/profile/{id}"
				{...props}
				class={[
					"rounded-s-full border-0 bg-transparent",
					props.class,
					"flex-nowrap! ps-3.5 pe-2",
				]}
			>
				<Item.Media
					class="translate-y-none size-14 rounded-full bg-neutral-700"
				>
					{#await myProfilePhotos then photos}
						<UserAvatar
							mediaHash={photos[0]?.mediaHash ?? null}
							own
							class="size-full *:rounded-full"
							size="lg"
						/>
					{:catch}
						<BrokenUserAvatar />
					{/await}
				</Item.Media>
				<Item.Content class="min-w-0">
					<Item.Title
						class="inline-block w-full min-w-0 truncate text-left"
					>
						{#await myProfile}
							<Skeleton class="my-0.5 h-3.75 w-32" />
						{:then profile}
							<DisplayName name={profile.displayName} />
						{:catch}
							<span class="text-muted-foreground italic">
								{t("settings.me.profile.errors.loadNameFailed")}
							</span>
						{/await}
					</Item.Title>
					<Item.Description class="inline-block truncate">
						{t("settings.me.profile.viewProfile")}
					</Item.Description>
				</Item.Content>
			</a>
		{/snippet}
	</Item.Root>

	<button
		type="button"
		class="flex min-w-18 shrink-0 flex-col items-center justify-center gap-0.5 border-s border-border px-3 py-2 text-primary transition-colors hover:bg-accent/50 active:bg-accent"
		disabled={accountsStore.switching}
		aria-label={hasMultiple
			? t("settings.accounts.switch")
			: t("settings.accounts.add")}
		onclick={() => void handleContextualAction()}
	>
		{#if hasMultiple && switchPreview}
			<div class="size-9 overflow-hidden rounded-full ring-2 ring-primary/60">
				<UserAvatar
					mediaHash={switchPreview.avatarHash}
					own
					class="size-full *:rounded-full"
					size="md"
				/>
			</div>
			<span class="text-xs font-semibold text-primary">
				{t("settings.accounts.switch")}
			</span>
		{:else}
			<span
				class="flex size-9 items-center justify-center rounded-full border border-primary/50 bg-primary/15 text-primary"
			>
				<PlusIcon weight="bold" class="size-4" />
			</span>
			<span class="text-xs font-semibold text-primary">
				{t("settings.accounts.add")}
			</span>
		{/if}
	</button>
</div>

<AccountsSheet bind:open={accountsOpen} />
