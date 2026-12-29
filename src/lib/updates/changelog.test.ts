import { describe, expect, it } from "vitest";

import {
	compareVersions,
	deriveReleaseChannel,
	loadLocalChangelog,
	parseReleaseNotes,
} from "./changelog.ts";

describe("Developer Settings changelog & update helpers", () => {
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
		expect(entries.length).toBeGreaterThanOrEqual(1);
		expect(entries[0]?.versionName).toBe("0.1.0-rc.3-dev");
		expect(entries[0]?.channel).toBe("dev");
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
