#[cfg(target_os = "android")]
mod android;
#[cfg(not(target_os = "android"))]
mod fallback;
pub mod pin;

#[cfg(target_os = "android")]
use android as backend;
#[cfg(not(target_os = "android"))]
use fallback as backend;

use std::sync::atomic::{AtomicBool, Ordering};

use serde::{Deserialize, Serialize};
use tauri::plugin::{Builder, TauriPlugin};
use tauri::{AppHandle, Manager, Wry};
use zeroize::Zeroizing;

static VERIFY_IN_FLIGHT: AtomicBool = AtomicBool::new(false);

struct VerifyGuard;

impl VerifyGuard {
	fn try_acquire() -> Option<Self> {
		(!VERIFY_IN_FLIGHT.swap(true, Ordering::AcqRel)).then_some(Self)
	}
}

impl Drop for VerifyGuard {
	fn drop(&mut self) {
		VERIFY_IN_FLIGHT.store(false, Ordering::Release);
	}
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ScreenshotMode {
	Off,
	#[serde(rename = "sensitive")]
	SensitiveOnly,
	#[serde(rename = "all")]
	AllScreens,
}

impl ScreenshotMode {
	#[cfg_attr(not(target_os = "android"), allow(dead_code))]
	pub const fn wire(self) -> &'static str {
		match self {
			Self::Off => "off",
			Self::SensitiveOnly => "sensitive",
			Self::AllScreens => "all",
		}
	}
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum NotificationPrivacyMode {
	Full,
	HideContent,
	Private,
}

impl NotificationPrivacyMode {
	#[cfg_attr(not(target_os = "android"), allow(dead_code))]
	pub const fn wire(self) -> &'static str {
		match self {
			Self::Full => "full",
			Self::HideContent => "hide-content",
			Self::Private => "private",
		}
	}
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum AutoLockTimeout {
	#[serde(rename = "immediately")]
	Immediately,
	#[serde(rename = "30s")]
	After30Seconds,
	#[serde(rename = "1m")]
	After1Minute,
	#[serde(rename = "5m")]
	After5Minutes,
	#[serde(rename = "15m")]
	After15Minutes,
	#[serde(rename = "30m")]
	After30Minutes,
}

impl AutoLockTimeout {
	#[cfg_attr(not(target_os = "android"), allow(dead_code))]
	pub const fn wire(self) -> &'static str {
		match self {
			Self::Immediately => "immediately",
			Self::After30Seconds => "30s",
			Self::After1Minute => "1m",
			Self::After5Minutes => "5m",
			Self::After15Minutes => "15m",
			Self::After30Minutes => "30m",
		}
	}
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PermissionItem {
	pub id: String,
	pub status: String,
	pub declared: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SecurityState {
	pub screenshot_mode: ScreenshotMode,
	pub recent_apps_privacy: bool,
	pub recent_apps_coupled_with_flag_secure: bool,
	pub panic_mode_enabled: bool,
	pub face_down_enabled: bool,
	pub face_down_sensor_available: bool,
	pub notification_privacy_mode: NotificationPrivacyMode,
	pub app_lock_enabled: bool,
	pub has_pin: bool,
	pub biometric_enabled: bool,
	pub biometric_status: String,
	pub auto_lock_timeout: AutoLockTimeout,
	pub lock_on_background: bool,
	pub app_locked: bool,
	pub flag_secure_active: bool,
	pub recents_screenshot_disabled: bool,
	pub primary_reason: String,
	pub sdk_int: i32,
	#[serde(default)]
	pub locked_chats_configured: bool,
	pub failed_attempts: u32,
	pub lockout_remaining_ms: u64,
	pub permissions: Vec<PermissionItem>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackoffSnapshot {
	pub failed_attempts: u32,
	pub remaining_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SecurityEvent {
	pub event: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SecurityError {
	pub code: String,
}

impl SecurityError {
	pub(crate) fn new(code: impl Into<String>) -> Self {
		Self { code: code.into() }
	}
}

impl From<pin::PinError> for SecurityError {
	fn from(err: pin::PinError) -> Self {
		Self::new(err.to_string())
	}
}

pub fn plugin() -> TauriPlugin<Wry> {
	Builder::new("security")
		.setup(|_app, _api| {
			#[cfg(target_os = "android")]
			android::register(_app, &_api)?;
			Ok(())
		})
		.build()
}

async fn verify_current_pin_checked(
	app: &AppHandle,
	candidate: Zeroizing<String>,
) -> Result<(), SecurityError> {
	let _guard = VerifyGuard::try_acquire()
		.ok_or_else(|| SecurityError::from(pin::PinError::VerificationBusy))?;
	let backoff = backend::get_backoff(app).await?;
	if backoff.remaining_ms > 0 {
		return Err(SecurityError::from(pin::PinError::RateLimited));
	}
	let stored = pin::load_pin_hash()?;
	let result = tauri::async_runtime::spawn_blocking(move || {
		pin::verify_pin_against_hash(&candidate, &stored)
	})
	.await
	.map_err(|_| SecurityError::from(pin::PinError::HashingFailed))?;

	match result {
		Ok(()) => {
			let _ = backend::record_pin_success(app).await;
			Ok(())
		}
		Err(pin::PinError::WrongPin) => {
			let _ = backend::record_pin_failure(app).await;
			Err(SecurityError::from(pin::PinError::WrongPin))
		}
		Err(other) => Err(SecurityError::from(other)),
	}
}

#[tauri::command]
pub fn security_watch_events(
	app: AppHandle,
	on_event: tauri::ipc::Channel<SecurityEvent>,
) -> Result<(), SecurityError> {
	backend::watch_events(&app, on_event)
}

#[tauri::command]
pub async fn security_state(
	app: AppHandle,
) -> Result<SecurityState, SecurityError> {
	let mut state = backend::get_state(&app).await?;
	// Reconcile keyring presence with native metadata so lost credentials never look configured.
	let keyring_has_pin = pin::has_stored_pin();
	if state.has_pin && !keyring_has_pin {
		state = backend::set_app_lock_config(
			&app,
			false,
			false,
			state.auto_lock_timeout,
			state.lock_on_background,
			true,
		)
		.await?;
	}
	Ok(state)
}

#[tauri::command]
pub async fn security_set_screenshot_mode(
	app: AppHandle,
	mode: ScreenshotMode,
) -> Result<SecurityState, SecurityError> {
	backend::set_screenshot_mode(&app, mode).await
}

#[tauri::command]
pub async fn security_set_recent_apps_privacy(
	app: AppHandle,
	enabled: bool,
) -> Result<SecurityState, SecurityError> {
	backend::set_recent_apps_privacy(&app, enabled).await
}

#[tauri::command]
pub async fn security_set_panic_mode_enabled(
	app: AppHandle,
	enabled: bool,
) -> Result<SecurityState, SecurityError> {
	backend::set_panic_mode_enabled(&app, enabled).await
}

#[tauri::command]
pub async fn security_set_face_down_enabled(
	app: AppHandle,
	enabled: bool,
) -> Result<SecurityState, SecurityError> {
	backend::set_face_down_enabled(&app, enabled).await
}

pub(crate) async fn verify_pin_for_feature(
	app: &AppHandle,
	candidate: Zeroizing<String>,
) -> Result<(), SecurityError> {
	verify_current_pin_checked(app, candidate).await
}

pub(crate) async fn authenticate_biometric_for_feature(
	app: &AppHandle,
	title: &str,
	subtitle: &str,
	cancel_label: &str,
) -> Result<(), SecurityError> {
	backend::authenticate_biometric(app, title, subtitle, cancel_label)
		.await
		.map(drop)
}

pub(crate) async fn sync_locked_chat_hashes(
	app: &AppHandle,
	hmac_key_base64: &str,
	hashes: &[String],
) -> Result<(), SecurityError> {
	backend::set_locked_chat_hashes(app, hmac_key_base64, hashes).await
}

#[tauri::command]
pub async fn security_trigger_panic_mode(
	app: AppHandle,
) -> Result<SecurityState, SecurityError> {
	crate::chat_features::locked::invalidate_session();
	backend::trigger_panic_mode(&app).await
}

#[tauri::command]
pub async fn security_clear_panic_cover(
	app: AppHandle,
) -> Result<SecurityState, SecurityError> {
	backend::clear_panic_cover(&app).await
}

#[tauri::command]
pub async fn security_set_notification_privacy_mode(
	app: AppHandle,
	mode: NotificationPrivacyMode,
) -> Result<SecurityState, SecurityError> {
	backend::set_notification_privacy_mode(&app, mode).await
}

#[tauri::command]
pub async fn security_set_route_state(
	app: AppHandle,
	path: String,
	media_overlay_open: bool,
	seq: u64,
) -> Result<(), SecurityError> {
	backend::set_route_state(&app, &path, media_overlay_open, seq).await
}

#[tauri::command]
pub async fn security_enroll_pin(
	app: AppHandle,
	pin_code: String,
	confirm_pin: String,
	auto_lock_timeout: AutoLockTimeout,
	lock_on_background: bool,
) -> Result<SecurityState, SecurityError> {
	let pin_code = Zeroizing::new(pin_code);
	let confirm_pin = Zeroizing::new(confirm_pin);
	if pin::has_stored_pin() {
		return Err(SecurityError::from(pin::PinError::AlreadyConfigured));
	}
	pin::validate_enrollment(&pin_code, &confirm_pin)?;
	let hashed =
		tauri::async_runtime::spawn_blocking(move || pin::hash_pin(&pin_code))
			.await
			.map_err(|_| SecurityError::from(pin::PinError::HashingFailed))??;
	pin::store_pin_hash(&hashed)?;
	let _ = backend::record_pin_success(&app).await;
	backend::set_app_lock_config(
		&app,
		true,
		true,
		auto_lock_timeout,
		lock_on_background,
		true,
	)
	.await
}

#[tauri::command]
pub async fn security_verify_pin(
	app: AppHandle,
	pin_code: String,
) -> Result<SecurityState, SecurityError> {
	let pin_code = Zeroizing::new(pin_code);
	verify_current_pin_checked(&app, pin_code).await?;
	backend::set_app_locked(&app, false).await
}

#[tauri::command]
pub async fn security_change_pin(
	app: AppHandle,
	current_pin: String,
	new_pin: String,
	confirm_pin: String,
) -> Result<SecurityState, SecurityError> {
	let current_pin = Zeroizing::new(current_pin);
	let new_pin = Zeroizing::new(new_pin);
	let confirm_pin = Zeroizing::new(confirm_pin);
	verify_current_pin_checked(&app, current_pin).await?;
	pin::validate_enrollment(&new_pin, &confirm_pin)?;
	crate::chat_features::locked::invalidate_session();
	let hashed =
		tauri::async_runtime::spawn_blocking(move || pin::hash_pin(&new_pin))
			.await
			.map_err(|_| SecurityError::from(pin::PinError::HashingFailed))??;
	pin::store_pin_hash(&hashed)?;
	let current = backend::get_state(&app).await?;
	backend::set_app_lock_config(
		&app,
		true,
		true,
		current.auto_lock_timeout,
		current.lock_on_background,
		true,
	)
	.await
}

#[tauri::command]
pub async fn security_disable_app_lock(
	app: AppHandle,
	current_pin: String,
) -> Result<SecurityState, SecurityError> {
	let current_pin = Zeroizing::new(current_pin);
	verify_current_pin_checked(&app, current_pin).await?;
	if let Some(state) = app.try_state::<crate::state::AppState>() {
		if let Ok(client) = state.client() {
			if let Some(pid) = client
				.session_receiver()
				.borrow()
				.as_ref()
				.and_then(|s| s.credentials.profile_id.clone())
			{
				if crate::chat_features::locked::has_any_locked_chats(&pid) {
					return Err(SecurityError::new("locked-chats-exist"));
				}
			}
		}
	}
	crate::chat_features::locked::invalidate_session();
	pin::delete_stored_pin()?;
	let _ = backend::record_pin_success(&app).await;
	let current = backend::get_state(&app).await?;
	backend::set_app_lock_config(
		&app,
		false,
		false,
		current.auto_lock_timeout,
		current.lock_on_background,
		true,
	)
	.await
}

#[tauri::command]
pub async fn security_update_app_lock_options(
	app: AppHandle,
	auto_lock_timeout: AutoLockTimeout,
	lock_on_background: bool,
) -> Result<SecurityState, SecurityError> {
	let current = backend::get_state(&app).await?;
	backend::set_app_lock_config(
		&app,
		current.app_lock_enabled,
		current.has_pin,
		auto_lock_timeout,
		lock_on_background,
		false,
	)
	.await
}

#[tauri::command]
pub async fn security_lock_now(
	app: AppHandle,
) -> Result<SecurityState, SecurityError> {
	crate::chat_features::locked::invalidate_session();
	backend::set_app_locked(&app, true).await
}

#[tauri::command]
pub async fn security_enable_biometric(
	app: AppHandle,
	current_pin: String,
	title: String,
	subtitle: String,
	cancel_label: String,
) -> Result<SecurityState, SecurityError> {
	let current_pin = Zeroizing::new(current_pin);
	verify_current_pin_checked(&app, current_pin).await?;
	backend::enable_biometric(&app, &title, &subtitle, &cancel_label).await
}

#[tauri::command]
pub async fn security_disable_biometric(
	app: AppHandle,
) -> Result<SecurityState, SecurityError> {
	backend::disable_biometric(&app).await
}

#[tauri::command]
pub async fn security_authenticate_biometric(
	app: AppHandle,
	title: String,
	subtitle: String,
	cancel_label: String,
) -> Result<SecurityState, SecurityError> {
	backend::authenticate_biometric(&app, &title, &subtitle, &cancel_label)
		.await
}

#[tauri::command]
pub async fn security_open_system_settings(
	app: AppHandle,
) -> Result<(), SecurityError> {
	backend::open_system_settings(&app).await
}

#[tauri::command]
pub async fn security_restart_app(app: AppHandle) -> Result<(), SecurityError> {
	backend::restart_app(&app).await
}

#[tauri::command]
pub async fn security_get_dynamic_colors(
	app: AppHandle,
) -> Result<serde_json::Value, SecurityError> {
	backend::get_dynamic_colors(&app).await
}

#[tauri::command]
pub async fn security_get_device_storage(
	app: AppHandle,
) -> Result<serde_json::Value, SecurityError> {
	backend::get_device_storage(&app).await
}

#[tauri::command]
pub async fn security_get_network_status(
	app: AppHandle,
) -> Result<serde_json::Value, SecurityError> {
	backend::get_network_status(&app).await
}

pub(crate) async fn save_media_to_downloads(
	app: &AppHandle,
	temp_path: &str,
	display_name: &str,
	mime_type: &str,
	category: &str,
) -> Result<serde_json::Value, SecurityError> {
	backend::save_media_to_downloads(
		app,
		temp_path,
		display_name,
		mime_type,
		category,
	)
	.await
}

pub(crate) async fn open_downloaded_file(
	app: &AppHandle,
	uri: &str,
	mime_type: Option<&str>,
) -> Result<(), SecurityError> {
	backend::open_downloaded_file(app, uri, mime_type).await
}

pub(crate) async fn delete_downloaded_file(
	app: &AppHandle,
	uri: &str,
) -> Result<(), SecurityError> {
	backend::delete_downloaded_file(app, uri).await
}

pub(crate) async fn pick_custom_download_folder(
	app: &AppHandle,
) -> Result<serde_json::Value, SecurityError> {
	backend::pick_custom_download_folder(app).await
}

pub(crate) async fn get_custom_download_folder(
	app: &AppHandle,
) -> Result<serde_json::Value, SecurityError> {
	backend::get_custom_download_folder(app).await
}

pub(crate) async fn reset_custom_download_folder(
	app: &AppHandle,
) -> Result<serde_json::Value, SecurityError> {
	backend::reset_custom_download_folder(app).await
}

pub(crate) async fn load_download_thumbnail(
	app: &AppHandle,
	uri: &str,
	mime_type: Option<&str>,
) -> Result<serde_json::Value, SecurityError> {
	backend::load_download_thumbnail(app, uri, mime_type).await
}

pub(crate) async fn notify_download_state(
	app: &AppHandle,
	task_id: &str,
	state: &str,
	received: u64,
	total: Option<u64>,
	enabled: bool,
) -> Result<(), SecurityError> {
	backend::notify_download_state(
		app, task_id, state, received, total, enabled,
	)
	.await
}

pub(crate) async fn sync_download_service(
	app: &AppHandle,
	active_count: u32,
	paused_count: u32,
	queued_count: u32,
	speed_bps: u64,
	enabled: bool,
) -> Result<(), SecurityError> {
	backend::sync_download_service(
		app,
		active_count,
		paused_count,
		queued_count,
		speed_bps,
		enabled,
	)
	.await
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn screenshot_and_notification_modes_round_trip_wire_values() {
		for (mode, wire) in [
			(ScreenshotMode::Off, "off"),
			(ScreenshotMode::SensitiveOnly, "sensitive"),
			(ScreenshotMode::AllScreens, "all"),
		] {
			assert_eq!(mode.wire(), wire);
			assert_eq!(serde_json::to_value(mode).unwrap(), wire);
			assert_eq!(
				serde_json::from_value::<ScreenshotMode>(serde_json::json!(
					wire
				))
				.unwrap(),
				mode
			);
		}
		for (mode, wire) in [
			(NotificationPrivacyMode::Full, "full"),
			(NotificationPrivacyMode::HideContent, "hide-content"),
			(NotificationPrivacyMode::Private, "private"),
		] {
			assert_eq!(mode.wire(), wire);
			assert_eq!(serde_json::to_value(mode).unwrap(), wire);
			assert_eq!(
				serde_json::from_value::<NotificationPrivacyMode>(
					serde_json::json!(wire)
				)
				.unwrap(),
				mode
			);
		}
		for (timeout, wire) in [
			(AutoLockTimeout::Immediately, "immediately"),
			(AutoLockTimeout::After30Seconds, "30s"),
			(AutoLockTimeout::After1Minute, "1m"),
			(AutoLockTimeout::After5Minutes, "5m"),
			(AutoLockTimeout::After15Minutes, "15m"),
			(AutoLockTimeout::After30Minutes, "30m"),
		] {
			assert_eq!(timeout.wire(), wire);
			assert_eq!(serde_json::to_value(timeout).unwrap(), wire);
			assert_eq!(
				serde_json::from_value::<AutoLockTimeout>(serde_json::json!(
					wire
				))
				.unwrap(),
				timeout
			);
		}
	}

	#[test]
	fn verify_guard_prevents_concurrent_verification() {
		let first = VerifyGuard::try_acquire();
		assert!(first.is_some());
		assert!(VerifyGuard::try_acquire().is_none());
		drop(first);
		assert!(VerifyGuard::try_acquire().is_some());
	}
}
