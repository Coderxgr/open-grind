<script lang="ts">
	import { page } from "$app/state";
	import ArrowClockwiseIcon from "phosphor-svelte/lib/ArrowClockwiseIcon";
	import ArrowSquareOutIcon from "phosphor-svelte/lib/ArrowSquareOutIcon";
	import PauseIcon from "phosphor-svelte/lib/PauseIcon";
	import PlayIcon from "phosphor-svelte/lib/PlayIcon";
	import TrashIcon from "phosphor-svelte/lib/TrashIcon";
	import XIcon from "phosphor-svelte/lib/XIcon";
	import { onMount } from "svelte";
	import { toast } from "svelte-sonner";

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
		formatSpeedPreset,
	} from "#lib/downloads/download-error-labels.ts";
	import { t } from "#lib/i18n/index.ts";
	import DownloadDialogs from "./DownloadDialogs.svelte";
	import DownloadSettingsCard from "./DownloadSettingsCard.svelte";
	import DownloadThumbnail from "./DownloadThumbnail.svelte";

	type Filter =
		| "all"
		| "active"
		| "queued"
		| "paused"
		| "completed"
		| "failed"
		| "cancelled";

	let filter = $state<Filter>("all");
	let deleteTarget = $state<DownloadItem | null>(null);
	let clearHistoryOpen = $state(false);
	let cancelAllOpen = $state(false);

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
		{ id: "paused", label: t("settings.downloadManager.paused") },
		{ id: "completed", label: t("settings.downloadManager.completed") },
		{ id: "failed", label: t("settings.downloadManager.failed") },
		{ id: "cancelled", label: t("settings.downloadManager.cancelled") },
	]);

	const activeItems = $derived(
		albumDownloadsStore.items.filter((i) =>
			albumDownloadsStore.isActive(i.state),
		),
	);
	const queuedItems = $derived(
		albumDownloadsStore.items.filter((i) => i.state === "QUEUED"),
	);
	const pausedItems = $derived(
		albumDownloadsStore.items.filter(
			(i) => i.state === "PAUSED" || i.state === "WAITING_FOR_NETWORK",
		),
	);
	const completedItems = $derived(
		albumDownloadsStore.items.filter((i) => i.state === "COMPLETED"),
	);
	const failedItems = $derived(
		albumDownloadsStore.items.filter(
			(i) =>
				i.state === "FAILED" ||
				i.state === "ACCESS_UNAVAILABLE" ||
				i.state === "STORAGE_LIMIT_REACHED" ||
				i.state === "NEEDS_SOURCE_REFRESH",
		),
	);
	const cancelledItems = $derived(
		albumDownloadsStore.items.filter((i) => i.state === "CANCELLED"),
	);

	const showActive = $derived(
		(filter === "all" || filter === "active") && activeItems.length > 0,
	);
	const showQueued = $derived(
		(filter === "all" || filter === "queued") && queuedItems.length > 0,
	);
	const showPaused = $derived(
		(filter === "all" || filter === "paused") && pausedItems.length > 0,
	);
	const showCompleted = $derived(
		(filter === "all" || filter === "completed") &&
			completedItems.length > 0,
	);
	const showFailed = $derived(
		(filter === "all" || filter === "failed") && failedItems.length > 0,
	);
	const showCancelled = $derived(
		(filter === "all" || filter === "cancelled") &&
			cancelledItems.length > 0,
	);
	const isEmpty = $derived(
		!showActive &&
			!showQueued &&
			!showPaused &&
			!showCompleted &&
			!showFailed &&
			!showCancelled,
	);
	const aggregateSpeedLabel = $derived(
		formatSpeedCompact(albumDownloadsStore.aggregateSpeedBps) ??
			formatSpeedPreset(0, "—"),
	);
	const canPauseAny = $derived(
		activeItems.length > 0 || queuedItems.length > 0,
	);
	const canResumeAny = $derived(pausedItems.length > 0);
	const canCancelAny = $derived(canPauseAny || canResumeAny);

	function priorityLabel(p: string | null | undefined): string {
		if (p === "HIGH") return t("settings.downloadManager.priorityHigh");
		if (p === "LOW") return t("settings.downloadManager.priorityLow");
		return t("settings.downloadManager.priorityNormal");
	}

	function errorLabel(item: DownloadItem): string {
		const code = item.state === "PAUSED" ? "interrupted" : item.errorReason;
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
		if (item.state === "PAUSING")
			return t("settings.downloadManager.pausing");
		if (item.state === "CONNECTING")
			return t("settings.downloadManager.connecting");
		if (
			item.state === "FINALIZING" ||
			item.state === "VERIFYING" ||
			item.state === "EXPORTING"
		) {
			return t("settings.downloadManager.finalizing");
		}
		if (item.state === "RETRY_WAIT")
			return t("settings.downloadManager.retrying");
		const pct = progressPercent(item);
		return pct !== null
			? `${pct}%`
			: t("settings.downloadManager.downloading");
	}

	function isIndeterminate(item: DownloadItem): boolean {
		return (
			item.state === "CONNECTING" ||
			item.state === "PAUSING" ||
			item.state === "FINALIZING" ||
			item.state === "VERIFYING" ||
			item.state === "EXPORTING" ||
			item.state === "RETRY_WAIT" ||
			progressPercent(item) === null
		);
	}

	async function openFile(item: DownloadItem): Promise<void> {
		if (!(await albumDownloadsStore.openCompleted(item.id))) {
			toast.error(t("settings.downloadManager.openFailed"));
		}
	}

	function resumeItem(item: DownloadItem): void {
		if (!albumDownloadsStore.resume(item.id)) {
			toast.error(t("settings.downloadManager.reopenAlbumToRetry"));
		}
	}
</script>

<div class="flex flex-col gap-4 pb-nav-clear">
	<div
		class="grid grid-cols-2 gap-2 rounded-2xl border border-border bg-card p-3 text-xs sm:grid-cols-4"
	>
		<div>
			<p class="text-muted-foreground">
				{t("settings.downloadManager.active")}
			</p>
			<p class="text-sm font-semibold">{activeItems.length}</p>
		</div>
		<div>
			<p class="text-muted-foreground">
				{t("settings.downloadManager.queued")}
			</p>
			<p class="text-sm font-semibold">{queuedItems.length}</p>
		</div>
		<div>
			<p class="text-muted-foreground">
				{t("settings.downloadManager.aggregateSpeed")}
			</p>
			<p class="text-sm font-semibold">{aggregateSpeedLabel}</p>
		</div>
		<div>
			<p class="text-muted-foreground">
				{t("settings.downloadManager.completed")}
			</p>
			<p class="text-sm font-semibold">{completedItems.length}</p>
		</div>
	</div>

	{#if canPauseAny || canResumeAny}
		<div class="flex flex-wrap gap-2">
			<Button
				type="button"
				size="sm"
				variant="secondary"
				class="gap-1.5"
				disabled={!canPauseAny}
				onclick={() => albumDownloadsStore.pauseAll()}
			>
				<PauseIcon class="size-3.5" aria-hidden="true" />
				{t("settings.downloadManager.pauseAll")}
			</Button>
			<Button
				type="button"
				size="sm"
				variant="secondary"
				class="gap-1.5"
				disabled={!canResumeAny}
				onclick={() => {
					if (
						albumDownloadsStore.resumeAll() === 0 &&
						pausedItems.length > 0
					) {
						toast.info(
							t("settings.downloadManager.needsSourceRefresh"),
						);
					}
				}}
			>
				<PlayIcon class="size-3.5" aria-hidden="true" />
				{t("settings.downloadManager.resumeAll")}
			</Button>
			<Button
				type="button"
				size="sm"
				variant="outline"
				class="gap-1.5 text-destructive"
				disabled={!canCancelAny}
				onclick={() => (cancelAllOpen = true)}
			>
				<XIcon class="size-3.5" aria-hidden="true" />
				{t("settings.downloadManager.cancelAll")}
			</Button>
		</div>
	{/if}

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
		<div
			class="rounded-2xl border border-dashed border-border bg-card p-6 text-center text-sm text-muted-foreground"
		>
			{t("settings.downloadManager.empty")}
		</div>
	{:else}
		{#if showActive}
			<section class="flex flex-col gap-2">
				<p
					class="px-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase"
				>
					{t("settings.downloadManager.active")}
				</p>
				{#each activeItems as item (item.id)}
					{@const pct = progressPercent(item)}
					{@const meta = albumDownloadsStore.liveMeta[item.id]}
					{@const speed = formatSpeedCompact(meta?.bytesPerSecond)}
					{@const eta = formatEtaCompact(meta?.etaSeconds)}
					<div
						class="flex flex-col gap-2 rounded-2xl border border-border bg-card p-4"
					>
						<div class="flex items-center justify-between gap-2">
							<p class="min-w-0 truncate text-sm font-medium">
								{item.displayName}
							</p>
							<Badge variant="secondary" class="shrink-0"
								>{activeBadgeLabel(item)}</Badge
							>
						</div>
						<div
							class="h-1.5 w-full overflow-hidden rounded-full bg-muted"
						>
							{#if isIndeterminate(item)}
								<div
									class="h-full w-2/5 animate-pulse rounded-full bg-primary"
								></div>
							{:else}
								<div
									class="h-full bg-primary transition-all"
									style:width="{pct}%"
								></div>
							{/if}
						</div>
						<div
							class="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground"
						>
							<span class="truncate">
								{formatBytesCompact(
									item.downloadedBytes,
								)}{#if item.totalBytes}
									/ {formatBytesCompact(
										item.totalBytes,
									)}{/if}{#if speed}
									· {speed}{/if}{#if eta}
									· {t(
										"settings.downloadManager.remainingEta",
										{ eta },
									)}{/if}
							</span>
							<div class="flex items-center gap-1">
								<Button
									type="button"
									size="sm"
									variant="ghost"
									class="h-7 gap-1 px-2 text-xs"
									disabled={item.state === "PAUSING"}
									onclick={() =>
										albumDownloadsStore.pause(item.id)}
								>
									<PauseIcon
										class="size-3.5"
										aria-hidden="true"
									/>
									{t("settings.downloadManager.pause")}
								</Button>
								<Button
									type="button"
									size="sm"
									variant="ghost"
									class="h-7 gap-1 px-2 text-xs"
									onclick={() =>
										albumDownloadsStore.cancel(item.id)}
								>
									<XIcon
										class="size-3.5"
										aria-hidden="true"
									/>
									{t("settings.downloadManager.cancel")}
								</Button>
							</div>
						</div>
					</div>
				{/each}
			</section>
		{/if}

		{#if showQueued}
			<section class="flex flex-col gap-2">
				<p
					class="px-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase"
				>
					{t("settings.downloadManager.queued")}
				</p>
				{#each queuedItems as item (item.id)}
					<div
						class="flex items-center justify-between gap-2 rounded-2xl border border-border bg-card p-4"
					>
						<div class="min-w-0">
							<p class="truncate text-sm font-medium">
								{item.displayName}
							</p>
							<button
								type="button"
								class="mt-0.5 text-xs text-muted-foreground underline-offset-2 hover:underline"
								onclick={() =>
									albumDownloadsStore.cycleJobPriority(
										item.id,
									)}
							>
								{t("settings.downloadManager.priority")}: {priorityLabel(
									item.priority,
								)}
							</button>
						</div>
						<div class="flex shrink-0 items-center gap-1">
							<Button
								type="button"
								size="sm"
								variant="ghost"
								class="gap-1"
								onclick={() =>
									albumDownloadsStore.pause(item.id)}
							>
								<PauseIcon
									class="size-3.5"
									aria-hidden="true"
								/>
								{t("settings.downloadManager.pause")}
							</Button>
							<Button
								type="button"
								size="sm"
								variant="ghost"
								class="gap-1"
								onclick={() =>
									albumDownloadsStore.cancel(item.id)}
							>
								<XIcon class="size-3.5" aria-hidden="true" />
								{t("settings.downloadManager.cancel")}
							</Button>
						</div>
					</div>
				{/each}
			</section>
		{/if}

		{#if showPaused}
			<section class="flex flex-col gap-2">
				<p
					class="px-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase"
				>
					{t("settings.downloadManager.paused")}
				</p>
				{#each pausedItems as item (item.id)}
					<div
						class="flex flex-col gap-2 rounded-2xl border border-border bg-card p-4"
					>
						<div class="flex items-center justify-between gap-2">
							<p class="min-w-0 truncate text-sm font-medium">
								{item.displayName}
							</p>
							<Badge variant="secondary" class="shrink-0">
								{item.state === "WAITING_FOR_NETWORK"
									? t(
											"settings.downloadManager.waitingForNetwork",
										)
									: t("settings.downloadManager.paused")}
							</Badge>
						</div>
						<p class="text-xs text-muted-foreground">
							{formatBytesCompact(
								item.downloadedBytes,
							)}{#if item.totalBytes}
								/ {formatBytesCompact(item.totalBytes)}{/if} · {item.supportsRange &&
							item.resumeMode === "range"
								? t(
										"settings.downloadManager.verifiedRangeResumeNote",
									)
								: t(
										"settings.downloadManager.partialResumeNote",
									)}
						</p>
						<div class="flex flex-wrap gap-2">
							<Button
								type="button"
								size="sm"
								variant="secondary"
								class="gap-1.5"
								onclick={() => resumeItem(item)}
							>
								<PlayIcon class="size-3.5" aria-hidden="true" />
								{t("settings.downloadManager.resume")}
							</Button>
							<Button
								type="button"
								size="sm"
								variant="ghost"
								class="gap-1.5"
								onclick={() =>
									albumDownloadsStore.cancel(item.id)}
							>
								<XIcon class="size-3.5" aria-hidden="true" />
								{t("settings.downloadManager.cancel")}
							</Button>
						</div>
					</div>
				{/each}
			</section>
		{/if}

		{#if showCompleted}
			<section class="flex flex-col gap-2">
				<p
					class="px-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase"
				>
					{t("settings.downloadManager.completed")}
				</p>
				{#each completedItems as item (item.id)}
					<div
						class="flex flex-col gap-2 rounded-2xl border border-border bg-card p-4"
					>
						<div class="flex items-center gap-3">
							<DownloadThumbnail {item} />
							<div class="min-w-0 flex-1">
								<p class="truncate text-sm font-medium">
									{item.displayName}
								</p>
								<p class="text-xs text-muted-foreground">
									{formatBytesCompact(
										item.downloadedBytes,
									)}{#if item.completedAt}
										· {t(
											"settings.downloadManager.completedAt",
											{
												time: new Date(
													item.completedAt,
												).toLocaleString(),
											},
										)}{/if}
								</p>
								{#if item.destinationLabel}
									<p
										class="truncate text-xs text-muted-foreground"
									>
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
								<ArrowSquareOutIcon
									class="size-4"
									aria-hidden="true"
								/>
								{t("settings.downloadManager.open")}
							</Button>
							<Button
								type="button"
								size="sm"
								variant="ghost"
								class="gap-1.5 text-destructive"
								onclick={() => (deleteTarget = item)}
							>
								<TrashIcon class="size-4" aria-hidden="true" />
								{t("settings.downloadManager.delete")}
							</Button>
						</div>
					</div>
				{/each}
			</section>
		{/if}

		{#if showFailed}
			<section class="flex flex-col gap-2">
				<p
					class="px-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase"
				>
					{t("settings.downloadManager.failed")}
				</p>
				{#each failedItems as item (item.id)}
					<div
						class="flex flex-col gap-2 rounded-2xl border border-border bg-card p-4"
					>
						<div class="flex items-center justify-between gap-2">
							<p class="min-w-0 truncate text-sm font-medium">
								{item.displayName}
							</p>
							<Badge variant="secondary" class="shrink-0"
								>{t("settings.downloadManager.failed")}</Badge
							>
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
								onclick={() => resumeItem(item)}
							>
								<ArrowClockwiseIcon
									class="size-4"
									aria-hidden="true"
								/>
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
								<TrashIcon class="size-4" aria-hidden="true" />
								{t("settings.downloadManager.remove")}
							</Button>
						</div>
					</div>
				{/each}
			</section>
		{/if}

		{#if showCancelled}
			<section class="flex flex-col gap-2">
				<p
					class="px-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase"
				>
					{t("settings.downloadManager.cancelled")}
				</p>
				{#each cancelledItems as item (item.id)}
					<div
						class="flex items-center justify-between gap-2 rounded-2xl border border-border bg-card p-4"
					>
						<p
							class="min-w-0 truncate text-sm text-muted-foreground"
						>
							{item.displayName}
						</p>
						<Button
							type="button"
							size="sm"
							variant="ghost"
							class="shrink-0 gap-1"
							onclick={() =>
								albumDownloadsStore.removeRecord(item.id)}
						>
							<TrashIcon class="size-4" aria-hidden="true" />
							{t("settings.downloadManager.remove")}
						</Button>
					</div>
				{/each}
			</section>
		{/if}
	{/if}

	<DownloadSettingsCard
		canClearHistory={completedItems.length > 0 || cancelledItems.length > 0}
		onClearHistory={() => (clearHistoryOpen = true)}
	/>
</div>

<DownloadDialogs bind:deleteTarget bind:clearHistoryOpen bind:cancelAllOpen />
