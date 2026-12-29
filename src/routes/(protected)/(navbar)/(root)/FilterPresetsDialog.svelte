<script lang="ts">
	import CopyIcon from "phosphor-svelte/lib/CopyIcon";
	import PencilSimpleIcon from "phosphor-svelte/lib/PencilSimpleIcon";
	import TrashIcon from "phosphor-svelte/lib/TrashIcon";

	import { filterPresetsStore } from "#lib/browse/phase03/filter-presets.svelte.ts";
	import * as AlertDialog from "#lib/components/ui/alert-dialog/index.ts";
	import { Badge } from "#lib/components/ui/badge/index.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import { Input } from "#lib/components/ui/input/index.ts";
	import { gridState } from "#lib/grid/grid-state.svelte.ts";
	import { t } from "#lib/i18n/index.ts";

	let { open = $bindable(false) }: { open: boolean } = $props();

	let newName = $state("");
	let renameId = $state<string | null>(null);
	let renameText = $state("");
	let overwriteId = $state<string | null>(null);
	let deleteId = $state<string | null>(null);

	async function saveCurrent(): Promise<void> {
		const created = await filterPresetsStore.createPreset({
			name: newName,
			filters: gridState.filters.snapshot(),
		});
		if (created) newName = "";
	}

	function apply(id: string): void {
		const ok = filterPresetsStore.applyPreset(id, (filters) => {
			gridState.filters.set(filters);
		});
		if (ok) open = false;
	}

	async function confirmRename(): Promise<void> {
		if (!renameId) return;
		const ok = await filterPresetsStore.updatePreset({
			id: renameId,
			name: renameText,
		});
		if (ok) {
			renameId = null;
			renameText = "";
		}
	}

	async function confirmOverwrite(): Promise<void> {
		if (!overwriteId) return;
		await filterPresetsStore.updatePreset({
			id: overwriteId,
			filters: gridState.filters.snapshot(),
		});
		overwriteId = null;
	}

	async function confirmDelete(): Promise<void> {
		if (!deleteId) return;
		await filterPresetsStore.deletePreset(deleteId);
		deleteId = null;
	}

	function resetDefaults(): void {
		filterPresetsStore.clearActiveAssociation();
		gridState.filters.resetFilters();
		open = false;
	}
</script>

<AlertDialog.Root bind:open>
	<AlertDialog.Content class="max-w-md">
		<AlertDialog.Header>
			<AlertDialog.Title>{t("browse.presets.title")}</AlertDialog.Title>
			<AlertDialog.Description>
				{t("browse.presets.description")}
			</AlertDialog.Description>
		</AlertDialog.Header>

		<div class="flex flex-col gap-3">
			<div class="flex gap-2">
				<Input
					bind:value={newName}
					placeholder={t("browse.presets.namePlaceholder")}
					aria-label={t("browse.presets.nameLabel")}
				/>
				<Button type="button" onclick={() => void saveCurrent()}>
					{t("browse.presets.create")}
				</Button>
			</div>

			{#if filterPresetsStore.presets.length === 0}
				<p class="py-4 text-center text-sm text-muted-foreground">
					{t("browse.presets.empty")}
				</p>
			{:else}
				<div class="flex max-h-64 flex-col gap-2 overflow-y-auto">
					{#each filterPresetsStore.presets as preset (preset.id)}
						<div
							class="flex flex-col gap-2 rounded-xl border border-border bg-card p-2.5"
						>
							{#if renameId === preset.id}
								<div class="flex gap-2">
									<Input
										bind:value={renameText}
										class="h-8 flex-1"
									/>
									<Button
										type="button"
										size="sm"
										onclick={() => void confirmRename()}
									>
										{t("browse.presets.save")}
									</Button>
								</div>
							{:else}
								<div class="flex items-center gap-2">
									<span
										class="min-w-0 flex-1 truncate text-sm font-medium"
									>
										{preset.name}
									</span>
									{#if filterPresetsStore.activePresetId === preset.id}
										<Badge variant="secondary">
											{t("browse.presets.active")}
										</Badge>
									{/if}
								</div>
								<div class="flex flex-wrap gap-1.5">
									<Button
										type="button"
										size="sm"
										onclick={() => apply(preset.id)}
									>
										{t("browse.presets.apply")}
									</Button>
									<Button
										type="button"
										size="sm"
										variant="secondary"
										onclick={() =>
											(overwriteId = preset.id)}
									>
										{t("browse.presets.update")}
									</Button>
									<Button
										type="button"
										size="icon-sm"
										variant="ghost"
										aria-label={t(
											"browse.presets.duplicate",
										)}
										onclick={() =>
											void filterPresetsStore.duplicatePreset(
												preset.id,
											)}
									>
										<CopyIcon class="size-4" />
									</Button>
									<Button
										type="button"
										size="icon-sm"
										variant="ghost"
										aria-label={t("browse.presets.rename")}
										onclick={() => {
											renameId = preset.id;
											renameText = preset.name;
										}}
									>
										<PencilSimpleIcon class="size-4" />
									</Button>
									<Button
										type="button"
										size="icon-sm"
										variant="ghost"
										aria-label={t("browse.presets.delete")}
										onclick={() => (deleteId = preset.id)}
									>
										<TrashIcon class="size-4" />
									</Button>
								</div>
							{/if}
						</div>
					{/each}
				</div>
			{/if}

			<Button
				type="button"
				variant="outline"
				class="w-full"
				onclick={resetDefaults}
			>
				{t("browse.presets.resetDefaults")}
			</Button>
		</div>

		<AlertDialog.Footer>
			<AlertDialog.Cancel>{t("browse.presets.cancel")}</AlertDialog.Cancel>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>

<AlertDialog.Root
	bind:open={
		() => overwriteId !== null,
		(v) => {
			if (!v) overwriteId = null;
		}
	}
>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>
				{t("browse.presets.overwriteTitle")}
			</AlertDialog.Title>
			<AlertDialog.Description>
				{t("browse.presets.overwriteDescription")}
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel>{t("browse.presets.cancel")}</AlertDialog.Cancel>
			<AlertDialog.Action onclick={() => void confirmOverwrite()}>
				{t("browse.presets.update")}
			</AlertDialog.Action>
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
				{t("browse.presets.deleteTitle")}
			</AlertDialog.Title>
			<AlertDialog.Description>
				{t("browse.presets.deleteDescription")}
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel>{t("browse.presets.cancel")}</AlertDialog.Cancel>
			<AlertDialog.Action onclick={() => void confirmDelete()}>
				{t("browse.presets.delete")}
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
