import { describe, expect, it } from "vitest";

import {
	buildReleaseMarkdownFromEntry,
	isSafeReleaseUrl,
	MAX_RELEASE_BLOCKS,
	parseInline,
	parseReleaseMarkdown,
} from "./release-markdown.ts";

describe("Safe Release Notes Markdown & HTML parser", () => {
	it("parses headings, paragraphs, bold, italic, inline code, links, and horizontal rules", () => {
		const md = `
## Highlights

Read the **full** *release* guide with \`sha256sum\` and [Official Notes](https://git.opengrind.org/open-grind/open-grind/releases).

---
`;
		const blocks = parseReleaseMarkdown(md);
		expect(blocks.map((b) => b.type)).toEqual([
			"heading",
			"paragraph",
			"hr",
		]);
		const para = blocks[1];
		expect(para?.type).toBe("paragraph");
		if (para?.type === "paragraph") {
			expect(para.children.some((n) => n.type === "bold")).toBe(true);
			expect(para.children.some((n) => n.type === "italic")).toBe(true);
			expect(para.children.some((n) => n.type === "code")).toBe(true);
			expect(
				para.children.some(
					(n) =>
						n.type === "link" &&
						n.label === "Official Notes" &&
						n.href ===
							"https://git.opengrind.org/open-grind/open-grind/releases",
				),
			).toBe(true);
		}
	});

	it("parses ordered, unordered, and nested lists without turning plain paragraphs into bullets", () => {
		const md = `
Intro line stays a paragraph.

- Parent A
  - Nested A1
  - Nested A2
- Parent B

1. Step one
2. Step two
`;
		const blocks = parseReleaseMarkdown(md);
		expect(blocks.map((b) => b.type)).toEqual([
			"paragraph",
			"list",
			"list",
		]);
		const ul = blocks[1];
		expect(ul?.type).toBe("list");
		if (ul?.type === "list") {
			expect(ul.ordered).toBe(false);
			expect(ul.items).toHaveLength(2);
			expect(ul.items[0]?.nested).toHaveLength(1);
			const sub = ul.items[0]?.nested[0];
			expect(sub?.type).toBe("list");
			if (sub?.type === "list") expect(sub.items).toHaveLength(2);
		}
		const ol = blocks[2];
		expect(ol?.type === "list" && ol.ordered).toBe(true);
	});

	it("preserves literal Markdown/HTML inside fenced code blocks and parses tables and blockquotes", () => {
		const md = [
			"> Note: verify before installing",
			"",
			"```sh",
			"**not bold** <script>alert(1)</script>",
			"```",
			"",
			"| Platform | Status |",
			"| --- | --- |",
			"| Android | Ready |",
		].join("\n");
		const blocks = parseReleaseMarkdown(md);
		expect(blocks.map((b) => b.type)).toEqual([
			"blockquote",
			"codeBlock",
			"table",
		]);
		const code = blocks[1];
		if (code?.type === "codeBlock") {
			expect(code.lang).toBe("sh");
			expect(code.code).toContain("**not bold**");
		}
		const tbl = blocks[2];
		if (tbl?.type === "table") {
			expect(tbl.headers).toHaveLength(2);
			expect(tbl.rows).toHaveLength(1);
		}
	});

	it("parses safe HTML <details>/<summary> for signature verification while blocking scripts and unsafe URLs", () => {
		const html = `
<script>window.pwned = true;</script>
<img src="https://tracker.invalid/pixel.png" onerror="alert(1)" />
<details>
<summary>Verify release signature</summary>
<p>Run <code>apksigner verify</code><br>Then compare fingerprint.</p>
<a href="javascript:alert(1)">Bad link</a>
<a href="https://opengrind.org/verify">Verify guide</a>
</details>
`;
		const blocks = parseReleaseMarkdown(html);
		expect(blocks).toHaveLength(1);
		const det = blocks[0];
		expect(det?.type).toBe("details");
		if (det?.type === "details") {
			const serialized = JSON.stringify(det);
			expect(serialized).not.toContain("pwned");
			expect(serialized).not.toContain("tracker.invalid");
			expect(serialized).not.toContain("javascript:");
			expect(serialized).toContain("apksigner verify");
			expect(serialized).toContain("https://opengrind.org/verify");
		}
	});

	it("validates URL schemes strictly and renders unsafe links as inert text", () => {
		expect(isSafeReleaseUrl("https://git.opengrind.org/releases")).toBe(
			true,
		);
		expect(isSafeReleaseUrl("http://insecure.invalid")).toBe(false);
		expect(isSafeReleaseUrl("javascript:alert(1)")).toBe(false);
		expect(isSafeReleaseUrl("data:text/html,<script>1</script>")).toBe(
			false,
		);
		expect(isSafeReleaseUrl("file:///etc/passwd")).toBe(false);

		const bad = parseInline("[Click](javascript:alert(1))");
		expect(bad).toEqual([{ type: "text", value: "Click" }]);
	});

	it("survives malformed markdown and enforces block limits safely", () => {
		expect(() =>
			parseReleaseMarkdown("### [broken(link **unclosed"),
		).not.toThrow();
		const huge = Array.from({ length: 600 }, (_, i) => `- item ${i}`).join(
			"\n\n",
		);
		const blocks = parseReleaseMarkdown(huge);
		expect(blocks.length).toBeLessThanOrEqual(MAX_RELEASE_BLOCKS);
	});

	it("combines local release entry highlights without losing bug fixes or improvements", () => {
		const md = buildReleaseMarkdownFromEntry(
			{
				whatsNew: ["Added downloads"],
				bugFixes: ["Fixed lock screen"],
				improvements: ["Reduced APK size"],
				securityUpdates: ["Verified signatures"],
				knownIssues: ["FCM debug mismatch"],
			},
			{
				securityUpdates: "Security Updates",
				knownIssues: "Known Issues",
			},
		);
		expect(md).toContain("Added downloads");
		expect(md).toContain("Fixed lock screen");
		expect(md).toContain("Reduced APK size");
		expect(md).toContain("### Security Updates");
		expect(md).toContain("### Known Issues");
	});
});
