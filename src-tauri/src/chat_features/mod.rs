pub mod locked;
pub mod store;

use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde::Serialize;
use tauri::AppHandle;
use zeroize::Zeroizing;

use crate::security;
use store::{
	load_archive, load_quick_replies, save_archive, save_quick_replies,
	validate_conversation_id, validate_profile_id, ArchiveRecord,
	QuickReplyRecord,
};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatFeatureError {
	pub code: String,
}

impl ChatFeatureError {
	fn new(code: impl Into<String>) -> Self {
		Self { code: code.into() }
	}
}

impl From<String> for ChatFeatureError {
	fn from(code: String) -> Self {
		Self::new(code)
	}
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LockedChatsStatus {
	pub has_locked_chats: bool,
	pub authorized: bool,
	pub conversation_ids: Option<Vec<String>>,
	pub storage_error: Option<String>,
}

async fn sync_locked_hashes_to_native(app: &AppHandle, profile_id: &str) {
	let key = match locked::load_or_create_hmac_key(profile_id) {
		Ok(k) => k,
		Err(_) => return,
	};
	let ids = match locked::load_locked_record(profile_id) {
		Ok(rec) => rec.conversation_ids,
		Err(_) => return,
	};
	let hashes: Vec<String> = ids
		.iter()
		.map(|id| locked::hash_conversation_id(&key, id))
		.collect();
	let key_b64 = STANDARD.encode(&key);
	let _ = security::sync_locked_chat_hashes(app, &key_b64, &hashes).await;
}

#[tauri::command]
pub async fn chat_archive_load(
	app: AppHandle,
	profile_id: String,
) -> Result<ArchiveRecord, ChatFeatureError> {
	load_archive(&app, &profile_id).map_err(Into::into)
}

#[tauri::command]
pub async fn chat_archive_save(
	app: AppHandle,
	profile_id: String,
	conversation_ids: Vec<String>,
) -> Result<ArchiveRecord, ChatFeatureError> {
	save_archive(&app, &profile_id, conversation_ids).map_err(Into::into)
}

#[tauri::command]
pub async fn chat_quick_replies_load(
	app: AppHandle,
	profile_id: String,
) -> Result<QuickReplyRecord, ChatFeatureError> {
	load_quick_replies(&app, &profile_id).map_err(Into::into)
}

#[tauri::command]
pub async fn chat_quick_replies_save(
	app: AppHandle,
	profile_id: String,
	record: QuickReplyRecord,
) -> Result<QuickReplyRecord, ChatFeatureError> {
	save_quick_replies(&app, &profile_id, record).map_err(Into::into)
}

#[tauri::command]
pub async fn chat_lock_status(
	app: AppHandle,
	profile_id: String,
) -> Result<LockedChatsStatus, ChatFeatureError> {
	validate_profile_id(&profile_id)?;
	match locked::load_locked_record(&profile_id) {
		Ok(record) => {
			let authorized = locked::is_session_valid(&profile_id);
			let has_locked = !record.conversation_ids.is_empty();
			if has_locked {
				sync_locked_hashes_to_native(&app, &profile_id).await;
			}
			Ok(LockedChatsStatus {
				has_locked_chats: has_locked,
				authorized,
				// Never leak locked conversation IDs before authentication!
				conversation_ids: authorized.then_some(record.conversation_ids),
				storage_error: None,
			})
		}
		Err(err) => Ok(LockedChatsStatus {
			has_locked_chats: true,
			authorized: false,
			conversation_ids: None,
			storage_error: Some(err),
		}),
	}
}

#[tauri::command]
pub async fn chat_lock_is_conversation_locked(
	profile_id: String,
	conversation_id: String,
) -> Result<bool, ChatFeatureError> {
	validate_profile_id(&profile_id)?;
	validate_conversation_id(&conversation_id)?;
	match locked::load_locked_record(&profile_id) {
		Ok(record) => Ok(record.conversation_ids.contains(&conversation_id)),
		// Fail closed if metadata cannot be read reliably.
		Err(_) => Ok(true),
	}
}

#[tauri::command]
pub async fn chat_lock_authorize_pin(
	app: AppHandle,
	profile_id: String,
	pin_code: String,
) -> Result<LockedChatsStatus, ChatFeatureError> {
	validate_profile_id(&profile_id)?;
	let candidate = Zeroizing::new(pin_code);
	security::verify_pin_for_feature(&app, candidate)
		.await
		.map_err(|e| ChatFeatureError::new(e.code))?;
	locked::grant_session(&profile_id);
	chat_lock_status(app, profile_id).await
}

#[tauri::command]
pub async fn chat_lock_authorize_biometric(
	app: AppHandle,
	profile_id: String,
	title: String,
	subtitle: String,
	cancel_label: String,
) -> Result<LockedChatsStatus, ChatFeatureError> {
	validate_profile_id(&profile_id)?;
	security::authenticate_biometric_for_feature(
		&app,
		&title,
		&subtitle,
		&cancel_label,
	)
	.await
	.map_err(|e| ChatFeatureError::new(e.code))?;
	locked::grant_session(&profile_id);
	chat_lock_status(app, profile_id).await
}

#[tauri::command]
pub async fn chat_lock_add(
	app: AppHandle,
	profile_id: String,
	conversation_id: String,
	pin_code: Option<String>,
) -> Result<LockedChatsStatus, ChatFeatureError> {
	validate_profile_id(&profile_id)?;
	validate_conversation_id(&conversation_id)?;
	if !security::pin::has_stored_pin() {
		return Err(ChatFeatureError::new("pin-required"));
	}
	if !locked::is_session_valid(&profile_id) {
		let pin =
			pin_code.ok_or_else(|| ChatFeatureError::new("auth-required"))?;
		security::verify_pin_for_feature(&app, Zeroizing::new(pin))
			.await
			.map_err(|e| ChatFeatureError::new(e.code))?;
		locked::grant_session(&profile_id);
	}
	let mut ids = locked::load_locked_record(&profile_id)?.conversation_ids;
	if !ids.contains(&conversation_id) {
		ids.push(conversation_id);
	}
	locked::save_locked_record(&profile_id, &ids)?;
	sync_locked_hashes_to_native(&app, &profile_id).await;
	chat_lock_status(app, profile_id).await
}

#[tauri::command]
pub async fn chat_lock_remove(
	app: AppHandle,
	profile_id: String,
	conversation_id: String,
	pin_code: Option<String>,
) -> Result<LockedChatsStatus, ChatFeatureError> {
	validate_profile_id(&profile_id)?;
	validate_conversation_id(&conversation_id)?;
	if !locked::is_session_valid(&profile_id) {
		let pin =
			pin_code.ok_or_else(|| ChatFeatureError::new("auth-required"))?;
		security::verify_pin_for_feature(&app, Zeroizing::new(pin))
			.await
			.map_err(|e| ChatFeatureError::new(e.code))?;
		locked::grant_session(&profile_id);
	}
	let mut ids = locked::load_locked_record(&profile_id)?.conversation_ids;
	ids.retain(|id| id != &conversation_id);
	locked::save_locked_record(&profile_id, &ids)?;
	sync_locked_hashes_to_native(&app, &profile_id).await;
	chat_lock_status(app, profile_id).await
}

#[tauri::command]
pub fn chat_lock_invalidate_session() {
	locked::invalidate_session();
}
