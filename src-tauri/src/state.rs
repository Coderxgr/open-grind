use std::sync::OnceLock;

use crate::error::AppError;

static SHARED: OnceLock<grindr::GrindrClient> = OnceLock::new();

pub struct AppState {
	pub client: OnceLock<grindr::GrindrClient>,
}

impl AppState {
	pub fn client(&self) -> Result<&grindr::GrindrClient, AppError> {
		self.client.get().ok_or(AppError::NotInitialized)
	}

	/// Returns the trusted authenticated account ID from the active native
	/// session, never from untrusted frontend parameters.
	pub fn active_profile_id(&self) -> Option<String> {
		self.client
			.get()?
			.session_receiver()
			.borrow()
			.as_ref()?
			.credentials
			.profile_id
			.as_deref()
			.map(str::trim)
			.filter(|id| !id.is_empty())
			.map(str::to_owned)
	}
}

#[cfg(any(target_os = "android", target_os = "ios"))]
pub fn shared() -> Option<grindr::GrindrClient> {
	SHARED.get().cloned()
}

pub fn share(
	build: impl FnOnce() -> grindr::GrindrClient,
) -> grindr::GrindrClient {
	SHARED.get_or_init(build).clone()
}
