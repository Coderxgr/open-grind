<script lang="ts">
	import { onMount } from "svelte";
	import { toast } from "svelte-sonner";

	import { Button } from "#lib/components/ui/button/index.ts";
	import { Switch } from "#lib/components/ui/switch/index.ts";
	import {
		albumDownloadsStore,
		downloadPrefs,
	} from "#lib/downloads/album-downloads.svelte.ts";
	import { formatSpeedPreset } from "#lib/downloads/download-error-labels.ts";
	import {
		type CustomFolderStatus,
		getCustomDownloadFolder,
		pickCustomDownloadFolder,
		resetCustomDownloadFolder,
	} from "#lib/downloads/download-native.ts";
	import { t } from "#lib/i18n/index.ts";
	import { SPEED_LIMIT_PRESETS } from "#lib/phase05/downloads.ts";

	let {
		canClearHistory,
		onClearHistory,
	}: { canClearHistory: boolean; onClearHistory: () => void } = $props();

	let folder = $state<CustomFolderStatus>({
		configured: false,
		accessible: true,
		label: null,
		error: null,
	});
	let folderBusy = $state(false);

	onMount(() => {
		void getCustomDownloadFolder().then((status) => {
			folder = status;
		});
	});

	async function chooseFolder(): Promise<void> {
		if (folderBusy) return;
		folderBusy = true;
		try {
			folder = await pickCustomDownloadFolder();
		} catch (error) {
			const code = typeof error === "string" ? error : "";
			if (code !== "cancelled") {
				toast.error(t("settings.downloadManager.folderPickerFailed"));
			}
		} finally {
			folderBusy = false;
		}
	}

	async function resetFolder(): Promise<void> {
		if (folderBusy) return;
		folderBusy = true;
		try {
			folder = await resetCustomDownloadFolder();
		} finally {
			folderBusy = false;
		}
	}
</script>

<div class="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4">
	<div class="flex flex-col gap-1">
		<p class="text-sm font-medium">
			{t("settings.downloadManager.downloadLocation")}
		</p>
		<p class="font-mono text-xs text-muted-foreground">
			{#if folder.configured && folder.label}
				{folder.label}
			{:else}
				{t("settings.downloadManager.downloadLocationValue")}
			{/if}
		</p>
		{#if folder.configured && !folder.accessible}
			<p class="text-xs text-destructive">
				{folder.error === "custom-folder-permission-revoked"
					? t("settings.downloadManager.customFolderRevoked")
					: t("settings.downloadManager.customFolderUnavailable")}
			</p>
		{/if}
		<div class="mt-1.5 flex flex-wrap gap-2">
			<Button
				type="button"
				size="sm"
				variant="secondary"
				disabled={folderBusy}
				onclick={() => void chooseFolder()}
			>
				{t("settings.downloadManager.chooseCustomFolder")}
			</Button>
			{#if folder.configured}
				<Button
					type="button"
					size="sm"
					variant="outline"
					disabled={folderBusy}
					onclick={() => void resetFolder()}
				>
					{t("settings.downloadManager.resetToDefault")}
				</Button>
			{/if}
		</div>
		<p class="mt-1 text-xs text-muted-foreground">
			{t("settings.downloadManager.customFolderNote")}
		</p>
		<p class="text-xs text-muted-foreground">
			{t("settings.downloadManager.sharedStorageNote")}
		</p>
	</div>

	<div class="flex flex-col gap-1.5 border-t border-border pt-3">
		<p class="text-sm font-medium">
			{t("settings.downloadManager.concurrency")}
		</p>
		<div class="flex flex-wrap gap-2">
			{#each [1, 2, 3, 4, 5] as n (n)}
				<Button
					type="button"
					size="sm"
					variant={downloadPrefs.concurrency === n
						? "default"
						: "secondary"}
					onclick={() => downloadPrefs.setConcurrency(n)}
				>
					{n}
				</Button>
			{/each}
		</div>
	</div>

	<div class="flex flex-col gap-1.5 border-t border-border pt-3">
		<p class="text-sm font-medium">
			{t("settings.downloadManager.speedLimit")}
		</p>
		<div class="flex flex-wrap gap-2">
			{#each SPEED_LIMIT_PRESETS as bps (bps)}
				<Button
					type="button"
					size="sm"
					variant={downloadPrefs.speedLimitBytesPerSec === bps
						? "default"
						: "secondary"}
					onclick={() => albumDownloadsStore.setSpeedLimit(bps)}
				>
					{formatSpeedPreset(
						bps,
						t("settings.downloadManager.speedUnlimited"),
					)}
				</Button>
			{/each}
		</div>
	</div>

	<div
		class="flex items-center justify-between gap-2 border-t border-border pt-3"
	>
		<span class="text-sm">
			{t("settings.downloadManager.backgroundDownloads")}
		</span>
		<Switch
			checked={downloadPrefs.backgroundDownloads}
			onCheckedChange={(v) => downloadPrefs.setBackgroundDownloads(v)}
			aria-label={t("settings.downloadManager.backgroundDownloads")}
		/>
	</div>

	<div
		class="flex items-center justify-between gap-2 border-t border-border pt-3"
	>
		<span class="text-sm">
			{t("settings.downloadManager.autoRecoverInterrupted")}
		</span>
		<Switch
			checked={downloadPrefs.autoRecoverInterrupted}
			onCheckedChange={(v) => downloadPrefs.setAutoRecoverInterrupted(v)}
			aria-label={t("settings.downloadManager.autoRecoverInterrupted")}
		/>
	</div>

	<div
		class="flex items-center justify-between gap-2 border-t border-border pt-3"
	>
		<span class="text-sm">
			{t("settings.downloadManager.wifiOnly")}
		</span>
		<Switch
			checked={downloadPrefs.wifiOnly}
			onCheckedChange={(v) => downloadPrefs.setWifiOnly(v)}
			aria-label={t("settings.downloadManager.wifiOnly")}
		/>
	</div>

	<div
		class="flex items-center justify-between gap-2 border-t border-border pt-3"
	>
		<span class="text-sm">
			{t("settings.downloadManager.notifications")}
		</span>
		<Switch
			checked={downloadPrefs.notifications}
			onCheckedChange={(v) => downloadPrefs.setNotifications(v)}
			aria-label={t("settings.downloadManager.notifications")}
		/>
	</div>

	<div
		class="flex items-center justify-between gap-2 border-t border-border pt-3"
	>
		<span class="text-sm">
			{t("settings.downloadManager.autoRetry")}
		</span>
		<Switch
			checked={downloadPrefs.autoRetry}
			onCheckedChange={(v) => downloadPrefs.setAutoRetry(v)}
			aria-label={t("settings.downloadManager.autoRetry")}
		/>
	</div>

	<Button
		type="button"
		size="sm"
		variant="outline"
		class="mt-1"
		disabled={!canClearHistory}
		onclick={onClearHistory}
	>
		{t("settings.downloadManager.clearHistory")}
	</Button>
</div>
