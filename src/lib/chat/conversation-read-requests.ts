import {
	accountEpoch,
	isAccountEpochCurrent,
} from "#lib/api/account-caches.ts";
import { showErrorToast } from "#lib/api/error-toast.ts";
import { markConversationAsRead } from "#lib/api/messaging/conversations.ts";
import {
	isConversationBlocked,
	isUnauthorizedAction403,
} from "#lib/chat/block-invalidation.ts";
import { t } from "#lib/i18n/index.ts";
import type { Conversation } from "#lib/model/messaging/conversations.ts";

type Restore = () => void;

export class ConversationReadRequests {
	readonly #waiting = new Map<string, Restore[]>();
	readonly #sending = new Set<string>();
	readonly #snapshots = new Map<string, number>();
	readonly #unlistedUnread = new Set<string>();
	readonly #epoch = accountEpoch();

	noteSnapshot(conversationId: string): void {
		this.#snapshots.set(
			conversationId,
			(this.#snapshots.get(conversationId) ?? 0) + 1,
		);
	}

	/** Cancels pending/queued read receipts for an invalidated or blocked conversation. */
	invalidateConversation(conversationId: string): void {
		this.#waiting.delete(conversationId);
		this.#unlistedUnread.delete(conversationId);
		this.noteSnapshot(conversationId);
	}

	read(entry: Conversation): Promise<void> {
		const { conversationId } = entry.data;
		if (
			isConversationBlocked(conversationId) ||
			!isAccountEpochCurrent(this.#epoch)
		) {
			return Promise.resolve();
		}
		const cleared = entry.data.unreadCount;
		if (cleared === 0) return Promise.resolve();
		entry.data.unreadCount = 0;
		const snapshot = this.#snapshots.get(conversationId);
		return this.#queue(conversationId, () => {
			if (
				!isConversationBlocked(conversationId) &&
				isAccountEpochCurrent(this.#epoch) &&
				this.#snapshots.get(conversationId) === snapshot
			) {
				entry.data.unreadCount += cleared;
			}
		});
	}

	noteUnlistedUnread(conversationId: string): void {
		if (isConversationBlocked(conversationId)) return;
		this.#unlistedUnread.add(conversationId);
	}

	readUnlisted(conversationId: string): Promise<void> {
		if (
			isConversationBlocked(conversationId) ||
			!isAccountEpochCurrent(this.#epoch)
		) {
			this.#unlistedUnread.delete(conversationId);
			return Promise.resolve();
		}
		if (!this.#unlistedUnread.delete(conversationId))
			return Promise.resolve();
		return this.#queue(conversationId, () => {
			if (!isConversationBlocked(conversationId)) {
				this.#unlistedUnread.add(conversationId);
			}
		});
	}

	#queue(conversationId: string, restore: Restore): Promise<void> {
		const waiting = this.#waiting.get(conversationId) ?? [];
		waiting.push(restore);
		this.#waiting.set(conversationId, waiting);
		if (this.#sending.has(conversationId)) return Promise.resolve();
		return this.#send(conversationId);
	}

	async #send(conversationId: string): Promise<void> {
		this.#sending.add(conversationId);
		try {
			for (
				let batch = this.#take(conversationId);
				batch.length > 0;
				batch = this.#take(conversationId)
			) {
				if (
					isConversationBlocked(conversationId) ||
					!isAccountEpochCurrent(this.#epoch)
				) {
					return;
				}
				try {
					await markConversationAsRead({ conversationId });
				} catch (error) {
					// If account switched or conversation became blocked while in flight,
					// treat matching 403 unauthorized_action as a terminal obsolete operation.
					if (
						!isAccountEpochCurrent(this.#epoch) ||
						(isConversationBlocked(conversationId) &&
							isUnauthorizedAction403(error))
					) {
						this.#waiting.delete(conversationId);
						return;
					}
					console.error(error);
					showErrorToast({
						label: t("chat.conversations.errors.markReadFailed"),
						error,
					});
					for (const restore of [
						...batch,
						...this.#take(conversationId),
					])
						restore();
					return;
				}
			}
		} finally {
			this.#sending.delete(conversationId);
		}
	}

	#take(conversationId: string): Restore[] {
		const batch = this.#waiting.get(conversationId) ?? [];
		this.#waiting.delete(conversationId);
		return batch;
	}
}
