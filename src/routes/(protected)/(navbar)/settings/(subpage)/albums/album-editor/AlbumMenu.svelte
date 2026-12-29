<script lang="ts">
	import DotsThreeVerticalIcon from "phosphor-svelte/lib/DotsThreeVerticalIcon";
	import DownloadSimpleIcon from "phosphor-svelte/lib/DownloadSimpleIcon";
	import TrashIcon from "phosphor-svelte/lib/TrashIcon";
	import { toast } from "svelte-sonner";

	import { getMyAlbumsState } from "#lib/albums/my-albums-state.svelte.ts";
	import { showErrorToast } from "#lib/api/error-toast.ts";
	import { deleteAlbum } from "#lib/api/messaging/albums.ts";
	import { loadAlbumSlides } from "#lib/components/album/album-lightbox.ts";
	import * as AlertDialog from "#lib/components/ui/alert-dialog/index.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import * as DropdownMenu from "#lib/components/ui/dropdown-menu/index.ts";
	import { albumDownloadsStore } from "#lib/downloads/album-downloads.svelte.ts";
	import { t } from "#lib/i18n/index.ts";
	import { leaveDeletedPages } from "#lib/util/deleted-pages.ts";

	let {
		albumId,
		ourProfileId,
		saving = false,
	}: { albumId: number; ourProfileId: number; saving?: boolean } = $props();

	let confirming = $state(false);
	let deleting = $state(false);
	let downloading = $state(false);

	async function downloadAll() {
		if (downloading) return;
		downloading = true;
		try {
			const slides = await loadAlbumSlides(albumId);
			const res = await albumDownloadsStore.enqueueRemaining({
				profileId: String(ourProfileId),
				albumId,
				slides,
				albumViewable: true,
				ourAlbum: true,
			});
			if (res.skipped > 0 && res.failed > 0) {
				toast.info(
					t("media.lightbox.downloadBatchFull", {
						queued: String(res.queued),
						skipped: String(res.skipped),
						failed: String(res.failed),
					}),
				);
			} else if (res.failed > 0 && res.queued > 0) {
				toast.info(
					t("media.lightbox.downloadBatchPartial", {
						queued: String(res.queued),
						failed: String(res.failed),
					}),
				);
			} else if (res.queued > 0) {
				toast.success(
					t("media.lightbox.downloadBatchQueued", {
						count: res.queued,
					}),
				);
			} else if (res.skipped > 0) {
				toast.info(t("media.lightbox.downloadAlreadyQueued"));
			} else {
				toast.error(t("media.lightbox.downloadUnavailable"));
			}
		} catch (error) {
			console.error(error);
			showErrorToast({
				label: t("media.albums.editor.menu.errors.downloadFailed"),
				error,
			});
		} finally {
			downloading = false;
		}
	}

	async function remove() {
		deleting = true;
		try {
			await deleteAlbum({ albumId });
			getMyAlbumsState(ourProfileId).remove(albumId);
			toast.success(t("media.albums.editor.menu.deleted"));
			leaveDeletedPages({
				pathnames: [`/settings/albums/${albumId}`],
				parent: "/settings/albums",
			});
		} catch (error) {
			console.error(error);
			showErrorToast({
				label: t("media.albums.editor.menu.errors.deleteFailed"),
				error,
			});
		} finally {
			deleting = false;
		}
	}
</script>

<DropdownMenu.Root>
	<DropdownMenu.Trigger>
		{#snippet child({ props })}
			<Button
				{...props}
				variant="ghost"
				size="icon-lg"
				class="size-12"
				aria-label={t("media.albums.editor.menu.a11y.trigger")}
				disabled={deleting || saving}
			>
				<DotsThreeVerticalIcon class="size-6" />
			</Button>
		{/snippet}
	</DropdownMenu.Trigger>
	<DropdownMenu.Content align="end">
		<DropdownMenu.Item
			disabled={downloading}
			onSelect={() => void downloadAll()}
		>
			<DownloadSimpleIcon class="size-5" />
			{t("media.albums.editor.menu.downloadAll")}
		</DropdownMenu.Item>
		<DropdownMenu.Item
			variant="destructive"
			onSelect={() => (confirming = true)}
		>
			<TrashIcon class="size-5" />
			{t("media.albums.editor.menu.delete")}
		</DropdownMenu.Item>
	</DropdownMenu.Content>
</DropdownMenu.Root>
<AlertDialog.Root bind:open={confirming}>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>
				{t("media.albums.editor.menu.confirm.title")}
			</AlertDialog.Title>
			<AlertDialog.Description>
				{t("media.albums.editor.menu.confirm.description")}
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel size="lg" data-autofocus>
				{t("common.actions.cancel")}
			</AlertDialog.Cancel>
			<AlertDialog.Action
				variant="destructive"
				size="lg"
				onclick={() => {
					confirming = false;
					void remove();
				}}
			>
				{t("common.actions.delete")}
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
