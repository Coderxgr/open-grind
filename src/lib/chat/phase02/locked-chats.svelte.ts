import { invoke } from "@tauri-apps/api/core";
import { untrack } from "svelte";
import { SvelteSet } from "svelte/reactivity";
import z from "zod";

import { onPanicActivated } from "#lib/security/security.svelte.ts";

const lockedStatusSchema = z.object({
	hasLockedChats: z.boolean(),
	authorized: z.boolean(),
	conversationIds: z.array(z.string()).nullable(),
	storageError: z.string().nullable(),
});

export type LockedChatsStatus = z.infer<typeof lockedStatusSchema>;

class LockedChatsStore {
	hasLockedChats = $state(false);
	authorized = $state(false);
	storageError = $state<string | null>(null);
	readonly ids = new SvelteSet<string>();
	#profileId = $state<string | null>(null);
	#epoch = 0;

	constructor() {
		onPanicActivated(() => {
			void this.invalidateSession();
		});
	}

	get profileId(): string | null {
		return this.#profileId;
	}

	#apply(raw: unknown): LockedChatsStatus | null {
		const parsed = lockedStatusSchema.safeParse(raw);
		if (!parsed.success) return null;
		this.hasLockedChats = parsed.data.hasLockedChats;
		this.authorized = parsed.data.authorized;
		this.storageError = parsed.data.storageError;
		this.ids.clear();
		if (parsed.data.authorized && parsed.data.conversationIds) {
			for (const id of parsed.data.conversationIds) this.ids.add(id);
		}
		return parsed.data;
	}

	async loadStatus(profileId: string): Promise<void> {
		const id = String(profileId);
		const changed = untrack(() => this.#profileId !== id);
		if (changed) {
			await this.invalidateSession();
			untrack(() => {
				this.#profileId = id;
			});
		}
		const epoch = ++this.#epoch;
		try {
			const raw = await invoke("chat_lock_status", { profileId: id });
			if (epoch !== this.#epoch || this.#profileId !== id) return;
			this.#apply(raw);
		} catch {
			if (epoch !== this.#epoch) return;
			this.authorized = false;
			this.ids.clear();
		}
	}

	isLocked(conversationId: string): boolean {
		return this.ids.has(conversationId);
	}

	async checkLockedRemote(conversationId: string): Promise<boolean> {
		const profileId = this.#profileId;
		if (!profileId) return false;
		try {
			return await invoke<boolean>("chat_lock_is_conversation_locked", {
				profileId,
				conversationId,
			});
		} catch {
			// Fail closed when lock status cannot be read reliably.
			return true;
		}
	}

	async authorizeWithPin(pinCode: string): Promise<void> {
		const profileId = this.#profileId;
		if (!profileId) throw new Error("missing-profile");
		const raw = await invoke("chat_lock_authorize_pin", {
			profileId,
			pinCode,
		});
		if (this.#profileId !== profileId) return;
		this.#apply(raw);
	}

	async authorizeWithBiometric({
		title,
		subtitle,
		cancelLabel,
	}: {
		title: string;
		subtitle: string;
		cancelLabel: string;
	}): Promise<void> {
		const profileId = this.#profileId;
		if (!profileId) throw new Error("missing-profile");
		const raw = await invoke("chat_lock_authorize_biometric", {
			profileId,
			title,
			subtitle,
			cancelLabel,
		});
		if (this.#profileId !== profileId) return;
		this.#apply(raw);
	}

	async lockConversation({
		conversationId,
		pinCode,
	}: {
		conversationId: string;
		pinCode?: string;
	}): Promise<void> {
		const profileId = this.#profileId;
		if (!profileId) throw new Error("missing-profile");
		const raw = await invoke("chat_lock_add", {
			profileId,
			conversationId,
			pinCode: pinCode ?? null,
		});
		if (this.#profileId !== profileId) return;
		this.#apply(raw);
	}

	async unlockConversationPermanently({
		conversationId,
		pinCode,
	}: {
		conversationId: string;
		pinCode?: string;
	}): Promise<void> {
		const profileId = this.#profileId;
		if (!profileId) throw new Error("missing-profile");
		const raw = await invoke("chat_lock_remove", {
			profileId,
			conversationId,
			pinCode: pinCode ?? null,
		});
		if (this.#profileId !== profileId) return;
		this.#apply(raw);
	}

	async invalidateSession(): Promise<void> {
		this.#epoch += 1;
		this.authorized = false;
		this.ids.clear();
		await invoke("chat_lock_invalidate_session").catch(() => {});
	}

	async clearForAccountSwitch(): Promise<void> {
		await this.invalidateSession();
		this.#profileId = null;
		this.hasLockedChats = false;
		this.storageError = null;
	}
}

export const lockedChatsStore = new LockedChatsStore();
