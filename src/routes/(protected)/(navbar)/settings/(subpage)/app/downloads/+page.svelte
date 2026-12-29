<script lang="ts">
	import { page } from "$app/state";
	import ArrowClockwiseIcon from "phosphor-svelte/lib/ArrowClockwiseIcon";
	import ArrowSquareOutIcon from "phosphor-svelte/lib/ArrowSquareOutIcon";
	import TrashIcon from "phosphor-svelte/lib/TrashIcon";
	import XIcon from "phosphor-svelte/lib/XIcon";
	import { onMount } from "svelte";
	import { toast } from "svelte-sonner";

	import * as AlertDialog from "#lib/components/ui/alert-dialog/index.ts";
	import { Badge } from "#lib/components/ui/badge/index.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import { formatBytesCompact } from "#lib/downloads/album-download-helpers.ts";
	import {
		albumDownloadsStore,
		type DownloadItem,
		downloadPrefs,
	} from "#lib/downloads/album-downloads.svelte.ts";
	import {
		errorReasonI18nKey,
		formatEtaCompact,
		formatSpeedCompact,
	} from "#lib/downloads/download-error-labels.ts";
	import { t } from "#lib/i18n/index.ts";
	import DownloadSettingsCard from "./DownloadSettingsCard.svelte";
	import DownloadThumbnail from "./DownloadThumbnail.svelte";

	type Filter = "all" | "active" | "queued" | "completed" | "failed";

	let filter = $state<Filter>("all");
	let deleteTarget = $state<DownloadItem | null>(null);
	let clearHistoryOpen = $state(false);
	let deleteBusy = $state(false);

	onMount(() => {
		downloadPrefs.load();
		const profileId = page.data.ourProfileId;
		if (profileId !== null && profileId !== undefined) {
			void albumDownloadsStore.load(String(profileId));
		}
	});

	const tabs: readonly { id: Filter; label: string }[] = $derived([
		{ id: "all", label: t("settings.downloadManager.all") },
		{ id: "active", label: t("settings.downloadManager.active") },
		{ id: "queued", label: t("settings.downloadManager.queued") },
		{ id: "completed", label: t("settings.downloadManager.completed") },
		{ id: "failed", label: t("settings.downloadManager.failed") },
	]);

	const activeItems = $derived(
		albumDownloadsStore.items.filter((i) =>
			albumDownloadsStore.isActive(i.state),
		),
	);
	const queuedItems = $derived(
		albumDownloadsStore.items.filter((i) => i.state === "QUEUED"),
	);
	const completedItems = $derived(
		albumDownloadsStore.items.filter((i) => i.state === "COMPLETED"),
	);
	const failedItems = $derived(
		albumDownloadsStore.items.filter(
			(i) => i.state === "FAILED" || i.state === "PAUSED",
		),
	);

	const showActive = $derived(
		(filter === "all" || filter === "active") && activeItems.length > 0,
	);
	const showQueued = $derived(
		(filter === "all" || filter === "queued") && queuedItems.length > 0,
	);
	const showCompleted = $derived(
		(filter === "all" || filter === "completed") &&
			completedItems.length > 0,
	);
	const showFailed = $derived(
		(filter === "all" || filter === "failed") && failedItems.length > 0,
	);
	const isEmpty = $derived(
		!showActive && !showQueued && !showCompleted && !showFailed,
	);

	function errorLabel(item: DownloadItem): string {
		const code =
			item.state === "PAUSED" ? "interrupted" : item.errorReason;
		return t(errorReasonI18nKey(code));
	}

	function progressPercent(item: DownloadItem): number | null {
		if (!item.totalBytes || item.totalBytes <= 0) return null;
		return Math.min(
			100,
			Math.round((item.downloadedBytes / item.totalBytes) * 100),
		);
	}

	function activeBadgeLabel(item: DownloadItem): string {
		if (item.state === "CONNECTING") {
			return t("settings.downloadManager.connecting");
		}
		if (item.state === "FINALIZING" || item.state === "VERIFYING") {
			return t("settings.downloadManager.finalizing");
		}
		if (item.state === "RETRY_WAIT") {
			return t("settings.downloadManager.retrying");
		}
		const pct = progressPercent(item);
		return pct !== null
			? `${pct}%`
			: t("settings.downloadManager.downloading");
	}

	function isIndeterminate(item: DownloadItem): boolean {
		return (
			item.state === "CONNECTING" ||
			item.state === "FINALIZING" ||
			item.state === "VERIFYING" ||
			item.state === "RETRY_WAIT" ||
			progressPercent(item) === null
		);
	}

	async function openFile(item: DownloadItem): Promise<void> {
		const ok = await albumDownloadsStore.openCompleted(item.id);
		if (!ok) toast.error(t("settings.downloadManager.openFailed"));
	}

	function retryItem(item: DownloadItem): void {
		const ok = albumDownloadsStore.retry(item.id);
		if (!ok) toast.error(t("settings.downloadManager.reopenAlbumToRetry"));
	}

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

<div class="flex flex-col gap-4 pb-nav-clear">
	<div class="flex gap-1.5 overflow-x-auto pb-1">
		{#each tabs as tab (tab.id)}
			<Button
				type="button"
				size="sm"
				class="shrink-0"
				variant={filter === tab.id ? "default" : "secondary"}
				onclick={() => (filter = tab.id)}
			>
				{tab.label}
			</Button>
		{/each}
	</div>

	{#if isEmpty}
		<div class="rounded-2xl border border-dashed border-border bg-card p-6 text-center text-sm text-muted-foreground">
			{t("settings.downloadManager.empty")}
		</div>
	{:else}
		{#if showActive}
			<section class="flex flex-col gap-2">
				<p class="px-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
					{t("settings.downloadManager.active")}
				</p>
				{#each activeItems as item (item.id)}
					{@const pct = progressPercent(item)}
					{@const indeterminate = isIndeterminate(item)}
					{@const meta = albumDownloadsStore.liveMeta[item.id]}
					{@const speed = formatSpeedCompact(meta?.bytesPerSecond)}
					{@const eta = formatEtaCompact(meta?.etaSeconds)}
					<div class="flex flex-col gap-2 rounded-2xl border border-border bg-card p-4">
						<div class="flex items-center justify-between gap-2">
							<p class="min-w-0 truncate text-sm font-medium">
								{item.displayName}
							</p>
							<Badge variant="secondary" class="shrink-0">
								{activeBadgeLabel(item)}
							</Badge>
						</div>
						<div class="h-1.5 w-full overflow-hidden rounded-full bg-muted">
							{#if indeterminate}
								<div class="h-full w-2/5 animate-pulse rounded-full bg-primary"></div>
							{:else}
								<div
									class="h-full bg-primary transition-all"
									style:width="{pct}%"
								></div>
							{/if}
						</div>
						<div class="flex items-center justify-between gap-2 text-xs text-muted-foreground">
							<span class="truncate">
								{#if item.state === "CONNECTING"}
									{t("settings.downloadManager.connecting")}
								{:else if item.state === "FINALIZING" || item.state === "VERIFYING"}
									{formatBytesCompact(item.downloadedBytes)} · {t("settings.downloadManager.finalizing")}
								{:else}
									{formatBytesCompact(item.downloadedBytes)}
									{#if item.totalBytes}
										/ {formatBytesCompact(item.totalBytes)}
									{/if}
									{#if speed}
										· {speed}
									{/if}
									{#if eta}
										· {t("settings.downloadManager.remainingEta", { eta })}
									{/if}
								{/if}
							</span>
							<Button
								type="button"
								size="sm"
								variant="ghost"
								class="h-7 shrink-0 gap-1 px-2 text-xs"
								onclick={() =>
									albumDownloadsStore.cancel(item.id)}
							>
								<XIcon class="size-3.5" />
								{t("settings.downloadManager.cancel")}
							</Button>
						</div>
					</div>
				{/each}
			</section>
		{/if}

		{#if showQueued}
			<section class="flex flex-col gap-2">
				<p class="px-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
					{t("settings.downloadManager.queued")}
				</p>
				{#each queuedItems as item (item.id)}
					<div class="flex items-center justify-between gap-2 rounded-2xl border border-border bg-card p-4">
						<div class="min-w-0">
							<p class="truncate text-sm font-medium">
								{item.displayName}
							</p>
							<p class="text-xs text-muted-foreground">
								{t("settings.downloadManager.queued")}
							</p>
						</div>
						<Button
							type="button"
							size="sm"
							variant="ghost"
							class="shrink-0 gap-1"
							onclick={() => albumDownloadsStore.cancel(item.id)}
						>
							<XIcon class="size-3.5" />
							{t("settings.downloadManager.cancel")}
						</Button>
					</div>
				{/each}
			</section>
		{/if}

		{#if showCompleted}
			<section class="flex flex-col gap-2">
				<p class="px-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
					{t("settings.downloadManager.completed")}
				</p>
				{#each completedItems as item (item.id)}
					<div class="flex flex-col gap-2 rounded-2xl border border-border bg-card p-4">
						<div class="flex items-center gap-3">
							<DownloadThumbnail {item} />
							<div class="min-w-0 flex-1">
								<p class="truncate text-sm font-medium">
									{item.displayName}
								</p>
								<p class="text-xs text-muted-foreground">
									{formatBytesCompact(item.downloadedBytes)}
									{#if item.completedAt}
										· {t("settings.downloadManager.completedAt", {
											time: new Date(
												item.completedAt,
											).toLocaleString(),
										})}
									{/if}
								</p>
								{#if item.destinationKind === "custom" && item.destinationLabel}
									<p class="truncate text-xs text-muted-foreground">
										{item.destinationLabel}
									</p>
								{/if}
							</div>
						</div>
						<div class="flex flex-wrap gap-2">
							<Button
								type="button"
								size="sm"
								variant="secondary"
								class="gap-1.5"
								onclick={() => void openFile(item)}
							>
								<ArrowSquareOutIcon class="size-4" />
								{t("settings.downloadManager.open")}
							</Button>
							<Button
								type="button"
								size="sm"
								variant="ghost"
								class="gap-1.5 text-destructive"
								onclick={() => (deleteTarget = item)}
							>
								<TrashIcon class="size-4" />
								{t("settings.downloadManager.delete")}
							</Button>
						</div>
					</div>
				{/each}
			</section>
		{/if}

		{#if showFailed}
			<section class="flex flex-col gap-2">
				<p class="px-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
					{t("settings.downloadManager.failed")}
				</p>
				{#each failedItems as item (item.id)}
					<div class="flex flex-col gap-2 rounded-2xl border border-border bg-card p-4">
						<div class="flex items-center justify-between gap-2">
							<p class="min-w-0 truncate text-sm font-medium">
								{item.displayName}
							</p>
							<Badge variant="secondary" class="shrink-0">
								{item.state === "PAUSED"
									? t("settings.downloadManager.paused")
									: t("settings.downloadManager.failed")}
							</Badge>
						</div>
						<p class="text-xs text-destructive">
							{errorLabel(item)}
						</p>
						<div class="flex flex-wrap gap-2">
							<Button
								type="button"
								size="sm"
								variant="secondary"
								class="gap-1.5"
								onclick={() => retryItem(item)}
							>
								<ArrowClockwiseIcon class="size-4" />
								{t("settings.downloadManager.retry")}
							</Button>
							<Button
								type="button"
								size="sm"
								variant="ghost"
								class="gap-1.5"
								onclick={() =>
									albumDownloadsStore.removeRecord(item.id)}
							>
								<TrashIcon class="size-4" />
								{t("settings.downloadManager.remove")}
							</Button>
						</div>
					</div>
				{/each}
			</section>
		{/if}
	{/if}

	<DownloadSettingsCard
		canClearHistory={completedItems.length > 0}
		onClearHistory={() => (clearHistoryOpen = true)}
	/>
</div>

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