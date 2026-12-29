use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::io::{self, ErrorKind, Write};
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard, PoisonError};

use serde::{Deserialize, Serialize};
use tauri::AppHandle;

use crate::app_data::data_dir;
use crate::chat_features::store::validate_profile_id;

pub const PRESETS_SCHEMA_VERSION: u32 = 1;
pub const FAVORITE_FOLDERS_SCHEMA_VERSION: u32 = 1;
pub const SAVED_LOCATIONS_SCHEMA_VERSION: u32 = 1;

pub const MAX_PRESETS: usize = 50;
pub const MAX_FOLDERS: usize = 50;
pub const MAX_LOCATIONS: usize = 200;
pub const MAX_RECENT_LOCATIONS: usize = 50;
pub const MAX_LABEL_LEN: usize = 80;
pub const MAX_ID_LEN: usize = 128;

static BROWSE_DATA_LOCK: Mutex<()> = Mutex::new(());

fn exclusive() -> MutexGuard<'static, ()> {
	BROWSE_DATA_LOCK
		.lock()
		.unwrap_or_else(PoisonError::into_inner)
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

fn validate_label(raw: &str, err: &'static str) -> Result<String, String> {
	let trimmed = raw.trim();
	if trimmed.is_empty() || trimmed.chars().count() > MAX_LABEL_LEN {
		return Err(err.to_owned());
	}
	Ok(trimmed.to_owned())
}

fn validate_id(raw: &str, err: &'static str) -> Result<String, String> {
	let trimmed = raw.trim();
	if trimmed.is_empty()
		|| trimmed.len() > MAX_ID_LEN
		|| trimmed.contains("..")
		|| trimmed.contains('/')
		|| trimmed.contains('\\')
	{
		return Err(err.to_owned());
	}
	Ok(trimmed.to_owned())
}

fn validate_geohash(raw: &str) -> Result<String, String> {
	const BASE32: &str = "0123456789bcdefghjkmnpqrstuvwxyz";
	let trimmed = raw.trim().to_ascii_lowercase();
	if trimmed.is_empty()
		|| trimmed.len() > 12
		|| !trimmed.chars().all(|c| BASE32.contains(c))
	{
		return Err("invalid-geohash".to_owned());
	}
	Ok(trimmed)
}

pub fn validate_coords(lat: f64, lon: f64) -> Result<(), String> {
	if !lat.is_finite() || !lon.is_finite() {
		return Err("invalid-coordinates".to_owned());
	}
	if !(-90.0..=90.0).contains(&lat) || !(-180.0..=180.0).contains(&lon) {
		return Err("coordinates-out-of-range".to_owned());
	}
	Ok(())
}

// -----------------------------------------------------------------------------
// F14: Saved Filter Presets
// -----------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FilterPreset {
	pub id: String,
	pub name: String,
	pub filters: serde_json::Value,
	pub created_at: i64,
	pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FilterPresetsRecord {
	pub version: u32,
	pub profile_id: String,
	pub presets: Vec<FilterPreset>,
}

impl FilterPresetsRecord {
	fn empty(profile_id: &str) -> Self {
		Self {
			version: PRESETS_SCHEMA_VERSION,
			profile_id: profile_id.to_owned(),
			presets: Vec::new(),
		}
	}
}

fn presets_path(app: &AppHandle, profile_id: &str) -> Result<PathBuf, String> {
	validate_profile_id(profile_id)?;
	let dir = data_dir(app).map_err(|_| "storage-unavailable".to_owned())?;
	Ok(dir.join(format!("filter-presets.{profile_id}.data")))
}

fn sanitize_presets(
	profile_id: &str,
	mut record: FilterPresetsRecord,
) -> Result<FilterPresetsRecord, String> {
	if record.presets.len() > MAX_PRESETS {
		return Err("too-many-presets".to_owned());
	}
	let mut seen = HashSet::new();
	let mut out = Vec::with_capacity(record.presets.len());
	for mut preset in record.presets.drain(..) {
		preset.id = validate_id(&preset.id, "invalid-preset-id")?;
		preset.name = validate_label(&preset.name, "invalid-preset-name")?;
		if !preset.filters.is_object() {
			return Err("invalid-preset-filters".to_owned());
		}
		if seen.insert(preset.id.clone()) {
			out.push(preset);
		}
	}
	Ok(FilterPresetsRecord {
		version: PRESETS_SCHEMA_VERSION,
		profile_id: profile_id.to_owned(),
		presets: out,
	})
}

#[tauri::command]
pub async fn browse_presets_load(
	app: AppHandle,
	profile_id: String,
) -> Result<FilterPresetsRecord, String> {
	let path = presets_path(&app, &profile_id)?;
	match read_optional(&path).map_err(|_| "storage-read-failed".to_owned())? {
		None => Ok(FilterPresetsRecord::empty(&profile_id)),
		Some(bytes) => {
			let parsed =
				match serde_json::from_slice::<FilterPresetsRecord>(&bytes) {
					Ok(r) if r.version == PRESETS_SCHEMA_VERSION => r,
					_ => return Ok(FilterPresetsRecord::empty(&profile_id)),
				};
			if parsed.profile_id != profile_id {
				return Ok(FilterPresetsRecord::empty(&profile_id));
			}
			Ok(sanitize_presets(&profile_id, parsed)
				.unwrap_or_else(|_| FilterPresetsRecord::empty(&profile_id)))
		}
	}
}

#[tauri::command]
pub async fn browse_presets_save(
	app: AppHandle,
	profile_id: String,
	record: FilterPresetsRecord,
) -> Result<FilterPresetsRecord, String> {
	let path = presets_path(&app, &profile_id)?;
	let clean = sanitize_presets(&profile_id, record)?;
	let bytes = serde_json::to_vec(&clean)
		.map_err(|_| "serialization-failed".to_owned())?;
	atomic_write(&path, &bytes)
		.map_err(|_| "storage-write-failed".to_owned())?;
	Ok(clean)
}

// -----------------------------------------------------------------------------
// F15: Favorite Folders
// -----------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FavoriteFolder {
	pub id: String,
	pub name: String,
	pub order: i32,
	pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FavoriteFoldersRecord {
	pub version: u32,
	pub profile_id: String,
	pub folders: Vec<FavoriteFolder>,
	/// Map of stringified favorited profileId -> list of folderIds
	pub memberships: BTreeMap<String, Vec<String>>,
}

impl FavoriteFoldersRecord {
	fn empty(profile_id: &str) -> Self {
		Self {
			version: FAVORITE_FOLDERS_SCHEMA_VERSION,
			profile_id: profile_id.to_owned(),
			folders: Vec::new(),
			memberships: BTreeMap::new(),
		}
	}
}

fn folders_path(app: &AppHandle, profile_id: &str) -> Result<PathBuf, String> {
	validate_profile_id(profile_id)?;
	let dir = data_dir(app).map_err(|_| "storage-unavailable".to_owned())?;
	Ok(dir.join(format!("favorite-folders.{profile_id}.data")))
}

fn sanitize_folders(
	profile_id: &str,
	mut record: FavoriteFoldersRecord,
) -> Result<FavoriteFoldersRecord, String> {
	if record.folders.len() > MAX_FOLDERS {
		return Err("too-many-folders".to_owned());
	}
	let mut seen_ids = HashSet::new();
	let mut seen_names = HashSet::new();
	let mut out_folders = Vec::with_capacity(record.folders.len());
	for mut folder in record.folders.drain(..) {
		folder.id = validate_id(&folder.id, "invalid-folder-id")?;
		folder.name = validate_label(&folder.name, "invalid-folder-name")?;
		let lower = folder.name.to_lowercase();
		if lower == "all" || lower == "unfiled" {
			return Err("reserved-folder-name".to_owned());
		}
		if !seen_names.insert(lower) {
			return Err("duplicate-folder-name".to_owned());
		}
		if seen_ids.insert(folder.id.clone()) {
			out_folders.push(folder);
		}
	}
	out_folders.sort_by_key(|f| f.order);
	let mut clean_memberships = BTreeMap::new();
	for (member_pid, folder_ids) in record.memberships {
		if validate_profile_id(&member_pid).is_err() {
			continue;
		}
		let mut valid_fids = Vec::new();
		let mut dedup = HashSet::new();
		for fid in folder_ids {
			if seen_ids.contains(&fid) && dedup.insert(fid.clone()) {
				valid_fids.push(fid);
			}
		}
		if !valid_fids.is_empty() {
			clean_memberships.insert(member_pid, valid_fids);
		}
	}
	Ok(FavoriteFoldersRecord {
		version: FAVORITE_FOLDERS_SCHEMA_VERSION,
		profile_id: profile_id.to_owned(),
		folders: out_folders,
		memberships: clean_memberships,
	})
}

#[tauri::command]
pub async fn browse_favorite_folders_load(
	app: AppHandle,
	profile_id: String,
) -> Result<FavoriteFoldersRecord, String> {
	let path = folders_path(&app, &profile_id)?;
	match read_optional(&path).map_err(|_| "storage-read-failed".to_owned())? {
		None => Ok(FavoriteFoldersRecord::empty(&profile_id)),
		Some(bytes) => {
			let parsed =
				match serde_json::from_slice::<FavoriteFoldersRecord>(&bytes) {
					Ok(r) if r.version == FAVORITE_FOLDERS_SCHEMA_VERSION => r,
					_ => return Ok(FavoriteFoldersRecord::empty(&profile_id)),
				};
			if parsed.profile_id != profile_id {
				return Ok(FavoriteFoldersRecord::empty(&profile_id));
			}
			Ok(sanitize_folders(&profile_id, parsed)
				.unwrap_or_else(|_| FavoriteFoldersRecord::empty(&profile_id)))
		}
	}
}

#[tauri::command]
pub async fn browse_favorite_folders_save(
	app: AppHandle,
	profile_id: String,
	record: FavoriteFoldersRecord,
) -> Result<FavoriteFoldersRecord, String> {
	let path = folders_path(&app, &profile_id)?;
	let clean = sanitize_folders(&profile_id, record)?;
	let bytes = serde_json::to_vec(&clean)
		.map_err(|_| "serialization-failed".to_owned())?;
	atomic_write(&path, &bytes)
		.map_err(|_| "storage-write-failed".to_owned())?;
	Ok(clean)
}

// -----------------------------------------------------------------------------
// F18: Saved Locations Manager (excluded from backups by default; no coords logged)
// -----------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedLocation {
	pub id: String,
	pub label: String,
	pub geohash: String,
	pub lat: Option<f64>,
	pub lon: Option<f64>,
	pub order: i32,
	pub created_at: i64,
	#[serde(default)]
	pub is_favorite: bool,
	#[serde(default)]
	pub last_used_at: i64,
	#[serde(default)]
	pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedLocationsRecord {
	pub version: u32,
	pub profile_id: String,
	pub locations: Vec<SavedLocation>,
}

impl SavedLocationsRecord {
	fn empty(profile_id: &str) -> Self {
		Self {
			version: SAVED_LOCATIONS_SCHEMA_VERSION,
			profile_id: profile_id.to_owned(),
			locations: Vec::new(),
		}
	}
}

fn locations_path(
	app: &AppHandle,
	profile_id: &str,
) -> Result<PathBuf, String> {
	validate_profile_id(profile_id)?;
	let dir = data_dir(app).map_err(|_| "storage-unavailable".to_owned())?;
	Ok(dir.join(format!("saved-locations.{profile_id}.data")))
}

fn sanitize_locations(
	profile_id: &str,
	mut record: SavedLocationsRecord,
) -> Result<SavedLocationsRecord, String> {
	if record.locations.len() > MAX_LOCATIONS {
		return Err("too-many-locations".to_owned());
	}
	let mut seen = HashSet::new();
	let mut out = Vec::with_capacity(record.locations.len());
	for mut loc in record.locations.drain(..) {
		loc.id = validate_id(&loc.id, "invalid-location-id")?;
		loc.label = validate_label(&loc.label, "invalid-location-label")?;
		loc.geohash = validate_geohash(&loc.geohash)?;
		match (loc.lat, loc.lon) {
			(Some(lat), Some(lon)) => validate_coords(lat, lon)?,
			(None, None) => {}
			_ => return Err("incomplete-coordinates".to_owned()),
		}
		if loc.last_used_at == 0 {
			loc.last_used_at = loc.created_at;
		}
		if loc.updated_at == 0 {
			loc.updated_at = loc.created_at;
		}
		if seen.insert(loc.id.clone()) {
			out.push(loc);
		}
	}
	// Enforce MAX_RECENT_LOCATIONS (50) on non-favourite locations while NEVER
	// evicting favourite locations.
	let mut favorites = Vec::new();
	let mut recents = Vec::new();
	for loc in out {
		if loc.is_favorite {
			favorites.push(loc);
		} else {
			recents.push(loc);
		}
	}
	if recents.len() > MAX_RECENT_LOCATIONS {
		recents.sort_by(|a, b| b.last_used_at.cmp(&a.last_used_at));
		recents.truncate(MAX_RECENT_LOCATIONS);
	}
	let mut merged = favorites;
	merged.extend(recents);
	merged.sort_by_key(|l| l.order);
	Ok(SavedLocationsRecord {
		version: SAVED_LOCATIONS_SCHEMA_VERSION,
		profile_id: profile_id.to_owned(),
		locations: merged,
	})
}

#[tauri::command]
pub async fn browse_saved_locations_load(
	app: AppHandle,
	profile_id: String,
) -> Result<SavedLocationsRecord, String> {
	let path = locations_path(&app, &profile_id)?;
	match read_optional(&path).map_err(|_| "storage-read-failed".to_owned())? {
		None => Ok(SavedLocationsRecord::empty(&profile_id)),
		Some(bytes) => {
			let parsed =
				match serde_json::from_slice::<SavedLocationsRecord>(&bytes) {
					Ok(r) if r.version == SAVED_LOCATIONS_SCHEMA_VERSION => r,
					_ => return Ok(SavedLocationsRecord::empty(&profile_id)),
				};
			if parsed.profile_id != profile_id {
				return Ok(SavedLocationsRecord::empty(&profile_id));
			}
			Ok(sanitize_locations(&profile_id, parsed)
				.unwrap_or_else(|_| SavedLocationsRecord::empty(&profile_id)))
		}
	}
}

#[tauri::command]
pub async fn browse_saved_locations_save(
	app: AppHandle,
	profile_id: String,
	record: SavedLocationsRecord,
) -> Result<SavedLocationsRecord, String> {
	let path = locations_path(&app, &profile_id)?;
	let clean = sanitize_locations(&profile_id, record)?;
	let bytes = serde_json::to_vec(&clean)
		.map_err(|_| "serialization-failed".to_owned())?;
	atomic_write(&path, &bytes)
		.map_err(|_| "storage-write-failed".to_owned())?;
	Ok(clean)
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn validates_coordinates_strictly() {
		assert!(validate_coords(0.0, 0.0).is_ok());
		assert!(validate_coords(-90.0, -180.0).is_ok());
		assert!(validate_coords(90.0, 180.0).is_ok());
		assert!(validate_coords(91.0, 0.0).is_err());
		assert!(validate_coords(0.0, 181.0).is_err());
		assert!(validate_coords(f64::NAN, 0.0).is_err());
		assert!(validate_coords(0.0, f64::INFINITY).is_err());
	}

	#[test]
	fn rejects_reserved_and_duplicate_folder_names() {
		let dup = FavoriteFoldersRecord {
			version: 1,
			profile_id: "123".into(),
			folders: vec![
				FavoriteFolder {
					id: "f1".into(),
					name: "Friends".into(),
					order: 0,
					created_at: 1,
				},
				FavoriteFolder {
					id: "f2".into(),
					name: "friends".into(),
					order: 1,
					created_at: 2,
				},
			],
			memberships: BTreeMap::new(),
		};
		assert!(sanitize_folders("123", dup).is_err());

		let reserved = FavoriteFoldersRecord {
			version: 1,
			profile_id: "123".into(),
			folders: vec![FavoriteFolder {
				id: "f1".into(),
				name: "Unfiled".into(),
				order: 0,
				created_at: 1,
			}],
			memberships: BTreeMap::new(),
		};
		assert!(sanitize_folders("123", reserved).is_err());
	}

	#[test]
	fn loads_legacy_saved_location_without_new_fields() {
		let legacy = serde_json::json!({
			"version": 1,
			"profileId": "303",
			"locations": [{
				"id": "loc-1",
				"label": "Old Place",
				"geohash": "ttn2p0000000",
				"lat": 28.6,
				"lon": 77.2,
				"order": 0,
				"createdAt": 1700000000000_i64
			}]
		});
		let parsed: SavedLocationsRecord =
			serde_json::from_value(legacy).unwrap();
		let clean = sanitize_locations("303", parsed).unwrap();
		assert_eq!(clean.locations.len(), 1);
		assert!(!clean.locations[0].is_favorite);
		assert_eq!(clean.locations[0].last_used_at, 1700000000000_i64);
		assert_eq!(clean.locations[0].updated_at, 1700000000000_i64);
	}

	#[test]
	fn enforces_max_recent_locations_without_evicting_favorites() {
		let mut locations = Vec::new();
		locations.push(SavedLocation {
			id: "fav-1".into(),
			label: "Fav Place".into(),
			geohash: "ttn2p0000000".into(),
			lat: Some(28.6),
			lon: Some(77.2),
			order: 0,
			created_at: 1,
			is_favorite: true,
			last_used_at: 1,
			updated_at: 1,
		});
		for i in 0..60_i64 {
			locations.push(SavedLocation {
				id: format!("rec-{i}"),
				label: format!("Recent {i}"),
				geohash: "ttn2p0000000".into(),
				lat: Some(28.6),
				lon: Some(77.2),
				order: (i + 1) as i32,
				created_at: 100 + i,
				is_favorite: false,
				last_used_at: 100 + i,
				updated_at: 100 + i,
			});
		}
		let clean = sanitize_locations(
			"404",
			SavedLocationsRecord {
				version: SAVED_LOCATIONS_SCHEMA_VERSION,
				profile_id: "404".into(),
				locations,
			},
		)
		.unwrap();
		assert!(clean.locations.iter().any(|l| l.id == "fav-1"));
		let recent_count =
			clean.locations.iter().filter(|l| !l.is_favorite).count();
		assert_eq!(recent_count, MAX_RECENT_LOCATIONS);
		// Oldest non-favourites (0..10) must be evicted; newest (59) kept.
		assert!(!clean.locations.iter().any(|l| l.id == "rec-0"));
		assert!(clean.locations.iter().any(|l| l.id == "rec-59"));
	}
}
