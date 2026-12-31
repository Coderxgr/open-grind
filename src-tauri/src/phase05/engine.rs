use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant, SystemTime};

use sha2::{Digest, Sha256};

/// Maximum retention age for paused recoverable manual-download partial files (7 days).
pub const PARTIAL_RETENTION_SECS: u64 = 7 * 24 * 60 * 60;
/// Maximum aggregate retained partial storage quota (2 GiB).
pub const PARTIAL_AGGREGATE_QUOTA_BYTES: u64 = 2 * 1024 * 1024 * 1024;
/// Buffer size used when rehashing an existing partial file before integrity verification.
const REHASH_BUF_BYTES: usize = 64 * 1024;

static PAUSED_TASKS: Mutex<Option<HashSet<String>>> = Mutex::new(None);
static CANCELLED_TASKS: Mutex<Option<HashSet<String>>> = Mutex::new(None);
static ACTIVE_PART_FILES: Mutex<Option<HashSet<PathBuf>>> = Mutex::new(None);

pub struct ActivePartGuard(PathBuf);

impl ActivePartGuard {
	pub fn register(path: PathBuf) -> Self {
		let mut guard = ACTIVE_PART_FILES
			.lock()
			.unwrap_or_else(PoisonError::into_inner);
		guard.get_or_insert_with(HashSet::new).insert(path.clone());
		Self(path)
	}
}

impl Drop for ActivePartGuard {
	fn drop(&mut self) {
		let mut guard = ACTIVE_PART_FILES
			.lock()
			.unwrap_or_else(PoisonError::into_inner);
		if let Some(set) = guard.as_mut() {
			set.remove(&self.0);
		}
	}
}

pub fn is_active_part_file(path: &Path) -> bool {
	let guard = ACTIVE_PART_FILES
		.lock()
		.unwrap_or_else(PoisonError::into_inner);
	guard.as_ref().is_some_and(|set| set.contains(path))
}

pub fn mark_paused(task_id: &str) {
	let mut guard = PAUSED_TASKS.lock().unwrap_or_else(PoisonError::into_inner);
	guard
		.get_or_insert_with(HashSet::new)
		.insert(task_id.to_owned());
}

pub fn clear_paused(task_id: &str) {
	let mut guard = PAUSED_TASKS.lock().unwrap_or_else(PoisonError::into_inner);
	if let Some(set) = guard.as_mut() {
		set.remove(task_id);
	}
}

pub fn is_paused(task_id: &str) -> bool {
	let guard = PAUSED_TASKS.lock().unwrap_or_else(PoisonError::into_inner);
	guard.as_ref().is_some_and(|set| set.contains(task_id))
}

pub fn mark_cancelled(task_id: &str) {
	let mut guard = CANCELLED_TASKS
		.lock()
		.unwrap_or_else(PoisonError::into_inner);
	guard
		.get_or_insert_with(HashSet::new)
		.insert(task_id.to_owned());
}

pub fn clear_cancelled(task_id: &str) {
	let mut guard = CANCELLED_TASKS
		.lock()
		.unwrap_or_else(PoisonError::into_inner);
	if let Some(set) = guard.as_mut() {
		set.remove(task_id);
	}
}

pub fn is_cancelled(task_id: &str) -> bool {
	let guard = CANCELLED_TASKS
		.lock()
		.unwrap_or_else(PoisonError::into_inner);
	guard.as_ref().is_some_and(|set| set.contains(task_id))
}

/// Validates an opaque job ID for partial file storage (strict ASCII allowlist).
pub fn sanitize_job_id(raw: &str) -> Result<String, &'static str> {
	let trimmed = raw.trim();
	if trimmed.is_empty()
		|| trimmed.len() > 96
		|| trimmed.contains("..")
		|| !trimmed
			.chars()
			.all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
	{
		return Err("invalid-job-id");
	}
	Ok(trimmed.to_owned())
}

/// Returns a strictly contained opaque partial file path inside `tmp_dir`.
/// Never uses untrusted display filenames or external directory references.
pub fn opaque_part_path(
	tmp_dir: &Path,
	task_id: &str,
) -> Result<PathBuf, &'static str> {
	let safe_id = sanitize_job_id(task_id)?;
	let path = tmp_dir.join(format!("job-{safe_id}.part"));
	if path.parent() != Some(tmp_dir) {
		return Err("path-traversal-rejected");
	}
	if let Ok(meta) = fs::symlink_metadata(&path) {
		if meta.file_type().is_symlink() {
			return Err("symlink-rejected");
		}
	}
	Ok(path)
}

/// Shared aggregate token-bucket bandwidth limiter across all active downloads.
/// `limit_bps == 0` disables rate limiting completely (unlimited).
pub struct AggregateRateLimiter {
	state: Mutex<LimiterState>,
}

struct LimiterState {
	limit_bps: u64,
	tokens: f64,
	last_refill: Instant,
}

impl AggregateRateLimiter {
	pub fn new() -> Self {
		Self {
			state: Mutex::new(LimiterState {
				limit_bps: 0,
				tokens: 0.0,
				last_refill: Instant::now(),
			}),
		}
	}

	pub fn set_limit(&self, bytes_per_second: u64) {
		let mut st = self.state.lock().unwrap_or_else(PoisonError::into_inner);
		st.limit_bps = bytes_per_second;
		st.tokens = bytes_per_second as f64;
		st.last_refill = Instant::now();
	}

	/// Consumes `bytes` from the shared bucket, sleeping asynchronously in short
	/// cancel/pause-responsive slices when throttled. Returns `false` if aborted
	/// by pause/cancel while waiting.
	pub async fn acquire(&self, bytes: usize, task_id: Option<&str>) -> bool {
		let mut remaining = bytes as f64;
		while remaining > 0.0 {
			if task_id.is_some_and(|id| is_cancelled(id) || is_paused(id)) {
				return false;
			}
			let wait = {
				let mut st =
					self.state.lock().unwrap_or_else(PoisonError::into_inner);
				if st.limit_bps == 0 {
					return true;
				}
				let now = Instant::now();
				let elapsed = now.duration_since(st.last_refill).as_secs_f64();
				let cap = (st.limit_bps as f64).max(16_384.0);
				st.tokens =
					(st.tokens + elapsed * st.limit_bps as f64).min(cap);
				st.last_refill = now;
				if st.tokens >= remaining {
					st.tokens -= remaining;
					return true;
				}
				if st.tokens > 0.0 {
					remaining -= st.tokens;
					st.tokens = 0.0;
				}
				let deficit = remaining.min(cap);
				let secs = (deficit / st.limit_bps as f64).min(0.1);
				Duration::from_secs_f64(secs.max(0.005))
			};
			tokio::time::sleep(wait).await;
		}
		true
	}
}

static RATE_LIMITER: std::sync::OnceLock<AggregateRateLimiter> =
	std::sync::OnceLock::new();

pub fn rate_limiter() -> &'static AggregateRateLimiter {
	RATE_LIMITER.get_or_init(AggregateRateLimiter::new)
}

/// Returns `true` strictly for strong RFC 9110 quoted ETags (`"..."`).
/// Rejects weak ETags (`W/"..."`), unquoted strings, empty tags, and
/// synthetic length/MIME strings (`len:...|ct:...`).
pub fn is_strong_etag(raw: &str) -> bool {
	let trimmed = raw.trim();
	if trimmed.len() < 3
		|| trimmed.starts_with("W/")
		|| trimmed.starts_with("w/")
	{
		return false;
	}
	if !(trimmed.starts_with('"') && trimmed.ends_with('"')) {
		return false;
	}
	let inner = &trimmed[1..trimmed.len() - 1];
	!inner.is_empty()
		&& !inner.contains('"')
		&& !inner.chars().any(char::is_control)
}

/// Normalizes a strong ETag validator or returns `None` when absent/weak.
/// Never synthesizes weak `len:|ct:` validators.
pub fn strong_etag_validator(etag: Option<&str>) -> Option<String> {
	etag.map(str::trim)
		.filter(|v| is_strong_etag(v))
		.map(str::to_owned)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RangeOutcome {
	Append { start: u64, total: Option<u64> },
	Restart { reason: &'static str },
	ReconcileComplete,
	Fail { reason: &'static str },
}

/// Parses an HTTP `Content-Range: bytes <start>-<end>/<total|*>` header strictly.
pub fn parse_content_range(header: &str) -> Option<(u64, u64, Option<u64>)> {
	let rest = header.trim().strip_prefix("bytes ")?;
	let (range_part, total_part) = rest.split_once('/')?;
	let (start_s, end_s) = range_part.split_once('-')?;
	let start = start_s.trim().parse::<u64>().ok()?;
	let end = end_s.trim().parse::<u64>().ok()?;
	if end < start {
		return None;
	}
	let total = if total_part.trim() == "*" {
		None
	} else {
		let parsed = total_part.trim().parse::<u64>().ok()?;
		if end >= parsed {
			return None;
		}
		Some(parsed)
	};
	Some((start, end, total))
}

/// Evaluates an HTTP response to a Range continuation request with **fail-closed**
/// strong representation identity rules.
///
/// SECURITY (Task 029.1):
/// - Matching `content_length` and `content_type` alone NEVER permits appending
///   bytes to an existing partial file or marking HTTP 416 complete.
/// - Both `expected_strong_etag` and `response_strong_etag` MUST be present,
///   non-weak RFC 9110 quoted ETags, and strictly equal.
/// - Any missing, weak, synthetic (`len:|ct:`), or mismatched validator fails
///   closed to `RangeOutcome::Restart`.
#[allow(clippy::too_many_arguments)]
pub fn evaluate_range_response_strict(
	status: u16,
	requested_offset: u64,
	content_range: Option<&str>,
	expected_total: Option<u64>,
	expected_strong_etag: Option<&str>,
	response_strong_etag: Option<&str>,
	expected_mime: Option<&str>,
	response_mime: &str,
	content_encoding_changed: bool,
) -> RangeOutcome {
	if status == 200 {
		return if requested_offset > 0 {
			RangeOutcome::Restart {
				reason: "server-ignored-range",
			}
		} else {
			RangeOutcome::Append {
				start: 0,
				total: expected_total,
			}
		};
	}

	if content_encoding_changed {
		return RangeOutcome::Restart {
			reason: "encoding-changed",
		};
	}

	// Verify strong representation validator before ANY 206 append or 416 complete.
	let Some(exp_etag) = expected_strong_etag
		.map(str::trim)
		.filter(|s| !s.is_empty())
	else {
		return RangeOutcome::Restart {
			reason: "strong-validator-unavailable",
		};
	};
	if !is_strong_etag(exp_etag) {
		return RangeOutcome::Restart {
			reason: "weak-validator-rejected",
		};
	}
	let Some(resp_etag) = response_strong_etag
		.map(str::trim)
		.filter(|s| !s.is_empty())
	else {
		return RangeOutcome::Restart {
			reason: "strong-validator-unavailable",
		};
	};
	if !is_strong_etag(resp_etag) {
		return RangeOutcome::Restart {
			reason: "weak-validator-rejected",
		};
	}
	if exp_etag != resp_etag {
		return RangeOutcome::Restart {
			reason: "etag-changed",
		};
	}

	if status == 416 {
		if let Some(expected) = expected_total {
			if requested_offset == expected && expected > 0 {
				return RangeOutcome::ReconcileComplete;
			}
		}
		return RangeOutcome::Restart {
			reason: "range-not-satisfiable",
		};
	}

	if status == 206 {
		let Some(raw_cr) = content_range else {
			return RangeOutcome::Fail {
				reason: "missing-content-range",
			};
		};
		let Some((start, _end, total)) = parse_content_range(raw_cr) else {
			return RangeOutcome::Fail {
				reason: "malformed-content-range",
			};
		};
		if start != requested_offset {
			return RangeOutcome::Restart {
				reason: "offset-mismatch",
			};
		}
		if let (Some(exp), Some(actual)) = (expected_total, total) {
			if exp != actual {
				return RangeOutcome::Restart {
					reason: "length-changed",
				};
			}
		}
		if let Some(exp_mime) = expected_mime.filter(|s| !s.is_empty()) {
			if !response_mime.is_empty() && exp_mime != response_mime {
				return RangeOutcome::Restart {
					reason: "representation-changed",
				};
			}
		}
		return RangeOutcome::Append { start, total };
	}

	RangeOutcome::Fail {
		reason: "unexpected-range-status",
	}
}

/// Computes SHA-256 hex digest of an on-disk partial file.
pub fn digest_hex_of_hasher(hasher: Sha256) -> String {
	let digest = hasher.finalize();
	let mut hex = String::with_capacity(64);
	for b in digest {
		hex.push_str(&format!("{b:02x}"));
	}
	hex
}

/// Feeds an existing partial file into a fresh `Sha256` hasher and captures the
/// first up-to-32 header bytes for magic-byte validation.
pub fn rehash_partial_file(path: &Path) -> io::Result<(u64, Sha256, Vec<u8>)> {
	let mut file = File::open(path)?;
	let mut hasher = Sha256::new();
	let mut buf = vec![0u8; REHASH_BUF_BYTES];
	let mut header = Vec::with_capacity(32);
	let mut total = 0u64;
	loop {
		let n = file.read(&mut buf)?;
		if n == 0 {
			break;
		}
		if header.len() < 32 {
			let take = (32 - header.len()).min(n);
			header.extend_from_slice(&buf[..take]);
		}
		hasher.update(&buf[..n]);
		total = total.saturating_add(n as u64);
	}
	Ok((total, hasher, header))
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CheckpointVerification {
	Valid { length: u64, sha256_hex: String },
	Missing,
	LengthMismatch { expected: u64, actual: u64 },
	DigestMismatch,
}

/// Verifies both exact byte length AND persisted checkpoint SHA-256 digest of
/// a stored `.part` file, detecting truncation and same-length byte tampering.
pub fn verify_partial_checkpoint(
	path: &Path,
	expected_length: u64,
	expected_checkpoint_sha256: Option<&str>,
) -> CheckpointVerification {
	let Ok(meta) = fs::symlink_metadata(path) else {
		return CheckpointVerification::Missing;
	};
	if !meta.file_type().is_file() {
		return CheckpointVerification::Missing;
	}
	let Some(expected_hex) = expected_checkpoint_sha256
		.map(str::trim)
		.filter(|s| s.len() == 64)
	else {
		return CheckpointVerification::DigestMismatch;
	};
	let Ok((actual_len, hasher, _)) = rehash_partial_file(path) else {
		return CheckpointVerification::Missing;
	};
	if actual_len != expected_length {
		return CheckpointVerification::LengthMismatch {
			expected: expected_length,
			actual: actual_len,
		};
	}
	let actual_hex = digest_hex_of_hasher(hasher);
	if !actual_hex.eq_ignore_ascii_case(expected_hex) {
		return CheckpointVerification::DigestMismatch;
	}
	CheckpointVerification::Valid {
		length: actual_len,
		sha256_hex: actual_hex,
	}
}

/// Enforces 7-day age and 2 GiB aggregate storage quota on inactive `.part`
/// files inside `downloads_tmp`, removing oldest inactive files first.
pub fn enforce_partial_retention(tmp_dir: &Path) {
	let Ok(entries) = fs::read_dir(tmp_dir) else {
		return;
	};
	let max_age = Duration::from_secs(PARTIAL_RETENTION_SECS);
	let now = SystemTime::now();
	let mut kept: Vec<(SystemTime, u64, PathBuf)> = Vec::new();
	let mut total_bytes = 0u64;

	for entry in entries.flatten() {
		let path = entry.path();
		if path.extension().and_then(|e| e.to_str()) != Some("part") {
			continue;
		}
		if is_active_part_file(&path) {
			continue;
		}
		let Ok(meta) = fs::symlink_metadata(&path) else {
			continue;
		};
		if !meta.file_type().is_file() {
			continue;
		}
		let modified = meta.modified().unwrap_or(SystemTime::UNIX_EPOCH);
		let expired =
			now.duration_since(modified).is_ok_and(|age| age > max_age);
		if expired {
			let _ = fs::remove_file(&path);
			continue;
		}
		let len = meta.len();
		total_bytes = total_bytes.saturating_add(len);
		kept.push((modified, len, path));
	}

	if total_bytes > PARTIAL_AGGREGATE_QUOTA_BYTES {
		kept.sort_by_key(|(modified, _, _)| *modified);
		for (_, len, path) in kept {
			if total_bytes <= PARTIAL_AGGREGATE_QUOTA_BYTES {
				break;
			}
			if fs::remove_file(&path).is_ok() {
				total_bytes = total_bytes.saturating_sub(len);
			}
		}
	}
}

#[cfg(test)]
mod tests {
	use super::*;
	use std::io::Write;

	#[test]
	fn sanitizes_job_ids_and_rejects_traversal() {
		assert!(
			sanitize_job_id("dl-123e4567-e89b-12d3-a456-426614174000").is_ok()
		);
		assert!(sanitize_job_id("../escape").is_err());
		assert!(sanitize_job_id("a/b").is_err());
		assert!(sanitize_job_id("a\\b").is_err());
		assert!(sanitize_job_id("").is_err());
	}

	#[test]
	fn validates_strong_etags_strictly() {
		assert!(is_strong_etag("\"abc123\""));
		assert!(!is_strong_etag("W/\"abc123\""));
		assert!(!is_strong_etag("w/\"abc123\""));
		assert!(!is_strong_etag("len:500|ct:video/mp4"));
		assert!(!is_strong_etag("abc123"));
		assert!(!is_strong_etag("\"\""));
		assert_eq!(strong_etag_validator(Some("W/\"abc\"")), None);
		assert_eq!(
			strong_etag_validator(Some("\"abc\"")),
			Some("\"abc\"".to_owned())
		);
	}

	#[test]
	fn parses_content_range_strictly() {
		assert_eq!(
			parse_content_range("bytes 100-199/500"),
			Some((100, 199, Some(500)))
		);
		assert_eq!(parse_content_range("bytes 0-9/*"), Some((0, 9, None)));
		assert_eq!(parse_content_range("bytes 200-100/500"), None);
		assert_eq!(parse_content_range("bytes 500-500/500"), None);
		assert_eq!(parse_content_range("items 0-5/10"), None);
	}

	#[test]
	fn integrity_0291_range_decisions_fail_closed() {
		// INTEGRITY-0291-01: Valid strong ETag continuation
		assert_eq!(
			evaluate_range_response_strict(
				206,
				100,
				Some("bytes 100-199/500"),
				Some(500),
				Some("\"v1\""),
				Some("\"v1\""),
				Some("video/mp4"),
				"video/mp4",
				false,
			),
			RangeOutcome::Append {
				start: 100,
				total: Some(500)
			}
		);
		// INTEGRITY-0291-02: Changed ETag rejection
		assert_eq!(
			evaluate_range_response_strict(
				206,
				100,
				Some("bytes 100-199/500"),
				Some(500),
				Some("\"v1\""),
				Some("\"v2\""),
				Some("video/mp4"),
				"video/mp4",
				false,
			),
			RangeOutcome::Restart {
				reason: "etag-changed"
			}
		);
		// INTEGRITY-0291-03: Different media with identical length & MIME (no strong ETag)
		assert_eq!(
			evaluate_range_response_strict(
				206,
				100,
				Some("bytes 100-199/500"),
				Some(500),
				Some("len:500|ct:video/mp4"),
				Some("len:500|ct:video/mp4"),
				Some("video/mp4"),
				"video/mp4",
				false,
			),
			RangeOutcome::Restart {
				reason: "weak-validator-rejected"
			}
		);
		// INTEGRITY-0291-04: Weak ETag rejection
		assert_eq!(
			evaluate_range_response_strict(
				206,
				100,
				Some("bytes 100-199/500"),
				Some(500),
				Some("W/\"v1\""),
				Some("W/\"v1\""),
				Some("video/mp4"),
				"video/mp4",
				false,
			),
			RangeOutcome::Restart {
				reason: "weak-validator-rejected"
			}
		);
		// INTEGRITY-0291-05: Missing validator safe restart
		assert_eq!(
			evaluate_range_response_strict(
				206,
				100,
				Some("bytes 100-199/500"),
				Some(500),
				None,
				None,
				Some("video/mp4"),
				"video/mp4",
				false,
			),
			RangeOutcome::Restart {
				reason: "strong-validator-unavailable"
			}
		);
		// INTEGRITY-0291-06: Invalid Content-Range rejection
		assert_eq!(
			evaluate_range_response_strict(
				206,
				100,
				Some("bad"),
				Some(500),
				Some("\"v1\""),
				Some("\"v1\""),
				Some("video/mp4"),
				"video/mp4",
				false,
			),
			RangeOutcome::Fail {
				reason: "malformed-content-range"
			}
		);
		// INTEGRITY-0291-07: HTTP 200 restart without duplicate bytes
		assert_eq!(
			evaluate_range_response_strict(
				200,
				100,
				None,
				Some(500),
				Some("\"v1\""),
				Some("\"v1\""),
				Some("video/mp4"),
				"video/mp4",
				false,
			),
			RangeOutcome::Restart {
				reason: "server-ignored-range"
			}
		);
		// INTEGRITY-0291-08: HTTP 416 without strong validator must NOT claim complete
		assert_eq!(
			evaluate_range_response_strict(
				416,
				500,
				None,
				Some(500),
				None,
				None,
				Some("video/mp4"),
				"video/mp4",
				false,
			),
			RangeOutcome::Restart {
				reason: "strong-validator-unavailable"
			}
		);
		// HTTP 416 WITH matching strong ETag reconciles complete
		assert_eq!(
			evaluate_range_response_strict(
				416,
				500,
				None,
				Some(500),
				Some("\"v1\""),
				Some("\"v1\""),
				Some("video/mp4"),
				"video/mp4",
				false,
			),
			RangeOutcome::ReconcileComplete
		);
		// INTEGRITY-0291-11: Changed response encoding restarts safely
		assert_eq!(
			evaluate_range_response_strict(
				206,
				100,
				Some("bytes 100-199/500"),
				Some(500),
				Some("\"v1\""),
				Some("\"v1\""),
				Some("video/mp4"),
				"video/mp4",
				true,
			),
			RangeOutcome::Restart {
				reason: "encoding-changed"
			}
		);
	}

	#[test]
	fn integrity_0291_detects_same_length_tampering_and_truncation() {
		let path = std::env::temp_dir()
			.join(format!("og-ckpt-test-{}.part", std::process::id()));
		let original = b"ABCDEFGH12345678";
		let mut f = File::create(&path).unwrap();
		f.write_all(original).unwrap();
		f.sync_all().unwrap();
		drop(f);

		let (_, h, _) = rehash_partial_file(&path).unwrap();
		let expected_hex = digest_hex_of_hasher(h);

		assert!(matches!(
			verify_partial_checkpoint(&path, 16, Some(&expected_hex)),
			CheckpointVerification::Valid { length: 16, .. }
		));

		// INTEGRITY-0291-09: Same-length modified partial file
		let mut f2 = File::create(&path).unwrap();
		f2.write_all(b"XBCDEFGH12345678").unwrap();
		f2.sync_all().unwrap();
		drop(f2);
		assert_eq!(
			verify_partial_checkpoint(&path, 16, Some(&expected_hex)),
			CheckpointVerification::DigestMismatch
		);

		// INTEGRITY-0291-10: Truncated partial file
		let mut f3 = File::create(&path).unwrap();
		f3.write_all(b"ABCDEFGH").unwrap();
		f3.sync_all().unwrap();
		drop(f3);
		assert_eq!(
			verify_partial_checkpoint(&path, 16, Some(&expected_hex)),
			CheckpointVerification::LengthMismatch {
				expected: 16,
				actual: 8
			}
		);

		let _ = fs::remove_file(&path);
	}
}
