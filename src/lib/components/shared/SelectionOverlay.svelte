<script lang="ts">
	import SelectionCheck from "./SelectionCheck.svelte";

	let {
		class: className,
		variant = "default",
	}: {
		class?: import("svelte/elements").ClassValue;
		variant?: "default" | "subtle";
	} = $props();
</script>

<div
	data-slot="selection-overlay"
	class={[
		"pointer-events-none absolute inset-0 flex items-center justify-center rounded-[inherit]",
		{
			"bg-primary/15 ring-2 ring-primary ring-inset":
				variant === "subtle",
			"bg-primary/50 outline-2 -outline-offset-2 outline-primary":
				variant !== "subtle",
		},
		className,
	]}
>
	<SelectionCheck variant={variant === "subtle" ? "accent" : "default"} />
</div>
