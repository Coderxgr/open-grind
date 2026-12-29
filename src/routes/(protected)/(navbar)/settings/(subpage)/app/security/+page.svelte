<script lang="ts">
	import { Badge } from "#lib/components/ui/badge/index.ts";
	import { t } from "#lib/i18n/index.ts";
	import {
		AUTO_LOCK_TIMEOUT_KEYS,
		NOTIFICATION_PRIVACY_TITLE_KEYS,
		SCREENSHOT_MODE_TITLE_KEYS,
	} from "#lib/security/labels.ts";
	import { securityState } from "#lib/security/security.svelte.ts";
	import AppLockSection from "./app-lock/+page.svelte";
	import PanicModeSection from "./panic-mode/+page.svelte";
	import PrivateNotificationsSection from "./private-notifications/+page.svelte";
	import RecentAppsPrivacySection from "./recent-apps-privacy/+page.svelte";
	import ScreenshotProtectionSection from "./screenshot-protection/+page.svelte";

	const snapshot = $derived(securityState());
</script>

<div class="flex flex-col gap-5">
	<section class="flex flex-col gap-2">
		<div class="flex items-center justify-between gap-2 px-1">
			<h2
				class="text-xs font-semibold tracking-wider text-muted-foreground uppercase"
			>
				{t("settings.app.sections.screenshotProtection")}
			</h2>
			<Badge variant="secondary" class="max-w-44 truncate font-normal">
				{t(SCREENSHOT_MODE_TITLE_KEYS[snapshot.screenshotMode])}
			</Badge>
		</div>
		<div class="rounded-2xl border border-border bg-card p-3">
			<ScreenshotProtectionSection />
		</div>
	</section>

	<section class="flex flex-col gap-2">
		<div class="flex items-center justify-between gap-2 px-1">
			<h2
				class="text-xs font-semibold tracking-wider text-muted-foreground uppercase"
			>
				{t("settings.app.sections.recentAppsPrivacy")}
			</h2>
			<Badge variant="secondary" class="font-normal">
				{snapshot.recentAppsPrivacy
					? t("settings.security.status.enabled")
					: t("settings.security.status.disabled")}
			</Badge>
		</div>
		<div class="rounded-2xl border border-border bg-card p-3">
			<RecentAppsPrivacySection />
		</div>
	</section>

	<section class="flex flex-col gap-2">
		<div class="flex items-center justify-between gap-2 px-1">
			<h2
				class="text-xs font-semibold tracking-wider text-muted-foreground uppercase"
			>
				{t("settings.app.sections.panicMode")}
			</h2>
			<Badge variant="secondary" class="font-normal">
				{snapshot.panicModeEnabled
					? t("settings.security.status.enabled")
					: t("settings.security.status.disabled")}
			</Badge>
		</div>
		<div class="rounded-2xl border border-border bg-card p-3">
			<PanicModeSection />
		</div>
	</section>

	<section class="flex flex-col gap-2">
		<div class="flex items-center justify-between gap-2 px-1">
			<h2
				class="text-xs font-semibold tracking-wider text-muted-foreground uppercase"
			>
				{t("settings.app.sections.privateNotifications")}
			</h2>
			<Badge variant="secondary" class="max-w-44 truncate font-normal">
				{t(
					NOTIFICATION_PRIVACY_TITLE_KEYS[
						snapshot.notificationPrivacyMode
					],
				)}
			</Badge>
		</div>
		<div class="rounded-2xl border border-border bg-card p-3">
			<PrivateNotificationsSection />
		</div>
	</section>

	<section class="flex flex-col gap-2">
		<div class="flex items-center justify-between gap-2 px-1">
			<h2
				class="text-xs font-semibold tracking-wider text-muted-foreground uppercase"
			>
				{t("settings.app.sections.appLock")}
			</h2>
			<Badge variant="secondary" class="max-w-44 truncate font-normal">
				{snapshot.appLockEnabled
					? t(AUTO_LOCK_TIMEOUT_KEYS[snapshot.autoLockTimeout])
					: t("settings.security.status.disabled")}
			</Badge>
		</div>
		<div class="rounded-2xl border border-border bg-card p-3">
			<AppLockSection />
		</div>
	</section>
</div>
