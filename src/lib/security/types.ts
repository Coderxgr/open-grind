import z from "zod";

export const SCREENSHOT_MODES = ["off", "sensitive", "all"] as const;
export const screenshotModeSchema = z.enum(SCREENSHOT_MODES);
export type ScreenshotMode = z.infer<typeof screenshotModeSchema>;

export const NOTIFICATION_PRIVACY_MODES = [
	"full",
	"hide-content",
	"private",
] as const;
export const notificationPrivacyModeSchema = z.enum(NOTIFICATION_PRIVACY_MODES);
export type NotificationPrivacyMode = z.infer<
	typeof notificationPrivacyModeSchema
>;

export const AUTO_LOCK_TIMEOUTS = [
	"immediately",
	"30s",
	"1m",
	"5m",
	"15m",
	"30m",
] as const;
export const autoLockTimeoutSchema = z.enum(AUTO_LOCK_TIMEOUTS);
export type AutoLockTimeout = z.infer<typeof autoLockTimeoutSchema>;

export const permissionItemSchema = z.object({
	id: z.string(),
	status: z.enum(["granted", "denied", "not-applicable"]),
	declared: z.boolean(),
});
export type PermissionItem = z.infer<typeof permissionItemSchema>;

export const securityStateSchema = z.object({
	screenshotMode: screenshotModeSchema,
	recentAppsPrivacy: z.boolean(),
	recentAppsCoupledWithFlagSecure: z.boolean(),
	panicModeEnabled: z.boolean(),
	faceDownEnabled: z.boolean(),
	faceDownSensorAvailable: z.boolean(),
	notificationPrivacyMode: notificationPrivacyModeSchema,
	appLockEnabled: z.boolean(),
	hasPin: z.boolean(),
	biometricEnabled: z.boolean(),
	biometricStatus: z.string(),
	autoLockTimeout: autoLockTimeoutSchema,
	lockOnBackground: z.boolean(),
	appLocked: z.boolean(),
	flagSecureActive: z.boolean(),
	recentsScreenshotDisabled: z.boolean(),
	primaryReason: z.string(),
	sdkInt: z.number(),
	lockedChatsConfigured: z.boolean().optional().default(false),
	failedAttempts: z.number(),
	lockoutRemainingMs: z.number(),
	permissions: z.array(permissionItemSchema),
});
export type SecurityState = z.infer<typeof securityStateSchema>;

export const DEFAULT_SECURITY_STATE: SecurityState = {
	screenshotMode: "off",
	recentAppsPrivacy: false,
	recentAppsCoupledWithFlagSecure: false,
	panicModeEnabled: false,
	faceDownEnabled: false,
	faceDownSensorAvailable: false,
	notificationPrivacyMode: "full",
	appLockEnabled: false,
	hasPin: false,
	biometricEnabled: false,
	biometricStatus: "no-hardware",
	autoLockTimeout: "immediately",
	lockOnBackground: true,
	appLocked: false,
	flagSecureActive: false,
	recentsScreenshotDisabled: false,
	primaryReason: "NORMAL",
	sdkInt: 0,
	lockedChatsConfigured: false,
	failedAttempts: 0,
	lockoutRemainingMs: 0,
	permissions: [],
};

export const securityErrorSchema = z.object({ code: z.string() });

export function securityErrorCode(error: unknown): string {
	const parsed = securityErrorSchema.safeParse(error);
	if (parsed.success) return parsed.data.code;
	if (typeof error === "string") return error;
	return "unknown";
}
