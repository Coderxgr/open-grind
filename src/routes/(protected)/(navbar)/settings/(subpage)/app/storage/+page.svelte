<script lang="ts">
	import CaretRightIcon from "phosphor-svelte/lib/CaretRightIcon";
	import { onMount } from "svelte";

	import * as AlertDialog from "#lib/components/ui/alert-dialog/index.ts";
	import { Badge } from "#lib/components/ui/badge/index.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import * as Item from "#lib/components/ui/item/index.ts";
	import { t } from "#lib/i18n/index.ts";
	import { storageManagerStore } from "#lib/phase05/storage-store.svelte.ts";
	import {
		type DisposableCacheCategory,
		formatBytes,
	} from "#lib/phase05/storage.ts";

	let confirmCategory = $state<DisposableCacheCategory | null>(null);
	let statusMessage = $state<string | null>(null);

	const overview = $derived(storageManagerStore.overview);
	const device = $derived(storageManagerStore.device);
	const clearing = $derived(storageManagerStore.clearing);

	async function performClear(): Promise<void> {
		const category = confirmCategory;
		confirmCategory = null;
		if (!category) return;
		statusMessage = null;
		const res = await storageManagerStore.clearCategory(category);
		const hasSkipsOrFailures =
			res.skippedActive > 0 || res.skippedSymlinks > 0 || res.failed > 0;
		statusMessage = hasSkipsOrFailures
			? t("settings.storageManager.cleanedDetailed", {
					files: String(res.filesRemoved),
					bytes: formatBytes(res.bytesFreed),
					active: String(res.skippedActive),
					symlinks: String(res.skippedSymlinks),
					failed: String(res.failed),
				})
			: t("settings.storageManager.cleaned", {
					files: String(res.filesRemoved),
					bytes: formatBytes(res.bytesFreed),
				});
	}

	onMount(() => {
		void storageManagerStore.refresh();
	});
</script>

<div class="flex flex-col gap-4">
	<div class="rounded-2xl border border-border bg-card p-4">
		<div class="flex items-start justify-between gap-2">
			<div>
				<p class="text-sm font-semibold">
					{t("settings.storageManager.deviceStorage")}
				</p>
				<p class="text-xs text-muted-foreground">
					{t("settings.storageManager.description")}
				</p>
			</div>
			<Button
				type="button"
				size="sm"
				variant="outline"
				disabled={clearing}
				onclick={() => void storageManagerStore.refresh({ force: true })}
			>
				{t("settings.storageManager.refresh")}
			</Button>
		</div>

		{#if device.supported && device.totalBytes !== undefined}
			<div class="mt-3 grid grid-cols-3 gap-2 text-xs">
				<div class="rounded-xl border border-border p-2">
					<p class="text-muted-foreground">
						{t("settings.storageManager.used")}
					</p>
					<p class="font-semibold">
						{formatBytes(device.usedBytes ?? 0)}
					</p>
				</div>
				<div class="rounded-xl border border-border p-2">
					<p class="text-muted-foreground">
						{t("settings.storageManager.available")}
					</p>
					<p class="font-semibold">
						{formatBytes(device.availableBytes ?? 0)}
					</p>
				</div>
				<div class="rounded-xl border border-border p-2">
					<p class="text-muted-foreground">
						{t("settings.storageManager.total")}
					</p>
					<p class="font-semibold">{formatBytes(device.totalBytes)}</p>
				</div>
			</div>
		{:else if storageManagerStore.hasLoaded}
			<p class="mt-3 text-xs text-muted-foreground">
				{t("settings.storageManager.unavailable")}
			</p>
		{:else}
			<div class="mt-3 grid grid-cols-3 gap-2 text-xs" aria-hidden="true">
				<div class="h-12 rounded-xl border border-border bg-muted/40"></div>
				<div class="h-12 rounded-xl border border-border bg-muted/40"></div>
				<div class="h-12 rounded-xl border border-border bg-muted/40"></div>
			</div>
		{/if}
	</div>

	{#if statusMessage}
		<p role="status" class="rounded-xl border border-border bg-card p-3 text-xs">
			{statusMessage}
		</p>
	{/if}

	{#if overview}
		<div class="flex flex-col gap-2 rounded-2xl border border-border bg-card p-4">
			<div class="flex items-center justify-between gap-2">
				<div>
					<p class="text-sm font-medium">
						{t("settings.storageManager.appCache")}
					</p>
					<p class="text-xs text-muted-foreground">
						{formatBytes(overview.appCache.bytes)}
					</p>
				</div>
				<div class="flex items-center gap-2">
					{#if overview.appCache.partial}
						<Badge variant="secondary">
							{t("settings.storageManager.partialScan")}
						</Badge>
					{/if}
					<Button
						type="button"
						size="sm"
						variant="secondary"
						disabled={clearing}
						onclick={() => (confirmCategory = "app-cache")}
					>
						{t("settings.storageManager.clearCache")}
					</Button>
				</div>
			</div>

			<div class="flex items-center justify-between gap-2 border-t border-border pt-2">
				<div>
					<p class="text-sm font-medium">
						{t("settings.storageManager.tempFiles")}
					</p>
					<p class="text-xs text-muted-foreground">
						{formatBytes(overview.tempFiles.bytes)}
					</p>
				</div>
				<Button
					type="button"
					size="sm"
					variant="secondary"
					disabled={clearing}
					onclick={() => (confirmCategory = "temp-files")}
				>
					{t("settings.storageManager.clearTemp")}
				</Button>
			</div>

			<div class="flex items-center justify-between gap-2 border-t border-border pt-2">
				<div>
					<p class="text-sm font-medium">
						{t("settings.storageManager.appData")}
					</p>
					<p class="text-xs text-muted-foreground">
						{formatBytes(overview.appData.bytes)}
					</p>
				</div>
			</div>
		</div>
	{/if}

	<div class="flex flex-col gap-2">
		<Item.Root>
			{#snippet child({ props })}
				<a href="/settings/app/downloads" {...props}>
					<Item.Content>
						<Item.Title>
							{t("settings.storageManager.manageDownloads")}
						</Item.Title>
					</Item.Content>
					<Item.Actions>
						<CaretRightIcon class="size-4 text-muted-foreground" />
					</Item.Actions>
				</a>
			{/snippet}
		</Item.Root>
		<Item.Root>
			{#snippet child({ props })}
				<a href="/settings/app/backup" {...props}>
					<Item.Content>
						<Item.Title>
							{t("settings.storageManager.manageBackups")}
						</Item.Title>
					</Item.Content>
					<Item.Actions>
						<CaretRightIcon class="size-4 text-muted-foreground" />
					</Item.Actions>
				</a>
			{/snippet}
		</Item.Root>
		<Item.Root>
			{#snippet child({ props })}
				<a href="/settings/app/network" {...props}>
					<Item.Content>
						<Item.Title>
							{t("settings.storageManager.networkStatus")}
						</Item.Title>
					</Item.Content>
					<Item.Actions>
						<CaretRightIcon class="size-4 text-muted-foreground" />
					</Item.Actions>
				</a>
			{/snippet}
		</Item.Root>
		<Item.Root>
			{#snippet child({ props })}
				<a href="/settings/app/custom-update" {...props}>
					<Item.Content>
						<Item.Title>
							{t("settings.storageManager.manageUpdates")}
						</Item.Title>
					</Item.Content>
					<Item.Actions>
						<CaretRightIcon class="size-4 text-muted-foreground" />
					</Item.Actions>
				</a>
			{/snippet}
		</Item.Root>
	</div>
</div>

<AlertDialog.Root
	bind:open={
		() => confirmCategory !== null,
		(v) => {
			if (!v) confirmCategory = null;
		}
	}
>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>
				{t("settings.storageManager.clearConfirmTitle")}
			</AlertDialog.Title>
			<AlertDialog.Description>
				{t("settings.storageManager.clearConfirmDescription")}
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel>
				{t("settings.storageManager.cancel")}
			</AlertDialog.Cancel>
			<AlertDialog.Action onclick={() => void performClear()}>
				{t("settings.storageManager.clearCache")}
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
