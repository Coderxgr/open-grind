use std::fs;
use std::io::{self, ErrorKind, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use tokio::sync::Mutex as AsyncMutex;

use crate::app_data::data_dir;
use crate::error::AppError;
use crate::media::MediaProxy;
use crate::state::AppState;
use crate::storage::{
	entry as keyring_entry, AuthStorage, DeviceStorage, SigningKeyStorage,
};
use crate::voice::{EndReason, VoiceRecorder};

pub const ACCOUNTS_SCHEMA_VERSION: u32 = 1;
pub const MAX_ACCOUNTS: usize = 10;

static REGISTRY_LOCK: Mutex<()> = Mutex::new(());
static SWITCH_LOCK: AsyncMutex<()> = AsyncMutex::const_new(());
static PERSISTENCE_SUSPENDED: AtomicUsize = AtomicUsize::new(0);

/// Returns true while an account switch, add, cancel, or removal is actively
/// mutating keyring slots so background `session_rx`/`key_rx` watchers cannot
/// race and delete freshly restored credentials or signing keys.
pub(crate) fn is_persistence_suspended() -> bool {
	PERSISTENCE_SUSPENDED.load(Ordering::SeqCst) > 0
}

struct PersistenceGuard;

impl Drop for PersistenceGuard {
	fn drop(&mut self) {
		PERSISTENCE_SUSPENDED.fetch_sub(1, Ordering::SeqCst);
	}
}

fn suspend_persistence() -> PersistenceGuard {
	PERSISTENCE_SUSPENDED.fetch_add(1, Ordering::SeqCst);
	PersistenceGuard
}

fn expected_remote_id<'a>(
	reg: &'a AccountsRegistry,
	local_id: &str,
) -> Option<&'a str> {
	reg.accounts
		.iter()
		.find(|a| a.local_id == local_id)
		.map(|a| a.remote_profile_id.as_str())
}

fn active_credentials_match(expected_remote_profile_id: Option<&str>) -> bool {
	let Some(expected) = expected_remote_profile_id else {
		return AuthStorage::get_credentials().ok().flatten().is_some();
	};
	AuthStorage::get_credentials()
		.ok()
		.flatten()
		.and_then(|c| c.profile_id)
		.as_deref()
		== Some(expected)
}

fn lock_registry() -> MutexGuard<'static, ()> {
	REGISTRY_LOCK.lock().unwrap_or_else(PoisonError::into_inner)
}

fn now_ms() -> i64 {
	SystemTime::now()
		.duration_since(UNIX_EPOCH)
		.map(|d| d.as_millis() as i64)
		.unwrap_or(0)
}

fn session_slot_key(local_id: &str) -> String {
	format!("ma-session-{local_id}")
}

fn device_slot_key(local_id: &str) -> String {
	format!("ma-device-{local_id}")
}

fn signing_slot_key(local_id: &str) -> String {
	format!("ma-key-{local_id}")
}

pub fn mask_identifier(raw: &str) -> String {
	let trimmed = raw.trim();
	if trimmed.is_empty() {
		return "Account".to_owned();
	}
	if let Some((local, domain)) = trimmed.split_once('@') {
		let first = local.chars().next().unwrap_or('*');
		return format!("{first}***@{domain}");
	}
	let chars: Vec<char> = trimmed.chars().collect();
	if chars.len() <= 4 {
		return format!("••••{}", chars.iter().collect::<String>());
	}
	let tail: String = chars[chars.len() - 4..].iter().collect();
	format!("••••{tail}")
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountRecord {
	pub local_id: String,
	pub remote_profile_id: String,
	pub display_name: String,
	pub avatar_hash: Option<String>,
	pub auth_provider: String,
	pub masked_identifier: String,
	pub credential_ref: String,
	pub session_state: String,
	pub created_at: i64,
	pub last_used_at: i64,
	pub last_refreshed_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountsRegistry {
	pub version: u32,
	pub active_account_id: Option<String>,
	pub pending_restore_account_id: Option<String>,
	pub accounts: Vec<AccountRecord>,
}

impl AccountsRegistry {
	fn empty() -> Self {
		Self {
			version: ACCOUNTS_SCHEMA_VERSION,
			active_account_id: None,
			pending_restore_account_id: None,
			accounts: Vec::new(),
		}
	}
}

fn registry_path(app: &AppHandle) -> Result<PathBuf, String> {
	let dir = data_dir(app).map_err(|_| "storage-unavailable".to_owned())?;
	Ok(dir.join("accounts-registry.data"))
}

fn read_registry(app: &AppHandle) -> AccountsRegistry {
	let Ok(path) = registry_path(app) else {
		return AccountsRegistry::empty();
	};
	let _guard = lock_registry();
	match fs::read(&path) {
		Ok(bytes) => serde_json::from_slice::<AccountsRegistry>(&bytes)
			.ok()
			.filter(|r| r.version == ACCOUNTS_SCHEMA_VERSION)
			.unwrap_or_else(AccountsRegistry::empty),
		Err(e) if e.kind() == ErrorKind::NotFound => AccountsRegistry::empty(),
		Err(_) => AccountsRegistry::empty(),
	}
}

fn write_registry(
	app: &AppHandle,
	registry: &AccountsRegistry,
) -> Result<(), String> {
	let path = registry_path(app)?;
	let bytes = serde_json::to_vec(registry)
		.map_err(|_| "serialization-failed".to_owned())?;
	let _guard = lock_registry();
	if let Some(parent) = path.parent() {
		fs::create_dir_all(parent)
			.map_err(|_| "storage-write-failed".to_owned())?;
	}
	let temp = path.with_extension("data.tmp");
	let result: io::Result<()> = fs::File::create(&temp)
		.and_then(|mut f| {
			f.write_all(&bytes)?;
			f.sync_all()
		})
		.and_then(|()| fs::rename(&temp, &path));
	if result.is_err() {
		let _ = fs::remove_file(&temp);
	}
	result.map_err(|_| "storage-write-failed".to_owned())
}

fn write_slot_bytes(key: &str, bytes: &[u8]) -> Result<(), String> {
	keyring_entry(key)
		.map_err(|_| "keyring-unavailable".to_owned())?
		.set_secret(bytes)
		.map_err(|_| "keyring-write-failed".to_owned())
}

fn read_slot_bytes(key: &str) -> Result<Option<Vec<u8>>, String> {
	let entry =
		keyring_entry(key).map_err(|_| "keyring-unavailable".to_owned())?;
	match entry.get_secret() {
		Ok(bytes) if !bytes.is_empty() => Ok(Some(bytes)),
		Ok(_) => Ok(None),
		Err(keyring_core::Error::NoEntry) => Ok(None),
		Err(_) => Err("keyring-read-failed".to_owned()),
	}
}

fn delete_slot(key: &str) {
	if let Ok(entry) = keyring_entry(key) {
		let _ = entry.delete_credential();
	}
}

fn snapshot_active_into_slot(
	local_id: &str,
	credentials: &grindr::Credentials,
	device: &grindr::DeviceInfo,
	signing_key: Option<&grindr::DeviceSigningKey>,
) -> Result<(), String> {
	let cred_bytes = rmp_serde::encode::to_vec_named(credentials)
		.map_err(|_| "credential-encode-failed".to_owned())?;
	write_slot_bytes(&session_slot_key(local_id), &cred_bytes)?;
	let device_bytes = rmp_serde::encode::to_vec_named(device)
		.map_err(|_| "device-encode-failed".to_owned())?;
	write_slot_bytes(&device_slot_key(local_id), &device_bytes)?;
	if let Some(key) = signing_key {
		if let Ok(key_bytes) = rmp_serde::encode::to_vec_named(key) {
			let _ = write_slot_bytes(&signing_slot_key(local_id), &key_bytes);
		}
	}
	Ok(())
}

fn restore_slot_into_active(local_id: &str) -> Result<(), String> {
	let cred_bytes = read_slot_bytes(&session_slot_key(local_id))?
		.ok_or_else(|| "session-missing".to_owned())?;
	let creds = rmp_serde::from_slice::<grindr::Credentials>(&cred_bytes)
		.map_err(|_| "session-corrupt".to_owned())?;
	AuthStorage::set_credentials(&creds)
		.map_err(|_| "keyring-write-failed".to_owned())?;

	if let Ok(Some(dev_bytes)) = read_slot_bytes(&device_slot_key(local_id)) {
		if let Ok(dev) = rmp_serde::from_slice::<grindr::DeviceInfo>(&dev_bytes)
		{
			let _ = DeviceStorage::save(&dev);
		}
	}
	match read_slot_bytes(&signing_slot_key(local_id)) {
		Ok(Some(key_bytes)) => {
			if let Ok(key) =
				rmp_serde::from_slice::<grindr::DeviceSigningKey>(&key_bytes)
			{
				let _ = SigningKeyStorage::save(&key);
			}
		}
		_ => SigningKeyStorage::delete(),
	}
	Ok(())
}

fn delete_account_slots(local_id: &str) {
	delete_slot(&session_slot_key(local_id));
	delete_slot(&device_slot_key(local_id));
	delete_slot(&signing_slot_key(local_id));
}

fn new_local_id() -> String {
	format!("acc-{}", uuid::Uuid::new_v4())
}

fn current_active_credentials(state: &AppState) -> Option<grindr::Credentials> {
	state
		.client()
		.ok()
		.and_then(|c| {
			c.session_receiver()
				.borrow()
				.as_ref()
				.map(|s| s.credentials.clone())
		})
		.or_else(|| AuthStorage::get_credentials().ok().flatten())
}

async fn disconnect_active_client(
	app: &AppHandle,
	state: &AppState,
	media: &MediaProxy,
) {
	app.state::<VoiceRecorder>().end_all(EndReason::SignedOut);
	if let Ok(client) = state.client() {
		client.sign_out().await;
	}
	media.forget_everything().await;
	crate::upload::staged::discard_all(app);
	crate::chat_features::locked::invalidate_session();
}

/// Ensures an existing single-account logged-in user is non-destructively migrated
/// into the multi-account registry on first load.
async fn migrate_if_needed(
	app: &AppHandle,
	state: &AppState,
) -> AccountsRegistry {
	let mut reg = read_registry(app);
	let Some(creds) = current_active_credentials(state) else {
		// If the process restarted mid-Add-Account before new credentials arrived,
		// restore the previous account's isolated keyring slot so the user is not
		// unexpectedly logged out.
		if let Some(prev_id) = reg.pending_restore_account_id.take() {
			if restore_slot_into_active(&prev_id).is_ok() {
				let now = now_ms();
				for acc in reg.accounts.iter_mut() {
					acc.session_state = if acc.local_id == prev_id {
						acc.last_used_at = now;
						"active".to_owned()
					} else {
						"disconnected".to_owned()
					};
				}
				reg.active_account_id = Some(prev_id);
				let _ = write_registry(app, &reg);
			}
		}
		return reg;
	};
	let Some(remote_id) = creds.profile_id.clone().filter(|s| !s.is_empty())
	else {
		return reg;
	};
	let now = now_ms();
	let device = match state.client() {
		Ok(c) => c.current_device().await,
		Err(_) => DeviceStorage::load_or_create(),
	};
	let signing_key = SigningKeyStorage::load().ok().flatten();

	if let Some(existing) = reg
		.accounts
		.iter_mut()
		.find(|a| a.remote_profile_id == remote_id)
	{
		let local_id = existing.local_id.clone();
		existing.session_state = "active".to_owned();
		existing.last_refreshed_at = now;
		reg.active_account_id = Some(local_id.clone());
		let _ = snapshot_active_into_slot(
			&local_id,
			&creds,
			&device,
			signing_key.as_ref(),
		);
		for other in reg.accounts.iter_mut() {
			if other.local_id != local_id && other.session_state == "active" {
				other.session_state = "disconnected".to_owned();
			}
		}
		let _ = write_registry(app, &reg);
		return reg;
	}

	if reg.accounts.len() >= MAX_ACCOUNTS {
		return reg;
	}
	let local_id = new_local_id();
	let _ = snapshot_active_into_slot(
		&local_id,
		&creds,
		&device,
		signing_key.as_ref(),
	);
	for other in reg.accounts.iter_mut() {
		if other.session_state == "active" {
			other.session_state = "disconnected".to_owned();
		}
	}
	reg.accounts.push(AccountRecord {
		local_id: local_id.clone(),
		remote_profile_id: remote_id.clone(),
		display_name: "Open Grind User".to_owned(),
		avatar_hash: None,
		auth_provider: "unknown".to_owned(),
		masked_identifier: mask_identifier(&remote_id),
		credential_ref: session_slot_key(&local_id),
		session_state: "active".to_owned(),
		created_at: now,
		last_used_at: now,
		last_refreshed_at: now,
	});
	reg.active_account_id = Some(local_id);
	reg.pending_restore_account_id = None;
	let _ = write_registry(app, &reg);
	reg
}

#[tauri::command]
pub async fn accounts_load(
	app: AppHandle,
	state: tauri::State<'_, AppState>,
) -> Result<AccountsRegistry, String> {
	Ok(migrate_if_needed(&app, &state).await)
}

#[tauri::command]
pub async fn accounts_sync_profile(
	app: AppHandle,
	remote_profile_id: String,
	display_name: String,
	avatar_hash: Option<String>,
) -> Result<AccountsRegistry, String> {
	let mut reg = read_registry(&app);
	if let Some(acc) = reg
		.accounts
		.iter_mut()
		.find(|a| a.remote_profile_id == remote_profile_id)
	{
		let clean = display_name.trim();
		if !clean.is_empty() {
			acc.display_name = clean.chars().take(64).collect();
		}
		acc.avatar_hash = avatar_hash.filter(|s| !s.trim().is_empty());
		acc.last_refreshed_at = now_ms();
		write_registry(&app, &reg)?;
	}
	Ok(reg)
}

#[tauri::command]
pub async fn accounts_prepare_add(
	app: AppHandle,
	state: tauri::State<'_, AppState>,
	media: tauri::State<'_, MediaProxy>,
) -> Result<AccountsRegistry, String> {
	let _guard = SWITCH_LOCK.lock().await;
	let _persist = suspend_persistence();
	let mut reg = migrate_if_needed(&app, &state).await;
	if reg.accounts.len() >= MAX_ACCOUNTS {
		return Err("account-limit-reached".to_owned());
	}
	if let Some(active_id) = reg.active_account_id.clone() {
		if let Some(creds) = current_active_credentials(&state) {
			let matches_owner = expected_remote_id(&reg, &active_id)
				.is_none_or(|id| creds.profile_id.as_deref() == Some(id));
			if matches_owner {
				let device = match state.client() {
					Ok(c) => c.current_device().await,
					Err(_) => DeviceStorage::load_or_create(),
				};
				let signing_key = SigningKeyStorage::load().ok().flatten();
				snapshot_active_into_slot(
					&active_id,
					&creds,
					&device,
					signing_key.as_ref(),
				)?;
			}
		}
		reg.pending_restore_account_id = Some(active_id.clone());
		for acc in reg.accounts.iter_mut() {
			if acc.local_id == active_id {
				acc.session_state = "disconnected".to_owned();
			}
		}
		write_registry(&app, &reg)?;
	}
	// Disconnect active socket/session without deleting its isolated slot.
	disconnect_active_client(&app, &state, &media).await;
	crate::api::session_recovery::clear_last_refresh_failure();
	let fresh_device = grindr::DeviceInfo::generate();
	let _ = DeviceStorage::save(&fresh_device);
	if let Ok(client) = state.client() {
		let _ = client.rotate_device(fresh_device).await;
	}
	SigningKeyStorage::delete();
	AuthStorage::delete_credentials();
	Ok(reg)
}

#[tauri::command]
pub async fn accounts_complete_add(
	app: AppHandle,
	state: tauri::State<'_, AppState>,
	auth_provider: String,
	identifier_hint: Option<String>,
) -> Result<AccountsRegistry, String> {
	let _guard = SWITCH_LOCK.lock().await;
	let mut reg = read_registry(&app);
	let creds = current_active_credentials(&state)
		.ok_or_else(|| "no-active-session".to_owned())?;
	let remote_id = creds
		.profile_id
		.clone()
		.filter(|s| !s.is_empty())
		.ok_or_else(|| "missing-account-identity".to_owned())?;
	let device = match state.client() {
		Ok(c) => c.current_device().await,
		Err(_) => DeviceStorage::load_or_create(),
	};
	let signing_key = SigningKeyStorage::load().ok().flatten();
	let now = now_ms();
	let masked = identifier_hint
		.as_deref()
		.map(mask_identifier)
		.unwrap_or_else(|| mask_identifier(&remote_id));

	let target_local_id = if let Some(existing) = reg
		.accounts
		.iter_mut()
		.find(|a| a.remote_profile_id == remote_id)
	{
		existing.auth_provider = auth_provider;
		existing.masked_identifier = masked;
		existing.session_state = "active".to_owned();
		existing.last_used_at = now;
		existing.last_refreshed_at = now;
		existing.local_id.clone()
	} else {
		if reg.accounts.len() >= MAX_ACCOUNTS {
			return Err("account-limit-reached".to_owned());
		}
		let local_id = new_local_id();
		reg.accounts.push(AccountRecord {
			local_id: local_id.clone(),
			remote_profile_id: remote_id.clone(),
			display_name: "Open Grind User".to_owned(),
			avatar_hash: None,
			auth_provider,
			masked_identifier: masked,
			credential_ref: session_slot_key(&local_id),
			session_state: "active".to_owned(),
			created_at: now,
			last_used_at: now,
			last_refreshed_at: now,
		});
		local_id
	};

	snapshot_active_into_slot(
		&target_local_id,
		&creds,
		&device,
		signing_key.as_ref(),
	)?;
	for acc in reg.accounts.iter_mut() {
		if acc.local_id != target_local_id && acc.session_state == "active" {
			acc.session_state = "disconnected".to_owned();
		}
	}
	reg.active_account_id = Some(target_local_id);
	reg.pending_restore_account_id = None;
	write_registry(&app, &reg)?;
	crate::api::session_recovery::clear_last_refresh_failure();
	Ok(reg)
}

#[tauri::command]
pub async fn accounts_cancel_add(
	app: AppHandle,
	state: tauri::State<'_, AppState>,
	media: tauri::State<'_, MediaProxy>,
) -> Result<AccountsRegistry, String> {
	let _guard = SWITCH_LOCK.lock().await;
	let _persist = suspend_persistence();
	let mut reg = read_registry(&app);
	if let Some(prev_id) = reg.pending_restore_account_id.take() {
		let expected = expected_remote_id(&reg, &prev_id).map(str::to_owned);
		disconnect_active_client(&app, &state, &media).await;
		restore_slot_into_active(&prev_id)?;
		if !active_credentials_match(expected.as_deref()) {
			return Err("restore-verification-failed".to_owned());
		}
		let now = now_ms();
		for acc in reg.accounts.iter_mut() {
			acc.session_state = if acc.local_id == prev_id {
				acc.last_used_at = now;
				"active".to_owned()
			} else {
				"disconnected".to_owned()
			};
		}
		reg.active_account_id = Some(prev_id);
		write_registry(&app, &reg)?;
		crate::api::session_recovery::clear_last_refresh_failure();
	}
	Ok(reg)
}

#[tauri::command]
pub async fn accounts_switch(
	app: AppHandle,
	state: tauri::State<'_, AppState>,
	media: tauri::State<'_, MediaProxy>,
	target_local_id: String,
) -> Result<AccountsRegistry, String> {
	let _guard = SWITCH_LOCK.lock().await;
	let _persist = suspend_persistence();
	let mut reg = migrate_if_needed(&app, &state).await;
	if !reg.accounts.iter().any(|a| a.local_id == target_local_id) {
		return Err("account-not-found".to_owned());
	}
	if reg.active_account_id.as_deref() == Some(target_local_id.as_str()) {
		return Ok(reg);
	}

	let prev_id = reg.active_account_id.clone();
	// 1. Snapshot current active session into its isolated keyring slot only if
	//    its profile_id matches the recorded active account owner.
	if let Some(old_id) = &prev_id {
		if let Some(creds) = current_active_credentials(&state) {
			let matches_owner = expected_remote_id(&reg, old_id)
				.is_none_or(|id| creds.profile_id.as_deref() == Some(id));
			if matches_owner {
				let device = match state.client() {
					Ok(c) => c.current_device().await,
					Err(_) => DeviceStorage::load_or_create(),
				};
				let signing_key = SigningKeyStorage::load().ok().flatten();
				snapshot_active_into_slot(
					old_id,
					&creds,
					&device,
					signing_key.as_ref(),
				)?;
			}
		}
	}

	// 2. Verify target slot exists & decodes before tearing down active connection.
	let target_bytes =
		match read_slot_bytes(&session_slot_key(&target_local_id)) {
			Ok(Some(b)) => b,
			_ => {
				if let Some(acc) = reg
					.accounts
					.iter_mut()
					.find(|a| a.local_id == target_local_id)
				{
					acc.session_state = "auth-required".to_owned();
					let _ = write_registry(&app, &reg);
				}
				return Err("auth-required".to_owned());
			}
		};
	if rmp_serde::from_slice::<grindr::Credentials>(&target_bytes).is_err() {
		if let Some(acc) = reg
			.accounts
			.iter_mut()
			.find(|a| a.local_id == target_local_id)
		{
			acc.session_state = "auth-required".to_owned();
			let _ = write_registry(&app, &reg);
		}
		return Err("auth-required".to_owned());
	}

	let expected_target =
		expected_remote_id(&reg, &target_local_id).map(str::to_owned);

	// 3. Disconnect active socket, media, voice, and temporary overlays while
	//    background persistence watchers are suspended so they cannot delete the
	//    target account's freshly restored credentials or signing key.
	disconnect_active_client(&app, &state, &media).await;

	// 4. Load target slot into active keyring entries (rollback previous on failure).
	if let Err(err) = restore_slot_into_active(&target_local_id) {
		if let Some(old_id) = &prev_id {
			let _ = restore_slot_into_active(old_id);
		}
		return Err(err);
	}
	if !active_credentials_match(expected_target.as_deref()) {
		if let Some(old_id) = &prev_id {
			let _ = restore_slot_into_active(old_id);
		}
		return Err("restore-verification-failed".to_owned());
	}

	let now = now_ms();
	for acc in reg.accounts.iter_mut() {
		if acc.local_id == target_local_id {
			acc.session_state = "active".to_owned();
			acc.last_used_at = now;
		} else if acc.session_state == "active" {
			acc.session_state = "disconnected".to_owned();
		}
	}
	reg.active_account_id = Some(target_local_id);
	reg.pending_restore_account_id = None;
	write_registry(&app, &reg)?;
	crate::api::session_recovery::clear_last_refresh_failure();
	Ok(reg)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoveAccountResult {
	pub registry: AccountsRegistry,
	pub removed_was_active: bool,
	pub switched_to: Option<String>,
	pub requires_sign_in: bool,
}

#[tauri::command]
pub async fn accounts_remove(
	app: AppHandle,
	state: tauri::State<'_, AppState>,
	media: tauri::State<'_, MediaProxy>,
	local_id: String,
) -> Result<RemoveAccountResult, String> {
	let _guard = SWITCH_LOCK.lock().await;
	let _persist = suspend_persistence();
	let mut reg = read_registry(&app);
	let removed_was_active =
		reg.active_account_id.as_deref() == Some(local_id.as_str());

	let removed_remote_id = reg
		.accounts
		.iter()
		.find(|a| a.local_id == local_id)
		.map(|a| a.remote_profile_id.clone());
	delete_account_slots(&local_id);
	reg.accounts.retain(|a| a.local_id != local_id);
	if reg.pending_restore_account_id.as_deref() == Some(local_id.as_str()) {
		reg.pending_restore_account_id = None;
	}

	if !removed_was_active {
		if let Some(remote_id) = removed_remote_id.as_deref() {
			media.forget_account(remote_id).await;
		}
		write_registry(&app, &reg)?;
		return Ok(RemoveAccountResult {
			registry: reg,
			removed_was_active: false,
			switched_to: None,
			requires_sign_in: false,
		});
	}

	disconnect_active_client(&app, &state, &media).await;
	// Find most recently used remaining valid account.
	let mut candidates: Vec<&AccountRecord> = reg
		.accounts
		.iter()
		.filter(|a| a.session_state != "auth-required")
		.collect();
	candidates.sort_by(|a, b| b.last_used_at.cmp(&a.last_used_at));
	let next_id = candidates.first().map(|a| a.local_id.clone());

	if let Some(target_id) = next_id {
		if restore_slot_into_active(&target_id).is_ok() {
			let now = now_ms();
			for acc in reg.accounts.iter_mut() {
				if acc.local_id == target_id {
					acc.session_state = "active".to_owned();
					acc.last_used_at = now;
				}
			}
			reg.active_account_id = Some(target_id.clone());
			write_registry(&app, &reg)?;
			return Ok(RemoveAccountResult {
				registry: reg,
				removed_was_active: true,
				switched_to: Some(target_id),
				requires_sign_in: false,
			});
		}
	}

	AuthStorage::delete_credentials();
	SigningKeyStorage::delete();
	reg.active_account_id = None;
	write_registry(&app, &reg)?;
	Ok(RemoveAccountResult {
		registry: reg,
		removed_was_active: true,
		switched_to: None,
		requires_sign_in: true,
	})
}

#[tauri::command]
pub async fn accounts_sign_out_all(
	app: AppHandle,
	state: tauri::State<'_, AppState>,
	media: tauri::State<'_, MediaProxy>,
) -> Result<(), AppError> {
	let _guard = SWITCH_LOCK.lock().await;
	let _persist = suspend_persistence();
	let reg = read_registry(&app);
	disconnect_active_client(&app, &state, &media).await;
	for acc in &reg.accounts {
		delete_account_slots(&acc.local_id);
	}
	AuthStorage::delete_credentials();
	SigningKeyStorage::delete();
	let _ = write_registry(&app, &AccountsRegistry::empty());
	Ok(())
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn masks_identifiers_safely() {
		assert_eq!(mask_identifier("alex@example.com"), "a***@example.com");
		assert_eq!(mask_identifier("1234567890"), "••••7890");
		assert_eq!(mask_identifier("99"), "••••99");
		assert_eq!(mask_identifier("  "), "Account");
	}

	#[test]
	fn persistence_guard_tracks_nested_transitions() {
		assert!(!is_persistence_suspended());
		{
			let _g1 = suspend_persistence();
			assert!(is_persistence_suspended());
			{
				let _g2 = suspend_persistence();
				assert!(is_persistence_suspended());
			}
			assert!(is_persistence_suspended());
		}
		assert!(!is_persistence_suspended());
	}

	#[test]
	fn expected_remote_id_matches_only_recorded_owner() {
		let reg = AccountsRegistry {
			version: ACCOUNTS_SCHEMA_VERSION,
			active_account_id: Some("acc-a".to_owned()),
			pending_restore_account_id: None,
			accounts: vec![AccountRecord {
				local_id: "acc-a".to_owned(),
				remote_profile_id: "101".to_owned(),
				display_name: "Account A".to_owned(),
				avatar_hash: None,
				auth_provider: "email".to_owned(),
				masked_identifier: "a***@example.com".to_owned(),
				credential_ref: session_slot_key("acc-a"),
				session_state: "active".to_owned(),
				created_at: 1,
				last_used_at: 1,
				last_refreshed_at: 1,
			}],
		};
		assert_eq!(expected_remote_id(&reg, "acc-a"), Some("101"));
		assert_eq!(expected_remote_id(&reg, "acc-b"), None);
	}
}
