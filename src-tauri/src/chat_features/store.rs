use std::fs;
use std::io::{self, ErrorKind, Write};
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard, PoisonError};

use serde::{Deserialize, Serialize};
use tauri::AppHandle;

use crate::app_data::data_dir;

pub const ARCHIVE_SCHEMA_VERSION: u32 = 1;
pub const QUICK_REPLY_SCHEMA_VERSION: u32 = 1;

static CHAT_DATA_LOCK: Mutex<()> = Mutex::new(());

fn exclusive() -> MutexGuard<'static, ()> {
	CHAT_DATA_LOCK
		.lock()
		.unwrap_or_else(PoisonError::into_inner)
}

pub fn validate_profile_id(profile_id: &str) -> Result<(), String> {
	if profile_id.is_empty() || !profile_id.bytes().all(|b| b.is_ascii_digit())
	{
		return Err("invalid-profile-id".to_owned());
	}
	Ok(())
}

pub fn validate_conversation_id(id: &str) -> Result<(), String> {
	let trimmed = id.trim();
	if trimmed.is_empty()
		|| trimmed.len() > 256
		|| trimmed.contains("..")
		|| trimmed.contains('/')
		|| trimmed.contains('\\')
	{
		return Err("invalid-conversation-id".to_owned());
	}
	Ok(())
}

fn atomic_write(path: &PathBuf, bytes: &[u8]) -> io::Result<()> {
	let _guard = exclusive();
	if let Some(parent) = path.parent() {
		fs::create_dir_all(parent)?;
	}
	let temp = path.with_extension("data.tmp");
	let result = fs::File::create(&temp)
		.and_then(|mut f| {
			f.write_all(bytes)?;
			f.sync_all()
		})
		.and_then(|()| fs::rename(&temp, path));
	if result.is_err() {
		let _ = fs::remove_file(&temp);
	}
	result
}

fn read_optional(path: &PathBuf) -> io::Result<Option<Vec<u8>>> {
	match fs::read(path) {
		Ok(bytes) => Ok(Some(bytes)),
		Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
		Err(e) => Err(e),
	}
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveRecord {
	pub version: u32,
	pub profile_id: String,
	pub conversation_ids: Vec<String>,
}

impl ArchiveRecord {
	pub fn empty(profile_id: &str) -> Self {
		Self {
			version: ARCHIVE_SCHEMA_VERSION,
			profile_id: profile_id.to_owned(),
			conversation_ids: Vec::new(),
		}
	}

	pub fn sanitized(mut self, profile_id: &str) -> Self {
		self.version = ARCHIVE_SCHEMA_VERSION;
		self.profile_id = profile_id.to_owned();
		let mut seen = std::collections::HashSet::new();
		self.conversation_ids.retain(|id| {
			validate_conversation_id(id).is_ok() && seen.insert(id.clone())
		});
		self
	}
}

fn archive_path(app: &AppHandle, profile_id: &str) -> Result<PathBuf, String> {
	validate_profile_id(profile_id)?;
	Ok(data_dir(app)
		.map_err(|e| e.to_string())?
		.join(format!("archived-chats.{profile_id}.data")))
}

pub fn load_archive(
	app: &AppHandle,
	profile_id: &str,
) -> Result<ArchiveRecord, String> {
	let path = archive_path(app, profile_id)?;
	match read_optional(&path).map_err(|e| e.to_string())? {
		None => Ok(ArchiveRecord::empty(profile_id)),
		Some(bytes) => match serde_json::from_slice::<ArchiveRecord>(&bytes) {
			Ok(record) if record.version == ARCHIVE_SCHEMA_VERSION => {
				Ok(record.sanitized(profile_id))
			}
			_ => Ok(ArchiveRecord::empty(profile_id)),
		},
	}
}

pub fn save_archive(
	app: &AppHandle,
	profile_id: &str,
	conversation_ids: Vec<String>,
) -> Result<ArchiveRecord, String> {
	let path = archive_path(app, profile_id)?;
	let record = ArchiveRecord {
		version: ARCHIVE_SCHEMA_VERSION,
		profile_id: profile_id.to_owned(),
		conversation_ids,
	}
	.sanitized(profile_id);
	let bytes = serde_json::to_vec(&record).map_err(|e| e.to_string())?;
	atomic_write(&path, &bytes).map_err(|e| e.to_string())?;
	Ok(record)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct QuickReplyCategory {
	pub id: String,
	pub name: String,
	pub order: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct QuickReplyItem {
	pub id: String,
	pub title: String,
	pub content: String,
	pub category_id: String,
	pub order: u32,
	pub visible: bool,
	pub created_at: u64,
	pub updated_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct QuickReplyRecord {
	pub version: u32,
	pub profile_id: String,
	pub categories: Vec<QuickReplyCategory>,
	pub replies: Vec<QuickReplyItem>,
}

impl QuickReplyRecord {
	pub fn empty(profile_id: &str) -> Self {
		Self {
			version: QUICK_REPLY_SCHEMA_VERSION,
			profile_id: profile_id.to_owned(),
			categories: Vec::new(),
			replies: Vec::new(),
		}
	}

	pub fn sanitized(mut self, profile_id: &str) -> Self {
		self.version = QUICK_REPLY_SCHEMA_VERSION;
		self.profile_id = profile_id.to_owned();
		let mut cat_ids = std::collections::HashSet::new();
		let mut cat_names = std::collections::HashSet::new();
		self.categories.retain(|c| {
			let name = c.name.trim().to_lowercase();
			!c.id.trim().is_empty()
				&& !name.is_empty()
				&& c.id != "uncategorized"
				&& cat_ids.insert(c.id.clone())
				&& cat_names.insert(name)
		});
		let mut reply_ids = std::collections::HashSet::new();
		self.replies.retain_mut(|r| {
			if r.id.trim().is_empty()
				|| r.title.trim().is_empty()
				|| r.content.trim().is_empty()
				|| !reply_ids.insert(r.id.clone())
			{
				return false;
			}
			if r.category_id != "uncategorized"
				&& !cat_ids.contains(&r.category_id)
			{
				r.category_id = "uncategorized".to_owned();
			}
			true
		});
		self.categories.sort_by_key(|c| c.order);
		self.replies.sort_by_key(|r| r.order);
		self
	}
}

fn quick_reply_path(
	app: &AppHandle,
	profile_id: &str,
) -> Result<PathBuf, String> {
	validate_profile_id(profile_id)?;
	Ok(data_dir(app)
		.map_err(|e| e.to_string())?
		.join(format!("quick-reply-meta.{profile_id}.data")))
}

pub fn load_quick_replies(
	app: &AppHandle,
	profile_id: &str,
) -> Result<QuickReplyRecord, String> {
	let path = quick_reply_path(app, profile_id)?;
	match read_optional(&path).map_err(|e| e.to_string())? {
		None => Ok(QuickReplyRecord::empty(profile_id)),
		Some(bytes) => match serde_json::from_slice::<QuickReplyRecord>(&bytes)
		{
			Ok(record) if record.version == QUICK_REPLY_SCHEMA_VERSION => {
				Ok(record.sanitized(profile_id))
			}
			_ => Ok(QuickReplyRecord::empty(profile_id)),
		},
	}
}

pub fn save_quick_replies(
	app: &AppHandle,
	profile_id: &str,
	record: QuickReplyRecord,
) -> Result<QuickReplyRecord, String> {
	let path = quick_reply_path(app, profile_id)?;
	let clean = record.sanitized(profile_id);
	let bytes = serde_json::to_vec(&clean).map_err(|e| e.to_string())?;
	atomic_write(&path, &bytes).map_err(|e| e.to_string())?;
	Ok(clean)
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn validates_profile_and_conversation_ids() {
		assert!(validate_profile_id("12345").is_ok());
		assert!(validate_profile_id("").is_err());
		assert!(validate_profile_id("../123").is_err());
		assert!(validate_profile_id("abc").is_err());

		assert!(validate_conversation_id("conv-123:456").is_ok());
		assert!(validate_conversation_id("").is_err());
		assert!(validate_conversation_id("../secret").is_err());
		assert!(validate_conversation_id("a/b").is_err());
	}

	#[test]
	fn archive_sanitization_deduplicates_and_drops_invalid_ids() {
		let rec = ArchiveRecord {
			version: 1,
			profile_id: "99".to_owned(),
			conversation_ids: vec![
				"c1".to_owned(),
				"c1".to_owned(),
				"../bad".to_owned(),
				"c2".to_owned(),
			],
		}
		.sanitized("99");
		assert_eq!(rec.conversation_ids, vec!["c1", "c2"]);
	}

	#[test]
	fn quick_reply_sanitization_moves_orphans_to_uncategorized_and_dedups() {
		let rec = QuickReplyRecord {
			version: 1,
			profile_id: "7".to_owned(),
			categories: vec![
				QuickReplyCategory {
					id: "cat-1".to_owned(),
					name: "Greetings".to_owned(),
					order: 1,
				},
				QuickReplyCategory {
					id: "cat-2".to_owned(),
					name: "greetings".to_owned(),
					order: 2,
				},
			],
			replies: vec![
				QuickReplyItem {
					id: "r1".to_owned(),
					title: "Hi".to_owned(),
					content: "Hey there!".to_owned(),
					category_id: "missing-cat".to_owned(),
					order: 2,
					visible: true,
					created_at: 1,
					updated_at: 1,
				},
				QuickReplyItem {
					id: "r1".to_owned(),
					title: "Duplicate".to_owned(),
					content: "Dup".to_owned(),
					category_id: "cat-1".to_owned(),
					order: 1,
					visible: true,
					created_at: 1,
					updated_at: 1,
				},
			],
		}
		.sanitized("7");
		assert_eq!(rec.categories.len(), 1);
		assert_eq!(rec.replies.len(), 1);
		assert_eq!(rec.replies[0].category_id, "uncategorized");
	}
}
