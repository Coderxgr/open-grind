<script lang="ts">
	import CheckIcon from "phosphor-svelte/lib/CheckIcon";

	let {
		class: className,
		variant = "default",
	}: {
		class?: import("svelte/elements").ClassValue;
		variant?: "default" | "accent";
	} = $props();
</script>

<div
	data-slot="selection-check"
	class={[
		"flex size-8 items-center justify-center rounded-full bg-primary shadow-sm",
		className,
	]}
>
	<CheckIcon
		weight="bold"
		class={[
			"size-5",
			{
				"text-primary-foreground": variant === "accent",
				"text-white": variant !== "accent",
			},
		]}
	/>
</div>
