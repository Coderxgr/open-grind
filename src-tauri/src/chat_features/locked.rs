use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use super::store::{validate_conversation_id, validate_profile_id};
use crate::storage;

pub const LOCKED_CHATS_SCHEMA_VERSION: u32 = 1;
const SESSION_TTL: Duration = Duration::from_secs(5 * 60);
const HMAC_KEY_LEN: usize = 32;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LockedChatsRecord {
	pub version: u32,
	pub conversation_ids: Vec<String>,
}

impl LockedChatsRecord {
	pub fn empty() -> Self {
		Self {
			version: LOCKED_CHATS_SCHEMA_VERSION,
			conversation_ids: Vec::new(),
		}
	}
}

struct LockedSession {
	profile_id: String,
	expires_at: Instant,
}

static SESSION: Mutex<Option<LockedSession>> = Mutex::new(None);

fn keyring_entry_name(profile_id: &str) -> String {
	format!("locked-chats-{profile_id}")
}

fn hmac_key_entry_name(profile_id: &str) -> String {
	format!("locked-chats-hmac-{profile_id}")
}

/// Computes RFC 2104 HMAC-SHA256 using the existing `sha2` crate (zero new deps).
pub fn hmac_sha256(key: &[u8], message: &[u8]) -> [u8; 32] {
	const BLOCK_SIZE: usize = 64;
	let mut key_block = [0u8; BLOCK_SIZE];
	if key.len() > BLOCK_SIZE {
		let hashed = Sha256::digest(key);
		key_block[..hashed.len()].copy_from_slice(&hashed);
	} else {
		key_block[..key.len()].copy_from_slice(key);
	}

	let mut ipad = [0x36u8; BLOCK_SIZE];
	let mut opad = [0x5cu8; BLOCK_SIZE];
	for i in 0..BLOCK_SIZE {
		ipad[i] ^= key_block[i];
		opad[i] ^= key_block[i];
	}

	let mut inner = Sha256::new();
	inner.update(ipad);
	inner.update(message);
	let inner_hash = inner.finalize();

	let mut outer = Sha256::new();
	outer.update(opad);
	outer.update(inner_hash);
	outer.finalize().into()
}

pub fn hash_conversation_id(hmac_key: &[u8], conversation_id: &str) -> String {
	let digest = hmac_sha256(hmac_key, conversation_id.as_bytes());
	URL_SAFE_NO_PAD.encode(digest)
}

pub fn load_or_create_hmac_key(profile_id: &str) -> Result<Vec<u8>, String> {
	validate_profile_id(profile_id)?;
	let name = hmac_key_entry_name(profile_id);
	let entry = storage::entry(&name).map_err(|_| "storage-unavailable")?;
	match entry.get_secret() {
		Ok(bytes) if bytes.len() == HMAC_KEY_LEN => Ok(bytes),
		Ok(_) | Err(keyring_core::Error::NoEntry) => {
			let mut key = vec![0u8; HMAC_KEY_LEN];
			getrandom::fill(&mut key).map_err(|_| "rng-failed")?;
			entry.set_secret(&key).map_err(|_| "storage-unavailable")?;
			Ok(key)
		}
		Err(_) => Err("storage-unavailable".to_owned()),
	}
}

/// Fail-closed load: returns Err on corrupted or unreadable metadata instead
/// of silently treating locked conversations as unlocked.
pub fn load_locked_record(
	profile_id: &str,
) -> Result<LockedChatsRecord, String> {
	validate_profile_id(profile_id)?;
	let name = keyring_entry_name(profile_id);
	let entry = storage::entry(&name).map_err(|_| "storage-unavailable")?;
	let raw = match entry.get_secret() {
		Ok(bytes) => bytes,
		Err(keyring_core::Error::NoEntry) => {
			return Ok(LockedChatsRecord::empty())
		}
		Err(_) => return Err("storage-unavailable".to_owned()),
	};
	let parsed: LockedChatsRecord =
		serde_json::from_slice(&raw).map_err(|_| "corrupted-locked-chats")?;
	if parsed.version != LOCKED_CHATS_SCHEMA_VERSION {
		return Err("corrupted-locked-chats".to_owned());
	}
	Ok(parsed)
}

pub fn save_locked_record(
	profile_id: &str,
	conversation_ids: &[String],
) -> Result<LockedChatsRecord, String> {
	validate_profile_id(profile_id)?;
	let mut seen = std::collections::HashSet::new();
	let mut clean = Vec::new();
	for id in conversation_ids {
		validate_conversation_id(id)?;
		if seen.insert(id.clone()) {
			clean.push(id.clone());
		}
	}
	let record = LockedChatsRecord {
		version: LOCKED_CHATS_SCHEMA_VERSION,
		conversation_ids: clean,
	};
	let bytes =
		serde_json::to_vec(&record).map_err(|_| "serialization-failed")?;
	let name = keyring_entry_name(profile_id);
	let entry = storage::entry(&name).map_err(|_| "storage-unavailable")?;
	entry
		.set_secret(&bytes)
		.map_err(|_| "storage-unavailable")?;
	Ok(record)
}

pub fn grant_session(profile_id: &str) {
	let mut guard = SESSION.lock().unwrap_or_else(PoisonError::into_inner);
	*guard = Some(LockedSession {
		profile_id: profile_id.to_owned(),
		expires_at: Instant::now() + SESSION_TTL,
	});
}

pub fn invalidate_session() {
	let mut guard = SESSION.lock().unwrap_or_else(PoisonError::into_inner);
	*guard = None;
}

pub fn is_session_valid(profile_id: &str) -> bool {
	let mut guard = SESSION.lock().unwrap_or_else(PoisonError::into_inner);
	match guard.as_ref() {
		Some(session)
			if session.profile_id == profile_id
				&& Instant::now() < session.expires_at =>
		{
			true
		}
		Some(_) => {
			*guard = None;
			false
		}
		None => false,
	}
}

pub fn has_any_locked_chats(profile_id: &str) -> bool {
	match load_locked_record(profile_id) {
		Ok(record) => !record.conversation_ids.is_empty(),
		// Fail closed: if unreadable, refuse disabling App Lock credentials.
		Err(_) => true,
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn hmac_sha256_matches_rfc_4231_test_vector_2() {
		// RFC 4231 Test Case 2: key = "Jefe", data = "what do ya want for nothing?"
		let digest = hmac_sha256(b"Jefe", b"what do ya want for nothing?");
		let hex: String = digest.iter().map(|b| format!("{b:02x}")).collect();
		assert_eq!(
			hex,
			"5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843"
		);
	}

	#[test]
	fn conversation_hash_differs_across_keys_and_ids() {
		let a = hash_conversation_id(&[1u8; 32], "conv-1");
		let b = hash_conversation_id(&[2u8; 32], "conv-1");
		let c = hash_conversation_id(&[1u8; 32], "conv-2");
		assert_ne!(a, b);
		assert_ne!(a, c);
		assert_ne!(b, c);
	}

	#[test]
	fn session_is_account_bound_and_invalidates_cleanly() {
		invalidate_session();
		assert!(!is_session_valid("101"));

		grant_session("101");
		assert!(is_session_valid("101"));
		assert!(!is_session_valid("202"));

		invalidate_session();
		assert!(!is_session_valid("101"));
	}
}
