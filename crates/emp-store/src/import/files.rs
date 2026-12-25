//! File, folder and zip import (SPEC §17.5): the folder hierarchy becomes the page tree (`a/b.md` and a folder `a/b/`
//! are the same page), wikilinks and relative links are resolved in a second pass once every page exists, and
//! referenced images become assets. Markdown, text, Word and web pages become pages, CSV files databases (with the notes
//! of the folder beside them that carries their name on their rows, as our own export and Notion's write them), Excel and
//! OpenDocument files spreadsheets. What is left out is said by kind. The whole import is one `import_undo` unit.

use std::collections::{BTreeMap, HashMap, HashSet};

use serde::Serialize;

use super::guard::{Guard, contain};
use super::markdown::{MdOptions, Resolve, convert};
use super::table::{Table, TableTarget, read_table};
use super::zipfs::normalize_path;
use super::{UndoLog, clean_title};
use crate::backup::export::{LOOK_KEY, PageLook};
use crate::model::{
    AssetImport, Cover, DocOwnerKind, Icon, Id, PageCreate, PageKind, PageMetaPatch, TipTapDoc,
    ids::new_id,
};
use crate::{Progress, Result, Store, StoreError};

/// Maximum files per import.
pub const MAX_FILES: usize = 10_000;
/// Maximum total bytes per import.
pub const MAX_TOTAL: u64 = 512 * 1024 * 1024;

/// One input file (the app reads granted files; paths are relative to the chosen folder).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ImportFile {
    /// Relative path with `/` separators.
    pub path: String,
    /// Content.
    pub bytes: Vec<u8>,
}

/// `import_markdown` result.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MarkdownReport {
    /// Import id (for `import_undo`).
    pub import_id: Id,
    /// Pages created.
    pub pages: usize,
    /// Databases made from CSV files.
    pub databases: usize,
    /// Their rows.
    pub rows: usize,
    /// Spreadsheets made from Excel and OpenDocument files.
    pub sheets: usize,
    /// Root pages created.
    pub root_ids: Vec<Id>,
    /// Warnings (unresolved links, skipped files).
    pub warnings: Vec<String>,
}

/// MIME type from a file extension (assets re-sniff images from their bytes).
#[must_use]
pub fn mime_of(path: &str) -> &'static str {
    match path
        .rsplit_once('.')
        .map(|(_, e)| e.to_ascii_lowercase())
        .as_deref()
    {
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("svg") => "image/svg+xml",
        Some("pdf") => "application/pdf",
        Some("txt" | "md") => "text/plain",
        Some("csv") => "text/csv",
        Some("json") => "application/json",
        Some("mp4") => "video/mp4",
        Some("mp3") => "audio/mpeg",
        _ => "application/octet-stream",
    }
}

pub(crate) fn is_markdown(path: &str) -> bool {
    let l = path.to_ascii_lowercase();
    l.ends_with(".md") || l.ends_with(".markdown") || l.ends_with(".mdown")
}

/// What a file of an import becomes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FileRole {
    /// A page: Markdown, text, a Word document, a web page.
    Note,
    /// A database.
    Table,
    /// A spreadsheet.
    Workbook,
    /// A file a note may show or link to; otherwise it is left out.
    Other,
}

/// What a file becomes, by its name.
#[must_use]
pub fn role_of(path: &str) -> FileRole {
    match ext(path).as_str() {
        "md" | "markdown" | "mdown" | "txt" | "docx" | "html" | "htm" => FileRole::Note,
        "csv" | "tsv" => FileRole::Table,
        "xlsx" | "xlsm" | "xls" | "ods" => FileRole::Workbook,
        _ => FileRole::Other,
    }
}

fn is_note(path: &str) -> bool {
    role_of(path) == FileRole::Note
}

fn ext(path: &str) -> String {
    let name = path.rsplit('/').next().unwrap_or(path);
    name.rsplit_once('.')
        .map(|(_, e)| e.to_ascii_lowercase())
        .unwrap_or_default()
}

fn stem(path: &str) -> &str {
    let name = path.rsplit('/').next().unwrap_or(path);
    super::zipfs::strip_ext(name)
}

fn dir_of(path: &str) -> &str {
    path.rsplit_once('/').map_or("", |(d, _)| d)
}

/// Joins a relative reference to a directory (`..` allowed while staying inside the import).
pub(crate) fn join_rel(dir: &str, rel: &str) -> Option<String> {
    let mut parts: Vec<&str> = if rel.starts_with('/') {
        Vec::new()
    } else {
        dir.split('/').filter(|p| !p.is_empty()).collect()
    };
    for p in rel.split('/') {
        match p {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            p => parts.push(p),
        }
    }
    Some(parts.join("/"))
}

/// Imports assets on demand and caches them by path.
pub(crate) struct AssetCache<'a> {
    pub store: &'a Store,
    pub workspace_id: String,
    pub files: &'a BTreeMap<String, Vec<u8>>,
    pub by_name: HashMap<String, Vec<String>>,
    pub done: HashMap<String, Option<String>>,
    pub created: Vec<String>,
    pub warnings: Vec<String>,
}

impl<'a> AssetCache<'a> {
    pub(crate) fn new(
        store: &'a Store,
        workspace_id: &str,
        files: &'a BTreeMap<String, Vec<u8>>,
    ) -> Self {
        let mut by_name: HashMap<String, Vec<String>> = HashMap::new();
        for p in files.keys() {
            let name = p.rsplit('/').next().unwrap_or(p).to_lowercase();
            by_name.entry(name).or_default().push(p.clone());
        }
        Self {
            store,
            workspace_id: workspace_id.to_owned(),
            files,
            by_name,
            done: HashMap::new(),
            created: Vec::new(),
            warnings: Vec::new(),
        }
    }

    /// Finds a file by relative path from `dir`, then by bare file name anywhere.
    pub(crate) fn locate(&self, dir: &str, src: &str) -> Option<String> {
        let src = src.split(['?', '#']).next().unwrap_or(src);
        if let Some(p) = join_rel(dir, src)
            && self.files.contains_key(&p)
        {
            return Some(p);
        }
        let name = src.rsplit('/').next().unwrap_or(src).to_lowercase();
        self.by_name.get(&name).and_then(|v| v.first().cloned())
    }

    pub(crate) fn import(&mut self, path: &str) -> Option<String> {
        if let Some(r) = self.done.get(path) {
            return r.clone();
        }
        let bytes = self.files.get(path)?;
        let name = path.rsplit('/').next().unwrap_or(path);
        let name = super::markdown::exported_name(name)
            .unwrap_or(name)
            .to_owned();
        let res = self.store.asset_import(
            AssetImport {
                workspace_id: self.workspace_id.clone(),
                name: name.clone(),
                mime: mime_of(path).into(),
                len: bytes.len() as u64,
                source: "import".into(),
                origin_url: None,
            },
            bytes.as_slice(),
        );
        let id = match res {
            Ok(a) => {
                self.created.push(a.id.clone());
                Some(a.id)
            }
            Err(e) => {
                self.warnings
                    .push(format!("Attachment {name} was skipped: {e}"));
                None
            }
        };
        self.done.insert(path.to_owned(), id.clone());
        id
    }
}

struct FolderResolver<'a, 'b> {
    dir: String,
    pages_by_path: &'a HashMap<String, String>,
    pages_by_stem: &'a HashMap<String, Vec<(String, String)>>,
    assets: &'a mut AssetCache<'b>,
}

/// The page a link in a file of folder `dir` points at: a relative path (with or without extension, a folder's own
/// page included, as `.` or `../Notes`), else a wikilink by file name, preferring the same folder, else by a folder's
/// name (`[[Notes]]` from a file in `Notes/` is that folder's own page), the nearest first. An empty target is no
/// link: it stays as written (it used to resolve to the folder the file is in, r3-x-selflink).
fn resolve_page(
    dir: &str,
    target: &str,
    pages_by_path: &HashMap<String, String>,
    pages_by_stem: &HashMap<String, Vec<(String, String)>>,
) -> Option<String> {
    let t = target.trim();
    if t.is_empty() {
        return None;
    }
    let rel = join_rel(dir, t)?;
    // A file named in full: a table or spreadsheet may have a page of the same name beside it.
    if let Some(id) = pages_by_path.get(&rel).filter(|_| rel.contains('.')) {
        return Some(id.clone());
    }
    let key = if role_of(&rel) != FileRole::Other {
        super::zipfs::strip_ext(&rel).to_owned()
    } else {
        rel.clone()
    };
    if let Some(id) = pages_by_path.get(&key) {
        return Some(id.clone());
    }
    let s = super::zipfs::strip_ext(t.rsplit('/').next().unwrap_or(t)).to_lowercase();
    if let Some(cands) = pages_by_stem.get(&s) {
        return cands
            .iter()
            .find(|(path, _)| dir_of(path) == dir)
            .or_else(|| cands.first())
            .map(|(_, id)| id.clone());
    }
    // No file of that name: a folder of it (keys without a file are folders), the folder itself or one beside the
    // file first, then the shortest path, then by name (the map's order is not stable).
    pages_by_path
        .iter()
        .filter(|(key, _)| key.rsplit('/').next().unwrap_or(key).to_lowercase() == s)
        .min_by_key(|(key, _)| {
            (
                key.as_str() != dir,
                dir_of(key) != dir,
                key.len(),
                key.as_str(),
            )
        })
        .map(|(_, id)| id.clone())
}

impl Resolve for FolderResolver<'_, '_> {
    fn page(&mut self, target: &str) -> Option<String> {
        // A file that is there is that file, not a page of the same name ("Trip.pdf" beside "Trip.md").
        if role_of(target) == FileRole::Other
            && join_rel(&self.dir, target).is_some_and(|p| self.assets.files.contains_key(&p))
        {
            return None;
        }
        resolve_page(&self.dir, target, self.pages_by_path, self.pages_by_stem)
    }

    fn asset(&mut self, src: &str) -> Option<String> {
        let p = self.assets.locate(&self.dir, src)?;
        if role_of(&p) != FileRole::Other || p.ends_with("/manifest.json") {
            return None;
        }
        self.assets.import(&p)
    }

    /// An `emp://page/<id>` link (as the export writes pages outside it) names a page of this workspace that is not in
    /// the trash (fix round 5).
    fn page_by_id(&mut self, id: &str) -> Option<String> {
        let meta = self
            .assets
            .store
            .page_get_meta(&[id.to_owned()])
            .ok()?
            .into_iter()
            .next()?;
        (meta.deleted_at.is_none() && meta.workspace_id == self.assets.workspace_id)
            .then_some(meta.title)
    }
}

impl Store {
    /// `import_markdown` (job): Markdown files or a folder of them into the page tree under `parent_id`.
    pub fn import_markdown(
        &self,
        workspace_id: &str,
        parent_id: Option<&str>,
        files: Vec<ImportFile>,
        progress: &dyn Progress,
    ) -> Result<MarkdownReport> {
        contain(|| self.import_markdown_inner(workspace_id, parent_id, files, progress))
    }

    fn import_markdown_inner(
        &self,
        workspace_id: &str,
        parent_id: Option<&str>,
        files: Vec<ImportFile>,
        progress: &dyn Progress,
    ) -> Result<MarkdownReport> {
        self.session()?;
        let guard = Guard::new(progress, super::guard::DEFAULT_BUDGET);
        if files.len() > MAX_FILES {
            return Err(StoreError::TooLarge("too many files"));
        }
        let total: u64 = files.iter().map(|f| f.bytes.len() as u64).sum();
        if total > MAX_TOTAL {
            return Err(StoreError::TooLarge("the import is larger than 512 MiB"));
        }
        let mut map: BTreeMap<String, Vec<u8>> = BTreeMap::new();
        for f in files {
            map.insert(normalize_path(&f.path)?, f.bytes);
        }
        let mut stubs: HashMap<String, Vec<u8>> = HashMap::new();
        let own_export = own_export_layout(&mut map, &mut stubs);
        let mut warnings = Vec::new();
        // Tables first: which notes are the text of their rows.
        let mut tables: Vec<TableFile> = Vec::new();
        let mut row_files: HashSet<String> = HashSet::new();
        let table_paths: Vec<String> = map
            .keys()
            .filter(|p| role_of(p) == FileRole::Table)
            .cloned()
            .collect();
        for path in table_paths {
            guard.check()?;
            let key = super::zipfs::strip_ext(&path).to_owned();
            // Notion writes a view of a database beside all of it.
            if map.contains_key(&format!("{key}_all.csv")) {
                continue;
            }
            let bytes = map.get(&path).map(Vec::as_slice).unwrap_or_default();
            let table = match read_table(&path, bytes, None, crate::repo::rows::MAX_ROWS) {
                Ok(t) if !t.header.is_empty() => t,
                Ok(_) => {
                    warnings.push(format!("{}: there is nothing in it.", file_name(&path)));
                    continue;
                }
                Err(e) => {
                    warnings.push(format!("{}: {e}", file_name(&path)));
                    continue;
                }
            };
            let key = key.strip_suffix("_all").map_or(key.clone(), str::to_owned);
            let rows = row_notes(&map, &key, &table);
            row_files.extend(rows.iter().map(|r| r.1.clone()));
            tables.push(TableFile {
                path,
                key,
                table,
                rows,
            });
        }
        let workbooks: Vec<String> = map
            .keys()
            .filter(|p| role_of(p) == FileRole::Workbook)
            .cloned()
            .collect();
        // The page of a database in our own export: its text belongs to the database, not to a page beside it.
        let about: HashMap<String, String> = tables
            .iter()
            .filter_map(|t| {
                let md = format!("{}.md", t.key);
                let text = map.get(&md)?;
                own_export.then_some(())?;
                String::from_utf8_lossy(text)
                    .contains("\nRows: [")
                    .then(|| (t.key.clone(), md))
            })
            .collect();
        let notes: Vec<String> = map
            .keys()
            .filter(|p| is_note(p) && !row_files.contains(*p))
            .filter(|p| !about.values().any(|a| a == *p))
            .cloned()
            .collect();
        if notes.is_empty() && tables.is_empty() && workbooks.is_empty() {
            return Err(StoreError::invalid(
                "there are no notes, tables or spreadsheets to import",
            ));
        }
        // Page keys: every note (without extension) and every folder above a file that is imported.
        let mut keys: BTreeMap<String, Option<String>> = BTreeMap::new();
        let folders = |of: &str, keys: &mut BTreeMap<String, Option<String>>| {
            let mut d = dir_of(of).to_owned();
            while !d.is_empty() {
                keys.entry(d.clone()).or_insert(None);
                d = dir_of(&d).to_owned();
            }
        };
        for p in tables.iter().map(|t| &t.path).chain(&workbooks) {
            folders(p, &mut keys);
        }
        for p in &notes {
            let mut key = super::zipfs::strip_ext(p).to_owned();
            folders(&key, &mut keys);
            // `Plan.md` and `Plan.docx` are two pages.
            if keys.get(&key).is_some_and(Option::is_some) {
                key = p.clone();
            }
            keys.insert(key, Some(p.clone()));
        }
        // Word documents are read once, before anything is made: their pictures join the files.
        let mut words: HashMap<String, super::docx::Docx> = HashMap::new();
        for p in notes.iter().chain(&row_files) {
            if ext(p) != "docx" {
                continue;
            }
            guard.check()?;
            match super::docx::read(map.get(p).map(Vec::as_slice).unwrap_or_default()) {
                Ok(mut d) => {
                    for (name, bytes) in std::mem::take(&mut d.media) {
                        map.insert(format!("{p}.parts/{name}"), bytes);
                    }
                    words.insert(p.clone(), d);
                }
                Err(e) if notes.len() == 1 && tables.is_empty() && workbooks.is_empty() => {
                    return Err(e);
                }
                Err(e) => {
                    warnings.push(format!("{}: {e}", file_name(p)));
                    keys.retain(|_, f| f.as_ref() != Some(p));
                }
            }
        }
        let import_id = new_id();
        let mut log = UndoLog::default();
        let mut pages_by_path: HashMap<String, String> = HashMap::new();
        let mut pages_by_stem: HashMap<String, Vec<(String, String)>> = HashMap::new();
        let total_steps = (keys.len() * 2 + tables.len() + workbooks.len()) as u64;
        // Pass 1: pages (BTreeMap order puts parents before children).
        for (i, (key, file)) in keys.iter().enumerate() {
            guard.step(i as u64, total_steps, "pages")?;
            let parent_key = dir_of(key);
            let parent = if parent_key.is_empty() {
                parent_id.map(str::to_owned)
            } else {
                pages_by_path.get(parent_key).cloned()
            };
            let title = clean_title(file.as_deref().map_or_else(|| stem(key), stem));
            let meta = self
                .page_create(PageCreate::new(
                    workspace_id,
                    parent.as_deref(),
                    PageKind::Doc,
                    &title,
                ))?
                .meta;
            if parent_key.is_empty() {
                log.pages.push(meta.id.clone());
                self.import_log_save(&import_id, &log)?;
            }
            if let Some(f) = file {
                pages_by_stem
                    .entry(stem(f).to_lowercase())
                    .or_default()
                    .push((f.clone(), meta.id.clone()));
            }
            pages_by_path.insert(key.clone(), meta.id);
        }
        let mut done = keys.len() as u64;
        let mut report = MarkdownReport {
            import_id: import_id.clone(),
            pages: 0,
            databases: 0,
            rows: 0,
            sheets: 0,
            root_ids: Vec::new(),
            warnings: Vec::new(),
        };
        let parent_of = |path: &str, pages: &HashMap<String, String>| match dir_of(path) {
            "" => parent_id.map(str::to_owned),
            d => pages.get(d).cloned(),
        };
        // Databases, and what each note of a row belongs to.
        let mut docs: Vec<Note> = Vec::new();
        for t in &tables {
            guard.step(done, total_steps, "databases")?;
            done += 1;
            let mut rules = self.table_rules()?.for_file(&t.table);
            if own_export {
                // Our own files write numbers with a decimal point.
                rules = rules.with_decimal_point();
            }
            let known = about
                .get(&t.key)
                .and_then(|md| map.get(md))
                .map(|b| look_of(b).properties)
                .unwrap_or_default();
            let res = self.import_rows_as(
                &t.table.header,
                &t.table.rows,
                TableTarget::New {
                    workspace_id: workspace_id.to_owned(),
                    parent_id: parent_of(&t.path, &pages_by_path),
                    title: clean_title(stem(&t.key)),
                },
                &known,
                &rules,
                &guard,
            );
            let res = match res {
                Ok(r) => r,
                Err(e @ (StoreError::Cancelled | StoreError::Locked)) => return Err(e),
                Err(e) => {
                    warnings.push(format!("{}: {e}", file_name(&t.path)));
                    continue;
                }
            };
            super::forget_log(self, &res.import_id);
            if dir_of(&t.path).is_empty() {
                log.pages.push(res.database_id.clone());
                self.import_log_save(&import_id, &log)?;
            }
            report.databases += 1;
            report.rows += res.inserted;
            let name = stem(&t.key);
            warnings.extend(res.warnings.iter().map(|w| format!("{name}: {w}")));
            pages_by_path.insert(t.path.clone(), res.database_id.clone());
            pages_by_path
                .entry(t.key.clone())
                .or_insert_with(|| res.database_id.clone());
            pages_by_stem
                .entry(name.to_lowercase())
                .or_default()
                .push((t.path.clone(), res.database_id.clone()));
            let ids = self.db_row_titles(&res.database_id)?;
            for (row, file) in &t.rows {
                if let Some((id, _)) = ids.get(*row) {
                    pages_by_path.insert(super::zipfs::strip_ext(file).to_owned(), id.clone());
                    pages_by_stem
                        .entry(stem(file).to_lowercase())
                        .or_default()
                        .push((file.clone(), id.clone()));
                    docs.push(Note {
                        id: id.clone(),
                        file: file.clone(),
                        header: Some(&t.table.header),
                        about: false,
                    });
                }
            }
            if let Some(md) = about.get(&t.key) {
                docs.push(Note {
                    id: res.database_id,
                    file: md.clone(),
                    header: None,
                    about: true,
                });
            }
        }
        for path in &workbooks {
            guard.step(done, total_steps, "spreadsheets")?;
            done += 1;
            let bytes = map.get(path).map(Vec::as_slice).unwrap_or_default();
            let parent = parent_of(path, &pages_by_path);
            let made = self.sheet_import_file(
                path,
                bytes,
                workspace_id,
                parent.as_deref(),
                false,
                &crate::NoProgress,
            );
            match made {
                Ok((page, w)) => {
                    if dir_of(path).is_empty() {
                        log.pages.push(page.id.clone());
                        self.import_log_save(&import_id, &log)?;
                    }
                    report.sheets += 1;
                    warnings.extend(w.iter().map(|w| format!("{}: {w}", stem(path))));
                    pages_by_path.insert(path.clone(), page.id.clone());
                    pages_by_path
                        .entry(super::zipfs::strip_ext(path).to_owned())
                        .or_insert(page.id.clone());
                    pages_by_stem
                        .entry(stem(path).to_lowercase())
                        .or_default()
                        .push((path.clone(), page.id));
                }
                Err(e @ (StoreError::Cancelled | StoreError::Locked)) => return Err(e),
                Err(e) => warnings.push(format!("{}: {e}", file_name(path))),
            }
        }
        for (key, file) in &keys {
            if let (Some(f), Some(id)) = (file, pages_by_path.get(key)) {
                docs.push(Note {
                    id: id.clone(),
                    file: f.clone(),
                    header: None,
                    about: false,
                });
            }
        }
        // Pass 2: documents with links resolved.
        let mut assets = AssetCache::new(self, workspace_id, &map);
        let count = docs.len().max(1);
        for (i, note) in docs.iter().enumerate() {
            let at = done + (keys.len() * i / count) as u64;
            guard.step(at, total_steps, "documents")?;
            let mut r = FolderResolver {
                dir: dir_of(&note.file).to_owned(),
                pages_by_path: &pages_by_path,
                pages_by_stem: &pages_by_stem,
                assets: &mut assets,
            };
            let bytes = map.get(&note.file).map(Vec::as_slice).unwrap_or_default();
            let page = read_note(note, bytes, words.get(&note.file), &mut r)?;
            for u in &page.unresolved {
                warnings.push(format!("{}: unresolved link {u}", stem(&note.file)));
            }
            if !page.left_out.is_empty() {
                warnings.push(format!(
                    "{}: left out {}.",
                    stem(&note.file),
                    page.left_out.join(", ")
                ));
            }
            // The page is named by the file's `title:`, else by the heading it opens with (taken out of the text),
            // else by the file name it was created with; links between the files still resolve by file name.
            let plain = note.header.is_none() && !note.about;
            if let Some(t) = page.title.filter(|_| plain) {
                self.page_update_meta(
                    &note.id,
                    PageMetaPatch {
                        title: Some(clean_title(&t)),
                        ..Default::default()
                    },
                )?;
            }
            let owner = if note.header.is_some() {
                DocOwnerKind::Row
            } else {
                DocOwnerKind::Page
            };
            if plain || !is_blank(&page.doc) {
                self.page_save_doc(&note.id, owner, page.doc, 0)?;
            }
            report.pages += usize::from(plain);
        }
        // The icon, cover and settings our own export wrote down, for pages, databases and spreadsheets.
        let sheets = workbooks.iter().filter_map(|p| {
            let id = pages_by_path.get(p)?;
            Some((id.clone(), p.clone(), look_of(stubs.get(p)?)))
        });
        let pages = docs
            .iter()
            .filter(|n| n.header.is_none() && !words.contains_key(&n.file))
            .filter_map(|n| Some((n.id.clone(), n.file.clone(), look_of(map.get(&n.file)?))));
        for (id, file, look) in pages.chain(sheets).collect::<Vec<_>>() {
            self.put_look(&id, look, |src| {
                let p = assets.locate(dir_of(&file), src)?;
                assets.import(&p)
            })?;
        }
        report.pages += keys.values().filter(|f| f.is_none()).count();
        warnings.append(&mut assets.warnings);
        let used: HashSet<&String> = assets
            .done
            .iter()
            .filter(|(_, id)| id.is_some())
            .map(|(p, _)| p)
            .collect();
        warnings.extend(left_out(map.keys().filter(|p| {
            role_of(p) == FileRole::Other && !used.contains(p) && !p.contains(".docx.parts/")
        })));
        log.assets = assets.created.clone();
        self.import_log_save(&import_id, &log)?;
        guard.step(total_steps, total_steps, "done")?;
        report.root_ids = log.pages;
        report.warnings = warnings;
        Ok(report)
    }
}

/// What our own export wrote down about a page besides its text (nothing for any other file).
fn look_of(md: &[u8]) -> PageLook {
    front_matter_of(&String::from_utf8_lossy(md))
        .into_iter()
        .find(|(k, _)| k == LOOK_KEY)
        .and_then(|(_, v)| serde_json::from_str(&v).ok())
        .unwrap_or_default()
}

impl Store {
    /// Gives a page the icon, cover and settings of `look`; `file` brings in the picture at a path. A picture that is
    /// not there leaves the page without it.
    fn put_look(
        &self,
        id: &str,
        look: PageLook,
        mut file: impl FnMut(&str) -> Option<String>,
    ) -> Result<()> {
        let mut here = |asset: &str| look.files.get(asset).and_then(|src| file(src));
        let icon = match look.icon {
            Some(Icon::Asset { asset_id }) => {
                here(&asset_id).map(|asset_id| Icon::Asset { asset_id })
            }
            i => i,
        };
        let cover = match look.cover {
            Some(Cover::Asset { asset_id, pos_y }) => {
                here(&asset_id).map(|asset_id| Cover::Asset { asset_id, pos_y })
            }
            c => c,
        };
        if icon.is_none() && cover.is_none() && look.flags.is_none() {
            return Ok(());
        }
        self.page_update_meta(
            id,
            PageMetaPatch {
                title: None,
                icon: icon.map(Some),
                cover: cover.map(Some),
                flags: look.flags,
            },
        )?;
        Ok(())
    }
}

/// A CSV file of an import.
struct TableFile {
    path: String,
    /// Its path without extension (and without Notion's `_all`).
    key: String,
    table: Table,
    /// `(row, note)`: the text of its rows.
    rows: Vec<(usize, String)>,
}

/// A file whose text goes on a page or a row.
struct Note<'a> {
    id: String,
    file: String,
    /// The columns of the table, for the note of a row.
    header: Option<&'a [String]>,
    /// The page of a database in our own export.
    about: bool,
}

struct PageText {
    doc: TipTapDoc,
    title: Option<String>,
    unresolved: Vec<String>,
    left_out: Vec<String>,
}

fn read_note(
    note: &Note<'_>,
    bytes: &[u8],
    word: Option<&super::docx::Docx>,
    r: &mut FolderResolver<'_, '_>,
) -> Result<PageText> {
    if let Some(w) = word {
        // Its pictures were put beside it (see `docx`): absolute paths, so no other file of that name is taken.
        let html = w.html.replace(
            "<img src=\"media/",
            &format!("<img src=\"/{}.parts/media/", percent_encode(&note.file)),
        );
        let h = super::html::convert(&html, r)?;
        return Ok(PageText {
            doc: h.doc,
            title: w.title.clone(),
            unresolved: h.unresolved,
            left_out: w.left_out.clone(),
        });
    }
    let text = String::from_utf8_lossy(bytes);
    if matches!(ext(&note.file).as_str(), "html" | "htm") {
        let h = super::html::convert(&text, r)?;
        return Ok(PageText {
            doc: h.doc,
            title: h
                .title
                .filter(|t| !t.is_empty())
                .or_else(|| web_title(&text)),
            // (A web page links to all sorts of things beside it; only what was imported matters.)
            unresolved: Vec::new(),
            left_out: Vec::new(),
        });
    }
    let mut text = text.into_owned();
    if note.about
        && let Some(at) = text.rfind("\nRows: [")
    {
        text.truncate(at);
    }
    // The cells of a row's note are in the table already; anything else it says stays.
    let in_table = |k: &str| {
        k.eq_ignore_ascii_case("id")
            || note
                .header
                .is_some_and(|h| h.iter().any(|c| c.eq_ignore_ascii_case(k)))
    };
    let known = note.header.is_some() && front_matter_of(&text).iter().all(|(k, _)| in_table(k));
    let res = convert(
        &text,
        MdOptions {
            front_matter_callout: !known && !note.about,
            drop_first_h1: true,
            tags_line: note.header.is_none(),
        },
        r,
    )?;
    let title = res
        .front_matter
        .iter()
        .find(|(k, v)| k.eq_ignore_ascii_case("title") && !v.trim().is_empty())
        .map(|(_, v)| v.clone())
        .or_else(|| res.title.clone().filter(|_| res.title_dropped));
    Ok(PageText {
        doc: res.doc,
        title,
        unresolved: res.unresolved,
        left_out: Vec::new(),
    })
}

/// The `<title>` of a web page.
fn web_title(html: &str) -> Option<String> {
    let low = html.to_ascii_lowercase();
    let at = low.find("<title")?;
    let from = at + low[at..].find('>')? + 1;
    let to = from + low[from..].find("</title")?;
    let t = super::html::decode_entities(&html[from..to]);
    let t = t.split_whitespace().collect::<Vec<_>>().join(" ");
    (!t.is_empty()).then_some(t)
}

/// Nothing in it but empty paragraphs.
fn is_blank(doc: &TipTapDoc) -> bool {
    let mut blank = true;
    crate::doc::walk::for_each_block(doc, &mut |b| {
        blank &= b.content.kind == "paragraph" && b.content.children().is_empty();
    });
    blank
}

fn percent_encode(s: &str) -> String {
    s.replace('%', "%25")
        .replace('"', "%22")
        .replace('&', "%26")
        .replace('<', "%3C")
}

fn file_name(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}

/// The front matter of a Markdown file.
fn front_matter_of(text: &str) -> Vec<(String, String)> {
    let t = text.trim_start_matches('\u{feff}');
    let Some(rest) = t
        .strip_prefix("---\n")
        .or_else(|| t.strip_prefix("---\r\n"))
    else {
        return Vec::new();
    };
    // (Our own export writes the names of the columns in quotes.)
    rest.find("\n---")
        .map(|end| super::markdown::parse_front_matter(&rest[..end]))
        .unwrap_or_default()
        .into_iter()
        .map(|(k, v)| (k.trim_matches('"').replace("\\\"", "\""), v))
        .collect()
}

/// The notes in the folder of a table (`Books/Dune.md` beside `Books.csv`) that carry the title of one of its rows:
/// `(row, file)`. Rows with the same title take theirs in order ("Dune.md", "Dune (2).md").
fn row_notes(map: &BTreeMap<String, Vec<u8>>, key: &str, table: &Table) -> Vec<(usize, String)> {
    let folder = format!("{key}/");
    let mut files: Vec<(&str, u32, &String)> = map
        .range(folder.clone()..)
        .take_while(|(p, _)| p.starts_with(&folder))
        .filter(|(p, _)| is_note(p) && !p[folder.len()..].contains('/'))
        .map(|(p, _)| {
            let s = stem(p);
            let numbered = s
                .strip_suffix(')')
                .and_then(|x| x.rsplit_once(" ("))
                .and_then(|(base, n)| Some((base, n.parse::<u32>().ok()?)));
            numbered.map_or((s, 1, p), |(base, n)| (base, n, p))
        })
        .collect();
    if files.is_empty() {
        return Vec::new();
    }
    files.sort_by(|a, b| (a.0, a.1, a.2).cmp(&(b.0, b.1, b.2)));
    let mut rows: HashMap<String, std::collections::VecDeque<usize>> = HashMap::new();
    for (i, r) in table.rows.iter().enumerate() {
        let title = clean_title(r.first().map_or("", String::as_str));
        rows.entry(title.to_lowercase()).or_default().push_back(i);
    }
    let first = table.header.first().map_or("", String::as_str);
    let mut out = Vec::new();
    for (base, _, path) in files {
        let text = String::from_utf8_lossy(map.get(path).map(Vec::as_slice).unwrap_or_default());
        let said = is_markdown(path)
            .then(|| {
                let front = front_matter_of(&text);
                front
                    .into_iter()
                    .find(|(k, _)| k.eq_ignore_ascii_case(first))
                    .map(|(_, v)| v)
                    .or_else(|| {
                        let h = text.lines().find(|l| l.starts_with("# "))?;
                        Some(h[2..].trim().to_owned())
                    })
            })
            .flatten();
        let hit = [said.as_deref(), Some(stem(path)), Some(base)]
            .into_iter()
            .flatten()
            .find_map(|t| {
                rows.get_mut(&clean_title(t).to_lowercase())
                    .and_then(std::collections::VecDeque::pop_front)
            });
        if let Some(i) = hit {
            out.push((i, path.clone()));
        }
    }
    out
}

/// "Left out 4 files that no note uses: 3 PDF, 1 MP4."
fn left_out<'a>(paths: impl Iterator<Item = &'a String>) -> Option<String> {
    let mut kinds: BTreeMap<String, usize> = BTreeMap::new();
    let mut n = 0;
    for p in paths.filter(|p| file_name(p) != "manifest.json") {
        n += 1;
        let kind = match ext(p).as_str() {
            "ics" => "calendar".to_owned(),
            "" => "without a type".to_owned(),
            e => e.to_ascii_uppercase(),
        };
        *kinds.entry(kind).or_default() += 1;
    }
    let mut kinds: Vec<(String, usize)> = kinds.into_iter().collect();
    kinds.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    let more = kinds.len().saturating_sub(6);
    let mut words: Vec<String> = kinds
        .iter()
        .take(6)
        .map(|(k, n)| format!("{n} {k}"))
        .collect();
    if more > 0 {
        words.push("other kinds".into());
    }
    (n > 0).then(|| {
        format!(
            "Left out {n} {} that no note uses: {}.",
            if n == 1 { "file" } else { "files" },
            words.join(", ")
        )
    })
}

/// Our own "Export everything" keeps pages, a second copy of every database and the spreadsheets in folders of their
/// own: they go back together as they were. `false` for any other folder.
/// `stubs` gets the short page that stood for each spreadsheet, by the path the spreadsheet has now.
fn own_export_layout(
    map: &mut BTreeMap<String, Vec<u8>>,
    stubs: &mut HashMap<String, Vec<u8>>,
) -> bool {
    let ours = map.iter().any(|(p, b)| {
        file_name(p) == "manifest.json"
            && serde_json::from_slice::<serde_json::Value>(b)
                .is_ok_and(|v| v["app"] == "Ultranote" && v["workspaces"].is_array())
    });
    if !ours {
        // A page export has the same shape without a manifest: a database's page beside its CSV.
        return map.iter().any(|(p, b)| {
            ext(p) == "csv"
                && map
                    .get(&format!("{}.md", super::zipfs::strip_ext(p)))
                    .is_some_and(|md| {
                        !b.is_empty()
                            && String::from_utf8_lossy(md)
                                .contains(&format!("\nRows: [{}", stem(p)))
                    })
        });
    }
    let old = std::mem::take(map);
    let part = |p: &str, name: &str| -> Option<(String, String)> {
        let mut parts: Vec<&str> = p.split('/').collect();
        let at = parts.iter().position(|x| *x == name)?;
        // `<top>/<workspace>/pages/…` or `<workspace>/pages/…`.
        (at <= 2 && at + 1 < parts.len()).then(|| {
            parts.remove(at);
            (parts[..at].join("/"), parts.join("/"))
        })
    };
    // A database is in `pages` too. Its rows may have changed between the two copies (an app at work meanwhile), so
    // its workspace, name and columns tell, not the whole file.
    let columns = |b: &[u8]| b.split(|c| *c == b'\n').next().unwrap_or_default().to_vec();
    let name = |p: &str| {
        let s = stem(p).to_lowercase();
        match s.rsplit_once(" (") {
            Some((name, n)) if n.trim_end_matches(')').parse::<u32>().is_ok() => name.to_owned(),
            _ => s,
        }
    };
    let in_pages: HashSet<(String, String, Vec<u8>)> = old
        .iter()
        .filter(|(p, _)| ext(p) == "csv")
        .filter_map(|(p, b)| Some((part(p, "pages")?.0, name(p), columns(b))))
        .collect();
    // Where a spreadsheet was: the short page that stands for it in `pages`.
    let mut places: HashMap<(String, String), String> = HashMap::new();
    for (p, b) in &old {
        if let Some((ws, to)) = part(p, "pages")
            && ext(p) == "md"
            && b.len() < 4_096
            && String::from_utf8_lossy(b).contains("*This sheet page is exported separately.*")
        {
            places.insert((ws, stem(p).to_lowercase()), to);
        }
    }
    let short: HashSet<String> = places.values().cloned().collect();
    for (p, b) in old {
        if let Some((_, to)) = part(&p, "pages") {
            if short.contains(&to) {
                stubs.insert(format!("{}.xlsx", super::zipfs::strip_ext(&to)), b);
            } else {
                map.insert(to, b);
            }
        } else if let Some((ws, to)) = part(&p, "databases") {
            if !in_pages.contains(&(ws, name(&p), columns(&b))) {
                map.insert(to, b);
            }
        } else if let Some((ws, to)) = part(&p, "sheets") {
            let to = places
                .get(&(ws, stem(&p).to_lowercase()))
                .map_or(to, |stub| {
                    format!("{}.{}", super::zipfs::strip_ext(stub), ext(&p))
                });
            map.insert(to, b);
        } else {
            map.insert(p, b);
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn relative_paths() {
        assert_eq!(join_rel("a/b", "../c.md").as_deref(), Some("a/c.md"));
        assert_eq!(join_rel("", "../x"), None);
        assert_eq!(join_rel("a", "./img/p.png").as_deref(), Some("a/img/p.png"));
        assert_eq!(mime_of("x.PNG"), "image/png");
        assert_eq!(stem("dir/My Note.md"), "My Note");
    }

    #[test]
    fn an_empty_link_is_no_link_and_a_folder_link_finds_the_folder_page() {
        let by_path: HashMap<String, String> = [
            ("Notes".to_owned(), "folder".to_owned()),
            ("Notes/Plan".to_owned(), "plan".to_owned()),
        ]
        .into_iter()
        .collect();
        let by_stem: HashMap<String, Vec<(String, String)>> = [(
            "plan".to_owned(),
            vec![("Notes/Plan.md".to_owned(), "plan".to_owned())],
        )]
        .into_iter()
        .collect();
        let r = |target: &str| resolve_page("Notes", target, &by_path, &by_stem);
        assert_eq!(r(" "), None);
        assert_eq!(r(""), None);
        assert_eq!(r(".").as_deref(), Some("folder"));
        assert_eq!(r("../Notes").as_deref(), Some("folder"));
        assert_eq!(r("Plan").as_deref(), Some("plan"));
        assert_eq!(r("Plan.md").as_deref(), Some("plan"));
        assert_eq!(r("../../x"), None);
        // A wikilink by the folder's own name finds the folder page, as in the browser preview.
        assert_eq!(r("Notes").as_deref(), Some("folder"));
        assert_eq!(r("notes").as_deref(), Some("folder"));
        assert_eq!(r("Elsewhere"), None);
    }
}
