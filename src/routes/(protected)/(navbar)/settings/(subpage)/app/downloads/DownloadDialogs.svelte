<script lang="ts">
	import * as AlertDialog from "#lib/components/ui/alert-dialog/index.ts";
	import {
		albumDownloadsStore,
		type DownloadItem,
	} from "#lib/downloads/album-downloads.svelte.ts";
	import { t } from "#lib/i18n/index.ts";

	let {
		deleteTarget = $bindable<DownloadItem | null>(null),
		clearHistoryOpen = $bindable(false),
		cancelAllOpen = $bindable(false),
	}: {
		deleteTarget: DownloadItem | null;
		clearHistoryOpen: boolean;
		cancelAllOpen: boolean;
	} = $props();

	let deleteBusy = $state(false);

	async function confirmDelete(): Promise<void> {
		if (!deleteTarget || deleteBusy) return;
		deleteBusy = true;
		try {
			await albumDownloadsStore.deleteCompletedWithFile(deleteTarget.id);
			deleteTarget = null;
		} finally {
			deleteBusy = false;
		}
	}
</script>

<AlertDialog.Root
	bind:open={
		() => deleteTarget !== null,
		(v) => {
			if (!v && !deleteBusy) deleteTarget = null;
		}
	}
>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>
				{t("settings.downloadManager.deleteTitle")}
			</AlertDialog.Title>
			<AlertDialog.Description>
				{t("settings.downloadManager.deleteDescription")}
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel disabled={deleteBusy}>
				{t("settings.accounts.cancel")}
			</AlertDialog.Cancel>
			<AlertDialog.Action
				disabled={deleteBusy}
				onclick={() => void confirmDelete()}
			>
				{t("settings.downloadManager.delete")}
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>

<AlertDialog.Root bind:open={clearHistoryOpen}>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>
				{t("settings.downloadManager.clearHistoryTitle")}
			</AlertDialog.Title>
			<AlertDialog.Description>
				{t("settings.downloadManager.clearHistoryDescription")}
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel>
				{t("settings.accounts.cancel")}
			</AlertDialog.Cancel>
			<AlertDialog.Action
				onclick={() => {
					albumDownloadsStore.clearCompletedHistory();
					clearHistoryOpen = false;
				}}
			>
				{t("settings.downloadManager.clearHistory")}
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>

<AlertDialog.Root bind:open={cancelAllOpen}>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>
				{t("settings.downloadManager.cancelAllTitle")}
			</AlertDialog.Title>
			<AlertDialog.Description>
				{t("settings.downloadManager.cancelAllDescription")}
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel>
				{t("settings.accounts.cancel")}
			</AlertDialog.Cancel>
			<AlertDialog.Action
				onclick={() => {
					albumDownloadsStore.cancelAll();
					cancelAllOpen = false;
				}}
			>
				{t("settings.downloadManager.cancelAll")}
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
