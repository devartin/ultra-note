//! Other workspaces (vault directories) on this computer, described without opening them.
//!
//! Restoring a backup never overwrites: it creates a new vault directory and the app switches to it (§9.21). The
//! workspace that was open before stays on disk, so Settings lists every vault directory and can switch back. Only
//! plaintext metadata is read (whether it is encrypted, its creation day, file times): no keys, no workspace names.

use std::path::Path;

use serde::Serialize;

use crate::vault::{VaultPaths, meta_get_str};
use crate::{Result, Store};

/// Prefix of the directory a restored backup goes to (`restored-<unix ms>`).
pub const RESTORED_PREFIX: &str = "restored-";

/// One vault directory under `<data>/vaults/`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultDirInfo {
    /// Directory name under `vaults/`.
    pub dir: String,
    /// Encryption is on (from the plaintext `vault_meta` flag; a hint, proven only on unlock).
    pub encrypted: bool,
    /// `YYYY-MM-DD` the vault was first created (kept by a restore, which copies the database).
    pub created_day: Option<String>,
    /// When it was restored from a backup (unix ms), for `restored-*` directories.
    pub restored_at: Option<i64>,
    /// Last change to its database files (unix ms).
    pub modified_at: Option<i64>,
}

/// Describes the vault in `dir` from its plaintext metadata. Fails when `dir` holds no vault database.
pub fn describe(dir: &Path) -> Result<VaultDirInfo> {
    let paths = VaultPaths::new(dir);
    let db = paths.db();
    if !Store::exists(dir) {
        return Err(crate::StoreError::NotFound("vault"));
    }
    let name = dir
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or_default()
        .to_owned();
    let (encrypted, created_day) = {
        let c = crate::db::conn::open_ro(&db)?;
        let encrypted = meta_get_str(&c, "encryption")?.as_deref() == Some("on");
        let created = meta_get_str(&c, "created_day")?.filter(|d| d.len() == 10);
        (encrypted, created)
    };
    let restored_at = name
        .strip_prefix(RESTORED_PREFIX)
        .and_then(|ms| ms.parse::<i64>().ok());
    let mtime = |p: &Path| {
        std::fs::metadata(p)
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .and_then(|d| i64::try_from(d.as_millis()).ok())
    };
    let mut wal = db.clone().into_os_string();
    wal.push("-wal");
    let modified_at = [mtime(&db), mtime(Path::new(&wal))]
        .into_iter()
        .flatten()
        .max();
    Ok(VaultDirInfo {
        dir: name,
        encrypted,
        created_day,
        restored_at,
        modified_at,
    })
}
