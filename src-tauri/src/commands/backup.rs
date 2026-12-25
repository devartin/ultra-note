//! Backup and snapshot commands (SPEC §11.3 "Backup, import, export", §9.21). Import and export commands are the
//! domain team's (`commands::import`, `commands::export`).

use emp_crypto::{ExposeSecret, KdfParams, SecretString};
use emp_store::backup::restore::{RestoreCredentials, restore_backup};
use emp_store::backup::snapshot::SnapshotInfo;
use emp_store::backup::vaults::{RESTORED_PREFIX, VaultDirInfo};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State, Webview};
#[cfg(desktop)]
use tauri_plugin_dialog::DialogExt;
#[cfg(desktop)]
use tauri_plugin_opener::OpenerExt;

use super::vault::JobOnlyReq;
use super::{Empty, job_sink};
#[cfg(desktop)]
use crate::error::ErrorCode;
use crate::error::{ApiError, ApiResult};
#[cfg(desktop)]
use crate::events::MAIN_WINDOW;
use crate::grants::{self, FileGrant, GrantMode, GrantPurpose};
use crate::jobs::JobRef;
use crate::state::{AppState, blocking};
use crate::validate;

/// Argon2id parameters of backup password containers (Standard profile, §9.21).
pub const BACKUP_KDF: KdfParams = KdfParams::STANDARD;

/// `backup_create` request.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BackupCreateReq {
    grant_id: String,
    #[serde(default)]
    password: Option<SecretString>,
    on_event: tauri::ipc::JavaScriptChannelId,
}

/// Backup passwords (a backup file's, automatic backups') follow the workspace password rule.
pub const BACKUP_PASSWORD_MIN_CHARS: usize = 10;

/// `backup_create({ grantId, password?, onEvent })` (job) ⇒ `{ bytes }`: a `.empbackup` at a save grant
/// (`file_save_grant({ purpose: 'backup' })`). Unencrypted vaults require a backup password (at least 10
/// characters, like the workspace password and the automatic backups' password).
#[tauri::command]
pub async fn backup_create(
    webview: Webview,
    state: State<'_, AppState>,
    req: BackupCreateReq,
) -> ApiResult<JobRef> {
    validate::grant_id("grantId", &req.grant_id)?;
    let password = req.password.filter(|p| !p.expose_secret().is_empty());
    if let Some(p) = &password {
        validate::password("password", p.expose_secret())?;
        if p.expose_secret().chars().count() < BACKUP_PASSWORD_MIN_CHARS {
            return Err(ApiError::invalid(
                "password",
                "Backup passwords need at least 10 characters",
            ));
        }
    }
    let store = state.session()?;
    if password.is_none() && !store.is_encrypted()? {
        return Err(ApiError::invalid(
            "password",
            "Backups of an unencrypted workspace need a backup password",
        ));
    }
    let target = state
        .grants
        .take(&req.grant_id, GrantPurpose::Backup, GrantMode::Write)?;
    let sink = job_sink(&webview, &req.on_event);
    let now = store.now();
    Ok(state
        .jobs
        .spawn("backup_create", true, now, sink, move |ctx| {
            let bytes = store.backup_create(&target.path, password, BACKUP_KDF, ctx)?;
            Ok(serde_json::json!({ "bytes": bytes }))
        }))
}

/// `backup_restore` request.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BackupRestoreReq {
    grant_id: String,
    #[serde(default)]
    password: Option<SecretString>,
    #[serde(default)]
    recovery_words: Option<Vec<String>>,
    on_event: tauri::ipc::JavaScriptChannelId,
}

/// `backup_restore` job result.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoredDto {
    vault_id: String,
    pages: u64,
}

/// Directory name for a restored vault: never the name of an existing vault (restore never overwrites, §9.21).
#[must_use]
pub fn restored_dir_name(now_ms: i64) -> String {
    format!("{RESTORED_PREFIX}{now_ms}")
}

/// Restarts the app once the current command's result has reached the UI, closing the open vault cleanly first.
/// `<data>/current-vault` decides which vault the new process opens. An iPhone app cannot restart itself: there the
/// same process switches vaults and loads the page afresh.
fn restart_soon(app: &AppHandle) {
    let handle = app.clone();
    #[cfg(mobile)]
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(super::app::RESTART_DELAY).await;
        let switched = tauri::async_runtime::spawn_blocking(move || {
            handle.state::<AppState>().reopen_current_vault();
        });
        if switched.await.is_err() {
            tracing::error!("switching vaults panicked");
        }
    });
    #[cfg(desktop)]
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(super::app::RESTART_DELAY).await;
        let st = handle.state::<AppState>();
        if let Some(store) = st.store_opt() {
            st.persist_net_log(&store);
            let _ = store.close();
        }
        handle.restart();
    });
}

/// `backup_restore({ grantId, password?, recoveryWords?, onEvent })` (job) ⇒ `{ vaultId, pages }`.
///
/// Restores into a **new** vault directory, makes it the current vault and restarts the app into it. `password`
/// is tried both as the vault password current when the backup was taken and as the backup password. Works while
/// locked and before onboarding.
#[tauri::command]
pub async fn backup_restore(
    webview: Webview,
    state: State<'_, AppState>,
    req: BackupRestoreReq,
) -> ApiResult<JobRef> {
    validate::grant_id("grantId", &req.grant_id)?;
    let password = req.password.filter(|p| !p.expose_secret().is_empty());
    if let Some(p) = &password {
        validate::password("password", p.expose_secret())?;
    }
    if let Some(w) = &req.recovery_words {
        if w.len() != emp_crypto::recovery::WORD_COUNT {
            return Err(ApiError::invalid(
                "recoveryWords",
                "the recovery key has 24 words",
            ));
        }
        for word in w {
            validate::bounded("recoveryWords", word, 32)?;
        }
    }
    if password.is_none() && req.recovery_words.is_none() {
        return Err(ApiError::invalid(
            "password",
            "Enter the password or recovery key for this backup",
        ));
    }
    // Peek, don't redeem: a mistyped password must not force the person to choose the file again. The grant is
    // redeemed once the restore succeeds.
    let source = state
        .grants
        .peek(&req.grant_id, GrantPurpose::Restore, GrantMode::Read)?;
    let grant_id = req.grant_id.clone();
    let sink = job_sink(&webview, &req.on_event);
    let app = webview.app_handle().clone();
    let now = chrono::Utc::now().timestamp_millis();
    let creds = RestoreCredentials {
        backup_password: password
            .as_ref()
            .map(|p| SecretString::from(p.expose_secret().to_owned())),
        password,
        recovery_words: req.recovery_words,
    };
    Ok(state
        .jobs
        .spawn("backup_restore", true, now, sink, move |ctx| {
            let state = app.state::<AppState>();
            let name = restored_dir_name(now);
            let target = state.paths.vaults_dir().join(&name);
            let restored = restore_backup(
                &source.path,
                &target,
                &creds,
                state.device_keys.as_ref(),
                now,
                ctx,
            )?;
            drop(creds);
            let _ = state
                .grants
                .take(&grant_id, GrantPurpose::Restore, GrantMode::Read);
            // On a phone the picked or received file was the app's own copy.
            #[cfg(mobile)]
            if let Ok(copy) = state.outbox.take(&grant_id) {
                crate::share::remove(&copy);
            }
            state.set_current_vault(&name)?;
            tracing::info!(pages = restored.pages, "backup restored into a new vault");
            // Restart into the restored vault once the result has reached the UI. The vault that was open stays on
            // disk: `backup_vaults` lists it and `backup_vault_open` switches back.
            restart_soon(&app);
            Ok(RestoredDto {
                vault_id: restored.vault_id,
                pages: restored.pages,
            })
        }))
}

/// `backup_vaults` entry: a vault directory on this computer (`VaultDirInfo`) and whether it is the open one.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultDirDto {
    #[serde(flatten)]
    info: VaultDirInfo,
    /// The vault open now.
    current: bool,
}

/// The vault directory names under `<data>/vaults/` that hold a vault.
fn vault_dir_names(state: &AppState) -> ApiResult<Vec<String>> {
    Ok(emp_store::Store::list_vaults(&state.paths.data_dir)?
        .into_iter()
        .filter(|n| crate::state::is_vault_dir_name(n))
        .collect())
}

/// `backup_vaults({}) → VaultDirInfo[]`: every workspace (vault directory) on this computer, the open one first,
/// then by last change. Restoring a backup adds one and switches to it; this is how Settings offers the way back.
/// Reads only plaintext metadata (no names, no keys). Needs an unlocked vault.
#[tauri::command]
pub async fn backup_vaults(app: AppHandle, req: Empty) -> ApiResult<Vec<VaultDirDto>> {
    let _ = req;
    blocking(move || {
        let state = app.state::<AppState>();
        let store = state.session()?;
        let current = store
            .paths()
            .root()
            .file_name()
            .and_then(|n| n.to_str())
            .map(str::to_owned);
        vault_dirs(&state, current.as_deref())
    })
    .await
}

/// Every readable vault directory, `current` first, then by last change.
fn vault_dirs(state: &AppState, current: Option<&str>) -> ApiResult<Vec<VaultDirDto>> {
    let mut out: Vec<VaultDirDto> = vault_dir_names(state)?
        .into_iter()
        .filter_map(|name| {
            let info = emp_store::backup::vaults::describe(&state.paths.vaults_dir().join(&name));
            match info {
                Ok(info) => Some(VaultDirDto {
                    current: current == Some(name.as_str()),
                    info,
                }),
                Err(e) => {
                    tracing::warn!(code = e.code(), "skipping an unreadable vault directory");
                    None
                }
            }
        })
        .collect();
    out.sort_by_key(|v| {
        (
            !v.current,
            std::cmp::Reverse(v.info.modified_at.unwrap_or(0)),
        )
    });
    Ok(out)
}

/// `vault_open_options` result: what can be opened instead of a workspace that failed to open.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenOptions {
    /// Automatic backups of that workspace, newest first (restore with `snapshot_grant` and `backup_restore`).
    snapshots: Vec<SnapshotInfo>,
    /// Other workspaces on this computer (open with `backup_vault_open`).
    vaults: Vec<VaultDirDto>,
}

/// `vault_open_options({}) → { snapshots, vaults }`: only while the state is `unavailable`. File names, times and
/// sizes; nothing is opened.
#[tauri::command]
pub async fn vault_open_options(app: AppHandle, req: Empty) -> ApiResult<OpenOptions> {
    let _ = req;
    blocking(move || {
        let state = app.state::<AppState>();
        let failed = state
            .open_failure()
            .ok_or_else(|| ApiError::unsupported("This workspace is open"))?;
        let dir = state.paths.vaults_dir().join(&failed.dir);
        Ok(OpenOptions {
            snapshots: emp_store::backup::snapshot::list_unopened(&dir).unwrap_or_default(),
            vaults: vault_dirs(&state, None)?
                .into_iter()
                .filter(|v| v.info.dir != failed.dir)
                .collect(),
        })
    })
    .await
}

/// `backup_vault_open` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VaultOpenReq {
    dir: String,
}

/// `backup_vault_open({ dir })`: makes another vault on this computer (from `backup_vaults`) the one to open and
/// restarts into it. The open vault is closed, not changed; an encrypted one asks for its password after the
/// restart. Needs an unlocked vault.
#[tauri::command]
pub async fn backup_vault_open(app: AppHandle, req: VaultOpenReq) -> ApiResult<()> {
    validate::non_empty("dir", &req.dir, 80)?;
    if !crate::state::is_vault_dir_name(&req.dir) {
        return Err(ApiError::invalid("dir", "Unknown workspace"));
    }
    let handle = app.clone();
    blocking(move || {
        let state = handle.state::<AppState>();
        let open = match state.open_failure() {
            Some(f) => f.dir,
            None => state
                .session()?
                .paths()
                .root()
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or_default()
                .to_owned(),
        };
        if open == req.dir {
            return Err(ApiError::invalid("dir", "This workspace is already open"));
        }
        if !vault_dir_names(&state)?.contains(&req.dir) {
            return Err(ApiError::invalid("dir", "Unknown workspace"));
        }
        state.set_current_vault(&req.dir)?;
        tracing::info!("switching to another vault on this computer");
        Ok(())
    })
    .await?;
    restart_soon(&app);
    Ok(())
}

/// `snapshot_list({}) → { id, at, bytes, schemaVersion, location }[]`.
#[tauri::command]
pub async fn snapshot_list(app: AppHandle, req: Empty) -> ApiResult<Vec<SnapshotInfo>> {
    let _ = req;
    blocking(move || Ok(app.state::<AppState>().session()?.snapshot_list()?)).await
}

/// `snapshot_now({ onEvent })` (job) ⇒ `{ id }`. Unencrypted vaults need a backup password
/// (`snapshot_set_backup_password`); without one this fails with `UNSUPPORTED`.
#[tauri::command]
pub async fn snapshot_now(
    webview: Webview,
    state: State<'_, AppState>,
    req: JobOnlyReq,
) -> ApiResult<JobRef> {
    let store = state.session()?;
    let sink = job_sink(&webview, &req.on_event);
    let now = store.now();
    Ok(state
        .jobs
        .spawn("snapshot_now", true, now, sink, move |ctx| {
            let id = store.snapshot_now(BACKUP_KDF, ctx)?;
            Ok(serde_json::json!({ "id": id }))
        }))
}

/// `snapshot_set_folder` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SnapshotFolderReq {
    grant_id: Option<String>,
}

/// `snapshot_set_folder({ grantId: null })`: snapshots go back to the vault directory. A folder is chosen with
/// `snapshot_choose_folder` (the native folder dialog); file grants cannot name folders, so a non-null grant is
/// refused.
#[tauri::command]
pub async fn snapshot_set_folder(app: AppHandle, req: SnapshotFolderReq) -> ApiResult<()> {
    if let Some(g) = &req.grant_id {
        validate::grant_id("grantId", g)?;
        return Err(ApiError::invalid(
            "grantId",
            "Choose the folder with the folder picker",
        ));
    }
    blocking(move || {
        let store = app.state::<AppState>().session()?;
        store.set_snapshot_folder(None)?;
        store.settings_set_vault(
            &serde_json::json!({ "snapshots": { "folderGrantLabel": null } }),
        )?;
        Ok(())
    })
    .await
}

/// `snapshot_status` result: what the Backups section needs beyond the settings.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotStatus {
    /// The workspace is encrypted (snapshots use the vault key).
    encrypted: bool,
    /// An unencrypted workspace has a backup password, so automatic snapshots can run.
    backup_password_set: bool,
    /// Automatic snapshots will run: enabled, and encrypted or with a backup password.
    automatic: bool,
    /// The chosen snapshot folder, or the data folder's `snapshots/` (absolute path, for display).
    folder_path: String,
    /// New snapshots go to a folder the user chose (`false`: the Ultranote data folder).
    custom_folder: bool,
    /// A chosen folder cannot be reached right now; snapshots fall back to the data folder until it is back.
    folder_unavailable: bool,
}

fn snapshot_status_of(store: &emp_store::Store) -> ApiResult<SnapshotStatus> {
    let encrypted = store.is_encrypted()?;
    let backup_password_set = !encrypted && store.has_backup_password()?;
    let enabled = store.vault_settings()?.snapshots.enabled;
    let chosen = store.snapshot_folder()?;
    let (target, in_folder) = store.snapshot_target()?;
    Ok(SnapshotStatus {
        encrypted,
        backup_password_set,
        automatic: enabled && (encrypted || backup_password_set),
        folder_path: chosen
            .as_deref()
            .unwrap_or(target.as_path())
            .to_string_lossy()
            .into_owned(),
        custom_folder: chosen.is_some(),
        folder_unavailable: chosen.is_some() && !in_folder,
    })
}

/// `snapshot_status({}) → SnapshotStatus`.
#[tauri::command]
pub async fn snapshot_status(app: AppHandle, req: Empty) -> ApiResult<SnapshotStatus> {
    let _ = req;
    blocking(move || snapshot_status_of(&app.state::<AppState>().session()?)).await
}

/// `snapshot_set_backup_password` request.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BackupPasswordReq {
    password: Option<SecretString>,
    /// Whether setting a password also turns automatic snapshots on (default `true`). `false` keeps them as they
    /// were (off, for a first password): "Back up now" with that box unticked, and changing the password.
    #[serde(default)]
    turn_on: Option<bool>,
}

/// `snapshot_set_backup_password({ password | null, turnOn? }) → SnapshotStatus`: the password that protects
/// snapshots of an **unencrypted** workspace (at least 10 characters). Snapshots are never written unencrypted: they
/// are often kept in synced folders, and the password container also packs attachments inside the file. Setting one
/// turns automatic snapshots on unless `turnOn` is `false`. `null` removes it, which stops automatic snapshots.
/// Encrypted workspaces use the vault key and refuse this.
#[tauri::command]
pub async fn snapshot_set_backup_password(
    app: AppHandle,
    req: BackupPasswordReq,
) -> ApiResult<SnapshotStatus> {
    let turn_on = req.turn_on.unwrap_or(true);
    let password = req.password.filter(|p| !p.expose_secret().is_empty());
    if let Some(p) = &password {
        validate::password("password", p.expose_secret())?;
    }
    blocking(move || {
        let store = app.state::<AppState>().session()?;
        if store.is_encrypted()? {
            return Err(ApiError::invalid(
                "password",
                "Snapshots of an encrypted workspace use its password and recovery key",
            ));
        }
        // `enabled` defaults to on, but without a password nothing runs, so automatic backups *look* off. Keeping
        // them as they were therefore means switching `enabled` off when this is the first password.
        let first = password.is_some() && !store.has_backup_password()?;
        let setting = password.is_some();
        store.set_backup_password(password)?;
        if setting && turn_on {
            store.settings_set_vault(&serde_json::json!({ "snapshots": { "enabled": true } }))?;
        } else if first {
            store.settings_set_vault(&serde_json::json!({ "snapshots": { "enabled": false } }))?;
        }
        snapshot_status_of(&store)
    })
    .await
}

/// `snapshot_choose_folder({}) → SnapshotStatus | null`: the native folder dialog, run from Rust (the webview never
/// names a path). New snapshots go to `<folder>/Ultranote snapshots <id>/`; `null` when cancelled. `UNSUPPORTED` on a
/// phone: iOS would grant a folder outside the app only until the app closes.
#[tauri::command]
pub async fn snapshot_choose_folder(
    app: AppHandle,
    req: Empty,
) -> ApiResult<Option<SnapshotStatus>> {
    let _ = req;
    app.state::<AppState>().session()?;
    #[cfg(mobile)]
    {
        Err(super::app::no_folders())
    }
    #[cfg(desktop)]
    choose_folder_on_desktop(app).await
}

#[cfg(desktop)]
async fn choose_folder_on_desktop(app: AppHandle) -> ApiResult<Option<SnapshotStatus>> {
    let handle = app.clone();
    blocking(move || {
        let mut b = handle
            .dialog()
            .file()
            .set_title("Choose a folder for automatic backups");
        // Start in the current choice's parent, else the home folder (GTK would otherwise open "Recent", where a
        // folder can't be picked by typing its path).
        let current = handle
            .state::<AppState>()
            .session()?
            .snapshot_folder()?
            .and_then(|d| d.parent().map(std::path::Path::to_path_buf));
        if let Some(start) = current.or_else(|| handle.path().home_dir().ok()) {
            b = b.set_directory(start);
        }
        if let Some(w) = handle.get_webview_window(MAIN_WINDOW) {
            b = b.set_parent(&w);
        }
        let Some(picked) = b.blocking_pick_folder() else {
            return Ok(None);
        };
        let path = picked
            .into_path()
            .map_err(|_| ApiError::invalid("folder", "unsupported location"))?;
        let path = std::fs::canonicalize(&path)?;
        if !path.is_dir() {
            return Err(ApiError::invalid("folder", "choose a folder"));
        }
        let store = handle.state::<AppState>().session()?;
        store.set_snapshot_folder(Some(&path))?;
        let label: String = path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| path.to_string_lossy().into_owned())
            .chars()
            .take(120)
            .collect();
        store.settings_set_vault(
            &serde_json::json!({ "snapshots": { "folderGrantLabel": label } }),
        )?;
        tracing::info!("snapshot folder chosen");
        Ok(Some(snapshot_status_of(&store)?))
    })
    .await
}

/// `snapshot_reveal({})`: opens the folder new snapshots are written to in the file manager (`UNSUPPORTED` on a phone).
#[tauri::command]
pub async fn snapshot_reveal(app: AppHandle, req: Empty) -> ApiResult<()> {
    let _ = req;
    #[cfg(mobile)]
    {
        let _ = app;
        Err(super::app::no_folders())
    }
    #[cfg(desktop)]
    reveal_on_desktop(app).await
}

#[cfg(desktop)]
async fn reveal_on_desktop(app: AppHandle) -> ApiResult<()> {
    let handle = app.clone();
    let dir = blocking(move || {
        let store = handle.state::<AppState>().session()?;
        let (dir, _) = store.snapshot_target()?;
        emp_store::vault::create_private_dir(&dir)?;
        Ok(dir)
    })
    .await?;
    app.opener()
        .open_path(dir.to_string_lossy(), None::<&str>)
        .map_err(|_| ApiError::new(ErrorCode::Io, "Couldn’t open the backups folder"))
}

/// `snapshot_grant` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SnapshotGrantReq {
    id: String,
}

/// `snapshot_grant({ id }) → FileGrant`: a restore grant for a snapshot in the list, so it can be restored from
/// Settings without browsing the data folder (pass it to `backup_restore`).
#[tauri::command]
pub async fn snapshot_grant(app: AppHandle, req: SnapshotGrantReq) -> ApiResult<FileGrant> {
    validate::non_empty("id", &req.id, 64)?;
    blocking(move || {
        let state = app.state::<AppState>();
        let path = match state.open_failure() {
            // The "could not be opened" screen offers the backups of the workspace that did not open.
            Some(f) => emp_store::backup::snapshot::path_unopened(
                &state.paths.vaults_dir().join(&f.dir),
                &req.id,
            )?,
            None => state.session()?.snapshot_path(&req.id)?,
        };
        let path = grants::canonicalize_for(&path, GrantMode::Read)?;
        state
            .grants
            .issue(path, GrantPurpose::Restore, GrantMode::Read)
    })
    .await
}

/// `snapshot_verify` request.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SnapshotVerifyReq {
    id: String,
    on_event: tauri::ipc::JavaScriptChannelId,
}

/// `snapshot_verify({ id, onEvent })` (job) ⇒ `{ ok }`.
#[tauri::command]
pub async fn snapshot_verify(
    webview: Webview,
    state: State<'_, AppState>,
    req: SnapshotVerifyReq,
) -> ApiResult<JobRef> {
    validate::non_empty("id", &req.id, 64)?;
    let store = state.session()?;
    let sink = job_sink(&webview, &req.on_event);
    let now = store.now();
    Ok(state
        .jobs
        .spawn("snapshot_verify", true, now, sink, move |ctx| {
            let ok = store.snapshot_verify(&req.id, ctx)?;
            Ok(serde_json::json!({ "ok": ok }))
        }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backup_password_request_shape() {
        let r: BackupPasswordReq =
            serde_json::from_value(serde_json::json!({ "password": "a long password" })).unwrap();
        assert!(r.password.is_some());
        // Setting a password turns automatic backups on unless the caller says otherwise.
        assert_eq!(r.turn_on, None);
        let keep: BackupPasswordReq = serde_json::from_value(
            serde_json::json!({ "password": "a long password", "turnOn": false }),
        )
        .unwrap();
        assert_eq!(keep.turn_on, Some(false));
        let none: BackupPasswordReq =
            serde_json::from_value(serde_json::json!({ "password": null })).unwrap();
        assert!(none.password.is_none());
        assert!(
            serde_json::from_value::<BackupPasswordReq>(serde_json::json!({ "pw": "x" })).is_err()
        );
    }

    #[test]
    fn restored_dirs_are_valid_vault_dir_names() {
        let n = restored_dir_name(1_764_000_000_000);
        assert!(crate::state::is_vault_dir_name(&n));
        assert_eq!(n, "restored-1764000000000");
    }
}
