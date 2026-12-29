import { invoke } from "@tauri-apps/api/core";
import { untrack } from "svelte";
import { SvelteSet } from "svelte/reactivity";
import z from "zod";

const archiveRecordSchema = z.object({
	version: z.number(),
	profileId: z.string(),
	conversationIds: z.array(z.string()),
});

export type InboxBucket = "locked" | "archived" | "inbox";

/**
 * Deterministic conversation classification precedence:
 * 1. Locked Chats
 * 2. Archived Chats
 * 3. Regular Inbox
 */
export function classifyConversation({
	conversationId,
	lockedIds,
	archivedIds,
}: {
	conversationId: string;
	lockedIds: ReadonlySet<string>;
	archivedIds: ReadonlySet<string>;
}): InboxBucket {
	if (lockedIds.has(conversationId)) return "locked";
	if (archivedIds.has(conversationId)) return "archived";
	return "inbox";
}

class ArchiveChatsStore {
	readonly ids = new SvelteSet<string>();
	loaded = $state(false);
	#profileId = $state<string | null>(null);
	#loadEpoch = 0;

	get profileId(): string | null {
		return this.#profileId;
	}

	async load(profileId: string): Promise<void> {
		const id = String(profileId);
		untrack(() => {
			if (this.#profileId !== id) {
				this.ids.clear();
				this.#profileId = id;
				this.loaded = false;
			}
		});
		const epoch = ++this.#loadEpoch;
		try {
			const raw = await invoke("chat_archive_load", { profileId: id });
			if (epoch !== this.#loadEpoch || this.#profileId !== id) return;
			const parsed = archiveRecordSchema.safeParse(raw);
			this.ids.clear();
			if (parsed.success) {
				for (const cid of parsed.data.conversationIds) {
					this.ids.add(cid);
				}
			}
			this.loaded = true;
		} catch {
			if (epoch !== this.#loadEpoch) return;
			this.loaded = true;
		}
	}

	isArchived(conversationId: string): boolean {
		return this.ids.has(conversationId);
	}

	async archive(conversationIds: string[]): Promise<void> {
		if (!this.#profileId || conversationIds.length === 0) return;
		let changed = false;
		for (const id of conversationIds) {
			if (!this.ids.has(id)) {
				this.ids.add(id);
				changed = true;
			}
		}
		if (changed) await this.#persist();
	}

	async unarchive(conversationIds: string[]): Promise<void> {
		if (!this.#profileId || conversationIds.length === 0) return;
		let changed = false;
		for (const id of conversationIds) {
			if (this.ids.delete(id)) changed = true;
		}
		if (changed) await this.#persist();
	}

	clearForAccountSwitch(): void {
		this.#loadEpoch += 1;
		this.#profileId = null;
		this.ids.clear();
		this.loaded = false;
	}

	async #persist(): Promise<void> {
		const profileId = this.#profileId;
		if (!profileId) return;
		const saved = await invoke("chat_archive_save", {
			profileId,
			conversationIds: [...this.ids],
		});
		const parsed = archiveRecordSchema.safeParse(saved);
		if (parsed.success && this.#profileId === profileId) {
			this.ids.clear();
			for (const cid of parsed.data.conversationIds) {
				this.ids.add(cid);
			}
		}
	}
}

export const archiveChatsStore = new ArchiveChatsStore();
