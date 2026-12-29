export type StackRelation = "push" | "pop";

export type TrailResolver = (pathname: string) => readonly string[];

export function isAncestorOf({
	ancestor,
	descendant,
	trail,
}: {
	ancestor: string;
	descendant: string;
	trail?: TrailResolver;
}): boolean {
	if (ancestor === descendant) return false;
	if (trail) {
		const path = trail(descendant);
		return path.slice(0, -1).includes(ancestor);
	}
	return descendant.startsWith(`${ancestor}/`);
}

export function stackRelation({
	from,
	to,
	trail,
}: {
	from: string;
	to: string;
	trail?: TrailResolver;
}): StackRelation | null {
	if (from === to) return null;
	if (isAncestorOf({ ancestor: to, descendant: from, trail })) return "pop";
	if (isAncestorOf({ ancestor: from, descendant: to, trail })) return "push";
	return null;
}

export function ancestorsOf<Entry extends { path: string }>(
	entries: Entry[],
	pathname: string,
	trail?: TrailResolver,
): Entry[] {
	return entries.filter((entry) =>
		isAncestorOf({ ancestor: entry.path, descendant: pathname, trail }),
	);
}

export function pushedFromChain({
	pathname,
	earlier,
	trail,
}: {
	pathname: string;
	earlier: (string | null)[];
	trail?: TrailResolver;
}): { path: string }[] {
	const chain: { path: string }[] = [];
	let child = pathname;
	for (const path of earlier) {
		if (
			path === null ||
			stackRelation({ from: path, to: child, trail }) !== "push"
		)
			break;
		chain.unshift({ path });
		child = path;
	}
	return chain;
}
