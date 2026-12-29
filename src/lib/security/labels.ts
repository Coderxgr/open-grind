import {
	type PlainMessageKey,
	type t as translateFn,
} from "#lib/i18n/index.ts";
import type {
	AutoLockTimeout,
	NotificationPrivacyMode,
	ScreenshotMode,
} from "./types";

export const SCREENSHOT_MODE_TITLE_KEYS: Record<
	ScreenshotMode,
	PlainMessageKey
> = {
	off: "settings.security.screenshotProtection.modes.off.title",
	sensitive: "settings.security.screenshotProtection.modes.sensitive.title",
	all: "settings.security.screenshotProtection.modes.all.title",
};

export const SCREENSHOT_MODE_DESC_KEYS: Record<
	ScreenshotMode,
	PlainMessageKey
> = {
	off: "settings.security.screenshotProtection.modes.off.description",
	sensitive:
		"settings.security.screenshotProtection.modes.sensitive.description",
	all: "settings.security.screenshotProtection.modes.all.description",
};

export const NOTIFICATION_PRIVACY_TITLE_KEYS: Record<
	NotificationPrivacyMode,
	PlainMessageKey
> = {
	full: "settings.security.privateNotifications.modes.full.title",
	"hide-content":
		"settings.security.privateNotifications.modes.hideContent.title",
	private: "settings.security.privateNotifications.modes.private.title",
};

export const NOTIFICATION_PRIVACY_DESC_KEYS: Record<
	NotificationPrivacyMode,
	PlainMessageKey
> = {
	full: "settings.security.privateNotifications.modes.full.description",
	"hide-content":
		"settings.security.privateNotifications.modes.hideContent.description",
	private: "settings.security.privateNotifications.modes.private.description",
};

export const AUTO_LOCK_TIMEOUT_KEYS: Record<AutoLockTimeout, PlainMessageKey> =
	{
		immediately: "settings.security.appLock.timeout.options.immediately",
		"30s": "settings.security.appLock.timeout.options.after30Seconds",
		"1m": "settings.security.appLock.timeout.options.after1Minute",
		"5m": "settings.security.appLock.timeout.options.after5Minutes",
		"15m": "settings.security.appLock.timeout.options.after15Minutes",
		"30m": "settings.security.appLock.timeout.options.after30Minutes",
	};

export function formatSecurityPinError(
	code: string,
	t: typeof translateFn,
	retrySeconds: number,
): string {
	switch (code) {
		case "invalid-pin-format":
			return t("settings.security.appLock.errors.invalidFormat");
		case "pin-mismatch":
			return t("settings.security.appLock.errors.mismatch");
		case "wrong-pin":
			return t("settings.security.appLock.errors.wrongPin");
		case "rate-limited":
			return t("settings.security.appLock.errors.rateLimited", {
				seconds: String(Math.max(1, retrySeconds)),
			});
		case "verification-busy":
			return t("settings.security.appLock.errors.busy");
		case "corrupted-pin-record":
			return t("settings.security.appLock.errors.corrupted");
		case "storage-unavailable":
			return t("settings.security.appLock.errors.storageUnavailable");
		case "key-invalidated":
			return t("settings.security.appLock.errors.biometricInvalidated");
		case "lockout":
		case "lockout-permanent":
			return t("settings.security.appLock.errors.biometricLockout");
		case "cancelled":
			return "";
		default:
			return t("settings.security.appLock.errors.biometricFailed");
	}
}
