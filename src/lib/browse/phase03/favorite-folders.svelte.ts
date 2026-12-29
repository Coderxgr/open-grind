import { invoke } from "@tauri-apps/api/core";
import { untrack } from "svelte";
import z from "zod";

import { registerAccountCache } from "#lib/api/account-caches.ts";

export const FAVORITE_FOLDERS_SCHEMA_VERSION = 1;
export const MAX_FOLDERS = 50;
export const MAX_FOLDER_NAME_LEN = 80;
export const FOLDER_ALL = "__all__";
export const FOLDER_UNFILED = "__unfiled__";

export const favoriteFolderSchema = z.object({
	id: z.string().min(1).max(128),
	name: z.string().trim().min(1).max(MAX_FOLDER_NAME_LEN),
	order: z.number(),
	createdAt: z.number(),
});

export const favoriteFoldersRecordSchema = z.object({
	version: z.literal(FAVORITE_FOLDERS_SCHEMA_VERSION),
	profileId: z.string(),
	folders: z.array(favoriteFolderSchema).max(MAX_FOLDERS),
	memberships: z.record(z.string(), z.array(z.string())),
});

export type FavoriteFolder = z.infer<typeof favoriteFolderSchema>;
export type FolderFilter = typeof FOLDER_ALL | typeof FOLDER_UNFILED | string;

export function normalizeFolderName(raw: string): string | null {
	const trimmed = raw.trim();
	if (!trimmed || trimmed.length > MAX_FOLDER_NAME_LEN) return null;
	const lower = trimmed.toLowerCase();
	if (lower === "all" || lower === "unfiled") return null;
	return trimmed;
}

class FavoriteFoldersStore {
	folders = $state<FavoriteFolder[]>([]);
	memberships = $state<Record<string, string[]>>({});
	activeFilter = $state<FolderFilter>(FOLDER_ALL);
	loaded = $state(false);
	#profileId = $state<string | null>(null);
	#epoch = 0;

	constructor() {
		registerAccountCache({ reset: () => this.clearForAccountSwitch() });
	}

	async load(profileId: string): Promise<void> {
		const id = String(profileId);
		untrack(() => {
			if (this.#profileId !== id) {
				this.#profileId = id;
				this.folders = [];
				this.memberships = {};
				this.activeFilter = FOLDER_ALL;
				this.loaded = false;
			}
		});
		const epoch = ++this.#epoch;
		try {
			const raw = await invoke("browse_favorite_folders_load", {
				profileId: id,
			});
			if (epoch !== this.#epoch || this.#profileId !== id) return;
			const parsed = favoriteFoldersRecordSchema.safeParse(raw);
			if (parsed.success) {
				this.folders = parsed.data.folders;
				this.memberships = parsed.data.memberships;
			}
			this.loaded = true;
		} catch {
			if (epoch !== this.#epoch) return;
			this.folders = [];
			this.memberships = {};
			this.loaded = true;
		}
	}

	foldersForProfile(profileId: number | string): string[] {
		return this.memberships[String(profileId)] ?? [];
	}

	matchesFilter(profileId: number | string): boolean {
		if (this.activeFilter === FOLDER_ALL) return true;
		const assigned = this.foldersForProfile(profileId);
		if (this.activeFilter === FOLDER_UNFILED) return assigned.length === 0;
		return assigned.includes(this.activeFilter);
	}

	async createFolder(name: string): Promise<FavoriteFolder | null> {
		const clean = normalizeFolderName(name);
		if (!clean || !this.#profileId || this.folders.length >= MAX_FOLDERS) {
			return null;
		}
		const lower = clean.toLowerCase();
		if (this.folders.some((f) => f.name.toLowerCase() === lower)) {
			return null;
		}
		const folder: FavoriteFolder = {
			id: `folder-${crypto.randomUUID()}`,
			name: clean,
			order: this.folders.length,
			createdAt: Date.now(),
		};
		this.folders = [...this.folders, folder];
		await this.#persist();
		return folder;
	}

	async renameFolder(folderId: string, name: string): Promise<boolean> {
		const clean = normalizeFolderName(name);
		if (!clean) return false;
		const lower = clean.toLowerCase();
		if (
			this.folders.some(
				(f) => f.id !== folderId && f.name.toLowerCase() === lower,
			)
		) {
			return false;
		}
		const index = this.folders.findIndex((f) => f.id === folderId);
		if (index === -1) return false;
		const next = [...this.folders];
		next[index] = { ...next[index]!, name: clean };
		this.folders = next;
		await this.#persist();
		return true;
	}

	async deleteFolder(folderId: string): Promise<void> {
		this.folders = this.folders
			.filter((f) => f.id !== folderId)
			.map((f, order) => ({ ...f, order }));
		const nextMemberships: Record<string, string[]> = {};
		for (const [pid, fids] of Object.entries(this.memberships)) {
			const remaining = fids.filter((id) => id !== folderId);
			if (remaining.length > 0) nextMemberships[pid] = remaining;
		}
		this.memberships = nextMemberships;
		if (this.activeFilter === folderId) this.activeFilter = FOLDER_ALL;
		await this.#persist();
	}

	async setMemberships({
		profileId,
		folderIds,
	}: {
		profileId: number | string;
		folderIds: string[];
	}): Promise<void> {
		const validIds = new Set(this.folders.map((f) => f.id));
		const unique = [...new Set(folderIds.filter((id) => validIds.has(id)))];
		const key = String(profileId);
		const next = { ...this.memberships };
		if (unique.length === 0) delete next[key];
		else next[key] = unique;
		this.memberships = next;
		await this.#persist();
	}

	/**
	 * Authoritative removal only (unfavorite or block confirmed by server).
	 * Never called due to incomplete pagination or temporary network errors.
	 */
	async removeProfileMemberships(profileId: number | string): Promise<void> {
		const key = String(profileId);
		if (!(key in this.memberships)) return;
		const next = { ...this.memberships };
		delete next[key];
		this.memberships = next;
		await this.#persist();
	}

	clearForAccountSwitch(): void {
		this.#epoch += 1;
		this.#profileId = null;
		this.folders = [];
		this.memberships = {};
		this.activeFilter = FOLDER_ALL;
		this.loaded = false;
	}

	async #persist(): Promise<void> {
		const profileId = this.#profileId;
		if (!profileId) return;
		const saved = await invoke("browse_favorite_folders_save", {
			profileId,
			record: {
				version: FAVORITE_FOLDERS_SCHEMA_VERSION,
				profileId,
				folders: this.folders,
				memberships: this.memberships,
			},
		});
		const parsed = favoriteFoldersRecordSchema.safeParse(saved);
		if (parsed.success && this.#profileId === profileId) {
			this.folders = parsed.data.folders;
			this.memberships = parsed.data.memberships;
		}
	}
}

export const favoriteFoldersStore = new FavoriteFoldersStore();
