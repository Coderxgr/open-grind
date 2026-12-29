import { describe, expect, it } from "vitest";

import { settingsTrail } from "./subpage-routes";

describe("settingsTrail", () => {
	it("places Discreet App Icon and Privacy Dashboard under App Settings", () => {
		expect(settingsTrail("/settings/app/discreet-icon")).toEqual([
			"/settings",
			"/settings/app",
			"/settings/app/discreet-icon",
		]);
		expect(settingsTrail("/settings/app/security/dashboard")).toEqual([
			"/settings",
			"/settings/app",
			"/settings/app/security/dashboard",
		]);
	});

	it("places Display, Notifications, and Translation under Theme & Appearance", () => {
		expect(settingsTrail("/settings/app/display")).toEqual([
			"/settings",
			"/settings/app/appearance",
			"/settings/app/display",
		]);
		expect(settingsTrail("/settings/app/notifications")).toEqual([
			"/settings",
			"/settings/app/appearance",
			"/settings/app/notifications",
		]);
		expect(settingsTrail("/settings/app/translation")).toEqual([
			"/settings",
			"/settings/app/appearance",
			"/settings/app/translation",
		]);
	});

	it("places Theme & Appearance, Privacy & Security, and Storage Manager directly under main Settings", () => {
		expect(settingsTrail("/settings/app/appearance")).toEqual([
			"/settings",
			"/settings/app/appearance",
		]);
		expect(settingsTrail("/settings/app/security")).toEqual([
			"/settings",
			"/settings/app/security",
		]);
		expect(settingsTrail("/settings/app/storage")).toEqual([
			"/settings",
			"/settings/app/storage",
		]);
	});

	it("follows each subpage's Back link up to the settings tab", () => {
		expect(settingsTrail("/settings/account/privacy")).toEqual([
			"/settings",
			"/settings/account",
			"/settings/account/privacy",
		]);
	});
});
