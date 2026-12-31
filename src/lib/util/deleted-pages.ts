import { afterNavigate, beforeNavigate } from "$app/navigation";
import { page } from "$app/state";

import { registerAccountCache } from "#lib/api/account-caches.ts";
import {
	isBlockedChatPathname,
	resolvePostBlockDestination,
} from "#lib/chat/block-invalidation.ts";
import { earlierPathnames, returnTo } from "#lib/util/history.ts";

const parentsOfDeleted = new Map<string, string>();

registerAccountCache({ reset: () => parentsOfDeleted.clear() });

function pageKey(pathname: string): string {
	try {
		return decodeURIComponent(pathname);
	} catch {
		return pathname;
	}
}

export function isDeleted(pathname: string | null): boolean {
	return pathname !== null && parentsOfDeleted.has(pageKey(pathname));
}

export function leaveDeletedPages({
	pathnames,
	parent,
}: {
	pathnames: string[];
	parent: string;
}): void {
	for (const pathname of pathnames)
		parentsOfDeleted.set(pageKey(pathname), parent);
	if (isDeleted(page.url.pathname)) returnTo(parent);
}

function skipBackPast({
	delta,
	parent,
}: {
	delta: number;
	parent: string;
}): () => void {
	const steps = earlierPathnames().findIndex(
		(pathname) => !isDeleted(pathname) && !isBlockedChatPathname(pathname),
	);
	if (steps < 0) return () => returnTo(parent);
	return () => history.go(delta - steps - 1);
}

function onceReverted(skip: () => void): void {
	addEventListener(
		"popstate",
		() => {
			if (location.pathname === page.url.pathname) skip();
		},
		{ once: true },
	);
}

export function guardDeletedPages(): void {
	beforeNavigate((navigation) => {
		if (!navigation.to) return;
		const targetPath = navigation.to.url.pathname;
		const blockedChat = isBlockedChatPathname(targetPath);
		const parent =
			parentsOfDeleted.get(pageKey(targetPath)) ??
			(blockedChat
				? resolvePostBlockDestination(earlierPathnames())
				: undefined);
		if (parent === undefined) return;
		if (navigation.type !== "popstate") return;

		// Synchronously cancel popstate before SvelteKit can render a single
		// frame of the deleted or confirmed-blocked conversation route.
		navigation.cancel();
		if (navigation.delta < 0)
			onceReverted(skipBackPast({ delta: navigation.delta, parent }));
	});
	afterNavigate(({ to }) => {
		if (to) parentsOfDeleted.delete(pageKey(to.url.pathname));
	});
}
