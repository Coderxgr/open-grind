import { invoke } from "@tauri-apps/api/core";
import z from "zod";

export const MAX_NETWORK_EVENTS = 100;

export type HttpOutcomeCategory =
	| "ok"
	| "auth-required"
	| "entitlement-required"
	| "forbidden"
	| "not-found"
	| "timeout"
	| "rate-limited"
	| "server-error"
	| "dns-error"
	| "tls-error"
	| "offline"
	| "cancelled"
	| "unknown";

export type NetworkEvent = {
	id: number;
	timestamp: number;
	operation: string;
	status: number | null;
	category: HttpOutcomeCategory;
	durationMs: number | null;
	retryAfterSec: number | null;
};

const nativeNetworkSchema = z.object({
	available: z.boolean(),
	transport: z.string(),
	metered: z.boolean(),
	internetValidated: z.boolean(),
	captivePortal: z.boolean(),
	vpnActive: z.boolean(),
	apiLevel: z.number().default(0),
});

export type NativeNetworkStatus = z.infer<typeof nativeNetworkSchema>;

export function classifyHttpStatus(status: number): HttpOutcomeCategory {
	if (status >= 200 && status < 300) return "ok";
	if (status === 401) return "auth-required";
	if (status === 402) return "entitlement-required";
	if (status === 403) return "forbidden";
	if (status === 404) return "not-found";
	if (status === 408) return "timeout";
	if (status === 429) return "rate-limited";
	if (status >= 500 && status < 600) return "server-error";
	return "unknown";
}

export function parseRetryAfter(raw: string | null | undefined): number | null {
	if (!raw) return null;
	const trimmed = raw.trim();
	if (/^\d+$/.test(trimmed)) {
		const secs = Number.parseInt(trimmed, 10);
		return Number.isFinite(secs) && secs >= 0 && secs <= 86_400
			? secs
			: null;
	}
	const dateMs = Date.parse(trimmed);
	if (Number.isFinite(dateMs)) {
		const deltaSec = Math.ceil((dateMs - Date.now()) / 1000);
		return Math.max(0, Math.min(86_400, deltaSec));
	}
	return null;
}

/** Strips query strings, tokens, and numeric IDs from route templates. */
export function sanitizeOperationLabel(raw: string): string {
	const withoutQuery = raw.split("?")[0] ?? raw;
	return withoutQuery
		.replaceAll(/\/\d+/g, "/:id")
		.replaceAll(/[a-f0-9]{24,}/gi, ":tok")
		.slice(0, 64);
}

class NetworkStatusStore {
	status = $state<NativeNetworkStatus>({
		available: true,
		transport: "unknown",
		metered: false,
		internetValidated: false,
		captivePortal: false,
		vpnActive: false,
		apiLevel: 0,
	});
	events = $state<NetworkEvent[]>([]);
	lastUpdated = $state<number | null>(null);
	lastSuccessAt = $state<number | null>(null);
	lastRateLimitedAt = $state<number | null>(null);
	#nextEventId = 1;

	async refresh(): Promise<NativeNetworkStatus> {
		try {
			const raw = await invoke("security_get_network_status");
			const parsed = nativeNetworkSchema.safeParse(raw);
			if (parsed.success) {
				this.status = parsed.data;
				this.lastUpdated = Date.now();
			}
		} catch {
			this.status = {
				...this.status,
				transport: "unknown",
				internetValidated: false,
			};
		}
		return this.status;
	}

	recordOutcome({
		operation,
		status,
		category,
		durationMs = null,
		retryAfterSec = null,
	}: {
		operation: string;
		status: number | null;
		category?: HttpOutcomeCategory;
		durationMs?: number | null;
		retryAfterSec?: number | null;
	}): void {
		const now = Date.now();
		const resolvedCategory =
			category ??
			(status !== null ? classifyHttpStatus(status) : "unknown");
		if (resolvedCategory === "ok") {
			this.lastSuccessAt = now;
		} else if (resolvedCategory === "rate-limited") {
			this.lastRateLimitedAt = now;
		}
		const event: NetworkEvent = {
			id: this.#nextEventId++,
			timestamp: now,
			operation: sanitizeOperationLabel(operation),
			status,
			category: resolvedCategory,
			durationMs,
			retryAfterSec,
		};
		this.events = [event, ...this.events].slice(0, MAX_NETWORK_EVENTS);
	}

	clearDiagnostics(): void {
		this.events = [];
	}

	/* eslint-disable no-restricted-syntax -- sanitized plain-text diagnostic report */
	buildSanitizedReport(): string {
		const lines = [
			"Open Grind — Sanitized Network Diagnostics",
			`Available: ${this.status.available}`,
			`Transport: ${this.status.transport}`,
			`Metered: ${this.status.metered}`,
			`Internet Validated: ${this.status.internetValidated}`,
			`Captive Portal: ${this.status.captivePortal}`,
			`VPN Active: ${this.status.vpnActive}`,
			`API Level: ${this.status.apiLevel}`,
			`Last Success: ${this.lastSuccessAt ? new Date(this.lastSuccessAt).toISOString() : "none"}`,
			`Last 429: ${this.lastRateLimitedAt ? new Date(this.lastRateLimitedAt).toISOString() : "none"}`,
			`Recent Events (${this.events.length}/${MAX_NETWORK_EVENTS}):`,
			...this.events
				.slice(0, 20)
				.map(
					(e) =>
						`- ${new Date(e.timestamp).toISOString()} [${e.category}] ${e.status ?? "n/a"} ${e.operation}`,
				),
		];
		return lines.join("\n");
	}
	/* eslint-enable no-restricted-syntax */
}

export const networkStatusStore = new NetworkStatusStore();
