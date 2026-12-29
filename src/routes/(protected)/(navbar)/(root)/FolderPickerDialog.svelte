<script lang="ts">
	import { untrack } from "svelte";

	import { favoriteFoldersStore } from "#lib/browse/phase03/favorite-folders.svelte.ts";
	import * as AlertDialog from "#lib/components/ui/alert-dialog/index.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import { Input } from "#lib/components/ui/input/index.ts";
	import { t } from "#lib/i18n/index.ts";

	let {
		open = $bindable(false),
		profileId,
		isFavorite,
	}: {
		open: boolean;
		profileId: number | null;
		isFavorite: boolean;
	} = $props();

	let selectedIds = $state<string[]>([]);
	let newFolderName = $state("");

	$effect(() => {
		if (!open || profileId === null) return;
		selectedIds = untrack(() => [
			...favoriteFoldersStore.foldersForProfile(profileId),
		]);
		newFolderName = "";
	});

	function toggle(folderId: string): void {
		if (selectedIds.includes(folderId)) {
			selectedIds = selectedIds.filter((id) => id !== folderId);
		} else {
			selectedIds = [...selectedIds, folderId];
		}
	}

	async function createAndSelect(): Promise<void> {
		const created = await favoriteFoldersStore.createFolder(newFolderName);
		if (created) {
			selectedIds = [...selectedIds, created.id];
			newFolderName = "";
		}
	}

	async function save(): Promise<void> {
		if (profileId === null || !isFavorite) return;
		await favoriteFoldersStore.setMemberships({
			profileId,
			folderIds: selectedIds,
		});
		open = false;
	}
</script>

<AlertDialog.Root bind:open>
	<AlertDialog.Content class="max-w-sm">
		<AlertDialog.Header>
			<AlertDialog.Title>
				{t("browse.favoriteFolders.pickerTitle")}
			</AlertDialog.Title>
			{#if !isFavorite}
				<AlertDialog.Description>
					{t("browse.favoriteFolders.pickerFavoriteRequired")}
				</AlertDialog.Description>
			{/if}
		</AlertDialog.Header>
		{#if isFavorite}
			<div class="flex flex-col gap-3">
				<div class="flex gap-2">
					<Input
						bind:value={newFolderName}
						placeholder={t(
							"browse.favoriteFolders.folderPlaceholder",
						)}
						aria-label={t("browse.favoriteFolders.folderName")}
					/>
					<Button
						type="button"
						size="sm"
						onclick={() => void createAndSelect()}
					>
						{t("browse.favoriteFolders.create")}
					</Button>
				</div>
				<div class="flex max-h-56 flex-col gap-1.5 overflow-y-auto">
					{#each favoriteFoldersStore.folders as folder (folder.id)}
						<Button
							type="button"
							size="sm"
							variant={selectedIds.includes(folder.id)
								? "default"
								: "secondary"}
							aria-pressed={selectedIds.includes(folder.id)}
							class="justify-start"
							onclick={() => toggle(folder.id)}
						>
							{folder.name}
						</Button>
					{/each}
				</div>
			</div>
		{/if}
		<AlertDialog.Footer>
			<AlertDialog.Cancel>
				{t("browse.favoriteFolders.cancel")}
			</AlertDialog.Cancel>
			{#if isFavorite}
				<AlertDialog.Action onclick={() => void save()}>
					{t("browse.favoriteFolders.save")}
				</AlertDialog.Action>
			{/if}
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
