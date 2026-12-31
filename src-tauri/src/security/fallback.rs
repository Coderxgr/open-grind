use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

use tauri::AppHandle;

use super::{
	AutoLockTimeout, BackoffSnapshot, NotificationPrivacyMode, PermissionItem,
	ScreenshotMode, SecurityError, SecurityEvent, SecurityState,
};

struct FallbackState {
	screenshot_mode: ScreenshotMode,
	recent_apps_privacy: bool,
	panic_mode_enabled: bool,
	face_down_enabled: bool,
	notification_privacy_mode: NotificationPrivacyMode,
	app_lock_enabled: bool,
	has_pin: bool,
	auto_lock_timeout: AutoLockTimeout,
	lock_on_background: bool,
	app_locked: bool,
	failed_attempts: u32,
	locked_until: Option<Instant>,
}

impl Default for FallbackState {
	fn default() -> Self {
		Self {
			screenshot_mode: ScreenshotMode::Off,
			recent_apps_privacy: false,
			panic_mode_enabled: false,
			face_down_enabled: false,
			notification_privacy_mode: NotificationPrivacyMode::Full,
			app_lock_enabled: false,
			has_pin: false,
			auto_lock_timeout: AutoLockTimeout::Immediately,
			lock_on_background: true,
			app_locked: false,
			failed_attempts: 0,
			locked_until: None,
		}
	}
}

static STATE: Mutex<Option<FallbackState>> = Mutex::new(None);

fn with_state<T>(f: impl FnOnce(&mut FallbackState) -> T) -> T {
	let mut guard = STATE.lock().unwrap_or_else(PoisonError::into_inner);
	let state = guard.get_or_insert_with(FallbackState::default);
	f(state)
}

fn snapshot(state: &FallbackState) -> SecurityState {
	let remaining_ms = state
		.locked_until
		.and_then(|until| until.checked_duration_since(Instant::now()))
		.map_or(0, |d| d.as_millis() as u64);
	SecurityState {
		screenshot_mode: state.screenshot_mode,
		recent_apps_privacy: state.recent_apps_privacy,
		recent_apps_coupled_with_flag_secure: false,
		panic_mode_enabled: state.panic_mode_enabled,
		face_down_enabled: state.face_down_enabled,
		face_down_sensor_available: false,
		notification_privacy_mode: state.notification_privacy_mode,
		app_lock_enabled: state.app_lock_enabled,
		has_pin: state.has_pin,
		biometric_enabled: false,
		biometric_status: "no-hardware".to_owned(),
		auto_lock_timeout: state.auto_lock_timeout,
		lock_on_background: state.lock_on_background,
		app_locked: state.app_locked,
		flag_secure_active: state.app_locked
			|| state.screenshot_mode == ScreenshotMode::AllScreens,
		recents_screenshot_disabled: state.app_locked
			|| state.recent_apps_privacy,
		primary_reason: if state.app_locked {
			"APP_LOCKED".to_owned()
		} else {
			"NORMAL".to_owned()
		},
		sdk_int: 0,
		locked_chats_configured: false,
		failed_attempts: state.failed_attempts,
		lockout_remaining_ms: remaining_ms,
		permissions: vec![
			PermissionItem {
				id: "notifications".to_owned(),
				status: "not-applicable".to_owned(),
				declared: false,
			},
			PermissionItem {
				id: "microphone".to_owned(),
				status: "not-applicable".to_owned(),
				declared: false,
			},
			PermissionItem {
				id: "camera".to_owned(),
				status: "not-applicable".to_owned(),
				declared: false,
			},
			PermissionItem {
				id: "location".to_owned(),
				status: "not-applicable".to_owned(),
				declared: false,
			},
			PermissionItem {
				id: "photosMedia".to_owned(),
				status: "not-applicable".to_owned(),
				declared: false,
			},
		],
	}
}

pub(super) fn watch_events(
	_app: &AppHandle,
	_on_event: tauri::ipc::Channel<SecurityEvent>,
) -> Result<(), SecurityError> {
	Ok(())
}

pub(super) async fn get_state(
	_app: &AppHandle,
) -> Result<SecurityState, SecurityError> {
	Ok(with_state(|s| snapshot(s)))
}

pub(super) async fn set_screenshot_mode(
	_app: &AppHandle,
	mode: ScreenshotMode,
) -> Result<SecurityState, SecurityError> {
	Ok(with_state(|s| {
		s.screenshot_mode = mode;
		snapshot(s)
	}))
}

pub(super) async fn set_recent_apps_privacy(
	_app: &AppHandle,
	enabled: bool,
) -> Result<SecurityState, SecurityError> {
	Ok(with_state(|s| {
		s.recent_apps_privacy = enabled;
		snapshot(s)
	}))
}

pub(super) async fn set_panic_mode_enabled(
	_app: &AppHandle,
	enabled: bool,
) -> Result<SecurityState, SecurityError> {
	Ok(with_state(|s| {
		s.panic_mode_enabled = enabled;
		snapshot(s)
	}))
}

pub(super) async fn set_face_down_enabled(
	_app: &AppHandle,
	_enabled: bool,
) -> Result<SecurityState, SecurityError> {
	Err(SecurityError::new("sensor-unavailable"))
}

pub(super) async fn trigger_panic_mode(
	_app: &AppHandle,
) -> Result<SecurityState, SecurityError> {
	Ok(with_state(|s| {
		if s.app_lock_enabled && s.has_pin {
			s.app_locked = true;
		}
		snapshot(s)
	}))
}

pub(super) async fn clear_panic_cover(
	_app: &AppHandle,
) -> Result<SecurityState, SecurityError> {
	Ok(with_state(|s| snapshot(s)))
}

pub(super) async fn set_notification_privacy_mode(
	_app: &AppHandle,
	mode: NotificationPrivacyMode,
) -> Result<SecurityState, SecurityError> {
	Ok(with_state(|s| {
		s.notification_privacy_mode = mode;
		snapshot(s)
	}))
}

pub(super) async fn set_route_state(
	_app: &AppHandle,
	_path: &str,
	_media_overlay_open: bool,
	_seq: u64,
) -> Result<(), SecurityError> {
	Ok(())
}

pub(super) async fn set_app_lock_config(
	_app: &AppHandle,
	enabled: bool,
	has_pin: bool,
	auto_lock_timeout: AutoLockTimeout,
	lock_on_background: bool,
	_bump_config_version: bool,
) -> Result<SecurityState, SecurityError> {
	Ok(with_state(|s| {
		s.app_lock_enabled = enabled;
		s.has_pin = has_pin;
		s.auto_lock_timeout = auto_lock_timeout;
		s.lock_on_background = lock_on_background;
		if !enabled || !has_pin {
			s.app_locked = false;
		}
		snapshot(s)
	}))
}

pub(super) async fn set_app_locked(
	_app: &AppHandle,
	locked: bool,
) -> Result<SecurityState, SecurityError> {
	Ok(with_state(|s| {
		s.app_locked = locked && s.app_lock_enabled && s.has_pin;
		snapshot(s)
	}))
}

pub(super) async fn get_backoff(
	_app: &AppHandle,
) -> Result<BackoffSnapshot, SecurityError> {
	Ok(with_state(|s| {
		let remaining_ms = s
			.locked_until
			.and_then(|u| u.checked_duration_since(Instant::now()))
			.map_or(0, |d| d.as_millis() as u64);
		BackoffSnapshot {
			failed_attempts: s.failed_attempts,
			remaining_ms,
		}
	}))
}

pub(super) async fn record_pin_failure(
	_app: &AppHandle,
) -> Result<BackoffSnapshot, SecurityError> {
	Ok(with_state(|s| {
		s.failed_attempts = s.failed_attempts.saturating_add(1);
		let duration_ms: u64 = match s.failed_attempts {
			0..=3 => 0,
			4 => 5_000,
			5 => 15_000,
			6 => 30_000,
			7 => 60_000,
			8 => 300_000,
			_ => 900_000,
		};
		s.locked_until = if duration_ms > 0 {
			Some(Instant::now() + Duration::from_millis(duration_ms))
		} else {
			None
		};
		BackoffSnapshot {
			failed_attempts: s.failed_attempts,
			remaining_ms: duration_ms,
		}
	}))
}

pub(super) async fn record_pin_success(
	_app: &AppHandle,
) -> Result<BackoffSnapshot, SecurityError> {
	Ok(with_state(|s| {
		s.failed_attempts = 0;
		s.locked_until = None;
		BackoffSnapshot {
			failed_attempts: 0,
			remaining_ms: 0,
		}
	}))
}

pub(super) async fn enable_biometric(
	_app: &AppHandle,
	_title: &str,
	_subtitle: &str,
	_cancel_label: &str,
) -> Result<SecurityState, SecurityError> {
	Err(SecurityError::new("no-hardware"))
}

pub(super) async fn disable_biometric(
	_app: &AppHandle,
) -> Result<SecurityState, SecurityError> {
	Ok(with_state(|s| snapshot(s)))
}

pub(super) async fn authenticate_biometric(
	_app: &AppHandle,
	_title: &str,
	_subtitle: &str,
	_cancel_label: &str,
) -> Result<SecurityState, SecurityError> {
	Err(SecurityError::new("no-hardware"))
}

pub(super) async fn set_locked_chat_hashes(
	_app: &AppHandle,
	_hmac_key_base64: &str,
	_hashes: &[String],
) -> Result<(), SecurityError> {
	Ok(())
}

pub(super) async fn open_system_settings(
	_app: &AppHandle,
) -> Result<(), SecurityError> {
	Err(SecurityError::new("settings-unavailable"))
}

pub(super) async fn restart_app(app: &AppHandle) -> Result<(), SecurityError> {
	app.restart();
}

pub(super) async fn get_dynamic_colors(
	_app: &AppHandle,
) -> Result<serde_json::Value, SecurityError> {
	Ok(serde_json::json!({
		"available": false,
		"apiLevel": 0,
		"reason": "unsupported-platform",
	}))
}

pub(super) async fn get_device_storage(
	_app: &AppHandle,
) -> Result<serde_json::Value, SecurityError> {
	Ok(serde_json::json!({ "supported": false }))
}

pub(super) async fn get_network_status(
	_app: &AppHandle,
) -> Result<serde_json::Value, SecurityError> {
	Ok(serde_json::json!({
		"available": true,
		"transport": "unknown",
		"metered": false,
		"internetValidated": false,
		"captivePortal": false,
		"vpnActive": false,
		"apiLevel": 0,
	}))
}

pub(super) async fn save_media_to_downloads(
	_app: &AppHandle,
	_temp_path: &str,
	_display_name: &str,
	_mime_type: &str,
	_category: &str,
) -> Result<serde_json::Value, SecurityError> {
	Err(SecurityError::new("unsupported-platform"))
}

pub(super) async fn open_downloaded_file(
	_app: &AppHandle,
	_uri: &str,
	_mime_type: Option<&str>,
) -> Result<(), SecurityError> {
	Err(SecurityError::new("unsupported-platform"))
}

pub(super) async fn delete_downloaded_file(
	_app: &AppHandle,
	_uri: &str,
) -> Result<(), SecurityError> {
	Err(SecurityError::new("unsupported-platform"))
}

pub(super) async fn pick_custom_download_folder(
	_app: &AppHandle,
) -> Result<serde_json::Value, SecurityError> {
	Err(SecurityError::new("unsupported-platform"))
}

pub(super) async fn get_custom_download_folder(
	_app: &AppHandle,
) -> Result<serde_json::Value, SecurityError> {
	Ok(serde_json::json!({
		"configured": false,
		"accessible": true,
		"label": null,
		"error": null,
	}))
}

pub(super) async fn reset_custom_download_folder(
	_app: &AppHandle,
) -> Result<serde_json::Value, SecurityError> {
	Ok(serde_json::json!({
		"configured": false,
		"accessible": true,
		"label": null,
		"error": null,
	}))
}

pub(super) async fn load_download_thumbnail(
	_app: &AppHandle,
	_uri: &str,
	_mime_type: Option<&str>,
) -> Result<serde_json::Value, SecurityError> {
	Ok(serde_json::json!({
		"kind": "file",
		"dataUrl": null,
	}))
}

pub(super) async fn notify_download_state(
	_app: &AppHandle,
	_task_id: &str,
	_state: &str,
	_received: u64,
	_total: Option<u64>,
	_enabled: bool,
) -> Result<(), SecurityError> {
	Ok(())
}

pub(super) async fn sync_download_service(
	_app: &AppHandle,
	_active_count: u32,
	_paused_count: u32,
	_queued_count: u32,
	_speed_bps: u64,
	_enabled: bool,
) -> Result<(), SecurityError> {
	Ok(())
}
