<script lang="ts">
	import CaretDownIcon from "phosphor-svelte/lib/CaretDownIcon";
	import CaretRightIcon from "phosphor-svelte/lib/CaretRightIcon";

	import { Badge } from "#lib/components/ui/badge/index.ts";
	import { t } from "#lib/i18n/index.ts";
	import { buildReleaseMarkdownFromEntry } from "#lib/updates/release-markdown.ts";
	import type { ReleaseEntry } from "#lib/updates/changelog.ts";
	import ReleaseNotesView from "./ReleaseNotesView.svelte";

	let {
		installedVersion,
		whatsNewMarkdown,
		history,
		latestTag,
		sourceBadge,
	}: {
		installedVersion: string;
		whatsNewMarkdown: string | null;
		history: readonly ReleaseEntry[];
		latestTag: string | null;
		sourceBadge: "live" | "cached" | null;
	} = $props();

	let expandedKey = $state<string | null>(null);

	function toggle(key: string): void {
		expandedKey = expandedKey === key ? null : key;
	}

	function channelLabel(ch: ReleaseEntry["channel"]): string {
		switch (ch) {
			case "stable":
				return t("settings.developer.channelStable");
			case "prerelease":
				return t("settings.developer.channelPrerelease");
			default:
				return t("settings.developer.channelDev");
		}
	}
</script>

<section class="flex flex-col gap-1.5">
	<div class="flex items-center justify-between px-1">
		<h2 class="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
			{t("settings.developer.whatsNew")}
		</h2>
		{#if sourceBadge === "live"}
			<Badge variant="secondary">{t("settings.developer.liveBadge")}</Badge>
		{:else if sourceBadge === "cached"}
			<Badge variant="outline">{t("settings.developer.cachedBadge")}</Badge>
		{/if}
	</div>
	<div class="min-w-0 overflow-hidden rounded-2xl border border-border bg-card p-4">
		{#if !whatsNewMarkdown || !whatsNewMarkdown.trim()}
			<p class="text-sm text-muted-foreground">
				{t("settings.developer.noHighlights")}
			</p>
		{:else}
			<ReleaseNotesView markdown={whatsNewMarkdown} />
		{/if}
	</div>
</section>

<section class="flex flex-col gap-1.5">
	<h2 class="px-1 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
		{t("settings.developer.releaseHistory")}
	</h2>
	<div class="flex flex-col gap-2">
		{#each history as entry (entry.versionName)}
			{@const isOpen = expandedKey === entry.versionName}
			{@const entryMarkdown = buildReleaseMarkdownFromEntry(entry, {
				securityUpdates: t("settings.developer.securityUpdates"),
				knownIssues: t("settings.developer.knownIssues"),
			})}
			<div class="min-w-0 overflow-hidden rounded-2xl border border-border bg-card">
				<button
					type="button"
					class="flex w-full items-center justify-between gap-2 px-4 py-3 text-left transition-colors hover:bg-muted/50"
					aria-expanded={isOpen}
					onclick={() => toggle(entry.versionName)}
				>
					<div class="min-w-0">
						<div class="flex flex-wrap items-center gap-1.5">
							<span class="font-mono text-sm font-semibold">
								{entry.versionName}
							</span>
							{#if entry.versionName === installedVersion}
								<Badge variant="secondary">
									{t("settings.developer.installedBadge")}
								</Badge>
							{/if}
							{#if latestTag && entry.versionName === latestTag}
								<Badge>{t("settings.developer.latestBadge")}</Badge>
							{/if}
						</div>
						<p class="mt-0.5 text-xs text-muted-foreground">
							{channelLabel(entry.channel)}
							{#if entry.releaseDate}
								· {entry.releaseDate}
							{/if}
						</p>
					</div>
					{#if isOpen}
						<CaretDownIcon class="size-4 shrink-0 text-muted-foreground" />
					{:else}
						<CaretRightIcon class="size-4 shrink-0 text-muted-foreground" />
					{/if}
				</button>
				{#if isOpen}
					<div class="min-w-0 border-t border-border px-4 py-3">
						{#if entryMarkdown.trim()}
							<ReleaseNotesView markdown={entryMarkdown} />
						{:else}
							<p class="text-xs text-muted-foreground">
								{t("settings.developer.noHighlights")}
							</p>
						{/if}
					</div>
				{/if}
			</div>
		{/each}
	</div>
</section>
