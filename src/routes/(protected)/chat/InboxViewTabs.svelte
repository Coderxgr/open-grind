<script lang="ts">
	import ArchiveIcon from "phosphor-svelte/lib/ArchiveIcon";
	import ChatCircleIcon from "phosphor-svelte/lib/ChatCircleIcon";
	import CheckSquareOffsetIcon from "phosphor-svelte/lib/CheckSquareOffsetIcon";
	import LockSimpleIcon from "phosphor-svelte/lib/LockSimpleIcon";

	import { Button } from "#lib/components/ui/button/index.ts";
	import { t } from "#lib/i18n/index.ts";
	import type { InboxBucket } from "#lib/chat/phase02/archive.svelte.ts";
	import type { InboxPrimarySection } from "#lib/chat/phase02/inbox-controller.svelte.ts";

	let {
		activeSection = "messages",
		onChangeSection,
		activeView,
		onChangeView,
		onEnterSelectMode,
		showSelectButton = true,
	}: {
		activeSection?: InboxPrimarySection;
		onChangeSection?: (section: InboxPrimarySection) => void;
		activeView: InboxBucket;
		onChangeView: (view: InboxBucket) => void;
		onEnterSelectMode?: () => void;
		showSelectButton?: boolean;
	} = $props();
</script>

<div class="flex flex-col gap-1.5 pt-1">
	{#if onChangeSection}
		<div class="flex flex-col border-b border-border">
			<h2 class="text-2xl font-bold tracking-tight text-foreground">
				{t("shell.navBar.tabs.inbox")}
			</h2>
			<div
				role="tablist"
				aria-label={t("shell.navBar.tabs.inbox")}
				class="flex items-center gap-6 pt-1"
			>
				<button
					type="button"
					role="tab"
					data-slot="inbox-tab-messages"
					aria-selected={activeSection === "messages"}
					class={[
						"-mb-px min-h-10 border-b-2 px-0.5 text-sm font-semibold transition-colors",
						{
							"border-primary text-foreground":
								activeSection === "messages",
							"border-transparent text-muted-foreground hover:text-foreground":
								activeSection !== "messages",
						},
					]}
					onclick={() => onChangeSection("messages")}
				>
					{t("chat.inboxViews.messages")}
				</button>
				<button
					type="button"
					role="tab"
					data-slot="inbox-tab-albums"
					aria-selected={activeSection === "albums"}
					class={[
						"-mb-px min-h-10 border-b-2 px-0.5 text-sm font-semibold transition-colors",
						{
							"border-primary text-foreground":
								activeSection === "albums",
							"border-transparent text-muted-foreground hover:text-foreground":
								activeSection !== "albums",
						},
					]}
					onclick={() => onChangeSection("albums")}
				>
					{t("chat.inboxViews.albums")}
				</button>
			</div>
		</div>
	{/if}

	{#if activeSection === "messages"}
		<div
			role="tablist"
			aria-label={t("chat.inboxViews.messages")}
			class="flex items-center gap-1.5 overflow-x-auto pt-1 pb-1"
		>
			<Button
				type="button"
				role="tab"
				size="sm"
				variant={activeView === "inbox" ? "default" : "secondary"}
				aria-selected={activeView === "inbox"}
				class="shrink-0"
				onclick={() => onChangeView("inbox")}
			>
				<ChatCircleIcon class="size-4" />
				{t("chat.inboxViews.inbox")}
			</Button>
			<Button
				type="button"
				role="tab"
				size="sm"
				variant={activeView === "archived" ? "default" : "secondary"}
				aria-selected={activeView === "archived"}
				class="shrink-0"
				onclick={() => onChangeView("archived")}
			>
				<ArchiveIcon class="size-4" />
				{t("chat.inboxViews.archived")}
			</Button>
			<Button
				type="button"
				role="tab"
				size="sm"
				variant={activeView === "locked" ? "default" : "secondary"}
				aria-selected={activeView === "locked"}
				class="shrink-0"
				onclick={() => onChangeView("locked")}
			>
				<LockSimpleIcon class="size-4" />
				{t("chat.inboxViews.locked")}
			</Button>
			{#if showSelectButton && activeView !== "locked" && onEnterSelectMode}
				<Button
					type="button"
					size="sm"
					variant="outline"
					class="ms-auto shrink-0"
					onclick={onEnterSelectMode}
				>
					<CheckSquareOffsetIcon class="size-4" />
					{t("chat.inboxViews.selectChats")}
				</Button>
			{/if}
		</div>
	{/if}
</div>
