// @vitest-environment jsdom

import {
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
	invoke: (...args: unknown[]) => invokeMock(...args),
}));

vi.mock("$app/env", () => ({
	version: "OpenGrind/0.1.0-rc.3\ngrindr3/26.29.0.201849;201849",
}));

vi.mock("#lib/updates/index.ts", async () => ({
	...(await import("#lib/updates/types.ts")),
	...(await import("#lib/updates/components.ts")),
	updatesAvailableHere: () => true,
	getUpdateCapability: () =>
		Promise.resolve({
			state: "unsupported",
			detail: { reason: "foreignSigner" },
		}),
	getUpdateReadiness: () => Promise.resolve({ state: "nothingStaged" }),
	onUpdateProgress: () => Promise.resolve(() => undefined),
	startUpdateDownload: vi.fn(),
	cancelUpdateDownload: vi.fn(),
	installUpdate: vi.fn(),
}));

let testing: typeof import("@testing-library/svelte");

beforeAll(async () => {
	testing = await import("@testing-library/svelte");
	await import("./+page.svelte");
}, 90_000);

beforeEach(() => {
	vi.clearAllMocks();
	localStorage.clear();
});

afterEach(() => {
	testing.cleanup();
});

describe("Developer Settings page (DEV-INFO-01..20)", () => {
	it("renders INFORMATION (8 rows) and UPDATE (5 rows) without Current version", async () => {
		invokeMock.mockImplementation((cmd: string) => {
			if (cmd === "developer_get_app_info") {
				return Promise.resolve({
					packageName: "org.opengrind",
					versionName: "0.1.0-rc.3",
					versionCode: 13012,
					androidBuildType: "release",
					rustProfile: "release",
					isDebuggable: false,
					signerSha256:
						"8D1B291D6ADA552B0DE96B7ED5B34045ABB6191A32DD5C99D0A005A880A7AC5B",
					signerKind: "dev-signed",
					installedApkSizeBytes: 28_802_737,
					installedApkCount: 1,
					isSplitApk: false,
					grindrVersion: "26.29.0.201849",
				});
			}
			if (cmd === "developer_fetch_official_releases") {
				return Promise.resolve([
					{
						tagName: "v0.1.0-rc.4",
						name: "v0.1.0-rc.4",
						body: "## What's New\n- Improved sync",
						prerelease: true,
						publishedAt: "2026-12-30T10:00:00Z",
						htmlUrl:
							"https://git.opengrind.org/Coderx/open-grind/releases/tag/v0.1.0-rc.4",
						apkName: "open-grind-v0.1.0-rc.4-android-arm64-v8a.apk",
						apkSizeBytes: 29_100_000,
						apkIsArm64: true,
						apkDownloadUrl:
							"https://git.opengrind.org/Coderx/open-grind/releases/download/v0.1.0-rc.4/app.apk",
						grindrVersion: "26.30.0.202000",
						releaseSource: "custom-fork",
					},
				]);
			}
			return Promise.resolve(null);
		});

		const { default: DeveloperPage } = await import("./+page.svelte");
		const view = testing.render(DeveloperPage);
		await new Promise((r) => setTimeout(r, 30));

		const headings = [...view.container.querySelectorAll("h2")].map((h) =>
			h.textContent?.trim(),
		);
		expect(headings[0]).toBe("INFORMATION");
		expect(headings[1]).toBe("UPDATE");

		const infoSection = view.container.querySelectorAll("section")[0]!;
		const infoLabels = [...infoSection.querySelectorAll("div.flex > span:first-child")].map(
			(s) => s.textContent?.trim(),
		);
		expect(infoLabels).toEqual([
			"Application name",
			"Installed version",
			"Build number",
			"Build type",
			"Release channel",
			"Grindr version",
			"APK size",
			"Last checked",
		]);
		expect(infoSection.textContent).toContain("v0.1.0-rc.3");
		expect(infoSection.textContent).toContain("13012");
		expect(infoSection.textContent).toContain("Release (Dev-signed)");
		expect(infoSection.textContent).toContain("Prerelease");
		expect(infoSection.textContent).toContain("26.29.0.201849");
		expect(infoSection.textContent).not.toContain("OpenGrind/0.1.0-rc.3");
		expect(infoSection.textContent).toContain("Never checked");

		const updateSection = view.container.querySelectorAll("section")[1]!;
		const updateLabels = [
			...updateSection.querySelectorAll(":scope > div > div.flex > span:first-child"),
		].map((s) => s.textContent?.trim());
		expect(updateLabels).toEqual([
			"Latest available version",
			"Grindr version used",
			"Release source",
			"Release date",
			"Download size",
		]);
		expect(updateSection.textContent).not.toContain("Current version");
		expect(updateSection.textContent).toContain("Custom fork:");

		const checkBtn = testing.screen.getByRole("button", {
			name: "Check for updates",
		});
		await testing.fireEvent.click(checkBtn);
		await new Promise((r) => setTimeout(r, 30));

		expect(updateSection.textContent).toContain("v0.1.0-rc.4");
		expect(updateSection.textContent).toContain("26.30.0.202000");
		expect(updateSection.textContent).toContain("ARM64");
		expect(infoSection.textContent).not.toContain("Never checked");
	});
});
