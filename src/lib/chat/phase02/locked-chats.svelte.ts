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

export type LockedChatsViewState =
	| "INITIALIZING"
	| "AUTHENTICATION_REQUIRED"
	| "AUTHENTICATING"
	| "AUTHENTICATION_FAILED"
	| "AUTHENTICATED_LOADING"
	| "AUTHENTICATED_CONTENT"
	| "AUTHENTICATED_EMPTY"
	| "AUTHENTICATED_ERROR";

export function isLockedGateState(state: LockedChatsViewState | null): boolean {
	return (
		state === "INITIALIZING" ||
		state === "AUTHENTICATION_REQUIRED" ||
		state === "AUTHENTICATING" ||
		state === "AUTHENTICATION_FAILED"
	);
}

class LockedChatsStore {
	hasLockedChats = $state(false);
	authorized = $state(false);
	statusLoaded = $state(false);
	authenticating = $state(false);
	lastAuthFailed = $state(false);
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
		this.statusLoaded = true;
		if (parsed.data.authorized) {
			this.lastAuthFailed = false;
		}
		this.ids.clear();
		if (parsed.data.authorized && parsed.data.conversationIds) {
			for (const id of parsed.data.conversationIds) this.ids.add(id);
		}
		return parsed.data;
	}

	viewState({
		entryCount,
		loading = false,
		error = false,
	}: {
		entryCount: number;
		loading?: boolean;
		error?: boolean;
	}): LockedChatsViewState {
		if (!this.statusLoaded) return "INITIALIZING";
		if (!this.authorized) {
			if (this.authenticating) return "AUTHENTICATING";
			if (this.lastAuthFailed) return "AUTHENTICATION_FAILED";
			return "AUTHENTICATION_REQUIRED";
		}
		if (loading && entryCount === 0) return "AUTHENTICATED_LOADING";
		if (error && entryCount === 0) return "AUTHENTICATED_ERROR";
		if (entryCount === 0) return "AUTHENTICATED_EMPTY";
		return "AUTHENTICATED_CONTENT";
	}

	async loadStatus(profileId: string): Promise<void> {
		const id = String(profileId);
		const changed = untrack(() => this.#profileId !== id);
		if (changed) {
			await this.invalidateSession();
			untrack(() => {
				this.#profileId = id;
				this.statusLoaded = false;
				this.lastAuthFailed = false;
			});
		}
		const epoch = ++this.#epoch;
		try {
			const raw = await invoke("chat_lock_status", { profileId: id });
			if (epoch !== this.#epoch || this.#profileId !== id) return;
			this.#apply(raw);
		} catch {
			if (epoch !== this.#epoch || this.#profileId !== id) return;
			this.authorized = false;
			this.statusLoaded = true;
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
		if (this.authenticating) throw new Error("auth-in-progress");
		const epoch = ++this.#epoch;
		this.authenticating = true;
		this.lastAuthFailed = false;
		try {
			const raw = await invoke("chat_lock_authorize_pin", {
				profileId,
				pinCode,
			});
			if (epoch !== this.#epoch || this.#profileId !== profileId) return;
			const applied = this.#apply(raw);
			if (!applied?.authorized) {
				this.lastAuthFailed = true;
				throw new Error("invalid-pin");
			}
		} catch (error) {
			if (epoch === this.#epoch && this.#profileId === profileId) {
				this.lastAuthFailed = true;
			}
			throw error;
		} finally {
			if (epoch === this.#epoch) {
				this.authenticating = false;
			}
		}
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
		if (this.authenticating) throw new Error("auth-in-progress");
		const epoch = ++this.#epoch;
		this.authenticating = true;
		this.lastAuthFailed = false;
		try {
			const raw = await invoke("chat_lock_authorize_biometric", {
				profileId,
				title,
				subtitle,
				cancelLabel,
			});
			if (epoch !== this.#epoch || this.#profileId !== profileId) return;
			const applied = this.#apply(raw);
			if (!applied?.authorized) {
				this.lastAuthFailed = true;
				throw new Error("biometric-not-authorized");
			}
		} catch (error) {
			if (epoch === this.#epoch && this.#profileId === profileId) {
				this.lastAuthFailed = true;
			}
			throw error;
		} finally {
			if (epoch === this.#epoch) {
				this.authenticating = false;
			}
		}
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
		this.authenticating = false;
		this.lastAuthFailed = false;
		this.ids.clear();
		await invoke("chat_lock_invalidate_session").catch(() => {});
	}

	async clearForAccountSwitch(): Promise<void> {
		await this.invalidateSession();
		this.#profileId = null;
		this.statusLoaded = false;
		this.hasLockedChats = false;
		this.storageError = null;
	}
}

export const lockedChatsStore = new LockedChatsStore();
