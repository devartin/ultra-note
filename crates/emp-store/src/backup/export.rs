//! Page export (SPEC §11.3 `export_pages`, §17.5 Markdown export).
//!
//! Each page becomes `<Title>.md` (or `.html` / `.json`) with front matter; duplicate names get ` (2)`; children go
//! into a `<Title>/` folder; page mentions become relative links; assets are copied to `assets/` when requested.
//! In encrypted vaults this requires re-auth and is logged as `export_plain`.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};

use crate::doc::{PageResolver, html::to_html, markdown::to_markdown};
use crate::model::{Cover, Icon, PageFlags, PageKind, PageMeta, SecurityEvent, TipTapDoc};
use crate::query::model::{CellValue, FileRef, PropType, PropertySpec, RowDto};
use crate::{Progress, Result, Store, StoreError};

/// Export format.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ExportFormat {
    /// Markdown.
    Markdown,
    /// HTML.
    Html,
    /// Lossless JSON (`{meta, doc}`).
    Json,
}

impl ExportFormat {
    fn ext(self) -> &'static str {
        match self {
            Self::Markdown => "md",
            Self::Html => "html",
            Self::Json => "json",
        }
    }
}

/// Options of [`Store::export_pages`].
#[derive(Debug, Clone, Copy)]
pub struct ExportOptions {
    /// Format.
    pub format: ExportFormat,
    /// Include descendant pages.
    pub include_children: bool,
    /// Copy referenced assets into `assets/`.
    pub include_assets: bool,
}

/// A file-system-safe name.
#[must_use]
pub fn safe_file_name(title: &str) -> String {
    let s: String = title
        .chars()
        .map(|c| {
            if c.is_control() || "/\\:*?\"<>|".contains(c) {
                '-'
            } else {
                c
            }
        })
        .take(120)
        .collect();
    let s = s.trim().trim_matches('.').to_owned();
    if s.is_empty() { "Untitled".into() } else { s }
}

struct Resolver<'a> {
    titles: &'a HashMap<String, String>,
    paths: &'a HashMap<String, PathBuf>,
    assets: &'a HashMap<String, String>,
    depth: usize,
}

impl PageResolver for Resolver<'_> {
    fn title(&self, page_id: &str) -> Option<String> {
        self.titles.get(page_id).cloned()
    }
    fn href(&self, page_id: &str) -> Option<String> {
        let p = self.paths.get(page_id)?;
        let rel = p.to_string_lossy().replace('\\', "/");
        Some(format!("{}{rel}", "../".repeat(self.depth)))
    }
    fn asset_href(&self, asset_id: &str) -> Option<String> {
        self.assets
            .get(asset_id)
            .map(|a| format!("{}{a}", "../".repeat(self.depth)))
    }
}

/// The files in a row's cells.
fn row_files(row: &RowDto) -> impl Iterator<Item = &FileRef> {
    row.values
        .values()
        .filter_map(|v| match v {
            CellValue::Files { v } => Some(v),
            _ => None,
        })
        .flatten()
}

/// Databases and spreadsheets a document embeds (their blocks are not links, so the link index does not list them).
fn embedded_ids(doc: &TipTapDoc) -> Vec<String> {
    let mut out = Vec::new();
    crate::doc::walk::for_each_block(doc, &mut |b| {
        if let Some(id) = b
            .content
            .attr_str("databaseId")
            .or_else(|| b.content.attr_str("workbookId"))
        {
            out.push(id.to_owned());
        }
    });
    out
}

/// What Markdown has no words for: a page's icon, cover and settings, and what the columns of a database are. One line
/// of the front matter, which the import reads back ([`PageLook`]); other programs pass over it.
#[derive(Debug, Default, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct PageLook {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<Icon>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cover: Option<Cover>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub flags: Option<PageFlags>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub properties: Vec<PropertySpec>,
    /// Where the pictures named above are, by id.
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub files: BTreeMap<String, String>,
}

/// The front matter key of [`PageLook`].
pub(crate) const LOOK_KEY: &str = "ultranote";

/// The pictures a page's icon and cover are made of.
fn look_assets(m: &PageMeta) -> impl Iterator<Item = &String> {
    let icon = match &m.icon {
        Some(Icon::Asset { asset_id }) => Some(asset_id),
        _ => None,
    };
    let cover = match &m.cover {
        Some(Cover::Asset { asset_id, .. }) => Some(asset_id),
        _ => None,
    };
    icon.into_iter().chain(cover)
}

/// Columns whose cells a CSV holds whole, so that they can come back as what they were. (A relation, a formula and
/// files in cells come back as the text they show.)
fn keeps_type(k: PropType) -> bool {
    matches!(
        k,
        PropType::Text
            | PropType::Number
            | PropType::Money
            | PropType::Select
            | PropType::MultiSelect
            | PropType::Status
            | PropType::Date
            | PropType::Checkbox
            | PropType::Url
            | PropType::Email
            | PropType::Phone
            | PropType::Rating
            | PropType::Progress
    )
}

fn front_matter(meta: &PageMeta, r: &Resolver<'_>, properties: Vec<PropertySpec>) -> String {
    let flags = PageFlags {
        full_width: meta.flags.full_width,
        small_text: meta.flags.small_text,
        font: meta.flags.font,
        project: meta.flags.project,
        ..PageFlags::default()
    };
    let look = PageLook {
        icon: meta.icon.clone(),
        cover: meta.cover.clone(),
        flags: (flags != PageFlags::default()).then_some(flags),
        properties,
        files: look_assets(meta)
            .filter_map(|id| Some((id.clone(), r.asset_href(id)?)))
            .collect(),
    };
    let look = serde_json::to_string(&look)
        .ok()
        .filter(|j| j != "{}")
        .map(|j| format!("{LOOK_KEY}: {j}\n"))
        .unwrap_or_default();
    let created = chrono::DateTime::from_timestamp_millis(meta.created_at)
        .map(|d| d.to_rfc3339())
        .unwrap_or_default();
    let updated = chrono::DateTime::from_timestamp_millis(meta.updated_at)
        .map(|d| d.to_rfc3339())
        .unwrap_or_default();
    format!(
        "---\ntitle: {}\nid: {}\ncreated: {created}\nupdated: {updated}\n{look}---\n\n",
        serde_json::to_string(&meta.title).unwrap_or_default(),
        meta.id
    )
}

impl Store {
    /// Writes `<Title>.csv` beside a database page's `.md` file and one `.md` per row (front matter with the
    /// row's display values, then its body) into the `<Title>/` folder. Returns the number of files written.
    fn export_database_rows(
        &self,
        m: &PageMeta,
        md_path: &Path,
        r: &Resolver<'_>,
        used: &mut HashMap<PathBuf, HashSet<String>>,
        rel: &Path,
    ) -> Result<usize> {
        let (csv, _) = self.db_export(&m.id, None, "csv", &crate::NoProgress)?;
        if let Some(p) = md_path.parent() {
            std::fs::create_dir_all(p)?;
        }
        std::fs::write(md_path.with_extension("csv"), csv)?;
        let mut files = 1;
        let (header, rows) = self.db_export_rows(&m.id, None)?;
        if rows.is_empty() {
            return Ok(files);
        }
        let rows_rel = rel.with_extension("");
        let rows_dir = md_path.with_extension("");
        std::fs::create_dir_all(&rows_dir)?;
        // The files in the rows' cells, as links under the row's title (their cells hold only the names).
        let mut attached: HashMap<String, Vec<FileRef>> = HashMap::new();
        for row in self.db_query_all(&m.id, None)? {
            let files: Vec<FileRef> = row_files(&row).cloned().collect();
            if !files.is_empty() {
                attached.insert(row.id, files);
            }
        }
        let names = used.entry(rows_rel).or_default();
        // Rows sit one folder deeper than the database page: relative links climb one more level.
        let r = Resolver {
            depth: r.depth + 1,
            ..*r
        };
        for (row_id, cells) in rows {
            let title = cells.first().cloned().unwrap_or_default();
            let base = safe_file_name(&title);
            let mut name = base.clone();
            let mut n = 2;
            while names.contains(&name.to_lowercase()) {
                name = format!("{base} ({n})");
                n += 1;
            }
            names.insert(name.to_lowercase());
            let mut out = String::from("---\n");
            for (h, v) in header.iter().zip(&cells) {
                if !v.is_empty() {
                    out.push_str(&format!(
                        "{}: {}\n",
                        serde_json::to_string(h).unwrap_or_default(),
                        serde_json::to_string(v).unwrap_or_default()
                    ));
                }
            }
            out.push_str(&format!("id: {row_id}\n---\n\n"));
            out.push_str(&format!("# {}\n\n", crate::doc::markdown::escape(&title)));
            for f in attached.remove(&row_id).unwrap_or_default() {
                if let Some(href) = r.asset_href(&f.asset_id) {
                    out.push_str(&format!(
                        "[{}](<{href}>)\n\n",
                        crate::doc::markdown::escape(&f.name)
                    ));
                }
            }
            if let Some((d, _)) = self.doc_get(&row_id)? {
                out.push_str(&to_markdown(&d, &r));
                out.push('\n');
            }
            std::fs::write(rows_dir.join(format!("{name}.md")), out)?;
            files += 1;
        }
        Ok(files)
    }

    /// Exports pages into `dir`. Returns the number of files written.
    pub fn export_pages(
        &self,
        ids: &[String],
        dir: &Path,
        opts: ExportOptions,
        progress: &dyn Progress,
    ) -> Result<usize> {
        let s = self.session()?;
        if s.codec.encrypting() {
            self.require_reauth()?;
        }
        if ids.is_empty() || ids.len() > 1000 {
            return Err(StoreError::invalid_field(
                "pageIds",
                "invalid number of pages",
            ));
        }
        // Collect pages (roots + optional descendants), keeping parent links inside the export.
        let mut metas: Vec<PageMeta> = Vec::new();
        let mut seen = HashSet::new();
        let roots = self.page_get_meta(ids)?;
        let mut stack: Vec<PageMeta> = roots.into_iter().rev().collect();
        while let Some(m) = stack.pop() {
            if !seen.insert(m.id.clone()) || m.deleted_at.is_some() {
                continue;
            }
            if opts.include_children {
                let kids = self.page_children(&m.workspace_id, Some(&m.id))?;
                stack.extend(kids.into_iter().rev());
            }
            metas.push(m);
        }
        // Assign paths.
        let exported: HashSet<String> = metas.iter().map(|m| m.id.clone()).collect();
        let mut paths: HashMap<String, PathBuf> = HashMap::new();
        let mut used: HashMap<PathBuf, HashSet<String>> = HashMap::new();
        for m in &metas {
            let parent_dir = match m
                .parent_id
                .as_ref()
                .filter(|p| exported.contains(*p))
                .and_then(|p| paths.get(p))
            {
                Some(pp) => pp.with_extension(""),
                None => PathBuf::new(),
            };
            let base = safe_file_name(&m.title);
            let names = used.entry(parent_dir.clone()).or_default();
            let mut name = base.clone();
            let mut n = 2;
            while names.contains(&name.to_lowercase()) {
                name = format!("{base} ({n})");
                n += 1;
            }
            names.insert(name.to_lowercase());
            paths.insert(
                m.id.clone(),
                parent_dir.join(format!("{name}.{}", opts.format.ext())),
            );
        }
        let mut titles: HashMap<String, String> = metas
            .iter()
            .map(|m| (m.id.clone(), m.title.clone()))
            .collect();
        // Docs and assets.
        let mut docs: HashMap<String, TipTapDoc> = HashMap::new();
        let mut asset_ids: HashSet<String> = HashSet::new();
        let mut linked: HashSet<String> = HashSet::new();
        for m in &metas {
            asset_ids.extend(look_assets(m).cloned());
            if let Some((d, _)) = self.doc_get(&m.id)? {
                let x = crate::doc::index::extract(&d);
                asset_ids.extend(x.assets);
                linked.extend(x.links.into_iter().map(|l| l.target));
                linked.extend(embedded_ids(&d));
                docs.insert(m.id.clone(), d);
            }
            // A database's rows are written too: the files in their cells and in their own text belong to the export.
            if m.kind == PageKind::Database && opts.format == ExportFormat::Markdown {
                for row in self.db_query_all(&m.id, None)? {
                    asset_ids.extend(row_files(&row).map(|f| f.asset_id.clone()));
                    if let Some((d, _)) = self.doc_get(&row.id)? {
                        let x = crate::doc::index::extract(&d);
                        asset_ids.extend(x.assets);
                        linked.extend(x.links.into_iter().map(|l| l.target));
                        linked.extend(embedded_ids(&d));
                    }
                }
            }
        }
        // Pages mentioned or embedded but not exported keep their titles (ED-14: "Link to [Plan](emp://page/…)", not
        // "Untitled"); their links stay `emp://` so a re-import can resolve them.
        let outside: Vec<String> = linked
            .into_iter()
            .filter(|id| !titles.contains_key(id))
            .collect();
        for chunk in outside.chunks(500) {
            for m in self.page_get_meta(chunk)? {
                if m.deleted_at.is_none() {
                    titles.insert(m.id.clone(), m.title.clone());
                }
            }
        }
        let mut assets: HashMap<String, String> = HashMap::new();
        let mut files = 0usize;
        std::fs::create_dir_all(dir)?;
        if opts.include_assets {
            let adir = dir.join("assets");
            let ids: Vec<String> = asset_ids.into_iter().collect();
            for chunk in ids.chunks(1_000) {
                for a in self.asset_get(chunk)? {
                    if progress.cancelled() {
                        return Err(StoreError::Cancelled);
                    }
                    std::fs::create_dir_all(&adir)?;
                    let name = format!("{}-{}", a.id, safe_file_name(&a.name));
                    self.asset_save_to(&a.id, &adir.join(&name))?;
                    assets.insert(a.id, format!("assets/{name}"));
                    files += 1;
                }
            }
        }
        let total = metas.len() as u64;
        for (i, m) in metas.iter().enumerate() {
            if progress.cancelled() {
                return Err(StoreError::Cancelled);
            }
            let rel = paths.get(&m.id).cloned().unwrap_or_default();
            let depth = rel.components().count().saturating_sub(1);
            let r = Resolver {
                titles: &titles,
                paths: &paths,
                assets: &assets,
                depth,
            };
            let doc = docs.get(&m.id);
            let path = dir.join(&rel);
            let body = match opts.format {
                ExportFormat::Markdown if m.kind == PageKind::Database => {
                    // §17.5: a database exports as CSV plus a folder of row `.md` files.
                    files += self.export_database_rows(m, &path, &r, &mut used, &rel)?;
                    let csv_name = path
                        .with_extension("csv")
                        .file_name()
                        .map(|n| n.to_string_lossy().into_owned())
                        .unwrap_or_default();
                    let properties = self
                        .db_get_schema(&m.id)?
                        .properties
                        .into_iter()
                        .filter(|p| keeps_type(p.kind))
                        .map(|p| PropertySpec {
                            name: p.name,
                            kind: p.kind,
                            config: Some(p.config),
                        })
                        .collect();
                    let mut out = front_matter(m, &r, properties);
                    out.push_str(&format!("# {}\n\n", crate::doc::markdown::escape(&m.title)));
                    if let Some(d) = doc {
                        out.push_str(&to_markdown(d, &r));
                        out.push('\n');
                    }
                    out.push_str(&format!(
                        "Rows: [{}](<{}>)\n",
                        crate::doc::markdown::escape(&csv_name),
                        csv_name
                    ));
                    out
                }
                ExportFormat::Markdown => {
                    let mut out = front_matter(m, &r, Vec::new());
                    out.push_str(&format!("# {}\n\n", crate::doc::markdown::escape(&m.title)));
                    if let Some(d) = doc {
                        out.push_str(&to_markdown(d, &r));
                        out.push('\n');
                    } else if m.kind != PageKind::Doc {
                        out.push_str(&format!(
                            "*This {} page is exported separately.*\n",
                            m.kind.as_str()
                        ));
                    }
                    out
                }
                ExportFormat::Html => format!(
                    "<!doctype html><html><head><meta charset=\"utf-8\"><title>{t}</title></head><body><h1>{t}</h1>{b}</body></html>\n",
                    t = crate::doc::html::esc(&m.title),
                    b = doc.map(|d| to_html(d, &r)).unwrap_or_default()
                ),
                ExportFormat::Json => {
                    serde_json::to_string_pretty(&serde_json::json!({ "meta": m, "doc": doc }))?
                }
            };
            if let Some(p) = path.parent() {
                std::fs::create_dir_all(p)?;
            }
            std::fs::write(&path, body)?;
            files += 1;
            progress.progress(i as u64 + 1, total, "pages");
        }
        if s.codec.encrypting() {
            self.log_security_event(SecurityEvent::ExportPlain)?;
        }
        Ok(files)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn safe_names() {
        assert_eq!(safe_file_name("a/b: c?"), "a-b- c-");
        assert_eq!(safe_file_name("  "), "Untitled");
        assert_eq!(safe_file_name("..hidden"), "hidden");
    }
}
