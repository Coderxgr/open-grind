import { invoke } from "@tauri-apps/api/core";
import z from "zod";

import { clearAccountCaches } from "#lib/api/account-caches.ts";
import { inboxLastViewed } from "#lib/chat/inbox-last-viewed.svelte.ts";
import { tapsLastViewed } from "#lib/interest/taps-last-viewed.ts";

export const MAX_ACCOUNTS = 10;

export const sessionStateSchema = z.enum([
	"active",
	"disconnected",
	"expired",
	"auth-required",
]);

export const accountRecordSchema = z.object({
	localId: z.string(),
	remoteProfileId: z.string(),
	displayName: z.string(),
	avatarHash: z.string().nullable().default(null),
	authProvider: z.string().default("unknown"),
	maskedIdentifier: z.string(),
	credentialRef: z.string(),
	sessionState: z.string(),
	createdAt: z.number(),
	lastUsedAt: z.number(),
	lastRefreshedAt: z.number(),
});

export const accountsRegistrySchema = z.object({
	version: z.number(),
	activeAccountId: z.string().nullable(),
	pendingRestoreAccountId: z.string().nullable().default(null),
	accounts: z.array(accountRecordSchema),
});

export type AccountRecord = z.infer<typeof accountRecordSchema>;
export type AccountsRegistry = z.infer<typeof accountsRegistrySchema>;

const removeResultSchema = z.object({
	registry: accountsRegistrySchema,
	removedWasActive: z.boolean(),
	switchedTo: z.string().nullable(),
	requiresSignIn: z.boolean(),
});

const EMPTY_REGISTRY: AccountsRegistry = {
	version: 1,
	activeAccountId: null,
	pendingRestoreAccountId: null,
	accounts: [],
};

function clearLocalSessionViews(): void {
	for (const marker of [inboxLastViewed, tapsLastViewed]) {
		marker.clearStored();
	}
	clearAccountCaches();
}

class AccountsStore {
	registry = $state<AccountsRegistry>(EMPTY_REGISTRY);
	loaded = $state(false);
	switching = $state(false);

	readonly accounts = $derived(this.registry.accounts);
	readonly activeAccount = $derived(
		this.registry.accounts.find(
			(a) => a.localId === this.registry.activeAccountId,
		) ?? null,
	);
	readonly inactiveAccounts = $derived(
		[...this.registry.accounts]
			.filter((a) => a.localId !== this.registry.activeAccountId)
			.sort((a, b) => b.lastUsedAt - a.lastUsedAt),
	);
	readonly mostRecentInactive = $derived(this.inactiveAccounts[0] ?? null);
	readonly hasMultipleAccounts = $derived(this.registry.accounts.length > 1);
	readonly canAddMore = $derived(
		this.registry.accounts.length < MAX_ACCOUNTS,
	);

	#accept(raw: unknown): AccountsRegistry {
		const parsed = accountsRegistrySchema.safeParse(raw);
		if (parsed.success) {
			this.registry = parsed.data;
			this.loaded = true;
		}
		return this.registry;
	}

	async load(): Promise<AccountsRegistry> {
		try {
			const raw = await invoke("accounts_load");
			return this.#accept(raw);
		} catch {
			this.loaded = true;
			return this.registry;
		}
	}

	async syncActiveProfile({
		remoteProfileId,
		displayName,
		avatarHash,
	}: {
		remoteProfileId: string;
		displayName: string;
		avatarHash: string | null;
	}): Promise<void> {
		if (!remoteProfileId || !displayName.trim()) return;
		try {
			const raw = await invoke("accounts_sync_profile", {
				remoteProfileId,
				displayName,
				avatarHash,
			});
			this.#accept(raw);
		} catch {
			// Non-fatal metadata refresh.
		}
	}

	async prepareAddAccount(): Promise<boolean> {
		if (!this.canAddMore || this.switching) return false;
		this.switching = true;
		try {
			const raw = await invoke("accounts_prepare_add");
			this.#accept(raw);
			clearLocalSessionViews();
			return true;
		} catch {
			return false;
		} finally {
			this.switching = false;
		}
	}

	async completeAddAccount({
		authProvider = "unknown",
		identifierHint,
	}: {
		authProvider?: string;
		identifierHint?: string | null;
	} = {}): Promise<AccountsRegistry> {
		const raw = await invoke("accounts_complete_add", {
			authProvider,
			identifierHint: identifierHint ?? null,
		});
		return this.#accept(raw);
	}

	async cancelAddAccount(): Promise<boolean> {
		if (this.switching) return false;
		this.switching = true;
		try {
			const raw = await invoke("accounts_cancel_add");
			this.#accept(raw);
			clearLocalSessionViews();
			await invoke("security_restart_app");
			return true;
		} catch {
			return false;
		} finally {
			this.switching = false;
		}
	}

	async switchTo(
		targetLocalId: string,
	): Promise<"ok" | "auth-required" | "error"> {
		if (this.switching) return "error";
		if (targetLocalId === this.registry.activeAccountId) return "ok";
		this.switching = true;
		try {
			const raw = await invoke("accounts_switch", { targetLocalId });
			this.#accept(raw);
			clearLocalSessionViews();
			await invoke("security_restart_app");
			return "ok";
		} catch (error) {
			const msg =
				typeof error === "string"
					? error
					: ((error as { message?: string } | null)?.message ?? "");
			if (msg.includes("auth-required")) {
				await this.load();
				return "auth-required";
			}
			return "error";
		} finally {
			this.switching = false;
		}
	}

	async removeAccount(
		localId: string,
	): Promise<{
		removedWasActive: boolean;
		switchedTo: string | null;
		requiresSignIn: boolean;
	}> {
		const raw = await invoke("accounts_remove", { localId });
		const parsed = removeResultSchema.parse(raw);
		this.registry = parsed.registry;
		if (parsed.removedWasActive) {
			clearLocalSessionViews();
			if (parsed.switchedTo) {
				await invoke("security_restart_app");
			}
		}
		return {
			removedWasActive: parsed.removedWasActive,
			switchedTo: parsed.switchedTo,
			requiresSignIn: parsed.requiresSignIn,
		};
	}

	async signOutAll(): Promise<void> {
		await invoke("accounts_sign_out_all");
		this.registry = EMPTY_REGISTRY;
		clearLocalSessionViews();
	}
}

export const accountsStore = new AccountsStore();
