<script lang="ts">
	import { goto } from "$app/navigation";
	import DotsThreeVerticalIcon from "phosphor-svelte/lib/DotsThreeVerticalIcon";
	import StarIcon from "phosphor-svelte/lib/StarIcon";

	import ApiErrorDisplay from "#lib/components/feedback/ApiErrorDisplay.svelte";
	import DisplayName from "#lib/components/profile/DisplayName.svelte";
	import DistanceFormatted from "#lib/components/profile/DistanceFormatted.svelte";
	import ProfileRightNowIndicator from "#lib/components/profile/ProfileRightNowIndicator.svelte";
	import ProfileStatusIndicator from "#lib/components/profile/ProfileStatusIndicator.svelte";
	import UserAvatar from "#lib/components/profile/UserAvatar.svelte";
	import PagingSentinel from "#lib/components/shared/PagingSentinel.svelte";
	import { Button } from "#lib/components/ui/button/index.ts";
	import Skeleton from "#lib/components/ui/skeleton/skeleton.svelte";
	import { gridState } from "#lib/grid/grid-state.svelte.ts";
	import { t } from "#lib/i18n/index.ts";
	import { isPlainClick } from "#lib/util/plain-click.ts";
	import type {
		GridProfile,
		RenderedGridProfile,
	} from "#lib/grid/grid.ts";
	import EmptyGrid from "./EmptyGrid.svelte";

	let {
		profiles,
		onQuickAction,
	}: {
		profiles: GridProfile[];
		onQuickAction?: (profile: RenderedGridProfile) => void;
	} = $props();

	function openProfile(event: MouseEvent, id: number): void {
		if (!isPlainClick(event)) return;
		event.preventDefault();
		void goto(`/profile/${id}`, { state: { profileOrigin: "browse" } });
	}
</script>

<div data-slot="compact-profile-list" class="flex flex-col gap-1.5">
	{#if profiles.length === 0 && !gridState.loading && gridState.error}
		<div class="flex flex-1 p-4">
			<ApiErrorDisplay
				error={gridState.error}
				onRetry={() => gridState.retry()}
				class="m-auto"
			/>
		</div>
	{:else if profiles.length === 0 && gridState.loading}
		{#each Array.from({ length: 10 })}
			<Skeleton class="h-16 w-full rounded-xl" />
		{/each}
	{:else if profiles.length === 0}
		<EmptyGrid />
	{:else}
		<div
			role="list"
			aria-label={t("shell.navBar.tabs.browse")}
			class="flex flex-col gap-1.5"
		>
			{#each profiles as item (item.id)}
				{#if item.type === "rendered"}
					<div
						role="listitem"
						data-profile-id={item.id}
						class="flex items-center gap-3 rounded-xl border border-border bg-card p-2"
					>
						<a
							href="/profile/{item.id}"
							onclick={(event) => openProfile(event, item.id)}
							class="flex min-w-0 flex-1 items-center gap-3"
						>
							<div
								class="relative size-12 shrink-0 overflow-hidden rounded-lg bg-stone-700"
							>
								<UserAvatar
									mediaHash={item.profilePhotosHashes?.[0] ??
										null}
									size="md"
									class="size-full"
								/>
							</div>
							<div class="flex min-w-0 flex-1 flex-col gap-0.5">
								<div class="flex items-center gap-1.5">
									<ProfileStatusIndicator
										onlineUntil={item.onlineUntil}
										isVisiting={item.isVisiting}
									/>
									<ProfileRightNowIndicator
										status={item.rightNow}
									/>
									<span
										class="truncate text-sm font-semibold"
									>
										<DisplayName name={item.displayName} />
									</span>
									{#if item.age !== null && item.age !== undefined}
										<span
											class="shrink-0 text-xs text-muted-foreground"
										>
											{item.age}
										</span>
									{/if}
									{#if item.isFavorite}
										<StarIcon
											weight="fill"
											class="size-3.5 shrink-0 text-yellow-500"
										/>
									{/if}
								</div>
								{#if item.distance !== null}
									<span class="text-xs text-muted-foreground">
										<DistanceFormatted
											distance={item.distance}
										/>
									</span>
								{/if}
							</div>
						</a>
						{#if onQuickAction}
							<Button
								type="button"
								size="icon-sm"
								variant="ghost"
								aria-label={t("browse.quickActions.menuLabel")}
								onclick={() => onQuickAction(item)}
							>
								<DotsThreeVerticalIcon class="size-4" />
							</Button>
						{/if}
					</div>
				{:else}
					<Skeleton class="h-16 w-full rounded-xl" />
				{/if}
			{/each}
		</div>
	{/if}
	{#if gridState.nextPage !== 0 && gridState.nextPage !== null}
		<PagingSentinel
			paging={gridState.paging}
			class="pointer-events-none h-px w-full"
		/>
	{/if}
</div>
