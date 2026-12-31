import { describe, expect, it } from "vitest";

import {
	compareVersions,
	deriveReleaseChannel,
	extractCleanVersion,
	extractInstalledGrindrVersion,
	formatDisplayVersion,
	loadLocalChangelog,
	parseReleaseNotes,
} from "./changelog.ts";

describe("Developer Settings changelog & update helpers", () => {
	it("separates Open Grind version from Grindr compatibility envelope", () => {
		const raw = "OpenGrind/0.1.0-rc.3\ngrindr3/26.29.0.201849;201849";
		expect(extractCleanVersion(raw)).toBe("0.1.0-rc.3");
		expect(formatDisplayVersion(raw)).toBe("v0.1.0-rc.3");
		expect(extractInstalledGrindrVersion(raw)).toBe("26.29.0.201849");
		expect(extractCleanVersion("v0.1.0-rc.3")).toBe("0.1.0-rc.3");
		expect(formatDisplayVersion("0.1.0-rc.3")).toBe("v0.1.0-rc.3");
		expect(deriveReleaseChannel(raw)).toBe("prerelease");
		expect(compareVersions("v0.1.0-rc.3", raw)).toBe(0);
	});

	it("compares semver-like release tags accurately", () => {
		expect(compareVersions("v0.1.0-rc.2.1", "0.1.0-rc.3-dev")).toBeLessThan(
			0,
		);
		expect(
			compareVersions("v0.1.0-rc.3", "0.1.0-rc.3-dev"),
		).toBeGreaterThan(0);
		expect(compareVersions("v0.2.0", "0.1.0-rc.3-dev")).toBeGreaterThan(0);
		expect(compareVersions("v0.1.0", "0.1.0")).toBe(0);
	});
	it("derives release channel accurately from version strings", () => {
		expect(deriveReleaseChannel("0.1.0-rc.3-dev")).toBe("dev");
		expect(deriveReleaseChannel("1.2.0-rc.1")).toBe("prerelease");
		expect(deriveReleaseChannel("1.2.0-beta.2")).toBe("prerelease");
		expect(deriveReleaseChannel("1.2.0")).toBe("stable");
	});

	it("loads valid structured local release metadata", () => {
		const entries = loadLocalChangelog();
		expect(entries.length).toBeGreaterThanOrEqual(3);
		expect(entries[0]?.versionName).toBe("0.1.0-rc.4");
		expect(entries[0]?.channel).toBe("prerelease");
		expect(entries[1]?.versionName).toBe("0.1.0-rc.3");
		expect(entries[1]?.channel).toBe("prerelease");
		expect(entries[2]?.versionName).toBe("0.1.0-rc.3-dev");
		expect(entries[2]?.channel).toBe("dev");
	});

	it("parses markdown release notes into What's New, Bug Fixes, and Improvements", () => {
		const notes = `
## What's New
- Added album downloads
- Added Saved Phrases

## Bug Fixes
- Fixed App Lock resume issue

## Improvements
- Reduced debug APK size
`;
		expect(parseReleaseNotes(notes)).toEqual({
			whatsNew: ["Added album downloads", "Added Saved Phrases"],
			bugFixes: ["Fixed App Lock resume issue"],
			improvements: ["Reduced debug APK size"],
		});
	});
});
