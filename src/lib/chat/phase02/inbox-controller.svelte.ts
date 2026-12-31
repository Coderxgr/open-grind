import { untrack } from "svelte";

import {
	archiveChatsStore,
	classifyConversation,
	type InboxBucket,
} from "./archive.svelte.ts";
import {
	type BatchProgress,
	type BatchSummary,
	runBoundedBatch,
} from "./batch-operations.ts";
import { lockedChatsStore } from "./locked-chats.svelte.ts";
import { quickRepliesStore } from "./quick-replies.svelte.ts";

export type InboxPrimarySection = "messages" | "albums";

export class InboxPhase02Controller {
	activeSection = $state<InboxPrimarySection>("messages");
	activeView = $state<InboxBucket>("inbox");
	batchProgress = $state<BatchProgress | null>(null);
	batchSummary = $state<BatchSummary<string> | null>(null);
	private batchController: AbortController | null = null;

	loadAccount(profileId: string): () => void {
		untrack(() => {
			void archiveChatsStore.load(profileId);
			void lockedChatsStore.loadStatus(profileId);
			void quickRepliesStore.load(profileId);
		});
		return () => {
			this.batchController?.abort();
			this.activeSection = "messages";
			archiveChatsStore.clearForAccountSwitch();
			void lockedChatsStore.clearForAccountSwitch();
			quickRepliesStore.clearForAccountSwitch();
		};
	}

	onPanic(onClearSelection: () => void): void {
		this.batchController?.abort();
		onClearSelection();
		if (this.activeView === "locked") this.activeView = "inbox";
		if (this.activeSection === "albums") this.activeSection = "messages";
	}

	destroy(): void {
		this.batchController?.abort();
		this.batchController = null;
	}

	filterEntries<T extends { data: { conversationId: string } }>(
		entries: T[],
	): T[] {
		if (this.activeView === "locked" && !lockedChatsStore.authorized) {
			return [];
		}
		return entries.filter((entry) => {
			const bucket = classifyConversation({
				conversationId: entry.data.conversationId,
				lockedIds: lockedChatsStore.ids,
				archivedIds: archiveChatsStore.ids,
			});
			return bucket === this.activeView;
		});
	}

	isEligibleForSelection(conversationId: string): boolean {
		return !lockedChatsStore.isLocked(conversationId);
	}

	eligibleIds<T extends { data: { conversationId: string } }>(
		entries: T[],
	): string[] {
		return entries
			.map((entry) => entry.data.conversationId)
			.filter((id) => !lockedChatsStore.isLocked(id));
	}

	areAllSelected<T extends { data: { conversationId: string } }>(
		entries: T[],
		selection: { has(id: string): boolean },
	): boolean {
		const eligible = this.eligibleIds(entries);
		return eligible.length > 0 && eligible.every((id) => selection.has(id));
	}

	toggleSelectAll<T extends { data: { conversationId: string } }>(
		entries: T[],
		selection: {
			has(id: string): boolean;
			add(id: string): void;
			clear(): void;
		},
	): void {
		const eligible = this.eligibleIds(entries);
		if (eligible.length === 0) return;
		if (eligible.every((id) => selection.has(id))) selection.clear();
		else for (const id of eligible) selection.add(id);
	}

	async archiveOrUnarchive(ids: string[]): Promise<void> {
		const eligible = ids.filter((id) => !lockedChatsStore.isLocked(id));
		if (eligible.length === 0) return;
		if (this.activeView === "archived") {
			await archiveChatsStore.unarchive(eligible);
		} else {
			await archiveChatsStore.archive(eligible);
		}
	}

	async runMarkReadBatch(
		ids: string[],
		markRead: (id: string) => Promise<void>,
	): Promise<void> {
		const eligible = ids.filter((id) => !lockedChatsStore.isLocked(id));
		if (eligible.length === 0) return;
		this.batchController?.abort();
		const abort = new AbortController();
		this.batchController = abort;
		this.batchSummary = null;
		this.batchProgress = {
			completed: 0,
			total: eligible.length,
			succeeded: 0,
			failed: 0,
		};
		const summary = await runBoundedBatch({
			items: eligible,
			signal: abort.signal,
			runItem: markRead,
			onProgress: (progress) => {
				this.batchProgress = progress;
			},
		});
		this.batchProgress = null;
		this.batchSummary = summary;
		this.batchController = null;
	}

	cancelBatch(): void {
		this.batchController?.abort();
	}

	dismissSummary(): void {
		this.batchSummary = null;
	}
}
