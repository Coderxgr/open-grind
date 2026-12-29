export const MAX_RELEASE_MARKDOWN_CHARS = 64_000;
export const MAX_RELEASE_BLOCKS = 400;
export const MAX_INLINE_NODES = 120;
export const MAX_DETAILS_DEPTH = 3;

export type InlineNode =
	| { type: "text"; value: string }
	| { type: "bold"; children: InlineNode[] }
	| { type: "italic"; children: InlineNode[] }
	| { type: "code"; value: string }
	| { type: "link"; label: string; href: string }
	| { type: "br" };

export interface ReleaseListItem {
	children: InlineNode[];
	nested: ReleaseBlock[];
}

export type ReleaseBlock =
	| { type: "heading"; level: 1 | 2 | 3 | 4 | 5 | 6; children: InlineNode[] }
	| { type: "paragraph"; children: InlineNode[] }
	| { type: "list"; ordered: boolean; items: ReleaseListItem[] }
	| { type: "hr" }
	| { type: "codeBlock"; lang: string | null; code: string }
	| { type: "blockquote"; blocks: ReleaseBlock[] }
	| { type: "table"; headers: InlineNode[][]; rows: InlineNode[][][] }
	| { type: "details"; summary: InlineNode[]; blocks: ReleaseBlock[] };

const DANGEROUS_TAG_BLOCK_RE =
	/<(script|style|iframe|object|embed|svg|math|noscript)\b[^>]*>[\s\S]*?<\/\1>/giu;
const DANGEROUS_VOID_TAG_RE =
	/<(script|style|iframe|object|embed|svg|math|img|input|form|meta|link|base)\b[^>]*\/?>/giu;
const HTML_COMMENT_RE = /<!--[\s\S]*?-->/gu;

export function isSafeReleaseUrl(raw: string | null | undefined): boolean {
	if (!raw) return false;
	const trimmed = raw.trim();
	if (!trimmed || trimmed.length > 2_048) return false;
	for (let i = 0; i < trimmed.length; i += 1) {
		if (trimmed.charCodeAt(i) < 32) return false;
	}
	try {
		const parsed = new URL(trimmed);
		return parsed.protocol === "https:";
	} catch {
		return false;
	}
}

export function decodeSafeEntities(input: string): string {
	return input
		.replaceAll("&nbsp;", " ")
		.replaceAll("&lt;", "<")
		.replaceAll("&gt;", ">")
		.replaceAll("&quot;", '"')
		.replaceAll("&#39;", "'")
		.replaceAll("&apos;", "'")
		.replaceAll("&amp;", "&");
}

function sanitizeRawReleaseInput(input: string): string {
	const clipped =
		input.length > MAX_RELEASE_MARKDOWN_CHARS
			? input.slice(0, MAX_RELEASE_MARKDOWN_CHARS)
			: input;
	return clipped
		.replaceAll("\r\n", "\n")
		.replaceAll("\r", "\n")
		.replace(HTML_COMMENT_RE, "")
		.replace(DANGEROUS_TAG_BLOCK_RE, "")
		.replace(DANGEROUS_VOID_TAG_RE, "");
}

function stripUnknownTags(input: string): string {
	return input.replace(
		/<\/?([a-z][a-z0-9-]*)\b[^>]*>/giu,
		(full, tag: string) => {
			const lower = tag.toLowerCase();
			if (
				lower === "b" ||
				lower === "strong" ||
				lower === "i" ||
				lower === "em" ||
				lower === "code" ||
				lower === "br" ||
				lower === "a" ||
				lower === "p"
			) {
				return full;
			}
			return "";
		},
	);
}

function extractHrefAttr(attrs: string): string | null {
	const match = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/iu.exec(
		attrs,
	);
	const raw = match?.[1] ?? match?.[2] ?? match?.[3] ?? null;
	return raw ? decodeSafeEntities(raw.trim()) : null;
}

export function parseInline(raw: string): InlineNode[] {
	const cleaned = stripUnknownTags(raw);
	const nodes: InlineNode[] = [];
	let i = 0;

	const pushText = (text: string): void => {
		if (!text) return;
		const decoded = decodeSafeEntities(text);
		const prev = nodes[nodes.length - 1];
		if (prev?.type === "text") {
			prev.value += decoded;
		} else {
			nodes.push({ type: "text", value: decoded });
		}
	};

	while (i < cleaned.length && nodes.length < MAX_INLINE_NODES) {
		const rest = cleaned.slice(i);

		if (/^<br\s*\/?>/iu.test(rest)) {
			const m = /^<br\s*\/?>/iu.exec(rest)!;
			nodes.push({ type: "br" });
			i += m[0].length;
			continue;
		}

		const htmlAnchor = /^<a\b([^>]*)>([\s\S]*?)<\/a>/iu.exec(rest);
		if (htmlAnchor) {
			const href = extractHrefAttr(htmlAnchor[1] ?? "");
			const label = decodeSafeEntities(
				(htmlAnchor[2] ?? "").replace(/<[^>]+>/gu, "").trim(),
			);
			if (href && isSafeReleaseUrl(href)) {
				nodes.push({ type: "link", label: label || href, href });
			} else if (label) {
				pushText(label);
			}
			i += htmlAnchor[0].length;
			continue;
		}

		const htmlCode = /^<code>([\s\S]*?)<\/code>/iu.exec(rest);
		if (htmlCode) {
			nodes.push({
				type: "code",
				value: decodeSafeEntities(htmlCode[1] ?? ""),
			});
			i += htmlCode[0].length;
			continue;
		}

		const htmlBold =
			/^<(?:b|strong)\b[^>]*>([\s\S]*?)<\/(?:b|strong)>/iu.exec(rest);
		if (htmlBold) {
			nodes.push({
				type: "bold",
				children: parseInline(htmlBold[1] ?? ""),
			});
			i += htmlBold[0].length;
			continue;
		}

		const htmlItalic = /^<(?:i|em)\b[^>]*>([\s\S]*?)<\/(?:i|em)>/iu.exec(
			rest,
		);
		if (htmlItalic) {
			nodes.push({
				type: "italic",
				children: parseInline(htmlItalic[1] ?? ""),
			});
			i += htmlItalic[0].length;
			continue;
		}

		if (/^<\/?p\b[^>]*>/iu.test(rest)) {
			const m = /^<\/?p\b[^>]*>/iu.exec(rest)!;
			i += m[0].length;
			continue;
		}

		if (rest.startsWith("`")) {
			const end = rest.indexOf("`", 1);
			if (end > 1) {
				nodes.push({ type: "code", value: rest.slice(1, end) });
				i += end + 1;
				continue;
			}
		}

		const mdLink =
			/^\[([^\]]+)\]\(((?:[^()\s]+|\([^()\s]*\))+)(?:\s+"[^"]*")?\)/u.exec(
				rest,
			);
		if (mdLink) {
			const label = mdLink[1] ?? "";
			const href = decodeSafeEntities((mdLink[2] ?? "").trim());
			if (isSafeReleaseUrl(href)) {
				nodes.push({ type: "link", label, href });
			} else {
				pushText(label);
			}
			i += mdLink[0].length;
			continue;
		}

		const mdBold = /^(?:\*\*([^*]+)\*\*|__([^_]+)__)/u.exec(rest);
		if (mdBold) {
			nodes.push({
				type: "bold",
				children: parseInline(mdBold[1] ?? mdBold[2] ?? ""),
			});
			i += mdBold[0].length;
			continue;
		}

		const mdItalic = /^(?:\*([^*\n]+)\*|_([^_\n]+)_)/u.exec(rest);
		if (mdItalic && !/^[a-z0-9]/iu.test(cleaned[i - 1] ?? "")) {
			nodes.push({
				type: "italic",
				children: parseInline(mdItalic[1] ?? mdItalic[2] ?? ""),
			});
			i += mdItalic[0].length;
			continue;
		}

		const bareUrl = /^https:\/\/[^\s<>)\]]+/iu.exec(rest);
		if (bareUrl) {
			const url = bareUrl[0].replace(/[.,;:!?]+$/u, "");
			if (isSafeReleaseUrl(url)) {
				nodes.push({ type: "link", label: url, href: url });
				i += url.length;
				continue;
			}
		}

		if (rest.startsWith("\\") && rest.length > 1) {
			pushText(rest[1]!);
			i += 2;
			continue;
		}

		pushText(cleaned[i]!);
		i += 1;
	}

	return nodes;
}

function indentWidth(line: string): number {
	let count = 0;
	for (const ch of line) {
		if (ch === " ") count += 1;
		else if (ch === "\t") count += 2;
		else break;
	}
	return count;
}

function isListLine(
	line: string,
): { ordered: boolean; text: string; indent: number } | null {
	const indent = indentWidth(line);
	const trimmed = line.slice(indent);
	const ul = /^[-*+•]\s+(.*)$/u.exec(trimmed);
	if (ul) return { ordered: false, text: ul[1] ?? "", indent };
	const ol = /^\d+[.)]\s+(.*)$/u.exec(trimmed);
	if (ol) return { ordered: true, text: ol[1] ?? "", indent };
	return null;
}

function splitTableRow(line: string): string[] {
	return line
		.trim()
		.replace(/^\|/u, "")
		.replace(/\|$/u, "")
		.split("|")
		.map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
	const cells = splitTableRow(line);
	return cells.length > 0 && cells.every((c) => /^:?-{3,}:?$/u.test(c));
}

function parseList(
	lines: string[],
	startIndex: number,
	baseIndent: number,
	ordered: boolean,
	depth: number,
): { block: ReleaseBlock; nextIndex: number } {
	const items: ReleaseListItem[] = [];
	let i = startIndex;

	while (i < lines.length && items.length < MAX_RELEASE_BLOCKS) {
		const raw = lines[i] ?? "";
		if (!raw.trim()) {
			i += 1;
			break;
		}
		const match = isListLine(raw);
		if (!match) break;
		if (match.indent < baseIndent) break;
		if (match.indent > baseIndent) {
			const prev = items[items.length - 1];
			if (prev) {
				const sub = parseList(
					lines,
					i,
					match.indent,
					match.ordered,
					depth + 1,
				);
				prev.nested.push(sub.block);
				i = sub.nextIndex;
				continue;
			}
		}
		if (match.ordered !== ordered && match.indent === baseIndent) break;
		items.push({ children: parseInline(match.text), nested: [] });
		i += 1;
	}

	return { block: { type: "list", ordered, items }, nextIndex: i };
}

function parseBlocks(lines: string[], depth: number): ReleaseBlock[] {
	const blocks: ReleaseBlock[] = [];
	let i = 0;

	while (i < lines.length && blocks.length < MAX_RELEASE_BLOCKS) {
		const rawLine = lines[i] ?? "";
		const trimmed = rawLine.trim();
		if (!trimmed) {
			i += 1;
			continue;
		}

		// Fenced code block (preserves literal Markdown/HTML safely).
		const fence = /^```([a-z0-9_+-]*)\s*$/iu.exec(trimmed);
		if (fence) {
			const lang = fence[1]?.trim() || null;
			const codeLines: string[] = [];
			i += 1;
			while (i < lines.length) {
				const codeLine = lines[i] ?? "";
				if (/^```\s*$/u.test(codeLine.trim())) {
					i += 1;
					break;
				}
				codeLines.push(codeLine);
				i += 1;
			}
			blocks.push({
				type: "codeBlock",
				lang,
				code: codeLines.join("\n"),
			});
			continue;
		}

		// HTML <details> / <summary> block.
		if (depth < MAX_DETAILS_DEPTH && /^<details\b[^>]*>/iu.test(trimmed)) {
			const inner: string[] = [];
			const afterOpen = trimmed.replace(/^<details\b[^>]*>/iu, "");
			if (afterOpen.trim()) inner.push(afterOpen);
			let nesting = 1;
			i += 1;
			while (i < lines.length && nesting > 0) {
				const cur = lines[i] ?? "";
				const curTrim = cur.trim();
				if (/<details\b[^>]*>/iu.test(curTrim)) nesting += 1;
				if (/<\/details>/iu.test(curTrim)) {
					nesting -= 1;
					if (nesting === 0) {
						const beforeClose = curTrim.replace(
							/<\/details>.*$/iu,
							"",
						);
						if (beforeClose.trim()) inner.push(beforeClose);
						i += 1;
						break;
					}
				}
				inner.push(cur);
				i += 1;
			}
			const innerJoined = inner.join("\n");
			const summaryMatch = /<summary\b[^>]*>([\s\S]*?)<\/summary>/iu.exec(
				innerJoined,
			);
			const summaryText = summaryMatch?.[1]?.trim() ?? "";
			const bodyText = summaryMatch
				? innerJoined.replace(summaryMatch[0], "")
				: innerJoined;
			blocks.push({
				type: "details",
				summary: parseInline(summaryText),
				blocks: parseBlocks(bodyText.split("\n"), depth + 1),
			});
			continue;
		}

		// Horizontal rule.
		if (/^(?:---+|\*\*\*+|___+)$/u.test(trimmed)) {
			blocks.push({ type: "hr" });
			i += 1;
			continue;
		}

		// ATX heading.
		const headingMatch = /^(#{1,6})\s+(.*)$/u.exec(trimmed);
		if (headingMatch) {
			const level = Math.min(6, Math.max(1, headingMatch[1]!.length)) as
				| 1
				| 2
				| 3
				| 4
				| 5
				| 6;
			blocks.push({
				type: "heading",
				level,
				children: parseInline(headingMatch[2] ?? ""),
			});
			i += 1;
			continue;
		}

		// Blockquote.
		if (trimmed.startsWith(">")) {
			const quoteLines: string[] = [];
			while (
				i < lines.length &&
				(lines[i] ?? "").trim().startsWith(">")
			) {
				quoteLines.push((lines[i] ?? "").trim().replace(/^>\s?/u, ""));
				i += 1;
			}
			blocks.push({
				type: "blockquote",
				blocks: parseBlocks(quoteLines, depth + 1),
			});
			continue;
		}

		// Markdown table.
		if (
			trimmed.includes("|") &&
			i + 1 < lines.length &&
			isTableSeparator(lines[i + 1] ?? "")
		) {
			const headers = splitTableRow(trimmed).map((cell) =>
				parseInline(cell),
			);
			const rows: InlineNode[][][] = [];
			i += 2;
			while (i < lines.length) {
				const rowLine = (lines[i] ?? "").trim();
				if (!rowLine || !rowLine.includes("|")) break;
				rows.push(
					splitTableRow(rowLine).map((cell) => parseInline(cell)),
				);
				i += 1;
			}
			blocks.push({ type: "table", headers, rows });
			continue;
		}

		// Ordered or unordered list (including nested lists).
		const listMatch = isListLine(rawLine);
		if (listMatch) {
			const parsed = parseList(
				lines,
				i,
				listMatch.indent,
				listMatch.ordered,
				depth,
			);
			blocks.push(parsed.block);
			i = parsed.nextIndex;
			continue;
		}

		// Standalone HTML paragraph line.
		const pMatch = /^<p\b[^>]*>([\s\S]*?)<\/p>$/iu.exec(trimmed);
		if (pMatch) {
			const inline = parseInline(pMatch[1] ?? "");
			if (inline.length > 0)
				blocks.push({ type: "paragraph", children: inline });
			i += 1;
			continue;
		}

		// Paragraph (joins consecutive plain lines with spaces or <br>).
		const paraLines: string[] = [];
		while (i < lines.length) {
			const cur = lines[i] ?? "";
			const curTrim = cur.trim();
			if (
				!curTrim ||
				/^```/u.test(curTrim) ||
				/^#{1,6}\s+/u.test(curTrim) ||
				/^>/u.test(curTrim) ||
				/^(?:---+|\*\*\*+|___+)$/u.test(curTrim) ||
				/^<details\b/iu.test(curTrim) ||
				isListLine(cur) !== null
			) {
				break;
			}
			paraLines.push(curTrim);
			i += 1;
		}
		if (paraLines.length > 0) {
			const joined = paraLines.join("\n").replaceAll("\n", "<br>");
			const inline = parseInline(joined);
			if (inline.length > 0) {
				blocks.push({ type: "paragraph", children: inline });
			}
		}
	}

	return blocks;
}

export function parseReleaseMarkdown(
	raw: string | null | undefined,
): ReleaseBlock[] {
	if (!raw) return [];
	const sanitized = sanitizeRawReleaseInput(raw);
	if (!sanitized.trim()) return [];
	return parseBlocks(sanitized.split("\n"), 0);
}

/**
 * Combines structured local release arrays into readable Markdown so no
 * original bug-fix, improvement, security, or known-issue detail is lost
 * when separate Bug Fixes and Improvements cards are removed.
 */
export function buildReleaseMarkdownFromEntry(
	entry: {
		rawBody?: string | null;
		whatsNew: readonly string[];
		bugFixes: readonly string[];
		improvements: readonly string[];
		securityUpdates?: readonly string[];
		knownIssues?: readonly string[];
	},
	labels?: { securityUpdates?: string; knownIssues?: string },
): string {
	if (entry.rawBody && entry.rawBody.trim()) {
		return entry.rawBody;
	}
	const sections: string[] = [];
	const allHighlights = [
		...entry.whatsNew,
		...entry.bugFixes,
		...entry.improvements,
	];
	if (allHighlights.length > 0) {
		sections.push(allHighlights.map((line) => `- ${line}`).join("\n"));
	}
	if (entry.securityUpdates && entry.securityUpdates.length > 0) {
		const heading = labels?.securityUpdates;
		const body = entry.securityUpdates
			.map((line) => `- ${line}`)
			.join("\n");
		sections.push(heading ? `### ${heading}\n${body}` : body);
	}
	if (entry.knownIssues && entry.knownIssues.length > 0) {
		const heading = labels?.knownIssues;
		const body = entry.knownIssues.map((line) => `- ${line}`).join("\n");
		sections.push(heading ? `### ${heading}\n${body}` : body);
	}
	return sections.join("\n\n");
}
