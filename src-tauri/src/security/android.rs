use serde::{Deserialize, Serialize};
use tauri::plugin::{PluginApi, PluginHandle};
use tauri::{AppHandle, Manager, Wry};

use super::{
	AutoLockTimeout, BackoffSnapshot, NotificationPrivacyMode, ScreenshotMode,
	SecurityError, SecurityEvent, SecurityState,
};

struct AndroidSecurity(PluginHandle<Wry>);

#[derive(Serialize)]
struct ModeRequest<'a> {
	mode: &'a str,
}

#[derive(Serialize)]
struct EnabledRequest {
	enabled: bool,
}

#[derive(Serialize)]
struct LockedRequest {
	locked: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RouteStateRequest<'a> {
	path: &'a str,
	media_overlay_open: bool,
	seq: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AppLockConfigRequest<'a> {
	enabled: bool,
	has_pin: bool,
	auto_lock_timeout: &'a str,
	lock_on_background: bool,
	bump_config_version: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct BiometricPromptRequest<'a> {
	title: &'a str,
	subtitle: &'a str,
	cancel_label: &'a str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct WatchRequest {
	on_event: tauri::ipc::Channel<SecurityEvent>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BackoffWire {
	failed_attempts: u32,
	remaining_ms: u64,
}

pub(super) fn register(
	app: &AppHandle,
	api: &PluginApi<Wry, ()>,
) -> Result<(), Box<dyn std::error::Error>> {
	let handle = api
		.register_android_plugin("org.opengrind.security", "SecurityPlugin")?;
	app.manage(AndroidSecurity(handle));
	Ok(())
}

fn handle(app: &AppHandle) -> Result<PluginHandle<Wry>, SecurityError> {
	app.try_state::<AndroidSecurity>()
		.map(|s| s.0.clone())
		.ok_or_else(|| SecurityError::new("security-plugin-unavailable"))
}

pub(super) fn watch_events(
	app: &AppHandle,
	on_event: tauri::ipc::Channel<SecurityEvent>,
) -> Result<(), SecurityError> {
	handle(app)?
		.run_mobile_plugin::<serde_json::Value>(
			"watchEvents",
			WatchRequest { on_event },
		)
		.map(drop)
		.map_err(|e| SecurityError::new(e.to_string()))
}

pub(super) async fn get_state(
	app: &AppHandle,
) -> Result<SecurityState, SecurityError> {
	handle(app)?
		.run_mobile_plugin_async("getState", ())
		.await
		.map_err(|e| SecurityError::new(e.to_string()))
}

pub(super) async fn set_screenshot_mode(
	app: &AppHandle,
	mode: ScreenshotMode,
) -> Result<SecurityState, SecurityError> {
	handle(app)?
		.run_mobile_plugin_async(
			"setScreenshotMode",
			ModeRequest { mode: mode.wire() },
		)
		.await
		.map_err(|e| SecurityError::new(e.to_string()))
}

pub(super) async fn set_recent_apps_privacy(
	app: &AppHandle,
	enabled: bool,
) -> Result<SecurityState, SecurityError> {
	handle(app)?
		.run_mobile_plugin_async(
			"setRecentAppsPrivacy",
			EnabledRequest { enabled },
		)
		.await
		.map_err(|e| SecurityError::new(e.to_string()))
}

pub(super) async fn set_panic_mode_enabled(
	app: &AppHandle,
	enabled: bool,
) -> Result<SecurityState, SecurityError> {
	handle(app)?
		.run_mobile_plugin_async(
			"setPanicModeEnabled",
			EnabledRequest { enabled },
		)
		.await
		.map_err(|e| SecurityError::new(e.to_string()))
}

pub(super) async fn set_face_down_enabled(
	app: &AppHandle,
	enabled: bool,
) -> Result<SecurityState, SecurityError> {
	handle(app)?
		.run_mobile_plugin_async(
			"setFaceDownEnabled",
			EnabledRequest { enabled },
		)
		.await
		.map_err(|e| SecurityError::new(e.to_string()))
}

pub(super) async fn trigger_panic_mode(
	app: &AppHandle,
) -> Result<SecurityState, SecurityError> {
	handle(app)?
		.run_mobile_plugin_async("triggerPanicMode", ())
		.await
		.map_err(|e| SecurityError::new(e.to_string()))
}

pub(super) async fn clear_panic_cover(
	app: &AppHandle,
) -> Result<SecurityState, SecurityError> {
	handle(app)?
		.run_mobile_plugin_async("clearPanicCover", ())
		.await
		.map_err(|e| SecurityError::new(e.to_string()))
}

pub(super) async fn set_notification_privacy_mode(
	app: &AppHandle,
	mode: NotificationPrivacyMode,
) -> Result<SecurityState, SecurityError> {
	handle(app)?
		.run_mobile_plugin_async(
			"setNotificationPrivacyMode",
			ModeRequest { mode: mode.wire() },
		)
		.await
		.map_err(|e| SecurityError::new(e.to_string()))
}

pub(super) async fn set_route_state(
	app: &AppHandle,
	path: &str,
	media_overlay_open: bool,
	seq: u64,
) -> Result<(), SecurityError> {
	handle(app)?
		.run_mobile_plugin_async::<serde_json::Value>(
			"setRouteState",
			RouteStateRequest {
				path,
				media_overlay_open,
				seq,
			},
		)
		.await
		.map(drop)
		.map_err(|e| SecurityError::new(e.to_string()))
}

pub(super) async fn set_app_lock_config(
	app: &AppHandle,
	enabled: bool,
	has_pin: bool,
	auto_lock_timeout: AutoLockTimeout,
	lock_on_background: bool,
	bump_config_version: bool,
) -> Result<SecurityState, SecurityError> {
	handle(app)?
		.run_mobile_plugin_async(
			"setAppLockConfig",
			AppLockConfigRequest {
				enabled,
				has_pin,
				auto_lock_timeout: auto_lock_timeout.wire(),
				lock_on_background,
				bump_config_version,
			},
		)
		.await
		.map_err(|e| SecurityError::new(e.to_string()))
}

pub(super) async fn set_app_locked(
	app: &AppHandle,
	locked: bool,
) -> Result<SecurityState, SecurityError> {
	handle(app)?
		.run_mobile_plugin_async("setAppLocked", LockedRequest { locked })
		.await
		.map_err(|e| SecurityError::new(e.to_string()))
}

pub(super) async fn get_backoff(
	app: &AppHandle,
) -> Result<BackoffSnapshot, SecurityError> {
	let wire: BackoffWire = handle(app)?
		.run_mobile_plugin_async("getBackoffState", ())
		.await
		.map_err(|e| SecurityError::new(e.to_string()))?;
	Ok(BackoffSnapshot {
		failed_attempts: wire.failed_attempts,
		remaining_ms: wire.remaining_ms,
	})
}

pub(super) async fn record_pin_failure(
	app: &AppHandle,
) -> Result<BackoffSnapshot, SecurityError> {
	let wire: BackoffWire = handle(app)?
		.run_mobile_plugin_async("recordPinFailure", ())
		.await
		.map_err(|e| SecurityError::new(e.to_string()))?;
	Ok(BackoffSnapshot {
		failed_attempts: wire.failed_attempts,
		remaining_ms: wire.remaining_ms,
	})
}

pub(super) async fn record_pin_success(
	app: &AppHandle,
) -> Result<BackoffSnapshot, SecurityError> {
	let wire: BackoffWire = handle(app)?
		.run_mobile_plugin_async("recordPinSuccess", ())
		.await
		.map_err(|e| SecurityError::new(e.to_string()))?;
	Ok(BackoffSnapshot {
		failed_attempts: wire.failed_attempts,
		remaining_ms: wire.remaining_ms,
	})
}

pub(super) async fn enable_biometric(
	app: &AppHandle,
	title: &str,
	subtitle: &str,
	cancel_label: &str,
) -> Result<SecurityState, SecurityError> {
	handle(app)?
		.run_mobile_plugin_async(
			"enableBiometric",
			BiometricPromptRequest {
				title,
				subtitle,
				cancel_label,
			},
		)
		.await
		.map_err(|e| SecurityError::new(e.to_string()))
}

pub(super) async fn disable_biometric(
	app: &AppHandle,
) -> Result<SecurityState, SecurityError> {
	handle(app)?
		.run_mobile_plugin_async("disableBiometric", ())
		.await
		.map_err(|e| SecurityError::new(e.to_string()))
}

pub(super) async fn authenticate_biometric(
	app: &AppHandle,
	title: &str,
	subtitle: &str,
	cancel_label: &str,
) -> Result<SecurityState, SecurityError> {
	handle(app)?
		.run_mobile_plugin_async(
			"authenticateBiometric",
			BiometricPromptRequest {
				title,
				subtitle,
				cancel_label,
			},
		)
		.await
		.map_err(|e| SecurityError::new(e.to_string()))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LockedChatHashesRequest<'a> {
	hmac_key_base64: &'a str,
	hashes: &'a [String],
}

pub(super) async fn set_locked_chat_hashes(
	app: &AppHandle,
	hmac_key_base64: &str,
	hashes: &[String],
) -> Result<(), SecurityError> {
	handle(app)?
		.run_mobile_plugin_async::<serde_json::Value>(
			"setLockedChatHashes",
			LockedChatHashesRequest {
				hmac_key_base64,
				hashes,
			},
		)
		.await
		.map(drop)
		.map_err(|e| SecurityError::new(e.to_string()))
}

pub(super) async fn open_system_settings(
	app: &AppHandle,
) -> Result<(), SecurityError> {
	handle(app)?
		.run_mobile_plugin_async::<serde_json::Value>("openSystemSettings", ())
		.await
		.map(drop)
		.map_err(|e| SecurityError::new(e.to_string()))
}

pub(super) async fn restart_app(app: &AppHandle) -> Result<(), SecurityError> {
	handle(app)?
		.run_mobile_plugin_async::<serde_json::Value>("restartApp", ())
		.await
		.map(drop)
		.map_err(|e| SecurityError::new(e.to_string()))
}

pub(super) async fn get_dynamic_colors(
	app: &AppHandle,
) -> Result<serde_json::Value, SecurityError> {
	handle(app)?
		.run_mobile_plugin_async::<serde_json::Value>("getDynamicColors", ())
		.await
		.map_err(|e| SecurityError::new(e.to_string()))
}

pub(super) async fn get_device_storage(
	app: &AppHandle,
) -> Result<serde_json::Value, SecurityError> {
	handle(app)?
		.run_mobile_plugin_async::<serde_json::Value>("getDeviceStorage", ())
		.await
		.map_err(|e| SecurityError::new(e.to_string()))
}

pub(super) async fn get_network_status(
	app: &AppHandle,
) -> Result<serde_json::Value, SecurityError> {
	handle(app)?
		.run_mobile_plugin_async::<serde_json::Value>("getNetworkStatus", ())
		.await
		.map_err(|e| SecurityError::new(e.to_string()))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SaveMediaRequest<'a> {
	temp_path: &'a str,
	display_name: &'a str,
	mime_type: &'a str,
	category: &'a str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MediaUriRequest<'a> {
	uri: &'a str,
	mime_type: Option<&'a str>,
}

pub(super) async fn save_media_to_downloads(
	app: &AppHandle,
	temp_path: &str,
	display_name: &str,
	mime_type: &str,
	category: &str,
) -> Result<serde_json::Value, SecurityError> {
	handle(app)?
		.run_mobile_plugin_async::<serde_json::Value>(
			"saveMediaToDownloads",
			SaveMediaRequest {
				temp_path,
				display_name,
				mime_type,
				category,
			},
		)
		.await
		.map_err(|e| SecurityError::new(e.to_string()))
}

pub(super) async fn open_downloaded_file(
	app: &AppHandle,
	uri: &str,
	mime_type: Option<&str>,
) -> Result<(), SecurityError> {
	handle(app)?
		.run_mobile_plugin_async::<serde_json::Value>(
			"openDownloadedFile",
			MediaUriRequest { uri, mime_type },
		)
		.await
		.map(drop)
		.map_err(|e| SecurityError::new(e.to_string()))
}

pub(super) async fn delete_downloaded_file(
	app: &AppHandle,
	uri: &str,
) -> Result<(), SecurityError> {
	handle(app)?
		.run_mobile_plugin_async::<serde_json::Value>(
			"deleteDownloadedFile",
			MediaUriRequest {
				uri,
				mime_type: None,
			},
		)
		.await
		.map(drop)
		.map_err(|e| SecurityError::new(e.to_string()))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DownloadNotifyRequest<'a> {
	task_id: &'a str,
	state: &'a str,
	received: u64,
	total: Option<u64>,
	enabled: bool,
}

pub(super) async fn pick_custom_download_folder(
	app: &AppHandle,
) -> Result<serde_json::Value, SecurityError> {
	handle(app)?
		.run_mobile_plugin_async::<serde_json::Value>(
			"pickCustomDownloadFolder",
			(),
		)
		.await
		.map_err(|e| SecurityError::new(e.to_string()))
}

pub(super) async fn get_custom_download_folder(
	app: &AppHandle,
) -> Result<serde_json::Value, SecurityError> {
	handle(app)?
		.run_mobile_plugin_async::<serde_json::Value>(
			"getCustomDownloadFolder",
			(),
		)
		.await
		.map_err(|e| SecurityError::new(e.to_string()))
}

pub(super) async fn reset_custom_download_folder(
	app: &AppHandle,
) -> Result<serde_json::Value, SecurityError> {
	handle(app)?
		.run_mobile_plugin_async::<serde_json::Value>(
			"resetCustomDownloadFolder",
			(),
		)
		.await
		.map_err(|e| SecurityError::new(e.to_string()))
}

pub(super) async fn load_download_thumbnail(
	app: &AppHandle,
	uri: &str,
	mime_type: Option<&str>,
) -> Result<serde_json::Value, SecurityError> {
	handle(app)?
		.run_mobile_plugin_async::<serde_json::Value>(
			"loadDownloadThumbnail",
			MediaUriRequest { uri, mime_type },
		)
		.await
		.map_err(|e| SecurityError::new(e.to_string()))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DownloadServiceSyncRequest {
	active_count: u32,
	paused_count: u32,
	queued_count: u32,
	speed_bps: u64,
	enabled: bool,
}

pub(super) async fn notify_download_state(
	app: &AppHandle,
	task_id: &str,
	state: &str,
	received: u64,
	total: Option<u64>,
	enabled: bool,
) -> Result<(), SecurityError> {
	handle(app)?
		.run_mobile_plugin_async::<serde_json::Value>(
			"notifyDownloadState",
			DownloadNotifyRequest {
				task_id,
				state,
				received,
				total,
				enabled,
			},
		)
		.await
		.map(drop)
		.map_err(|e| SecurityError::new(e.to_string()))
}

pub(super) async fn sync_download_service(
	app: &AppHandle,
	active_count: u32,
	paused_count: u32,
	queued_count: u32,
	speed_bps: u64,
	enabled: bool,
) -> Result<(), SecurityError> {
	handle(app)?
		.run_mobile_plugin_async::<serde_json::Value>(
			"syncDownloadService",
			DownloadServiceSyncRequest {
				active_count,
				paused_count,
				queued_count,
				speed_bps,
				enabled,
			},
		)
		.await
		.map(drop)
		.map_err(|e| SecurityError::new(e.to_string()))
}
