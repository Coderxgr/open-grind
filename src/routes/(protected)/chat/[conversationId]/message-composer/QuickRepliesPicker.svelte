<script lang="ts">
	import LightningIcon from "phosphor-svelte/lib/LightningIcon";
	import { toast } from "svelte-sonner";

	import {
		quickRepliesStore,
		UNCATEGORIZED_ID,
	} from "#lib/chat/phase02/quick-replies.svelte.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import { Input } from "#lib/components/ui/input/index.ts";
	import { t } from "#lib/i18n/index.ts";

	let {
		onInsert,
		onUndoLast,
	}: {
		onInsert: (content: string) => void;
		onUndoLast?: () => void;
	} = $props();

	let open = $state(false);
	let query = $state("");
	let activeCategory = $state<string>("all");

	const visibleReplies = $derived.by(() => {
		const q = query.trim().toLowerCase();
		return quickRepliesStore.replies.filter((reply) => {
			if (!reply.visible) return false;
			if (
				activeCategory !== "all" &&
				reply.categoryId !== activeCategory
			) {
				return false;
			}
			if (!q) return true;
			return (
				reply.title.toLowerCase().includes(q) ||
				reply.content.toLowerCase().includes(q)
			);
		});
	});

	function selectReply(content: string): void {
		onInsert(content);
		open = false;
		toast(t("chat.quickReplies.inserted"), {
			action: onUndoLast
				? {
						label: t("chat.quickReplies.undo"),
						onClick: () => onUndoLast?.(),
					}
				: undefined,
		});
	}
</script>

<div class="relative">
	<Button
		type="button"
		size="icon-sm"
		variant="ghost"
		aria-label={t("chat.quickReplies.open")}
		onclick={() => (open = !open)}
	>
		<LightningIcon class="size-4" />
	</Button>

	{#if open}
		<div
			data-slot="quick-replies-picker"
			class="fixed inset-x-3 bottom-16 z-40 mx-auto flex max-w-md flex-col gap-2 rounded-2xl border border-border bg-popover p-3 text-popover-foreground shadow-xl"
		>
			<div class="flex items-center justify-between gap-2">
				<span class="text-sm font-semibold">
					{t("chat.quickReplies.title")}
				</span>
				<Button
					href="/settings/app/quick-replies"
					size="sm"
					variant="ghost"
					class="h-7 text-xs"
				>
					{t("chat.quickReplies.manage")}
				</Button>
			</div>

			<Input
				type="search"
				bind:value={query}
				placeholder={t("chat.quickReplies.search")}
				class="h-8 text-sm"
			/>

			<div class="flex gap-1 overflow-x-auto pb-0.5">
				<Button
					type="button"
					size="sm"
					variant={activeCategory === "all" ? "default" : "secondary"}
					class="h-7 shrink-0 text-xs"
					onclick={() => (activeCategory = "all")}
				>
					{t("chat.quickReplies.all")}
				</Button>
				<Button
					type="button"
					size="sm"
					variant={activeCategory === UNCATEGORIZED_ID
						? "default"
						: "secondary"}
					class="h-7 shrink-0 text-xs"
					onclick={() => (activeCategory = UNCATEGORIZED_ID)}
				>
					{t("chat.quickReplies.uncategorized")}
				</Button>
				{#each quickRepliesStore.categories as cat (cat.id)}
					<Button
						type="button"
						size="sm"
						variant={activeCategory === cat.id
							? "default"
							: "secondary"}
						class="h-7 shrink-0 text-xs"
						onclick={() => (activeCategory = cat.id)}
					>
						{cat.name}
					</Button>
				{/each}
			</div>

			<div class="flex max-h-56 flex-col gap-1 overflow-y-auto">
				{#if visibleReplies.length === 0}
					<p class="py-4 text-center text-xs text-muted-foreground">
						{query || activeCategory !== "all"
							? t("chat.quickReplies.emptyFiltered")
							: t("chat.quickReplies.empty")}
					</p>
				{:else}
					{#each visibleReplies as reply (reply.id)}
						<button
							type="button"
							class="flex flex-col items-start rounded-xl border border-border px-3 py-2 text-left hover:bg-muted"
							onclick={() => selectReply(reply.content)}
						>
							<span class="text-sm font-medium">
								{reply.title}
							</span>
							<span
								translate="no"
								class="line-clamp-2 text-xs text-muted-foreground"
							>
								{reply.content}
							</span>
						</button>
					{/each}
				{/if}
			</div>
		</div>
	{/if}
</div>
