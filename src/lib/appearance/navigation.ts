export const CANONICAL_NAV_TABS = [
	"browse",
	"rightNow",
	"interest",
	"inbox",
	"me",
] as const;

export type NavTabId = (typeof CANONICAL_NAV_TABS)[number];

/**
 * Deterministically validates & repairs any persisted navigation tab order
 * into an exact permutation of the 5 canonical tabs.
 * - Drops duplicates and unknown tab IDs
 * - Preserves valid relative order
 * - Appends any missing tabs in canonical default order
 */
export function repairTabOrder(raw: unknown): NavTabId[] {
	if (!Array.isArray(raw)) return [...CANONICAL_NAV_TABS];
	const valid = new Set<string>(CANONICAL_NAV_TABS);
	const seen = new Set<NavTabId>();
	const result: NavTabId[] = [];
	for (const entry of raw) {
		if (typeof entry !== "string" || !valid.has(entry)) continue;
		const id = entry as NavTabId;
		if (!seen.has(id)) {
			seen.add(id);
			result.push(id);
		}
	}
	for (const fallback of CANONICAL_NAV_TABS) {
		if (!seen.has(fallback)) result.push(fallback);
	}
	return result;
}

export function isValidTabPermutation(raw: unknown): raw is NavTabId[] {
	if (!Array.isArray(raw) || raw.length !== CANONICAL_NAV_TABS.length) {
		return false;
	}
	const seen = new Set<string>();
	for (const entry of raw) {
		if (
			typeof entry !== "string" ||
			!(CANONICAL_NAV_TABS as readonly string[]).includes(entry) ||
			seen.has(entry)
		) {
			return false;
		}
		seen.add(entry);
	}
	return true;
}

export function moveTab(
	order: readonly NavTabId[],
	id: NavTabId,
	direction: "up" | "down",
): NavTabId[] {
	const list = repairTabOrder(order);
	const index = list.indexOf(id);
	if (index === -1) return list;
	const target = direction === "up" ? index - 1 : index + 1;
	if (target < 0 || target >= list.length) return list;
	const [item] = list.splice(index, 1);
	list.splice(target, 0, item!);
	return list;
}

/** Generates all 120 valid permutations of the 5 canonical tabs (for automated tests). */
export function generateAllTabPermutations(): NavTabId[][] {
	const out: NavTabId[][] = [];
	const permute = (arr: NavTabId[], prefix: NavTabId[]) => {
		if (arr.length === 0) {
			out.push(prefix);
			return;
		}
		for (let i = 0; i < arr.length; i++) {
			const next = arr.slice(0, i).concat(arr.slice(i + 1));
			permute(next, [...prefix, arr[i]!]);
		}
	};
	permute([...CANONICAL_NAV_TABS], []);
	return out;
}
