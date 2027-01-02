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
	version: "OpenGrind/0.1.0-rc.4\ngrindr3/26.29.0.201849;201849",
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

describe("Developer Settings page — Official Open Grind source (034.2)", () => {
	it("checks official open-grind/open-grind releases only (reference-only, no install button)", async () => {
		invokeMock.mockImplementation((cmd: string) => {
			if (cmd === "developer_get_app_info") {
				return Promise.resolve({
					packageName: "org.opengrind",
					versionName: "0.1.0-rc.4",
					versionCode: 13022,
					androidBuildType: "release",
					rustProfile: "release",
					isDebuggable: false,
					signerSha256:
						"8D1B291D6ADA552B0DE96B7ED5B34045ABB6191A32DD5C99D0A005A880A7AC5B",
					signerKind: "dev-signed",
					installedApkSizeBytes: 31_129_952,
					installedApkCount: 1,
					isSplitApk: false,
					grindrVersion: "26.29.0.201849",
				});
			}
			if (cmd === "developer_fetch_upstream_releases") {
				return Promise.resolve([
					{
						tagName: "v0.1.0-rc.3",
						name: "v0.1.0-rc.3",
						body: "## Changelog\n- Official upstream fix",
						prerelease: true,
						publishedAt: "2026-12-29T14:36:14+01:00",
						htmlUrl:
							"https://git.opengrind.org/open-grind/open-grind/releases/tag/v0.1.0-rc.3",
						apkName: "open-grind-v0.1.0-rc.3-android-arm64-v8a.apk",
						apkSizeBytes: 28_835_840,
						apkIsArm64: true,
						apkDownloadUrl:
							"https://git.opengrind.org/open-grind/open-grind/releases/download/v0.1.0-rc.3/open-grind-v0.1.0-rc.3-android-arm64-v8a.apk",
						grindrVersion: "26.29.0.201849",
						releaseSource: "upstream",
					},
				]);
			}
			if (cmd === "developer_fetch_official_releases") {
				return Promise.reject(new Error("repository-unavailable"));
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
		expect(headings[2]).toBe("DEVELOPER TOOLS");

		const toolsSection = view.container.querySelectorAll("section")[2]!;
		expect(toolsSection.textContent).toContain("Demo Mode");
		expect(toolsSection.textContent).toContain("Network Status");
		expect(
			toolsSection.querySelector('a[href="/settings/app/network"]'),
		).not.toBeNull();

		const infoSection = view.container.querySelectorAll("section")[0]!;
		const infoLabels = [
			...infoSection.querySelectorAll("div.flex > span:first-child"),
		].map((s) => s.textContent?.trim());
		expect(infoLabels).toEqual([
			"Application name",
			"Installed version",
			"Build number",
			"Build type",
			"Release channel",
			"Grindr version",
			"APK size",
			"Last successful check",
		]);
		expect(infoSection.textContent).toContain("v0.1.0-rc.4");
		expect(infoSection.textContent).toContain("13022");
		expect(infoSection.textContent).toContain("Never checked");

		const updateSection = view.container.querySelectorAll("section")[1]!;
		expect(updateSection.textContent).toContain("Official Open Grind");
		expect(updateSection.textContent).toContain(
			"git.opengrind.org/open-grind/open-grind",
		);
		expect(updateSection.textContent).not.toContain(
			"Custom release repository is unavailable or private.",
		);

		const checkBtn = testing.screen.getByRole("button", {
			name: "Check for updates",
		});
		await testing.fireEvent.click(checkBtn);
		await new Promise((r) => setTimeout(r, 30));

		expect(invokeMock).toHaveBeenCalledWith(
			"developer_fetch_upstream_releases",
		);
		expect(invokeMock).not.toHaveBeenCalledWith(
			"developer_fetch_official_releases",
		);
		expect(updateSection.textContent).toContain("v0.1.0-rc.3");
		expect(updateSection.textContent).toContain("26.29.0.201849");
		expect(updateSection.textContent).toContain("2026-12-29");
		expect(updateSection.textContent).toContain("ARM64");
		expect(updateSection.textContent).toContain("Open Official Release");
		expect(updateSection.textContent).not.toContain("Download Update");
		expect(updateSection.textContent).not.toContain("Install Update");
		expect(view.container.textContent).toContain("Official upstream fix");
		expect(infoSection.textContent).not.toContain("Never checked");
	});
});
