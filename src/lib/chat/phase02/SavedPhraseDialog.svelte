<script lang="ts">
	import { tick } from "svelte";

	import {
		countCodePoints,
		MAX_PHRASE_CODEPOINTS,
		quickRepliesStore,
		validatePhraseText,
	} from "#lib/chat/phase02/quick-replies.svelte.ts";
	import * as AlertDialog from "#lib/components/ui/alert-dialog/index.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import { Textarea } from "#lib/components/ui/textarea/index.ts";
	import { t } from "#lib/i18n/index.ts";

	let {
		open = $bindable(false),
		mode = "create",
		editId,
		initialText = "",
		onSaved,
	}: {
		open: boolean;
		mode?: "create" | "edit";
		editId?: string;
		initialText?: string;
		onSaved?: (text: string) => void;
	} = $props();

	let text = $state("");
	let busy = $state(false);
	let closing = $state(false);
	let submitError = $state<string | null>(null);
	let inputEl: HTMLTextAreaElement | null = $state(null);

	$effect(() => {
		if (!open) return;
		text = initialText;
		closing = false;
		submitError = null;
		void tick().then(() => {
			inputEl?.focus();
			const len = text.length;
			inputEl?.setSelectionRange(len, len);
		});
	});

	const codePointCount = $derived(countCodePoints(text.trim()));
	const validation = $derived(
		validatePhraseText({
			raw: text,
			existing: quickRepliesStore.replies,
			excludeId: mode === "edit" ? editId : undefined,
		}),
	);

	function errorLabel(
		reason:
			| "empty"
			| "too-long"
			| "duplicate"
			| "limit-reached"
			| "storage-failed",
	): string {
		switch (reason) {
			case "empty":
				return t("chat.savedPhrases.errors.empty");
			case "too-long":
				return t("chat.savedPhrases.errors.tooLong");
			case "duplicate":
				return t("chat.savedPhrases.errors.duplicate");
			case "limit-reached":
				return t("chat.savedPhrases.errors.limitReached");
			case "storage-failed":
				return t("chat.savedPhrases.errors.storageFailed");
		}
	}

	async function handleSave(): Promise<void> {
		if (busy || closing || !validation.ok) return;
		busy = true;
		submitError = null;
		try {
			const res =
				mode === "edit" && editId
					? await quickRepliesStore.updatePhrase(editId, text)
					: await quickRepliesStore.createPhrase(text);
			if (!res.ok) {
				submitError = errorLabel(res.reason);
				return;
			}
			const savedText = validation.text;
			closing = true;
			inputEl?.blur();
			open = false;
			onSaved?.(savedText);
		} finally {
			busy = false;
		}
	}
</script>

<AlertDialog.Root bind:open dismissible={!busy}>
	<AlertDialog.Content class="rounded-3xl">
		<AlertDialog.Header>
			<AlertDialog.Title>
				{mode === "edit"
					? t("chat.savedPhrases.editTitle")
					: t("chat.savedPhrases.saveTitle")}
			</AlertDialog.Title>
			<AlertDialog.Description>
				{t("chat.savedPhrases.supportingText")}
			</AlertDialog.Description>
		</AlertDialog.Header>

		<div class="flex flex-col gap-2">
			<Textarea
				bind:ref={inputEl}
				bind:value={text}
				rows={3}
				placeholder={t("chat.savedPhrases.placeholder")}
				aria-label={t("chat.savedPhrases.placeholder")}
				disabled={busy}
				class="rounded-2xl border border-input bg-background/70 focus-visible:border-primary focus-visible:ring-primary/40"
				oninput={() => (submitError = null)}
			/>
			<div class="flex items-center justify-between gap-2 text-xs">
				<span class="text-destructive">
					{#if submitError}
						{submitError}
					{:else if !busy && !closing && !validation.ok && text.trim().length > 0}
						{errorLabel(validation.reason)}
					{/if}
				</span>
				<span
					class={[
						"shrink-0 font-mono",
						{
							"text-destructive":
								codePointCount > MAX_PHRASE_CODEPOINTS,
							"text-muted-foreground":
								codePointCount <= MAX_PHRASE_CODEPOINTS,
						},
					]}
				>
					{codePointCount}/{MAX_PHRASE_CODEPOINTS}
				</span>
			</div>
		</div>

		<AlertDialog.Footer>
			<AlertDialog.Cancel disabled={busy}>
				{t("chat.savedPhrases.cancel")}
			</AlertDialog.Cancel>
			<Button
				type="button"
				disabled={busy || closing || !validation.ok}
				onclick={() => void handleSave()}
			>
				{t("chat.savedPhrases.save")}
			</Button>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
