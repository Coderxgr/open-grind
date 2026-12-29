export type DownloadState =
	| "QUEUED"
	| "CONNECTING"
	| "DOWNLOADING"
	| "PAUSING"
	| "PAUSED"
	| "RETRY_WAIT"
	| "VERIFYING"
	| "FINALIZING"
	| "COMPLETED"
	| "FAILED"
	| "CANCELLING"
	| "CANCELLED";

export const VALID_TRANSITIONS: Readonly<
	Record<DownloadState, readonly DownloadState[]>
> = {
	QUEUED: ["CONNECTING", "PAUSED", "CANCELLING", "CANCELLED"],
	CONNECTING: [
		"DOWNLOADING",
		"RETRY_WAIT",
		"PAUSING",
		"FAILED",
		"CANCELLING",
	],
	DOWNLOADING: ["PAUSING", "VERIFYING", "RETRY_WAIT", "FAILED", "CANCELLING"],
	PAUSING: ["PAUSED", "FAILED", "CANCELLING"],
	PAUSED: ["QUEUED", "CONNECTING", "CANCELLING", "CANCELLED"],
	RETRY_WAIT: ["QUEUED", "CONNECTING", "PAUSED", "CANCELLING", "CANCELLED"],
	VERIFYING: ["FINALIZING", "FAILED", "CANCELLING"],
	FINALIZING: ["COMPLETED", "FAILED"],
	COMPLETED: [],
	FAILED: ["QUEUED", "CANCELLED"],
	CANCELLING: ["CANCELLED", "FAILED"],
	CANCELLED: [],
};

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
 * Validates HTTP Range / Content-Range / ETag responses strictly before appending bytes.
 */
export function evaluateRangeResponse({
	status,
	requestedOffset,
	contentRange,
	expectedEtag,
	responseEtag,
}: {
	status: number;
	requestedOffset: number;
	contentRange: string | null;
	expectedEtag: string | null;
	responseEtag: string | null;
}): RangeDecision {
	if (
		expectedEtag &&
		responseEtag &&
		expectedEtag.trim() !== responseEtag.trim()
	) {
		return { action: "restart", reason: "etag-changed" };
	}
	if (status === 200) {
		return requestedOffset > 0
			? { action: "restart", reason: "server-ignored-range" }
			: { action: "append", start: 0, total: null };
	}
	if (status === 416) {
		return { action: "reconcile", reason: "range-not-satisfiable" };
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
		if (start !== requestedOffset || end < start) {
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
