import { invoke } from "@tauri-apps/api/core";
import { untrack } from "svelte";
import z from "zod";

import { registerAccountCache } from "#lib/api/account-caches.ts";
import {
	defaultFilters,
	type GridSearchFilters,
	gridSearchFiltersSchema,
} from "#lib/model/browse/grid/filters.ts";

export const PRESETS_SCHEMA_VERSION = 1;
export const MAX_PRESETS = 50;
export const MAX_PRESET_NAME_LEN = 80;

export const filterPresetSchema = z.object({
	id: z.string().min(1).max(128),
	name: z.string().trim().min(1).max(MAX_PRESET_NAME_LEN),
	filters: gridSearchFiltersSchema,
	createdAt: z.number(),
	updatedAt: z.number(),
});

export const filterPresetsRecordSchema = z.object({
	version: z.literal(PRESETS_SCHEMA_VERSION),
	profileId: z.string(),
	presets: z.array(filterPresetSchema).max(MAX_PRESETS),
});

export type FilterPreset = z.infer<typeof filterPresetSchema>;

export function cloneFilters(filters: GridSearchFilters): GridSearchFilters {
	const parsed = gridSearchFiltersSchema.safeParse(filters);
	return structuredClone(parsed.success ? parsed.data : defaultFilters);
}

export function sanitizePresetName(raw: string): string | null {
	const trimmed = raw.trim();
	if (!trimmed || trimmed.length > MAX_PRESET_NAME_LEN) return null;
	return trimmed;
}

class FilterPresetsStore {
	presets = $state<FilterPreset[]>([]);
	activePresetId = $state<string | null>(null);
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
				this.presets = [];
				this.activePresetId = null;
				this.loaded = false;
			}
		});
		const epoch = ++this.#epoch;
		try {
			const raw = await invoke("browse_presets_load", { profileId: id });
			if (epoch !== this.#epoch || this.#profileId !== id) return;
			const parsed = filterPresetsRecordSchema.safeParse(raw);
			this.presets = parsed.success ? parsed.data.presets : [];
			this.loaded = true;
		} catch {
			if (epoch !== this.#epoch) return;
			this.presets = [];
			this.loaded = true;
		}
	}

	async createPreset({
		name,
		filters,
	}: {
		name: string;
		filters: GridSearchFilters;
	}): Promise<FilterPreset | null> {
		const cleanName = sanitizePresetName(name);
		if (
			!cleanName ||
			!this.#profileId ||
			this.presets.length >= MAX_PRESETS
		) {
			return null;
		}
		const ts = Date.now();
		const preset: FilterPreset = {
			id: `preset-${crypto.randomUUID()}`,
			name: cleanName,
			filters: cloneFilters(filters),
			createdAt: ts,
			updatedAt: ts,
		};
		this.presets = [...this.presets, preset];
		this.activePresetId = preset.id;
		await this.#persist();
		return preset;
	}

	async updatePreset({
		id,
		name,
		filters,
	}: {
		id: string;
		name?: string;
		filters?: GridSearchFilters;
	}): Promise<boolean> {
		const index = this.presets.findIndex((p) => p.id === id);
		if (index === -1) return false;
		const current = this.presets[index]!;
		const cleanName =
			name === undefined ? current.name : sanitizePresetName(name);
		if (!cleanName) return false;
		const next = [...this.presets];
		next[index] = {
			...current,
			name: cleanName,
			filters: filters ? cloneFilters(filters) : current.filters,
			updatedAt: Date.now(),
		};
		this.presets = next;
		await this.#persist();
		return true;
	}

	async duplicatePreset(id: string): Promise<FilterPreset | null> {
		const source = this.presets.find((p) => p.id === id);
		if (!source || this.presets.length >= MAX_PRESETS) return null;
		const copyName = `${source.name} Copy`.slice(0, MAX_PRESET_NAME_LEN);
		return await this.createPreset({
			name: copyName,
			filters: cloneFilters(source.filters),
		});
	}

	async deletePreset(id: string): Promise<void> {
		this.presets = this.presets.filter((p) => p.id !== id);
		// Keep currently applied filters; only remove active preset association.
		if (this.activePresetId === id) this.activePresetId = null;
		await this.#persist();
	}

	applyPreset(
		id: string,
		apply: (filters: GridSearchFilters) => void,
	): boolean {
		const preset = this.presets.find((p) => p.id === id);
		if (!preset) return false;
		const parsed = gridSearchFiltersSchema.safeParse(preset.filters);
		if (!parsed.success) return false;
		this.activePresetId = preset.id;
		apply(structuredClone(parsed.data));
		return true;
	}

	clearActiveAssociation(): void {
		this.activePresetId = null;
	}

	clearForAccountSwitch(): void {
		this.#epoch += 1;
		this.#profileId = null;
		this.presets = [];
		this.activePresetId = null;
		this.loaded = false;
	}

	async #persist(): Promise<void> {
		const profileId = this.#profileId;
		if (!profileId) return;
		const saved = await invoke("browse_presets_save", {
			profileId,
			record: {
				version: PRESETS_SCHEMA_VERSION,
				profileId,
				presets: this.presets,
			},
		});
		const parsed = filterPresetsRecordSchema.safeParse(saved);
		if (parsed.success && this.#profileId === profileId) {
			this.presets = parsed.data.presets;
		}
	}
}

export const filterPresetsStore = new FilterPresetsStore();
