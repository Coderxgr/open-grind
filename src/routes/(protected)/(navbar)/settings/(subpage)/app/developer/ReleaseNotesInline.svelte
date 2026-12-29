<script lang="ts">
	import { openExternalLink } from "#lib/platform/link-opener.ts";
	import {
		type InlineNode,
		isSafeReleaseUrl,
	} from "#lib/updates/release-markdown.ts";
	import ReleaseNotesInline from "./ReleaseNotesInline.svelte";

	let { nodes }: { nodes: readonly InlineNode[] } = $props();

	function openHref(href: string): void {
		if (!isSafeReleaseUrl(href)) return;
		openExternalLink(href);
	}
</script>

{#each nodes as node, idx (idx)}{#if node.type === "text"}{node.value}{:else if node.type === "br"}<br />{:else if node.type === "bold"}<strong class="font-semibold text-foreground"><ReleaseNotesInline nodes={node.children} /></strong>{:else if node.type === "italic"}<em class="italic"><ReleaseNotesInline nodes={node.children} /></em>{:else if node.type === "code"}<code class="rounded bg-muted px-1 py-0.5 font-mono text-xs wrap-anywhere text-foreground">{node.value}</code>{:else if node.type === "link"}<button type="button" class="inline text-left font-medium wrap-anywhere text-primary underline underline-offset-2" onclick={() => openHref(node.href)}>{node.label}</button>{/if}{/each}
