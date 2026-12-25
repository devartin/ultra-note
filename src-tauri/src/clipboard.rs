//! Secret-aware clipboard (SPEC §9.23 "Clipboard").
//!
//! Secrets, recovery words and passphrases are copied from Rust (`clipboard_copy_secret`): the page may not touch the
//! clipboard without a click, so it could not clear it later. EMP remembers what it copied (the clipboard's change count
//! on macOS, elsewhere the SHA-256 of the text) and clears the clipboard after the configured delay (default 30 s), on
//! lock and on quit, if it still holds that value. On macOS the copy carries `org.nspasteboard.ConcealedType`, so
//! clipboard managers skip it.
//!
//! The phone build leaves the plugin out: looking at the clipboard there makes iOS ask the person for permission to
//! paste. The page copies there by itself.

#[cfg(desktop)]
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use parking_lot::Mutex;
use sha2::{Digest, Sha256};
use tauri::AppHandle;
#[cfg(desktop)]
use tauri_plugin_clipboard_manager::ClipboardExt;
#[cfg(desktop)]
use zeroize::Zeroizing;

#[cfg(desktop)]
use crate::error::{ApiError, ApiResult};

/// Default delay before an EMP secret is cleared from the clipboard.
pub const DEFAULT_CLEAR_AFTER: Duration = Duration::from_secs(30);

fn digest(text: &str) -> [u8; 32] {
    Sha256::digest(text.as_bytes()).into()
}

/// How EMP recognises its own secret on the clipboard.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Copied {
    /// SHA-256 of the text.
    #[cfg_attr(target_os = "macos", allow(dead_code))]
    Text([u8; 32]),
    /// The clipboard's change count right after copying (macOS).
    #[cfg(target_os = "macos")]
    Count(isize),
}

/// Tracks the secret EMP last placed on the clipboard (never the text itself).
#[derive(Default)]
pub struct ClipboardGuard {
    current: Mutex<Option<Copied>>,
    /// Counts copies, so the timer of an earlier copy leaves a later one alone.
    #[cfg(desktop)]
    copies: AtomicU64,
}

impl ClipboardGuard {
    /// Remembers `text` as the EMP secret on the clipboard.
    pub fn remember(&self, text: &str) {
        *self.current.lock() = Some(Copied::Text(digest(text)));
    }

    /// `true` if `clipboard_text` is the secret EMP copied.
    #[must_use]
    pub fn holds(&self, clipboard_text: &str) -> bool {
        *self.current.lock() == Some(Copied::Text(digest(clipboard_text)))
    }

    /// Forgets the remembered secret.
    pub fn forget(&self) {
        *self.current.lock() = None;
    }

    #[cfg(target_os = "macos")]
    fn write(&self, _app: &AppHandle, text: &str) -> bool {
        let count = crate::platform::copy_concealed(text);
        *self.current.lock() = count.map(Copied::Count);
        count.is_some()
    }

    #[cfg(all(desktop, not(target_os = "macos")))]
    fn write(&self, app: &AppHandle, text: &str) -> bool {
        let ok = app.clipboard().write_text(text).is_ok();
        if ok {
            self.remember(text);
        }
        ok
    }

    /// Copies a secret and schedules its removal after `clear_after`.
    #[cfg(desktop)]
    pub fn copy_secret(
        &self,
        app: &AppHandle,
        text: Zeroizing<String>,
        clear_after: Duration,
    ) -> ApiResult<()> {
        if !self.write(app, &text) {
            return Err(ApiError::internal("clipboard write"));
        }
        drop(text);
        let copy = self.copies.fetch_add(1, Ordering::SeqCst) + 1;
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(clear_after).await;
            let _ = tauri::async_runtime::spawn_blocking(move || {
                let state = tauri::Manager::state::<crate::state::AppState>(&app);
                if state.clipboard.copies.load(Ordering::SeqCst) == copy {
                    state.clipboard.clear_if_ours(&app);
                }
            })
            .await;
        });
        Ok(())
    }

    /// Nothing is ever copied from Rust on a phone (see the module docs).
    #[cfg(mobile)]
    pub fn clear_if_ours(&self, _app: &AppHandle) -> bool {
        false
    }

    /// Clears the clipboard if it still holds the EMP secret. Returns whether it was cleared.
    #[cfg(desktop)]
    pub fn clear_if_ours(&self, app: &AppHandle) -> bool {
        let Some(copied) = self.current.lock().take() else {
            return false;
        };
        let cleared = match copied {
            #[cfg(target_os = "macos")]
            Copied::Count(n) => crate::platform::clear_copied(n),
            Copied::Text(hash) => app.clipboard().read_text().is_ok_and(|t| {
                let t = Zeroizing::new(t);
                digest(&t) == hash && app.clipboard().clear().is_ok()
            }),
        };
        if cleared {
            crate::events::Events::new(app.clone()).clipboard_cleared();
        }
        cleared
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_by_hash() {
        let g = ClipboardGuard::default();
        assert!(!g.holds("abc"));
        g.remember("correct horse");
        assert!(g.holds("correct horse"));
        assert!(!g.holds("something else"));
        g.forget();
        assert!(!g.holds("correct horse"));
    }
}
