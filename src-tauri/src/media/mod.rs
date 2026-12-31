mod buffered;
mod cache;
#[cfg(target_os = "linux")]
mod element;
mod failures;
mod flight;
mod range;
mod registry;
mod requested;
mod response;
mod session;
mod sessioned;
mod stream;
mod target;
mod upstream;

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use grindr::MediaFetcher;
use tauri::async_runtime::JoinHandle;
use tauri::http::{header, HeaderValue, Method, Request, Response, StatusCode};
use tauri::{
	AppHandle, Manager, Runtime, UriSchemeContext, UriSchemeResponder, Webview,
};
use tokio::sync::{Mutex, Semaphore};

use crate::state::AppState;
use buffered::serve_buffered;
use cache::{cache_key, scope_of, CachedMedia, MediaCache};
use failures::{target_path_of, Failures, MediaFailure};
use flight::Flights;
use registry::unregister_stream;
use requested::Requested;
use response::refused;
use sessioned::{answers_whole, serve_sessioned, Sessions};
use stream::serve_streamed;
use target::{decode_target, Target};

pub use buffered::{read_media, read_photo};
#[cfg(target_os = "linux")]
pub use element::{serve_element_opens, WEBKIT_EXTENSIONS};
pub use failures::FailureKind;
pub(crate) use upstream::FetchError;

pub const SCHEME: &str = "ogmedia";

const MAX_MEDIA_BYTES: usize = 16 * 1024 * 1024;
const MAX_SHOWN_IMAGE_BYTES: usize = match HOST {
	Host::AndroidWebView => MAX_MEDIA_BYTES,
	Host::WkWebView | Host::WholeBodies => 64 * 1024 * 1024,
};
const MAX_VOICE_BYTES: usize = 5 * 1024 * 1024;
const OFFICIAL_APP_REQUESTS_PER_HOST: usize = 20;
const STREAMING_PLATFORM: bool = match HOST {
	Host::AndroidWebView => true,
	Host::WkWebView | Host::WholeBodies => false,
};
const ANDROID_ANSWER_DEADLINE: Duration = Duration::from_secs(25);
const RETRIED_HEADERS_DEADLINE: Duration = Duration::from_secs(45);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Host {
	AndroidWebView,
	WkWebView,
	WholeBodies,
}

const HOST: Host = if cfg!(target_os = "android") {
	Host::AndroidWebView
} else if cfg!(any(target_os = "ios", target_os = "macos")) {
	Host::WkWebView
} else if cfg!(any(target_os = "linux", target_os = "windows")) {
	Host::WholeBodies
} else {
	panic!("unsupported target OS")
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Delivery {
	Buffered,
	Streamed,
	Sessioned,
}

impl Delivery {
	fn pick(host: Host, fetcher: MediaFetcher, range: Option<&str>) -> Self {
		let video = fetcher == MediaFetcher::MediaPlayer;
		match host {
			Host::AndroidWebView if video || range.is_some() => Self::Streamed,
			Host::WkWebView
				if video && !answers_whole(Requested::parse(range)) =>
			{
				Self::Streamed
			}
			Host::WkWebView | Host::WholeBodies if video => Self::Sessioned,
			_ => Self::Buffered,
		}
	}
}

/// Immutable snapshot of the trusted account context and generation captured
/// before an async media operation begins. Used to reject late responses,
/// cache insertions, and callbacks after account switch, sign-out, or removal.
#[derive(Debug, Clone)]
pub(crate) struct OperationToken {
	pub(crate) epoch: u64,
	pub(crate) scope: String,
	pub(crate) scope_gen: u64,
	pub(crate) profile_id: Option<String>,
}

pub struct MediaProxy {
	cache: Mutex<MediaCache>,
	failures: Mutex<Failures>,
	flights: Flights,
	fetches: Arc<Semaphore>,
	pumps: Mutex<HashMap<u64, (String, JoinHandle<()>)>>,
	sessions: Sessions,
	epoch: AtomicU64,
	scope_gens: std::sync::Mutex<HashMap<String, u64>>,
}

impl Default for MediaProxy {
	fn default() -> Self {
		Self {
			cache: Mutex::default(),
			failures: Mutex::default(),
			flights: Flights::default(),
			fetches: Arc::new(Semaphore::new(OFFICIAL_APP_REQUESTS_PER_HOST)),
			pumps: Mutex::default(),
			sessions: Sessions::default(),
			epoch: AtomicU64::default(),
			scope_gens: std::sync::Mutex::default(),
		}
	}
}

impl MediaProxy {
	async fn cached(&self, key: &str) -> Option<CachedMedia> {
		self.cache.lock().await.get(key)
	}

	async fn cached_for_token(
		&self,
		token: &OperationToken,
		key: &str,
	) -> Option<CachedMedia> {
		if !key.starts_with(&token.scope) {
			return None;
		}
		if !self.is_generation_current(token) {
			return None;
		}
		self.cached(key).await
	}

	fn epoch(&self) -> u64 {
		self.epoch.load(Ordering::Acquire)
	}

	fn scope_generation(&self, scope: &str) -> u64 {
		self.scope_gens
			.lock()
			.unwrap_or_else(std::sync::PoisonError::into_inner)
			.get(scope)
			.copied()
			.unwrap_or(0)
	}

	fn bump_scope_generation(&self, scope: &str) {
		let mut gens = self
			.scope_gens
			.lock()
			.unwrap_or_else(std::sync::PoisonError::into_inner);
		let entry = gens.entry(scope.to_owned()).or_insert(0);
		*entry = entry.wrapping_add(1);
	}

	pub(crate) fn capture_token(
		&self,
		profile_id: Option<String>,
	) -> OperationToken {
		let normalized = profile_id
			.as_deref()
			.map(str::trim)
			.filter(|id| !id.is_empty())
			.map(str::to_owned);
		let scope = scope_of(normalized.as_deref());
		let epoch = self.epoch();
		let scope_gen = self.scope_generation(&scope);
		OperationToken {
			epoch,
			scope,
			scope_gen,
			profile_id: normalized,
		}
	}

	pub(crate) fn is_generation_current(&self, token: &OperationToken) -> bool {
		self.epoch() == token.epoch
			&& self.scope_generation(&token.scope) == token.scope_gen
	}

	pub(crate) fn is_token_valid(
		&self,
		token: &OperationToken,
		current_profile_id: Option<&str>,
	) -> bool {
		self.is_generation_current(token)
			&& scope_of(current_profile_id) == token.scope
	}

	pub async fn forget_everything(&self) {
		self.epoch.fetch_add(1, Ordering::AcqRel);
		let pumps: Vec<_> = self.pumps.lock().await.drain().collect();
		for (id, (_scope, pump)) in pumps {
			pump.abort();
			unregister_stream(id);
		}
		self.sessions.clear();
		self.cache.lock().await.clear();
		self.failures.lock().await.clear();
		self.flights.clear().await;
	}

	/// Invalidates and removes one account's cached media, active streaming
	/// pumps, sessioned video readers, failures, and in-flight entries without
	/// disturbing any other account's cache.
	pub async fn forget_account(&self, profile_id: &str) {
		let clean = profile_id.trim();
		if clean.is_empty() {
			return;
		}
		let scope = scope_of(Some(clean));
		self.bump_scope_generation(&scope);
		let doomed_pumps: Vec<_> = {
			let mut pumps = self.pumps.lock().await;
			let ids: Vec<u64> = pumps
				.iter()
				.filter(|(_, (entry_scope, _))| entry_scope == &scope)
				.map(|(id, _)| *id)
				.collect();
			ids.into_iter()
				.filter_map(|id| pumps.remove(&id).map(|(_, h)| (id, h)))
				.collect()
		};
		for (id, pump) in doomed_pumps {
			pump.abort();
			unregister_stream(id);
		}
		self.sessions.clear_scope(&scope);
		self.cache.lock().await.clear_scope(&scope);
		self.failures.lock().await.clear_scope(&scope);
		self.flights.clear_scope(&scope).await;
	}

	async fn failure_of(
		&self,
		profile_id: Option<&str>,
		src: &str,
	) -> Option<MediaFailure> {
		let Target { url, .. } = decode_target(target_path_of(src)?)?;
		let key = cache_key(profile_id, &url);
		self.failures.lock().await.get(&key)
	}
}

pub(crate) async fn cached_media_bytes<R: Runtime>(
	app: &AppHandle<R>,
	url: &str,
	expected_profile_id: &str,
) -> Option<grindr::Bytes> {
	let active = app.state::<AppState>().active_profile_id()?;
	if active.trim() != expected_profile_id.trim() {
		return None;
	}
	let proxy = app.state::<MediaProxy>();
	let token = proxy.capture_token(Some(active));
	let key = cache_key(token.profile_id.as_deref(), url);
	proxy
		.cached_for_token(&token, &key)
		.await
		.map(|hit| hit.body)
}

pub(crate) async fn open_download_stream<R: Runtime>(
	app: &AppHandle<R>,
	url: &str,
	fetcher: MediaFetcher,
	range: Option<&str>,
) -> Result<(tokio::sync::OwnedSemaphorePermit, grindr::MediaStream), FetchError>
{
	let (permit, client) = upstream::admit(app).await?;
	let stream = client
		.stream_media(grindr::StreamRequest {
			url,
			range,
			fetcher,
		})
		.await
		.map_err(FetchError::Upstream)?;
	Ok((permit, stream))
}

#[tauri::command]
pub async fn media_failure(
	app: AppHandle,
	src: String,
) -> Option<MediaFailure> {
	let active = app.state::<AppState>().active_profile_id();
	app.state::<MediaProxy>()
		.failure_of(active.as_deref(), &src)
		.await
}

#[tauri::command]
pub async fn voice_message_audio<R: Runtime>(
	webview: Webview<R>,
	url: String,
) -> Result<tauri::ipc::Response, MediaFailure> {
	if webview.label() != crate::MAIN_WINDOW_LABEL {
		return Err(MediaFailure::refused(&url));
	}
	let bytes = read_media(
		webview.app_handle(),
		&url,
		MediaFetcher::MediaPlayer,
		MAX_VOICE_BYTES,
	)
	.await?;
	Ok(tauri::ipc::Response::new(bytes.to_vec()))
}

pub fn handle<R: Runtime>(
	context: UriSchemeContext<'_, R>,
	request: Request<Vec<u8>>,
	responder: UriSchemeResponder,
) {
	let app = context.app_handle().clone();
	let webview_label = context.webview_label().to_owned();

	tauri::async_runtime::spawn(async move {
		responder.respond(answer(&app, &webview_label, &request).await);
	});
}

async fn answer<R: Runtime>(
	app: &AppHandle<R>,
	webview_label: &str,
	request: &Request<Vec<u8>>,
) -> Response<Vec<u8>> {
	let is_head = request.method() == Method::HEAD;
	let mut response = if webview_label != crate::MAIN_WINDOW_LABEL {
		refused(StatusCode::FORBIDDEN)
	} else if is_head || request.method() == Method::GET {
		let range = request
			.headers()
			.get(header::RANGE)
			.and_then(|value| value.to_str().ok())
			.map(str::to_owned);
		serve(app, decode_target(request.uri().path()), range, is_head).await
	} else {
		refused(StatusCode::METHOD_NOT_ALLOWED)
	};
	response.headers_mut().insert(
		header::CONTENT_SECURITY_POLICY,
		HeaderValue::from_static("sandbox"),
	);
	response
}

async fn serve<R: Runtime>(
	app: &AppHandle<R>,
	target: Option<Target>,
	range: Option<String>,
	is_head: bool,
) -> Response<Vec<u8>> {
	let Some(Target { url, fetcher }) = target else {
		return refused(StatusCode::BAD_REQUEST);
	};
	let range = range.as_deref();
	let delivery = Delivery::pick(HOST, fetcher, range);
	serve_by(delivery, app, &url, fetcher, range, is_head).await
}

async fn serve_by<R: Runtime>(
	delivery: Delivery,
	app: &AppHandle<R>,
	url: &str,
	fetcher: MediaFetcher,
	range: Option<&str>,
	is_head: bool,
) -> Response<Vec<u8>> {
	match delivery {
		Delivery::Streamed if !is_head => {
			serve_streamed(app, url, fetcher, range).await
		}
		Delivery::Sessioned => {
			serve_sessioned(app, url, fetcher, range, is_head).await
		}
		Delivery::Streamed | Delivery::Buffered => {
			serve_buffered(app, url, fetcher, range, is_head).await
		}
	}
}

#[cfg(test)]
mod tests {
	use std::sync::OnceLock;

	use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};
	use tauri::Manager;

	use crate::state::AppState;

	use super::cache::cache_key;
	use super::*;

	const PHOTO: &str = "https://cdns.grindr.com/images/thumb/320x320/ff";

	fn image(url: &str) -> Option<Target> {
		Some(Target {
			url: url.to_owned(),
			fetcher: grindr::MediaFetcher::ImageLoader,
		})
	}

	pub(super) fn app_without_a_client() -> tauri::App<MockRuntime> {
		mock_builder()
			.manage(MediaProxy::default())
			.manage(AppState {
				client: OnceLock::new(),
			})
			.build(mock_context(noop_assets()))
			.expect("mock app")
	}

	pub(super) async fn cache(
		app: &tauri::App<MockRuntime>,
		url: &str,
		body: &'static [u8],
	) {
		app.state::<MediaProxy>().cache.lock().await.put(
			&cache_key(None, url),
			CachedMedia {
				content_type: Some("image/webp".to_owned()),
				body: grindr::Bytes::from_static(body),
			},
		);
	}

	pub(super) fn header_str(
		response: &Response<Vec<u8>>,
		name: impl header::AsHeaderName,
	) -> Option<&str> {
		response.headers().get(name).and_then(|v| v.to_str().ok())
	}

	const VIDEO_URL: &str =
		"https://d3.cloudfront.net/v.mp4?Expires=1&Signature=S";
	const TWO_HEADER_WAITS: Duration = Duration::from_secs(40);

	async fn assert_waits_out_a_retried_header_wait(delivery: Delivery) {
		let app = app_without_a_client();
		let slots = Arc::clone(&app.state::<MediaProxy>().fetches);
		let _taken = slots
			.acquire_many_owned(OFFICIAL_APP_REQUESTS_PER_HOST as u32)
			.await
			.unwrap();
		let started = tokio::time::Instant::now();
		let opening = serve_by(
			delivery,
			app.handle(),
			VIDEO_URL,
			grindr::MediaFetcher::MediaPlayer,
			None,
			false,
		);
		tokio::pin!(opening);

		let early = tokio::time::timeout(TWO_HEADER_WAITS, &mut opening).await;

		assert!(
			early.is_err(),
			"{delivery:?} gave up during the crate's retry"
		);
		assert_eq!(opening.await.status(), StatusCode::GATEWAY_TIMEOUT);
		assert!(started.elapsed() >= RETRIED_HEADERS_DEADLINE);
	}

	#[tokio::test(start_paused = true)]
	async fn a_desktop_video_stream_waits_out_a_retried_header_wait() {
		assert_waits_out_a_retried_header_wait(Delivery::Streamed).await;
	}

	#[tokio::test(start_paused = true)]
	async fn a_desktop_video_session_waits_out_a_retried_header_wait() {
		assert_waits_out_a_retried_header_wait(Delivery::Sessioned).await;
	}

	fn get(url: &str) -> Request<Vec<u8>> {
		use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};

		Request::builder()
			.uri(format!(
				"ogmedia://localhost/i{}",
				URL_SAFE_NO_PAD.encode(url)
			))
			.body(Vec::new())
			.unwrap()
	}

	#[tokio::test]
	async fn only_the_main_window_may_load_proxied_media() {
		let app = app_without_a_client();
		cache(&app, PHOTO, b"webpbytes").await;

		let main =
			answer(app.handle(), crate::MAIN_WINDOW_LABEL, &get(PHOTO)).await;
		let sign_in = answer(app.handle(), "google-oauth", &get(PHOTO)).await;

		assert_eq!(main.status(), StatusCode::OK);
		assert_eq!(main.body().as_slice(), b"webpbytes");
		assert_eq!(sign_in.status(), StatusCode::FORBIDDEN);
		assert!(sign_in.body().is_empty());
	}

	#[tokio::test]
	async fn proxied_media_opened_as_a_page_runs_no_script() {
		let app = app_without_a_client();
		cache(&app, PHOTO, b"<script>").await;

		for label in [crate::MAIN_WINDOW_LABEL, "google-oauth"] {
			let response = answer(app.handle(), label, &get(PHOTO)).await;
			assert_eq!(
				header_str(&response, header::CONTENT_SECURITY_POLICY),
				Some("sandbox"),
				"{label}"
			);
		}
	}

	#[tokio::test]
	async fn a_cached_url_is_served_without_reaching_the_client() {
		let app = app_without_a_client();
		cache(&app, PHOTO, b"webpbytes").await;

		let response = serve(app.handle(), image(PHOTO), None, false).await;

		assert_eq!(response.status(), StatusCode::OK);
		assert_eq!(response.body().as_slice(), b"webpbytes");
		assert_eq!(
			response.headers().get(header::CONTENT_TYPE).unwrap(),
			"image/webp"
		);
		assert_eq!(
			response.headers().get(header::CACHE_CONTROL).unwrap(),
			"private, max-age=604800, immutable"
		);
	}

	#[tokio::test]
	async fn a_signed_body_is_never_left_in_the_webview_store() {
		let signed = "https://d3.cloudfront.net/a.jpg?Expires=1&Signature=OLD";
		let app = app_without_a_client();
		cache(&app, signed, b"jpegbytes").await;

		let response = serve(app.handle(), image(signed), None, false).await;

		assert_eq!(response.status(), StatusCode::OK);
		assert_eq!(
			response.headers().get(header::CACHE_CONTROL).unwrap(),
			"no-store"
		);
	}

	#[tokio::test]
	async fn a_rotated_signature_hits_what_the_previous_one_stored() {
		let app = app_without_a_client();
		cache(
			&app,
			"https://d3.cloudfront.net/a.jpg?Expires=1&Signature=OLD",
			b"jpegbytes",
		)
		.await;

		let response = serve(
			app.handle(),
			image("https://d3.cloudfront.net/a.jpg?Expires=2&Signature=NEW"),
			None,
			false,
		)
		.await;

		assert_eq!(response.status(), StatusCode::OK);
		assert_eq!(response.body().as_slice(), b"jpegbytes");
	}

	#[tokio::test]
	async fn a_request_arriving_before_the_client_exists_is_refused() {
		let app = app_without_a_client();

		let response = serve(app.handle(), image(PHOTO), None, false).await;

		assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
		assert!(response.body().is_empty());
	}

	#[tokio::test]
	async fn a_ranged_request_is_sliced_out_of_the_cached_body() {
		let app = app_without_a_client();
		cache(&app, PHOTO, b"whole").await;

		let response = serve(
			app.handle(),
			image(PHOTO),
			Some("bytes=0-1".to_owned()),
			false,
		)
		.await;

		assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT);
		assert_eq!(response.body().as_slice(), b"wh");
		assert_eq!(
			response.headers().get(header::CONTENT_RANGE).unwrap(),
			"bytes 0-1/5"
		);
	}

	#[tokio::test]
	async fn a_seek_into_the_cached_body_needs_no_network() {
		let app = app_without_a_client();
		cache(&app, PHOTO, b"whole").await;

		let response = serve(
			app.handle(),
			image(PHOTO),
			Some("bytes=2-".to_owned()),
			false,
		)
		.await;

		assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT);
		assert_eq!(response.body().as_slice(), b"ole");
		assert_eq!(
			response.headers().get(header::CONTENT_RANGE).unwrap(),
			"bytes 2-4/5"
		);
	}

	#[tokio::test]
	async fn an_uncached_ranged_request_still_needs_the_client() {
		let app = app_without_a_client();

		let response = serve(
			app.handle(),
			image(PHOTO),
			Some("bytes=0-1".to_owned()),
			false,
		)
		.await;

		assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
	}

	#[tokio::test]
	async fn forgetting_everything_leaves_no_trace_of_what_was_fetched() {
		let app = app_without_a_client();
		let proxy = app.state::<MediaProxy>();
		cache(&app, PHOTO, b"webpbytes").await;
		proxy
			.failures
			.lock()
			.await
			.record(PHOTO, MediaFailure::of_status(502, PHOTO));
		drop(proxy.flights.acquire(PHOTO).await);

		proxy.forget_everything().await;

		assert!(proxy.cache.lock().await.get(PHOTO).is_none());
		assert!(proxy.failures.lock().await.is_empty());
		assert!(proxy.flights.is_empty().await);
	}

	fn ogmedia_src(url: &str) -> String {
		use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
		format!("http://ogmedia.localhost/i{}", URL_SAFE_NO_PAD.encode(url))
	}

	fn upstream(status: u16) -> grindr::MediaResponse {
		grindr::MediaResponse {
			status,
			content_type: Some("image/jpeg".to_owned()),
			content_range: None,
			accept_ranges: None,
			body: grindr::Bytes::from_static(b"jpegbytes"),
		}
	}

	#[tokio::test]
	async fn a_refused_signature_is_remembered_for_its_renewal_until_a_load_succeeds(
	) {
		let old = "https://d3.cloudfront.net/a.jpg?Expires=1&Signature=OLD";
		let renewed = "https://d3.cloudfront.net/a.jpg?Expires=2&Signature=NEW";
		let app = app_without_a_client();
		let proxy = app.state::<MediaProxy>();

		buffered::settle(
			&proxy,
			&cache_key(None, old),
			old,
			upstream(403),
			None,
			false,
			&proxy.capture_token(None),
		)
		.await;
		let failure = proxy.failure_of(None, &ogmedia_src(renewed)).await;
		buffered::settle(
			&proxy,
			&cache_key(None, renewed),
			renewed,
			upstream(200),
			None,
			false,
			&proxy.capture_token(None),
		)
		.await;

		assert_eq!(failure.and_then(|failure| failure.status), Some(403));
		assert!(proxy
			.failure_of(None, &ogmedia_src(renewed))
			.await
			.is_none());
	}

	#[tokio::test]
	async fn a_refused_image_leaves_its_failure_for_the_page_to_read() {
		let app = app_without_a_client();
		let src = format!("{}?retry=1", ogmedia_src(PHOTO));

		serve(app.handle(), image(PHOTO), None, false).await;
		let failure = app.state::<MediaProxy>().failure_of(None, &src).await;

		assert_eq!(
			failure.map(|failure| (failure.kind, failure.host)),
			Some((
				failures::FailureKind::NotReady,
				"cdns.grindr.com".to_owned()
			))
		);
	}

	#[tokio::test]
	async fn account_b_and_anon_cannot_read_account_a_cached_media() {
		let app = app_without_a_client();
		let proxy = app.state::<MediaProxy>();
		let key_a = cache_key(Some("101"), PHOTO);
		let key_b = cache_key(Some("202"), PHOTO);
		let key_anon = cache_key(None, PHOTO);
		proxy.cache.lock().await.put(
			&key_a,
			CachedMedia {
				content_type: Some("image/webp".to_owned()),
				body: grindr::Bytes::from_static(b"account-a-bytes"),
			},
		);

		assert!(proxy.cached(&key_a).await.is_some());
		assert!(proxy.cached(&key_b).await.is_none());
		assert!(proxy.cached(&key_anon).await.is_none());

		let token_b = proxy.capture_token(Some("202".to_owned()));
		let token_anon = proxy.capture_token(None);
		assert!(proxy.cached_for_token(&token_b, &key_a).await.is_none());
		assert!(proxy.cached_for_token(&token_anon, &key_a).await.is_none());
	}

	#[tokio::test]
	async fn forget_account_invalidates_only_target_scope() {
		let app = app_without_a_client();
		let proxy = app.state::<MediaProxy>();
		let token_a = proxy.capture_token(Some("101".to_owned()));
		let token_b = proxy.capture_token(Some("202".to_owned()));
		let key_a = cache_key(Some("101"), PHOTO);
		let key_b = cache_key(Some("202"), PHOTO);
		{
			let mut cache = proxy.cache.lock().await;
			cache.put(
				&key_a,
				CachedMedia {
					content_type: None,
					body: grindr::Bytes::from_static(b"a"),
				},
			);
			cache.put(
				&key_b,
				CachedMedia {
					content_type: None,
					body: grindr::Bytes::from_static(b"b"),
				},
			);
		}
		proxy
			.failures
			.lock()
			.await
			.record(&key_a, MediaFailure::of_status(403, PHOTO));
		proxy
			.failures
			.lock()
			.await
			.record(&key_b, MediaFailure::of_status(403, PHOTO));

		proxy.forget_account("101").await;

		assert!(!proxy.is_generation_current(&token_a));
		assert!(proxy.is_generation_current(&token_b));
		assert!(proxy.cached(&key_a).await.is_none());
		assert!(proxy.cached(&key_b).await.is_some());
		assert!(proxy
			.failure_of(Some("101"), &ogmedia_src(PHOTO))
			.await
			.is_none());
		assert!(proxy
			.failure_of(Some("202"), &ogmedia_src(PHOTO))
			.await
			.is_some());
	}

	#[tokio::test]
	async fn an_undecodable_target_is_refused_before_anything_else() {
		let app = app_without_a_client();

		let response = serve(app.handle(), None, None, false).await;

		assert_eq!(response.status(), StatusCode::BAD_REQUEST);
	}

	const VIDEO: MediaFetcher = MediaFetcher::MediaPlayer;
	const IMAGE: MediaFetcher = MediaFetcher::ImageLoader;

	#[test]
	fn android_streams_every_video_and_every_seek() {
		let host = Host::AndroidWebView;

		assert_eq!(Delivery::pick(host, VIDEO, None), Delivery::Streamed);
		assert_eq!(
			Delivery::pick(host, IMAGE, Some("bytes=0-")),
			Delivery::Streamed
		);
		assert_eq!(Delivery::pick(host, IMAGE, None), Delivery::Buffered);
	}

	#[test]
	fn a_wkwebview_video_read_small_enough_to_answer_whole_uses_a_session() {
		let host = Host::WkWebView;

		assert_eq!(
			Delivery::pick(host, VIDEO, Some("bytes=65536-131071")),
			Delivery::Sessioned
		);
		assert_eq!(
			Delivery::pick(host, VIDEO, Some("bytes=0-")),
			Delivery::Streamed
		);
		assert_eq!(Delivery::pick(host, VIDEO, None), Delivery::Streamed);
		assert_eq!(
			Delivery::pick(host, IMAGE, Some("bytes=0-")),
			Delivery::Buffered
		);
	}

	#[test]
	fn a_webview_taking_whole_bodies_reads_every_video_through_a_session() {
		let host = Host::WholeBodies;

		for range in [None, Some("bytes=0-"), Some("bytes=10-20")] {
			assert_eq!(Delivery::pick(host, VIDEO, range), Delivery::Sessioned);
		}
		assert_eq!(Delivery::pick(host, IMAGE, None), Delivery::Buffered);
	}
}
