import type { SubpageRoute } from "#lib/components/shared/SubpageScreen.svelte";

export const SETTINGS = "/settings";

const base = "/(protected)/(navbar)/settings/(subpage)";

export const settingsSubpages: Readonly<Record<string, SubpageRoute>> = {
	[`${base}/account`]: {
		title: "settings.subpage.titles.account",
		back: "/settings",
	},
	[`${base}/account/privacy`]: {
		title: "settings.subpage.titles.privacy",
		back: "/settings/account",
	},
	[`${base}/account/blocked`]: {
		title: "settings.subpage.titles.blocked",
		back: "/settings/account",
	},
	[`${base}/account/hidden`]: {
		title: "settings.subpage.titles.hidden",
		back: "/settings/account",
	},
	[`${base}/albums`]: {
		title: "settings.subpage.titles.albums",
		back: "/settings",
		wide: true,
	},
	[`${base}/albums/new`]: {
		title: "settings.subpage.titles.newAlbum",
		back: "/settings/albums",
	},
	[`${base}/albums/[albumId]`]: {
		title: "settings.subpage.titles.editAlbum",
		back: "/settings/albums",
	},
	[`${base}/app`]: {
		title: "settings.subpage.titles.app",
		back: "/settings",
	},
	[`${base}/app/language`]: {
		title: "settings.subpage.titles.language",
		back: "/settings/app",
	},
	[`${base}/app/display`]: {
		title: "settings.app.sections.display",
		back: "/settings/app/appearance",
	},
	[`${base}/app/notifications`]: {
		title: "settings.subpage.titles.notifications",
		back: "/settings/app/appearance",
	},
	[`${base}/app/privacy`]: {
		title: "settings.app.sections.privacy",
		back: "/settings/app",
	},
	[`${base}/app/security`]: {
		title: "settings.app.sections.security",
		back: "/settings",
	},
	[`${base}/app/security/dashboard`]: {
		title: "settings.app.sections.privacyDashboard",
		back: "/settings/app",
	},
	[`${base}/app/security/screenshot-protection`]: {
		title: "settings.app.sections.screenshotProtection",
		back: "/settings/app/security",
	},
	[`${base}/app/security/recent-apps-privacy`]: {
		title: "settings.app.sections.recentAppsPrivacy",
		back: "/settings/app/security",
	},
	[`${base}/app/security/panic-mode`]: {
		title: "settings.app.sections.panicMode",
		back: "/settings/app/security",
	},
	[`${base}/app/security/private-notifications`]: {
		title: "settings.app.sections.privateNotifications",
		back: "/settings/app/security",
	},
	[`${base}/app/security/app-lock`]: {
		title: "settings.app.sections.appLock",
		back: "/settings/app/security",
	},
	[`${base}/app/quick-replies`]: {
		title: "settings.app.sections.quickReplies",
		back: "/settings/app",
	},
	[`${base}/app/translation`]: {
		title: "settings.app.sections.translation",
		back: "/settings/app/appearance",
	},
	[`${base}/app/saved-locations`]: {
		title: "settings.app.sections.savedLocations",
		back: "/settings/app/display",
	},
	[`${base}/app/appearance`]: {
		title: "settings.app.sections.appearance",
		back: "/settings",
	},
	[`${base}/app/storage`]: {
		title: "settings.app.sections.storage",
		back: "/settings",
	},
	[`${base}/app/downloads`]: {
		title: "settings.app.sections.downloads",
		back: "/settings/app/storage",
	},
	[`${base}/app/backup`]: {
		title: "settings.app.sections.backup",
		back: "/settings/app/storage",
	},
	[`${base}/app/network`]: {
		title: "settings.app.sections.network",
		back: "/settings/app/storage",
	},
	[`${base}/app/custom-update`]: {
		title: "settings.customUpdate.title",
		back: "/settings/app/storage",
	},
	[`${base}/app/accounts`]: {
		title: "settings.app.sections.accounts",
		back: "/settings",
	},
	[`${base}/app/developer`]: {
		title: "settings.app.sections.developer",
		back: "/settings",
	},
	[`${base}/app/demo`]: {
		title: "settings.app.sections.demoMode",
		back: "/settings/app",
	},
	[`${base}/app/discreet-icon`]: {
		title: "settings.app.discreetAppIcon.title",
		back: "/settings/app",
		wide: true,
	},
	[`${base}/app/updates`]: {
		title: "settings.app.sections.updates",
		back: "/settings/app",
	},
	[`${base}/app/credits`]: {
		title: "settings.subpage.titles.credits",
		back: "/settings/app",
	},
	[`${base}/profile`]: {
		title: "settings.subpage.titles.profile",
		back: "/settings",
	},
};

export function settingsTrail(path: string): string[] {
	const route = settingsSubpages[`${base}${path.slice(SETTINGS.length)}`];
	return route === undefined ? [path] : [...settingsTrail(route.back), path];
}
