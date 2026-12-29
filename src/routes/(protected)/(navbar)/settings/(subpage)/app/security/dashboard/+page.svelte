<script lang="ts">
	import CaretRightIcon from "phosphor-svelte/lib/CaretRightIcon";
	import { onMount } from "svelte";

	import { Badge } from "#lib/components/ui/badge/index.ts";
	import { Button } from "#lib/components/ui/button/index.ts";
	import * as Item from "#lib/components/ui/item/index.ts";
	import { t } from "#lib/i18n/index.ts";
	import {
		AUTO_LOCK_TIMEOUT_KEYS,
		NOTIFICATION_PRIVACY_TITLE_KEYS,
		SCREENSHOT_MODE_TITLE_KEYS,
	} from "#lib/security/labels.ts";
	import {
		openSecuritySystemSettings,
		refreshSecurityState,
		securityState,
	} from "#lib/security/security.svelte.ts";

	const snapshot = $derived(securityState());

	onMount(() => {
		void refreshSecurityState();
		const onVisible = () => {
			if (document.visibilityState === "visible") {
				void refreshSecurityState();
			}
		};
		document.addEventListener("visibilitychange", onVisible);
		return () => document.removeEventListener("visibilitychange", onVisible);
	});

	function permissionLabel(id: string): string {
		switch (id) {
			case "notifications":
				return t("settings.security.dashboard.permissions.notifications");
			case "microphone":
				return t("settings.security.dashboard.permissions.microphone");
			case "camera":
				return t("settings.security.dashboard.permissions.camera");
			case "location":
				return t("settings.security.dashboard.permissions.location");
			case "photosMedia":
				return t("settings.security.dashboard.permissions.photosMedia");
			default:
				return id;
		}
	}

	function permissionStatusText(status: string): string {
		switch (status) {
			case "granted":
				return t("settings.security.status.granted");
			case "denied":
				return t("settings.security.status.denied");
			default:
				return t("settings.security.status.notApplicable");
		}
	}

	const protectionRows = $derived([
		{
			label: t("settings.security.dashboard.items.screenshotProtection"),
			value: t(SCREENSHOT_MODE_TITLE_KEYS[snapshot.screenshotMode]),
			href: "/settings/app/security/screenshot-protection",
		},
		{
			label: t("settings.security.dashboard.items.recentAppsPrivacy"),
			value: snapshot.recentAppsPrivacy
				? t("settings.security.status.enabled")
				: t("settings.security.status.disabled"),
			href: "/settings/app/security/recent-apps-privacy",
		},
		{
			label: t("settings.security.dashboard.items.panicMode"),
			value: snapshot.panicModeEnabled
				? t("settings.security.status.enabled")
				: t("settings.security.status.disabled"),
			href: "/settings/app/security/panic-mode",
		},
		{
			label: t("settings.security.dashboard.items.faceDownGesture"),
			value: !snapshot.faceDownSensorAvailable
				? t("settings.security.status.sensorMissing")
				: snapshot.faceDownEnabled
					? t("settings.security.status.enabled")
					: t("settings.security.status.disabled"),
			href: "/settings/app/security/panic-mode",
		},
		{
			label: t("settings.security.dashboard.items.privateNotifications"),
			value: t(
				NOTIFICATION_PRIVACY_TITLE_KEYS[
					snapshot.notificationPrivacyMode
				],
			),
			href: "/settings/app/security/private-notifications",
		},
	]);

	const appLockRows = $derived([
		{
			label: t("settings.security.dashboard.items.appLock"),
			value: snapshot.appLockEnabled
				? t("settings.security.status.enabled")
				: t("settings.security.status.disabled"),
			href: "/settings/app/security/app-lock",
		},
		{
			label: t("settings.security.dashboard.items.pin"),
			value: snapshot.hasPin
				? t("settings.security.status.configured")
				: t("settings.security.status.notSet"),
			href: "/settings/app/security/app-lock",
		},
		{
			label: t("settings.security.dashboard.items.biometric"),
			value: snapshot.biometricEnabled
				? t("settings.security.status.enabled")
				: snapshot.biometricStatus === "available"
					? t("settings.security.status.disabled")
					: t("settings.security.status.unavailable"),
			href: "/settings/app/security/app-lock",
		},
		{
			label: t("settings.security.dashboard.items.autoLockTimeout"),
			value: t(AUTO_LOCK_TIMEOUT_KEYS[snapshot.autoLockTimeout]),
			href: "/settings/app/security/app-lock",
		},
		{
			label: t("settings.security.dashboard.items.lockedChats"),
			value: snapshot.lockedChatsConfigured
				? t("settings.security.status.enabled")
				: t("settings.security.status.notSet"),
			href: "/settings/app/security/app-lock",
		},
	]);
</script>

<p class="px-1 text-sm text-muted-foreground">
	{t("settings.security.dashboard.description")}
</p>

<h2 class="mt-4 px-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
	{t("settings.security.dashboard.sections.protections")}
</h2>
<div class="mt-2 flex flex-col gap-2">
	{#each protectionRows as row (row.label)}
		<Item.Root variant="outline">
			{#snippet child({ props })}
				<a href={row.href} {...props}>
					<Item.Content class="min-w-0">
						<Item.Title class="truncate">{row.label}</Item.Title>
					</Item.Content>
					<Item.Actions class="gap-2">
						<Badge variant="secondary" class="font-normal">
							{row.value}
						</Badge>
						<CaretRightIcon class="size-4 shrink-0" />
					</Item.Actions>
				</a>
			{/snippet}
		</Item.Root>
	{/each}
</div>

<h2 class="mt-5 px-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
	{t("settings.security.dashboard.sections.appLock")}
</h2>
<div class="mt-2 flex flex-col gap-2">
	{#each appLockRows as row (row.label)}
		<Item.Root variant="outline">
			{#snippet child({ props })}
				<a href={row.href} {...props}>
					<Item.Content class="min-w-0">
						<Item.Title class="truncate">{row.label}</Item.Title>
					</Item.Content>
					<Item.Actions class="gap-2">
						<Badge variant="secondary" class="font-normal">
							{row.value}
						</Badge>
						<CaretRightIcon class="size-4 shrink-0" />
					</Item.Actions>
				</a>
			{/snippet}
		</Item.Root>
	{/each}
</div>

<h2 class="mt-5 px-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
	{t("settings.security.dashboard.sections.permissions")}
</h2>
<div class="mt-2 flex flex-col gap-2">
	{#each snapshot.permissions as perm (perm.id)}
		<Item.Root variant="outline">
			<Item.Content class="min-w-0">
				<Item.Title class="truncate">
					{permissionLabel(perm.id)}
				</Item.Title>
			</Item.Content>
			<Item.Actions>
				<Badge
					variant={perm.status === "granted" ? "secondary" : "outline"}
					class="font-normal"
				>
					{permissionStatusText(perm.status)}
				</Badge>
			</Item.Actions>
		</Item.Root>
	{/each}
	<Button
		type="button"
		variant="outline"
		class="mt-1 w-full"
		onclick={() => void openSecuritySystemSettings()}
	>
		{t("settings.security.dashboard.permissions.openSystemSettings")}
	</Button>
</div>
