import { describe, expect, it } from "vitest";

import {
	AUTO_LOCK_TIMEOUTS,
	DEFAULT_SECURITY_STATE,
	NOTIFICATION_PRIVACY_MODES,
	SCREENSHOT_MODES,
	securityErrorCode,
	securityStateSchema,
} from "./types";

describe("security types and schema validation", () => {
	it("accepts the default security state and matches Phase 01 fresh-install defaults", () => {
		const parsed = securityStateSchema.parse(DEFAULT_SECURITY_STATE);
		expect(parsed.screenshotMode).toBe("off");
		expect(parsed.recentAppsPrivacy).toBe(false);
		expect(parsed.panicModeEnabled).toBe(false);
		expect(parsed.faceDownEnabled).toBe(false);
		expect(parsed.notificationPrivacyMode).toBe("full");
		expect(parsed.appLockEnabled).toBe(false);
		expect(parsed.biometricEnabled).toBe(false);
		expect(parsed.autoLockTimeout).toBe("immediately");
	});

	it("exposes all required mode and timeout enums", () => {
		expect(SCREENSHOT_MODES).toEqual(["off", "sensitive", "all"]);
		expect(NOTIFICATION_PRIVACY_MODES).toEqual([
			"full",
			"hide-content",
			"private",
		]);
		expect(AUTO_LOCK_TIMEOUTS).toEqual([
			"immediately",
			"30s",
			"1m",
			"5m",
			"15m",
			"30m",
		]);
	});

	it("rejects unknown mode values", () => {
		expect(
			securityStateSchema.safeParse({
				...DEFAULT_SECURITY_STATE,
				screenshotMode: "invalid",
			}).success,
		).toBe(false);
		expect(
			securityStateSchema.safeParse({
				...DEFAULT_SECURITY_STATE,
				notificationPrivacyMode: "leaky",
			}).success,
		).toBe(false);
	});

	it("extracts error codes safely without exposing arbitrary objects", () => {
		expect(securityErrorCode({ code: "wrong-pin" })).toBe("wrong-pin");
		expect(securityErrorCode("rate-limited")).toBe("rate-limited");
		expect(securityErrorCode({ unrelated: true })).toBe("unknown");
		expect(securityErrorCode(null)).toBe("unknown");
	});
});
