//! Export commands (SPEC §11.3 "Backup, import, export", §17.5).
//!
//! * `export_pages` writes Markdown (with front matter and relative asset links) or JSON for the chosen pages to the
//!   file the user chose: a `.zip` with the folder layout (spreadsheets as `.xlsx`, databases as CSV), one `.json`,
//!   or one `.md`. PDF is printed by the frontend (`page_print`); this command returns `UNSUPPORTED` for it (§11.3).
//! * `export_everything` *(reauth)* writes a portable folder: every page and row as Markdown with its files, every
//!   database as CSV and every workbook as XLSX, grouped by workspace; every calendar as `.ics`; and a `manifest.json`
//!   that counts them.

use std::collections::{BTreeMap, HashSet};
use std::path::{Path, PathBuf};

use emp_integrations::ics::{ExportCalendar, IcsDateTime, IcsEvent, generate_ics};
use emp_store::Store;
use emp_store::backup::export::{ExportFormat, ExportOptions, safe_file_name};
use emp_store::model::PageKind;
use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{State, Webview};

use super::import::{cancelled_or, take_export_target};
use super::{google, ics, job_sink};
use crate::error::{ApiError, ApiResult};
use crate::jobs::{JobCtx, JobRef};
use crate::state::AppState;
use crate::validate;

/// Export formats on the wire.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum PageFormat {
    /// Markdown.
    Markdown,
    /// JSON (TipTap documents).
    Json,
    /// PDF (printed by the frontend; `UNSUPPORTED` here).
    Pdf,
}

/// `export_pages` request.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ExportPagesReq {
    page_ids: Vec<String>,
    format: PageFormat,
    include_children: bool,
    include_assets: bool,
    grant_id: String,
    on_event: tauri::ipc::JavaScriptChannelId,
}

/// Creates the export folder at a save-grant path (an existing non-empty folder is refused).
pub fn export_dir(path: &Path) -> ApiResult<PathBuf> {
    let dir = match path.extension().and_then(|e| e.to_str()) {
        Some("zip" | "md" | "json" | "emp") => path.with_extension(""),
        _ => path.to_path_buf(),
    };
    if dir.exists() {
        let empty = std::fs::read_dir(&dir)
            .map(|mut d| d.next().is_none())
            .unwrap_or(false);
        if !dir.is_dir() || !empty {
            return Err(ApiError::invalid(
                "grantId",
                "Choose a new folder name for the export",
            ));
        }
    }
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}

/// SPEC §9.10 "export unencrypted data": a plaintext export out of an **encrypted** vault (`export_pages`,
/// `db_export`, `sheet_export`) needs the 5-minute re-auth window. Unencrypted vaults have nothing to protect.
pub fn require_export_reauth(store: &Store) -> ApiResult<()> {
    if store.is_encrypted()? {
        store.require_reauth()?;
    }
    Ok(())
}

/// Total size of the regular files under `dir` (no symlinks followed).
#[must_use]
pub fn dir_size(dir: &Path) -> u64 {
    let mut total = 0;
    let mut stack = vec![dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&d) else {
            continue;
        };
        for e in rd.flatten() {
            let Ok(m) = e.path().symlink_metadata() else {
                continue;
            };
            if m.is_dir() {
                stack.push(e.path());
            } else if m.is_file() {
                total += m.len();
            }
        }
    }
    total
}

/// Every regular file under `dir`, relative, sorted.
fn files_under(dir: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let mut stack = vec![dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&d) else {
            continue;
        };
        for e in rd.flatten() {
            let p = e.path();
            let Ok(m) = p.symlink_metadata() else {
                continue;
            };
            if m.is_dir() {
                stack.push(p);
            } else if m.is_file()
                && let Ok(rel) = p.strip_prefix(dir)
            {
                out.push(rel.to_path_buf());
            }
        }
    }
    out.sort();
    out
}

/// The page id in a Markdown export's front matter (`id: …` in the leading `---` block).
fn front_matter_id(path: &Path) -> Option<String> {
    use std::io::Read;
    let mut head = vec![0u8; 2048];
    let n = std::fs::File::open(path).ok()?.read(&mut head).ok()?;
    let text = String::from_utf8_lossy(&head[..n]);
    let body = text.strip_prefix("---\n")?;
    let end = body.find("\n---")?;
    body[..end]
        .lines()
        .find_map(|l| l.strip_prefix("id: "))
        .map(|v| v.trim().to_owned())
}

/// Spreadsheets in a page export are written as `.xlsx` files beside their `.md`, which becomes a short page linking
/// to the workbook (so links to the spreadsheet from other exported pages keep working). Returns the number of
/// workbooks written.
fn sheets_as_xlsx(store: &Store, dir: &Path) -> ApiResult<usize> {
    let mut stubs: Vec<(PathBuf, String)> = Vec::new();
    for rel in files_under(dir) {
        if rel.extension().and_then(|e| e.to_str()) != Some("md") {
            continue;
        }
        let path = dir.join(&rel);
        if let Some(id) = front_matter_id(&path) {
            stubs.push((path, id));
        }
    }
    let mut n = 0;
    for chunk in stubs.chunks(1_000) {
        let ids: Vec<String> = chunk.iter().map(|(_, id)| id.clone()).collect();
        let sheets: HashSet<String> = store
            .page_get_meta(&ids)?
            .into_iter()
            .filter(|m| m.kind == PageKind::Sheet)
            .map(|m| m.id)
            .collect();
        for (path, id) in chunk {
            if !sheets.contains(id) {
                continue;
            }
            let bytes = store.sheet_export(id, "xlsx", None)?;
            let xlsx = path.with_extension("xlsx");
            std::fs::write(&xlsx, bytes)?;
            let text = std::fs::read_to_string(path)?;
            let front = text
                .strip_prefix("---\n")
                .and_then(|t| t.find("\n---\n").map(|i| &text[..i + 9]))
                .unwrap_or("");
            let file = xlsx
                .file_name()
                .map(|f| f.to_string_lossy().into_owned())
                .unwrap_or_default();
            let link = file
                .replace(' ', "%20")
                .replace('(', "%28")
                .replace(')', "%29");
            std::fs::write(path, format!("{front}\nSpreadsheet: [{file}]({link})\n"))?;
            n += 1;
        }
    }
    Ok(n)
}

/// Pages (and, with `include_children`, their descendants) depth first, skipping trashed pages.
fn pages_in_order(
    store: &Store,
    ids: &[String],
    include_children: bool,
) -> ApiResult<Vec<emp_store::model::PageMeta>> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    let mut stack: Vec<_> = store.page_get_meta(ids)?.into_iter().rev().collect();
    while let Some(m) = stack.pop() {
        if !seen.insert(m.id.clone()) || m.deleted_at.is_some() {
            continue;
        }
        if include_children {
            let kids = store.page_children(&m.workspace_id, Some(&m.id))?;
            stack.extend(kids.into_iter().rev());
        }
        out.push(m);
    }
    Ok(out)
}

/// Copies `from` into `to` without replacing files that already exist there.
fn merge_dir(from: &Path, to: &Path) -> ApiResult<usize> {
    let mut n = 0;
    for rel in files_under(from) {
        let dest = to.join(&rel);
        if dest.exists() {
            continue;
        }
        if let Some(p) = dest.parent() {
            std::fs::create_dir_all(p)?;
        }
        std::fs::copy(from.join(&rel), &dest)?;
        n += 1;
    }
    Ok(n)
}

/// Writes a page export to `target`, matching what the user chose in the save dialog:
///
/// * `*.zip`: the folder layout (pages as Markdown or JSON, sub-pages in folders, databases as CSV plus row
///   files, spreadsheets as `.xlsx`, `assets/`) in one archive.
/// * `*.json`: one JSON file with every exported page (`{ format: "emp-pages", version, pages: [{meta, doc}] }`).
/// * any other name (`*.md`): one Markdown file. Images go to an `assets/` folder beside it; sub-pages, when there
///   are any, are appended as sections (choose `.zip` to keep them as separate files).
fn write_page_export(
    store: &Store,
    req: &ExportPagesReq,
    format: ExportFormat,
    target: &Path,
    ctx: &JobCtx,
) -> ApiResult<usize> {
    let ext = target
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if ext == "json" || (format == ExportFormat::Json && ext != "zip") {
        let pages = pages_in_order(store, &req.page_ids, req.include_children)?;
        let mut list = Vec::with_capacity(pages.len());
        for (i, m) in pages.iter().enumerate() {
            ctx.check_cancelled()?;
            let doc = store.doc_get(&m.id)?.map(|(d, _)| d);
            list.push(json!({ "meta": m, "doc": doc }));
            ctx.report(i as u64 + 1, pages.len() as u64, Some("Exporting"));
        }
        let body = json!({
            "format": "emp-pages",
            "version": 1,
            "exportedAt": chrono::Utc::now().to_rfc3339(),
            "pages": list,
        });
        let bytes = serde_json::to_vec_pretty(&body).map_err(|_| ApiError::internal("export"))?;
        std::fs::write(target, bytes)?;
        if store.is_encrypted()? {
            store.log_security_event(emp_store::model::SecurityEvent::ExportPlain)?;
        }
        return Ok(1);
    }
    // Stage the folder layout in the vault's tmp/ (wiped on lock and quit), then deliver it.
    let staging = store
        .paths()
        .tmp()
        .join(format!("export-{}", emp_store::model::ids::new_id()));
    std::fs::create_dir_all(&staging)?;
    let result = (|| -> ApiResult<usize> {
        let opts = ExportOptions {
            format,
            include_children: req.include_children,
            include_assets: req.include_assets,
        };
        store
            .export_pages(&req.page_ids, &staging, opts, ctx)
            .map_err(|e| cancelled_or(ctx, e.into()))?;
        if format == ExportFormat::Markdown {
            sheets_as_xlsx(store, &staging)?;
        }
        let files = files_under(&staging);
        if ext == "zip" {
            return Ok(emp_store::import::zipfs::zip_dir(&staging, target)?);
        }
        // One Markdown file: the root page first, then any sub-pages as sections.
        let pages: Vec<&PathBuf> = files
            .iter()
            .filter(|f| {
                f.extension().and_then(|e| e.to_str()) == Some("md") && !f.starts_with("assets")
            })
            .collect();
        let root = pages
            .iter()
            .min_by_key(|f| f.components().count())
            .copied()
            .ok_or_else(|| ApiError::internal("export produced no page"))?;
        let mut body = std::fs::read_to_string(staging.join(root))?;
        for p in pages.iter().filter(|p| **p != root) {
            let text = std::fs::read_to_string(staging.join(p))?;
            let text = match text
                .strip_prefix("---\n")
                .and_then(|t| t.find("\n---\n").map(|i| &t[i + 5..]))
            {
                Some(rest) => rest.to_owned(),
                None => text,
            };
            body.push_str("\n---\n\n");
            body.push_str(text.trim_start());
        }
        std::fs::write(target, body)?;
        let mut n = 1;
        let assets = staging.join("assets");
        if assets.is_dir()
            && let Some(parent) = target.parent()
        {
            n += merge_dir(&assets, &parent.join("assets"))?;
        }
        Ok(n)
    })();
    let _ = std::fs::remove_dir_all(&staging);
    result
}

/// `export_pages({ pageIds, format, includeChildren, includeAssets, grantId, onEvent })` (job) ⇒ `{ files }`
/// *(reauth when the vault is encrypted)*. The result goes to exactly the file the user chose (see
/// [`write_page_export`]).
#[tauri::command]
pub async fn export_pages(
    webview: Webview,
    state: State<'_, AppState>,
    req: ExportPagesReq,
) -> ApiResult<JobRef> {
    validate::ids("pageIds", &req.page_ids, false)?;
    validate::grant_id("grantId", &req.grant_id)?;
    let format = match req.format {
        PageFormat::Markdown => ExportFormat::Markdown,
        PageFormat::Json => ExportFormat::Json,
        PageFormat::Pdf => {
            return Err(ApiError::unsupported(
                "PDF export is printed from the page view",
            ));
        }
    };
    let store = state.session()?;
    require_export_reauth(&store)?;
    let target = take_export_target(&state, &req.grant_id)?;
    let sink = job_sink(&webview, &req.on_event);
    Ok(state
        .jobs
        .spawn("export_pages", true, store.now(), sink, move |ctx| {
            let files = write_page_export(&store, &req, format, &target, ctx)?;
            Ok(json!({ "files": files }))
        }))
}

/// `export_everything` request.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ExportEverythingReq {
    grant_id: String,
    on_event: tauri::ipc::JavaScriptChannelId,
}

/// Windows device names: a file called `CON.csv` or `nul.xlsx` opens the device instead of a file.
const WINDOWS_RESERVED: &[&str] = &[
    "con", "prn", "aux", "nul", "com0", "com1", "com2", "com3", "com4", "com5", "com6", "com7",
    "com8", "com9", "lpt0", "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9",
    "conin$", "conout$",
];

/// `safe_file_name`, plus a suffix for names Windows reserves for devices (checked on every platform, since an
/// export folder may be copied to Windows later).
#[must_use]
pub fn portable_file_name(title: &str) -> String {
    let base = safe_file_name(title);
    let stem = base
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end()
        .to_ascii_lowercase();
    if WINDOWS_RESERVED.contains(&stem.as_str()) {
        format!("{base}_")
    } else {
        base
    }
}

/// A file name unique within `used`.
pub fn unique_name(used: &mut HashSet<String>, title: &str, ext: &str) -> String {
    let base = portable_file_name(title);
    let mut name = format!("{base}.{ext}");
    let mut n = 2;
    while !used.insert(name.to_lowercase()) {
        name = format!("{base} ({n}).{ext}");
        n += 1;
    }
    name
}

/// What `export_everything` wrote, for the manifest and for the person.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportCounts {
    /// Documents and other pages.
    pub pages: usize,
    /// Databases.
    pub databases: usize,
    /// Rows of those databases.
    pub rows: usize,
    /// Spreadsheets.
    pub spreadsheets: usize,
    /// Attached files and pictures.
    pub files: usize,
    /// Calendar events.
    pub events: usize,
}

impl ExportCounts {
    fn add(&mut self, o: Self) {
        self.pages += o.pages;
        self.databases += o.databases;
        self.rows += o.rows;
        self.spreadsheets += o.spreadsheets;
        self.files += o.files;
        self.events += o.events;
    }
}

/// Names of the files in `dir` (none when it does not exist).
fn names_in(dir: &Path) -> Vec<String> {
    std::fs::read_dir(dir)
        .map(|d| {
            d.flatten()
                .map(|e| e.file_name().to_string_lossy().into_owned())
                .collect()
        })
        .unwrap_or_default()
}

fn export_workspace(
    store: &Store,
    ws_id: &str,
    dir: &Path,
    ctx: &JobCtx,
) -> ApiResult<ExportCounts> {
    let mut n = ExportCounts::default();
    std::fs::create_dir_all(dir)?;
    let tree: Vec<_> = store
        .page_tree(ws_id)?
        .into_iter()
        .filter(|m| m.deleted_at.is_none())
        .collect();
    // Databases at the top are exported as pages too: their rows' own text and files are only there.
    let roots: Vec<String> = tree
        .iter()
        .filter(|m| m.parent_id.is_none() && m.kind != PageKind::Sheet)
        .map(|m| m.id.clone())
        .collect();
    // File names of `assets/`, which start with the id of the file they hold.
    let mut copied: Vec<String> = Vec::new();
    for (i, chunk) in roots.chunks(1_000).enumerate() {
        // Each call names its files on its own: a second folder keeps one "Untitled.md" from replacing another.
        let pages = dir.join(if i == 0 {
            "pages".to_owned()
        } else {
            format!("pages {}", i + 1)
        });
        std::fs::create_dir_all(&pages)?;
        store
            .export_pages(
                chunk,
                &pages,
                ExportOptions {
                    format: ExportFormat::Markdown,
                    include_children: true,
                    include_assets: true,
                },
                ctx,
            )
            .map_err(|e| cancelled_or(ctx, e.into()))?;
        copied.extend(names_in(&pages.join("assets")));
    }
    let mut used = HashSet::new();
    let mut used_cal = HashSet::new();
    for m in &tree {
        ctx.check_cancelled()?;
        match m.kind {
            PageKind::Database => {
                let (bytes, rows) = store
                    .db_export(&m.id, None, "csv", &emp_store::NoProgress)
                    .map_err(|e| cancelled_or(ctx, e.into()))?;
                let d = dir.join("databases");
                std::fs::create_dir_all(&d)?;
                std::fs::write(d.join(unique_name(&mut used, &m.title, "csv")), bytes)?;
                n.databases += 1;
                n.rows += rows;
                n.events += database_calendar(store, &m.id, &m.title, dir, &mut used_cal)?;
            }
            PageKind::Sheet => {
                let bytes = store.sheet_export(&m.id, "xlsx", None)?;
                let d = dir.join("sheets");
                std::fs::create_dir_all(&d)?;
                std::fs::write(d.join(unique_name(&mut used, &m.title, "xlsx")), bytes)?;
                n.spreadsheets += 1;
            }
            _ => n.pages += 1,
        }
    }
    // Files that no exported page or row names (a page's icon or cover, a file taken out of a page): nothing that is
    // kept is left out without a word.
    let taken: HashSet<&str> = copied.iter().map(String::as_str).collect();
    let kept = store.asset_ids(ws_id)?;
    let rest: Vec<String> = kept
        .iter()
        .filter(|id| !taken.iter().any(|name| name.starts_with(id.as_str())))
        .cloned()
        .collect();
    n.files += copied.len();
    let mut used_files = HashSet::new();
    for chunk in rest.chunks(1_000) {
        for a in store.asset_get(chunk)? {
            ctx.check_cancelled()?;
            let d = dir.join("other files");
            std::fs::create_dir_all(&d)?;
            let (stem, ext) = match a.name.rsplit_once('.') {
                Some((s, e)) if !s.is_empty() && !e.is_empty() => (s, e.to_owned()),
                _ => (a.name.as_str(), "bin".to_owned()),
            };
            store.asset_save_to(
                &a.id,
                &d.join(unique_name(&mut used_files, stem, &safe_file_name(&ext))),
            )?;
            n.files += 1;
        }
    }
    Ok(n)
}

/// Writes `calendars/<name>.ics` when there are events. Returns how many there are.
fn write_calendar(
    dir: &Path,
    used: &mut HashSet<String>,
    name: &str,
    events: Vec<IcsEvent>,
) -> ApiResult<usize> {
    if events.is_empty() {
        return Ok(0);
    }
    let n = events.len();
    let text = generate_ics(&ExportCalendar {
        name: Some(name.to_owned()),
        events,
        dtstamp: chrono::Utc::now(),
        ..ExportCalendar::default()
    })?;
    let d = dir.join("calendars");
    std::fs::create_dir_all(&d)?;
    std::fs::write(d.join(unique_name(used, name, "ics")), text)?;
    Ok(n)
}

/// A person's own database that shows on the calendar ("Events" and others with a calendar view) as a calendar file.
fn database_calendar(
    store: &Store,
    id: &str,
    title: &str,
    dir: &Path,
    used: &mut HashSet<String>,
) -> ApiResult<usize> {
    let schema = store.db_get_schema(id)?;
    if schema.database.app_instance_id.is_some() {
        return Ok(0);
    }
    let Some(date) = schema
        .views
        .iter()
        .find_map(|v| v.calendar.as_ref())
        .and_then(|c| ics::date_prop(&schema, Some(&c.date_prop)))
    else {
        return Ok(0);
    };
    let props = ics::EventProps {
        zone: ics::zone_of(store, None),
        ..ics::EventProps::of(&schema)
    };
    let events: Vec<IcsEvent> = super::db::all_rows(store, id, None)?
        .iter()
        .filter_map(|r| ics::row_event(r, &schema.database.primary_prop_id, &date, props, "export"))
        .collect();
    write_calendar(dir, used, title, events)
}

/// The calendars imported from files and those of Google accounts (both belong to every workspace).
fn export_calendars(store: &Store, dir: &Path, ctx: &JobCtx) -> ApiResult<usize> {
    let mut used = HashSet::new();
    let mut n = 0;
    for c in ics::calendars(store)? {
        ctx.check_cancelled()?;
        let events = ics::load_events(store, &c)?
            .iter()
            .filter_map(ics::StoredEvent::to_ics)
            .collect();
        n += write_calendar(dir, &mut used, &c.name, events)?;
    }
    // Every event kept from Google, whatever its year.
    let day = |y| chrono::NaiveDate::from_ymd_opt(y, 1, 1).unwrap_or_default();
    let ever = google::EventRange::days(day(1900), day(2200), emp_store::chrono_tz::Tz::UTC);
    let mut by_calendar: BTreeMap<String, Vec<IcsEvent>> = BTreeMap::new();
    for e in google::google_events(store, &ever)? {
        let Some(start) = ics::parse_ipc_dt(&e.start) else {
            continue;
        };
        // An all-day event here ends on its last day; in a calendar file, on the day after.
        let end = ics::parse_ipc_dt(&e.end).map(|d| match d {
            IcsDateTime::Date(d) => IcsDateTime::Date(d + chrono::Duration::days(1)),
            d => d,
        });
        by_calendar
            .entry(e.calendar_id)
            .or_default()
            .push(IcsEvent {
                uid: format!("{}@ultranote", e.id),
                summary: Some(e.title),
                description: e.description,
                location: e.location,
                start: Some(start),
                end,
                ..IcsEvent::default()
            });
    }
    let names = google::calendar_names(store)?;
    for (id, events) in by_calendar {
        ctx.check_cancelled()?;
        let plain = id.strip_prefix("google:").unwrap_or(&id);
        let name = names.get(plain).map_or(plain, String::as_str);
        n += write_calendar(dir, &mut used, name, events)?;
    }
    Ok(n)
}

fn export_all(store: &Store, dir: &Path, ctx: &JobCtx) -> ApiResult<(u64, ExportCounts)> {
    let workspaces = store.workspace_list()?;
    let mut manifest = Vec::new();
    let mut all = ExportCounts::default();
    let total = workspaces.len() as u64 + 1;
    let mut used_ws = HashSet::from(["calendars.d".to_owned()]);
    for (wi, ws) in workspaces.iter().enumerate() {
        ctx.check_cancelled()?;
        ctx.report(wi as u64, total, Some("Exporting"));
        let ws_dir = dir.join(unique_name(&mut used_ws, &ws.name, "d").trim_end_matches(".d"));
        let n = export_workspace(store, &ws.id, &ws_dir, ctx)?;
        all.add(n);
        manifest.push(json!({ "workspace": ws.name, "counts": n }));
    }
    let events = export_calendars(store, dir, ctx)?;
    all.events += events;
    let man = json!({
        "app": "Ultranote",
        "version": env!("CARGO_PKG_VERSION"),
        "exportedAt": chrono::Utc::now().to_rfc3339(),
        "workspaces": manifest,
        "calendarEvents": events,
        "counts": all,
    });
    std::fs::write(
        dir.join("manifest.json"),
        serde_json::to_vec_pretty(&man).map_err(|_| ApiError::internal("manifest"))?,
    )?;
    ctx.report(total, total, Some("Done"));
    Ok((dir_size(dir), all))
}

/// The result of `export_everything`: the size and what is in it.
fn everything_result(bytes: u64, n: ExportCounts) -> serde_json::Value {
    json!({ "bytes": bytes, "counts": n })
}

/// `export_everything({ grantId, onEvent })` *(reauth when encrypted)* (job) ⇒ `{ bytes, counts }`: a portable, unencrypted
/// copy of every workspace (Markdown and attached files, CSV, XLSX) and every calendar (`.ics`) in a new folder at the grant's path (or one `.zip` when the
/// user chose a `.zip` name).
#[tauri::command]
pub async fn export_everything(
    webview: Webview,
    state: State<'_, AppState>,
    req: ExportEverythingReq,
) -> ApiResult<JobRef> {
    validate::grant_id("grantId", &req.grant_id)?;
    // Re-auth protects an encrypted workspace; an unencrypted one has no password to confirm.
    let store = state.session()?;
    require_export_reauth(&store)?;
    let target = take_export_target(&state, &req.grant_id)?;
    let sink = job_sink(&webview, &req.on_event);
    Ok(state
        .jobs
        .spawn("export_everything", true, store.now(), sink, move |ctx| {
            let zip = target
                .extension()
                .and_then(|e| e.to_str())
                .is_some_and(|e| e.eq_ignore_ascii_case("zip"));
            if !zip {
                let dir = export_dir(&target)?;
                let (bytes, n) = export_all(&store, &dir, ctx)?;
                return Ok(everything_result(bytes, n));
            }
            // A .zip name: stage the folder in the vault's tmp/ and archive it.
            let staging = store
                .paths()
                .tmp()
                .join(format!("export-all-{}", emp_store::model::ids::new_id()));
            std::fs::create_dir_all(&staging)?;
            let result = export_all(&store, &staging, ctx).and_then(|(_, n)| {
                emp_store::import::zipfs::zip_dir(&staging, &target)?;
                let bytes = std::fs::metadata(&target).map(|m| m.len()).unwrap_or(0);
                Ok(everything_result(bytes, n))
            });
            let _ = std::fs::remove_dir_all(&staging);
            result
        }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_unique_and_safe() {
        let mut used = HashSet::new();
        assert_eq!(unique_name(&mut used, "Budget", "csv"), "Budget.csv");
        assert_eq!(unique_name(&mut used, "budget", "csv"), "budget (2).csv");
        assert_eq!(unique_name(&mut used, "a/b:c", "md"), "a-b-c.md");
    }

    #[test]
    fn windows_device_names_are_never_used() {
        let mut used = HashSet::new();
        assert_eq!(unique_name(&mut used, "CON", "csv"), "CON_.csv");
        assert_eq!(unique_name(&mut used, "nul", "xlsx"), "nul_.xlsx");
        assert_eq!(
            unique_name(&mut used, "Com1.backup", "csv"),
            "Com1.backup_.csv"
        );
        assert_eq!(unique_name(&mut used, "Console", "csv"), "Console.csv");
        assert_eq!(unique_name(&mut used, "aux ", "d"), "aux_.d");
    }

    #[test]
    fn export_dirs_must_be_new() {
        let tmp = tempfile::tempdir().unwrap();
        let d = export_dir(&tmp.path().join("Export.zip")).unwrap();
        assert!(d.ends_with("Export"));
        std::fs::write(d.join("x"), b"1").unwrap();
        assert!(export_dir(&tmp.path().join("Export")).is_err());
        assert_eq!(dir_size(&d), 1);
    }

    fn temp_store(password: Option<&str>) -> (tempfile::TempDir, Store) {
        let dir = tempfile::tempdir().unwrap();
        let mut opts = emp_store::StoreOptions::new(dir.path().join("device.key"));
        opts.background_indexing = false;
        let created = Store::create(
            dir.path(),
            emp_store::CreateOptions {
                password: password.map(|p| emp_crypto::SecretString::from(p.to_owned())),
                kdf: emp_crypto::KdfParams::INSECURE_TEST,
                auto_lock: emp_store::model::AutoLock::default(),
                workspace_name: Some("Test".into()),
            },
            opts,
        )
        .unwrap();
        (dir, created.store)
    }

    #[test]
    fn plaintext_exports_of_encrypted_vaults_need_reauth() {
        let pw = "plinth-ocelot-marzipan-quaver-87";
        let (_d, store) = temp_store(Some(pw));
        assert_eq!(
            require_export_reauth(&store).unwrap_err().code,
            crate::error::ErrorCode::ReauthRequired
        );
        store
            .reauth(&emp_crypto::SecretString::from(pw.to_owned()))
            .unwrap();
        assert!(require_export_reauth(&store).is_ok());
        store.close().unwrap();

        let (_d, plain) = temp_store(None);
        assert!(require_export_reauth(&plain).is_ok());
        plain.close().unwrap();
    }

    #[test]
    fn pdf_is_a_known_format() {
        let f: PageFormat = serde_json::from_value(json!("pdf")).unwrap();
        assert_eq!(f, PageFormat::Pdf);
    }

    /// Reported on the real app: a receipt in a row's Files column, a picture in a row's own text and an imported
    /// calendar were in no file of "Export everything", and nothing said so.
    #[test]
    fn everything_holds_row_files_and_calendars() {
        use emp_store::dbmodel::{CellValue, DbCreate, FileRef, PropType, PropertySpec, RowCreate};
        use emp_store::model::{DocOwnerKind, TipTapDoc};
        let (_d, store) = temp_store(None);
        let ws = store.workspace_list().unwrap()[0].id.clone();
        let file = |name: &str, bytes: &[u8]| {
            store
                .asset_import_bytes(&ws, name, "application/octet-stream", bytes)
                .unwrap()
                .id
        };
        let receipt = file("receipt-441.pdf", b"%PDF-1.4 the receipt");
        let inside = file("warranty.txt", b"two years");
        file("cover.dat", b"named by no page");
        let db = store
            .db_create(
                DbCreate::new(&ws, None, "Receipts")
                    .with_properties(vec![PropertySpec::new("Papers", PropType::Files)]),
            )
            .unwrap();
        let papers = db.schema.property_named("Papers").unwrap().id.clone();
        let title = db.schema.database.primary_prop_id.clone();
        let row = store
            .db_row_create(
                RowCreate::new(&db.page.id)
                    .with(&title, CellValue::text("Printer"))
                    .with(
                        &papers,
                        CellValue::Files {
                            v: vec![FileRef {
                                asset_id: receipt,
                                name: "receipt-441.pdf".into(),
                            }],
                        },
                    ),
            )
            .unwrap();
        let doc: TipTapDoc = serde_json::from_value(json!({
            "type": "doc", "attrs": { "schemaVersion": 1 },
            "content": [{ "type": "blockGroup", "content": [
                { "type": "blockContainer", "attrs": { "id": "aaaaaaaaaaaa" }, "content": [
                    { "type": "file", "attrs": { "assetId": inside } }
                ] }
            ] }]
        }))
        .unwrap();
        store
            .page_save_doc(&row.id, DocOwnerKind::Row, doc, 0)
            .unwrap();
        let ics = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:x\r\nX-WR-CALNAME:School\r\nBEGIN:VEVENT\r\nUID:1\r\n\
                   DTSTART;VALUE=DATE:20270104\r\nSUMMARY:First day back\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
        let cal = emp_integrations::ics::parse_ics(
            ics.as_bytes(),
            &emp_integrations::ics::IcsLimits::default(),
        )
        .unwrap();
        super::ics::store_local_calendar(&store, "school.ics", &cal).unwrap();

        let out = tempfile::tempdir().unwrap();
        let (bytes, n) = export_all(&store, out.path(), &JobCtx::detached()).unwrap();
        assert!(bytes > 0);
        assert_eq!((n.databases, n.rows, n.files, n.events), (1, 1, 3, 1));
        let files = files_under(out.path());
        let read = |end: &str| {
            let f = files
                .iter()
                .find(|f| f.to_string_lossy().replace('\\', "/").ends_with(end))
                .unwrap_or_else(|| panic!("no {end} in {files:?}"));
            String::from_utf8_lossy(&std::fs::read(out.path().join(f)).unwrap()).into_owned()
        };
        assert!(read("receipt-441.pdf").contains("the receipt"));
        assert_eq!(read("warranty.txt"), "two years");
        assert_eq!(read("other files/cover.dat"), "named by no page");
        // The row's page leads to both.
        let page = read("Receipts/Printer.md");
        assert!(page.contains("[receipt-441.pdf](<../assets/"), "{page}");
        assert!(page.contains("warranty.txt"), "{page}");
        assert!(read("databases/Receipts.csv").contains("Printer"));
        assert!(read("calendars/School.ics").contains("First day back"));
        assert!(read("manifest.json").contains("\"events\": 1"));
    }
}
