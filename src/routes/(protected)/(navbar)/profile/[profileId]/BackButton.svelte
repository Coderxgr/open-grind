<script lang="ts">
	import { page } from "$app/state";
	import ArrowLeftIcon from "phosphor-svelte/lib/ArrowLeftIcon";

	import { isProfileViewable } from "#lib/api/users/profile-viewability.ts";
	import {
		conversationContainsProfile,
		resolvePostBlockDestination,
	} from "#lib/chat/block-invalidation.ts";
	import BackLink from "#lib/components/navigation/BackLink.svelte";
	import { t } from "#lib/i18n/index.ts";
	import { earlierPathnames, returnTo } from "#lib/util/history.ts";
	import { topChrome } from "#lib/util/screen-chrome.svelte.ts";

	function navigateBackAfterPossibleBlock(): boolean {
		const rawId = page.params.profileId;
		const profileId = rawId ? Number(rawId) : Number.NaN;
		if (!Number.isFinite(profileId) || isProfileViewable(profileId)) {
			return false;
		}
		const behind = earlierPathnames();
		const prev = behind[0];
		if (!prev || !prev.startsWith("/chat/")) return false;
		const convId = decodeURIComponent(
			prev.slice("/chat/".length).split("?")[0] ?? "",
		);
		if (!conversationContainsProfile(convId, profileId)) return false;
		// Preserve exact originating screen (e.g. /interest, /chat, /, etc.).
		returnTo(resolvePostBlockDestination(behind, profileId));
		return true;
	}
</script>

<nav aria-label={t("profile.backButton.a11y.navigation")}>
	<BackLink
		href="/"
		onBeforeBack={navigateBackAfterPossibleBlock}
		{@attach topChrome}
		class="fixed top-[calc(0.75rem+var(--safe-area-top))] left-[calc(0.75rem+var(--safe-area-left))] z-20 flex media-disc items-center justify-center"
	>
		<ArrowLeftIcon weight="bold" class="size-6" />
	</BackLink>
</nav>
