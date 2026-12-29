<script lang="ts">
	import ArchiveIcon from "phosphor-svelte/lib/ArchiveIcon";
	import ChatCircleIcon from "phosphor-svelte/lib/ChatCircleIcon";
	import CheckSquareOffsetIcon from "phosphor-svelte/lib/CheckSquareOffsetIcon";
	import LockSimpleIcon from "phosphor-svelte/lib/LockSimpleIcon";

	import { Button } from "#lib/components/ui/button/index.ts";
	import { t } from "#lib/i18n/index.ts";
	import type { InboxBucket } from "#lib/chat/phase02/archive.svelte.ts";

	let {
		activeView,
		onChangeView,
		onEnterSelectMode,
		showSelectButton = true,
	}: {
		activeView: InboxBucket;
		onChangeView: (view: InboxBucket) => void;
		onEnterSelectMode?: () => void;
		showSelectButton?: boolean;
	} = $props();
</script>

<div
	role="tablist"
	aria-label={t("shell.navBar.tabs.inbox")}
	class="flex items-center gap-1.5 overflow-x-auto px-4 pt-2 pb-1"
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
