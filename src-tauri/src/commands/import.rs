//! Import commands (SPEC §11.3 "Backup, import, export", §9.16, §17.3–§17.5) and the file-staging helpers the other
//! domain modules share.
//!
//! ## Inspect, then import
//! Grants are single use (§9.14), but several flows read a file twice: `import_detect` → `import_*`,
//! `db_import_preview` → `db_import_csv`, `finance_import_start` → `db_import_csv` ("import as a table instead"). A
//! command that only *inspects* a file checks its grant with [`crate::grants::GrantRegistry::peek`] ([`peek_file`],
//! [`peek_head`]) without redeeming it; the importing command then redeems the same `grantId` ([`take_file`],
//! [`take_path`]). Nothing is kept in memory between the two.
//!
//! ## Undo
//! Every importer records an undo log in the store under an *import id*. Job results carry `importId`; in addition the
//! job id of the importing job is mapped to its import id so `import_undo({ importJobId })` accepts either.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock};

use emp_store::import::files::{FileRole, ImportFile, role_of};
use emp_store::import::{ImportKind, detect};
use emp_store::{Store, ZipLimits};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::{AppHandle, Manager, State, Webview};

use super::job_sink;
use crate::error::{ApiError, ApiResult, ErrorCode};
use crate::grants::{GrantMode, GrantPurpose};
use crate::jobs::{JobCtx, JobRef};
use crate::state::{AppState, blocking};
use crate::validate;

// ───────────────────────────────────────────────────────────────────────────── reading granted files

/// Read caps per kind of input (§9.16).
pub mod caps {
    /// CSV / TSV tables (the spec allows 1 GiB streaming; v1 reads tables in memory).
    pub const TABLE: u64 = 256 * 1024 * 1024;
    /// XLSX / ODS workbooks.
    pub const WORKBOOK: u64 = 256 * 1024 * 1024;
    /// Bank statements (CSV, OFX, QFX, QIF).
    pub const STATEMENT: u64 = 64 * 1024 * 1024;
    /// Calendar files.
    pub const ICS: u64 = 64 * 1024 * 1024;
    /// A single Markdown file.
    pub const MARKDOWN_FILE: u64 = 16 * 1024 * 1024;
    /// A Markdown folder (all files together).
    pub const MARKDOWN_FOLDER: u64 = 512 * 1024 * 1024;
    /// Files in a Markdown folder.
    pub const MARKDOWN_FOLDER_FILES: usize = 10_000;
    /// Notion export zips (the importer pre-scans the uncompressed size).
    pub const NOTION_ZIP: u64 = 512 * 1024 * 1024;
    /// Bytes read for format detection.
    pub const SNIFF: usize = 64 * 1024;
}

/// A file read from a grant (or from the staging area).
#[derive(Clone, Debug)]
pub struct InputFile {
    /// Display name (file name only).
    pub name: String,
    /// Content.
    pub bytes: Arc<Vec<u8>>,
}

/// Reads at most `max` bytes of a regular file; `TOO_LARGE` above that. The cap is enforced on the bytes actually
/// read, so a file that grows after the size check (or lies about its size) cannot exhaust memory.
pub fn read_capped(path: &Path, max: u64) -> ApiResult<Vec<u8>> {
    use std::io::Read;
    let too_large = || {
        ApiError::new(
            ErrorCode::TooLarge,
            format!("This file is larger than {} MB", max / (1024 * 1024)),
        )
    };
    if !std::fs::metadata(path)?.is_file() {
        return Err(ApiError::invalid("grantId", "choose a file, not a folder"));
    }
    let f = std::fs::File::open(path)?;
    let meta = f.metadata()?;
    if !meta.is_file() {
        return Err(ApiError::invalid("grantId", "choose a file, not a folder"));
    }
    if meta.len() > max {
        return Err(too_large());
    }
    let mut out = Vec::with_capacity(usize::try_from(meta.len()).unwrap_or(0));
    f.take(max.saturating_add(1)).read_to_end(&mut out)?;
    if out.len() as u64 > max {
        return Err(too_large());
    }
    Ok(out)
}

/// Reads at most `max` bytes from the start of a regular file (format sniffing).
pub fn read_head(path: &Path, max: usize) -> ApiResult<Vec<u8>> {
    use std::io::Read;
    let f = std::fs::File::open(path)?;
    if !f.metadata()?.is_file() {
        return Err(ApiError::invalid("grantId", "choose a file, not a folder"));
    }
    let mut out = Vec::with_capacity(max.min(1 << 20));
    f.take(max as u64).read_to_end(&mut out)?;
    Ok(out)
}

/// Redeems `grant_id` for one of `purposes` and reads the file (≤ `max` bytes).
pub fn take_file(
    state: &AppState,
    grant_id: &str,
    purposes: &[GrantPurpose],
    max: u64,
) -> ApiResult<InputFile> {
    validate::grant_id("grantId", grant_id)?;
    let g = state.grants.take_any(grant_id, purposes, GrantMode::Read)?;
    let bytes = read_capped(&g.path, max)?;
    Ok(InputFile {
        name: g.display_name,
        bytes: Arc::new(bytes),
    })
}

/// Reads the file of `grant_id` (≤ `max` bytes) **without** redeeming the grant, for commands that inspect a file
/// before the import that redeems it.
pub fn peek_file(
    state: &AppState,
    grant_id: &str,
    purposes: &[GrantPurpose],
    max: u64,
) -> ApiResult<InputFile> {
    let g = state.grants.peek_any(grant_id, purposes, GrantMode::Read)?;
    let bytes = read_capped(&g.path, max)?;
    Ok(InputFile {
        name: g.display_name,
        bytes: Arc::new(bytes),
    })
}

/// The path and display name of a read grant (file or folder) **without** redeeming it.
pub fn peek_head(state: &AppState, grant_id: &str) -> ApiResult<(PathBuf, String)> {
    let g = state
        .grants
        .peek_any(grant_id, &[GrantPurpose::Import], GrantMode::Read)?;
    Ok((g.path, g.display_name))
}

/// Redeems a read grant that may name a folder; returns the path.
pub fn take_path(state: &AppState, grant_id: &str) -> ApiResult<(PathBuf, String)> {
    validate::grant_id("grantId", grant_id)?;
    let g = state
        .grants
        .take_any(grant_id, &[GrantPurpose::Import], GrantMode::Read)?;
    Ok((g.path, g.display_name))
}

/// Redeems a write grant issued by `file_save_grant({ purpose: 'export' })`.
pub fn take_export_target(state: &AppState, grant_id: &str) -> ApiResult<PathBuf> {
    validate::grant_id("grantId", grant_id)?;
    Ok(state
        .grants
        .take_any(
            grant_id,
            &[GrantPurpose::Export, GrantPurpose::Backup],
            GrantMode::Write,
        )?
        .path)
}

/// Writes `bytes` to `path` atomically (temp file in the same directory, then rename).
pub fn write_atomic(path: &Path, bytes: &[u8]) -> ApiResult<()> {
    let dir = path
        .parent()
        .ok_or_else(|| ApiError::invalid("grantId", "invalid target"))?;
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| ApiError::invalid("grantId", "invalid target"))?;
    let tmp = dir.join(format!(".{name}.emp-tmp"));
    std::fs::write(&tmp, bytes)?;
    if let Err(e) = std::fs::rename(&tmp, path) {
        let _ = std::fs::remove_file(&tmp);
        return Err(e.into());
    }
    Ok(())
}

/// The current time in unix ms.
#[must_use]
pub fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

/// Maps a job body error (running inside `catch_panics`) so a cancelled job reports `CANCELLED`.
pub fn cancelled_or(ctx: &JobCtx, e: ApiError) -> ApiError {
    if ctx.is_cancelled() {
        ApiError::new(ErrorCode::Cancelled, "Cancelled")
    } else {
        e
    }
}

// ───────────────────────────────────────────────────────────────────────────── undo bookkeeping

/// A cell an import job fills with its import id.
pub type ImportCell = Arc<Mutex<Option<String>>>;

static JOB_IMPORTS: LazyLock<Mutex<HashMap<String, ImportCell>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
/// Remembered job → import mappings.
const MAX_JOB_IMPORTS: usize = 256;

/// A cell an import job fills with its import id; register it with [`remember_job`].
#[must_use]
pub fn import_cell() -> Arc<Mutex<Option<String>>> {
    Arc::new(Mutex::new(None))
}

/// Associates a job id with the import id its body writes into `cell`.
pub fn remember_job(job: &JobRef, cell: Arc<Mutex<Option<String>>>) {
    let mut m = JOB_IMPORTS.lock();
    if m.len() >= MAX_JOB_IMPORTS {
        m.retain(|_, c| c.lock().is_some());
        if m.len() >= MAX_JOB_IMPORTS
            && let Some(k) = m.keys().next().cloned()
        {
            m.remove(&k);
        }
    }
    m.insert(job.job_id.clone(), cell);
}

/// The import id for `id` (a job id of an import job, or an import id itself).
#[must_use]
pub fn resolve_import_id(id: &str) -> String {
    JOB_IMPORTS
        .lock()
        .get(id)
        .and_then(|c| c.lock().clone())
        .unwrap_or_else(|| id.to_owned())
}

// ───────────────────────────────────────────────────────────────────────────── import_detect

/// A `{ grantId }` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GrantReq {
    /// The file grant.
    pub grant_id: String,
}

/// `import_detect` result.
#[derive(Debug, Serialize)]
pub struct DetectDto {
    kind: &'static str,
    details: Value,
}

/// The wire name of an [`ImportKind`].
#[must_use]
pub fn kind_name(k: ImportKind) -> &'static str {
    match k {
        ImportKind::Markdown => "markdown",
        ImportKind::Document => "document",
        ImportKind::MarkdownFolder => "markdown_folder",
        ImportKind::NotionZip => "notion_zip",
        ImportKind::Csv => "csv",
        ImportKind::Xlsx => "xlsx",
        ImportKind::Ofx => "ofx",
        ImportKind::Qfx => "qfx",
        ImportKind::Qif => "qif",
        ImportKind::Ics => "ics",
        ImportKind::Empbackup => "empbackup",
        ImportKind::Unknown => "unknown",
    }
}

fn is_markdown_name(name: &str) -> bool {
    let l = name.to_ascii_lowercase();
    l.ends_with(".md") || l.ends_with(".markdown") || l.ends_with(".mdown")
}

/// A zip entry a folder import would not see: hidden files and folders (`.obsidian/`, `.trash/`) and macOS's
/// `__MACOSX/` resource forks.
fn hidden_zip_entry(path: &str) -> bool {
    path.split(['/', '\\'])
        .any(|c| c.starts_with('.') || c == "__MACOSX")
}

/// What the files of a folder or zip become.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
struct Inside {
    files: usize,
    notes: usize,
    tables: usize,
    workbooks: usize,
}

impl Inside {
    fn of<'a>(names: impl Iterator<Item = &'a str>) -> Self {
        let mut n = Self::default();
        for name in names {
            n.files += 1;
            match role_of(name) {
                FileRole::Note => n.notes += 1,
                FileRole::Table => n.tables += 1,
                FileRole::Workbook => n.workbooks += 1,
                FileRole::Other => {}
            }
        }
        n
    }

    fn any(self) -> bool {
        self.notes + self.tables + self.workbooks > 0
    }

    /// `markdownFiles` (its first name) counts every file that becomes a page.
    fn details(self, mut v: Value) -> Value {
        v["files"] = json!(self.files);
        v["markdownFiles"] = json!(self.notes);
        v["tables"] = json!(self.tables);
        v["workbooks"] = json!(self.workbooks);
        v
    }
}

/// What is in the zip at `path`, from its entry list (hidden entries left out); `None` when it is not a readable zip.
fn zip_inside(path: &Path) -> Option<Inside> {
    let names = emp_store::import::zipfs::path_file_names(path, caps::MARKDOWN_FOLDER_FILES + 1)?;
    let shown = names.iter().map(String::as_str);
    Some(Inside::of(shown.filter(|n| !hidden_zip_entry(n))))
}

/// The files of a zip of Markdown (an Obsidian vault or any folder of notes, zipped), read as that folder would be:
/// everything lands under one top page, the zip's own folder when all its entries are in one, else a page named after
/// the zip. Hidden entries and files too big for a page are left out, as a folder import leaves them out.
fn zip_markdown_files(name: &str, bytes: &[u8]) -> ApiResult<Vec<ImportFile>> {
    let zip = emp_store::import::zipfs::ZipFs::open(bytes, &ZipLimits::DEFAULT)?;
    let too_large = || ApiError::new(ErrorCode::TooLarge, "This zip is too large");
    let mut total = 0u64;
    let mut out = Vec::new();
    for (path, data) in zip.files {
        if hidden_zip_entry(&path) || data.len() as u64 > caps::MARKDOWN_FILE * 4 {
            continue;
        }
        total += data.len() as u64;
        if total > caps::MARKDOWN_FOLDER || out.len() >= caps::MARKDOWN_FOLDER_FILES {
            return Err(too_large());
        }
        out.push(ImportFile { path, bytes: data });
    }
    let top_of = |p: &str| p.split_once('/').map(|(t, _)| t.to_owned());
    let root = out.first().and_then(|f| top_of(&f.path));
    let in_one_folder = root
        .as_ref()
        .is_some_and(|r| out.iter().all(|f| top_of(&f.path).as_ref() == Some(r)));
    if !in_one_folder {
        let stem = name.trim();
        let stem = stem
            .strip_suffix(".zip")
            .or_else(|| stem.strip_suffix(".ZIP"))
            .unwrap_or(stem)
            .trim();
        let stem = if stem.is_empty() || stem == "." || stem == ".." {
            "Imported notes"
        } else {
            stem
        };
        for f in &mut out {
            f.path = format!("{stem}/{}", f.path);
        }
    }
    Ok(out)
}

/// Walks a folder (no symlinks, bounded) and returns relative paths of the regular files in it.
pub fn walk_folder(root: &Path, max_files: usize) -> ApiResult<Vec<(String, PathBuf)>> {
    let mut out = Vec::new();
    let mut stack = vec![(root.to_path_buf(), 0usize)];
    while let Some((dir, depth)) = stack.pop() {
        for e in std::fs::read_dir(&dir)?.flatten() {
            let p = e.path();
            let Ok(meta) = p.symlink_metadata() else {
                continue;
            };
            let Some(name) = p.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            if name.starts_with('.') || meta.file_type().is_symlink() {
                continue;
            }
            if meta.is_dir() {
                if depth < 32 {
                    stack.push((p, depth + 1));
                }
                continue;
            }
            if meta.is_file() {
                let rel = p
                    .strip_prefix(root)
                    .map_err(|_| ApiError::internal("walk"))?
                    .components()
                    .filter_map(|c| c.as_os_str().to_str())
                    .collect::<Vec<_>>()
                    .join("/");
                out.push((rel, p));
                if out.len() > max_files {
                    return Err(ApiError::new(
                        ErrorCode::TooLarge,
                        format!("This folder has more than {max_files} files"),
                    ));
                }
            }
        }
    }
    out.sort();
    Ok(out)
}

/// `import_detect({ grantId }) → { kind, details }`. The grant is only peeked: the import that follows redeems the
/// same `grantId`. `details.grantId` (folders) echoes it for callers that read it from there.
#[tauri::command]
pub async fn import_detect(app: AppHandle, req: GrantReq) -> ApiResult<DetectDto> {
    validate::grant_id("grantId", &req.grant_id)?;
    blocking(move || {
        let state = app.state::<AppState>();
        state.session()?;
        let (path, name) = peek_head(&state, &req.grant_id)?;
        if path.is_dir() {
            let files = walk_folder(&path, caps::MARKDOWN_FOLDER_FILES)?;
            let inside = Inside::of(files.iter().map(|(r, _)| r.as_str()));
            let kind = if inside.any() {
                ImportKind::MarkdownFolder
            } else {
                ImportKind::Unknown
            };
            return Ok(DetectDto {
                kind: kind_name(kind),
                details: inside.details(json!({ "name": name, "grantId": req.grant_id })),
            });
        }
        let size = std::fs::metadata(&path)?.len();
        let head = read_head(&path, caps::SNIFF)?;
        let mut kind = detect(&name, &head);
        if kind == ImportKind::Unknown && is_markdown_name(&name) {
            kind = ImportKind::Markdown;
        }
        // A Notion export whose first entry is a plain folder: look through the whole entry list.
        if kind == ImportKind::Unknown
            && head.starts_with(b"PK\x03\x04")
            && emp_store::import::zipfs::path_looks_like_notion(&path)
        {
            kind = ImportKind::NotionZip;
        }
        // Any other zip: a zipped folder of Markdown files (an Obsidian vault, say) imports as that folder would;
        // `details.zip` with `markdownFiles: 0` lets the dialog say what such a zip is missing.
        if kind == ImportKind::Unknown && head.starts_with(b"PK\x03\x04") {
            let inside = zip_inside(&path).unwrap_or_default();
            if inside.any() {
                kind = ImportKind::MarkdownFolder;
            }
            return Ok(DetectDto {
                kind: kind_name(kind),
                details: inside.details(json!({ "name": name, "size": size, "zip": true })),
            });
        }
        Ok(DetectDto {
            kind: kind_name(kind),
            details: json!({ "name": name, "size": size }),
        })
    })
    .await
}

// ───────────────────────────────────────────────────────────────────────────── import_markdown

/// `import_markdown` / `import_notion` request.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TreeImportReq {
    grant_id: String,
    workspace_id: String,
    parent_id: Option<String>,
    on_event: tauri::ipc::JavaScriptChannelId,
}

/// `import_markdown` result.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MarkdownDto {
    pages: usize,
    databases: usize,
    rows: usize,
    sheets: usize,
    warnings: Vec<String>,
    import_id: String,
    /// The pages made at the top of the import (one for a single file: the dialog offers to open it).
    root_ids: Vec<String>,
}

fn markdown_files(state: &AppState, grant_id: &str) -> ApiResult<Vec<ImportFile>> {
    let (path, name) = take_path(state, grant_id)?;
    if path.is_file() {
        // A zipped folder (`import_detect` reports it as `markdown_folder`); a Word document is a zip as well.
        if role_of(&name) != FileRole::Note && read_head(&path, 4)?.starts_with(b"PK\x03\x04") {
            return zip_markdown_files(&name, &read_capped(&path, caps::NOTION_ZIP)?);
        }
        let cap = if role_of(&name) == FileRole::Note && !is_markdown_name(&name) {
            caps::MARKDOWN_FILE * 4
        } else {
            caps::MARKDOWN_FILE
        };
        let bytes = read_capped(&path, cap)?;
        return Ok(vec![ImportFile { path: name, bytes }]);
    }
    let mut total = 0u64;
    let mut out = Vec::new();
    // The folder itself becomes the top page, named after it, with its notes and sub-folders under it (as a Notion
    // import lands as one page): a vault of hundreds of notes doesn't spill into the top of Documents.
    let top = name.trim().trim_matches('/');
    for (rel, p) in walk_folder(&path, caps::MARKDOWN_FOLDER_FILES)? {
        let rel = if top.is_empty() || top == "." || top == ".." {
            rel
        } else {
            format!("{top}/{rel}")
        };
        let len = std::fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
        total += len;
        if total > caps::MARKDOWN_FOLDER {
            return Err(ApiError::new(
                ErrorCode::TooLarge,
                "This folder is too large",
            ));
        }
        // Attachments of a Markdown folder are capped like single files; bigger files are skipped by the importer.
        if len > caps::MARKDOWN_FILE * 4 {
            continue;
        }
        // Capped on the bytes read as well: a file may grow after the walk or report a size of 0.
        let bytes = match read_capped(&p, caps::MARKDOWN_FILE * 4) {
            Ok(b) => b,
            Err(e) if e.code == ErrorCode::TooLarge => continue,
            Err(e) => return Err(e),
        };
        total += (bytes.len() as u64).saturating_sub(len);
        if total > caps::MARKDOWN_FOLDER {
            return Err(ApiError::new(
                ErrorCode::TooLarge,
                "This folder is too large",
            ));
        }
        out.push(ImportFile { path: rel, bytes });
    }
    Ok(out)
}

/// `import_markdown({ grantId, workspaceId, parentId, onEvent })` (job) ⇒ `{ pages, databases, rows, sheets, warnings,
/// importId, rootIds }`: a Markdown, text, Word or web page file, or a folder or zip of them (with their pictures, CSV
/// files as databases and Excel files as spreadsheets) under `parentId`.
#[tauri::command]
pub async fn import_markdown(
    webview: Webview,
    state: State<'_, AppState>,
    req: TreeImportReq,
) -> ApiResult<JobRef> {
    validate::grant_id("grantId", &req.grant_id)?;
    validate::id("workspaceId", &req.workspace_id)?;
    validate::opt_id("parentId", req.parent_id.as_deref())?;
    let store = state.session()?;
    let sink = job_sink(&webview, &req.on_event);
    let app = webview.app_handle().clone();
    let cell = import_cell();
    let out = Arc::clone(&cell);
    let job = state
        .jobs
        .spawn("import_markdown", true, store.now(), sink, move |ctx| {
            let state = app.state::<AppState>();
            ctx.report(0, 0, Some("Reading"));
            let files = markdown_files(&state, &req.grant_id)?;
            let r = store
                .import_markdown(&req.workspace_id, req.parent_id.as_deref(), files, ctx)
                .map_err(|e| cancelled_or(ctx, e.into()))?;
            *out.lock() = Some(r.import_id.clone());
            Ok(MarkdownDto {
                pages: r.pages,
                databases: r.databases,
                rows: r.rows,
                sheets: r.sheets,
                warnings: r.warnings,
                import_id: r.import_id,
                root_ids: r.root_ids,
            })
        });
    remember_job(&job, cell);
    Ok(job)
}

/// `import_notion({ grantId, workspaceId, parentId, onEvent })` (job) ⇒ `{ pages, databases, rows, assets, unresolved,
/// warnings, importId }`: a Notion "Markdown & CSV" or "HTML" export zip.
#[tauri::command]
pub async fn import_notion(
    webview: Webview,
    state: State<'_, AppState>,
    req: TreeImportReq,
) -> ApiResult<JobRef> {
    validate::grant_id("grantId", &req.grant_id)?;
    validate::id("workspaceId", &req.workspace_id)?;
    validate::opt_id("parentId", req.parent_id.as_deref())?;
    let store = state.session()?;
    let sink = job_sink(&webview, &req.on_event);
    let app = webview.app_handle().clone();
    let cell = import_cell();
    let out = Arc::clone(&cell);
    let job = state
        .jobs
        .spawn("import_notion", true, store.now(), sink, move |ctx| {
            let state = app.state::<AppState>();
            ctx.report(0, 0, Some("Reading"));
            let f = take_file(
                &state,
                &req.grant_id,
                &[GrantPurpose::Import],
                caps::NOTION_ZIP,
            )?;
            let r = store
                .import_notion(
                    &req.workspace_id,
                    req.parent_id.as_deref(),
                    &f.bytes,
                    ZipLimits::DEFAULT,
                    ctx,
                )
                .map_err(|e| cancelled_or(ctx, e.into()))?;
            *out.lock() = Some(r.import_id.clone());
            Ok(r)
        });
    remember_job(&job, cell);
    Ok(job)
}

// ───────────────────────────────────────────────────────────────────────────── import_ics

/// `import_ics.target`.
#[derive(Debug, Deserialize)]
#[serde(untagged)]
pub enum IcsTarget {
    /// The local calendar (`'calendar'`).
    Calendar(CalendarLiteral),
    /// Rows of a database with a date property.
    Database {
        /// Database id.
        #[serde(rename = "databaseId")]
        database_id: String,
    },
}

/// The literal `'calendar'`.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CalendarLiteral {
    /// Local calendar.
    Calendar,
}

/// `import_ics` request.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct IcsImportReq {
    grant_id: String,
    target: IcsTarget,
    on_event: tauri::ipc::JavaScriptChannelId,
}

/// `import_ics({ grantId, target: 'calendar'|{ databaseId }, onEvent })` (job) ⇒ `{ events, importId? }`.
///
/// `'calendar'` keeps the file as a local read-only calendar served by `calendar_events` (source `ics`); a database
/// target appends one row per event (title, date range, description/location when such properties exist).
#[tauri::command]
pub async fn import_ics(
    webview: Webview,
    state: State<'_, AppState>,
    req: IcsImportReq,
) -> ApiResult<JobRef> {
    validate::grant_id("grantId", &req.grant_id)?;
    if let IcsTarget::Database { database_id } = &req.target {
        validate::id("target.databaseId", database_id)?;
    }
    let store = state.session()?;
    let sink = job_sink(&webview, &req.on_event);
    let app = webview.app_handle().clone();
    let cell = import_cell();
    let out = Arc::clone(&cell);
    let job = state
        .jobs
        .spawn("import_ics", true, store.now(), sink, move |ctx| {
            let state = app.state::<AppState>();
            ctx.report(0, 2, Some("Reading"));
            let f = take_file(&state, &req.grant_id, &[GrantPurpose::Import], caps::ICS)?;
            let cal = crate::jobs::catch_panics(|| {
                emp_integrations::ics::parse_ics(
                    &f.bytes,
                    &emp_integrations::ics::IcsLimits::default(),
                )
            })
            .map_err(|_| ApiError::invalid("grantId", "This calendar file couldn’t be read"))??;
            ctx.check_cancelled()?;
            ctx.report(1, 2, Some("Importing"));
            let result = match req.target {
                IcsTarget::Calendar(_) => {
                    let n = super::ics::store_local_calendar(&store, &f.name, &cal)?;
                    json!({ "events": n })
                }
                IcsTarget::Database { database_id } => {
                    let (n, import_id) =
                        super::ics::import_into_database(&store, &database_id, &cal)?;
                    *out.lock() = Some(import_id.clone());
                    json!({ "events": n, "importId": import_id })
                }
            };
            ctx.report(2, 2, Some("Done"));
            Ok(result)
        });
    remember_job(&job, cell);
    Ok(job)
}

// ───────────────────────────────────────────────────────────────────────────── import_undo

/// `import_undo` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UndoReq {
    import_job_id: String,
}

/// `import_undo` result.
#[derive(Debug, Serialize)]
pub struct UndoDto {
    removed: usize,
}

/// `import_undo({ importJobId }) → { removed }`: removes everything an import created. Accepts the job id of the
/// import job or the `importId` from its result.
#[tauri::command]
pub async fn import_undo(app: AppHandle, req: UndoReq) -> ApiResult<UndoDto> {
    validate::id("importJobId", &req.import_job_id)?;
    blocking(move || {
        let store: Store = app.state::<AppState>().session()?;
        let id = resolve_import_id(&req.import_job_id);
        let removed = match super::ics::undo_rows(&store, &id)? {
            Some(n) => n,
            None => store.import_undo(&id)?,
        };
        Ok(UndoDto { removed })
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn read_head_reads_only_the_start() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("x.csv");
        std::fs::write(&p, vec![b'a'; 100]).unwrap();
        assert_eq!(read_head(&p, 10).unwrap().len(), 10);
        assert_eq!(read_head(&p, 1_000).unwrap().len(), 100);
        assert!(read_head(dir.path(), 10).is_err());
    }

    #[test]
    fn kind_names_match_the_contract() {
        assert_eq!(kind_name(ImportKind::NotionZip), "notion_zip");
        assert_eq!(kind_name(ImportKind::MarkdownFolder), "markdown_folder");
        assert_eq!(kind_name(ImportKind::Empbackup), "empbackup");
    }

    /// `/proc` files report a size of 0 but have content: the cap must hold on the bytes read, not the metadata.
    #[cfg(target_os = "linux")]
    #[test]
    fn read_capped_enforces_cap_on_bytes_read() {
        let p = Path::new("/proc/self/status");
        if std::fs::metadata(p).map(|m| m.len()).unwrap_or(1) != 0 {
            return;
        }
        assert_eq!(read_capped(p, 16).unwrap_err().code, ErrorCode::TooLarge);
        assert!(!read_capped(p, 1024 * 1024).unwrap().is_empty());
    }

    #[test]
    fn read_capped_rejects_large_files() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("x.csv");
        std::fs::write(&p, b"0123456789").unwrap();
        assert_eq!(read_capped(&p, 100).unwrap().len(), 10);
        assert_eq!(read_capped(&p, 5).unwrap_err().code, ErrorCode::TooLarge);
        assert_eq!(
            read_capped(dir.path(), 100).unwrap_err().code,
            ErrorCode::Invalid
        );
    }

    #[test]
    fn walks_folders_without_hidden_files() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("sub")).unwrap();
        std::fs::write(dir.path().join("a.md"), b"# A").unwrap();
        std::fs::write(dir.path().join("sub/b.md"), b"# B").unwrap();
        std::fs::write(dir.path().join(".hidden"), b"x").unwrap();
        let files: Vec<String> = walk_folder(dir.path(), 10)
            .unwrap()
            .into_iter()
            .map(|(r, _)| r)
            .collect();
        assert_eq!(files, vec!["a.md".to_owned(), "sub/b.md".to_owned()]);
        assert_eq!(
            walk_folder(dir.path(), 1).unwrap_err().code,
            ErrorCode::TooLarge
        );
    }

    #[test]
    fn writes_atomically() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("out.csv");
        write_atomic(&p, b"a,b").unwrap();
        assert_eq!(std::fs::read(&p).unwrap(), b"a,b");
        assert!(!dir.path().join(".out.csv.emp-tmp").exists());
    }

    /// Files of a zip, and how many of them are notes.
    fn files_and_notes(path: &Path) -> Option<(usize, usize)> {
        zip_inside(path).map(|i| (i.files, i.notes))
    }

    #[test]
    fn a_zipped_markdown_folder_reads_like_the_folder() {
        let dir = tempfile::tempdir().unwrap();
        let vault = dir.path().join("vault");
        std::fs::create_dir_all(vault.join("Garden plan/.obsidian")).unwrap();
        std::fs::create_dir_all(vault.join("Garden plan/Beds")).unwrap();
        std::fs::write(vault.join("Garden plan/Welcome.md"), b"# Welcome").unwrap();
        std::fs::write(vault.join("Garden plan/Beds/Tomatoes.md"), b"# Tomatoes").unwrap();
        std::fs::write(vault.join("Garden plan/Beds/bed.png"), b"png").unwrap();
        std::fs::write(vault.join("Garden plan/.obsidian/app.json"), b"{}").unwrap();
        let zip = dir.path().join("Garden plan.zip");
        emp_store::import::zipfs::zip_dir(&vault, &zip).unwrap();

        // The entry list alone says what it is: 3 files, 2 of them Markdown (the hidden settings don't count).
        assert_eq!(files_and_notes(&zip), Some((3, 2)));
        // All entries sit in one folder: that folder is the top page.
        let files = zip_markdown_files("Garden plan.zip", &std::fs::read(&zip).unwrap()).unwrap();
        let paths: Vec<&str> = files.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(
            paths,
            vec![
                "Garden plan/Beds/Tomatoes.md",
                "Garden plan/Beds/bed.png",
                "Garden plan/Welcome.md"
            ]
        );

        // Loose notes at the top of the zip go under a page named after the zip.
        let loose = dir.path().join("loose");
        std::fs::create_dir_all(&loose).unwrap();
        std::fs::write(loose.join("a.md"), b"# A").unwrap();
        std::fs::write(loose.join("b.md"), b"# B").unwrap();
        let zip2 = dir.path().join("Notes.zip");
        emp_store::import::zipfs::zip_dir(&loose, &zip2).unwrap();
        let files = zip_markdown_files("Notes.zip", &std::fs::read(&zip2).unwrap()).unwrap();
        let paths: Vec<&str> = files.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(paths, vec!["Notes/a.md", "Notes/b.md"]);

        // A zip without Markdown counts none; a file that is not a zip is not counted at all.
        let other = dir.path().join("other");
        std::fs::create_dir_all(&other).unwrap();
        std::fs::write(other.join("photo.jpg"), b"jpg").unwrap();
        let zip3 = dir.path().join("Photos.zip");
        emp_store::import::zipfs::zip_dir(&other, &zip3).unwrap();
        assert_eq!(files_and_notes(&zip3), Some((1, 0)));
        assert_eq!(files_and_notes(&vault.join("Garden plan/Welcome.md")), None);
        assert!(hidden_zip_entry("__MACOSX/Garden plan/._Welcome.md"));
        assert!(!hidden_zip_entry("Garden plan/Welcome.md"));
    }

    #[test]
    fn job_ids_resolve_to_import_ids() {
        let cell = import_cell();
        let job = JobRef {
            job_id: "job-1".into(),
        };
        remember_job(&job, Arc::clone(&cell));
        assert_eq!(resolve_import_id("job-1"), "job-1");
        *cell.lock() = Some("imp-9".into());
        assert_eq!(resolve_import_id("job-1"), "imp-9");
        assert_eq!(resolve_import_id("imp-9"), "imp-9");
    }
}
