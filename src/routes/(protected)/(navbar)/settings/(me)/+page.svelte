<script lang="ts">
	import { page } from "$app/state";
	import CaretRightIcon from "phosphor-svelte/lib/CaretRightIcon";
	import DatabaseIcon from "phosphor-svelte/lib/DatabaseIcon";
	import GearIcon from "phosphor-svelte/lib/GearIcon";
	import IdentificationCardIcon from "phosphor-svelte/lib/IdentificationCardIcon";
	import PaletteIcon from "phosphor-svelte/lib/PaletteIcon";
	import ShieldCheckIcon from "phosphor-svelte/lib/ShieldCheckIcon";
	import UserCircleIcon from "phosphor-svelte/lib/UserCircleIcon";
	import WrenchIcon from "phosphor-svelte/lib/WrenchIcon";

	import PageTitle from "#lib/components/shared/PageTitle.svelte";
	import { t } from "#lib/i18n/index.ts";
	import { scrollsToTopOnStatusBarTap } from "#lib/platform/status-bar-tap.ts";
	import { RovingFocusState } from "#lib/util/roving-focus-state.svelte.ts";
	import AlbumsLink from "./AlbumsLink.svelte";
	import ProfileLink from "./ProfileLink.svelte";
	import SignOutButton from "./SignOutButton.svelte";

	const { data }: import("./$types").PageProps = $props();

	const PREFERENCES = $derived([
		{
			key: "editProfile",
			href: "/settings/profile",
			label: t("settings.me.rows.editProfile"),
			icon: IdentificationCardIcon,
		},
		{
			key: "account",
			href: "/settings/account",
			label: t("settings.me.rows.accountSettings"),
			icon: UserCircleIcon,
		},
		{
			key: "app",
			href: "/settings/app",
			label: t("settings.me.rows.appSettings"),
			icon: GearIcon,
		},
		{
			key: "appearance",
			href: "/settings/app/appearance",
			label: t("settings.me.rows.appearance"),
			icon: PaletteIcon,
		},
		{
			key: "security",
			href: "/settings/app/security",
			label: t("settings.me.rows.security"),
			icon: ShieldCheckIcon,
		},
		{
			key: "advanced",
			href: "/settings/app/storage",
			label: t("settings.me.rows.advanced"),
			icon: DatabaseIcon,
		},
	]);

	const SHOW_DEVELOPER_SETTINGS =
		import.meta.env.DEV || __DEVELOPER_SETTINGS__;

	const LINK_KEYS = [
		"profile",
		"albums",
		"editProfile",
		"account",
		"app",
		"appearance",
		"security",
		"advanced",
		...(SHOW_DEVELOPER_SETTINGS ? ["developer"] : []),
		"signOut",
	];

	const links = new RovingFocusState({
		keys: () => LINK_KEYS,
		orientation: "both",
		openerScope: page.url.pathname,
	});
</script>

<PageTitle page={t("shell.navBar.a11y.me")} />

<main class="screen-nav-host">
	<div
		data-slot="me-scroller"
		class="h-full w-full scroll-pb-nav-clear overflow-y-auto overscroll-none"
		{@attach scrollsToTopOnStatusBarTap}
	>
		<div class="flex w-full p-4 pb-nav-clear">
			<div
				class="m-auto flex w-full max-w-120 flex-col gap-4"
				{@attach links.container}
			>
				<h1 class="px-1 pt-1 text-2xl font-bold tracking-tight">
					{t("settings.me.title")}
				</h1>

				<div class="flex flex-col gap-3">
					<ProfileLink
						id={data.ourProfileId}
						{@attach links.item("profile")}
					/>
					<AlbumsLink
						ourProfileId={data.ourProfileId}
						{@attach links.item("albums")}
					/>
				</div>

				<section class="flex flex-col gap-1.5">
					<h2
						class="px-1 text-xs font-semibold tracking-wider text-muted-foreground uppercase"
					>
						{t("settings.me.sections.preferences")}
					</h2>
					<div
						class="flex flex-col overflow-hidden rounded-2xl border border-border bg-card"
					>
						{#each PREFERENCES as row, idx (row.key)}
							{@const RowIcon = row.icon}
							<a
								href={row.href}
								{@attach links.item(row.key)}
								class={[
									"flex min-h-13 items-center gap-3 px-4 py-3 text-foreground transition-colors hover:bg-muted/60 active:bg-muted",
									{
										"border-b border-border":
											idx < PREFERENCES.length - 1,
									},
								]}
							>
								<RowIcon
									weight="fill"
									class="size-5 shrink-0 text-muted-foreground"
								/>
								<span
									class="min-w-0 flex-1 truncate text-sm font-medium"
								>
									{row.label}
								</span>
								<CaretRightIcon
									class="size-4 shrink-0 text-muted-foreground"
								/>
							</a>
						{/each}
					</div>
				</section>

				{#if SHOW_DEVELOPER_SETTINGS}
					<section class="flex flex-col gap-1.5">
						<h2
							class="px-1 text-xs font-semibold tracking-wider text-muted-foreground uppercase"
						>
							{t("settings.me.sections.developerMode")}
						</h2>
						<a
							href="/settings/app/developer"
							{@attach links.item("developer")}
							class="flex min-h-13 items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3 text-foreground transition-colors hover:bg-muted/60 active:bg-muted"
						>
							<WrenchIcon
								weight="fill"
								class="size-5 shrink-0 text-muted-foreground"
							/>
							<span
								class="min-w-0 flex-1 truncate text-sm font-medium"
							>
								{t("settings.me.rows.developerSettings")}
							</span>
							<CaretRightIcon
								class="size-4 shrink-0 text-muted-foreground"
							/>
						</a>
					</section>
				{/if}

				<div class="pt-1 pb-6">
					<SignOutButton {@attach links.item("signOut")} />
				</div>
			</div>
		</div>
	</div>
</main>
