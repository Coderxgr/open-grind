import { Channel, invoke } from "@tauri-apps/api/core";
import { SvelteSet } from "svelte/reactivity";

import {
	type AutoLockTimeout,
	DEFAULT_SECURITY_STATE,
	type NotificationPrivacyMode,
	type ScreenshotMode,
	type SecurityState,
	securityStateSchema,
} from "./types";

let state = $state<SecurityState>(DEFAULT_SECURITY_STATE);
let hydrated = $state(false);
let watching = false;
let routeSeq = 0;
let mediaOverlayOpen = false;
let currentPath = "/";
let pendingRouteAfterUnlock: string | null = null;
const panicListeners = new SvelteSet<() => void>();
const unlockListeners = new SvelteSet<(pendingRoute: string | null) => void>();
const downloadActionListeners = new SvelteSet<
	(action: "pause-all" | "resume-all" | "service-timeout") => void
>();

function accept(raw: unknown): SecurityState {
	const parsed = securityStateSchema.safeParse(raw);
	if (parsed.success) {
		state = parsed.data;
		hydrated = true;
	}
	return state;
}

export function securityState(): SecurityState {
	return state;
}

export function securityLoaded(): boolean {
	return hydrated;
}

export function isAppLocked(): boolean {
	return state.appLockEnabled && state.hasPin && state.appLocked;
}

export function onPanicActivated(listener: () => void): () => void {
	panicListeners.add(listener);
	return () => panicListeners.delete(listener);
}

export function onSecurityUnlocked(
	listener: (pendingRoute: string | null) => void,
): () => void {
	unlockListeners.add(listener);
	return () => unlockListeners.delete(listener);
}

export function onDownloadNotificationAction(
	listener: (action: "pause-all" | "resume-all" | "service-timeout") => void,
): () => void {
	downloadActionListeners.add(listener);
	return () => downloadActionListeners.delete(listener);
}

export function queueRouteWhileLocked(route: string): boolean {
	if (!isAppLocked()) return false;
	pendingRouteAfterUnlock = route;
	return true;
}

export function consumePendingRouteAfterUnlock(): string | null {
	const route = pendingRouteAfterUnlock;
	pendingRouteAfterUnlock = null;
	return route;
}

function handleNativeEvent(event: string): void {
	if (event === "locked") {
		state = { ...state, appLocked: true };
		return;
	}
	if (event === "unlocked") {
		state = {
			...state,
			appLocked: false,
			failedAttempts: 0,
			lockoutRemainingMs: 0,
		};
		const nextRoute = consumePendingRouteAfterUnlock();
		for (const listener of unlockListeners) listener(nextRoute);
		return;
	}
	if (event.startsWith("panic:")) {
		for (const listener of panicListeners) listener();
		void refreshSecurityState();
		return;
	}
	if (event === "panic-cleared") {
		void refreshSecurityState();
		return;
	}
	if (event === "download-action:pause-all") {
		for (const listener of downloadActionListeners) listener("pause-all");
		return;
	}
	if (event === "download-action:resume-all") {
		for (const listener of downloadActionListeners) listener("resume-all");
		return;
	}
	if (event === "download-service:timeout") {
		for (const listener of downloadActionListeners)
			listener("service-timeout");
	}
}

export async function refreshSecurityState(): Promise<SecurityState> {
	try {
		const raw = await invoke("security_state");
		return accept(raw);
	} catch {
		hydrated = true;
		return state;
	}
}

export async function startSecurityWatch(): Promise<void> {
	await refreshSecurityState();
	if (watching) return;
	watching = true;

	if (typeof window !== "undefined") {
		(
			window as { __OpenGrindOnPanic?: (source: string) => void }
		).__OpenGrindOnPanic = () => {
			for (const listener of panicListeners) listener();
		};
	}

	const onEvent = new Channel<{ event: string }>();
	onEvent.onmessage = (payload) => {
		if (payload && typeof payload.event === "string") {
			handleNativeEvent(payload.event);
		}
	};
	await invoke("security_watch_events", { onEvent }).catch(() => {
		watching = false;
	});
}

export async function syncRouteSecurity(
	path: string,
	overlayOpen?: boolean,
): Promise<void> {
	currentPath = path;
	if (overlayOpen !== undefined) mediaOverlayOpen = overlayOpen;
	routeSeq += 1;
	const seq = routeSeq;
	await invoke("security_set_route_state", {
		path: currentPath,
		mediaOverlayOpen,
		seq,
	}).catch(() => {});
}

export async function setMediaOverlaySecurity(open: boolean): Promise<void> {
	mediaOverlayOpen = open;
	await syncRouteSecurity(currentPath, open);
}

export async function setScreenshotMode(
	mode: ScreenshotMode,
): Promise<SecurityState> {
	return accept(await invoke("security_set_screenshot_mode", { mode }));
}

export async function setRecentAppsPrivacy(
	enabled: boolean,
): Promise<SecurityState> {
	return accept(
		await invoke("security_set_recent_apps_privacy", { enabled }),
	);
}

export async function setPanicModeEnabled(
	enabled: boolean,
): Promise<SecurityState> {
	return accept(await invoke("security_set_panic_mode_enabled", { enabled }));
}

export async function setFaceDownEnabled(
	enabled: boolean,
): Promise<SecurityState> {
	return accept(await invoke("security_set_face_down_enabled", { enabled }));
}

export async function triggerPanicMode(): Promise<SecurityState> {
	for (const listener of panicListeners) listener();
	return accept(await invoke("security_trigger_panic_mode"));
}

export async function setNotificationPrivacyMode(
	mode: NotificationPrivacyMode,
): Promise<SecurityState> {
	return accept(
		await invoke("security_set_notification_privacy_mode", { mode }),
	);
}

export async function enrollAppPin({
	pinCode,
	confirmPin,
	autoLockTimeout,
	lockOnBackground,
}: {
	pinCode: string;
	confirmPin: string;
	autoLockTimeout: AutoLockTimeout;
	lockOnBackground: boolean;
}): Promise<SecurityState> {
	return accept(
		await invoke("security_enroll_pin", {
			pinCode,
			confirmPin,
			autoLockTimeout,
			lockOnBackground,
		}),
	);
}

export async function verifyAppPin(pinCode: string): Promise<SecurityState> {
	const next = accept(await invoke("security_verify_pin", { pinCode }));
	if (!next.appLocked) {
		const route = consumePendingRouteAfterUnlock();
		for (const listener of unlockListeners) listener(route);
	}
	return next;
}

export async function changeAppPin({
	currentPin,
	newPin,
	confirmPin,
}: {
	currentPin: string;
	newPin: string;
	confirmPin: string;
}): Promise<SecurityState> {
	return accept(
		await invoke("security_change_pin", { currentPin, newPin, confirmPin }),
	);
}

export async function disableAppLock(
	currentPin: string,
): Promise<SecurityState> {
	return accept(await invoke("security_disable_app_lock", { currentPin }));
}

export async function updateAppLockOptions({
	autoLockTimeout,
	lockOnBackground,
}: {
	autoLockTimeout: AutoLockTimeout;
	lockOnBackground: boolean;
}): Promise<SecurityState> {
	return accept(
		await invoke("security_update_app_lock_options", {
			autoLockTimeout,
			lockOnBackground,
		}),
	);
}

export async function lockAppNow(): Promise<SecurityState> {
	return accept(await invoke("security_lock_now"));
}

export async function enableBiometricUnlock({
	currentPin,
	title,
	subtitle,
	cancelLabel,
}: {
	currentPin: string;
	title: string;
	subtitle: string;
	cancelLabel: string;
}): Promise<SecurityState> {
	return accept(
		await invoke("security_enable_biometric", {
			currentPin,
			title,
			subtitle,
			cancelLabel,
		}),
	);
}

export async function disableBiometricUnlock(): Promise<SecurityState> {
	return accept(await invoke("security_disable_biometric"));
}

export async function authenticateWithBiometric({
	title,
	subtitle,
	cancelLabel,
}: {
	title: string;
	subtitle: string;
	cancelLabel: string;
}): Promise<SecurityState> {
	const next = accept(
		await invoke("security_authenticate_biometric", {
			title,
			subtitle,
			cancelLabel,
		}),
	);
	if (!next.appLocked) {
		const route = consumePendingRouteAfterUnlock();
		for (const listener of unlockListeners) listener(route);
	}
	return next;
}

export async function openSecuritySystemSettings(): Promise<void> {
	await invoke("security_open_system_settings");
}
