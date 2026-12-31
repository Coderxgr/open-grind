<script lang="ts">
	import { Dialog as DialogPrimitive } from "bits-ui";

	import { dismissOnBackGesture } from "#lib/platform/back-gesture-event.svelte.ts";

	let {
		open = $bindable(false),
		dismissible = true,
		onOpenChange,
		...restProps
	}: DialogPrimitive.RootProps & {
		dismissible?: boolean;
	} = $props();

	function requestOpen(next: boolean) {
		if (!next && !dismissible) return;
		if (next === open) return;
		open = next;
		onOpenChange?.(next);
	}

	dismissOnBackGesture({
		active: () => open,
		dismiss: () => requestOpen(false),
	});
</script>

<DialogPrimitive.Root bind:open={() => open, requestOpen} {...restProps} />
