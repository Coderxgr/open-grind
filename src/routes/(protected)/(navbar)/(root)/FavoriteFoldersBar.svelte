<script lang="ts">
	import FolderPlusIcon from "phosphor-svelte/lib/FolderPlusIcon";
	import PencilSimpleIcon from "phosphor-svelte/lib/PencilSimpleIcon";
	import TrashIcon from "phosphor-svelte/lib/TrashIcon";

	import {
		favoriteFoldersStore,
		FOLDER_ALL,
		FOLDER_UNFILED,
	} from "#lib/browse/phase03/favorite-folders.svelte.ts";
	import * as AlertDialog from "#lib/components/ui/alert-dialog/index.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import { Input } from "#lib/components/ui/input/index.ts";
	import { t } from "#lib/i18n/index.ts";

	let manageOpen = $state(false);
	let newName = $state("");
	let renameId = $state<string | null>(null);
	let renameText = $state("");
	let deleteId = $state<string | null>(null);

	async function handleCreate(): Promise<void> {
		const created = await favoriteFoldersStore.createFolder(newName);
		if (created) newName = "";
	}

	async function handleRename(): Promise<void> {
		if (!renameId) return;
		const ok = await favoriteFoldersStore.renameFolder(
			renameId,
			renameText,
		);
		if (ok) {
			renameId = null;
			renameText = "";
		}
	}

	async function confirmDelete(): Promise<void> {
		if (!deleteId) return;
		await favoriteFoldersStore.deleteFolder(deleteId);
		deleteId = null;
	}
</script>

<div
	data-slot="favorite-folders-bar"
	role="tablist"
	aria-label={t("browse.favoriteFolders.manage")}
	class="flex items-center gap-1.5 overflow-x-auto pb-1"
>
	<Button
		type="button"
		role="tab"
		size="sm"
		class="shrink-0"
		aria-selected={favoriteFoldersStore.activeFilter === FOLDER_ALL}
		variant={favoriteFoldersStore.activeFilter === FOLDER_ALL
			? "default"
			: "secondary"}
		onclick={() => (favoriteFoldersStore.activeFilter = FOLDER_ALL)}
	>
		{t("browse.favoriteFolders.all")}
	</Button>
	<Button
		type="button"
		role="tab"
		size="sm"
		class="shrink-0"
		aria-selected={favoriteFoldersStore.activeFilter === FOLDER_UNFILED}
		variant={favoriteFoldersStore.activeFilter === FOLDER_UNFILED
			? "default"
			: "secondary"}
		onclick={() => (favoriteFoldersStore.activeFilter = FOLDER_UNFILED)}
	>
		{t("browse.favoriteFolders.unfiled")}
	</Button>
	{#each favoriteFoldersStore.folders as folder (folder.id)}
		<Button
			type="button"
			role="tab"
			size="sm"
			class="shrink-0"
			aria-selected={favoriteFoldersStore.activeFilter === folder.id}
			variant={favoriteFoldersStore.activeFilter === folder.id
				? "default"
				: "secondary"}
			onclick={() => (favoriteFoldersStore.activeFilter = folder.id)}
		>
			{folder.name}
		</Button>
	{/each}
	<Button
		type="button"
		size="sm"
		variant="outline"
		class="ms-auto shrink-0"
		onclick={() => (manageOpen = true)}
	>
		<FolderPlusIcon class="size-4" />
		{t("browse.favoriteFolders.manage")}
	</Button>
</div>

<AlertDialog.Root bind:open={manageOpen}>
	<AlertDialog.Content class="max-w-md">
		<AlertDialog.Header>
			<AlertDialog.Title>
				{t("browse.favoriteFolders.manage")}
			</AlertDialog.Title>
		</AlertDialog.Header>
		<div class="flex flex-col gap-3">
			<div class="flex gap-2">
				<Input
					bind:value={newName}
					placeholder={t("browse.favoriteFolders.folderPlaceholder")}
					aria-label={t("browse.favoriteFolders.folderName")}
				/>
				<Button type="button" onclick={() => void handleCreate()}>
					{t("browse.favoriteFolders.create")}
				</Button>
			</div>
			<div class="flex max-h-60 flex-col gap-2 overflow-y-auto">
				{#each favoriteFoldersStore.folders as folder (folder.id)}
					<div
						class="flex items-center justify-between gap-2 rounded-xl border border-border bg-card p-2"
					>
						{#if renameId === folder.id}
							<Input
								bind:value={renameText}
								class="h-8 flex-1"
							/>
							<Button
								type="button"
								size="sm"
								onclick={() => void handleRename()}
							>
								{t("browse.favoriteFolders.save")}
							</Button>
						{:else}
							<span class="truncate text-sm font-medium">
								{folder.name}
							</span>
							<div class="flex gap-1">
								<Button
									type="button"
									size="icon-sm"
									variant="ghost"
									aria-label={t(
										"browse.favoriteFolders.rename",
									)}
									onclick={() => {
										renameId = folder.id;
										renameText = folder.name;
									}}
								>
									<PencilSimpleIcon class="size-4" />
								</Button>
								<Button
									type="button"
									size="icon-sm"
									variant="ghost"
									aria-label={t(
										"browse.favoriteFolders.delete",
									)}
									onclick={() => (deleteId = folder.id)}
								>
									<TrashIcon class="size-4" />
								</Button>
							</div>
						{/if}
					</div>
				{/each}
			</div>
		</div>
		<AlertDialog.Footer>
			<AlertDialog.Cancel>
				{t("browse.favoriteFolders.cancel")}
			</AlertDialog.Cancel>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>

<AlertDialog.Root
	bind:open={
		() => deleteId !== null,
		(v) => {
			if (!v) deleteId = null;
		}
	}
>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>
				{t("browse.favoriteFolders.deleteTitle")}
			</AlertDialog.Title>
			<AlertDialog.Description>
				{t("browse.favoriteFolders.deleteDescription")}
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel>
				{t("browse.favoriteFolders.cancel")}
			</AlertDialog.Cancel>
			<AlertDialog.Action onclick={() => void confirmDelete()}>
				{t("browse.favoriteFolders.delete")}
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
