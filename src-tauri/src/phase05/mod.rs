use std::collections::HashSet;
use std::fs;
use std::io::{self, ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::app_data::data_dir;
use crate::chat_features::store::validate_profile_id;

/// Bounded filesystem traversal limit for cache inspection (F27).
pub const MAX_CACHE_SCAN_ENTRIES: usize = 2_000;
pub const DOWNLOADS_SCHEMA_VERSION: u32 = 1;
pub const MAX_DOWNLOAD_RECORDS: usize = 200;

static PHASE05_LOCK: Mutex<()> = Mutex::new(());
static ACTIVE_FILES: Mutex<Option<HashSet<PathBuf>>> = Mutex::new(None);

fn exclusive() -> MutexGuard<'static, ()> {
	PHASE05_LOCK.lock().unwrap_or_else(PoisonError::into_inner)
}

fn is_active_file(path: &Path) -> bool {
	let guard = ACTIVE_FILES.lock().unwrap_or_else(PoisonError::into_inner);
	guard.as_ref().is_some_and(|set| set.contains(path))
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

// -----------------------------------------------------------------------------
// F27: Storage Manager (bounded traversal, allowlisted roots, no symlinks)
// -----------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheCategoryStats {
	pub id: String,
	pub bytes: u64,
	pub file_count: u64,
	pub partial: bool,
	pub supported: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageOverview {
	pub app_cache: CacheCategoryStats,
	pub temp_files: CacheCategoryStats,
	pub app_data: CacheCategoryStats,
	pub entry_limit: usize,
	pub unit_base: &'static str,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheCleanupResult {
	pub category: String,
	pub files_removed: u64,
	pub skipped_active: u64,
	pub skipped_symlinks: u64,
	pub failed: u64,
	pub bytes_freed: u64,
	pub partial: bool,
}

fn approved_root(app: &AppHandle, category: &str) -> Result<PathBuf, String> {
	match category {
		"app-cache" => app
			.path()
			.app_cache_dir()
			.map_err(|_| "storage-unavailable".to_owned()),
		"temp-files" => app
			.path()
			.app_cache_dir()
			.map(|d| d.join("tmp"))
			.map_err(|_| "storage-unavailable".to_owned()),
		// Read-only stats only; NEVER accepted by clear_cache.
		"app-data" => {
			data_dir(app).map_err(|_| "storage-unavailable".to_owned())
		}
		_ => Err("invalid-storage-category".to_owned()),
	}
}

/// Bounded recursive inspection that NEVER follows symlinks and stops at `limit`.
fn scan_dir_bounded(root: &Path, id: &str, limit: usize) -> CacheCategoryStats {
	if !root.exists() {
		return CacheCategoryStats {
			id: id.to_owned(),
			bytes: 0,
			file_count: 0,
			partial: false,
			supported: true,
		};
	}
	let mut stack = vec![root.to_path_buf()];
	let mut scanned = 0usize;
	let mut bytes = 0u64;
	let mut file_count = 0u64;
	let mut partial = false;

	while let Some(dir) = stack.pop() {
		let entries = match fs::read_dir(&dir) {
			Ok(e) => e,
			Err(_) => {
				partial = true;
				continue;
			}
		};
		for entry in entries {
			if scanned >= limit {
				partial = true;
				return CacheCategoryStats {
					id: id.to_owned(),
					bytes,
					file_count,
					partial,
					supported: true,
				};
			}
			scanned += 1;
			let entry = match entry {
				Ok(e) => e,
				Err(_) => {
					partial = true;
					continue;
				}
			};
			let path = entry.path();
			// Never follow symbolic links.
			let meta = match fs::symlink_metadata(&path) {
				Ok(m) => m,
				Err(_) => continue,
			};
			if meta.file_type().is_symlink() {
				continue;
			}
			if meta.is_dir() {
				stack.push(path);
			} else if meta.is_file() {
				bytes = bytes.saturating_add(meta.len());
				file_count = file_count.saturating_add(1);
			}
		}
	}

	CacheCategoryStats {
		id: id.to_owned(),
		bytes,
		file_count,
		partial,
		supported: true,
	}
}

#[tauri::command]
pub async fn storage_get_overview(
	app: AppHandle,
) -> Result<StorageOverview, String> {
	let cache_root = approved_root(&app, "app-cache")?;
	let temp_root = approved_root(&app, "temp-files")?;
	let data_root = approved_root(&app, "app-data")?;
	Ok(StorageOverview {
		app_cache: scan_dir_bounded(
			&cache_root,
			"app-cache",
			MAX_CACHE_SCAN_ENTRIES,
		),
		temp_files: scan_dir_bounded(
			&temp_root,
			"temp-files",
			MAX_CACHE_SCAN_ENTRIES,
		),
		app_data: scan_dir_bounded(
			&data_root,
			"app-data",
			MAX_CACHE_SCAN_ENTRIES,
		),
		entry_limit: MAX_CACHE_SCAN_ENTRIES,
		unit_base: "binary",
	})
}

/// Clears ONLY explicitly allowlisted disposable cache categories.
/// Rejects `app-data`, arbitrary paths, symlinks, and active-file entries.
#[tauri::command]
pub async fn storage_clear_cache(
	app: AppHandle,
	category: String,
) -> Result<CacheCleanupResult, String> {
	if category != "app-cache" && category != "temp-files" {
		return Err("disallowed-cleanup-category".to_owned());
	}
	let root = approved_root(&app, &category)?;
	if !root.exists() {
		return Ok(CacheCleanupResult {
			category,
			files_removed: 0,
			skipped_active: 0,
			skipped_symlinks: 0,
			failed: 0,
			bytes_freed: 0,
			partial: false,
		});
	}
	let canonical_root = fs::canonicalize(&root)
		.map_err(|_| "storage-unavailable".to_owned())?;

	let mut stack = vec![canonical_root.clone()];
	let mut scanned = 0usize;
	let mut files_removed = 0u64;
	let mut skipped_active = 0u64;
	let mut skipped_symlinks = 0u64;
	let mut failed = 0u64;
	let mut bytes_freed = 0u64;
	let mut partial = false;

	while let Some(dir) = stack.pop() {
		let entries = match fs::read_dir(&dir) {
			Ok(e) => e,
			Err(_) => {
				partial = true;
				continue;
			}
		};
		for entry in entries {
			if scanned >= MAX_CACHE_SCAN_ENTRIES {
				partial = true;
				break;
			}
			scanned += 1;
			let entry = match entry {
				Ok(e) => e,
				Err(_) => {
					failed = failed.saturating_add(1);
					continue;
				}
			};
			let path = entry.path();
			let meta = match fs::symlink_metadata(&path) {
				Ok(m) => m,
				Err(_) => {
					failed = failed.saturating_add(1);
					continue;
				}
			};
			if meta.file_type().is_symlink() {
				skipped_symlinks = skipped_symlinks.saturating_add(1);
				continue;
			}
			if !path.starts_with(&canonical_root) {
				failed = failed.saturating_add(1);
				continue;
			}
			if is_active_file(&path) {
				skipped_active = skipped_active.saturating_add(1);
				continue;
			}
			if meta.is_dir() {
				stack.push(path);
			} else if meta.is_file() {
				let len = meta.len();
				match fs::remove_file(&path) {
					Ok(()) => {
						files_removed = files_removed.saturating_add(1);
						bytes_freed = bytes_freed.saturating_add(len);
					}
					Err(_) => {
						failed = failed.saturating_add(1);
					}
				}
			}
		}
	}

	Ok(CacheCleanupResult {
		category,
		files_removed,
		skipped_active,
		skipped_symlinks,
		failed,
		bytes_freed,
		partial,
	})
}

// -----------------------------------------------------------------------------
// F28: Download Queue Metadata (account-scoped, sanitized filenames, zero URLs)
// -----------------------------------------------------------------------------

pub fn sanitize_filename(raw: &str) -> Result<String, String> {
	let trimmed = raw.trim();
	if trimmed.is_empty()
		|| trimmed.chars().count() > 120
		|| trimmed.contains("..")
		|| trimmed.contains('/')
		|| trimmed.contains('\\')
		|| trimmed.chars().any(|c| c.is_control())
	{
		return Err("invalid-filename".to_owned());
	}
	let upper = trimmed.to_ascii_uppercase();
	let base = upper.split('.').next().unwrap_or("");
	if matches!(
		base,
		"CON" | "PRN" | "AUX" | "NUL" | "COM1" | "COM2" | "LPT1" | "LPT2"
	) {
		return Err("reserved-filename".to_owned());
	}
	Ok(trimmed.to_owned())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadRecord {
	pub id: String,
	pub display_name: String,
	pub mime_type: String,
	pub state: String,
	pub downloaded_bytes: u64,
	pub total_bytes: Option<u64>,
	pub retry_count: u32,
	pub supports_range: bool,
	pub sha256: Option<String>,
	#[serde(default)]
	pub album_id: Option<i64>,
	#[serde(default)]
	pub content_id: Option<i64>,
	#[serde(default)]
	pub file_uri: Option<String>,
	#[serde(default)]
	pub error_reason: Option<String>,
	#[serde(default)]
	pub completed_at: Option<i64>,
	#[serde(default)]
	pub destination_kind: Option<String>,
	#[serde(default)]
	pub destination_label: Option<String>,
	#[serde(default)]
	pub media_kind: Option<String>,
	pub created_at: i64,
	pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadsManifest {
	pub version: u32,
	pub profile_id: String,
	pub items: Vec<DownloadRecord>,
}

impl DownloadsManifest {
	fn empty(profile_id: &str) -> Self {
		Self {
			version: DOWNLOADS_SCHEMA_VERSION,
			profile_id: profile_id.to_owned(),
			items: Vec::new(),
		}
	}
}

fn downloads_path(
	app: &AppHandle,
	profile_id: &str,
) -> Result<PathBuf, String> {
	validate_profile_id(profile_id)?;
	let dir = data_dir(app).map_err(|_| "storage-unavailable".to_owned())?;
	Ok(dir.join(format!("downloads-meta.{profile_id}.data")))
}

#[tauri::command]
pub async fn downloads_meta_load(
	app: AppHandle,
	profile_id: String,
) -> Result<DownloadsManifest, String> {
	let path = downloads_path(&app, &profile_id)?;
	match read_optional(&path).map_err(|_| "storage-read-failed".to_owned())? {
		None => Ok(DownloadsManifest::empty(&profile_id)),
		Some(bytes) => {
			let parsed =
				match serde_json::from_slice::<DownloadsManifest>(&bytes) {
					Ok(m)
						if m.version == DOWNLOADS_SCHEMA_VERSION
							&& m.profile_id == profile_id =>
					{
						m
					}
					_ => return Ok(DownloadsManifest::empty(&profile_id)),
				};
			// On process restart, any interrupted active download recovers safely to PAUSED.
			let items = parsed
				.items
				.into_iter()
				.take(MAX_DOWNLOAD_RECORDS)
				.map(|mut item| {
					if matches!(
						item.state.as_str(),
						"CONNECTING"
							| "DOWNLOADING" | "PAUSING"
							| "VERIFYING" | "FINALIZING"
					) {
						item.state = "PAUSED".to_owned();
					}
					item
				})
				.collect();
			Ok(DownloadsManifest {
				version: DOWNLOADS_SCHEMA_VERSION,
				profile_id,
				items,
			})
		}
	}
}

#[tauri::command]
pub async fn downloads_meta_save(
	app: AppHandle,
	profile_id: String,
	manifest: DownloadsManifest,
) -> Result<DownloadsManifest, String> {
	let path = downloads_path(&app, &profile_id)?;
	if manifest.items.len() > MAX_DOWNLOAD_RECORDS {
		return Err("too-many-downloads".to_owned());
	}
	let mut seen = HashSet::new();
	let mut clean_items = Vec::with_capacity(manifest.items.len());
	for mut item in manifest.items {
		item.display_name = sanitize_filename(&item.display_name)?;
		if seen.insert(item.id.clone()) {
			clean_items.push(item);
		}
	}
	let clean = DownloadsManifest {
		version: DOWNLOADS_SCHEMA_VERSION,
		profile_id,
		items: clean_items,
	};
	let bytes = serde_json::to_vec(&clean)
		.map_err(|_| "serialization-failed".to_owned())?;
	atomic_write(&path, &bytes)
		.map_err(|_| "storage-write-failed".to_owned())?;
	Ok(clean)
}

const MAX_ALBUM_DOWNLOAD_BYTES: u64 = 512 * 1024 * 1024;
const DOWNLOAD_INITIAL_TIMEOUT_SECS: u64 = 30;
const DOWNLOAD_STALL_TIMEOUT_SECS: u64 = 30;
const DOWNLOAD_PROGRESS_INTERVAL_MS: u128 = 220;

static CANCELLED_DOWNLOADS: Mutex<Option<HashSet<String>>> = Mutex::new(None);

fn mark_download_cancelled(task_id: &str) {
	let mut guard = CANCELLED_DOWNLOADS
		.lock()
		.unwrap_or_else(PoisonError::into_inner);
	guard
		.get_or_insert_with(HashSet::new)
		.insert(task_id.to_owned());
}

fn clear_download_cancelled(task_id: &str) {
	let mut guard = CANCELLED_DOWNLOADS
		.lock()
		.unwrap_or_else(PoisonError::into_inner);
	if let Some(set) = guard.as_mut() {
		set.remove(task_id);
	}
}

fn is_download_cancelled(task_id: &str) -> bool {
	let guard = CANCELLED_DOWNLOADS
		.lock()
		.unwrap_or_else(PoisonError::into_inner);
	guard.as_ref().is_some_and(|set| set.contains(task_id))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadProgressEvent {
	pub task_id: String,
	pub state: &'static str,
	pub received: u64,
	pub total: Option<u64>,
	pub bytes_per_second: Option<u64>,
	pub eta_seconds: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedAlbumMediaResult {
	pub file_uri: String,
	pub display_name: String,
	pub size_bytes: u64,
	pub sha256: String,
	pub destination_kind: String,
	pub destination_label: String,
}

fn cleanup_stale_part_files(tmp_dir: &Path) {
	let Ok(entries) = fs::read_dir(tmp_dir) else {
		return;
	};
	let cutoff = std::time::Duration::from_secs(3_600);
	let now = std::time::SystemTime::now();
	for entry in entries.flatten() {
		let path = entry.path();
		if path.extension().and_then(|e| e.to_str()) != Some("part") {
			continue;
		}
		if let Ok(meta) = fs::symlink_metadata(&path) {
			if meta.file_type().is_file() {
				let stale = meta
					.modified()
					.ok()
					.and_then(|m| now.duration_since(m).ok())
					.is_some_and(|age| age > cutoff);
				if stale {
					let _ = fs::remove_file(&path);
				}
			}
		}
	}
}

fn is_url_signature_expired(url: &str) -> bool {
	let Some((_, query)) = url.split_once('?') else {
		return false;
	};
	let expires = query
		.split('&')
		.find_map(|pair| pair.strip_prefix("Expires="))
		.and_then(|value| value.parse::<u64>().ok());
	let now = std::time::SystemTime::now()
		.duration_since(std::time::UNIX_EPOCH)
		.map_or(0, |elapsed| elapsed.as_secs());
	expires.is_some_and(|exp| exp <= now)
}

const TRUSTED_GIPHY_HOSTS: [&str; 7] = [
	"api.giphy.com",
	"media.giphy.com",
	"media0.giphy.com",
	"media1.giphy.com",
	"media2.giphy.com",
	"media3.giphy.com",
	"media4.giphy.com",
];

fn source_category(raw: &str) -> &'static str {
	let trimmed = raw.trim();
	if trimmed.is_empty() {
		return "empty";
	}
	let lower = trimmed.to_ascii_lowercase();
	if lower.starts_with("https://ogmedia.localhost/")
		|| lower.starts_with("http://ogmedia.localhost/")
		|| lower.starts_with("ogmedia://")
	{
		"ogmedia"
	} else if lower.starts_with("https://") {
		"https"
	} else if lower.starts_with("blob:") {
		"blob"
	} else if lower.starts_with("data:") {
		"data"
	} else if lower.starts_with("file:")
		|| lower.starts_with("content:")
		|| lower.starts_with("asset:")
	{
		"local-resource"
	} else if lower.starts_with("http://") {
		"http"
	} else if trimmed.starts_with('/') || !trimmed.contains("://") {
		"relative"
	} else {
		"other-scheme"
	}
}

fn host_class(host: &str) -> &'static str {
	let lower = host.to_ascii_lowercase();
	if lower == "cdns.grindr.com" {
		"cdns.grindr.com"
	} else if lower.ends_with(".cloudfront.net") {
		"cloudfront.net"
	} else if TRUSTED_GIPHY_HOSTS.contains(&lower.as_str()) {
		"giphy"
	} else if lower.is_empty() {
		"none"
	} else {
		"other"
	}
}

fn is_trusted_media_host(host: &str) -> bool {
	let class = host_class(host);
	matches!(class, "cdns.grindr.com" | "cloudfront.net" | "giphy")
}

/// Validates a media download URL without leaking raw URLs or query tokens.
fn validate_media_download_url(raw: &str) -> Result<String, &'static str> {
	let trimmed = raw.trim();
	if trimmed.is_empty() {
		return Err("missing-media-url");
	}
	if trimmed.chars().any(|c| c.is_control() || c.is_whitespace()) {
		return Err("malformed-media-url");
	}
	match source_category(trimmed) {
		"empty" => return Err("missing-media-url"),
		"ogmedia" | "blob" | "data" | "local-resource" | "relative" => {
			return Err("unsupported-media-source");
		}
		"http" | "other-scheme" => return Err("unsupported-scheme"),
		"https" => {}
		_ => return Err("malformed-media-url"),
	}
	if trimmed.to_ascii_lowercase().starts_with("https:///") {
		return Err("malformed-media-url");
	}
	let parsed =
		wreq::Url::parse(trimmed).map_err(|_| "malformed-media-url")?;
	if parsed.scheme() != "https" {
		return Err("unsupported-scheme");
	}
	let Some(host) = parsed.host_str().filter(|h| !h.is_empty()) else {
		return Err("malformed-media-url");
	};
	if !is_trusted_media_host(host) {
		return Err("untrusted-media-host");
	}
	Ok(trimmed.to_owned())
}

fn is_disallowed_error_content_type(content_type: Option<&str>) -> bool {
	let Some(ct) = content_type else {
		return false;
	};
	let mime = ct
		.split(';')
		.next()
		.unwrap_or("")
		.trim()
		.to_ascii_lowercase();
	matches!(
		mime.as_str(),
		"text/html"
			| "application/xhtml+xml"
			| "application/json"
			| "text/plain"
			| "application/xml"
			| "text/xml"
	)
}

fn has_disallowed_error_prefix(head: &[u8]) -> bool {
	let trimmed = head
		.iter()
		.copied()
		.skip_while(|b| b.is_ascii_whitespace())
		.take(16)
		.collect::<Vec<u8>>();
	let lower = String::from_utf8_lossy(&trimmed).to_ascii_lowercase();
	lower.starts_with("<!doctype")
		|| lower.starts_with("<html")
		|| lower.starts_with("<?xml")
		|| lower.starts_with("{\"error")
		|| lower.starts_with("{\"message")
}

fn normalize_mime(raw: &str) -> String {
	raw.split(';')
		.next()
		.unwrap_or("")
		.trim()
		.to_ascii_lowercase()
}

fn effective_mime_for_signature(
	hint_mime: &str,
	server_ct: Option<&str>,
) -> String {
	if let Some(ct) = server_ct {
		let server = normalize_mime(ct);
		if server.starts_with("image/")
			|| server.starts_with("video/")
			|| server.starts_with("audio/")
		{
			return server;
		}
	}
	normalize_mime(hint_mime)
}

fn has_expected_media_signature(mime_type: &str, head: &[u8]) -> bool {
	if head.is_empty() || has_disallowed_error_prefix(head) {
		return false;
	}
	let mime = normalize_mime(mime_type);
	match mime.as_str() {
		"image/jpeg" | "image/jpg" => {
			head.len() >= 3
				&& head[0] == 0xFF
				&& head[1] == 0xD8
				&& head[2] == 0xFF
		}
		"image/png" => head.len() >= 8 && &head[0..8] == b"\x89PNG\r\n\x1a\n",
		"image/gif" => {
			head.len() >= 6
				&& (&head[0..6] == b"GIF87a" || &head[0..6] == b"GIF89a")
		}
		"image/webp" => {
			head.len() >= 12
				&& &head[0..4] == b"RIFF"
				&& &head[8..12] == b"WEBP"
		}
		"video/mp4" | "video/quicktime" | "audio/mp4" | "audio/x-m4a"
		| "audio/m4a" => head.len() >= 8 && &head[4..8] == b"ftyp",
		"video/webm" => head.len() >= 4 && &head[0..4] == b"\x1a\x45\xdf\xa3",
		"audio/mpeg" => {
			(head.len() >= 3 && &head[0..3] == b"ID3")
				|| (head.len() >= 2
					&& head[0] == 0xFF
					&& (head[1] & 0xE0) == 0xE0)
		}
		"audio/aac" => {
			(head.len() >= 2 && head[0] == 0xFF && (head[1] & 0xF0) == 0xF0)
				|| (head.len() >= 8 && &head[4..8] == b"ftyp")
				|| (head.len() >= 4 && &head[0..4] == b"ADIF")
		}
		"audio/ogg" => head.len() >= 4 && &head[0..4] == b"OggS",
		"audio/wav" | "audio/x-wav" => {
			head.len() >= 12
				&& &head[0..4] == b"RIFF"
				&& &head[8..12] == b"WAVE"
		}
		"audio/flac" => head.len() >= 4 && &head[0..4] == b"fLaC",
		_ => true,
	}
}

fn log_download_diagnostic(
	task_id: Option<&str>,
	raw_url: &str,
	is_video: bool,
	http_status: Option<u16>,
	code: &str,
) {
	let parsed_host = wreq::Url::parse(raw_url.trim())
		.ok()
		.and_then(|u| u.host_str().map(str::to_owned))
		.unwrap_or_default();
	let category = source_category(raw_url);
	let has_query = raw_url.contains('?');
	let hclass = host_class(&parsed_host);
	let status = http_status.unwrap_or(0);
	#[cfg(debug_assertions)]
	eprintln!(
		"[downloads] task={} category={} host={} host_class={} has_query={} is_video={} status={} code={}",
		task_id.unwrap_or("none"),
		category,
		parsed_host,
		hclass,
		has_query,
		is_video,
		status,
		code
	);
	tracing::warn!(
		task_id = task_id.unwrap_or("none"),
		source_category = category,
		has_query,
		host_class = hclass,
		is_video,
		http_status = status,
		code,
		"[downloads] sanitized transfer failure"
	);
}

fn classify_fetch_error(error: crate::media::FetchError, url: &str) -> String {
	use crate::media::FetchError;
	use grindr::GrindrError;
	match error {
		FetchError::Busy => "client-not-ready".to_owned(),
		FetchError::Oversized => "media-too-large".to_owned(),
		FetchError::Upstream(GrindrError::InvalidRequest(msg)) => {
			let lower = msg.to_ascii_lowercase();
			if lower.contains("not on an allowed host") {
				"untrusted-media-host".to_owned()
			} else if lower.contains("media url") {
				"malformed-media-url".to_owned()
			} else {
				"invalid-media-url".to_owned()
			}
		}
		FetchError::Upstream(GrindrError::Timeout(_)) => "timeout".to_owned(),
		FetchError::Upstream(GrindrError::Connect(msg)) => {
			let lower = msg.to_ascii_lowercase();
			if lower.contains("tls")
				|| lower.contains("ssl")
				|| lower.contains("cert")
				|| lower.contains("handshake")
			{
				"tls-error".to_owned()
			} else if lower.contains("dns")
				|| lower.contains("resolve")
				|| lower.contains("name or service")
				|| lower.contains("no address")
			{
				"dns-error".to_owned()
			} else {
				"network-unavailable".to_owned()
			}
		}
		FetchError::Upstream(GrindrError::Http(msg)) => {
			let lower = msg.to_ascii_lowercase();
			if lower.contains("tls")
				|| lower.contains("ssl")
				|| lower.contains("cert")
				|| lower.contains("handshake")
			{
				"tls-error".to_owned()
			} else if lower.contains("dns") || lower.contains("resolve") {
				"dns-error".to_owned()
			} else if lower.contains("timeout") || lower.contains("timed out") {
				"timeout".to_owned()
			} else if is_url_signature_expired(url) {
				"access-expired".to_owned()
			} else {
				"network-error".to_owned()
			}
		}
		FetchError::Upstream(_) => "network-error".to_owned(),
	}
}

fn classify_http_status(status: u16, url: &str) -> Option<&'static str> {
	match status {
		200..=299 => None,
		300..=399 => Some("redirect-refused"),
		401 => Some("auth-required"),
		403 => {
			if is_url_signature_expired(url) {
				Some("access-expired")
			} else {
				Some("auth-forbidden")
			}
		}
		404 | 410 => Some("media-not-found"),
		408 | 504 => Some("timeout"),
		429 => Some("rate-limited"),
		500..=599 => Some("server-error"),
		_ => Some("network-error"),
	}
}

fn emit_progress(
	app: &AppHandle,
	task_id: Option<&str>,
	state: &'static str,
	received: u64,
	total: Option<u64>,
	bytes_per_second: Option<u64>,
) {
	use tauri::Emitter;
	let Some(tid) = task_id else { return };
	let eta_seconds = match (total, bytes_per_second) {
		(Some(t), Some(bps)) if t > received && bps > 0 => {
			Some((t - received + bps - 1) / bps)
		}
		_ => None,
	};
	let _ = app.emit(
		"downloads:progress",
		DownloadProgressEvent {
			task_id: tid.to_owned(),
			state,
			received,
			total,
			bytes_per_second,
			eta_seconds,
		},
	);
}

#[tauri::command]
pub async fn album_media_cancel_download(
	task_id: String,
) -> Result<(), String> {
	let clean = task_id.trim();
	if !clean.is_empty() && clean.len() <= 128 {
		mark_download_cancelled(clean);
	}
	Ok(())
}

/// Streams authorized album/profile/chat media through Open Grind's existing
/// `GrindrClient::stream_media` (reusing the official TLS fingerprint, trusted
/// origin redirect policy, and authorized headers) directly into a bounded
/// `.part` temp file inside `app_cache_dir/downloads_tmp`, emitting live
/// `CONNECTING` -> `DOWNLOADING` -> `FINALIZING` progress events, enforcing a
/// 30s initial response timeout and 30s per-chunk stall timeout without a short
/// total transfer deadline, computing incremental SHA-256, and exporting to
/// Android Scoped Storage (`Download/OpenGrind/Albums/`).
#[tauri::command]
pub async fn album_media_save_to_device(
	app: AppHandle,
	profile_id: String,
	url: String,
	display_name: String,
	mime_type: String,
	is_video: bool,
	task_id: Option<String>,
) -> Result<SavedAlbumMediaResult, String> {
	use grindr::MediaFetcher;
	use sha2::{Digest, Sha256};
	use std::time::{Duration, Instant};

	validate_profile_id(&profile_id)?;
	let active_task = task_id
		.as_deref()
		.map(str::trim)
		.filter(|s| !s.is_empty())
		.map(str::to_owned);
	let task_ref = active_task.as_deref();
	let valid_url = match validate_media_download_url(&url) {
		Ok(u) => u,
		Err(code) => {
			log_download_diagnostic(task_ref, &url, is_video, None, code);
			return Err(code.to_owned());
		}
	};
	let safe_name = sanitize_filename(&display_name)?;
	if let Some(ref tid) = active_task {
		clear_download_cancelled(tid);
	}
	emit_progress(&app, task_ref, "CONNECTING", 0, None, None);

	let tmp_dir = app
		.path()
		.app_cache_dir()
		.map_err(|_| "storage-unavailable".to_owned())?
		.join("downloads_tmp");
	fs::create_dir_all(&tmp_dir)
		.map_err(|_| "storage-write-failed".to_owned())?;
	cleanup_stale_part_files(&tmp_dir);
	let temp_file =
		tmp_dir.join(format!("{}-{safe_name}.part", uuid::Uuid::new_v4()));

	let is_audio = mime_type.to_ascii_lowercase().starts_with("audio/");
	let fetcher = if is_video || is_audio {
		MediaFetcher::MediaPlayer
	} else {
		MediaFetcher::ImageLoader
	};

	let result: Result<(u64, String), String> = async {
		// Fast path: reuse already-loaded in-memory media cache for photos when present.
		if !is_video && !is_audio {
			if let Some(cached) =
				crate::media::cached_media_bytes(&app, &valid_url).await
			{
				let len = cached.len() as u64;
				let head_len = cached.len().min(32);
				if len > 0
					&& len <= MAX_ALBUM_DOWNLOAD_BYTES
					&& has_expected_media_signature(
						&mime_type,
						&cached[..head_len],
					) {
					emit_progress(
						&app,
						task_ref,
						"DOWNLOADING",
						0,
						Some(len),
						None,
					);
					let mut file = fs::File::create(&temp_file)
						.map_err(|_| "storage-write-failed".to_owned())?;
					file.write_all(&cached).map_err(|e| {
						if e.kind() == ErrorKind::StorageFull
							|| e.raw_os_error() == Some(28)
						{
							"insufficient-storage".to_owned()
						} else {
							"storage-write-failed".to_owned()
						}
					})?;
					file.sync_all()
						.map_err(|_| "storage-write-failed".to_owned())?;
					let mut hasher = Sha256::new();
					hasher.update(&cached);
					let digest = hasher.finalize();
					let mut hex = String::with_capacity(64);
					for b in digest {
						hex.push_str(&format!("{b:02x}"));
					}
					emit_progress(
						&app,
						task_ref,
						"FINALIZING",
						len,
						Some(len),
						None,
					);
					return Ok((len, hex));
				}
			}
		}

		if task_ref.is_some_and(is_download_cancelled) {
			return Err("cancelled".to_owned());
		}

		let opened = tokio::time::timeout(
			Duration::from_secs(DOWNLOAD_INITIAL_TIMEOUT_SECS),
			crate::media::open_download_stream(&app, &valid_url, fetcher),
		)
		.await
		.map_err(|_| "timeout".to_owned())?;
		let (_permit, mut stream) = opened.map_err(|e| {
			let code = classify_fetch_error(e, &valid_url);
			log_download_diagnostic(
				task_ref, &valid_url, is_video, None, &code,
			);
			code
		})?;

		if let Some(code) = classify_http_status(stream.status, &valid_url) {
			log_download_diagnostic(
				task_ref,
				&valid_url,
				is_video,
				Some(stream.status),
				code,
			);
			return Err(code.to_owned());
		}

		if is_disallowed_error_content_type(stream.content_type.as_deref()) {
			log_download_diagnostic(
				task_ref,
				&valid_url,
				is_video,
				Some(stream.status),
				"unexpected-content-type",
			);
			return Err("unexpected-content-type".to_owned());
		}

		let effective_mime = effective_mime_for_signature(
			&mime_type,
			stream.content_type.as_deref(),
		);

		let total = stream.content_length;
		if total.is_some_and(|n| n > MAX_ALBUM_DOWNLOAD_BYTES) {
			return Err("media-too-large".to_owned());
		}
		if task_ref.is_some_and(is_download_cancelled) {
			return Err("cancelled".to_owned());
		}

		emit_progress(&app, task_ref, "DOWNLOADING", 0, total, None);

		let mut file = fs::File::create(&temp_file)
			.map_err(|_| "storage-write-failed".to_owned())?;
		let mut hasher = Sha256::new();
		let mut header_bytes = Vec::with_capacity(32);
		let mut signature_checked = false;
		let mut received = 0u64;
		let started = Instant::now();
		let mut last_emit = Instant::now();

		loop {
			if task_ref.is_some_and(is_download_cancelled) {
				return Err("cancelled".to_owned());
			}
			let next = tokio::time::timeout(
				Duration::from_secs(DOWNLOAD_STALL_TIMEOUT_SECS),
				stream.chunk(),
			)
			.await
			.map_err(|_| "stall-timeout".to_owned())?;
			let Some(chunk) = next.map_err(|e| {
				classify_fetch_error(
					crate::media::FetchError::Upstream(e),
					&valid_url,
				)
			})?
			else {
				break;
			};
			if chunk.is_empty() {
				continue;
			}
			if !signature_checked {
				let need = 32usize.saturating_sub(header_bytes.len());
				let take = chunk.len().min(need);
				header_bytes.extend_from_slice(&chunk[..take]);
				if header_bytes.len() >= 12 {
					signature_checked = true;
					if !has_expected_media_signature(
						&effective_mime,
						&header_bytes,
					) {
						log_download_diagnostic(
							task_ref,
							&valid_url,
							is_video,
							Some(stream.status),
							"file-integrity-failed",
						);
						return Err("file-integrity-failed".to_owned());
					}
				}
			}
			received = received.saturating_add(chunk.len() as u64);
			if received > MAX_ALBUM_DOWNLOAD_BYTES {
				return Err("media-too-large".to_owned());
			}
			hasher.update(&chunk);
			file.write_all(&chunk).map_err(|e| {
				if e.kind() == ErrorKind::StorageFull
					|| e.raw_os_error() == Some(28)
					|| e.to_string().to_ascii_lowercase().contains("space")
				{
					"insufficient-storage".to_owned()
				} else {
					"storage-write-failed".to_owned()
				}
			})?;
			if last_emit.elapsed().as_millis() >= DOWNLOAD_PROGRESS_INTERVAL_MS
			{
				last_emit = Instant::now();
				let elapsed = started.elapsed().as_secs_f64();
				let bps = if elapsed >= 0.1 {
					Some((received as f64 / elapsed) as u64)
				} else {
					None
				};
				emit_progress(
					&app,
					task_ref,
					"DOWNLOADING",
					received,
					total,
					bps,
				);
			}
		}

		if received == 0 {
			return Err("empty-file".to_owned());
		}
		if !signature_checked
			&& !has_expected_media_signature(&effective_mime, &header_bytes)
		{
			log_download_diagnostic(
				task_ref,
				&valid_url,
				is_video,
				Some(stream.status),
				"file-integrity-failed",
			);
			return Err("file-integrity-failed".to_owned());
		}
		if let Some(expected) = total {
			if received != expected {
				return Err("incomplete-download".to_owned());
			}
		}
		file.sync_all()
			.map_err(|_| "storage-write-failed".to_owned())?;
		let digest = hasher.finalize();
		let mut hex = String::with_capacity(64);
		for b in digest {
			hex.push_str(&format!("{b:02x}"));
		}
		emit_progress(
			&app,
			task_ref,
			"FINALIZING",
			received,
			total.or(Some(received)),
			None,
		);
		Ok((received, hex))
	}
	.await;

	if let Some(ref tid) = active_task {
		clear_download_cancelled(tid);
	}

	let (size_bytes, sha256) = match result {
		Ok(ok) => ok,
		Err(err) => {
			let _ = fs::remove_file(&temp_file);
			return Err(err);
		}
	};

	let temp_str = temp_file.to_string_lossy().to_string();
	#[cfg(target_os = "android")]
	{
		let saved = crate::security::save_media_to_downloads(
			&app, &temp_str, &safe_name, &mime_type,
		)
		.await;
		let _ = fs::remove_file(&temp_file);
		let value = saved.map_err(|e| e.code)?;
		let file_uri = value
			.get("fileUri")
			.and_then(|v| v.as_str())
			.unwrap_or_default()
			.to_owned();
		let final_name = value
			.get("displayName")
			.and_then(|v| v.as_str())
			.unwrap_or(&safe_name)
			.to_owned();
		let destination_kind = value
			.get("destinationKind")
			.and_then(|v| v.as_str())
			.unwrap_or("default")
			.to_owned();
		let destination_label = value
			.get("destinationLabel")
			.and_then(|v| v.as_str())
			.unwrap_or("Download/OpenGrind/Albums/")
			.to_owned();
		return Ok(SavedAlbumMediaResult {
			file_uri,
			display_name: final_name,
			size_bytes,
			sha256,
			destination_kind,
			destination_label,
		});
	}
	#[cfg(not(target_os = "android"))]
	{
		let _ = temp_str;
		let _ = mime_type;
		let dest_dir = data_dir(&app)
			.map_err(|_| "storage-unavailable".to_owned())?
			.join("downloads")
			.join("albums");
		fs::create_dir_all(&dest_dir)
			.map_err(|_| "storage-write-failed".to_owned())?;
		let dest = dest_dir.join(&safe_name);
		let move_res = fs::rename(&temp_file, &dest).or_else(|_| {
			fs::copy(&temp_file, &dest)
				.and_then(|_| fs::remove_file(&temp_file))
		});
		if move_res.is_err() {
			let _ = fs::remove_file(&temp_file);
			return Err("storage-write-failed".to_owned());
		}
		Ok(SavedAlbumMediaResult {
			file_uri: dest.to_string_lossy().to_string(),
			display_name: safe_name,
			size_bytes,
			sha256,
			destination_kind: "default".to_owned(),
			destination_label: "Download/OpenGrind/Albums/".to_owned(),
		})
	}
}

#[tauri::command]
pub async fn download_open_file(
	app: AppHandle,
	file_uri: String,
	mime_type: Option<String>,
) -> Result<(), String> {
	crate::security::open_downloaded_file(&app, &file_uri, mime_type.as_deref())
		.await
		.map_err(|e| e.code)
}

#[tauri::command]
pub async fn download_delete_file(
	app: AppHandle,
	file_uri: String,
) -> Result<(), String> {
	crate::security::delete_downloaded_file(&app, &file_uri)
		.await
		.map_err(|e| e.code)
}

#[tauri::command]
pub async fn download_pick_custom_folder(
	app: AppHandle,
) -> Result<serde_json::Value, String> {
	crate::security::pick_custom_download_folder(&app)
		.await
		.map_err(|e| e.code)
}

#[tauri::command]
pub async fn download_get_custom_folder(
	app: AppHandle,
) -> Result<serde_json::Value, String> {
	crate::security::get_custom_download_folder(&app)
		.await
		.map_err(|e| e.code)
}

#[tauri::command]
pub async fn download_reset_custom_folder(
	app: AppHandle,
) -> Result<serde_json::Value, String> {
	crate::security::reset_custom_download_folder(&app)
		.await
		.map_err(|e| e.code)
}

#[tauri::command]
pub async fn download_load_thumbnail(
	app: AppHandle,
	file_uri: String,
	mime_type: Option<String>,
) -> Result<serde_json::Value, String> {
	crate::security::load_download_thumbnail(
		&app,
		&file_uri,
		mime_type.as_deref(),
	)
	.await
	.map_err(|e| e.code)
}

#[tauri::command]
pub async fn download_notify_state(
	app: AppHandle,
	task_id: String,
	state: String,
	received: u64,
	total: Option<u64>,
	enabled: bool,
) -> Result<(), String> {
	crate::security::notify_download_state(
		&app, &task_id, &state, received, total, enabled,
	)
	.await
	.map_err(|e| e.code)
}

const OFFICIAL_RELEASES_API: &str =
	"https://git.opengrind.org/api/v1/repos/open-grind/open-grind/releases?limit=15";
const MAX_RELEASES_BODY_BYTES: usize = 1024 * 1024;

#[derive(Debug, Deserialize)]
struct ForgejoAsset {
	name: String,
	size: u64,
	browser_download_url: String,
}

#[derive(Debug, Deserialize)]
struct ForgejoRelease {
	tag_name: String,
	name: Option<String>,
	body: Option<String>,
	prerelease: Option<bool>,
	published_at: Option<String>,
	html_url: Option<String>,
	assets: Option<Vec<ForgejoAsset>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OfficialReleaseSummary {
	pub tag_name: String,
	pub name: String,
	pub body: String,
	pub prerelease: bool,
	pub published_at: Option<String>,
	pub html_url: String,
	pub apk_name: Option<String>,
	pub apk_size_bytes: Option<u64>,
	pub apk_download_url: Option<String>,
}

/// Fetches verified public release metadata from the official Open Grind
/// Forgejo repository (`https://git.opengrind.org/open-grind/open-grind/releases`).
#[tauri::command]
pub async fn developer_fetch_official_releases(
) -> Result<Vec<OfficialReleaseSummary>, String> {
	use std::time::Duration;
	let client = wreq::Client::builder()
		.https_only(true)
		.min_tls_version(wreq::tls::TlsVersion::TLS_1_2)
		.connect_timeout(Duration::from_secs(12))
		.read_timeout(Duration::from_secs(20))
		.build()
		.map_err(|_| "network-error".to_owned())?;
	let mut resp = client
		.get(OFFICIAL_RELEASES_API)
		.send()
		.await
		.map_err(|_| "network-error".to_owned())?;
	if !resp.status().is_success() {
		return Err("server-error".to_owned());
	}
	let mut body = Vec::new();
	while let Some(chunk) =
		resp.chunk().await.map_err(|_| "network-error".to_owned())?
	{
		if body.len().saturating_add(chunk.len()) > MAX_RELEASES_BODY_BYTES {
			return Err("response-too-large".to_owned());
		}
		body.extend_from_slice(&chunk);
	}
	let raw: Vec<ForgejoRelease> = serde_json::from_slice(&body)
		.map_err(|_| "malformed-response".to_owned())?;
	let out = raw
		.into_iter()
		.map(|r| {
			let assets = r.assets.unwrap_or_default();
			let preferred_apk = assets
				.iter()
				.find(|a| a.name.ends_with("android-arm64-v8a.apk"))
				.or_else(|| {
					assets.iter().find(|a| a.name.ends_with("android.apk"))
				});
			let html_url = r
				.html_url
				.filter(|u| u.starts_with("https://git.opengrind.org/"))
				.unwrap_or_else(|| {
					format!(
						"https://git.opengrind.org/open-grind/open-grind/releases/tag/{}",
						r.tag_name
					)
				});
			OfficialReleaseSummary {
				name: r
					.name
					.filter(|n| !n.trim().is_empty())
					.unwrap_or_else(|| r.tag_name.clone()),
				tag_name: r.tag_name,
				body: r.body.unwrap_or_default(),
				prerelease: r.prerelease.unwrap_or(false),
				published_at: r.published_at,
				html_url,
				apk_name: preferred_apk.map(|a| a.name.clone()),
				apk_size_bytes: preferred_apk.map(|a| a.size),
				apk_download_url: preferred_apk
					.filter(|a| {
						a.browser_download_url
							.starts_with("https://git.opengrind.org/")
					})
					.map(|a| a.browser_download_url.clone()),
			}
		})
		.collect();
	Ok(out)
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn sanitizes_filenames_strictly() {
		assert!(sanitize_filename("photo.jpg").is_ok());
		assert!(sanitize_filename("../secret").is_err());
		assert!(sanitize_filename("a/b.png").is_err());
		assert!(sanitize_filename("CON.txt").is_err());
		assert!(sanitize_filename("bad\0name").is_err());
		assert!(sanitize_filename("  ").is_err());
	}

	#[test]
	fn classifies_media_download_urls_strictly() {
		assert!(validate_media_download_url(
			"https://cdns.grindr.com/images/profile/1024x1024/abc"
		)
		.is_ok());
		assert!(validate_media_download_url("https://d3lyqctnm3b6pb.cloudfront.net/a.mp4?Expires=1&Signature=x+y/z").is_ok());
		assert_eq!(
			validate_media_download_url("   "),
			Err("missing-media-url")
		);
		assert_eq!(
			validate_media_download_url("blob:http://localhost/123"),
			Err("unsupported-media-source")
		);
		assert_eq!(
			validate_media_download_url("data:image/png;base64,AAAA"),
			Err("unsupported-media-source")
		);
		assert_eq!(
			validate_media_download_url("http://ogmedia.localhost/iabc"),
			Err("unsupported-media-source")
		);
		assert_eq!(
			validate_media_download_url("https://ogmedia.localhost/iabc"),
			Err("unsupported-media-source")
		);
		assert_eq!(
			validate_media_download_url("/images/relative.jpg"),
			Err("unsupported-media-source")
		);
		assert_eq!(
			validate_media_download_url("http://cdns.grindr.com/x.jpg"),
			Err("unsupported-scheme")
		);
		assert_eq!(
			validate_media_download_url("https:///no-host"),
			Err("malformed-media-url")
		);
		assert_eq!(
			validate_media_download_url("https://evil.example/a.jpg"),
			Err("untrusted-media-host")
		);
		assert_eq!(
			validate_media_download_url("https://evilcloudfront.net/a.jpg"),
			Err("untrusted-media-host")
		);
	}

	#[test]
	fn distinguishes_grindr_invalid_request_reasons() {
		use crate::media::FetchError;
		use grindr::GrindrError;
		assert_eq!(
			classify_fetch_error(
				FetchError::Upstream(GrindrError::InvalidRequest(
					"media url is not on an allowed host: \"https://other.example/x\"".into(),
				)),
				"https://other.example/x",
			),
			"untrusted-media-host"
		);
		assert_eq!(
			classify_fetch_error(
				FetchError::Upstream(GrindrError::InvalidRequest(
					"media url \"https://\": empty host".into(),
				)),
				"https://",
			),
			"malformed-media-url"
		);
	}

	#[test]
	fn rejects_html_and_mismatched_media_signatures() {
		assert!(is_disallowed_error_content_type(Some(
			"text/html; charset=utf-8"
		)));
		assert!(is_disallowed_error_content_type(Some("application/json")));
		assert!(!is_disallowed_error_content_type(Some("image/jpeg")));
		assert!(!is_disallowed_error_content_type(Some("video/mp4")));
		assert!(!has_expected_media_signature(
			"image/jpeg",
			b"<!DOCTYPE html><html>"
		));
		assert!(!has_expected_media_signature(
			"image/jpeg",
			b"{\"error\":\"denied\"}"
		));
		assert!(has_expected_media_signature(
			"image/jpeg",
			&[0xFF, 0xD8, 0xFF, 0xE0, 0, 0, 0, 0, 0, 0, 0, 0]
		));
		assert!(has_expected_media_signature(
			"image/png",
			b"\x89PNG\r\n\x1a\n\x00\x00\x00\x0d"
		));
		assert!(has_expected_media_signature(
			"image/webp",
			b"RIFF\x24\x00\x00\x00WEBP"
		));
		assert!(has_expected_media_signature(
			"video/mp4",
			b"\x00\x00\x00\x18ftypisom"
		));
		assert!(!has_expected_media_signature(
			"video/mp4",
			b"<html>403</html>"
		));
		assert!(has_expected_media_signature(
			"image/gif",
			b"GIF89a\x01\x00\x01\x00\x00\x00"
		));
		assert!(!has_expected_media_signature("image/gif", b"GIF8bad"));
		assert!(has_expected_media_signature(
			"video/quicktime",
			b"\x00\x00\x00\x14ftypqt  "
		));
		assert!(has_expected_media_signature(
			"video/webm",
			&[0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0]
		));
		assert!(has_expected_media_signature(
			"audio/mpeg",
			b"ID3\x04\x00\x00\x00\x00\x00\x00"
		));
		assert!(has_expected_media_signature(
			"audio/mpeg",
			&[0xFF, 0xFB, 0x90, 0x64]
		));
		assert!(has_expected_media_signature(
			"audio/aac",
			&[0xFF, 0xF1, 0x50, 0x80]
		));
		assert!(has_expected_media_signature(
			"audio/mp4",
			b"\x00\x00\x00\x18ftypM4A "
		));
		assert!(has_expected_media_signature(
			"audio/ogg",
			b"OggS\x00\x02\x00\x00"
		));
		assert!(has_expected_media_signature(
			"audio/wav",
			b"RIFF\x24\x00\x00\x00WAVE"
		));
		assert!(!has_expected_media_signature(
			"audio/mpeg",
			b"<html>error</html>"
		));
		assert_eq!(
			effective_mime_for_signature(
				"image/jpeg",
				Some("image/png; charset=binary")
			),
			"image/png"
		);
		assert_eq!(
			effective_mime_for_signature("image/jpeg", Some("text/html")),
			"image/jpeg"
		);
	}
}
