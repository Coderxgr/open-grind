<script lang="ts">
	import FolderOpenIcon from "phosphor-svelte/lib/FolderOpenIcon";
	import { toast } from "svelte-sonner";

	import {
		accountEpoch,
		isAccountEpochCurrent,
	} from "#lib/api/account-caches.ts";
	import { getMyAlbums } from "#lib/api/messaging/albums.ts";
	import { albumShares } from "#lib/chat/album-shares.svelte.ts";
	import AlbumTile from "#lib/components/album/AlbumTile.svelte";
	import ApiErrorDisplay from "#lib/components/feedback/ApiErrorDisplay.svelte";
	import * as Empty from "#lib/components/ui/empty/index.ts";
	import { Skeleton } from "#lib/components/ui/skeleton/index.ts";
	import { t } from "#lib/i18n/index.ts";
	import {
		ALBUM_EXPIRATION_ORDER,
		type AlbumExpirationType,
		type MyAlbum,
	} from "#lib/model/messaging/albums.ts";
	import { RovingFocusState } from "#lib/util/roving-focus-state.svelte.ts";
	import { SelectionSet } from "#lib/util/selection.svelte.ts";
	import { getConversationState } from "../../../conversation-state.svelte";
	import type { AlbumExpiryControl, TabSelection } from "../tabs";
	import { AlbumShareActions } from "./album-share-actions.svelte";

	const EXPIRY_LABEL_KEYS = {
		ONE_DAY: "chat.composer.attachments.albums.expiry.oneDay",
		ONE_HOUR: "chat.composer.attachments.albums.expiry.oneHour",
		TEN_MINUTES: "chat.composer.attachments.albums.expiry.tenMinutes",
		ONCE: "chat.composer.attachments.albums.expiry.once",
		INDEFINITE: "chat.composer.attachments.albums.expiry.indefinite",
	} as const satisfies Record<AlbumExpirationType, Parameters<typeof t>[0]>;

	let {
		onClose,
		onSelectionChange,
	}: {
		onClose: () => void;
		onSelectionChange: (selection: TabSelection) => void;
	} = $props();

	const conversationState = $derived(getConversationState()());
	const profileId = $derived(conversationState.profile?.profileId ?? null);
	const capturedEpoch = accountEpoch();
	const selected = new SelectionSet<number>(10);
	const shareActions = new AlbumShareActions();
	const tiles = new RovingFocusState({
		keys: () => (albums ?? []).map(({ albumId }) => albumId),
		orientation: "grid",
		wrap: "rows",
	});

	let albums = $state<MyAlbum[] | null>(null);
	let error = $state<unknown>(null);
	let pendingUnshares = $state(0);
	let pendingShares = $state(0);
	let expirationType = $state<AlbumExpirationType>("INDEFINITE");

	const locked = $derived(pendingUnshares > 0 || pendingShares > 0);

	function isShared(albumId: number): boolean {
		return (
			profileId !== null &&
			albumShares.isSharedWith({ albumId, profileId }) === true
		);
	}

	const firstSelected = $derived(selected.values()[0]);
	const mode = $derived.by(() => {
		if (firstSelected !== undefined && isShared(firstSelected))
			return "unsharing";
		return "sharing";
	});
	const action = $derived.by(() => {
		switch (mode) {
			case "sharing":
				return "share";
			case "unsharing":
				return "unshare";
		}
	});

	function isCompatible(albumId: number): boolean {
		const isAlbumShared = isShared(albumId);
		return (
			firstSelected === undefined ||
			isAlbumShared === (mode === "unsharing")
		);
	}

	function invalidateIfStaleAccount(): boolean {
		if (isAccountEpochCurrent(capturedEpoch)) return false;
		selected.clear();
		albums = null;
		onSelectionChange({ count: 0, action: "share" });
		return true;
	}

	async function load() {
		if (invalidateIfStaleAccount()) return;
		albums = null;
		error = null;
		try {
			const res = await getMyAlbums();
			if (invalidateIfStaleAccount()) return;
			albums = res.albums;
		} catch (err) {
			if (invalidateIfStaleAccount()) return;
			console.error(err);
			error = err;
		}
	}

	void load();

	$effect(() => {
		if (albums === null) return;
		if (invalidateIfStaleAccount()) return;
		void shareActions.load({
			albumIds: albums.map((album) => album.albumId),
		});
	});

	function toggleSelected(albumId: number) {
		if (locked || invalidateIfStaleAccount()) return;
		selected.toggle(albumId);
		onSelectionChange({ count: selected.size, action });
	}

	async function shareBatch({
		albumIds,
		targetProfileId,
		chosenExpiry,
	}: {
		albumIds: number[];
		targetProfileId: number;
		chosenExpiry: AlbumExpirationType;
	}) {
		pendingShares += albumIds.length;
		let allSucceeded = true;
		try {
			for (const albumId of albumIds) {
				try {
					await shareActions.update({
						albumId,
						profileId: targetProfileId,
						shared: true,
						expirationType: chosenExpiry,
					});
				} catch (err) {
					allSucceeded = false;
					console.error(err);
					toast.error(t("common.albumShare.errors.shareFailed"));
					selected.add(albumId);
				}
			}
			if (invalidateIfStaleAccount()) return;
			onSelectionChange({ count: selected.size, action });
			if (allSucceeded) onClose();
		} finally {
			pendingShares = Math.max(0, pendingShares - albumIds.length);
		}
	}

	async function unshare({
		albumId,
		targetProfileId,
	}: {
		albumId: number;
		targetProfileId: number;
	}) {
		pendingUnshares++;
		try {
			await shareActions.update({
				albumId,
				profileId: targetProfileId,
				shared: false,
			});
		} catch (err) {
			console.error(err);
			toast.error(t("common.albumShare.errors.unshareFailed"));
			selected.add(albumId);
			onSelectionChange({ count: selected.size, action });
		} finally {
			pendingUnshares--;
		}
	}

	export function actionLabel(): string {
		if (mode === "unsharing") {
			return t("chat.composer.attachments.actions.stopSharing");
		}
		if (selected.size > 1) {
			return t("chat.composer.attachments.actions.shareAlbumsCount", {
				count: selected.size,
			});
		}
		return t("chat.composer.attachments.actions.shareAlbum");
	}

	export function busy(): boolean {
		return locked;
	}

	export function expiryControl(): AlbumExpiryControl | null {
		if (mode === "unsharing") return null;
		return {
			title: t("chat.composer.attachments.albums.expiry.title"),
			label: t(EXPIRY_LABEL_KEYS[expirationType]),
			selected: expirationType,
			options: ALBUM_EXPIRATION_ORDER.map((value) => ({
				value,
				label: t(EXPIRY_LABEL_KEYS[value]),
			})),
			select: (value: AlbumExpirationType) => {
				if (ALBUM_EXPIRATION_ORDER.includes(value)) {
					expirationType = value;
				}
			},
		};
	}

	export function submitSelection() {
		if (albums === null || profileId === null || locked) return;
		if (invalidateIfStaleAccount()) return;
		const target = profileId;
		const albumById = new Map(
			albums.map((album) => [album.albumId, album]),
		);
		const albumIds = selected.values().filter((albumId) => {
			const album = albumById.get(albumId);
			return (
				album !== undefined &&
				album.isShareable &&
				shareActions.isResolved(albumId)
			);
		});
		if (albumIds.length === 0) {
			selected.clear();
			onSelectionChange({ count: 0, action });
			return;
		}
		const submitted = mode;
		const chosenExpiry = expirationType;
		selected.clear();
		onSelectionChange({ count: 0, action });
		if (submitted === "unsharing") {
			for (const albumId of albumIds) {
				void unshare({ albumId, targetProfileId: target });
			}
			return;
		}
		void shareBatch({ albumIds, targetProfileId: target, chosenExpiry });
	}
</script>

<div class="flex flex-col gap-3">
	{#if error !== null}
		<div class="flex py-8">
			<ApiErrorDisplay
				{error}
				onRetry={() => void load()}
				class="m-auto"
			/>
		</div>
	{:else if albums === null}
		<div class="@container/albums-grid">
			<div
				data-slot="composer-albums-grid"
				class="grid grid-cols-3 gap-2 pb-0.5 [--photo-grid-aspect:3/4] @max-grid3/albums-grid:grid-cols-2"
			>
				{#each Array(3)}
					<Skeleton class="aspect-3/4 w-full rounded-xl" />
				{/each}
			</div>
		</div>
	{:else if albums.length === 0}
		<Empty.Root class="py-6">
			<Empty.Header>
				<Empty.Media variant="icon">
					<FolderOpenIcon weight="fill" />
				</Empty.Media>
				<Empty.Title>
					{t("chat.composer.attachments.albums.empty.title")}
				</Empty.Title>
				<Empty.Description>
					{t("chat.composer.attachments.albums.empty.description")}
				</Empty.Description>
			</Empty.Header>
		</Empty.Root>
	{:else}
		<div class="@container/albums-grid">
			<div
				{@attach tiles.container}
				data-slot="composer-albums-grid"
				data-scroll-intent="y"
				data-vaul-no-drag
				class="grid max-h-[min(48dvh,24rem)] grid-cols-3 gap-2 overflow-y-auto overscroll-contain pb-0.5 [--photo-grid-aspect:3/4] @max-grid3/albums-grid:grid-cols-2"
			>
				{#each albums as album (album.albumId)}
					{@const isSelected = selected.has(album.albumId)}
					{@const isIncompatible = !isCompatible(album.albumId)}
					{@const isSelectable =
						album.isShareable &&
						!isIncompatible &&
						!locked &&
						shareActions.isResolved(album.albumId)}
					<AlbumTile
						{album}
						class="rounded-xl"
						selectionVariant="subtle"
						selected={isSelected}
						shared={isShared(album.albumId)}
						shareLocked={!album.isShareable}
						dimmed={isIncompatible || locked}
						disabled={!isSelectable}
						clickable={isSelectable &&
							(selected.canSelectMore || isSelected)}
						attach={tiles.item(album.albumId)}
						onclick={() => toggleSelected(album.albumId)}
					/>
				{/each}
			</div>
		</div>
	{/if}
	<div role="status" class="sr-only">
		{selected.size === selected.max
			? t("media.grid.a11y.maxSelected", { count: selected.max })
			: ""}
	</div>
</div>
