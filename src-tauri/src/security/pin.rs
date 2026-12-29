use argon2::password_hash::{
	PasswordHash, PasswordHasher, PasswordVerifier, SaltString,
};
use argon2::{Algorithm, Argon2, Params, Version};
use serde::Serialize;
use zeroize::Zeroizing;

use crate::storage;

pub(crate) const PIN_KEYRING_ENTRY: &str = "app-lock-pin";
pub const MIN_PIN_LEN: usize = 6;
pub const MAX_PIN_LEN: usize = 12;

/// Minimum Argon2id parameters required by Open Grind Phase 01:
/// - Memory: 19 MiB (19,456 KiB)
/// - Iterations: 2
/// - Parallelism: 1
pub const ARGON2_MEMORY_KIB: u32 = 19_456;
pub const ARGON2_ITERATIONS: u32 = 2;
pub const ARGON2_PARALLELISM: u32 = 1;
const SALT_LEN_BYTES: usize = 16;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum PinError {
	InvalidFormat,
	ConfirmationMismatch,
	AlreadyConfigured,
	NotConfigured,
	WrongPin,
	VerificationBusy,
	RateLimited,
	CorruptedRecord,
	StorageUnavailable,
	HashingFailed,
}

impl std::fmt::Display for PinError {
	fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
		match self {
			Self::InvalidFormat => f.write_str("invalid-pin-format"),
			Self::ConfirmationMismatch => f.write_str("pin-mismatch"),
			Self::AlreadyConfigured => f.write_str("pin-already-configured"),
			Self::NotConfigured => f.write_str("pin-not-configured"),
			Self::WrongPin => f.write_str("wrong-pin"),
			Self::VerificationBusy => f.write_str("verification-busy"),
			Self::RateLimited => f.write_str("rate-limited"),
			Self::CorruptedRecord => f.write_str("corrupted-pin-record"),
			Self::StorageUnavailable => f.write_str("storage-unavailable"),
			Self::HashingFailed => f.write_str("hashing-failed"),
		}
	}
}

pub fn validate_pin(pin: &str) -> Result<(), PinError> {
	let len = pin.len();
	if !(MIN_PIN_LEN..=MAX_PIN_LEN).contains(&len) {
		return Err(PinError::InvalidFormat);
	}
	if !pin.bytes().all(|b| b.is_ascii_digit()) {
		return Err(PinError::InvalidFormat);
	}
	Ok(())
}

pub fn validate_enrollment(pin: &str, confirm: &str) -> Result<(), PinError> {
	validate_pin(pin)?;
	if pin.len() != confirm.len()
		|| !pin
			.bytes()
			.zip(confirm.bytes())
			.fold(0u8, |acc, (a, b)| acc | (a ^ b))
			== 0
	{
		return Err(PinError::ConfirmationMismatch);
	}
	Ok(())
}

fn argon2_instance() -> Result<Argon2<'static>, PinError> {
	let params = Params::new(
		ARGON2_MEMORY_KIB,
		ARGON2_ITERATIONS,
		ARGON2_PARALLELISM,
		None,
	)
	.map_err(|_| PinError::HashingFailed)?;
	Ok(Argon2::new(Algorithm::Argon2id, Version::V0x13, params))
}

pub fn hash_pin(pin: &str) -> Result<Zeroizing<String>, PinError> {
	validate_pin(pin)?;
	let mut raw_salt = Zeroizing::new([0u8; SALT_LEN_BYTES]);
	getrandom::fill(&mut *raw_salt).map_err(|_| PinError::HashingFailed)?;
	let salt = SaltString::encode_b64(&*raw_salt)
		.map_err(|_| PinError::HashingFailed)?;
	let pin_bytes = Zeroizing::new(pin.as_bytes().to_vec());
	let argon2 = argon2_instance()?;
	let hash = argon2
		.hash_password(&pin_bytes, &salt)
		.map_err(|_| PinError::HashingFailed)?
		.to_string();
	Ok(Zeroizing::new(hash))
}

pub fn verify_pin_against_hash(pin: &str, phc: &str) -> Result<(), PinError> {
	validate_pin(pin)?;
	let parsed =
		PasswordHash::new(phc).map_err(|_| PinError::CorruptedRecord)?;
	if parsed.algorithm.as_str() != "argon2id" {
		return Err(PinError::CorruptedRecord);
	}
	let pin_bytes = Zeroizing::new(pin.as_bytes().to_vec());
	let argon2 = argon2_instance()?;
	argon2
		.verify_password(&pin_bytes, &parsed)
		.map_err(|_| PinError::WrongPin)
}

pub fn has_stored_pin() -> bool {
	let Ok(entry) = storage::entry(PIN_KEYRING_ENTRY) else {
		return false;
	};
	matches!(entry.get_secret(), Ok(bytes) if !bytes.is_empty())
}

pub fn store_pin_hash(phc: &str) -> Result<(), PinError> {
	let entry = storage::entry(PIN_KEYRING_ENTRY)
		.map_err(|_| PinError::StorageUnavailable)?;
	entry
		.set_secret(phc.as_bytes())
		.map_err(|_| PinError::StorageUnavailable)
}

pub fn load_pin_hash() -> Result<Zeroizing<String>, PinError> {
	let entry = storage::entry(PIN_KEYRING_ENTRY)
		.map_err(|_| PinError::StorageUnavailable)?;
	let raw = entry.get_secret().map_err(|err| match err {
		keyring_core::Error::NoEntry => PinError::NotConfigured,
		_ => PinError::StorageUnavailable,
	})?;
	let text = String::from_utf8(raw).map_err(|_| PinError::CorruptedRecord)?;
	if text.is_empty() {
		return Err(PinError::NotConfigured);
	}
	Ok(Zeroizing::new(text))
}

pub fn delete_stored_pin() -> Result<(), PinError> {
	let entry = storage::entry(PIN_KEYRING_ENTRY)
		.map_err(|_| PinError::StorageUnavailable)?;
	match entry.delete_credential() {
		Ok(()) | Err(keyring_core::Error::NoEntry) => Ok(()),
		Err(_) => Err(PinError::StorageUnavailable),
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn accepts_six_to_twelve_numeric_digits_and_rejects_invalid_pins() {
		assert!(validate_pin("123456").is_ok());
		assert!(validate_pin("000000").is_ok());
		assert!(validate_pin("123456789012").is_ok());

		for bad in ["", "12345", "1234567890123", "12345a", "12 456", "12-456"]
		{
			assert_eq!(
				validate_pin(bad),
				Err(PinError::InvalidFormat),
				"{bad:?} should be rejected"
			);
		}
	}

	#[test]
	fn rejects_mismatched_confirmation() {
		assert!(validate_enrollment("123456", "123456").is_ok());
		assert_eq!(
			validate_enrollment("123456", "654321"),
			Err(PinError::ConfirmationMismatch)
		);
		assert_eq!(
			validate_enrollment("123456", "1234567"),
			Err(PinError::ConfirmationMismatch)
		);
	}

	#[test]
	fn generates_argon2id_phc_with_unique_random_salts_and_verifies() {
		let pin = "482913";
		let first = hash_pin(pin).unwrap();
		let second = hash_pin(pin).unwrap();

		assert!(
			first.starts_with("$argon2id$v=19$m=19456,t=2,p=1$"),
			"unexpected PHC header: {}",
			&first[..first.len().min(40)]
		);
		assert_ne!(&*first, &*second, "salts must be unique");

		assert!(verify_pin_against_hash(pin, &first).is_ok());
		assert!(verify_pin_against_hash(pin, &second).is_ok());
		assert_eq!(
			verify_pin_against_hash("482914", &first),
			Err(PinError::WrongPin)
		);
	}

	#[test]
	fn rejects_corrupted_or_non_argon2id_records() {
		assert_eq!(
			verify_pin_against_hash("123456", "not-a-valid-phc"),
			Err(PinError::CorruptedRecord)
		);
		assert_eq!(
			verify_pin_against_hash(
				"123456",
				"$argon2i$v=19$m=19456,t=2,p=1$c29tZXNhbHRzb21lc2FsdA$abc"
			),
			Err(PinError::CorruptedRecord)
		);
	}
}
