<script lang="ts">
	import { onMount } from "svelte";

	import { Badge } from "#lib/components/ui/badge/index.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import { t } from "#lib/i18n/index.ts";
	import { networkStatusStore } from "#lib/phase05/network-status.svelte.ts";

	let copiedNotice = $state(false);
	let showPreview = $state(false);

	onMount(() => {
		void networkStatusStore.refresh();
	});

	const reportText = $derived(networkStatusStore.buildSanitizedReport());

	function formatTime(ms: number | null): string {
		if (!ms) return "—";
		return new Date(ms).toLocaleTimeString();
	}

	async function copyDiagnostics(): Promise<void> {
		try {
			await navigator.clipboard.writeText(reportText);
			copiedNotice = true;
		} catch {
			copiedNotice = false;
		}
	}
</script>

<div class="flex flex-col gap-4">
	<div class="rounded-2xl border border-border bg-card p-4">
		<div class="flex items-start justify-between gap-2">
			<div>
				<p class="text-sm font-semibold">
					{t("settings.networkStatus.title")}
				</p>
				<p class="text-xs text-muted-foreground">
					{t("settings.networkStatus.description")}
				</p>
			</div>
			<Button
				type="button"
				size="sm"
				variant="outline"
				onclick={() => void networkStatusStore.refresh()}
			>
				{t("settings.networkStatus.refresh")}
			</Button>
		</div>

		<div class="mt-3 grid grid-cols-2 gap-2 text-xs">
			<div class="flex items-center justify-between rounded-xl border border-border p-2">
				<span>{t("settings.networkStatus.available")}</span>
				<Badge variant="secondary">
					{networkStatusStore.status.available
						? t("settings.networkStatus.yes")
						: t("settings.networkStatus.no")}
				</Badge>
			</div>
			<div class="flex items-center justify-between rounded-xl border border-border p-2">
				<span>{t("settings.networkStatus.transport")}</span>
				<Badge variant="secondary">
					{networkStatusStore.status.transport}
				</Badge>
			</div>
			<div class="flex items-center justify-between rounded-xl border border-border p-2">
				<span>{t("settings.networkStatus.metered")}</span>
				<Badge variant="secondary">
					{networkStatusStore.status.metered
						? t("settings.networkStatus.yes")
						: t("settings.networkStatus.no")}
				</Badge>
			</div>
			<div class="flex items-center justify-between rounded-xl border border-border p-2">
				<span>{t("settings.networkStatus.validated")}</span>
				<Badge variant="secondary">
					{networkStatusStore.status.internetValidated
						? t("settings.networkStatus.yes")
						: t("settings.networkStatus.no")}
				</Badge>
			</div>
			<div class="flex items-center justify-between rounded-xl border border-border p-2">
				<span>{t("settings.networkStatus.captivePortal")}</span>
				<Badge variant="secondary">
					{networkStatusStore.status.captivePortal
						? t("settings.networkStatus.yes")
						: t("settings.networkStatus.no")}
				</Badge>
			</div>
			<div class="flex items-center justify-between rounded-xl border border-border p-2">
				<span>{t("settings.networkStatus.vpn")}</span>
				<Badge variant="secondary">
					{networkStatusStore.status.vpnActive
						? t("settings.networkStatus.yes")
						: t("settings.networkStatus.no")}
				</Badge>
			</div>
			<div class="flex items-center justify-between rounded-xl border border-border p-2">
				<span>{t("settings.networkStatus.lastUpdated")}</span>
				<span class="font-mono">
					{formatTime(networkStatusStore.lastUpdated)}
				</span>
			</div>
			<div class="flex items-center justify-between rounded-xl border border-border p-2">
				<span>{t("settings.networkStatus.lastSuccess")}</span>
				<span class="font-mono">
					{formatTime(networkStatusStore.lastSuccessAt)}
				</span>
			</div>
			<div class="col-span-2 flex items-center justify-between rounded-xl border border-border p-2">
				<span>{t("settings.networkStatus.rateLimit")}</span>
				<Badge
					variant={networkStatusStore.lastRateLimitedAt
						? "destructive"
						: "secondary"}
				>
					{networkStatusStore.lastRateLimitedAt
						? formatTime(networkStatusStore.lastRateLimitedAt)
						: t("settings.networkStatus.rateLimitNone")}
				</Badge>
			</div>
		</div>
	</div>

	<div class="flex flex-col gap-2 rounded-2xl border border-border bg-card p-4">
		<div class="flex flex-wrap items-center justify-between gap-2">
			<p class="text-sm font-semibold">
				{t("settings.networkStatus.recentEvents")}
			</p>
			<div class="flex flex-wrap gap-1.5">
				<Button
					type="button"
					size="sm"
					variant="outline"
					onclick={() => (showPreview = !showPreview)}
				>
					{showPreview
						? t("settings.networkStatus.hidePreview")
						: t("settings.networkStatus.previewDiagnostics")}
				</Button>
				<Button
					type="button"
					size="sm"
					variant="secondary"
					onclick={() => void copyDiagnostics()}
				>
					{t("settings.networkStatus.copyDiagnostics")}
				</Button>
				<Button
					type="button"
					size="sm"
					variant="ghost"
					onclick={() => {
						networkStatusStore.clearDiagnostics();
						copiedNotice = false;
					}}
				>
					{t("settings.networkStatus.clearDiagnostics")}
				</Button>
			</div>
		</div>

		{#if copiedNotice}
			<p role="status" class="text-xs text-muted-foreground">
				{t("settings.networkStatus.copied")}
			</p>
		{/if}

		{#if showPreview}
			<pre class="max-h-48 overflow-auto rounded-xl border border-border bg-background/60 p-2 font-mono text-xs">{reportText}</pre>
		{/if}

		{#if networkStatusStore.events.length === 0}
			<p class="py-4 text-center text-xs text-muted-foreground">
				{t("settings.networkStatus.emptyEvents")}
			</p>
		{:else}
			<div class="flex max-h-64 flex-col gap-1 overflow-y-auto text-xs">
				{#each networkStatusStore.events as ev (ev.id)}
					<div class="flex items-center justify-between rounded-lg border border-border px-2 py-1.5">
						<span class="truncate font-mono">{ev.operation}</span>
						<Badge variant="outline">
							{ev.status ?? ev.category}
						</Badge>
					</div>
				{/each}
			</div>
		{/if}
	</div>
</div>
