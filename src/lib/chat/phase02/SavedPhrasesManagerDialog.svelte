<script lang="ts">
	import ArrowDownIcon from "phosphor-svelte/lib/ArrowDownIcon";
	import ArrowUpIcon from "phosphor-svelte/lib/ArrowUpIcon";
	import DotsSixVerticalIcon from "phosphor-svelte/lib/DotsSixVerticalIcon";
	import PencilSimpleIcon from "phosphor-svelte/lib/PencilSimpleIcon";
	import PlusIcon from "phosphor-svelte/lib/PlusIcon";
	import TrashIcon from "phosphor-svelte/lib/TrashIcon";
	import XIcon from "phosphor-svelte/lib/XIcon";

	import {
		quickRepliesStore,
		type QuickReplyItem,
	} from "#lib/chat/phase02/quick-replies.svelte.ts";
	import * as AlertDialog from "#lib/components/ui/alert-dialog/index.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import * as ResponsiveDialog from "#lib/components/ui/responsive-dialog/index.ts";
	import { t } from "#lib/i18n/index.ts";
	import SavedPhraseDialog from "./SavedPhraseDialog.svelte";

	let { open = $bindable(false) }: { open: boolean } = $props();

	let createOpen = $state(false);
	let editTarget = $state<QuickReplyItem | null>(null);
	let deleteTarget = $state<QuickReplyItem | null>(null);
	let draggingId = $state<string | null>(null);

	const items = $derived(quickRepliesStore.replies);

	async function confirmDelete(): Promise<void> {
		if (!deleteTarget) return;
		const id = deleteTarget.id;
		deleteTarget = null;
		await quickRepliesStore.deleteReply(id);
	}

	function handleDrop(targetId: string): void {
		if (draggingId && draggingId !== targetId) {
			void quickRepliesStore.reorderPhrase(draggingId, targetId);
		}
		draggingId = null;
	}
</script>

<ResponsiveDialog.Root bind:open>
	<ResponsiveDialog.Content
		class="flex max-h-[85dvh] flex-col gap-3"
		dialogClass="sm:max-w-lg"
		drawerClass="rounded-t-3xl pb-(--safe-area-bottom)"
	>
		<ResponsiveDialog.Header
			class="flex flex-row items-center justify-between gap-2 text-left"
		>
			<div>
				<ResponsiveDialog.Title>
					{t("chat.savedPhrases.manageTitle")}
				</ResponsiveDialog.Title>
				<p class="text-xs text-muted-foreground">
					{t("chat.savedPhrases.count", { count: items.length })}
				</p>
			</div>
			<div class="flex items-center gap-1">
				<Button
					type="button"
					size="sm"
					class="gap-1.5 rounded-full"
					onclick={() => (createOpen = true)}
				>
					<PlusIcon class="size-4" />
					{t("chat.savedPhrases.addPhrase")}
				</Button>
				<Button
					type="button"
					size="icon"
					variant="ghost"
					class="size-10"
					aria-label={t("chat.savedPhrases.close")}
					onclick={() => (open = false)}
				>
					<XIcon class="size-4" />
				</Button>
			</div>
		</ResponsiveDialog.Header>

		<div
			role="list"
			class="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pr-0.5"
		>
			{#if items.length === 0}
				<div
					class="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-border py-10 text-center"
				>
					<p class="text-sm font-medium text-foreground">
						{t("chat.savedPhrases.emptyTitle")}
					</p>
					<p class="max-w-xs text-xs text-muted-foreground">
						{t("chat.savedPhrases.emptyDescription")}
					</p>
				</div>
			{:else}
				{#each items as item, index (item.id)}
					<div
						role="listitem"
						draggable="true"
						ondragstart={() => (draggingId = item.id)}
						ondragover={(e) => e.preventDefault()}
						ondrop={() => handleDrop(item.id)}
						ondragend={() => (draggingId = null)}
						class={[
							"flex items-center gap-1.5 rounded-2xl border border-border bg-card px-2 py-2",
							{
								"border-primary opacity-70":
									draggingId === item.id,
							},
						]}
					>
						<span
							class="shrink-0 cursor-grab p-1 text-muted-foreground"
							aria-hidden="true"
						>
							<DotsSixVerticalIcon class="size-4" />
						</span>
						<span
							translate="no"
							class="line-clamp-2 min-w-0 flex-1 text-sm whitespace-pre-wrap text-foreground"
						>
							{item.content}
						</span>
						<div class="flex shrink-0 items-center">
							<Button
								type="button"
								size="icon-sm"
								variant="ghost"
								disabled={index === 0}
								aria-label={t("chat.savedPhrases.moveUp")}
								onclick={() =>
									void quickRepliesStore.moveReply(
										item.id,
										"up",
									)}
							>
								<ArrowUpIcon class="size-4" />
							</Button>
							<Button
								type="button"
								size="icon-sm"
								variant="ghost"
								disabled={index === items.length - 1}
								aria-label={t("chat.savedPhrases.moveDown")}
								onclick={() =>
									void quickRepliesStore.moveReply(
										item.id,
										"down",
									)}
							>
								<ArrowDownIcon class="size-4" />
							</Button>
							<Button
								type="button"
								size="icon-sm"
								variant="ghost"
								aria-label={t("chat.savedPhrases.editPhrase")}
								onclick={() => (editTarget = item)}
							>
								<PencilSimpleIcon class="size-4" />
							</Button>
							<Button
								type="button"
								size="icon-sm"
								variant="ghost"
								aria-label={t("chat.savedPhrases.deletePhrase")}
								onclick={() => (deleteTarget = item)}
							>
								<TrashIcon class="size-4" />
							</Button>
						</div>
					</div>
				{/each}
			{/if}
		</div>
	</ResponsiveDialog.Content>
</ResponsiveDialog.Root>

<SavedPhraseDialog bind:open={createOpen} mode="create" />

<SavedPhraseDialog
	bind:open={
		() => editTarget !== null,
		(v) => {
			if (!v) editTarget = null;
		}
	}
	mode="edit"
	editId={editTarget?.id}
	initialText={editTarget?.content ?? ""}
/>

<AlertDialog.Root
	bind:open={
		() => deleteTarget !== null,
		(v) => {
			if (!v) deleteTarget = null;
		}
	}
>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>
				{t("chat.savedPhrases.deleteTitle")}
			</AlertDialog.Title>
			<AlertDialog.Description class="line-clamp-3 whitespace-pre-wrap">
				{deleteTarget?.content ?? ""}
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel>
				{t("chat.savedPhrases.cancel")}
			</AlertDialog.Cancel>
			<AlertDialog.Action onclick={() => void confirmDelete()}>
				{t("chat.savedPhrases.delete")}
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
