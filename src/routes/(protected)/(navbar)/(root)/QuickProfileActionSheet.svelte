<script lang="ts">
	import ColumnsIcon from "phosphor-svelte/lib/ColumnsIcon";
	import FolderSimpleIcon from "phosphor-svelte/lib/FolderSimpleIcon";
	import ProhibitIcon from "phosphor-svelte/lib/ProhibitIcon";
	import StarIcon from "phosphor-svelte/lib/StarIcon";

	import { comparisonStore } from "#lib/browse/phase03/comparison.svelte.ts";
	import { quickActionsStore } from "#lib/browse/phase03/quick-actions.svelte.ts";
	import DisplayName from "#lib/components/profile/DisplayName.svelte";
	import * as AlertDialog from "#lib/components/ui/alert-dialog/index.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import { t } from "#lib/i18n/index.ts";
	import type { RenderedGridProfile } from "#lib/grid/grid.ts";

	let {
		open = $bindable(false),
		profile,
		onOpenFolderPicker,
	}: {
		open: boolean;
		profile: RenderedGridProfile | null;
		onOpenFolderPicker: (profile: RenderedGridProfile) => void;
	} = $props();

	let confirmBlockOpen = $state(false);
	let feedback = $state<string | null>(null);

	const busy = $derived(
		profile !== null && quickActionsStore.isBusy(profile.id),
	);
	const inComparison = $derived(
		profile !== null && comparisonStore.has(profile.id),
	);

	async function toggleFavorite(): Promise<void> {
		if (!profile) return;
		feedback = null;
		const res = await quickActionsStore.setFavorite({
			profileId: profile.id,
			favorite: !profile.isFavorite,
		});
		if (res.ok) {
			open = false;
		} else {
			feedback =
				res.code === "busy"
					? t("browse.quickActions.busy")
					: t("browse.quickActions.error");
		}
	}

	function toggleCompare(): void {
		if (!profile) return;
		feedback = null;
		if (comparisonStore.has(profile.id)) {
			comparisonStore.remove(profile.id);
			open = false;
			return;
		}
		const result = comparisonStore.addFromGridProfile(profile);
		if (result === "added") {
			open = false;
		} else if (result === "limit-reached") {
			feedback = t("browse.comparison.limitReached");
		} else {
			feedback = t("browse.comparison.duplicate");
		}
	}

	async function confirmBlock(): Promise<void> {
		if (!profile) return;
		feedback = null;
		confirmBlockOpen = false;
		const res = await quickActionsStore.block({ profileId: profile.id });
		if (res.ok) {
			open = false;
		} else {
			feedback =
				res.code === "busy"
					? t("browse.quickActions.busy")
					: t("browse.quickActions.error");
		}
	}
</script>

<AlertDialog.Root bind:open>
	<AlertDialog.Content class="max-w-xs">
		<AlertDialog.Header>
			<AlertDialog.Title>
				{#if profile}
					<DisplayName name={profile.displayName} />
				{:else}
					{t("browse.quickActions.menuLabel")}
				{/if}
			</AlertDialog.Title>
			{#if feedback}
				<AlertDialog.Description class="text-destructive">
					{feedback}
				</AlertDialog.Description>
			{/if}
		</AlertDialog.Header>
		{#if profile}
			<div class="flex flex-col gap-2">
				<Button
					type="button"
					variant="secondary"
					class="justify-start gap-2"
					disabled={busy}
					onclick={() => void toggleFavorite()}
				>
					<StarIcon
						weight={profile.isFavorite ? "fill" : "regular"}
						class="size-4"
					/>
					{profile.isFavorite
						? t("browse.quickActions.unfavorite")
						: t("browse.quickActions.favorite")}
				</Button>
				<Button
					type="button"
					variant="secondary"
					class="justify-start gap-2"
					disabled={busy}
					onclick={() => {
						open = false;
						onOpenFolderPicker(profile);
					}}
				>
					<FolderSimpleIcon class="size-4" />
					{t("browse.favoriteFolders.addToFolder")}
				</Button>
				<Button
					type="button"
					variant="secondary"
					class="justify-start gap-2"
					disabled={busy}
					onclick={toggleCompare}
				>
					<ColumnsIcon class="size-4" />
					{inComparison
						? t("browse.quickActions.removeFromCompare")
						: t("browse.quickActions.compare")}
				</Button>
				<Button
					type="button"
					variant="destructive"
					class="justify-start gap-2"
					disabled={busy}
					onclick={() => (confirmBlockOpen = true)}
				>
					<ProhibitIcon class="size-4" />
					{t("browse.quickActions.block")}
				</Button>
			</div>
		{/if}
		<AlertDialog.Footer>
			<AlertDialog.Cancel>
				{t("browse.quickActions.cancel")}
			</AlertDialog.Cancel>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>

<AlertDialog.Root bind:open={confirmBlockOpen}>
	<AlertDialog.Content class="max-w-xs">
		<AlertDialog.Header>
			<AlertDialog.Title>
				{t("browse.quickActions.blockTitle")}
			</AlertDialog.Title>
			<AlertDialog.Description>
				{t("browse.quickActions.blockDescription")}
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel>
				{t("browse.quickActions.cancel")}
			</AlertDialog.Cancel>
			<AlertDialog.Action onclick={() => void confirmBlock()}>
				{t("browse.quickActions.confirmBlock")}
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
