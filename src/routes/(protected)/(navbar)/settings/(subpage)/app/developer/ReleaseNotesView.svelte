<script lang="ts">
	import { t } from "#lib/i18n/index.ts";
	import {
		parseReleaseMarkdown,
		type ReleaseBlock,
	} from "#lib/updates/release-markdown.ts";
	import ReleaseNotesInline from "./ReleaseNotesInline.svelte";
	import ReleaseNotesView from "./ReleaseNotesView.svelte";

	let {
		markdown,
		blocks,
	}: {
		markdown?: string | null;
		blocks?: readonly ReleaseBlock[];
	} = $props();

	const resolved = $derived(
		blocks ?? parseReleaseMarkdown(markdown ?? null),
	);
</script>

<div class="flex min-w-0 flex-col gap-2.5 text-sm leading-relaxed wrap-anywhere text-foreground">
	{#each resolved as block, idx (idx)}
		{#if block.type === "heading"}
			{#if block.level <= 2}
				<h3 class="mt-1 text-sm font-semibold tracking-tight text-foreground">
					<ReleaseNotesInline nodes={block.children} />
				</h3>
			{:else}
				<h4 class="mt-0.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
					<ReleaseNotesInline nodes={block.children} />
				</h4>
			{/if}
		{:else if block.type === "paragraph"}
			<p class="text-foreground">
				<ReleaseNotesInline nodes={block.children} />
			</p>
		{:else if block.type === "hr"}
			<hr class="my-1 border-border" />
		{:else if block.type === "codeBlock"}
			<pre class="max-w-full overflow-x-auto rounded-xl bg-muted/70 p-3 font-mono text-xs leading-normal text-foreground"><code>{block.code}</code></pre>
		{:else if block.type === "blockquote"}
			<blockquote class="border-l-2 border-primary/60 pl-3 text-muted-foreground">
				<ReleaseNotesView blocks={block.blocks} />
			</blockquote>
		{:else if block.type === "details"}
			<details class="rounded-xl border border-border bg-muted/40 px-3 py-2">
				<summary class="cursor-pointer font-medium text-foreground select-none">
					{#if block.summary.length > 0}
						<ReleaseNotesInline nodes={block.summary} />
					{:else}
						{t("settings.developer.detailsFallback")}
					{/if}
				</summary>
				<div class="mt-2 border-t border-border pt-2">
					<ReleaseNotesView blocks={block.blocks} />
				</div>
			</details>
		{:else if block.type === "table"}
			<div class="max-w-full overflow-x-auto rounded-xl border border-border">
				<table class="w-full border-collapse text-left text-xs">
					<thead class="bg-muted/60">
						<tr>
							{#each block.headers as header, hIdx (hIdx)}
								<th class="border-b border-border px-2.5 py-2 font-semibold text-foreground">
									<ReleaseNotesInline nodes={header} />
								</th>
							{/each}
						</tr>
					</thead>
					<tbody class="divide-y divide-border">
						{#each block.rows as row, rIdx (rIdx)}
							<tr>
								{#each row as cell, cIdx (cIdx)}
									<td class="px-2.5 py-2 text-foreground">
										<ReleaseNotesInline nodes={cell} />
									</td>
								{/each}
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{:else if block.type === "list"}
			{#if block.ordered}
				<ol class="flex list-decimal flex-col gap-1.5 pl-5 text-foreground">
					{#each block.items as item, iIdx (iIdx)}
						<li class="pl-0.5">
							<ReleaseNotesInline nodes={item.children} />
							{#if item.nested.length > 0}
								<div class="mt-1.5">
									<ReleaseNotesView blocks={item.nested} />
								</div>
							{/if}
						</li>
					{/each}
				</ol>
			{:else}
				<ul class="flex list-disc flex-col gap-1.5 pl-5 text-foreground">
					{#each block.items as item, iIdx (iIdx)}
						<li class="pl-0.5">
							<ReleaseNotesInline nodes={item.children} />
							{#if item.nested.length > 0}
								<div class="mt-1.5">
									<ReleaseNotesView blocks={item.nested} />
								</div>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}
		{/if}
	{/each}
</div>
