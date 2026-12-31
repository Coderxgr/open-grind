use std::collections::HashMap;

use grindr::Bytes;

const MAX_ENTRY_BYTES: usize = super::MAX_MEDIA_BYTES;
const LARGE_ENTRY_BYTES: usize = 128 * 1024;
const SMALL_BUDGET_BYTES: usize = 32 * 1024 * 1024;
const LARGE_BUDGET_BYTES: usize = 2 * MAX_ENTRY_BYTES;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Class {
	Small = 0,
	Large = 1,
}

impl Class {
	fn of(len: usize) -> Self {
		if len > LARGE_ENTRY_BYTES {
			Self::Large
		} else {
			Self::Small
		}
	}

	fn budget(self) -> usize {
		match self {
			Self::Small => SMALL_BUDGET_BYTES,
			Self::Large => LARGE_BUDGET_BYTES,
		}
	}
}

#[derive(Clone)]
pub struct CachedMedia {
	pub content_type: Option<String>,
	pub body: Bytes,
}

struct Entry {
	last_used: u64,
	media: CachedMedia,
}

impl Entry {
	fn class(&self) -> Class {
		Class::of(self.media.body.len())
	}
}

#[derive(Default)]
pub struct MediaCache {
	entries: HashMap<String, Entry>,
	bytes: [usize; 2],
	clock: u64,
}

/// How one account's entries are isolated from another's. A signed-out app
/// (or a sign-in in flight) gets its own `anon\0` scope, which can never read
/// authenticated account entries.
pub fn scope_of(profile_id: Option<&str>) -> String {
	match profile_id.map(str::trim).filter(|id| !id.is_empty()) {
		Some(id) => format!("acc:{id}\0"),
		None => "anon\0".to_owned(),
	}
}

/// Structured, unambiguous cache key scoping a normalized media URL to one
/// verified account namespace. CloudFront rotating signature query params are
/// stripped so renewals hit the same account's entry without exposing it to
/// any other account.
pub fn cache_key(profile_id: Option<&str>, url: &str) -> String {
	let mut key = scope_of(profile_id);
	let Some((base, query)) = url.split_once('?') else {
		key.push_str(url);
		return key;
	};
	let signature_rotates_per_fetch =
		base.contains("cloudfront.net") && query.contains("Signature");
	key.push_str(if signature_rotates_per_fetch {
		base
	} else {
		url
	});
	key
}

impl MediaCache {
	pub fn get(&mut self, key: &str) -> Option<CachedMedia> {
		self.clock += 1;
		let entry = self.entries.get_mut(key)?;
		entry.last_used = self.clock;
		Some(entry.media.clone())
	}

	pub fn put(&mut self, key: &str, media: CachedMedia) {
		if media.body.len() > MAX_ENTRY_BYTES {
			return;
		}
		self.clock += 1;
		self.remove(key);
		let class = Class::of(media.body.len());
		self.bytes[class as usize] += media.body.len();
		self.entries.insert(
			key.to_owned(),
			Entry {
				last_used: self.clock,
				media,
			},
		);
		self.evict(class);
	}

	pub fn clear(&mut self) {
		self.entries.clear();
		self.bytes = [0; 2];
	}

	/// Drops one account's entries, leaving every other account's entries and
	/// byte accounting untouched.
	pub fn clear_scope(&mut self, scope: &str) {
		let doomed: Vec<_> = self
			.entries
			.keys()
			.filter(|key| key.starts_with(scope))
			.cloned()
			.collect();
		for key in doomed {
			self.remove(&key);
		}
	}

	fn evict(&mut self, class: Class) {
		while self.bytes[class as usize] > class.budget() {
			let Some(oldest) = self
				.entries
				.iter()
				.filter(|(_, entry)| entry.class() == class)
				.min_by_key(|(_, entry)| entry.last_used)
				.map(|(key, _)| key.clone())
			else {
				break;
			};
			self.remove(&oldest);
		}
	}

	fn remove(&mut self, key: &str) {
		if let Some(entry) = self.entries.remove(key) {
			self.bytes[entry.class() as usize] -= entry.media.body.len();
		}
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	fn media(size: usize) -> CachedMedia {
		CachedMedia {
			content_type: Some("image/jpeg".to_owned()),
			body: Bytes::from(vec![0u8; size]),
		}
	}

	fn cache_of(entries: &[(&str, usize)]) -> MediaCache {
		let mut cache = MediaCache::default();
		for (key, size) in entries {
			cache.put(key, media(*size));
		}
		cache
	}

	#[test]
	fn a_signed_cloudfront_url_keys_on_everything_but_its_signature() {
		let key = cache_key(
			Some("42"),
			"https://d3lyqctnm3b6pb.cloudfront.net/a.jpg?Expires=1&Signature=xy&Key-Pair-Id=K1",
		);
		assert_eq!(key, "acc:42\0https://d3lyqctnm3b6pb.cloudfront.net/a.jpg");
	}

	#[test]
	fn every_other_url_keys_on_itself() {
		for url in [
			"https://cdns.grindr.com/images/thumb/320x320/abc",
			"https://cdns.grindr.com/images/thumb/320x320/abc?v=2",
			"https://d3lyqctnm3b6pb.cloudfront.net/a.jpg?Expires=1",
		] {
			assert_eq!(cache_key(Some("42"), url), format!("acc:42\0{url}"));
		}
	}

	#[test]
	fn same_url_keys_differently_across_accounts_and_anon() {
		const URL: &str = "https://cdns.grindr.com/images/thumb/320x320/abc";

		let acc_a = cache_key(Some("101"), URL);
		let acc_b = cache_key(Some("202"), URL);
		let anon = cache_key(None, URL);
		let blank = cache_key(Some("   "), URL);

		assert_ne!(acc_a, acc_b);
		assert_ne!(acc_a, anon);
		assert_ne!(acc_b, anon);
		assert_eq!(anon, blank);
		assert!(acc_a.starts_with(&scope_of(Some("101"))));
		assert!(anon.starts_with("anon\0"));
	}

	#[test]
	fn clearing_one_scope_leaves_other_accounts_and_budget_intact() {
		let mut cache = cache_of(&[
			(&cache_key(Some("1"), "a"), 1024),
			(&cache_key(Some("2"), "a"), 512),
			(&cache_key(Some("12"), "a"), 256),
		]);

		cache.clear_scope(&scope_of(Some("1")));

		assert_eq!(cache.bytes, [768, 0]);
		assert!(cache.get(&cache_key(Some("1"), "a")).is_none());
		assert!(cache.get(&cache_key(Some("2"), "a")).is_some());
		assert!(cache.get(&cache_key(Some("12"), "a")).is_some());
	}

	#[test]
	fn a_stored_entry_comes_back_whole() {
		let mut cache = cache_of(&[("a", 8)]);

		let hit = cache.get("a").expect("stored entry");
		assert_eq!(hit.body.len(), 8);
		assert_eq!(hit.content_type.as_deref(), Some("image/jpeg"));
		assert!(cache.get("b").is_none());
	}

	#[test]
	fn re_storing_a_key_does_not_double_count_its_bytes() {
		let cache = cache_of(&[("a", 1024), ("a", 1024)]);

		assert_eq!(cache.bytes, [1024, 0]);
		assert_eq!(cache.entries.len(), 1);
	}

	#[test]
	fn an_entry_too_large_to_be_worth_holding_is_not_stored() {
		let mut cache = cache_of(&[("big", MAX_ENTRY_BYTES + 1)]);

		assert!(cache.get("big").is_none());
		assert_eq!(cache.bytes, [0, 0]);
	}

	#[test]
	fn a_thumbnail_sized_entry_stays_out_of_the_large_budget() {
		let cache = cache_of(&[
			("thumb", LARGE_ENTRY_BYTES),
			("photo", LARGE_ENTRY_BYTES + 1),
		]);

		assert_eq!(cache.bytes, [LARGE_ENTRY_BYTES, LARGE_ENTRY_BYTES + 1]);
	}

	#[test]
	fn the_least_recently_used_entry_is_evicted_first() {
		let entry = 4 * 1024 * 1024;
		let fits = Class::Large.budget() / entry;
		let mut cache = MediaCache::default();
		for index in 0..fits {
			cache.put(&format!("photo{index}"), media(entry));
		}
		cache.get("photo0").expect("photo0 is still cached");

		cache.put("last", media(entry));

		assert!(cache.bytes[Class::Large as usize] <= Class::Large.budget());
		assert!(
			cache.get("photo0").is_some(),
			"photo0 was used more recently than photo1"
		);
		assert!(cache.get("photo1").is_none());
	}

	#[test]
	fn large_media_never_evicts_the_thumbnail_working_set() {
		let thumb = 32 * 1024;
		let photo = LARGE_ENTRY_BYTES + 1;
		let mut cache = MediaCache::default();
		for index in 0..100 {
			cache.put(&format!("thumb{index}"), media(thumb));
		}

		for index in 0..(Class::Large.budget() / photo + 2) {
			cache.put(&format!("photo{index}"), media(photo));
		}

		assert!(cache.bytes[Class::Large as usize] <= Class::Large.budget());
		assert_eq!(cache.bytes[Class::Small as usize], 100 * thumb);
		for index in 0..100 {
			assert!(
				cache.get(&format!("thumb{index}")).is_some(),
				"thumb{index} was evicted by full-size media"
			);
		}
	}

	#[test]
	fn a_second_full_size_entry_does_not_evict_the_one_in_use() {
		let mut cache = cache_of(&[("video", MAX_ENTRY_BYTES)]);

		cache.put("photo", media(MAX_ENTRY_BYTES));

		assert!(
			cache.get("video").is_some(),
			"a video being played must survive one more full-size fetch"
		);
		assert!(cache.get("photo").is_some());
	}

	#[test]
	fn clearing_drops_every_entry_and_its_bytes() {
		let mut cache = cache_of(&[("a", 1024), ("b", LARGE_ENTRY_BYTES + 1)]);

		cache.clear();

		assert!(cache.get("a").is_none());
		assert!(cache.get("b").is_none());
		assert_eq!(cache.bytes, [0, 0]);
	}
}
