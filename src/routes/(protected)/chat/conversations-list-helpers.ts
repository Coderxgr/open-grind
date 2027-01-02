import { tick } from "svelte";

import type { RovingKey } from "#lib/util/roving-focus-state.svelte.ts";

export const SOLE_ROW_CELL =
	'[data-slot="conversation-placeholder"], [data-slot="profile-item-selection-toggle"]';
export const CONVERSATION_LINK = '[data-slot="profile-item-link"]';
export const ROW_CELLS = 'a[href], [data-slot="conversation-actions"]';

export function rowCells(row: HTMLElement): HTMLElement[] {
	const sole = row.querySelector<HTMLElement>(SOLE_ROW_CELL);
	if (sole !== null) return [sole];
	return [...row.querySelectorAll<HTMLElement>(ROW_CELLS)].filter(
		(cell) => cell.getClientRects().length > 0,
	);
}

export function rowOf(
	rows: HTMLDivElement | null,
	conversationId: RovingKey,
): HTMLElement | null {
	return (
		rows?.querySelector<HTMLElement>(
			`[data-conversation-id="${CSS.escape(String(conversationId))}"]`,
		) ?? null
	);
}

export async function compensateScrollPadding(
	getContainer: () => HTMLDivElement | null,
): Promise<void> {
	const beforeEl = getContainer();
	if (!beforeEl) return;
	const paddingBefore = parseFloat(getComputedStyle(beforeEl).paddingTop);
	const scrollBefore = beforeEl.scrollTop;
	await tick();
	const afterEl = getContainer();
	if (!afterEl) return;
	const delta =
		parseFloat(getComputedStyle(afterEl).paddingTop) - paddingBefore;
	if (delta !== 0) {
		afterEl.scrollTop = Math.max(0, scrollBefore + delta);
	}
}
