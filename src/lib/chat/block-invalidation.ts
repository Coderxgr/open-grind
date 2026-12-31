import { registerAccountCache } from "#lib/api/account-caches.ts";
import { asAppError } from "#lib/api/methods.ts";

export type ConversationAvailability =
	| "LOADING"
	| "AVAILABLE"
	| "TEMPORARILY_UNAVAILABLE"
	| "CONFIRMED_UNAVAILABLE"
	| "BLOCK_PENDING"
	| "BLOCK_CONFIRMED"
	| "RECOVERABLE_NETWORK_ERROR";

type ProfileBlockListener = (profileId: number) => void;

const blockedConversationIds = new Set<string>();
const blockedProfileIds = new Set<number>();
const blockListeners = new Set<ProfileBlockListener>();
const unblockListeners = new Set<ProfileBlockListener>();

registerAccountCache({
	reset: () => {
		blockedConversationIds.clear();
		blockedProfileIds.clear();
	},
});

export function markConversationBlocked(conversationId: string): void {
	blockedConversationIds.add(conversationId);
}

export function unmarkConversationBlocked(conversationId: string): void {
	blockedConversationIds.delete(conversationId);
}

export function isConversationBlocked(conversationId: string): boolean {
	return blockedConversationIds.has(conversationId);
}

export function isProfileConfirmedBlocked(profileId: number): boolean {
	return blockedProfileIds.has(profileId);
}

/**
 * Checks both explicit blocked conversation IDs and conversations involving
 * any confirmed-blocked profile ID (even if the conversation was never mounted).
 */
export function isConversationBlockedByProfile(
	conversationId: string,
): boolean {
	if (blockedConversationIds.has(conversationId)) return true;
	const parts = conversationId.split(":");
	if (parts.length !== 2) return false;
	const a = Number(parts[0]);
	const b = Number(parts[1]);
	return (
		(Number.isFinite(a) && blockedProfileIds.has(a)) ||
		(Number.isFinite(b) && blockedProfileIds.has(b))
	);
}

export function blockedChatConversationIdFromPathname(
	pathname: string | null,
): string | null {
	if (!pathname) return null;
	const clean = pathname.split("?")[0] ?? pathname;
	if (!clean.startsWith("/chat/")) return null;
	const rest = clean.slice("/chat/".length);
	if (!rest || rest.includes("/")) return null;
	try {
		return decodeURIComponent(rest);
	} catch {
		return rest;
	}
}

export function isBlockedChatPathname(pathname: string | null): boolean {
	const convId = blockedChatConversationIdFromPathname(pathname);
	return convId !== null && isConversationBlockedByProfile(convId);
}

/**
 * Resolves the exact originating authorized destination when navigating Back
 * after a confirmed Block. Skips `/profile/<blockedId>` and any blocked
 * `/chat/<convId>` entries while preserving `/interest`, `/chat`, `/`, etc.
 */
export function resolvePostBlockDestination(
	earlier: readonly (string | null)[],
	blockedProfileId?: number,
	fallback = "/chat",
): string {
	const profilePath =
		blockedProfileId !== undefined && Number.isFinite(blockedProfileId)
			? `/profile/${blockedProfileId}`
			: null;
	for (const entry of earlier) {
		if (!entry) continue;
		const clean = entry.split("?")[0] ?? entry;
		if (profilePath && clean === profilePath) continue;
		const convId = blockedChatConversationIdFromPathname(clean);
		if (convId !== null) {
			if (
				isConversationBlockedByProfile(convId) ||
				(blockedProfileId !== undefined &&
					conversationContainsProfile(convId, blockedProfileId))
			) {
				continue;
			}
		}
		return clean;
	}
	return fallback;
}

export function notifyProfileBlocked(profileId: number): void {
	blockedProfileIds.add(profileId);
	for (const listener of [...blockListeners]) listener(profileId);
}

export function notifyProfileUnblocked(profileId: number): void {
	blockedProfileIds.delete(profileId);
	for (const listener of [...unblockListeners]) listener(profileId);
}

export function onProfileBlocked(listener: ProfileBlockListener): () => void {
	blockListeners.add(listener);
	return () => {
		blockListeners.delete(listener);
	};
}

export function onProfileUnblocked(listener: ProfileBlockListener): () => void {
	unblockListeners.add(listener);
	return () => {
		unblockListeners.delete(listener);
	};
}

/**
 * Classifies whether an error represents HTTP 403 `urn:gr:err:unauthorized_action`.
 * Callers MUST only suppress warnings when the conversation is ALSO confirmed
 * blocked or unavailable — never globally suppress all HTTP 403 errors.
 */
export function isUnauthorizedAction403(error: unknown): boolean {
	const appError = asAppError(error);
	if (!appError) {
		if (error && typeof error === "object") {
			const e = error as { status?: unknown; message?: unknown };
			const msg = typeof e.message === "string" ? e.message : "";
			return (
				e.status === 403 &&
				msg.includes("urn:gr:err:unauthorized_action")
			);
		}
		return false;
	}
	const raw = JSON.stringify(appError);
	return (
		raw.includes("urn:gr:err:unauthorized_action") ||
		// eslint-disable-next-line no-restricted-syntax -- protocol error string match, not UI copy
		(appError.kind === "Http" && raw.includes("Action not permitted")) ||
		(raw.includes('"403"') && raw.includes("unauthorized_action")) ||
		// eslint-disable-next-line no-restricted-syntax -- protocol error string match, not UI copy
		(raw.includes("403") && raw.includes("Action not permitted"))
	);
}

export function conversationContainsProfile(
	conversationId: string,
	profileId: number,
): boolean {
	const target = String(profileId);
	const parts = conversationId.split(":");
	return parts.length === 2 && (parts[0] === target || parts[1] === target);
}
