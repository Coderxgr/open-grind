import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
	invoke: vi.fn(() =>
		Promise.resolve({
			available: true,
			transport: "wifi",
			metered: false,
			internetValidated: true,
			captivePortal: false,
			vpnActive: false,
			apiLevel: 37,
		}),
	),
}));

import {
	classifyHttpStatus,
	MAX_NETWORK_EVENTS,
	networkStatusStore,
	parseRetryAfter,
	sanitizeOperationLabel,
} from "./network-status.svelte.ts";

describe("F30 network status", () => {
	beforeEach(() => {
		networkStatusStore.clearDiagnostics();
	});

	it("classifies HTTP status codes accurately", () => {
		expect(classifyHttpStatus(200)).toBe("ok");
		expect(classifyHttpStatus(401)).toBe("auth-required");
		expect(classifyHttpStatus(402)).toBe("entitlement-required");
		expect(classifyHttpStatus(403)).toBe("forbidden");
		expect(classifyHttpStatus(404)).toBe("not-found");
		expect(classifyHttpStatus(408)).toBe("timeout");
		expect(classifyHttpStatus(429)).toBe("rate-limited");
		expect(classifyHttpStatus(502)).toBe("server-error");
	});

	it("parses Retry-After and redacts query params, IDs, and tokens", () => {
		expect(parseRetryAfter("30")).toBe(30);
		expect(parseRetryAfter("999999")).toBeNull();
		expect(
			sanitizeOperationLabel("GET /v3/profiles/123456789?token=sample"),
		).toBe("GET /v3/profiles/:id");
	});

	it("bounds event history to MAX_NETWORK_EVENTS (100) and generates sanitized report", async () => {
		await networkStatusStore.refresh();
		for (let i = 0; i < 120; i++) {
			networkStatusStore.recordOutcome({
				operation: `GET /v3/profiles/${i}?sig=secret`,
				status: 200,
			});
		}
		expect(networkStatusStore.events).toHaveLength(MAX_NETWORK_EVENTS);
		const ids = new Set(networkStatusStore.events.map((e) => e.id));
		expect(ids.size).toBe(MAX_NETWORK_EVENTS);
		expect(networkStatusStore.lastSuccessAt).not.toBeNull();
		networkStatusStore.recordOutcome({
			operation: "GET /v3/me",
			status: 429,
			retryAfterSec: 15,
		});
		expect(networkStatusStore.lastRateLimitedAt).not.toBeNull();
		const report = networkStatusStore.buildSanitizedReport();
		expect(report).not.toContain("secret");
		expect(report).toContain("Transport: wifi");
		expect(report).toContain("Internet Validated: true");
		expect(report).toContain("Last 429:");

		networkStatusStore.clearDiagnostics();
		expect(networkStatusStore.events).toHaveLength(0);
	});
});
