<script lang="ts">
	import CopyIcon from "phosphor-svelte/lib/CopyIcon";
	import { onDestroy, untrack } from "svelte";

	import { copyToClipboard } from "#lib/api/error-copy.ts";
	import {
		isRtlLanguage,
		PRIORITIZED_LANGUAGES,
		translationPrefs,
		translationProvider,
	} from "#lib/chat/phase02/translation.ts";
	import * as AlertDialog from "#lib/components/ui/alert-dialog/index.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import { Label } from "#lib/components/ui/label/index.ts";
	import { Spinner } from "#lib/components/ui/spinner/index.ts";
	import { t } from "#lib/i18n/index.ts";
	import { onPanicActivated } from "#lib/security/security.svelte.ts";

	let {
		open = $bindable(false),
		originalText,
	}: {
		open: boolean;
		originalText: string;
	} = $props();

	let sourceLang = $state("auto");
	let targetLang = $state(translationPrefs.defaultTargetLang);
	let translatedText = $state<string | null>(null);
	let showOriginalOnly = $state(false);
	let statusMessage = $state<string | null>(null);
	let needsEngine = $state(false);
	let busy = $state(false);
	let requestSeq = 0;
	let controller: AbortController | null = null;

	function clearTemporaryState(): void {
		requestSeq += 1;
		controller?.abort();
		controller = null;
		translatedText = null;
		showOriginalOnly = false;
		statusMessage = null;
		needsEngine = false;
		busy = false;
	}

	const stopPanic = onPanicActivated(() => {
		clearTemporaryState();
		open = false;
	});

	onDestroy(() => {
		stopPanic();
		clearTemporaryState();
	});

	async function runTranslation(): Promise<void> {
		clearTemporaryState();
		const seq = requestSeq;
		const abort = new AbortController();
		controller = abort;
		busy = true;
		try {
			const res = await translationProvider.translate({
				text: originalText,
				sourceLang,
				targetLang,
				signal: abort.signal,
			});
			if (seq !== requestSeq || !open) return;
			if (res.ok) {
				translatedText = res.translatedText;
				showOriginalOnly = false;
				statusMessage = null;
				needsEngine = false;
			} else {
				translatedText = null;
				switch (res.code) {
					case "engine-unavailable":
						needsEngine = true;
						statusMessage = t("chat.translate.unavailable");
						break;
					case "model-required":
						needsEngine = true;
						statusMessage = t("chat.translate.modelRequired");
						break;
					case "unsupported-language":
						statusMessage = t("chat.translate.unsupported");
						break;
					case "input-too-long":
						statusMessage = t("chat.translate.tooLong");
						break;
					case "cancelled":
						statusMessage = null;
						break;
					default:
						statusMessage = t("chat.translate.failed");
				}
			}
		} finally {
			if (seq === requestSeq) {
				busy = false;
				controller = null;
			}
		}
	}

	$effect(() => {
		if (!open) untrack(() => clearTemporaryState());
	});
</script>

<AlertDialog.Root
	dismissible={!busy}
	bind:open={
		() => open,
		(next) => {
			open = next;
			if (!next) clearTemporaryState();
		}
	}
>
	<AlertDialog.Content class="max-w-md">
		<AlertDialog.Header>
			<AlertDialog.Title>{t("chat.translate.title")}</AlertDialog.Title>
			<AlertDialog.Description>
				{t("chat.translate.offlineOnlyNote")}
			</AlertDialog.Description>
		</AlertDialog.Header>

		<div class="flex flex-col gap-3">
			<div class="rounded-xl border border-border bg-muted/40 p-3">
				<p class="mb-1 text-xs font-medium text-muted-foreground">
					{t("chat.translate.original")}
				</p>
				<p translate="no" class="text-sm wrap-anywhere">
					{originalText}
				</p>
			</div>

			<div class="grid grid-cols-2 gap-2">
				<div class="flex flex-col gap-1">
					<Label for="translate-source">
						{t("chat.translate.sourceLanguage")}
					</Label>
					<select
						id="translate-source"
						bind:value={sourceLang}
						disabled={busy}
						class="h-10 rounded-xl border border-input bg-background px-3 text-sm"
					>
						<option value="auto">
							{t("chat.translate.autoDetect")}
						</option>
						{#each PRIORITIZED_LANGUAGES as lang (lang.code)}
							<option value={lang.code}>{lang.name}</option>
						{/each}
					</select>
				</div>
				<div class="flex flex-col gap-1">
					<Label for="translate-target">
						{t("chat.translate.targetLanguage")}
					</Label>
					<select
						id="translate-target"
						bind:value={targetLang}
						disabled={busy}
						class="h-10 rounded-xl border border-input bg-background px-3 text-sm"
					>
						{#each PRIORITIZED_LANGUAGES as lang (lang.code)}
							<option value={lang.code}>{lang.name}</option>
						{/each}
					</select>
				</div>
			</div>

			{#if translatedText !== null}
				<div class="flex gap-1.5">
					<Button
						type="button"
						size="sm"
						variant={!showOriginalOnly ? "default" : "secondary"}
						onclick={() => (showOriginalOnly = false)}
					>
						{t("chat.translate.showTranslation")}
					</Button>
					<Button
						type="button"
						size="sm"
						variant={showOriginalOnly ? "default" : "secondary"}
						onclick={() => (showOriginalOnly = true)}
					>
						{t("chat.translate.showOriginal")}
					</Button>
				</div>
				{#if !showOriginalOnly}
					<div
						class="rounded-xl border border-border bg-card p-3"
						dir={isRtlLanguage(targetLang) ? "rtl" : "ltr"}
					>
						<p class="mb-1 text-xs font-medium text-muted-foreground">
							{t("chat.translate.translated")}
						</p>
						<p translate="no" class="text-sm wrap-anywhere">
							{translatedText}
						</p>
					</div>
				{/if}
			{:else if statusMessage}
				<div class="flex flex-col gap-2 rounded-xl border border-border bg-muted/30 p-3">
					<p role="status" class="text-sm text-muted-foreground">
						{statusMessage}
					</p>
					{#if needsEngine}
						<a
							href="/settings/app/translation"
							class="text-xs font-medium text-primary underline underline-offset-2"
							onclick={() => {
								clearTemporaryState();
								open = false;
							}}
						>
							{t("chat.translate.openSettings")}
						</a>
					{/if}
				</div>
			{/if}
		</div>

		<AlertDialog.Footer class="flex-wrap gap-2">
			{#if busy}
				<Button
					type="button"
					variant="outline"
					onclick={() => clearTemporaryState()}
				>
					{t("chat.translate.cancelButton")}
				</Button>
			{:else}
				<Button
					type="button"
					onclick={() => void runTranslation()}
				>
					{#if statusMessage}
						{t("chat.translate.retryButton")}
					{:else}
						{t("chat.translate.translateButton")}
					{/if}
				</Button>
			{/if}
			{#if translatedText !== null}
				<Button
					type="button"
					variant="secondary"
					onclick={() =>
						void copyToClipboard({
							text: translatedText!,
							copiedMessage: t("chat.translate.copied"),
						})}
				>
					<CopyIcon class="size-4" />
					{t("chat.translate.copyButton")}
				</Button>
			{/if}
			<AlertDialog.Cancel
				onclick={() => {
					clearTemporaryState();
					open = false;
				}}
			>
				{#if busy}
					<Spinner aria-hidden="true" />
				{/if}
				{t("chat.translate.closeButton")}
			</AlertDialog.Cancel>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
