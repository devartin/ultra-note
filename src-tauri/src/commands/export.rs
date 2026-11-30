//! Export commands (SPEC §11.3 "Backup, import, export", §17.5).
//!
//! * `export_pages` writes Markdown (with front matter and relative asset links) or JSON for the chosen pages to the
//!   file the user chose: a `.zip` with the folder layout (spreadsheets as `.xlsx`, databases as CSV), one `.json`,
//!   or one `.md`. PDF is printed by the frontend (`page_print`); this command returns `UNSUPPORTED` for it (§11.3).
//! * `export_everything` *(reauth)* writes a portable folder: every document tree as Markdown with assets, every
//!   database as CSV and every workbook as XLSX, grouped by workspace, plus a `manifest.json`.

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use emp_store::Store;
use emp_store::backup::export::{ExportFormat, ExportOptions, safe_file_name};
use emp_store::model::PageKind;
use serde::Deserialize;
use serde_json::json;
use tauri::{State, Webview};

use super::import::{cancelled_or, take_export_target};
use super::job_sink;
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

fn export_all(store: &Store, dir: &Path, ctx: &JobCtx) -> ApiResult<u64> {
    let workspaces = store.workspace_list()?;
    let mut manifest = Vec::new();
    let total = workspaces.len() as u64;
    let mut used_ws = HashSet::new();
    for (wi, ws) in workspaces.iter().enumerate() {
        ctx.check_cancelled()?;
        ctx.report(wi as u64, total, Some("Exporting"));
        let ws_dir = dir.join(unique_name(&mut used_ws, &ws.name, "d").trim_end_matches(".d"));
        std::fs::create_dir_all(&ws_dir)?;
        let tree = store.page_tree(&ws.id)?;
        let roots: Vec<String> = tree
            .iter()
            .filter(|m| {
                m.parent_id.is_none()
                    && matches!(m.kind, PageKind::Doc | PageKind::Dashboard | PageKind::App)
            })
            .map(|m| m.id.clone())
            .collect();
        let mut files = 0usize;
        for chunk in roots.chunks(1_000) {
            let pages = ws_dir.join("pages");
            std::fs::create_dir_all(&pages)?;
            files += store
                .export_pages(
                    chunk,
                    &pages,
                    ExportOptions {
                        format: ExportFormat::Markdown,
                        include_children: true,
                        include_assets: true,
                    },
                    &emp_store::NoProgress,
                )
                .map_err(|e| cancelled_or(ctx, e.into()))?;
        }
        let mut used = HashSet::new();
        let mut databases = 0usize;
        let mut sheets = 0usize;
        for m in tree.iter().filter(|m| m.deleted_at.is_none()) {
            ctx.check_cancelled()?;
            match m.kind {
                PageKind::Database => {
                    let (bytes, _) = store
                        .db_export(&m.id, None, "csv", &emp_store::NoProgress)
                        .map_err(|e| cancelled_or(ctx, e.into()))?;
                    let d = ws_dir.join("databases");
                    std::fs::create_dir_all(&d)?;
                    std::fs::write(d.join(unique_name(&mut used, &m.title, "csv")), bytes)?;
                    databases += 1;
                }
                PageKind::Sheet => {
                    let bytes = store.sheet_export(&m.id, "xlsx", None)?;
                    let d = ws_dir.join("sheets");
                    std::fs::create_dir_all(&d)?;
                    std::fs::write(d.join(unique_name(&mut used, &m.title, "xlsx")), bytes)?;
                    sheets += 1;
                }
                _ => {}
            }
        }
        manifest.push(json!({ "workspace": ws.name, "pageFiles": files, "databases": databases, "sheets": sheets }));
    }
    let man = json!({
        "app": "Ultranote",
        "version": env!("CARGO_PKG_VERSION"),
        "exportedAt": chrono::Utc::now().to_rfc3339(),
        "workspaces": manifest,
    });
    std::fs::write(
        dir.join("manifest.json"),
        serde_json::to_vec_pretty(&man).map_err(|_| ApiError::internal("manifest"))?,
    )?;
    ctx.report(total, total, Some("Done"));
    Ok(dir_size(dir))
}

/// `export_everything({ grantId, onEvent })` *(reauth when encrypted)* (job) ⇒ `{ bytes }`: a portable, unencrypted
/// copy of every workspace (Markdown + assets, CSV, XLSX) in a new folder at the grant's path (or one `.zip` when the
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
                let bytes = export_all(&store, &dir, ctx)?;
                return Ok(json!({ "bytes": bytes }));
            }
            // A .zip name: stage the folder in the vault's tmp/ and archive it.
            let staging = store
                .paths()
                .tmp()
                .join(format!("export-all-{}", emp_store::model::ids::new_id()));
            std::fs::create_dir_all(&staging)?;
            let result = export_all(&store, &staging, ctx).and_then(|_| {
                emp_store::import::zipfs::zip_dir(&staging, &target)?;
                Ok(std::fs::metadata(&target).map(|m| m.len()).unwrap_or(0))
            });
            let _ = std::fs::remove_dir_all(&staging);
            Ok(json!({ "bytes": result? }))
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
}
