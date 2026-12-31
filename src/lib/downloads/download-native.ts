import { invoke } from "@tauri-apps/api/core";

export interface CustomFolderStatus {
	configured: boolean;
	accessible: boolean;
	label: string | null;
	error: string | null;
}

export interface DownloadThumbnailResult {
	kind: "image" | "video" | "gif" | "audio" | "file" | "missing";
	dataUrl: string | null;
}

export function mediaKindForMime(
	mimeType: string | null | undefined,
): "photo" | "video" | "audio" | "gif" | "file" {
	const m = (mimeType ?? "").toLowerCase().split(";")[0]?.trim() ?? "";
	if (m === "image/gif") return "gif";
	if (m.startsWith("image/")) return "photo";
	if (m.startsWith("video/")) return "video";
	if (m.startsWith("audio/")) return "audio";
	return "file";
}

export async function getCustomDownloadFolder(): Promise<CustomFolderStatus> {
	try {
		return await invoke<CustomFolderStatus>("download_get_custom_folder");
	} catch {
		return {
			configured: false,
			accessible: true,
			label: null,
			error: null,
		};
	}
}

export async function pickCustomDownloadFolder(): Promise<CustomFolderStatus> {
	return invoke<CustomFolderStatus>("download_pick_custom_folder");
}

export async function resetCustomDownloadFolder(): Promise<CustomFolderStatus> {
	return invoke<CustomFolderStatus>("download_reset_custom_folder");
}

export async function loadLocalDownloadThumbnail({
	fileUri,
	mimeType,
}: {
	fileUri: string;
	mimeType: string;
}): Promise<DownloadThumbnailResult> {
	try {
		return await invoke<DownloadThumbnailResult>(
			"download_load_thumbnail",
			{ fileUri, mimeType },
		);
	} catch {
		return { kind: "missing", dataUrl: null };
	}
}

export function notifyNativeDownloadState({
	taskId,
	state,
	received,
	total,
	enabled,
}: {
	taskId: string;
	state: string;
	received: number;
	total: number | null;
	enabled: boolean;
}): void {
	void invoke("download_notify_state", {
		taskId,
		state,
		received,
		total,
		enabled,
	}).catch(() => {
		// Non-Android / unsupported platforms ignore native download notifications.
	});
}

export function syncNativeDownloadService({
	activeCount,
	pausedCount,
	queuedCount,
	speedBps,
	enabled,
}: {
	activeCount: number;
	pausedCount: number;
	queuedCount: number;
	speedBps: number;
	enabled: boolean;
}): void {
	void invoke("download_service_sync", {
		activeCount,
		pausedCount,
		queuedCount,
		speedBps: Math.max(0, Math.round(speedBps)),
		enabled,
	}).catch(() => {
		// Non-Android / unsupported platforms ignore foreground service sync.
	});
}

export function setNativeSpeedLimit(bytesPerSecond: number): void {
	void invoke("album_media_set_speed_limit", {
		bytesPerSecond: Math.max(0, Math.round(bytesPerSecond)),
	}).catch(() => {
		// Ignore on non-Tauri environments.
	});
}

export function cleanupNativePartialFile(taskId: string): void {
	void invoke("download_cleanup_partial", { taskId }).catch(() => {});
}
