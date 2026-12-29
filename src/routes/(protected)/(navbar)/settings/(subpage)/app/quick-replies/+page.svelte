<script lang="ts">
	import ArrowDownIcon from "phosphor-svelte/lib/ArrowDownIcon";
	import ArrowUpIcon from "phosphor-svelte/lib/ArrowUpIcon";
	import CopyIcon from "phosphor-svelte/lib/CopyIcon";
	import EyeIcon from "phosphor-svelte/lib/EyeIcon";
	import EyeSlashIcon from "phosphor-svelte/lib/EyeSlashIcon";
	import PlusIcon from "phosphor-svelte/lib/PlusIcon";
	import TrashIcon from "phosphor-svelte/lib/TrashIcon";
	import { onMount } from "svelte";

	import {
		MAX_QUICK_REPLY_CONTENT,
		MAX_QUICK_REPLY_TITLE,
		quickRepliesStore,
		type QuickReplyItem,
		UNCATEGORIZED_ID,
	} from "#lib/chat/phase02/quick-replies.svelte.ts";
	import { Badge } from "#lib/components/ui/badge/index.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import { Input } from "#lib/components/ui/input/index.ts";
	import * as Item from "#lib/components/ui/item/index.ts";
	import { Label } from "#lib/components/ui/label/index.ts";
	import { Textarea } from "#lib/components/ui/textarea/index.ts";
	import { t } from "#lib/i18n/index.ts";

	let { data }: import("./$types").PageProps = $props();

	let search = $state("");
	let activeCategory = $state("all");
	let newCategoryName = $state("");
	let categoryError = $state<string | null>(null);

	let editingId = $state<string | null>(null);
	let titleInput = $state("");
	let contentInput = $state("");
	let categoryInput = $state(UNCATEGORIZED_ID);
	let replyError = $state<string | null>(null);

	onMount(() => {
		void quickRepliesStore.load(String(data.ourProfileId));
	});

	const filtered = $derived.by(() => {
		const q = search.trim().toLowerCase();
		return quickRepliesStore.replies.filter((r) => {
			if (activeCategory !== "all" && r.categoryId !== activeCategory) {
				return false;
			}
			if (!q) return true;
			return (
				r.title.toLowerCase().includes(q) ||
				r.content.toLowerCase().includes(q)
			);
		});
	});

	function resetForm(): void {
		editingId = null;
		titleInput = "";
		contentInput = "";
		categoryInput = UNCATEGORIZED_ID;
		replyError = null;
	}

	function editReply(reply: QuickReplyItem): void {
		editingId = reply.id;
		titleInput = reply.title;
		contentInput = reply.content;
		categoryInput = reply.categoryId;
		replyError = null;
	}

	async function saveReply(): Promise<void> {
		replyError = null;
		const ok = editingId
			? await quickRepliesStore.updateReply(editingId, {
					title: titleInput,
					content: contentInput,
					categoryId: categoryInput,
				})
			: (await quickRepliesStore.createReply({
					title: titleInput,
					content: contentInput,
					categoryId: categoryInput,
				})) !== null;
		if (!ok) {
			replyError = t("chat.quickReplies.invalidReply");
			return;
		}
		resetForm();
	}

	async function createCategory(): Promise<void> {
		categoryError = null;
		const created = await quickRepliesStore.addCategory(newCategoryName);
		if (!created) {
			categoryError = t("chat.quickReplies.invalidCategory");
			return;
		}
		newCategoryName = "";
	}
</script>

<div class="flex flex-col gap-4">
	<Item.Root variant="outline" class="flex-col items-stretch gap-3 p-4">
		<Item.Title>
			{editingId
				? t("chat.quickReplies.editReply")
				: t("chat.quickReplies.addReply")}
		</Item.Title>
		<div class="flex flex-col gap-1">
			<Label for="qr-title">{t("chat.quickReplies.titleField")}</Label>
			<Input
				id="qr-title"
				maxlength={MAX_QUICK_REPLY_TITLE}
				bind:value={titleInput}
			/>
		</div>
		<div class="flex flex-col gap-1">
			<Label for="qr-content">
				{t("chat.quickReplies.contentField")}
			</Label>
			<Textarea
				id="qr-content"
				maxlength={MAX_QUICK_REPLY_CONTENT}
				bind:value={contentInput}
			/>
		</div>
		<div class="flex flex-col gap-1">
			<Label for="qr-cat">{t("chat.quickReplies.categoryField")}</Label>
			<select
				id="qr-cat"
				bind:value={categoryInput}
				class="h-10 rounded-xl border border-input bg-background px-3 text-sm"
			>
				<option value={UNCATEGORIZED_ID}>
					{t("chat.quickReplies.uncategorized")}
				</option>
				{#each quickRepliesStore.categories as cat (cat.id)}
					<option value={cat.id}>{cat.name}</option>
				{/each}
			</select>
		</div>
		{#if replyError}
			<p role="alert" class="text-sm text-destructive">{replyError}</p>
		{/if}
		<div class="flex gap-2">
			<Button type="button" class="flex-1" onclick={() => void saveReply()}>
				{t("chat.quickReplies.save")}
			</Button>
			{#if editingId}
				<Button type="button" variant="outline" onclick={resetForm}>
					{t("chat.quickReplies.cancel")}
				</Button>
			{/if}
		</div>
	</Item.Root>

	<Item.Root variant="outline" class="flex-col items-stretch gap-3 p-4">
		<Item.Title>{t("chat.quickReplies.categories")}</Item.Title>
		<p class="text-xs text-muted-foreground">
			{t("chat.quickReplies.deleteCategoryNote")}
		</p>
		<div class="flex gap-2">
			<Input
				bind:value={newCategoryName}
				placeholder={t("chat.quickReplies.categoryPlaceholder")}
			/>
			<Button
				type="button"
				variant="secondary"
				onclick={() => void createCategory()}
			>
				<PlusIcon class="size-4" />
				{t("chat.quickReplies.addCategory")}
			</Button>
		</div>
		{#if categoryError}
			<p role="alert" class="text-xs text-destructive">{categoryError}</p>
		{/if}
		<div class="flex flex-wrap gap-1.5">
			{#each quickRepliesStore.categories as cat (cat.id)}
				<Badge variant="secondary" class="gap-1.5 py-1 pr-1 pl-2.5">
					<span>{cat.name}</span>
					<button
						type="button"
						aria-label={t("chat.quickReplies.deleteCategory")}
						class="rounded-full p-0.5 hover:bg-muted"
						onclick={() =>
							void quickRepliesStore.deleteCategory(cat.id)}
					>
						<TrashIcon class="size-3" />
					</button>
				</Badge>
			{/each}
		</div>
	</Item.Root>

	<Input
		type="search"
		bind:value={search}
		placeholder={t("chat.quickReplies.search")}
	/>

	<div class="flex gap-1 overflow-x-auto pb-0.5">
		<Button
			type="button"
			size="sm"
			variant={activeCategory === "all" ? "default" : "secondary"}
			class="shrink-0"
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
			class="shrink-0"
			onclick={() => (activeCategory = UNCATEGORIZED_ID)}
		>
			{t("chat.quickReplies.uncategorized")}
		</Button>
		{#each quickRepliesStore.categories as cat (cat.id)}
			<Button
				type="button"
				size="sm"
				variant={activeCategory === cat.id ? "default" : "secondary"}
				class="shrink-0"
				onclick={() => (activeCategory = cat.id)}
			>
				{cat.name}
			</Button>
		{/each}
	</div>

	<div class="flex flex-col gap-2">
		{#if filtered.length === 0}
			<p class="py-4 text-center text-sm text-muted-foreground">
				{search || activeCategory !== "all"
					? t("chat.quickReplies.emptyFiltered")
					: t("chat.quickReplies.empty")}
			</p>
		{:else}
			{#each filtered as reply (reply.id)}
				<Item.Root
					variant="outline"
					class="flex-col items-stretch gap-2 p-3.5"
				>
					<div class="flex items-start justify-between gap-2">
						<button
							type="button"
							class="min-w-0 flex-1 text-left"
							onclick={() => editReply(reply)}
						>
							<div class="flex items-center gap-2">
								<span class="truncate text-sm font-medium">
									{reply.title}
								</span>
								{#if !reply.visible}
									<Badge variant="outline" class="text-xs">
										{t("chat.quickReplies.hiddenBadge")}
									</Badge>
								{/if}
							</div>
							<p
								translate="no"
								class="mt-0.5 line-clamp-2 text-xs text-muted-foreground"
							>
								{reply.content}
							</p>
						</button>
					</div>
					<div class="flex flex-wrap items-center gap-1">
						<Button
							type="button"
							size="icon-sm"
							variant="ghost"
							aria-label={t("chat.quickReplies.moveUp")}
							onclick={() =>
								void quickRepliesStore.moveReply(
									reply.id,
									"up",
								)}
						>
							<ArrowUpIcon class="size-4" />
						</Button>
						<Button
							type="button"
							size="icon-sm"
							variant="ghost"
							aria-label={t("chat.quickReplies.moveDown")}
							onclick={() =>
								void quickRepliesStore.moveReply(
									reply.id,
									"down",
								)}
						>
							<ArrowDownIcon class="size-4" />
						</Button>
						<Button
							type="button"
							size="icon-sm"
							variant="ghost"
							aria-label={t("chat.quickReplies.showInComposer")}
							onclick={() =>
								void quickRepliesStore.updateReply(reply.id, {
									visible: !reply.visible,
								})}
						>
							{#if reply.visible}
								<EyeIcon class="size-4" />
							{:else}
								<EyeSlashIcon class="size-4" />
							{/if}
						</Button>
						<Button
							type="button"
							size="icon-sm"
							variant="ghost"
							aria-label={t("chat.quickReplies.duplicateReply")}
							onclick={() =>
								void quickRepliesStore.duplicateReply(reply.id)}
						>
							<CopyIcon class="size-4" />
						</Button>
						<Button
							type="button"
							size="icon-sm"
							variant="ghost"
							class="ms-auto text-destructive"
							aria-label={t("chat.quickReplies.deleteReply")}
							onclick={() =>
								void quickRepliesStore.deleteReply(reply.id)}
						>
							<TrashIcon class="size-4" />
						</Button>
					</div>
				</Item.Root>
			{/each}
		{/if}
	</div>
</div>
