<script lang="ts">
	import { format } from "date-fns/format";
	import { untrack } from "svelte";
	import { toast } from "svelte-sonner";

	import { httpStatusOf } from "#lib/api/api-error.ts";
	import { showErrorToast } from "#lib/api/error-toast.ts";
	import {
		type AlbumContentResponse,
		deleteAlbumContent,
		getAlbumContent,
		getAlbumStorageLimits,
		renameAlbum,
		reorderAlbumContent,
	} from "#lib/api/messaging/albums.ts";
	import { forgetAlbumSlides } from "#lib/components/album/album-lightbox.ts";
	import { isVideoContent } from "#lib/components/album/album.ts";
	import { setSubpageActions } from "#lib/components/shared/subpage-actions-context.svelte.ts";
	import * as AlertDialog from "#lib/components/ui/alert-dialog/index.ts";
	import { t } from "#lib/i18n/index.ts";
	import { now } from "#lib/util/clock.ts";
	import { moveItem } from "#lib/util/reorder.ts";
	import type { AlbumContent } from "#lib/model/messaging/albums.ts";
	import {
		getAlbumUploads,
		type UploadLimits,
	} from "../album-uploads/album-uploads-state.svelte";
	import { AlbumDraftState } from "./album-draft-state.svelte";
	import AlbumContentGrid from "./AlbumContentGrid.svelte";
	import AlbumEditorHeader from "./AlbumEditorHeader.svelte";
	import AlbumMenu from "./AlbumMenu.svelte";
	import AlbumRenameDialog from "./AlbumRenameDialog.svelte";
	import AlbumSharesSection from "./AlbumSharesSection.svelte";

	let {
		album,
		ourProfileId,
	}: {
		album: Pick<
			AlbumContentResponse,
			"albumId" | "albumName" | "sharedCount" | "updatedAt" | "content"
		>;
		ourProfileId: number;
	} = $props();

	const initial = untrack(() => album);
	const uploads = untrack(() => getAlbumUploads(ourProfileId));
	const draft = new AlbumDraftState({
		...initial,
		uploadsPending: () => uploads.hasPending(initial.albumId),
	});

	let sharedCount = $state(initial.sharedCount);
	let sharesState = $state<"loading" | "ready" | "error">("loading");
	let limits = $state<UploadLimits | null>(null);

	let renameOpen = $state(false);
	let renameValue = $state("");
	let renaming = $state(false);

	let pendingDelete = $state<AlbumContent | null>(null);
	let deletingId = $state<number | null>(null);
	let reordering = $state(false);

	const pending = $derived(uploads.pending(draft.albumId));
	const busy = $derived(renaming || deletingId !== null || reordering);
	const removedIds = $derived(
		deletingId !== null ? [deletingId] : draft.removed,
	);

	setSubpageActions(menu);

	getAlbumStorageLimits()
		.then((resolved) => (limits = resolved))
		.catch((error: unknown) => console.error(error));

	$effect(() => {
		const { albumId } = draft;
		uploads.attachDraft({ albumId, draft });
		return () => uploads.detachDraft({ albumId, draft });
	});

	function openRename(): void {
		if (busy) return;
		renameValue = draft.name;
		renameOpen = true;
	}

	async function submitRename(): Promise<void> {
		if (renaming) return;
		const previousName = draft.name;
		const trimmed = renameValue.trim();
		const nextName = trimmed === "" ? null : trimmed;
		renaming = true;
		try {
			const res = await renameAlbum({
				albumId: draft.albumId,
				albumName: nextName,
			});
			draft.name = res.albumName ?? "";
			draft.updatedAt = format(now(), "yyyy-MM-dd'T'HH:mm:ss");
			renameOpen = false;
			toast.success(t("media.albums.editor.saved"));
		} catch (error) {
			draft.name = previousName;
			console.error(error);
			showErrorToast({
				label: t("media.albums.editor.name.errors.renameFailed"),
				error,
			});
		} finally {
			renaming = false;
		}
	}

	function requestDelete(contentId: number): void {
		if (busy) return;
		const item = draft.content.find(
			(entry) => entry.contentId === contentId,
		);
		if (!item) return;
		pendingDelete = item;
	}

	async function confirmDelete(): Promise<void> {
		const target = pendingDelete;
		if (!target || deletingId !== null) return;
		const { contentId } = target;
		deletingId = contentId;
		try {
			await deleteAlbumContent({ albumId: draft.albumId, contentId });
			forgetAlbumSlides(draft.albumId);
			draft.forget(contentId);
			draft.updatedAt = format(now(), "yyyy-MM-dd'T'HH:mm:ss");
			pendingDelete = null;
			toast.success(t("media.albums.editor.content.deleted"));
			try {
				const refreshed = await getAlbumContent(draft.albumId);
				draft.content = refreshed.content;
				draft.updatedAt = refreshed.updatedAt;
				sharedCount = refreshed.sharedCount;
			} catch (refreshError) {
				console.error(refreshError);
			}
		} catch (error) {
			console.error(error);
			if (httpStatusOf(error) === 400 && target.processing) {
				toast.error(t("media.albums.editor.errors.stillProcessing"));
			} else {
				showErrorToast({
					label: t("media.albums.editor.content.errors.deleteFailed"),
					error,
				});
			}
		} finally {
			deletingId = null;
		}
	}

	async function handleReorder(positions: {
		from: number;
		to: number;
	}): Promise<void> {
		if (busy || uploads.hasPending(draft.albumId)) return;
		const previous = draft.content;
		const next = moveItem({ items: previous, ...positions });
		if (next === previous) return;
		const contentIds = next.map((item) => item.contentId);
		if (
			contentIds.every((id, index) => id === previous[index]?.contentId)
		) {
			return;
		}
		reordering = true;
		draft.content = next;
		try {
			await reorderAlbumContent({ albumId: draft.albumId, contentIds });
			forgetAlbumSlides(draft.albumId);
			draft.updatedAt = format(now(), "yyyy-MM-dd'T'HH:mm:ss");
		} catch (error) {
			draft.content = previous;
			console.error(error);
			if (previous.some((item) => item.processing)) {
				toast.error(
					t("media.albums.editor.content.errors.reorderProcessing"),
				);
			} else {
				showErrorToast({
					label: t(
						"media.albums.editor.content.errors.reorderFailed",
					),
					error,
				});
			}
		} finally {
			reordering = false;
		}
	}

	function scrollToShares(): void {
		document
			.getElementById("album-shares")
			?.scrollIntoView({ behavior: "smooth", block: "start" });
	}
</script>

{#snippet menu()}
	<AlbumMenu albumId={draft.albumId} saving={busy} {ourProfileId} />
{/snippet}

<div class="flex flex-col gap-6">
	<AlbumEditorHeader
		albumId={draft.albumId}
		albumName={draft.name}
		content={draft.content}
		{pending}
		{limits}
		{sharedCount}
		sharesUnavailable={sharesState === "error"}
		updatedAt={draft.updatedAt}
		onOpenShares={scrollToShares}
		onRename={openRename}
	/>

	<div class="flex flex-col gap-1.5">
		<AlbumContentGrid
			{uploads}
			albumId={draft.albumId}
			content={draft.content}
			{pending}
			removed={removedIds}
			saving={busy}
			{limits}
			onToggleRemoved={requestDelete}
			onReorder={(positions) => void handleReorder(positions)}
		/>
		{#if draft.content.length > 1}
			<p class="text-2xs text-muted-foreground">
				{t("media.albums.editor.header.coverHint")}
			</p>
		{/if}
	</div>

	<AlbumSharesSection
		albumId={draft.albumId}
		onSharedCountChange={(count) => (sharedCount = count)}
		onLoadStateChange={(state) => (sharesState = state)}
	/>
</div>

<AlbumRenameDialog
	bind:open={renameOpen}
	bind:value={renameValue}
	busy={renaming}
	onSubmit={() => void submitRename()}
/>

<AlertDialog.Root
	bind:open={
		() => pendingDelete !== null,
		(open) => {
			if (!open && deletingId === null) pendingDelete = null;
		}
	}
>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>
				{pendingDelete && isVideoContent(pendingDelete.contentType)
					? t("media.albums.editor.content.deleteConfirm.videoTitle")
					: t("media.albums.editor.content.deleteConfirm.photoTitle")}
			</AlertDialog.Title>
			<AlertDialog.Description>
				{t("media.albums.editor.content.deleteConfirm.description")}
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel disabled={deletingId !== null}>
				{t("common.actions.cancel")}
			</AlertDialog.Cancel>
			<AlertDialog.Action
				variant="destructive"
				disabled={deletingId !== null}
				onclick={(event) => {
					event.preventDefault();
					void confirmDelete();
				}}
			>
				{t("media.albums.editor.content.deleteConfirm.confirm")}
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
