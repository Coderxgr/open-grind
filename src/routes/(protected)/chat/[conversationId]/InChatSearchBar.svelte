<script lang="ts">
	import ArrowDownIcon from "phosphor-svelte/lib/ArrowDownIcon";
	import ArrowUpIcon from "phosphor-svelte/lib/ArrowUpIcon";
	import XIcon from "phosphor-svelte/lib/XIcon";
	import { onDestroy } from "svelte";

	import {
		highlightMatches,
		loadOlderPagesBounded,
		SEARCH_DEBOUNCE_MS,
		type SearchDateFilter,
		searchMessages,
	} from "#lib/chat/phase02/in-chat-search.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import { Input } from "#lib/components/ui/input/index.ts";
	import { Spinner } from "#lib/components/ui/spinner/index.ts";
	import { t } from "#lib/i18n/index.ts";
	import { onPanicActivated } from "#lib/security/security.svelte.ts";

	type MessageLike = {
		messageId: string;
		timestamp: number;
		text: string;
	};

	let {
		messages,
		hasMore,
		onLoadOneOlderPage,
		onJumpToMessage,
		onClose,
	}: {
		messages: readonly MessageLike[];
		hasMore: boolean;
		onLoadOneOlderPage: () => Promise<void>;
		onJumpToMessage?: (messageId: string) => void;
		onClose: () => void;
	} = $props();

	let rawQuery = $state("");
	let debouncedQuery = $state("");
	let dateFilter = $state<SearchDateFilter>("all");
	let activeIndex = $state(0);
	let loadingOlder = $state(false);
	let loadController: AbortController | null = null;
	let debounceTimer: ReturnType<typeof setTimeout> | null = null;

	const DATE_OPTIONS: readonly SearchDateFilter[] = [
		"all",
		"today",
		"last7d",
		"last30d",
	];

	function labelForFilter(filter: SearchDateFilter): string {
		switch (filter) {
			case "today":
				return t("chat.search.filters.today");
			case "last7d":
				return t("chat.search.filters.last7d");
			case "last30d":
				return t("chat.search.filters.last30d");
			default:
				return t("chat.search.filters.all");
		}
	}

	function scheduleQuery(next: string): void {
		rawQuery = next;
		if (debounceTimer) clearTimeout(debounceTimer);
		debounceTimer = setTimeout(() => {
			debouncedQuery = next;
			activeIndex = 0;
		}, SEARCH_DEBOUNCE_MS);
	}

	function clearAll(): void {
		if (debounceTimer) clearTimeout(debounceTimer);
		loadController?.abort();
		loadController = null;
		loadingOlder = false;
		rawQuery = "";
		debouncedQuery = "";
		activeIndex = 0;
	}

	const stopPanic = onPanicActivated(() => {
		clearAll();
		onClose();
	});

	onDestroy(() => {
		stopPanic();
		clearAll();
	});

	const results = $derived(
		searchMessages({
			messages,
			query: debouncedQuery,
			dateFilter,
		}),
	);

	const activeResult = $derived(results[activeIndex] ?? null);

	function move(delta: number): void {
		if (results.length === 0) return;
		activeIndex = (activeIndex + delta + results.length) % results.length;
		const item = results[activeIndex];
		if (item) onJumpToMessage?.(item.messageId);
	}

	async function loadOlder(): Promise<void> {
		if (loadingOlder || !hasMore) return;
		const abort = new AbortController();
		loadController = abort;
		loadingOlder = true;
		try {
			await loadOlderPagesBounded({
				hasMore: () => hasMore,
				loadOnePage: onLoadOneOlderPage,
				signal: abort.signal,
			});
		} finally {
			loadingOlder = false;
			loadController = null;
		}
	}
</script>

<div
	data-slot="in-chat-search"
	class="absolute inset-x-0 top-(--chat-header-height) z-20 flex flex-col gap-2 border-b border-border bg-background/95 px-3 py-2.5 backdrop-blur-md"
>
	<div class="flex items-center gap-1.5">
		<Input
			type="search"
			value={rawQuery}
			placeholder={t("chat.search.placeholder")}
			aria-label={t("chat.search.placeholder")}
			oninput={(e) => scheduleQuery(e.currentTarget.value)}
			class="h-9 flex-1"
		/>
		{#if rawQuery}
			<Button
				type="button"
				size="icon-sm"
				variant="ghost"
				aria-label={t("chat.search.clear")}
				onclick={clearAll}
			>
				<XIcon class="size-4" />
			</Button>
		{/if}
		<Button
			type="button"
			size="icon-sm"
			variant="secondary"
			aria-label={t("chat.search.previous")}
			disabled={results.length === 0}
			onclick={() => move(-1)}
		>
			<ArrowUpIcon class="size-4" />
		</Button>
		<Button
			type="button"
			size="icon-sm"
			variant="secondary"
			aria-label={t("chat.search.next")}
			disabled={results.length === 0}
			onclick={() => move(1)}
		>
			<ArrowDownIcon class="size-4" />
		</Button>
		<Button
			type="button"
			size="sm"
			variant="ghost"
			onclick={() => {
				clearAll();
				onClose();
			}}
		>
			{t("chat.search.close")}
		</Button>
	</div>

	<div class="flex items-center gap-1 overflow-x-auto pb-0.5">
		{#each DATE_OPTIONS as option (option)}
			<Button
				type="button"
				size="sm"
				variant={dateFilter === option ? "default" : "secondary"}
				class="h-7 shrink-0 px-2.5 text-xs"
				onclick={() => {
					dateFilter = option;
					activeIndex = 0;
				}}
			>
				{labelForFilter(option)}
			</Button>
		{/each}
		<span class="ms-auto shrink-0 text-xs text-muted-foreground">
			{#if results.length === 0}
				{t("chat.search.zeroResults")}
			{:else}
				{t("chat.search.resultCount", {
					current: String(activeIndex + 1),
					total: String(results.length),
				})}
			{/if}
		</span>
	</div>

	{#if activeResult && debouncedQuery.trim()}
		<button
			type="button"
			class="rounded-xl border border-border bg-card px-2.5 py-1.5 text-left text-xs"
			onclick={() => onJumpToMessage?.(activeResult.messageId)}
		>
			{#each highlightMatches(activeResult.text, debouncedQuery) as part, idx (idx)}
				{#if part.match}
					<mark class="rounded bg-primary/30 px-0.5 text-foreground"
						>{part.text}</mark
					>
				{:else}
					<span>{part.text}</span>
				{/if}
			{/each}
		</button>
	{:else if debouncedQuery.trim() && results.length === 0}
		<p class="text-xs text-muted-foreground">
			{t("chat.search.noResults")}
		</p>
	{/if}

	<div class="flex items-center justify-between gap-2 text-xs">
		<span class="truncate text-muted-foreground">
			{t("chat.search.coverageNote")}
		</span>
		{#if hasMore}
			{#if loadingOlder}
				<Button
					type="button"
					size="sm"
					variant="outline"
					class="h-7 shrink-0 text-xs"
					onclick={() => loadController?.abort()}
				>
					<Spinner aria-hidden="true" />
					{t("chat.search.cancel")}
				</Button>
			{:else}
				<Button
					type="button"
					size="sm"
					variant="outline"
					class="h-7 shrink-0 text-xs"
					onclick={() => void loadOlder()}
				>
					{t("chat.search.loadOlder")}
				</Button>
			{/if}
		{/if}
	</div>
</div>
