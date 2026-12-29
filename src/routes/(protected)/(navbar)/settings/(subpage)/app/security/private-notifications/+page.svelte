<script lang="ts">
	import { onMount } from "svelte";

	import { showErrorToast } from "#lib/api/error-toast.ts";
	import RadioMark from "#lib/components/shared/RadioMark.svelte";
	import * as Item from "#lib/components/ui/item/index.ts";
	import { Spinner } from "#lib/components/ui/spinner/index.ts";
	import { t } from "#lib/i18n/index.ts";
	import {
		NOTIFICATION_PRIVACY_DESC_KEYS,
		NOTIFICATION_PRIVACY_TITLE_KEYS,
	} from "#lib/security/labels.ts";
	import {
		refreshSecurityState,
		securityState,
		setNotificationPrivacyMode,
	} from "#lib/security/security.svelte.ts";
	import {
		NOTIFICATION_PRIVACY_MODES,
		type NotificationPrivacyMode,
	} from "#lib/security/types.ts";
	import { cn } from "#lib/util/utils.ts";

	let busyMode = $state<NotificationPrivacyMode | null>(null);
	const current = $derived(securityState().notificationPrivacyMode);

	onMount(() => {
		void refreshSecurityState();
	});

	async function choose(mode: NotificationPrivacyMode): Promise<void> {
		if (busyMode !== null || mode === current) return;
		busyMode = mode;
		try {
			await setNotificationPrivacyMode(mode);
		} catch (error) {
			showErrorToast({
				label: t("settings.setting.errors.saveFailed"),
				error,
			});
		} finally {
			busyMode = null;
		}
	}
</script>

<p class="px-1 text-sm text-muted-foreground">
	{t("settings.security.privateNotifications.description")}
</p>

<div
	role="listbox"
	aria-label={t("settings.security.privateNotifications.title")}
	class="mt-3 flex w-full flex-col overflow-hidden rounded-2xl border border-border"
>
	{#each NOTIFICATION_PRIVACY_MODES as mode (mode)}
		{@const selected = current === mode}
		{@const busy = busyMode === mode}
		<button
			type="button"
			role="option"
			aria-selected={selected}
			aria-busy={busy}
			disabled={busyMode !== null}
			class={cn(
				Item.itemVariants(),
				"items-start rounded-none border-0 text-left -outline-offset-2 not-first:border-t not-first:border-border first:rounded-t-[inherit] last:rounded-b-[inherit]",
			)}
			onclick={() => void choose(mode)}
		>
			<Item.Content>
				<Item.Title>
					{t(NOTIFICATION_PRIVACY_TITLE_KEYS[mode])}
				</Item.Title>
				<Item.Description class="line-clamp-none text-wrap">
					{t(NOTIFICATION_PRIVACY_DESC_KEYS[mode])}
				</Item.Description>
			</Item.Content>
			<Item.Actions class="self-start pt-0.5">
				{#if busy}
					<Spinner aria-hidden="true" />
				{:else}
					<RadioMark checked={selected} />
				{/if}
			</Item.Actions>
		</button>
	{/each}
</div>

<p class="mt-3 px-1 text-xs text-muted-foreground">
	{t("settings.security.privateNotifications.lockNote")}
</p>
