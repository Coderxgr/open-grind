<script lang="ts">
	import { onDestroy } from "svelte";
	import { toast } from "svelte-sonner";

	import {
		accountEpoch,
		isAccountEpochCurrent,
	} from "#lib/api/account-caches.ts";
	import { showErrorToast } from "#lib/api/error-toast.ts";
	import {
		getAlbumShares,
		unshareAlbum,
		unshareAlbumAll,
	} from "#lib/api/messaging/albums.ts";
	import { getProfiles } from "#lib/api/users/profiles.ts";
	import { albumShares } from "#lib/chat/album-shares.svelte.ts";
	import ApiErrorDisplay from "#lib/components/feedback/ApiErrorDisplay.svelte";
	import UserAvatar from "#lib/components/profile/UserAvatar.svelte";
	import * as AlertDialog from "#lib/components/ui/alert-dialog/index.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import { Skeleton } from "#lib/components/ui/skeleton/index.ts";
	import { formatInteger } from "#lib/i18n/format.ts";
	import { t } from "#lib/i18n/index.ts";
	import { Generation } from "#lib/util/generation.ts";
	import { observeIntersection } from "#lib/util/observe-intersection.ts";

	let {
		albumId,
		onSharedCountChange,
		onLoadStateChange,
	}: {
		albumId: number;
		onSharedCountChange?: (count: number) => void;
		onLoadStateChange?: (state: "loading" | "ready" | "error") => void;
	} = $props();

	type ShareRow = {
		profileId: number;
		name: string | null;
		mediaHash: string | null;
	};

	const PAGE_SIZE = 60;
	const generation = new Generation();
	const capturedEpoch = accountEpoch();

	let sharedIds = $state<number[] | null>(null);
	let shares = $state<ShareRow[]>([]);
	let error = $state<unknown>(null);
	let loadingMore = $state(false);
	let moreError = $state(false);
	let revokingId = $state<number | null>(null);
	let pendingUnshare = $state<ShareRow | null>(null);
	let unshareAllOpen = $state(false);
	let unsharingAll = $state(false);
	let destroyed = false;

	const remaining = $derived((sharedIds?.length ?? 0) - shares.length);
	const busy = $derived(revokingId !== null || unsharingAll);

	onDestroy(() => {
		destroyed = true;
		generation.next();
	});

	function isCurrent(gen: number): boolean {
		return (
			!destroyed &&
			!generation.isStale(gen) &&
			isAccountEpochCurrent(capturedEpoch)
		);
	}

	function displayNameFor(row: ShareRow): string {
		return row.name?.trim() || t("common.profileList.unavailable");
	}

	async function resolvePage(ids: number[]): Promise<ShareRow[]> {
		const profiles = await getProfiles(ids);
		const byId = new Map(profiles.map((p) => [p.profileId, p]));
		return ids.map((profileId) => {
			const profile = byId.get(profileId);
			return {
				profileId,
				name: profile?.displayName ?? null,
				mediaHash: profile?.medias?.[0]?.mediaHash ?? null,
			};
		});
	}

	async function load(id: number): Promise<void> {
		const gen = generation.next();
		sharedIds = null;
		shares = [];
		error = null;
		moreError = false;
		onLoadStateChange?.("loading");
		try {
			const { profileIds } = await getAlbumShares(id);
			if (!isCurrent(gen)) return;
			const uniqueIds = [...new Set(profileIds)];
			sharedIds = uniqueIds;
			albumShares.record({ albumId: id, profileIds: uniqueIds });
			onSharedCountChange?.(uniqueIds.length);
			onLoadStateChange?.("ready");
			if (uniqueIds.length > 0) {
				const resolved = await resolvePage(
					uniqueIds.slice(0, PAGE_SIZE),
				);
				if (!isCurrent(gen)) return;
				shares = resolved;
			}
		} catch (err) {
			if (!isCurrent(gen)) return;
			console.error(err);
			error = err;
			onLoadStateChange?.("error");
		}
	}

	async function loadMore(): Promise<void> {
		if (
			sharedIds === null ||
			loadingMore ||
			moreError ||
			remaining <= 0 ||
			busy
		) {
			return;
		}
		const gen = generation.current;
		loadingMore = true;
		try {
			const nextIds = sharedIds.slice(
				shares.length,
				shares.length + PAGE_SIZE,
			);
			const resolved = await resolvePage(nextIds);
			if (!isCurrent(gen)) return;
			shares = [...shares, ...resolved];
			moreError = false;
		} catch (err) {
			if (!isCurrent(gen)) return;
			console.error(err);
			moreError = true;
			showErrorToast({
				label: t("media.albums.sharedWith.errors.loadMoreFailed"),
				error: err,
			});
		} finally {
			if (isCurrent(gen)) loadingMore = false;
		}
	}

	$effect(() => {
		void load(albumId);
	});

	async function confirmRevoke(): Promise<void> {
		const target = pendingUnshare;
		if (target === null || busy) return;
		const { profileId } = target;
		const gen = generation.current;
		revokingId = profileId;
		try {
			await unshareAlbum({ albumId, profileIds: [profileId] });
			if (!isCurrent(gen)) return;
			shares = shares.filter((row) => row.profileId !== profileId);
			sharedIds = sharedIds?.filter((id) => id !== profileId) ?? [];
			albumShares.set({ albumId, profileId, shared: false });
			onSharedCountChange?.(sharedIds.length);
			pendingUnshare = null;
			toast.success(t("media.albums.sharedWith.unshareSuccess"));
		} catch (err) {
			if (!isCurrent(gen)) return;
			console.error(err);
			showErrorToast({
				label: t("media.albums.sharedWith.errors.unshareFailed"),
				error: err,
			});
		} finally {
			if (isCurrent(gen)) revokingId = null;
		}
	}

	async function confirmUnshareAll(): Promise<void> {
		const ids = sharedIds;
		if (ids === null || ids.length === 0 || busy) return;
		const gen = generation.current;
		unsharingAll = true;
		try {
			const result = await unshareAlbumAll({ albumId, profileIds: ids });
			if (!isCurrent(gen)) return;
			for (const profileId of result.succeeded) {
				albumShares.set({ albumId, profileId, shared: false });
			}
			unshareAllOpen = false;
			if (result.failed.length === 0) {
				sharedIds = [];
				shares = [];
				onSharedCountChange?.(0);
				toast.success(t("media.albums.sharedWith.unshareAllSuccess"));
			} else {
				toast.error(
					t("media.albums.sharedWith.unshareAllPartial", {
						succeeded: formatInteger(result.succeeded.length),
						failed: formatInteger(result.failed.length),
						remaining: formatInteger(result.remaining.length),
					}),
				);
				await load(albumId);
			}
		} catch (err) {
			if (!isCurrent(gen)) return;
			console.error(err);
			unshareAllOpen = false;
			showErrorToast({
				label: t("media.albums.sharedWith.errors.unshareFailed"),
				error: err,
			});
			await load(albumId);
		} finally {
			if (isCurrent(gen)) unsharingAll = false;
		}
	}

	export function reload(): Promise<void> {
		return load(albumId);
	}
</script>

<section
	id="album-shares"
	data-slot="album-shares-section"
	class="flex scroll-mt-24 flex-col gap-2"
	aria-label={t("media.albums.sharedWith.title")}
>
	<div class="flex min-h-8 items-center justify-between gap-2">
		<h2
			class="text-xs font-semibold tracking-wider text-muted-foreground uppercase"
		>
			{#if sharedIds !== null}
				{t("media.albums.sharedWith.sectionHeading", {
					total: formatInteger(sharedIds.length),
				})}
			{:else}
				{t("media.albums.sharedWith.sectionHeadingPlain")}
			{/if}
		</h2>
		{#if error === null && sharedIds !== null && sharedIds.length > 0}
			<button
				type="button"
				data-slot="album-unshare-all"
				class="min-h-8 shrink-0 px-1 text-sm font-semibold text-destructive transition-opacity hover:opacity-80 disabled:opacity-50"
				disabled={busy}
				onclick={() => (unshareAllOpen = true)}
			>
				{t("media.albums.sharedWith.unshareAll")}
			</button>
		{/if}
	</div>

	{#if error !== null}
		<ApiErrorDisplay
			{error}
			onRetry={() => void load(albumId)}
			class="my-2"
		/>
	{:else if sharedIds === null}
		<div class="flex flex-col divide-y divide-border/60">
			{#each Array(3)}
				<div class="flex items-center gap-3 py-3">
					<Skeleton class="size-11 shrink-0 rounded-full" />
					<Skeleton class="h-4 flex-1 rounded-md" />
					<Skeleton class="h-9 w-22 shrink-0 rounded-full" />
				</div>
			{/each}
		</div>
	{:else if sharedIds.length === 0}
		<p class="py-3 text-sm text-muted-foreground">
			{t("media.albums.sharedWith.empty.description")}
		</p>
	{:else}
		<ul class="flex flex-col divide-y divide-border/60">
			{#each shares as share (share.profileId)}
				{@const label = displayNameFor(share)}
				<li
					data-slot="album-share-row"
					class="flex items-center gap-3 py-3"
				>
					<UserAvatar
						mediaHash={share.mediaHash}
						class="size-11 shrink-0 overflow-hidden rounded-full"
					/>
					<span class="min-w-0 flex-1 truncate text-sm font-semibold">
						{label}
					</span>
					<Button
						type="button"
						variant="outline"
						size="sm"
						class="min-h-9 shrink-0 rounded-full px-4"
						disabled={busy}
						aria-label={t("media.albums.sharedWith.unshareWith", {
							name: label,
						})}
						onclick={() => (pendingUnshare = share)}
					>
						{t("media.albums.sharedWith.unshare")}
					</Button>
				</li>
			{/each}
			{#if loadingMore}
				{#each Array(Math.min(remaining, 3))}
					<li class="flex items-center gap-3 py-3" aria-hidden="true">
						<Skeleton class="size-11 shrink-0 rounded-full" />
						<Skeleton class="h-4 flex-1 rounded-md" />
						<Skeleton class="h-9 w-22 shrink-0 rounded-full" />
					</li>
				{/each}
			{/if}
		</ul>
		{#if remaining > 0 && !loadingMore}
			{#if moreError}
				<Button
					type="button"
					variant="outline"
					class="w-full"
					disabled={busy}
					onclick={() => {
						moreError = false;
						void loadMore();
					}}
				>
					{t("media.albums.sharedWith.tryAgain")}
				</Button>
			{:else}
				<div
					class="h-0"
					use:observeIntersection={{
						handle: () => void loadMore(),
						rootMargin: "400px",
					}}
				></div>
			{/if}
		{/if}
	{/if}
</section>

<AlertDialog.Root
	bind:open={
		() => pendingUnshare !== null,
		(open) => {
			if (!open && revokingId === null) pendingUnshare = null;
		}
	}
>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>
				{t("media.albums.sharedWith.unshareConfirm.title", {
					name: pendingUnshare ? displayNameFor(pendingUnshare) : "",
				})}
			</AlertDialog.Title>
			<AlertDialog.Description>
				{t("media.albums.sharedWith.unshareConfirm.description")}
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel disabled={revokingId !== null}>
				{t("common.actions.cancel")}
			</AlertDialog.Cancel>
			<AlertDialog.Action
				variant="destructive"
				disabled={revokingId !== null}
				onclick={(event) => {
					event.preventDefault();
					void confirmRevoke();
				}}
			>
				{t("media.albums.sharedWith.unshare")}
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>

<AlertDialog.Root
	bind:open={
		() => unshareAllOpen,
		(open) => {
			if (!open && !unsharingAll) unshareAllOpen = false;
		}
	}
>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>
				{t("media.albums.sharedWith.unshareAllConfirm.title")}
			</AlertDialog.Title>
			<AlertDialog.Description>
				{t("media.albums.sharedWith.unshareAllConfirm.description", {
					count: sharedIds?.length ?? 0,
				})}
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel disabled={unsharingAll}>
				{t("common.actions.cancel")}
			</AlertDialog.Cancel>
			<AlertDialog.Action
				variant="destructive"
				disabled={unsharingAll}
				onclick={(event) => {
					event.preventDefault();
					void confirmUnshareAll();
				}}
			>
				{t("media.albums.sharedWith.unshareAll")}
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
