<script lang="ts">
	import { onMount } from "svelte";

	import { Badge } from "#lib/components/ui/badge/index.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import { Input } from "#lib/components/ui/input/index.ts";
	import { demoModeStore } from "#lib/demo-mode/demo-mode.svelte.ts";
	import { t } from "#lib/i18n/index.ts";

	type TabId = "browse" | "chats" | "interest" | "saved" | "preview";

	let activeTab = $state<TabId>("browse");
	let selectedProfileId = $state<string>("sample-p1");
	let draftMessage = $state("");

	onMount(() => {
		demoModeStore.load();
		if (!demoModeStore.active) {
			demoModeStore.enable();
		}
	});

	const activeProfile = $derived(
		demoModeStore.profiles.find((p) => p.id === selectedProfileId) ??
			demoModeStore.profiles[0]!,
	);
	const activeConversation = $derived(
		demoModeStore.conversations.find(
			(c) => c.profileId === selectedProfileId,
		),
	);
	const gridColsClass = $derived(
		demoModeStore.preview.gridColumns === "2"
			? "grid-cols-2"
			: demoModeStore.preview.gridColumns === "4"
				? "grid-cols-4"
				: demoModeStore.preview.gridColumns === "5"
					? "grid-cols-5"
					: "grid-cols-3",
	);

	function sendSample(): void {
		if (demoModeStore.sendLocalMessage(selectedProfileId, draftMessage)) {
			draftMessage = "";
		}
	}
</script>

<div class="flex flex-col gap-4 pb-24">
	<div
		class="flex items-center justify-between gap-2 rounded-2xl border border-primary/40 bg-primary/10 p-3 text-xs"
	>
		<div class="min-w-0">
			<p class="font-semibold text-foreground">
				{t("settings.demoMode.badge")}
			</p>
			<p class="text-muted-foreground">{t("settings.demoMode.notice")}</p>
		</div>
		<Button
			type="button"
			size="sm"
			variant="outline"
			onclick={() => demoModeStore.disable()}
		>
			{t("settings.demoMode.exit")}
		</Button>
	</div>

	<div class="flex gap-1.5 overflow-x-auto pb-1">
		{#each [["browse", t("settings.demoMode.tabBrowse")], ["chats", t("settings.demoMode.tabChats")], ["interest", t("settings.demoMode.tabInterest")], ["saved", t("settings.demoMode.tabSaved")], ["preview", t("settings.demoMode.tabPreview")]] as [id, label] (id)}
			<Button
				type="button"
				size="sm"
				variant={activeTab === id ? "default" : "outline"}
				onclick={() => (activeTab = id as TabId)}
			>
				{label}
			</Button>
		{/each}
	</div>

	{#if activeTab === "browse"}
		<div class={["grid gap-2", gridColsClass]}>
			{#each demoModeStore.profiles as profile (profile.id)}
				<button
					type="button"
					class="overflow-hidden rounded-xl border border-border bg-card text-left transition hover:border-primary"
					onclick={() => (selectedProfileId = profile.id)}
				>
					<img
						src={profile.avatarSvg}
						alt={profile.name}
						class="aspect-square w-full object-cover"
					/>
					<div
						class={{
							"p-1.5 text-xs":
								demoModeStore.preview.cardDensity === "compact",
							"p-2.5 text-xs":
								demoModeStore.preview.cardDensity !== "compact",
						}}
					>
						<p class="truncate font-semibold">{profile.name}</p>
						<p class="text-muted-foreground">
							{profile.age} · {profile.distanceLabel}
						</p>
					</div>
				</button>
			{/each}
		</div>
		<div class="rounded-2xl border border-border bg-card p-4 text-sm">
			<div class="flex items-center justify-between gap-2">
				<span class="font-semibold"
					>{activeProfile.name}, {activeProfile.age}</span
				>
				<Button
					type="button"
					size="sm"
					variant={demoModeStore.favoriteIds.includes(
						activeProfile.id,
					)
						? "default"
						: "outline"}
					onclick={() =>
						demoModeStore.toggleFavorite(activeProfile.id)}
				>
					{demoModeStore.favoriteIds.includes(activeProfile.id)
						? t("settings.demoMode.favorited")
						: t("settings.demoMode.favorite")}
				</Button>
			</div>
			<p class="mt-1 text-xs text-muted-foreground">
				{activeProfile.headline}
			</p>
			<p class="mt-2 text-xs">{activeProfile.about}</p>
		</div>
	{:else if activeTab === "chats"}
		<div
			class="flex flex-col gap-2 rounded-2xl border border-border bg-card p-3"
		>
			<p class="text-sm font-semibold">{activeProfile.name}</p>
			<div class="flex flex-col gap-2 py-2">
				{#each activeConversation?.messages ?? [] as msg (msg.id)}
					<div
						class={[
							"max-w-[82%] rounded-2xl px-3 py-2 text-xs",
							{
								"self-end bg-primary text-primary-foreground":
									msg.outgoing,
								"self-start bg-muted text-foreground":
									!msg.outgoing,
							},
						]}
					>
						<p>{msg.text}</p>
						<p class="mt-0.5 text-xs opacity-75">{msg.time}</p>
					</div>
				{/each}
			</div>
			<div class="flex gap-1.5 overflow-x-auto pb-1">
				{#each demoModeStore.phrases as phrase (phrase)}
					<button
						type="button"
						class="shrink-0 rounded-full border border-border bg-background px-2.5 py-1 text-xs"
						onclick={() =>
							(draftMessage = draftMessage
								? `${draftMessage} ${phrase}`
								: phrase)}
					>
						{phrase}
					</button>
				{/each}
			</div>
			<div class="flex gap-2">
				<Input
					bind:value={draftMessage}
					placeholder={t("settings.demoMode.sendPlaceholder")}
				/>
				<Button type="button" onclick={sendSample}
					>{t("settings.demoMode.send")}</Button
				>
			</div>
		</div>
	{:else if activeTab === "interest"}
		<div
			class="flex flex-col gap-2 rounded-2xl border border-border bg-card p-4"
		>
			<p class="text-sm font-semibold">
				{t("settings.demoMode.favoritesHeading")}
			</p>
			{#each demoModeStore.profiles.filter( (p) => demoModeStore.favoriteIds.includes(p.id), ) as fav (fav.id)}
				<div
					class="flex items-center justify-between gap-2 rounded-xl border border-border p-2.5 text-xs"
				>
					<span>{fav.name} · {fav.distanceLabel}</span>
					<Badge variant="secondary"
						>{t("settings.demoMode.sampleBadge")}</Badge
					>
				</div>
			{/each}
		</div>
	{:else if activeTab === "saved"}
		<div
			class="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4"
		>
			<p class="text-sm font-semibold">
				{t("settings.demoMode.phrasesHeading")}
			</p>
			<div class="flex flex-wrap gap-1.5">
				{#each demoModeStore.phrases as phrase (phrase)}
					<Badge variant="secondary">{phrase}</Badge>
				{/each}
			</div>
			<p class="pt-2 text-sm font-semibold">
				{t("settings.demoMode.locationsHeading")}
			</p>
			{#each demoModeStore.locations as loc (loc.id)}
				<div
					class="flex items-center justify-between gap-2 rounded-xl border border-border p-2.5 text-xs"
				>
					<div>
						<p class="font-medium">{loc.label}</p>
						<p class="text-muted-foreground">{loc.coordinates}</p>
					</div>
					{#if loc.favorite}<Badge
							>{t("settings.demoMode.favorite")}</Badge
						>{/if}
				</div>
			{/each}
		</div>
	{:else}
		<div
			class="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4 text-xs"
		>
			<p class="text-muted-foreground">
				{t("settings.demoMode.previewOnlyNote")}
			</p>
			<div>
				<p class="mb-1 font-medium">
					{t("settings.demoMode.gridColumnsLabel")}
				</p>
				<div class="flex gap-1.5">
					{#each ["2", "3", "4", "5", "auto"] as cols (cols)}
						<Button
							type="button"
							size="sm"
							variant={demoModeStore.preview.gridColumns === cols
								? "default"
								: "outline"}
							onclick={() =>
								demoModeStore.updatePreview({
									gridColumns: cols as
										| "2"
										| "3"
										| "4"
										| "5"
										| "auto",
								})}>{cols}</Button
						>
					{/each}
				</div>
			</div>
			<div>
				<p class="mb-1 font-medium">
					{t("settings.demoMode.densityLabel")}
				</p>
				<div class="flex gap-1.5">
					{#each ["comfortable", "compact"] as d (d)}
						<Button
							type="button"
							size="sm"
							variant={demoModeStore.preview.cardDensity === d
								? "default"
								: "outline"}
							onclick={() =>
								demoModeStore.updatePreview({
									cardDensity: d as "comfortable" | "compact",
								})}>{d}</Button
						>
					{/each}
				</div>
			</div>
			<div>
				<p class="mb-1 font-medium">
					{t("settings.demoMode.navStyleLabel")}
				</p>
				<div class="flex gap-1.5">
					{#each ["floating", "docked"] as n (n)}
						<Button
							type="button"
							size="sm"
							variant={demoModeStore.preview.navStyle === n
								? "default"
								: "outline"}
							onclick={() =>
								demoModeStore.updatePreview({
									navStyle: n as "floating" | "docked",
								})}>{n}</Button
						>
					{/each}
				</div>
			</div>
			<div
				class={[
					"mt-2 flex justify-around border border-border bg-muted/60 p-2",
					{
						"rounded-full":
							demoModeStore.preview.navStyle === "floating",
						"rounded-none":
							demoModeStore.preview.navStyle !== "floating",
					},
				]}
			>
				<span>{t("settings.demoMode.tabBrowse")}</span>
				<span>{t("settings.demoMode.tabChats")}</span>
				<span>{t("settings.demoMode.tabInterest")}</span>
				<span>{t("settings.demoMode.tabSaved")}</span>
				<span>{t("settings.demoMode.tabPreview")}</span>
			</div>
		</div>
	{/if}
</div>
