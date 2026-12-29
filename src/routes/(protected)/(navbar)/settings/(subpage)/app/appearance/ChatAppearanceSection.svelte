<script lang="ts">
	import { page } from "$app/state";
	import { onMount } from "svelte";
	import { toast } from "svelte-sonner";

	import {
		preferencesSnapshot,
		setPreferences,
	} from "#lib/app-data/preferences.svelte.ts";
	import {
		BUBBLE_RADIUS_MAP,
		type ChatBubbleShape,
	} from "#lib/appearance/apply.ts";
	import {
		hexWithAlpha,
		normalizeHexColor,
		pickReadableForeground,
	} from "#lib/appearance/contrast.ts";
	import { getThemePreset } from "#lib/appearance/themes.ts";
	import { savedPhrasePrefs } from "#lib/chat/phase02/phrase-prefs.svelte.ts";
	import { quickRepliesStore } from "#lib/chat/phase02/quick-replies.svelte.ts";
	import SavedPhrasesManagerDialog from "#lib/chat/phase02/SavedPhrasesManagerDialog.svelte";
	import * as AlertDialog from "#lib/components/ui/alert-dialog/index.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import { Input } from "#lib/components/ui/input/index.ts";
	import { Switch } from "#lib/components/ui/switch/index.ts";
	import { t } from "#lib/i18n/index.ts";

	let managePhrasesOpen = $state(false);
	let resetPhrasesOpen = $state(false);
	let resetBusy = $state(false);

	onMount(() => {
		savedPhrasePrefs.load();
		const profileId = page.data.ourProfileId;
		if (!quickRepliesStore.loaded && profileId !== null && profileId !== undefined) {
			void quickRepliesStore.load(String(profileId));
		}
	});

	async function confirmResetPhrases(): Promise<void> {
		if (resetBusy) return;
		resetBusy = true;
		try {
			await quickRepliesStore.resetAllPhrases();
			resetPhrasesOpen = false;
		} catch {
			toast.error(t("chat.savedPhrases.errors.storageFailed"));
		} finally {
			resetBusy = false;
		}
	}

	const prefs = $derived(preferencesSnapshot());
	const base = $derived(getThemePreset(prefs.themePresetId).tokens);

	const inHex = $derived(prefs.chatBubbleCustomIn ?? base.bubbleIn);
	const outHex = $derived(prefs.chatBubbleCustomOut ?? base.bubbleOut);
	const inFg = $derived(pickReadableForeground(inHex));
	const outFg = $derived(pickReadableForeground(outHex));
	const opacityPct = $derived(Math.round(prefs.chatBubbleOpacity * 100));

	const shapes: readonly { id: ChatBubbleShape; label: string }[] = $derived([
		{ id: "rounded", label: t("settings.appearance.chatBubbles.rounded") },
		{ id: "soft", label: t("settings.appearance.chatBubbles.soft") },
		{ id: "compact", label: t("settings.appearance.chatBubbles.compact") },
	]);

	function setInColor(raw: string): void {
		const norm = normalizeHexColor(raw);
		if (norm) void setPreferences({ chatBubbleCustomIn: norm });
	}

	function setOutColor(raw: string): void {
		const norm = normalizeHexColor(raw);
		if (norm) void setPreferences({ chatBubbleCustomOut: norm });
	}

	function resetChatAppearance(): void {
		void setPreferences({
			chatBubbleShape: "soft",
			chatBubbleOpacity: 1,
			chatBubbleCustomIn: null,
			chatBubbleCustomOut: null,
		});
	}
</script>

<div class="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4">
	<div>
		<p class="text-sm font-semibold">
			{t("settings.appearance.chatBubbles.title")}
		</p>
		<p class="text-xs text-muted-foreground">
			{t("settings.appearance.chatBubbles.description")}
		</p>
	</div>

	<div class="flex flex-wrap gap-1.5">
		{#each shapes as shape (shape.id)}
			<Button
				type="button"
				size="sm"
				variant={prefs.chatBubbleShape === shape.id
					? "default"
					: "secondary"}
				onclick={() =>
					void setPreferences({ chatBubbleShape: shape.id })}
			>
				{shape.label}
			</Button>
		{/each}
	</div>

	<label class="flex flex-col gap-1 text-xs">
		<span class="flex justify-between">
			<span>{t("settings.appearance.chatBubbles.opacity")}</span>
			<span>{opacityPct}%</span>
		</span>
		<input
			type="range"
			min="75"
			max="100"
			step="1"
			value={opacityPct}
			oninput={(e) => {
				const num = Number((e.currentTarget).value);
				void setPreferences({ chatBubbleOpacity: num / 100 });
			}}
		/>
	</label>

	<div class="grid grid-cols-2 gap-2">
		<div class="flex flex-col gap-1 text-xs">
			<span class="text-muted-foreground">
				{t("settings.appearance.chatBubbles.incoming")}
			</span>
			<div class="flex items-center gap-1.5">
				<input
					type="color"
					value={inHex}
					oninput={(e) =>
						setInColor((e.currentTarget).value)}
					class="h-8 w-8 shrink-0 rounded border border-border bg-transparent p-0"
				/>
				<Input
					value={inHex}
					onchange={(e) =>
						setInColor((e.currentTarget as HTMLInputElement).value)}
					class="h-8 font-mono text-xs"
				/>
			</div>
			<Button
				type="button"
				size="sm"
				variant="ghost"
				class="h-6 justify-start px-1 text-xs"
				onclick={() => void setPreferences({ chatBubbleCustomIn: null })}
			>
				{t("settings.appearance.chatBubbles.resetColor")}
			</Button>
		</div>

		<div class="flex flex-col gap-1 text-xs">
			<span class="text-muted-foreground">
				{t("settings.appearance.chatBubbles.outgoing")}
			</span>
			<div class="flex items-center gap-1.5">
				<input
					type="color"
					value={outHex}
					oninput={(e) =>
						setOutColor(
							(e.currentTarget).value,
						)}
					class="h-8 w-8 shrink-0 rounded border border-border bg-transparent p-0"
				/>
				<Input
					value={outHex}
					onchange={(e) =>
						setOutColor(
							(e.currentTarget as HTMLInputElement).value,
						)}
					class="h-8 font-mono text-xs"
				/>
			</div>
			<Button
				type="button"
				size="sm"
				variant="ghost"
				class="h-6 justify-start px-1 text-xs"
				onclick={() =>
					void setPreferences({ chatBubbleCustomOut: null })}
			>
				{t("settings.appearance.chatBubbles.resetColor")}
			</Button>
		</div>
	</div>

	<div class="flex flex-col gap-2 rounded-xl border border-border bg-background p-3">
		<div
			class="max-w-xs self-start px-3 py-2 text-xs"
			style:border-radius={BUBBLE_RADIUS_MAP[prefs.chatBubbleShape]}
			style:background-color={hexWithAlpha(inHex, prefs.chatBubbleOpacity)}
			style:color={inFg}
		>
			{t("settings.appearance.chatBubbles.previewIn")}
		</div>
		<div
			class="max-w-xs self-end px-3 py-2 text-xs"
			style:border-radius={BUBBLE_RADIUS_MAP[prefs.chatBubbleShape]}
			style:background-color={hexWithAlpha(outHex, prefs.chatBubbleOpacity)}
			style:color={outFg}
		>
			{t("settings.appearance.chatBubbles.previewOut")}
		</div>
	</div>

	<Button
		type="button"
		variant="outline"
		size="sm"
		onclick={resetChatAppearance}
	>
		{t("settings.appearance.chatBubbles.resetAll")}
	</Button>
</div>

<div class="mt-3 flex flex-col gap-3 rounded-2xl border border-border bg-card p-4">
	<div>
		<p class="text-sm font-semibold">
			{t("chat.savedPhrases.settings.title")}
		</p>
		<p class="text-xs text-muted-foreground">
			{t("chat.savedPhrases.count", {
				count: quickRepliesStore.replies.length,
			})}
		</p>
	</div>

	<label class="flex items-center justify-between gap-3">
		<span class="flex flex-col gap-0.5">
			<span class="text-sm font-medium">
				{t("chat.savedPhrases.settings.showBar")}
			</span>
			<span class="text-xs text-muted-foreground">
				{t("chat.savedPhrases.settings.showBarDesc")}
			</span>
		</span>
		<Switch
			checked={savedPhrasePrefs.showBar}
			onCheckedChange={(checked) => savedPhrasePrefs.setShowBar(checked)}
		/>
	</label>

	<label class="flex items-center justify-between gap-3">
		<span class="flex flex-col gap-0.5">
			<span class="text-sm font-medium">
				{t("chat.savedPhrases.settings.showAddButton")}
			</span>
			<span class="text-xs text-muted-foreground">
				{t("chat.savedPhrases.settings.showAddButtonDesc")}
			</span>
		</span>
		<Switch
			checked={savedPhrasePrefs.showAddButton}
			onCheckedChange={(checked) =>
				savedPhrasePrefs.setShowAddButton(checked)}
		/>
	</label>

	<div class="flex flex-wrap gap-2 pt-1">
		<Button
			type="button"
			size="sm"
			variant="secondary"
			onclick={() => {
				const profileId = page.data.ourProfileId;
				if (
					!quickRepliesStore.loaded &&
					profileId !== null &&
					profileId !== undefined
				) {
					void quickRepliesStore.load(String(profileId));
				}
				managePhrasesOpen = true;
			}}
		>
			{t("chat.savedPhrases.settings.manage")}
		</Button>
		<Button
			type="button"
			size="sm"
			variant="outline"
			disabled={quickRepliesStore.replies.length === 0}
			onclick={() => (resetPhrasesOpen = true)}
		>
			{t("chat.savedPhrases.settings.reset")}
		</Button>
	</div>
</div>

<SavedPhrasesManagerDialog bind:open={managePhrasesOpen} />

<AlertDialog.Root bind:open={resetPhrasesOpen} dismissible={!resetBusy}>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>
				{t("chat.savedPhrases.settings.resetTitle")}
			</AlertDialog.Title>
			<AlertDialog.Description>
				{t("chat.savedPhrases.settings.resetDescription")}
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel disabled={resetBusy}>
				{t("chat.savedPhrases.cancel")}
			</AlertDialog.Cancel>
			<AlertDialog.Action
				disabled={resetBusy}
				onclick={() => void confirmResetPhrases()}
			>
				{t("chat.savedPhrases.delete")}
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
