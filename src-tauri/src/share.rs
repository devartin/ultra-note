//! Files in and out of the phone app (docs/design/IPHONE.md N6, N7).
//!
//! A phone has no "save as" dialog a command could write behind, and its file picker hands over a copy. So:
//! * **Out**: `phone_export_grant` issues a write grant for a file in a private temporary folder, the ordinary export
//!   or backup command writes there, and `phone_share` offers the finished file to the share sheet. The [`Outbox`]
//!   remembers which grant belongs to which file, because grants are single use and gone by then.
//! * **In**: picked files are copies in the app's own folders. The outbox tracks those too, so they can be removed.
//!   A backup opened from AirDrop or Files is found in the app's `Documents/Inbox` ([`take_incoming`]).
//!
//! Everything here is plaintext the person asked for, outside the encrypted workspace: it is deleted when the share
//! sheet closes, when the workspace locks and when the app starts.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use parking_lot::Mutex;

use crate::error::{ApiError, ApiResult};

/// The extension of a backup file, the only kind other apps can open Ultranote with.
pub const BACKUP_EXTENSION: &str = "empbackup";

/// Files the app must clean up after, by the id of the grant they were issued with.
#[derive(Default)]
pub struct Outbox {
    files: Mutex<HashMap<String, PathBuf>>,
}

impl Outbox {
    /// A path named `name` in a new private folder under `root`.
    pub fn prepare(root: &Path, name: &str) -> ApiResult<PathBuf> {
        let mut id = [0u8; 8];
        getrandom::getrandom(&mut id).map_err(|_| ApiError::internal("rng"))?;
        let dir = root.join(hex::encode(id));
        emp_store::vault::create_private_dir(&dir)?;
        Ok(dir.join(name))
    }

    /// Remembers that `path` belongs to `grant_id`.
    pub fn track(&self, grant_id: &str, path: PathBuf) {
        self.files.lock().insert(grant_id.to_owned(), path);
    }

    /// Hands over the finished file of `grant_id`; the caller deletes it ([`remove`]).
    pub fn take(&self, grant_id: &str) -> ApiResult<PathBuf> {
        let path = self
            .files
            .lock()
            .remove(grant_id)
            .ok_or_else(|| ApiError::invalid("grantId", "this file is no longer there"))?;
        if path.is_file() {
            Ok(path)
        } else {
            Err(ApiError::invalid("grantId", "nothing was exported yet"))
        }
    }

    /// Deletes every tracked file (on lock). A file being shared is not tracked any more, so a phone that locks during
    /// a long AirDrop does not cut it off.
    pub fn clear(&self) {
        for (_, path) in self.files.lock().drain() {
            remove(&path);
        }
    }
}

/// Deletes a file and the private folder [`Outbox::prepare`] made for it.
pub fn remove(path: &Path) {
    if let Err(e) = std::fs::remove_file(path)
        && e.kind() != std::io::ErrorKind::NotFound
    {
        tracing::warn!(kind = ?e.kind(), "a temporary file was not removed");
    }
    // Never the folder a picked file came in, only one made for this file: 16 hex digits.
    let ours = |d: &&Path| {
        d.file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.len() == 16 && n.bytes().all(|b| b.is_ascii_hexdigit()))
    };
    if let Some(dir) = path.parent().filter(ours) {
        let _ = std::fs::remove_dir(dir);
    }
}

/// Backups other apps handed over: moves every backup file in `inbox` to a private folder under `root`, oldest first,
/// and empties the inbox. A missing inbox means nothing came.
#[must_use]
pub fn take_incoming(inbox: &Path, root: &Path) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(inbox) else {
        return Vec::new();
    };
    let mut files: Vec<(std::time::SystemTime, PathBuf)> = entries
        .flatten()
        .filter_map(|e| {
            // Not `metadata`: never follow a link out of the inbox.
            let meta = e.path().symlink_metadata().ok()?;
            meta.is_file().then(|| {
                let at = meta.modified().unwrap_or(std::time::UNIX_EPOCH);
                (at, e.path())
            })
        })
        .collect();
    files.sort();
    let mut out = Vec::new();
    for (_, from) in files {
        let is_backup = from
            .extension()
            .is_some_and(|x| x.eq_ignore_ascii_case(BACKUP_EXTENSION));
        let moved = is_backup
            .then(|| from.file_name().and_then(|n| n.to_str()))
            .flatten()
            .and_then(|name| Outbox::prepare(root, name).ok())
            .filter(|to| std::fs::rename(&from, to).is_ok());
        match moved {
            Some(to) => out.push(to),
            None => remove(&from),
        }
    }
    out
}

/// Whether a picked file has one of the extensions that were asked for (`*`, or no list, takes anything).
#[must_use]
pub fn extension_ok(path: &Path, extensions: &[&str]) -> bool {
    extensions.is_empty()
        || extensions.contains(&"*")
        || path
            .extension()
            .and_then(|x| x.to_str())
            .is_some_and(|x| extensions.iter().any(|e| e.eq_ignore_ascii_case(x)))
}

#[cfg(mobile)]
pub use phone::{announce_incoming, offer, pick, start, temp_root, ui_ready};

/// The iOS side.
#[cfg(mobile)]
mod phone {
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicBool, Ordering};

    use tauri::{AppHandle, Manager};
    use tauri_plugin_dialog::{DialogExt, PickerMode};

    use super::{extension_ok, remove, take_incoming};
    use crate::error::{ApiError, ApiResult, ErrorCode};
    use crate::events;
    use crate::grants::{self, FileGrant, GrantMode, GrantPurpose};
    use crate::platform::ios;
    use crate::state::AppState;

    /// The page can take a `phone:open-backup` event. Until then a file that arrived with the launch waits.
    static UI_READY: AtomicBool = AtomicBool::new(false);

    /// The private folder for files on their way in or out, inside the app's own temporary folder.
    pub fn temp_root() -> PathBuf {
        std::env::temp_dir().join("ultranote-files")
    }

    /// Start-up: removes what an earlier run left behind (iOS may have ended it mid-way), including the copies the
    /// document picker made (`tmp/<bundle id>-Inbox`).
    pub fn start() {
        let _ = std::fs::remove_dir_all(temp_root());
        let Ok(entries) = std::fs::read_dir(std::env::temp_dir()) else {
            return;
        };
        for e in entries.flatten() {
            if e.file_name().to_string_lossy().ends_with("-Inbox") {
                let _ = std::fs::remove_dir_all(e.path());
            }
        }
    }

    /// The page listens now (`app_ready`): announce what came in meanwhile.
    pub fn ui_ready(app: &AppHandle) {
        UI_READY.store(true, Ordering::SeqCst);
        let app = app.clone();
        tauri::async_runtime::spawn_blocking(move || announce_incoming(&app));
    }

    /// Tells the page about a backup opened from AirDrop, Files or Mail (`phone:open-backup`). Looking in the inbox,
    /// rather than at the URL iOS sends, also finds the file that launched the app: tao only reports URLs that arrive
    /// while it runs.
    pub fn announce_incoming(app: &AppHandle) {
        if !UI_READY.load(Ordering::SeqCst) {
            return;
        }
        let Ok(documents) = app.path().document_dir() else {
            return;
        };
        let state = app.state::<AppState>();
        // Restoring brings in one workspace at a time: the newest file counts.
        let mut files = take_incoming(&documents.join("Inbox"), &temp_root());
        let Some(newest) = files.pop() else {
            return;
        };
        files.iter().for_each(|f| remove(f));
        match read_grant(&state, newest, GrantPurpose::Restore) {
            Ok(grant) => state.events.emit(events::PHONE_OPEN_BACKUP, grant),
            Err(e) => tracing::warn!(code = e.code.as_str(), "an opened backup was not usable"),
        }
    }

    fn read_grant(state: &AppState, path: PathBuf, purpose: GrantPurpose) -> ApiResult<FileGrant> {
        let path = grants::canonicalize_for(&path, GrantMode::Read)?;
        let grant = state.grants.issue(path.clone(), purpose, GrantMode::Read)?;
        state.outbox.track(&grant.grant_id, path);
        Ok(grant)
    }

    /// `file_pick` on a phone: the photo picker for images, the document picker otherwise. Blocking.
    ///
    /// The picker is not told the extensions: the dialog plugin tries each one as a MIME type first, which greys out
    /// types iOS does not know, `.empbackup` among them. What comes back is checked instead.
    pub fn pick(
        app: &AppHandle,
        purpose: GrantPurpose,
        extensions: &[&str],
        multiple: bool,
    ) -> ApiResult<Vec<FileGrant>> {
        let mut dialog = app.dialog().file();
        let images = purpose == GrantPurpose::Image;
        if images {
            dialog = dialog.set_picker_mode(PickerMode::Image);
        }
        let picked = if multiple {
            dialog.blocking_pick_files().unwrap_or_default()
        } else {
            dialog.blocking_pick_file().into_iter().collect()
        };
        let state = app.state::<AppState>();
        let mut out = Vec::with_capacity(picked.len());
        let mut refused = false;
        for path in picked.into_iter().filter_map(|p| p.into_path().ok()) {
            // The photo picker only returns images, some of them (HEIC) with extensions nobody listed.
            if path.is_file() && (images || extension_ok(&path, extensions)) {
                out.push(read_grant(&state, path, purpose)?);
            } else {
                refused = true;
                remove(&path);
            }
        }
        if out.is_empty() && refused {
            return Err(ApiError::invalid(
                "filters",
                "Ultranote can’t open that kind of file here",
            ));
        }
        Ok(out)
    }

    /// Opens the share sheet for `files` and waits until it closes; `true` when something was done with them. With
    /// `delete` they are removed then.
    pub async fn offer(app: &AppHandle, files: Vec<PathBuf>, delete: bool) -> ApiResult<bool> {
        let (tx, rx) = tokio::sync::oneshot::channel();
        let shown = files.clone();
        app.run_on_main_thread(move || {
            let opened = ios::share_files(&shown, move |done| {
                let _ = tx.send(done);
            });
            if let Err(e) = opened {
                tracing::warn!(error = %e, "the share sheet did not open");
            }
        })?;
        // An error means that the sheet never opened (the sender was dropped).
        let result = rx.await;
        if delete {
            files.iter().for_each(|f| remove(f));
        }
        result.map_err(|_| ApiError::new(ErrorCode::Io, "Couldn’t open the share sheet"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_finished_export_is_handed_over_once() {
        let root = tempfile::tempdir().unwrap();
        let outbox = Outbox::default();
        let path = Outbox::prepare(root.path(), "Notes.zip").unwrap();
        outbox.track("g1", path.clone());
        // Not written yet: nothing to share, and the grant is spent.
        assert!(outbox.take("g1").is_err());
        outbox.track("g1", path.clone());
        std::fs::write(&path, b"zip").unwrap();
        assert_eq!(outbox.take("g1").unwrap(), path);
        assert!(outbox.take("g1").is_err());
        remove(&path);
        assert!(!path.parent().unwrap().exists());
        assert!(root.path().exists());
        remove(&path);
        // A picked file's own folder is left alone, even when it was the last one in it.
        let picked = root.path().join("app-Inbox/photo.jpg");
        std::fs::create_dir(picked.parent().unwrap()).unwrap();
        std::fs::write(&picked, b"jpg").unwrap();
        remove(&picked);
        assert!(!picked.exists() && picked.parent().unwrap().exists());
    }

    #[cfg(unix)]
    #[test]
    fn exports_go_to_folders_only_the_app_can_read() {
        use std::os::unix::fs::PermissionsExt;
        let root = tempfile::tempdir().unwrap();
        let a = Outbox::prepare(root.path(), "a.txt").unwrap();
        let b = Outbox::prepare(root.path(), "a.txt").unwrap();
        assert_ne!(a, b);
        let mode = std::fs::metadata(a.parent().unwrap()).unwrap();
        assert_eq!(mode.permissions().mode() & 0o777, 0o700);
    }

    #[test]
    fn a_lock_removes_what_was_not_shared() {
        let root = tempfile::tempdir().unwrap();
        let outbox = Outbox::default();
        let (a, b) = (
            Outbox::prepare(root.path(), "a.csv").unwrap(),
            Outbox::prepare(root.path(), "b.csv").unwrap(),
        );
        std::fs::write(&a, b"a").unwrap();
        std::fs::write(&b, b"b").unwrap();
        outbox.track("a", a.clone());
        outbox.track("b", b.clone());
        let sharing = outbox.take("b").unwrap();
        outbox.clear();
        assert!(!a.exists());
        assert!(sharing.exists());
        assert!(outbox.take("a").is_err());
    }

    #[test]
    fn only_backups_come_in_and_the_inbox_is_emptied() {
        let dir = tempfile::tempdir().unwrap();
        let (inbox, root) = (dir.path().join("Inbox"), dir.path().join("files"));
        assert!(take_incoming(&inbox, &root).is_empty());
        std::fs::create_dir_all(inbox.join("folder")).unwrap();
        std::fs::write(inbox.join("Work.EMPBACKUP"), b"1").unwrap();
        std::fs::write(inbox.join("notes.txt"), b"2").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink("/etc/hosts", inbox.join("link.empbackup")).unwrap();
        let got = take_incoming(&inbox, &root);
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].file_name().unwrap(), "Work.EMPBACKUP");
        assert!(got[0].starts_with(&root));
        assert_eq!(std::fs::read(&got[0]).unwrap(), b"1");
        assert!(!inbox.join("notes.txt").exists());
        assert!(inbox.join("folder").exists());
        assert!(take_incoming(&inbox, &root).is_empty());
    }

    #[test]
    fn picked_files_are_checked_by_extension() {
        let ok = |name: &str, list: &[&str]| extension_ok(Path::new(name), list);
        assert!(ok("a.CSV", &["csv", "tsv"]));
        assert!(!ok("a.pdf", &["csv", "tsv"]));
        assert!(!ok("csv", &["csv"]));
        assert!(ok("a.pdf", &["csv", "*"]));
        assert!(ok("anything", &[]));
    }
}
