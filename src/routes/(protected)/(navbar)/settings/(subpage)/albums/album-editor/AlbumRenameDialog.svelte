<script lang="ts">
	import { Button } from "#lib/components/ui/button/index.ts";
	import * as Dialog from "#lib/components/ui/dialog/index.ts";
	import { Input } from "#lib/components/ui/input/index.ts";
	import { t } from "#lib/i18n/index.ts";
	import {
		ALBUM_NAME_MAX_BYTES,
		albumNameByteLength,
	} from "#lib/model/messaging/albums.ts";

	let {
		open = $bindable(false),
		value = $bindable(""),
		busy = false,
		onSubmit,
	}: {
		open: boolean;
		value: string;
		busy?: boolean;
		onSubmit: () => void;
	} = $props();

	const fieldId = $props.id();
	const hintId = `${fieldId}-hint`;
	const errorId = `${fieldId}-error`;

	const byteLength = $derived(albumNameByteLength(value));
	const tooLong = $derived(byteLength > ALBUM_NAME_MAX_BYTES);

	function handleSubmit(event: SubmitEvent) {
		event.preventDefault();
		if (busy || tooLong) return;
		onSubmit();
	}
</script>

<Dialog.Root bind:open>
	<Dialog.Content class="sm:max-w-md" showCloseButton={!busy}>
		<Dialog.Header>
			<Dialog.Title>
				{t("media.albums.editor.name.dialogTitle")}
			</Dialog.Title>
			<Dialog.Description id={hintId}>
				{t("media.albums.editor.name.hint")}
			</Dialog.Description>
		</Dialog.Header>
		<form class="flex flex-col gap-3" onsubmit={handleSubmit}>
			<div class="flex flex-col gap-1.5">
				<Input
					bind:value
					placeholder={t("media.albums.editor.name.label")}
					aria-label={t("media.albums.editor.name.label")}
					aria-describedby={tooLong ? `${hintId} ${errorId}` : hintId}
					aria-invalid={tooLong}
					disabled={busy}
					autocomplete="off"
					autofocus
				/>
				<div
					class="flex items-center justify-between gap-2 px-1 text-xs"
				>
					{#if tooLong}
						<span
							id={errorId}
							role="alert"
							class="text-destructive"
						>
							{t("media.albums.editor.name.tooLong")}
						</span>
					{:else}
						<span></span>
					{/if}
					<span
						class={[
							"tabular-nums",
							{
								"text-destructive": tooLong,
								"text-muted-foreground": !tooLong,
							},
						]}
					>
						{byteLength}/{ALBUM_NAME_MAX_BYTES}
					</span>
				</div>
			</div>
			<Dialog.Footer>
				<Button
					type="button"
					variant="outline"
					disabled={busy}
					onclick={() => (open = false)}
				>
					{t("media.albums.editor.name.cancel")}
				</Button>
				<Button type="submit" disabled={busy || tooLong}>
					{t("media.albums.editor.name.save")}
				</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
