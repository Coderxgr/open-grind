<script lang="ts">
	import { settingsTrail } from "./(subpage)/subpage-routes";
	import PageStack from "./page-stack/PageStack.svelte";

	let { children }: import("./$types").LayoutProps = $props();
</script>

<PageStack scope="/settings" trail={settingsTrail}>
	{@render children?.()}
</PageStack>
