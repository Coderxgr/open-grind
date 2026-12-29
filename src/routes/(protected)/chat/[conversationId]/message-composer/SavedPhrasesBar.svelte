<script lang="ts">
	import { page } from "$app/state";
	import ArrowLeftIcon from "phosphor-svelte/lib/ArrowLeftIcon";
	import ArrowRightIcon from "phosphor-svelte/lib/ArrowRightIcon";
	import ListIcon from "phosphor-svelte/lib/ListIcon";
	import PencilSimpleIcon from "phosphor-svelte/lib/PencilSimpleIcon";
	import PlusIcon from "phosphor-svelte/lib/PlusIcon";
	import TrashIcon from "phosphor-svelte/lib/TrashIcon";
	import { onMount } from "svelte";

	import { savedPhrasePrefs } from "#lib/chat/phase02/phrase-prefs.svelte.ts";
	import {
		quickRepliesStore,
		type QuickReplyItem,
	} from "#lib/chat/phase02/quick-replies.svelte.ts";
	import SavedPhraseDialog from "#lib/chat/phase02/SavedPhraseDialog.svelte";
	import SavedPhrasesManagerDialog from "#lib/chat/phase02/SavedPhrasesManagerDialog.svelte";
	import { holdsFieldFocus } from "#lib/components/shared/holds-field-focus.ts";
	import * as AlertDialog from "#lib/components/ui/alert-dialog/index.ts";
	import * as DropdownMenu from "#lib/components/ui/dropdown-menu/index.ts";
	import { t } from "#lib/i18n/index.ts";

	let {
		onInsert,
	}: {
		onInsert: (content: string) => void;
	} = $props();

	let createOpen = $state(false);
	let manageOpen = $state(false);
	let editTarget = $state<QuickReplyItem | null>(null);
	let deleteTarget = $state<QuickReplyItem | null>(null);
	let menuTarget = $state<QuickReplyItem | null>(null);
	let menuOpen = $state(false);
	let pressTimer: ReturnType<typeof setTimeout> | undefined;
	let longPressed = false;

	onMount(() => {
		savedPhrasePrefs.load();
		const profileId = page.data.ourProfileId;
		if (
			!quickRepliesStore.loaded &&
			profileId !== null &&
			profileId !== undefined
		) {
			void quickRepliesStore.load(String(profileId));
		}
	});

	const visiblePhrases = $derived(
		quickRepliesStore.replies.filter((r) => r.visible),
	);
	const menuIndex = $derived(
		menuTarget
			? quickRepliesStore.replies.findIndex((r) => r.id === menuTarget!.id)
			: -1,
	);

	function startPress(item: QuickReplyItem): void {
		longPressed = false;
		clearTimeout(pressTimer);
		pressTimer = setTimeout(() => {
			longPressed = true;
			menuTarget = item;
			menuOpen = true;
		}, 450);
	}

	function cancelPress(): void {
		clearTimeout(pressTimer);
	}

	function handleChipClick(item: QuickReplyItem): void {
		if (longPressed) {
			longPressed = false;
			return;
		}
		onInsert(item.content);
	}

	async function confirmDelete(): Promise<void> {
		if (!deleteTarget) return;
		const id = deleteTarget.id;
		deleteTarget = null;
		await quickRepliesStore.deleteReply(id);
	}
</script>

{#if savedPhrasePrefs.showBar}
	<div
		data-slot="saved-phrases-bar"
		class="flex w-full min-w-0 items-center gap-1.5 overflow-x-auto px-1 pb-0.5 [-ms-overflow-style:none] [scrollbar-width:none]"
	>
		{#if visiblePhrases.length === 0}
			<button
				type="button"
				class="flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-border bg-card/85 px-3 text-xs font-medium text-foreground transition-colors hover:bg-accent"
				onclick={() => (createOpen = true)}
			>
				<PlusIcon class="size-3.5 text-primary" />
				<span>{t("chat.savedPhrases.emptyChip")}</span>
			</button>
		{:else}
			{#if savedPhrasePrefs.showAddButton}
				<button
					type="button"
					class="flex size-8 shrink-0 items-center justify-center rounded-full border border-border bg-card/85 text-primary transition-colors hover:bg-accent"
					aria-label={t("chat.savedPhrases.addPhrase")}
					onclick={() => (createOpen = true)}
				>
					<PlusIcon class="size-4" />
				</button>
			{/if}

			{#each visiblePhrases as item (item.id)}
				<button
					type="button"
					translate="no"
					class="max-w-44 shrink-0 truncate rounded-full border border-border bg-card/90 px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-accent active:scale-95"
					{@attach holdsFieldFocus}
					onclick={() => handleChipClick(item)}
					onpointerdown={() => startPress(item)}
					onpointerup={cancelPress}
					onpointerleave={cancelPress}
					onpointercancel={cancelPress}
					oncontextmenu={(e) => {
						e.preventDefault();
						menuTarget = item;
						menuOpen = true;
					}}
				>
					{item.content.replaceAll(/\s+/gu, " ")}
				</button>
			{/each}

			<button
				type="button"
				class="flex size-8 shrink-0 items-center justify-center rounded-full border border-border bg-card/85 text-muted-foreground transition-colors hover:bg-accent"
				aria-label={t("chat.savedPhrases.manageAll")}
				onclick={() => (manageOpen = true)}
			>
				<ListIcon class="size-4" />
			</button>
		{/if}
	</div>
{/if}

<DropdownMenu.Root bind:open={menuOpen}>
	<DropdownMenu.Trigger class="sr-only" aria-hidden="true" tabindex={-1} />
	<DropdownMenu.Content class="w-52 rounded-2xl p-1.5">
		<DropdownMenu.Item
			class="min-h-10 gap-2 rounded-xl"
			onclick={() => {
				if (menuTarget) editTarget = menuTarget;
			}}
		>
			<PencilSimpleIcon class="size-4" />
			<span>{t("chat.savedPhrases.editPhrase")}</span>
		</DropdownMenu.Item>
		<DropdownMenu.Item
			class="min-h-10 gap-2 rounded-xl"
			disabled={menuIndex <= 0}
			onclick={() => {
				if (menuTarget)
					void quickRepliesStore.moveReply(menuTarget.id, "up");
			}}
		>
			<ArrowLeftIcon class="size-4" />
			<span>{t("chat.savedPhrases.moveLeft")}</span>
		</DropdownMenu.Item>
		<DropdownMenu.Item
			class="min-h-10 gap-2 rounded-xl"
			disabled={
				menuIndex === -1 ||
				menuIndex >= quickRepliesStore.replies.length - 1
			}
			onclick={() => {
				if (menuTarget)
					void quickRepliesStore.moveReply(menuTarget.id, "down");
			}}
		>
			<ArrowRightIcon class="size-4" />
			<span>{t("chat.savedPhrases.moveRight")}</span>
		</DropdownMenu.Item>
		<DropdownMenu.Item
			class="min-h-10 gap-2 rounded-xl text-destructive"
			onclick={() => {
				if (menuTarget) deleteTarget = menuTarget;
			}}
		>
			<TrashIcon class="size-4" />
			<span>{t("chat.savedPhrases.deletePhrase")}</span>
		</DropdownMenu.Item>
		<DropdownMenu.Separator />
		<DropdownMenu.Item
			class="min-h-10 gap-2 rounded-xl"
			onclick={() => (manageOpen = true)}
		>
			<ListIcon class="size-4" />
			<span>{t("chat.savedPhrases.manageAll")}</span>
		</DropdownMenu.Item>
	</DropdownMenu.Content>
</DropdownMenu.Root>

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

<SavedPhrasesManagerDialog bind:open={manageOpen} />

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
