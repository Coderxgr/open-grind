<script lang="ts">
	import ArrowDownIcon from "phosphor-svelte/lib/ArrowDownIcon";
	import ArrowUpIcon from "phosphor-svelte/lib/ArrowUpIcon";

	import {
		preferencesSnapshot,
		setPreferences,
	} from "#lib/app-data/preferences.svelte.ts";
	import {
		CANONICAL_NAV_TABS,
		moveTab,
		type NavTabId,
		repairTabOrder,
	} from "#lib/appearance/navigation.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import { Switch } from "#lib/components/ui/switch/index.ts";
	import { t } from "#lib/i18n/index.ts";

	const prefs = $derived(preferencesSnapshot());
	const order = $derived(repairTabOrder(prefs.navTabOrder));

	function tabLabel(id: NavTabId): string {
		switch (id) {
			case "browse":
				return t("settings.appearance.navigation.tabs.browse");
			case "rightNow":
				return t("settings.appearance.navigation.tabs.rightNow");
			case "interest":
				return t("settings.appearance.navigation.tabs.interest");
			case "inbox":
				return t("settings.appearance.navigation.tabs.inbox");
			case "me":
				return t("settings.appearance.navigation.tabs.me");
		}
	}

	function reorder(id: NavTabId, dir: "up" | "down"): void {
		void setPreferences({ navTabOrder: moveTab(order, id, dir) });
	}
</script>

<div class="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4">
	<div>
		<p class="text-sm font-semibold">
			{t("settings.appearance.navigation.title")}
		</p>
		<p class="text-xs text-muted-foreground">
			{t("settings.appearance.navigation.description")}
		</p>
	</div>

	<div class="flex flex-col gap-1.5">
		<p class="text-xs font-medium text-muted-foreground">
			{t("settings.appearance.navigation.style")}
		</p>
		<div class="flex gap-2">
			<Button
				type="button"
				size="sm"
				variant={prefs.navBarStyle === "floating"
					? "default"
					: "secondary"}
				onclick={() => void setPreferences({ navBarStyle: "floating" })}
			>
				{t("settings.appearance.navigation.floating")}
			</Button>
			<Button
				type="button"
				size="sm"
				variant={prefs.navBarStyle === "docked"
					? "default"
					: "secondary"}
				onclick={() => void setPreferences({ navBarStyle: "docked" })}
			>
				{t("settings.appearance.navigation.docked")}
			</Button>
		</div>
	</div>

	<div class="flex items-center justify-between gap-2">
		<span class="text-sm">
			{t("settings.appearance.navigation.showLabels")}
		</span>
		<Switch
			checked={prefs.showNavLabels}
			onCheckedChange={(v) => void setPreferences({ showNavLabels: v })}
			aria-label={t("settings.appearance.navigation.showLabels")}
		/>
	</div>

	<div class="flex flex-col gap-1.5">
		<div class="flex items-center justify-between">
			<p class="text-xs font-medium text-muted-foreground">
				{t("settings.appearance.navigation.tabOrder")}
			</p>
			<Button
				type="button"
				size="sm"
				variant="ghost"
				onclick={() =>
					void setPreferences({
						navTabOrder: [...CANONICAL_NAV_TABS],
					})}
			>
				{t("settings.appearance.navigation.resetOrder")}
			</Button>
		</div>
		{#each order as tabId, index (tabId)}
			<div class="flex items-center justify-between rounded-xl border border-border px-3 py-2">
				<span class="text-sm font-medium">{tabLabel(tabId)}</span>
				<div class="flex gap-1">
					<Button
						type="button"
						size="icon-sm"
						variant="ghost"
						disabled={index === 0}
						aria-label={t("settings.appearance.navigation.moveUp")}
						onclick={() => reorder(tabId, "up")}
					>
						<ArrowUpIcon class="size-4" />
					</Button>
					<Button
						type="button"
						size="icon-sm"
						variant="ghost"
						disabled={index === order.length - 1}
						aria-label={t(
							"settings.appearance.navigation.moveDown",
						)}
						onclick={() => reorder(tabId, "down")}
					>
						<ArrowDownIcon class="size-4" />
					</Button>
				</div>
			</div>
		{/each}
	</div>
</div>
