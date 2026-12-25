//! App, windows and network commands (SPEC §11.3 "App, windows, network").

use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};
#[cfg(desktop)]
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

use super::Empty;
use crate::error::{ApiError, ApiResult, ErrorCode};
use crate::events::{self, MAIN_WINDOW, OpenExternalConfirm};
#[cfg(desktop)]
use crate::grants::{self, GrantMode};
use crate::grants::{FileGrant, GrantPurpose};
use crate::navigation::{ExternalUrl, classify_external};
use crate::state::{AppState, blocking};
use crate::validate;

// ───────────────────────────────────────────────────────────────────────────── app_info

/// `app_info` result.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    version: &'static str,
    commit: &'static str,
    platform: &'static str,
    arch: &'static str,
    webview: String,
    features: Vec<&'static str>,
}

/// `macos` | `windows` | `linux` | `ios`.
#[must_use]
pub const fn platform() -> &'static str {
    if cfg!(target_os = "ios") {
        "ios"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(windows) {
        "windows"
    } else {
        "linux"
    }
}

/// Platform capability flags for `app_info.features`.
#[must_use]
pub fn features(keychain: bool) -> Vec<&'static str> {
    let mut f = Vec::new();
    if cfg!(target_os = "linux") {
        // WebKitGTK compositing makes blur effects expensive; Linux always runs with reduced transparency.
        f.push("reduced-transparency");
    }
    if cfg!(windows) {
        // WebView2 (Chromium) implements the EyeDropper API.
        f.push("eyedropper");
    }
    if keychain {
        f.push("keychain");
    }
    #[cfg(mobile)]
    if crate::platform::ios::biometry().is_some() {
        f.push("biometrics");
    }
    f
}

/// `app_info({}) → { version, commit, platform, arch, webview, features }`.
#[tauri::command]
pub async fn app_info(state: State<'_, AppState>, req: Empty) -> ApiResult<AppInfo> {
    let _ = req;
    Ok(AppInfo {
        version: env!("CARGO_PKG_VERSION"),
        commit: env!("EMP_COMMIT"),
        platform: platform(),
        arch: std::env::consts::ARCH,
        webview: tauri::webview_version().unwrap_or_else(|_| "unknown".into()),
        features: features(state.device_keys.keychain_available()),
    })
}

/// `app_ready` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AppReadyReq {
    marks: std::collections::BTreeMap<String, f64>,
}

/// `app_ready({ marks })`: the frontend painted its first frame; shows the (initially hidden) window.
#[tauri::command]
pub async fn app_ready(
    app: AppHandle,
    state: State<'_, AppState>,
    req: AppReadyReq,
) -> ApiResult<()> {
    validate::list_len("marks", req.marks.len(), 64)?;
    for (k, v) in &req.marks {
        validate::bounded("marks", k, 64)?;
        validate::finite("marks", *v)?;
    }
    tracing::info!(
        uptime_ms = u64::try_from(state.uptime().as_millis()).unwrap_or(u64::MAX),
        marks = req.marks.len(),
        "app ready"
    );
    state.set_ready_marks(serde_json::to_value(&req.marks).unwrap_or_default());
    if let Some(w) = app.get_webview_window(MAIN_WINDOW) {
        w.show()?;
        let _ = w.set_focus();
    }
    #[cfg(mobile)]
    {
        crate::lifecycle::page_ready(&app);
        crate::share::ui_ready(&app);
    }
    Ok(())
}

/// After `app_settled`, the post-unlock jobs wait for this long without a data command (the first screen's own
/// after-paint reads, such as Home's Money warm-up, go first)...
pub const SETTLE_QUIET: std::time::Duration = std::time::Duration::from_millis(250);
/// ...but no longer than this.
pub const SETTLE_QUIET_MAX: std::time::Duration = std::time::Duration::from_millis(2500);

/// `app_settled({})`: the first screen after an unlock has its data and has painted (`emp:route-ready`). Money's
/// ledger is built right away (so the Money screens open warm, 3c perf M2), then the vault's post-unlock jobs
/// (search index, integrity check, maintenance), held back so they do not compete with that screen, start once
/// data commands have been quiet for [`SETTLE_QUIET`] (at most [`SETTLE_QUIET_MAX`] later; they start by themselves
/// a few seconds after the unlock otherwise, or at once when a search needs the index). Safe to call at any time.
#[tauri::command]
pub async fn app_settled(app: AppHandle, req: Empty) -> ApiResult<()> {
    let _ = req;
    tauri::async_runtime::spawn(async move {
        let h = app.clone();
        let _ = tauri::async_runtime::spawn_blocking(move || {
            // Not user activity: the warm-up must not hold the post-unlock jobs back by itself.
            if let Ok(store) = h.state::<AppState>().session_quiet() {
                super::finance::prewarm(&store);
            }
        })
        .await;
        let deadline = std::time::Instant::now() + SETTLE_QUIET_MAX;
        loop {
            let quiet = app.state::<AppState>().activity.last_activity().elapsed();
            if quiet >= SETTLE_QUIET || std::time::Instant::now() >= deadline {
                break;
            }
            // Sleep until the quiet spell could be over (a command meanwhile pushes it further), not on a fixed tick.
            tokio::time::sleep((SETTLE_QUIET - quiet).max(std::time::Duration::from_millis(20)))
                .await;
        }
        let state = app.state::<AppState>();
        if let Some(store) = state.store_opt() {
            store.background_go();
        }
        // Money's insights last, once the screens have gone quiet (3d M2): its metric cache is then warm.
        super::finance::prewarm_insights_when_quiet(app.clone()).await;
    });
    Ok(())
}

/// The answer of commands that open a folder, on a phone: there is no file manager to show the app's folders in.
#[cfg(mobile)]
pub fn no_folders() -> ApiError {
    ApiError::unsupported(
        "On iPhone your workspace is kept inside Ultranote. Back it up to a file to take it out",
    )
}

/// `app_reveal_data_dir({})`: opens the data directory in the file manager.
#[tauri::command]
pub async fn app_reveal_data_dir(
    app: AppHandle,
    state: State<'_, AppState>,
    req: Empty,
) -> ApiResult<()> {
    let _ = req;
    let dir = state.paths.data_dir.clone();
    #[cfg(mobile)]
    {
        let _ = (app, dir);
        Err(no_folders())
    }
    #[cfg(desktop)]
    app.opener()
        .open_path(dir.to_string_lossy(), None::<&str>)
        .map_err(|_| ApiError::new(ErrorCode::Io, "Couldn’t open the data folder"))
}

/// `app_reveal_logs({})`: opens the logs folder (`<data>/logs`) in the file manager. Logs hold no content, titles or
/// keys (see `logging`), so they can be attached to a bug report. A phone offers the log files to the share sheet.
#[tauri::command]
pub async fn app_reveal_logs(
    app: AppHandle,
    state: State<'_, AppState>,
    req: Empty,
) -> ApiResult<()> {
    let _ = req;
    let dir = state.paths.logs_dir();
    std::fs::create_dir_all(&dir)?;
    #[cfg(mobile)]
    {
        let entries = std::fs::read_dir(&dir)?.flatten().map(|e| e.path());
        let files: Vec<_> = entries.filter(|p| p.is_file()).collect();
        // The live files themselves: they stay.
        crate::share::offer(&app, files, false).await.map(|_| ())
    }
    #[cfg(desktop)]
    app.opener()
        .open_path(dir.to_string_lossy(), None::<&str>)
        .map_err(|_| ApiError::new(ErrorCode::Io, "Couldn’t open the logs folder"))
}

/// `app_quit({})`: persists state, locks and exits. An iPhone app cannot close itself.
#[tauri::command]
pub async fn app_quit(app: AppHandle, req: Empty) -> ApiResult<()> {
    let _ = req;
    if cfg!(mobile) {
        return Err(ApiError::unsupported(
            "Swipe up to leave Ultranote. Everything is saved",
        ));
    }
    let handle = app.clone();
    blocking(move || {
        let state = handle.state::<AppState>();
        if let Some(store) = state.store_opt() {
            crate::background::snapshot_on_quit(&state);
            state.persist_net_log(&store);
            let _ = store.close();
        }
        Ok(())
    })
    .await?;
    app.exit(0);
    Ok(())
}

/// `app_flushed({})`: the page has sent its last saves after `app:will-quit`; the app may end now.
#[tauri::command]
pub async fn app_flushed(app: AppHandle, req: Empty) -> ApiResult<()> {
    let _ = req;
    crate::finish_quit(&app);
    Ok(())
}

/// `app_set_zoom` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ZoomReq {
    factor: f64,
}

/// The zoom the window can have: 80% to 200%. Anything that is not a number is 100%.
fn zoom_factor(asked: f64) -> f64 {
    if asked.is_finite() {
        asked.clamp(0.8, 2.0)
    } else {
        1.0
    }
}

/// `app_set_zoom({ factor })`: zooms the main window's own page. The webview does it, so menus stay at their buttons
/// and a click lands on what is drawn under it (zooming the page with CSS moved both).
#[tauri::command]
pub async fn app_set_zoom(app: AppHandle, req: ZoomReq) -> ApiResult<()> {
    let factor = zoom_factor(req.factor);
    // A phone follows the system's text size instead.
    #[cfg(desktop)]
    if let Some(w) = app.get_webview_window(MAIN_WINDOW) {
        w.set_zoom(factor)
            .map_err(|_| ApiError::new(ErrorCode::Internal, "Couldn’t change the zoom"))?;
    }
    #[cfg(mobile)]
    let _ = (app, factor);
    Ok(())
}

/// `clipboard_copy_secret` request.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CopySecretReq {
    text: String,
}

/// `clipboard_copy_secret` result.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CopiedSecret {
    /// Seconds until the clipboard is cleared again.
    seconds: u64,
}

/// Longest text `clipboard_copy_secret` takes (24 recovery words are about 200 bytes, an API key a few kilobytes).
pub const MAX_SECRET_BYTES: usize = 64 * 1024;

/// `clipboard_copy_secret({ text }) → { seconds }`: copies a secret and clears the clipboard after the time set in
/// Settings, if it still holds it. Works before a workspace exists: first run copies the suggested password.
#[tauri::command]
pub async fn clipboard_copy_secret(app: AppHandle, req: CopySecretReq) -> ApiResult<CopiedSecret> {
    let text = zeroize::Zeroizing::new(req.text);
    if text.is_empty() || text.len() > MAX_SECRET_BYTES {
        return Err(ApiError::invalid("text", "Nothing to copy"));
    }
    #[cfg(mobile)]
    {
        let _ = (app, text);
        Err(ApiError::unsupported("Copied by the page on a phone"))
    }
    #[cfg(desktop)]
    blocking(move || {
        let state = app.state::<AppState>();
        let seconds = state
            .session_quiet()
            .ok()
            .and_then(|s| s.vault_settings().ok())
            .map_or(crate::clipboard::DEFAULT_CLEAR_AFTER.as_secs(), |v| {
                u64::from(v.clipboard_clear_seconds)
            });
        state
            .clipboard
            .copy_secret(&app, text, Duration::from_secs(seconds))?;
        Ok(CopiedSecret { seconds })
    })
    .await
}

/// `clipboard_clear_secret({}) → void`: clears the clipboard now if it still holds the secret copied last.
#[tauri::command]
pub async fn clipboard_clear_secret(app: AppHandle, req: Empty) -> ApiResult<()> {
    let _ = req;
    blocking(move || {
        app.state::<AppState>().clipboard.clear_if_ours(&app);
        Ok(())
    })
    .await
}

/// `app_check_update` result.
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheck {
    available: bool,
    /// The running version.
    current: String,
    /// The latest published version (without a leading `v`).
    #[serde(skip_serializing_if = "Option::is_none")]
    version: Option<String>,
    /// Release notes (Markdown), shortened.
    #[serde(skip_serializing_if = "Option::is_none")]
    notes: Option<String>,
    /// The release page on github.com.
    #[serde(skip_serializing_if = "Option::is_none")]
    url: Option<String>,
}

/// Keyless GitHub REST endpoint of the newest published (non-draft, non-prerelease) release.
pub const LATEST_RELEASE_API: &str =
    "https://api.github.com/repos/devartin/ultra-note/releases/latest";
/// Release pages a result may link to.
pub const RELEASES_PAGE: &str = "https://github.com/devartin/ultra-note/releases";
/// Longest release-notes excerpt returned.
const MAX_NOTES_CHARS: usize = 600;

/// The part of a GitHub release object the check reads.
#[derive(Debug, Deserialize)]
pub struct GithubRelease {
    tag_name: String,
    #[serde(default)]
    html_url: Option<String>,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
}

/// Parses `v1.2.3` / `1.2.3-beta.1` tags.
fn parse_version(tag: &str) -> Option<semver::Version> {
    let t = tag.trim();
    semver::Version::parse(t.strip_prefix(['v', 'V']).unwrap_or(t)).ok()
}

/// Compares a release with the running version. Drafts, prereleases and unparsable tags are never offered; the
/// release page link must stay on this repository's releases.
#[must_use]
pub fn compare_release(current: &str, release: &GithubRelease) -> UpdateCheck {
    let cur = parse_version(current);
    let latest = parse_version(&release.tag_name);
    let available = !release.draft
        && !release.prerelease
        && matches!((&cur, &latest), (Some(c), Some(l)) if l > c);
    let url = release
        .html_url
        .as_deref()
        .filter(|u| u.starts_with(&format!("{RELEASES_PAGE}/")) && !u.contains(".."))
        .map_or_else(|| format!("{RELEASES_PAGE}/latest"), str::to_owned);
    let notes = release
        .body
        .as_deref()
        .map(str::trim)
        .filter(|b| !b.is_empty())
        .map(|b| {
            let mut n: String = b.chars().take(MAX_NOTES_CHARS).collect();
            if b.chars().count() > MAX_NOTES_CHARS {
                n.push('…');
            }
            n
        });
    UpdateCheck {
        available,
        current: current.to_owned(),
        version: latest.map(|v| v.to_string()),
        notes: available.then_some(notes).flatten(),
        url: Some(url),
    }
}

/// `app_check_update({})`: asks GitHub for the latest release through NetGuard (the `updater` connector: keyless,
/// `Ultranote/<version>` user agent, logged in the request log) and compares versions. Only the user's own action or
/// their "Check for updates automatically" switch triggers it (D-17); `OFFLINE` while offline mode is on, and network
/// failures come back as `NETWORK` so the UI can say so calmly. Repositories without a release answer "up to date".
/// `UNSUPPORTED` on a phone, before any request is made: its updates come from the App Store.
#[tauri::command]
pub async fn app_check_update(state: State<'_, AppState>, req: Empty) -> ApiResult<UpdateCheck> {
    let _ = req;
    if cfg!(mobile) {
        return Err(ApiError::unsupported("Updates come from the App Store"));
    }
    if state.net.is_offline() {
        // The one offline wording (`From<IntegrationError>`; the browser preview says the same).
        return Err(emp_integrations::IntegrationError::Offline.into());
    }
    let current = env!("CARGO_PKG_VERSION");
    let url =
        url::Url::parse(LATEST_RELEASE_API).map_err(|_| ApiError::internal("release endpoint"))?;
    let request = emp_integrations::netguard::NetRequest::get(
        emp_integrations::netguard::ConnectorId::Updater,
        url,
        "/repos/{owner}/{repo}/releases/latest",
    )
    .header("Accept", "application/vnd.github+json")
    .header("X-GitHub-Api-Version", "2022-11-28")
    .timeout(Duration::from_secs(15));
    let resp = state.net.send(request).await?;
    if resp.status == 404 {
        // No published release yet.
        return Ok(UpdateCheck {
            available: false,
            current: current.to_owned(),
            version: None,
            notes: None,
            url: Some(format!("{RELEASES_PAGE}/latest")),
        });
    }
    let release: GithubRelease = resp.error_for_status()?.json()?;
    Ok(compare_release(current, &release))
}

/// `app_install_update` request.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InstallUpdateReq {
    #[allow(dead_code)]
    on_event: tauri::ipc::JavaScriptChannelId,
}

/// `app_install_update({ onEvent })` (job): the updater is P1 and not part of this build.
#[tauri::command]
pub async fn app_install_update(
    state: State<'_, AppState>,
    req: InstallUpdateReq,
) -> ApiResult<crate::jobs::JobRef> {
    let _ = req;
    if state.net.is_offline() {
        // The one offline wording (`From<IntegrationError>`; the browser preview says the same).
        return Err(emp_integrations::IntegrationError::Offline.into());
    }
    Err(ApiError::unsupported(
        "Automatic updates are not available in this build",
    ))
}

// ───────────────────────────────────────────────────────────────────────────── external links

/// `open_external` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OpenExternalReq {
    url: String,
}

fn launch(app: &AppHandle, target: &ExternalUrl) -> ApiResult<()> {
    tracing::info!(host_hash = %crate::logging::hash_for_log(&target.punycode), "opening external link");
    app.opener()
        .open_url(target.url.clone(), None::<&str>)
        .map_err(|_| ApiError::new(ErrorCode::Io, "Couldn’t open the link"))
}

/// Starts the `open_external` flow for an already validated URL: opens remembered https hosts directly, otherwise
/// asks the UI with `open-external:confirm`.
pub fn request_open(app: &AppHandle, state: &AppState, target: ExternalUrl) -> ApiResult<()> {
    if !target.insecure && state.links.is_remembered(&target.punycode) {
        return launch(app, &target);
    }
    let payload = OpenExternalConfirm {
        request_id: String::new(),
        url: target.url.clone(),
        host: target.host.clone(),
        punycode: target.punycode.clone(),
    };
    let request_id = state.links.begin(target)?;
    state.events.emit(
        events::OPEN_EXTERNAL_CONFIRM,
        OpenExternalConfirm {
            request_id,
            ..payload
        },
    );
    Ok(())
}

/// `open_external({ url })`: https | http (warned) | mailto, confirmed by the UI unless the host was remembered.
#[tauri::command]
pub async fn open_external(
    app: AppHandle,
    state: State<'_, AppState>,
    req: OpenExternalReq,
) -> ApiResult<()> {
    let target = classify_external(&req.url)?;
    request_open(&app, &state, target)
}

/// `open_external_confirm` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OpenExternalConfirmReq {
    request_id: String,
    allow: bool,
    remember_host: bool,
}

/// `open_external_confirm({ requestId, allow, rememberHost })`.
#[tauri::command]
pub async fn open_external_confirm(
    app: AppHandle,
    state: State<'_, AppState>,
    req: OpenExternalConfirmReq,
) -> ApiResult<()> {
    validate::bounded("requestId", &req.request_id, 64)?;
    let remember = req.remember_host && state.store_opt().is_some_and(|s| s.is_unlocked());
    let Some(target) = state
        .links
        .answer(&req.request_id, req.allow, remember && req.allow)?
    else {
        return Ok(());
    };
    if remember && let Some(store) = state.store_opt() {
        let st = app.clone();
        tauri::async_runtime::spawn_blocking(move || {
            st.state::<AppState>().persist_remembered_hosts(&store);
        });
    }
    launch(&app, &target)
}

// ───────────────────────────────────────────────────────────────────────────── files

/// A dialog filter.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DialogFilter {
    name: String,
    extensions: Vec<String>,
}

fn check_filters(filters: &[DialogFilter]) -> ApiResult<()> {
    validate::list_len("filters", filters.len(), 16)?;
    for f in filters {
        validate::title("filters", &f.name)?;
        validate::bounded("filters", &f.name, 64)?;
        validate::list_len("filters", f.extensions.len(), 32)?;
        for e in &f.extensions {
            let ok = e == "*"
                || (!e.is_empty()
                    && e.len() <= 16
                    && e.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_'));
            if !ok {
                return Err(ApiError::invalid("filters", "invalid file extension"));
            }
        }
    }
    Ok(())
}

#[cfg(desktop)]
fn with_filters<R: tauri::Runtime>(
    mut b: tauri_plugin_dialog::FileDialogBuilder<R>,
    filters: &[DialogFilter],
) -> tauri_plugin_dialog::FileDialogBuilder<R> {
    for f in filters {
        let exts: Vec<&str> = f.extensions.iter().map(String::as_str).collect();
        b = b.add_filter(f.name.clone(), &exts);
    }
    b
}

/// `file_pick` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FilePickReq {
    purpose: PickPurpose,
    filters: Vec<DialogFilter>,
    multiple: bool,
    /// 1.0: choose a folder instead of files (imports only: a Markdown or Obsidian folder). `filters` and `multiple`
    /// are ignored.
    #[serde(default)]
    folder: bool,
}

/// `file_pick` purposes.
#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PickPurpose {
    /// Import.
    Import,
    /// Attach.
    Attach,
    /// Restore.
    Restore,
    /// Image.
    Image,
}

impl From<PickPurpose> for GrantPurpose {
    fn from(p: PickPurpose) -> Self {
        match p {
            PickPurpose::Import => GrantPurpose::Import,
            PickPurpose::Attach => GrantPurpose::Attach,
            PickPurpose::Restore => GrantPurpose::Restore,
            PickPurpose::Image => GrantPurpose::Image,
        }
    }
}

/// `file_pick({ purpose, filters, multiple, folder? }) → FileGrant[]`: the native open dialog, run from Rust (§9.14).
/// With `folder` (imports only) it is the native folder dialog and the grant is for that folder (a Markdown or
/// Obsidian vault: `import_detect` reports `markdown_folder`). On a phone images come from the photo library and other
/// files from the document picker; folders are `UNSUPPORTED` (the picker would hand over a folder outside the app).
#[tauri::command]
pub async fn file_pick(app: AppHandle, req: FilePickReq) -> ApiResult<Vec<FileGrant>> {
    check_filters(&req.filters)?;
    let purpose = GrantPurpose::from(req.purpose);
    if req.folder && !matches!(req.purpose, PickPurpose::Import) {
        return Err(ApiError::invalid("folder", "only imports can use a folder"));
    }
    // Restoring a backup is possible while locked (it opens a new vault); everything else needs a session.
    if !matches!(purpose, GrantPurpose::Restore) {
        app.state::<AppState>().session()?;
    }
    #[cfg(mobile)]
    {
        if req.folder {
            return Err(ApiError::unsupported(
                "Folders can be imported in Ultranote on your computer",
            ));
        }
        blocking(move || {
            let filters = req.filters.iter().flat_map(|f| &f.extensions);
            let extensions: Vec<&str> = filters.map(String::as_str).collect();
            crate::share::pick(&app, purpose, &extensions, req.multiple)
        })
        .await
    }
    #[cfg(desktop)]
    pick_on_desktop(app, req, purpose).await
}

#[cfg(desktop)]
async fn pick_on_desktop(
    app: AppHandle,
    req: FilePickReq,
    purpose: GrantPurpose,
) -> ApiResult<Vec<FileGrant>> {
    let handle = app.clone();
    blocking(move || {
        let mut b = if req.folder {
            let b = handle
                .dialog()
                .file()
                .set_title("Choose a folder to import");
            // Start in the home folder: GTK would otherwise open "Recent", where a folder can't be picked.
            match handle.path().home_dir() {
                Ok(home) => b.set_directory(home),
                Err(_) => b,
            }
        } else {
            with_filters(handle.dialog().file(), &req.filters)
        };
        if let Some(w) = handle.get_webview_window(MAIN_WINDOW) {
            b = b.set_parent(&w);
        }
        let picked = if req.folder {
            b.blocking_pick_folder().into_iter().collect()
        } else if req.multiple {
            b.blocking_pick_files().unwrap_or_default()
        } else {
            b.blocking_pick_file().into_iter().collect()
        };
        let state = handle.state::<AppState>();
        let mut out = Vec::with_capacity(picked.len());
        for fp in picked.into_iter().take(validate::MAX_LIST) {
            let Ok(path) = fp.into_path() else { continue };
            let path = grants::canonicalize_for(&path, GrantMode::Read)?;
            if !picked_kind_ok(&path, req.folder) {
                continue;
            }
            out.push(state.grants.issue(path, purpose, GrantMode::Read)?);
        }
        Ok(out)
    })
    .await
}

/// A picked path is used only when it is what was asked for: a regular file, or a folder for a folder pick.
#[cfg(desktop)]
fn picked_kind_ok(path: &std::path::Path, folder: bool) -> bool {
    if folder {
        path.is_dir()
    } else {
        path.is_file()
    }
}

/// `file_save_grant` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FileSaveReq {
    purpose: SavePurpose,
    suggested_name: String,
    filters: Vec<DialogFilter>,
}

/// `file_save_grant` purposes.
#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SavePurpose {
    /// Export.
    Export,
    /// Backup.
    Backup,
}

impl From<SavePurpose> for GrantPurpose {
    fn from(p: SavePurpose) -> Self {
        match p {
            SavePurpose::Export => GrantPurpose::Export,
            SavePurpose::Backup => GrantPurpose::Backup,
        }
    }
}

/// A file-system-safe suggested name (no directories, no control or reserved characters).
#[must_use]
pub fn sanitize_file_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| {
            if c.is_control() || "/\\:*?\"<>|".contains(c) {
                '-'
            } else {
                c
            }
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.').trim();
    let mut out: String = trimmed.chars().take(200).collect();
    if out.is_empty() {
        out = "Ultranote export".into();
    }
    out
}

/// `file_save_grant({ purpose, suggestedName, filters }) → FileGrant | null`: the native save dialog. `UNSUPPORTED` on
/// a phone, which has none: `phone_export_grant` and `phone_share` take its place.
#[tauri::command]
pub async fn file_save_grant(app: AppHandle, req: FileSaveReq) -> ApiResult<Option<FileGrant>> {
    check_filters(&req.filters)?;
    validate::title("suggestedName", &req.suggested_name)?;
    app.state::<AppState>().session()?;
    #[cfg(mobile)]
    {
        let _ = req.purpose;
        Err(ApiError::unsupported("Share the file instead"))
    }
    #[cfg(desktop)]
    save_on_desktop(app, req).await
}

#[cfg(desktop)]
async fn save_on_desktop(app: AppHandle, req: FileSaveReq) -> ApiResult<Option<FileGrant>> {
    let purpose = GrantPurpose::from(req.purpose);
    let name = sanitize_file_name(&req.suggested_name);
    let handle = app.clone();
    blocking(move || {
        let mut b = with_filters(handle.dialog().file(), &req.filters).set_file_name(name);
        if let Some(w) = handle.get_webview_window(MAIN_WINDOW) {
            b = b.set_parent(&w);
        }
        let Some(fp) = b.blocking_save_file() else {
            return Ok(None);
        };
        let path = fp
            .into_path()
            .map_err(|_| ApiError::invalid("grantId", "unsupported location"))?;
        let path = grants::canonicalize_for(&path, GrantMode::Write)?;
        let state = handle.state::<AppState>();
        Ok(Some(state.grants.issue(path, purpose, GrantMode::Write)?))
    })
    .await
}

// ───────────────────────────────────────────────────────────────────────────── network

/// `network_activity` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NetworkActivityReq {
    limit: u32,
}

/// `network_activity({ limit })`: newest first.
#[tauri::command]
pub async fn network_activity(
    state: State<'_, AppState>,
    req: NetworkActivityReq,
) -> ApiResult<Vec<emp_integrations::NetLogEntry>> {
    let limit = validate::limit("limit", req.limit, validate::MAX_LIST)?;
    state.session()?;
    Ok(state.net.log().recent(limit))
}

/// `network_set_offline` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SetOfflineReq {
    offline: bool,
}

/// `network_set_offline` result.
#[derive(Debug, Serialize)]
pub struct OfflineState {
    offline: bool,
}

/// `network_set_offline({ offline })`: refuses every request (updater included) while on; persisted in the vault
/// settings when unlocked.
#[tauri::command]
pub async fn network_set_offline(app: AppHandle, req: SetOfflineReq) -> ApiResult<OfflineState> {
    let state = app.state::<AppState>();
    let offline = state.net.set_offline(req.offline);
    if let Some(store) = state.store_opt().filter(emp_store::Store::is_unlocked) {
        blocking(move || {
            store.settings_set_vault(&serde_json::json!({ "offline": offline }))?;
            Ok(())
        })
        .await?;
    }
    Ok(OfflineState { offline })
}

/// Delay before a restart once a restore finished (lets the job's `done` event reach the UI).
pub const RESTART_DELAY: Duration = Duration::from_millis(800);

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn zoom_stays_between_80_and_200_percent() {
        for (asked, given) in [(1.0, 1.0), (1.3, 1.3), (0.1, 0.8), (9.0, 2.0), (-1.0, 0.8)] {
            assert!((zoom_factor(asked) - given).abs() < f64::EPSILON, "{asked}");
        }
        assert!((zoom_factor(f64::NAN) - 1.0).abs() < f64::EPSILON);
        assert!((zoom_factor(f64::INFINITY) - 1.0).abs() < f64::EPSILON);
    }

    #[test]
    fn sanitises_suggested_names() {
        assert_eq!(
            sanitize_file_name("Notes/2026: Q1?.md"),
            "Notes-2026- Q1-.md"
        );
        assert_eq!(sanitize_file_name("..."), "Ultranote export");
        assert_eq!(sanitize_file_name("  "), "Ultranote export");
        assert_eq!(sanitize_file_name("../../etc/passwd"), "-..-etc-passwd");
        assert!(sanitize_file_name(&"a".repeat(500)).chars().count() <= 200);
    }

    #[test]
    fn validates_dialog_filters() {
        let ok = vec![DialogFilter {
            name: "Markdown".into(),
            extensions: vec!["md".into(), "markdown".into()],
        }];
        assert!(check_filters(&ok).is_ok());
        let bad = vec![DialogFilter {
            name: "x".into(),
            extensions: vec!["../x".into()],
        }];
        assert!(check_filters(&bad).is_err());
        let any = vec![DialogFilter {
            name: "All".into(),
            extensions: vec!["*".into()],
        }];
        assert!(check_filters(&any).is_ok());
    }

    fn release(tag: &str, url: Option<&str>) -> GithubRelease {
        GithubRelease {
            tag_name: tag.into(),
            html_url: url.map(str::to_owned),
            body: Some("## Fixes\n- Faster".into()),
            draft: false,
            prerelease: false,
        }
    }

    #[test]
    fn release_comparison() {
        let newer = compare_release(
            "1.0.0",
            &release(
                "v1.2.0",
                Some("https://github.com/devartin/ultra-note/releases/tag/v1.2.0"),
            ),
        );
        assert!(newer.available);
        assert_eq!(newer.version.as_deref(), Some("1.2.0"));
        assert_eq!(
            newer.url.as_deref(),
            Some("https://github.com/devartin/ultra-note/releases/tag/v1.2.0")
        );
        assert!(newer.notes.as_deref().unwrap().contains("Faster"));
        // Same, older, prerelease suffix ordering.
        assert!(!compare_release("1.2.0", &release("v1.2.0", None)).available);
        assert!(!compare_release("1.3.0", &release("1.2.9", None)).available);
        assert!(compare_release("1.0.0-beta.2", &release("1.0.0", None)).available);
        assert!(!compare_release("1.0.0", &release("1.0.0-rc.1", None)).available);
        // Garbage tags and foreign links.
        let odd = compare_release(
            "1.0.0",
            &release("nightly", Some("https://evil.example/releases/x")),
        );
        assert!(!odd.available);
        assert_eq!(odd.version, None);
        assert_eq!(
            odd.url.as_deref(),
            Some("https://github.com/devartin/ultra-note/releases/latest")
        );
        let mut pre = release("v9.0.0", None);
        pre.prerelease = true;
        assert!(!compare_release("1.0.0", &pre).available);
        // Long notes are shortened; the wire shape is camelCase.
        let mut long = release("v2.0.0", None);
        long.body = Some("x".repeat(5000));
        let r = compare_release("1.0.0", &long);
        assert!(r.notes.as_deref().unwrap().chars().count() <= MAX_NOTES_CHARS + 1);
        let wire = serde_json::to_value(&r).unwrap();
        assert_eq!(wire["available"], true);
        assert_eq!(wire["current"], "1.0.0");
        assert!(wire.get("url").is_some());
    }

    #[test]
    fn platform_flags() {
        assert!(["macos", "windows", "linux", "ios"].contains(&platform()));
        assert!(features(true).contains(&"keychain"));
        assert!(!features(false).contains(&"keychain"));
    }

    #[test]
    fn pick_purposes_map_to_grants() {
        assert_eq!(
            GrantPurpose::from(PickPurpose::Restore),
            GrantPurpose::Restore
        );
        let r: FilePickReq = serde_json::from_value(serde_json::json!({
            "purpose": "image", "filters": [], "multiple": false
        }))
        .unwrap();
        assert!(matches!(r.purpose, PickPurpose::Image));
        assert!(
            serde_json::from_value::<FilePickReq>(serde_json::json!({
                "purpose": "image", "filters": [], "multiple": false, "path": "/etc"
            }))
            .is_err()
        );
        assert!(!r.folder);
        let f: FilePickReq = serde_json::from_value(serde_json::json!({
            "purpose": "import", "filters": [], "multiple": false, "folder": true
        }))
        .unwrap();
        assert!(f.folder && matches!(f.purpose, PickPurpose::Import));
    }

    #[test]
    fn folder_picks_take_folders_and_file_picks_take_files() {
        let dir = std::env::temp_dir();
        let file = dir.join(format!("emp-pick-{}.md", std::process::id()));
        std::fs::write(&file, "# x").unwrap();
        assert!(picked_kind_ok(&dir, true));
        assert!(!picked_kind_ok(&dir, false));
        assert!(picked_kind_ok(&file, false));
        assert!(!picked_kind_ok(&file, true));
        std::fs::remove_file(&file).unwrap();
    }
}
