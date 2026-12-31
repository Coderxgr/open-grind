export type DownloadState =
	| "QUEUED"
	| "RESOLVING_SOURCE"
	| "WAITING_FOR_NETWORK"
	| "CONNECTING"
	| "DOWNLOADING"
	| "PAUSING"
	| "PAUSED"
	| "RETRY_WAIT"
	| "VERIFYING"
	| "EXPORTING"
	| "FINALIZING"
	| "COMPLETED"
	| "FAILED"
	| "CANCELLING"
	| "CANCELLED"
	| "ACCESS_UNAVAILABLE"
	| "STORAGE_LIMIT_REACHED"
	| "NEEDS_SOURCE_REFRESH";

export type DownloadPriority = "HIGH" | "NORMAL" | "LOW";

export const PRIORITY_RANK: Readonly<Record<DownloadPriority, number>> = {
	HIGH: 3,
	NORMAL: 2,
	LOW: 1,
};

/** Anti-starvation boost: +1 effective rank per 2 minutes waiting in queue. */
export const STARVATION_BOOST_MS = 120_000;

export const SPEED_LIMIT_PRESETS: readonly number[] = [
	0, // Unlimited
	512 * 1024, // 512 KiB/s
	1024 * 1024, // 1 MiB/s
	2 * 1024 * 1024, // 2 MiB/s
	5 * 1024 * 1024, // 5 MiB/s
	10 * 1024 * 1024, // 10 MiB/s
];

export const VALID_TRANSITIONS: Readonly<
	Record<DownloadState, readonly DownloadState[]>
> = {
	QUEUED: [
		"RESOLVING_SOURCE",
		"WAITING_FOR_NETWORK",
		"CONNECTING",
		"PAUSED",
		"NEEDS_SOURCE_REFRESH",
		"CANCELLING",
		"CANCELLED",
	],
	RESOLVING_SOURCE: [
		"CONNECTING",
		"WAITING_FOR_NETWORK",
		"PAUSING",
		"PAUSED",
		"ACCESS_UNAVAILABLE",
		"NEEDS_SOURCE_REFRESH",
		"FAILED",
		"CANCELLING",
	],
	WAITING_FOR_NETWORK: [
		"QUEUED",
		"RESOLVING_SOURCE",
		"CONNECTING",
		"PAUSED",
		"CANCELLING",
		"CANCELLED",
	],
	CONNECTING: [
		"DOWNLOADING",
		"WAITING_FOR_NETWORK",
		"RETRY_WAIT",
		"PAUSING",
		"PAUSED",
		"ACCESS_UNAVAILABLE",
		"STORAGE_LIMIT_REACHED",
		"FAILED",
		"CANCELLING",
	],
	DOWNLOADING: [
		"PAUSING",
		"PAUSED",
		"WAITING_FOR_NETWORK",
		"VERIFYING",
		"RETRY_WAIT",
		"STORAGE_LIMIT_REACHED",
		"ACCESS_UNAVAILABLE",
		"FAILED",
		"CANCELLING",
	],
	PAUSING: ["PAUSED", "FAILED", "CANCELLING", "CANCELLED"],
	PAUSED: [
		"QUEUED",
		"RESOLVING_SOURCE",
		"CONNECTING",
		"WAITING_FOR_NETWORK",
		"NEEDS_SOURCE_REFRESH",
		"CANCELLING",
		"CANCELLED",
	],
	RETRY_WAIT: [
		"QUEUED",
		"CONNECTING",
		"WAITING_FOR_NETWORK",
		"PAUSED",
		"CANCELLING",
		"CANCELLED",
	],
	VERIFYING: ["EXPORTING", "FINALIZING", "PAUSED", "FAILED", "CANCELLING"],
	EXPORTING: ["FINALIZING", "COMPLETED", "FAILED", "STORAGE_LIMIT_REACHED"],
	FINALIZING: ["COMPLETED", "FAILED", "STORAGE_LIMIT_REACHED"],
	COMPLETED: [],
	FAILED: ["QUEUED", "NEEDS_SOURCE_REFRESH", "CANCELLED"],
	CANCELLING: ["CANCELLED", "FAILED"],
	CANCELLED: [],
	ACCESS_UNAVAILABLE: ["CANCELLED"],
	STORAGE_LIMIT_REACHED: ["QUEUED", "PAUSED", "CANCELLED"],
	NEEDS_SOURCE_REFRESH: ["QUEUED", "PAUSED", "CANCELLED"],
};

export function pickNextScheduledJob<
	T extends { id: string; priority?: string | null; createdAt: number },
>(jobs: readonly T[], nowMs = Date.now()): T | null {
	if (jobs.length === 0) return null;
	let best: T | null = null;
	let bestScore = -Infinity;
	for (const job of jobs) {
		const p =
			job.priority === "HIGH" || job.priority === "LOW"
				? job.priority
				: "NORMAL";
		const ageMs = Math.max(0, nowMs - job.createdAt);
		const score =
			PRIORITY_RANK[p] + Math.min(3, ageMs / STARVATION_BOOST_MS);
		if (
			score > bestScore ||
			(score === bestScore &&
				best !== null &&
				job.createdAt < best.createdAt)
		) {
			best = job;
			bestScore = score;
		}
	}
	return best;
}

export function cyclePriority(
	current: string | null | undefined,
): DownloadPriority {
	if (current === "HIGH") return "NORMAL";
	if (current === "NORMAL" || !current) return "LOW";
	return "HIGH";
}

export function canTransition(from: DownloadState, to: DownloadState): boolean {
	return VALID_TRANSITIONS[from].includes(to);
}

export const MAX_AUTO_RETRIES = 3;
export const DEFAULT_CONCURRENCY = 3;
export const MAX_CONCURRENCY = 5;
export const PROGRESS_MIN_INTERVAL_MS = 220; // ~4.5 updates/sec max

export function clampConcurrency(value: unknown): 1 | 2 | 3 | 4 | 5 {
	if (
		value === 1 ||
		value === 2 ||
		value === 3 ||
		value === 4 ||
		value === 5
	) {
		return value;
	}
	return DEFAULT_CONCURRENCY;
}

export function sanitizeDownloadFilename(raw: string): string | null {
	const trimmed = raw.trim();
	if (
		!trimmed ||
		trimmed.length > 120 ||
		trimmed.includes("..") ||
		trimmed.includes("/") ||
		trimmed.includes("\\")
	) {
		return null;
	}
	for (let i = 0; i < trimmed.length; i++) {
		if (trimmed.charCodeAt(i) < 32) return null;
	}
	const base = trimmed.split(".")[0]?.toUpperCase() ?? "";
	if (
		["CON", "PRN", "AUX", "NUL", "COM1", "COM2", "LPT1", "LPT2"].includes(
			base,
		)
	) {
		return null;
	}
	return trimmed;
}

export function isRetryableHttpStatus(status: number): boolean {
	return status === 408 || status === 429 || (status >= 500 && status <= 504);
}

export function computeRetryDelayMs({
	attempt,
	retryAfterSeconds,
}: {
	attempt: number;
	retryAfterSeconds?: number | null;
}): number {
	if (
		retryAfterSeconds !== undefined &&
		retryAfterSeconds !== null &&
		Number.isFinite(retryAfterSeconds) &&
		retryAfterSeconds > 0
	) {
		return Math.min(300_000, Math.round(retryAfterSeconds * 1000));
	}
	const exp = Math.min(60_000, 1_000 * 2 ** Math.max(0, attempt));
	return exp;
}

export type RangeDecision =
	| { action: "append"; start: number; total: number | null }
	| { action: "restart"; reason: string }
	| { action: "reconcile"; reason: string }
	| { action: "fail"; reason: string };

/**
 * Returns true strictly for strong RFC 9110 quoted ETags ("...").
 * Rejects weak ETags (W/"..."), unquoted strings, empty tags, and synthetic
 * length/MIME validators (len:...|ct:...).
 */
export function isStrongEtag(raw: string | null | undefined): boolean {
	if (!raw) return false;
	const trimmed = raw.trim();
	if (
		trimmed.length < 3 ||
		/^[Ww]\//.test(trimmed) ||
		!trimmed.startsWith('"') ||
		!trimmed.endsWith('"')
	) {
		return false;
	}
	const inner = trimmed.slice(1, -1);
	if (!inner || inner.includes('"')) return false;
	for (let i = 0; i < inner.length; i += 1) {
		if (inner.charCodeAt(i) < 32 || inner.charCodeAt(i) === 127) {
			return false;
		}
	}
	return true;
}

/**
 * Validates HTTP Range / Content-Range / strong ETag responses fail-closed
 * before appending bytes or reconciling HTTP 416 as complete.
 * Mirrors Rust `engine::evaluate_range_response_strict`.
 */
export function evaluateRangeResponse({
	status,
	requestedOffset,
	contentRange,
	expectedEtag,
	responseEtag,
	contentEncodingChanged = false,
	expectedTotalBytes = null,
}: {
	status: number;
	requestedOffset: number;
	contentRange: string | null;
	expectedEtag: string | null;
	responseEtag: string | null;
	contentEncodingChanged?: boolean;
	expectedTotalBytes?: number | null;
}): RangeDecision {
	if (status === 200) {
		return requestedOffset > 0
			? { action: "restart", reason: "server-ignored-range" }
			: { action: "append", start: 0, total: expectedTotalBytes };
	}
	if (contentEncodingChanged) {
		return { action: "restart", reason: "encoding-changed" };
	}
	const exp = expectedEtag?.trim() ?? "";
	const resp = responseEtag?.trim() ?? "";
	if (!exp || !resp) {
		return { action: "restart", reason: "strong-validator-unavailable" };
	}
	if (!isStrongEtag(exp) || !isStrongEtag(resp)) {
		return { action: "restart", reason: "weak-validator-rejected" };
	}
	if (exp !== resp) {
		return { action: "restart", reason: "etag-changed" };
	}
	if (status === 416) {
		if (
			expectedTotalBytes !== null &&
			expectedTotalBytes > 0 &&
			requestedOffset === expectedTotalBytes
		) {
			return { action: "reconcile", reason: "range-not-satisfiable" };
		}
		return { action: "restart", reason: "range-not-satisfiable" };
	}
	if (status === 206) {
		if (!contentRange) {
			return { action: "fail", reason: "missing-content-range" };
		}
		const match = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(
			contentRange.trim(),
		);
		if (!match) {
			return { action: "fail", reason: "malformed-content-range" };
		}
		const start = Number.parseInt(match[1]!, 10);
		const end = Number.parseInt(match[2]!, 10);
		const total = match[3] === "*" ? null : Number.parseInt(match[3]!, 10);
		if (
			start !== requestedOffset ||
			end < start ||
			(total !== null && end >= total)
		) {
			return { action: "restart", reason: "offset-mismatch" };
		}
		return { action: "append", start, total };
	}
	return { action: "fail", reason: `unexpected-status-${status}` };
}

export function computeEtaSeconds({
	downloadedBytes,
	totalBytes,
	bytesPerSecond,
}: {
	downloadedBytes: number;
	totalBytes: number | null;
	bytesPerSecond: number;
}): number | null {
	if (
		totalBytes === null ||
		totalBytes <= downloadedBytes ||
		!Number.isFinite(bytesPerSecond) ||
		bytesPerSecond <= 1
	) {
		return null;
	}
	return Math.ceil((totalBytes - downloadedBytes) / bytesPerSecond);
}
