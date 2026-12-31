<script lang="ts">
	import { toast } from "svelte-sonner";

	import { Button } from "#lib/components/ui/button/index.ts";
	import * as Dialog from "#lib/components/ui/dialog/index.ts";
	import { t } from "#lib/i18n/index.ts";
	import { openExternalLink } from "#lib/platform/link-opener.ts";

	const ALLOWED_HELP_URLS = new Set<string>([
		"https://help.grindr.com/hc/en-us/articles/1500008383042-How-to-change-your-email-address-or-password",
		"https://help.grindr.com/hc/en-us/articles/1500008669141-How-to-delete-your-account",
		"https://help.grindr.com/hc/en-us/articles/1500008403982-How-to-edit-or-cancel-your-subscription",
	]);

	let {
		open = $bindable(false),
		title,
		paragraphs,
		helpUrl,
		secondaryUrl,
		secondaryLabel,
		onCloseAutoFocus,
	}: {
		open: boolean;
		title: string;
		paragraphs: string[];
		helpUrl: string;
		secondaryUrl?: string;
		secondaryLabel?: string;
		onCloseAutoFocus?: (event: Event) => void;
	} = $props();

	function openAllowedLink(url: string): void {
		if (!ALLOWED_HELP_URLS.has(url)) {
			toast.error(t("settings.account.guidance.openLinkFailed"));
			return;
		}
		try {
			openExternalLink(url);
		} catch {
			toast.error(t("settings.account.guidance.openLinkFailed"));
		}
	}
</script>

<Dialog.Root bind:open>
	<Dialog.Content
		showCloseButton={false}
		{onCloseAutoFocus}
		class="max-h-[85dvh] overflow-y-auto rounded-3xl border border-border bg-card p-6 text-center sm:max-w-md"
	>
		<Dialog.Header class="items-center gap-2 text-center">
			<Dialog.Title
				class="text-lg font-bold tracking-tight text-foreground"
			>
				{title}
			</Dialog.Title>
		</Dialog.Header>

		<div
			class="flex flex-col gap-3 py-1 text-sm leading-relaxed text-muted-foreground"
		>
			{#each paragraphs as paragraph, idx (idx)}
				<p>{paragraph}</p>
			{/each}
			{#if secondaryUrl && secondaryLabel}
				<button
					type="button"
					class="mx-auto mt-1 text-xs font-medium text-primary underline underline-offset-4 transition-opacity hover:opacity-80"
					onclick={() => openAllowedLink(secondaryUrl)}
				>
					{secondaryLabel}
				</button>
			{/if}
		</div>

		<Dialog.Footer
			class="mt-2 flex flex-row flex-wrap-reverse items-stretch justify-center gap-2.5 sm:flex-row sm:justify-center"
		>
			<Button
				type="button"
				variant="outline"
				class="min-h-11 min-w-[min(100%,7.5rem)] flex-1 basis-[calc(50%-0.3125rem)] rounded-full px-4 py-2 text-center leading-tight whitespace-normal"
				onclick={() => (open = false)}
			>
				{t("settings.account.guidance.close")}
			</Button>
			<Button
				type="button"
				class="min-h-11 min-w-[min(100%,7.5rem)] flex-1 basis-[calc(50%-0.3125rem)] rounded-full px-4 py-2 text-center leading-tight whitespace-normal"
				onclick={() => openAllowedLink(helpUrl)}
			>
				{t("settings.account.guidance.openHelpCenter")}
			</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
