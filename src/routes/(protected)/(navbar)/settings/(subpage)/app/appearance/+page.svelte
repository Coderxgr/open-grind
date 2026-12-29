<script lang="ts">
	import BellIcon from "phosphor-svelte/lib/BellIcon";
	import CaretRightIcon from "phosphor-svelte/lib/CaretRightIcon";
	import SlidersHorizontalIcon from "phosphor-svelte/lib/SlidersHorizontalIcon";
	import TranslateIcon from "phosphor-svelte/lib/TranslateIcon";

	import { hapticsAvailable } from "#lib/haptics.ts";
	import { type PlainMessageKey, t } from "#lib/i18n/index.ts";
	import { currentPlatform } from "#lib/platform/os.ts";
	import { helperState } from "#lib/push/helper.ts";
	import { deliversDirectlyOnIos } from "#lib/push/ios-delivery.svelte.ts";
	import ChatAppearanceSection from "./ChatAppearanceSection.svelte";
	import CustomThemeBuilderSection from "./CustomThemeBuilderSection.svelte";
	import DynamicColorsSection from "./DynamicColorsSection.svelte";
	import NavigationStyleSection from "./NavigationStyleSection.svelte";
	import ThemePresetsSection from "./ThemePresetsSection.svelte";
	import TypographyAndMotionSection from "./TypographyAndMotionSection.svelte";

	let helperApplies = $state(false);

	$effect(() => {
		switch (currentPlatform()) {
			case "ios":
				helperState()
					.then((state) => {
						helperApplies = state !== "notApplicable";
					})
					.catch(() => {
						helperApplies = false;
					});
				return;
			case "android":
			case "macos":
			case "windows":
			case "linux":
				return;
		}
	});

	const notificationsDescription = $derived.by((): PlainMessageKey | null => {
		switch (currentPlatform()) {
			case "android":
				return "settings.app.sectionDescriptions.notifications.android";
			case "macos":
			case "windows":
			case "linux":
				return "settings.app.sectionDescriptions.notifications.desktop";
			case "ios":
				if (deliversDirectlyOnIos()) {
					return "settings.app.sectionDescriptions.notifications.android";
				}
				return helperApplies
					? "settings.notifications.helper.title"
					: null;
		}
	});

	const personalizationRows = $derived([
		{
			key: "display",
			href: "/settings/app/display",
			title: t("settings.app.sections.display"),
			description: hapticsAvailable()
				? t("settings.app.sectionDescriptions.display.withHaptics")
				: t("settings.app.sectionDescriptions.display.withoutHaptics"),
			icon: SlidersHorizontalIcon,
		},
		...(notificationsDescription === null
			? []
			: [
					{
						key: "notifications",
						href: "/settings/app/notifications",
						title: t("settings.subpage.titles.notifications"),
						description: t(notificationsDescription),
						icon: BellIcon,
					},
				]),
		{
			key: "translation",
			href: "/settings/app/translation",
			title: t("settings.app.sections.translation"),
			description: t("settings.app.sectionDescriptions.translation"),
			icon: TranslateIcon,
		},
	]);
</script>

<div class="flex flex-col gap-5">
	<section class="flex flex-col gap-3">
		<h2 class="px-1 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
			{t("settings.appearance.sections.appearance")}
		</h2>
		<ThemePresetsSection />
		<CustomThemeBuilderSection />
		<DynamicColorsSection />
		<NavigationStyleSection />
		<TypographyAndMotionSection />
		<ChatAppearanceSection />
	</section>

	<section class="flex flex-col gap-1.5">
		<h2 class="px-1 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
			{t("settings.appearance.sections.personalization")}
		</h2>
		<div class="flex flex-col overflow-hidden rounded-2xl border border-border bg-card">
			{#each personalizationRows as row, idx (row.key)}
				{@const RowIcon = row.icon}
				<a
					href={row.href}
					class={[
						"flex min-h-14 items-center gap-3 px-4 py-3 text-foreground transition-colors hover:bg-muted/60 active:bg-muted",
						{
							"border-b border-border":
								idx < personalizationRows.length - 1,
						},
					]}
				>
					<RowIcon
						weight="fill"
						class="size-5 shrink-0 text-muted-foreground"
					/>
					<div class="min-w-0 flex-1">
						<p class="truncate text-sm font-medium">{row.title}</p>
						<p class="truncate text-xs text-muted-foreground">
							{row.description}
						</p>
					</div>
					<CaretRightIcon class="size-4 shrink-0 text-muted-foreground" />
				</a>
			{/each}
		</div>
	</section>
</div>
