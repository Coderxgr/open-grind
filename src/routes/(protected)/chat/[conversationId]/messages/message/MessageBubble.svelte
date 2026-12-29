<script lang="ts">
	import type { Snippet } from "svelte";

	import {
		getMessageContext,
		getMessageMetaContext,
		messageRef,
	} from "./context";
	import MessageTail from "./MessageTail.svelte";

	let {
		tone,
		inset = "text",
		widthPx,
		children,
	}: {
		tone: "sent" | "unsent";
		inset?: "text" | "even";
		widthPx?: number;
		children: Snippet;
	} = $props();

	const { lastInStack, isOut } = $derived(getMessageContext()());
	const { clone, adornments } = $derived(getMessageMetaContext()());

	const ref = messageRef();

	const sent = $derived(tone === "sent");
</script>

<div
	data-slot="message-bubble"
	class={[
		"relative w-fit shrink-0 overflow-visible select-text",
		{
			"max-w-100": widthPx === undefined,
			"max-w-full": widthPx !== undefined,
			"px-3 py-2": inset === "text",
			"p-2": inset === "even",
			"pointer-coarse:select-none": !clone,
			"rounded-es-none": lastInStack && !isOut,
			"rounded-ee-none": lastInStack && isOut,
			"bg-message-bubble-in": sent && !isOut,
			"bg-message-bubble-out": sent && isOut,
			"bg-muted text-muted-foreground italic": !sent,
		},
	]}
	style:border-radius="var(--chat-bubble-radius, 14px)"
	style:border-end-start-radius={lastInStack ? (!isOut ? "0px" : undefined) : undefined}
	style:border-end-end-radius={lastInStack ? (isOut ? "0px" : undefined) : undefined}
	style:color={sent
		? isOut
			? "var(--chat-bubble-out-fg, #000000)"
			: "var(--chat-bubble-in-fg, #000000)"
		: undefined}
	style:width={widthPx === undefined ? undefined : `${widthPx}px`}
	{@attach ref}
>
	{#if lastInStack}
		<MessageTail
			{isOut}
			class={{
				"fill-message-bubble-in": sent && !isOut,
				"fill-message-bubble-out": sent && isOut,
				"fill-muted": !sent,
			}}
		/>
	{/if}
	{@render children()}
	{@render adornments?.()}
</div>
