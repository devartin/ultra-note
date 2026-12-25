//! Pages, the page tree and the trash (SPEC §10.2 `pages`, §11.3 Pages and docs, D-24 trash).
//!
//! Structure (`parent_id`, `sort_key`, `kind`, timestamps, `deleted_at`, `trash_root`) is plaintext; titles, icons,
//! covers and flags live in the payload (D-01). `rev` counts payload changes: moves and trash operations do not
//! change it. Sort keys are base-62 fractional indexes ([`crate::model::sort_key`]).
//!
//! Trash: deleting a page stamps `deleted_at` on its live subtree and `trash_root = 1` on the page itself.
//! Restoring brings back the pages trashed together with it (same `deleted_at`), under the original parent if it is
//! still live, otherwise at the root. Trash entries older than `trashRetentionDays` (default 30) are purged by
//! maintenance.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::Arc;

use emp_crypto::TableTag;
use rusqlite::{Connection, OptionalExtension, Row, Transaction, params};
use serde_json::Value;

use crate::codec::{Codec, RecordLoc};
use crate::doc::index::extract;
use crate::doc::schema::{container, normalize, regenerate_ids};
use crate::doc::walk::{find_block, remove_blocks};
use crate::model::sort_key::key_between;
use crate::model::{
    Backlink, Breadcrumb, Icon, OutlineItem, PageCreate, PageCreated, PageFont, PageGet, PageKind,
    PageMeta, PageMetaPatch, PagePayload, TemplateInfo, TipTapDoc, TipTapNode, ids::new_id,
    validate_title,
};
use crate::repo::docs::{insert_or_replace_doc, load_doc};
use crate::vault::{Session, StoreEvent};
use crate::{Progress, Result, Store, StoreError};

/// Maximum ids per bulk call (SPEC §11.1 list bound).
pub const MAX_IDS: usize = 1000;
/// Maximum tree depth accepted by moves and breadcrumbs.
pub const MAX_TREE_DEPTH: usize = 256;

/// Columns selected for a page row (`p` alias).
pub(crate) const PAGE_COLS: &str = "p.id, p.workspace_id, p.parent_id, p.kind, p.sort_key, p.created_at, p.updated_at, \
     p.deleted_at, p.trash_root, p.rev, p.enc, p.payload, \
     EXISTS(SELECT 1 FROM pages c WHERE c.workspace_id = p.workspace_id AND c.parent_id = p.id AND c.deleted_at IS NULL)";

/// A raw page row.
#[derive(Debug, Clone)]
pub(crate) struct PageRow {
    pub id: String,
    pub workspace_id: String,
    pub parent_id: Option<String>,
    pub kind: String,
    pub sort_key: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub deleted_at: Option<i64>,
    #[allow(dead_code)]
    pub trash_root: bool,
    pub rev: i64,
    pub enc: i64,
    pub payload: Vec<u8>,
    pub has_children: bool,
}

pub(crate) fn page_row(r: &Row<'_>) -> rusqlite::Result<PageRow> {
    Ok(PageRow {
        id: r.get(0)?,
        workspace_id: r.get(1)?,
        parent_id: r.get(2)?,
        kind: r.get(3)?,
        sort_key: r.get(4)?,
        created_at: r.get(5)?,
        updated_at: r.get(6)?,
        deleted_at: r.get(7)?,
        trash_root: r.get::<_, i64>(8)? == 1,
        rev: r.get(9)?,
        enc: r.get(10)?,
        payload: r.get(11)?,
        has_children: r.get(12)?,
    })
}

pub(crate) fn load_page(conn: &Connection, id: &str) -> Result<Option<PageRow>> {
    Ok(conn
        .prepare_cached(&format!("SELECT {PAGE_COLS} FROM pages p WHERE p.id = ?1"))?
        .query_row([id], page_row)
        .optional()?)
}

pub(crate) fn page_loc(id: &str, kind: &str, rev: i64) -> RecordLoc {
    RecordLoc::new(TableTag::Pages, id, kind, u64::try_from(rev).unwrap_or(0))
}

pub(crate) fn decode_page(codec: &Codec, row: &PageRow) -> Result<PagePayload> {
    codec.decode(
        &page_loc(&row.id, &row.kind, row.rev),
        row.enc,
        &row.payload,
    )
}

pub(crate) fn to_meta(row: &PageRow, p: PagePayload) -> Result<PageMeta> {
    Ok(PageMeta {
        id: row.id.clone(),
        workspace_id: row.workspace_id.clone(),
        parent_id: row.parent_id.clone(),
        kind: PageKind::parse(&row.kind)
            .ok_or_else(|| StoreError::Integrity("unknown page kind".into()))?,
        sort_key: row.sort_key.clone(),
        title: p.title,
        icon: p.icon,
        cover: p.cover,
        created_at: row.created_at,
        updated_at: row.updated_at,
        deleted_at: row.deleted_at,
        rev: row.rev,
        flags: p.flags,
        app_instance_id: p.app_instance_id,
        has_children: row.has_children,
    })
}

pub(crate) fn meta_of(codec: &Codec, row: &PageRow) -> Result<PageMeta> {
    to_meta(row, decode_page(codec, row)?)
}

/// Loads one page's meta.
pub(crate) fn load_meta(conn: &Connection, codec: &Codec, id: &str) -> Result<Option<PageMeta>> {
    load_page(conn, id)?.map(|r| meta_of(codec, &r)).transpose()
}

/// Rewrites a page payload with a new rev.
pub(crate) fn write_payload(
    tx: &Connection,
    codec: &Codec,
    row: &PageRow,
    payload: &PagePayload,
    new_rev: i64,
    now: i64,
) -> Result<()> {
    let e = codec.encode(&page_loc(&row.id, &row.kind, new_rev), payload)?;
    tx.prepare_cached(
        "UPDATE pages SET rev = ?2, updated_at = ?3, enc = ?4, payload = ?5 WHERE id = ?1",
    )?
    .execute(params![row.id, new_rev, now, e.enc, e.payload])?;
    Ok(())
}

/// Live siblings `(id, sort_key)` under `parent` in order.
fn siblings(tx: &Connection, ws: &str, parent: Option<&str>) -> Result<Vec<(String, String)>> {
    let mut st = tx.prepare_cached(
        "SELECT id, sort_key FROM pages WHERE workspace_id = ?1 AND parent_id IS ?2 AND deleted_at IS NULL ORDER BY sort_key, id",
    )?;
    let rows = st.query_map(params![ws, parent], |r| Ok((r.get(0)?, r.get(1)?)))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// A sort key placing a page after `after` / before `before` (or at the end) among `parent`'s children.
pub(crate) fn position_key(
    tx: &Connection,
    ws: &str,
    parent: Option<&str>,
    after: Option<&str>,
    before: Option<&str>,
    exclude: Option<&str>,
) -> Result<String> {
    let sibs: Vec<(String, String)> = siblings(tx, ws, parent)?
        .into_iter()
        .filter(|(id, _)| Some(id.as_str()) != exclude)
        .collect();
    let (lo, hi) = if let Some(a) = after {
        let i = sibs
            .iter()
            .position(|(id, _)| id == a)
            .ok_or_else(|| StoreError::invalid_field("afterId", "not a sibling"))?;
        (
            Some(sibs[i].1.clone()),
            sibs.get(i + 1).map(|s| s.1.clone()),
        )
    } else if let Some(b) = before {
        let i = sibs
            .iter()
            .position(|(id, _)| id == b)
            .ok_or_else(|| StoreError::invalid_field("beforeId", "not a sibling"))?;
        (
            i.checked_sub(1).map(|j| sibs[j].1.clone()),
            Some(sibs[i].1.clone()),
        )
    } else {
        (sibs.last().map(|s| s.1.clone()), None)
    };
    match key_between(lo.as_deref(), hi.as_deref()) {
        Ok(k) => Ok(k),
        // Equal neighbour keys (concurrent inserts): fall back to the end.
        Err(_) => key_between(sibs.last().map(|s| s.1.as_str()), None),
    }
}

/// Inserts a page row.
#[allow(clippy::too_many_arguments)]
pub(crate) fn insert_page(
    tx: &Connection,
    codec: &Codec,
    id: &str,
    ws: &str,
    parent: Option<&str>,
    kind: PageKind,
    sort_key: &str,
    payload: &PagePayload,
    now: i64,
) -> Result<()> {
    let e = codec.encode(&page_loc(id, kind.as_str(), 1), payload)?;
    tx.prepare_cached(
        "INSERT INTO pages (id, workspace_id, parent_id, kind, sort_key, created_at, updated_at, deleted_at, trash_root, rev, enc, payload)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, NULL, 0, 1, ?7, ?8)",
    )?
    .execute(params![id, ws, parent, kind.as_str(), sort_key, now, e.enc, e.payload])?;
    Ok(())
}

fn check_parent(tx: &Connection, ws: &str, parent: Option<&str>) -> Result<()> {
    if let Some(p) = parent {
        let row = load_page(tx, p)?.ok_or(StoreError::NotFound("parent page"))?;
        if row.workspace_id != ws {
            return Err(StoreError::invalid_field(
                "parentId",
                "parent is in another workspace",
            ));
        }
        if row.deleted_at.is_some() {
            return Err(StoreError::invalid_field(
                "parentId",
                "parent is in the trash",
            ));
        }
    } else {
        let exists: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM workspaces WHERE id = ?1)",
            [ws],
            |r| r.get(0),
        )?;
        if !exists {
            return Err(StoreError::NotFound("workspace"));
        }
    }
    Ok(())
}

fn subtree_ids(conn: &Connection, root: &str, live_only: bool) -> Result<Vec<String>> {
    let sql = if live_only {
        "WITH RECURSIVE sub(id) AS (SELECT ?1 UNION ALL SELECT p.id FROM pages p JOIN sub ON p.parent_id = sub.id WHERE p.deleted_at IS NULL) SELECT id FROM sub"
    } else {
        "WITH RECURSIVE sub(id) AS (SELECT ?1 UNION ALL SELECT p.id FROM pages p JOIN sub ON p.parent_id = sub.id) SELECT id FROM sub"
    };
    let mut st = conn.prepare_cached(sql)?;
    let rows = st.query_map([root], |r| r.get(0))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// Rewrites references to copied pages, databases, views and sheets (`pageId`, `databaseId`, `viewId`,
/// `workbookId`, `sheetId` attributes and `emp://page/…` links) so a copied page points at its copied contents.
pub(crate) fn remap_doc_refs(doc: &mut TipTapDoc, ids: &BTreeMap<String, String>) {
    fn node(n: &mut TipTapNode, ids: &BTreeMap<String, String>) {
        if let Some(attrs) = n.attrs.as_mut() {
            for k in ["pageId", "databaseId", "viewId", "workbookId", "sheetId"] {
                if let Some(Value::String(v)) = attrs.get(k)
                    && let Some(nv) = ids.get(v)
                {
                    attrs.insert(k.to_owned(), Value::String(nv.clone()));
                }
            }
        }
        for m in n.marks.iter_mut().flatten() {
            if let Some(attrs) = m.attrs.as_mut()
                && let Some(Value::String(h)) = attrs.get("href")
                && let Some(rest) = h.strip_prefix("emp://page/")
            {
                let (pid, tail) = rest.split_at(rest.find(['#', '?']).unwrap_or(rest.len()));
                if let Some(np) = ids.get(pid) {
                    let href = format!("emp://page/{np}{tail}");
                    attrs.insert("href".to_owned(), Value::String(href));
                }
            }
        }
        for c in n.content.iter_mut().flatten() {
            node(c, ids);
        }
    }
    for n in &mut doc.content {
        node(n, ids);
    }
}

/// Copies a page and its descendants under `parent`; pushes the new metas to `out`, root first.
///
/// * Documents and dashboards copy their document; databases copy schema, views, rows and row bodies; spreadsheets
///   copy every sheet. References inside copied documents are remapped to the copies (inline databases, sheet
///   embeds, sub-page links).
/// * `deep = false` still copies inline children (inline databases and sheets are part of the document).
/// * An app's hub is never copied (one instance per app); pages inside an app copy as plain pages.
#[allow(clippy::too_many_arguments)]
fn copy_tree(
    tx: &Transaction<'_>,
    codec: &Codec,
    src: &PageRow,
    parent: Option<&str>,
    sort_key: &str,
    deep: bool,
    title_suffix: &str,
    clear_template: bool,
    now: i64,
    out: &mut Vec<(PageMeta, Option<TipTapDoc>)>,
    ids: &mut BTreeMap<String, String>,
    depth: usize,
) -> Result<()> {
    if depth > MAX_TREE_DEPTH {
        return Err(StoreError::invalid("page tree is too deep"));
    }
    let kind = PageKind::parse(&src.kind)
        .ok_or_else(|| StoreError::Integrity("unknown page kind".into()))?;
    let mut payload = decode_page(codec, src)?;
    if depth == 0 && payload.app_instance_id.is_some() {
        let parent_app = match &src.parent_id {
            Some(p) => match load_page(tx, p)? {
                Some(pr) => decode_page(codec, &pr)?.app_instance_id,
                None => None,
            },
            None => None,
        };
        if parent_app != payload.app_instance_id {
            return Err(StoreError::Unsupported(
                "apps can’t be duplicated; each app is installed once",
            ));
        }
    }
    let at = out.len();
    let id = match kind {
        PageKind::Database => {
            let id = crate::repo::databases::copy_database_tx(
                tx,
                codec,
                &src.id,
                parent,
                sort_key,
                title_suffix,
                true,
                now,
                ids,
            )?;
            if clear_template && payload.flags.template.is_some() {
                let row = load_page(tx, &id)?.ok_or(StoreError::NotFound("page"))?;
                let mut p = decode_page(codec, &row)?;
                p.flags.template = None;
                write_payload(tx, codec, &row, &p, row.rev + 1, now)?;
            }
            id
        }
        _ => {
            payload.title.push_str(title_suffix);
            payload.template_key = None;
            payload.app_instance_id = None;
            if clear_template {
                payload.flags.template = None;
            }
            let id = new_id();
            insert_page(
                tx,
                codec,
                &id,
                &src.workspace_id,
                parent,
                kind,
                sort_key,
                &payload,
                now,
            )?;
            ids.insert(src.id.clone(), id.clone());
            if kind == PageKind::Sheet {
                crate::repo::workbooks::copy_workbook_tx(tx, codec, &src.id, &id, ids)?;
            }
            id
        }
    };
    let row = load_page(tx, &id)?.ok_or(StoreError::NotFound("page"))?;
    out.push((meta_of(codec, &row)?, None));
    // Children (sub-pages, inline databases and sheets) before the document, so its references can be remapped.
    let src_app = decode_page(codec, src)?.app_instance_id;
    let mut st = tx.prepare_cached(&format!(
        "SELECT {PAGE_COLS} FROM pages p WHERE p.workspace_id = ?1 AND p.parent_id = ?2 AND p.deleted_at IS NULL \
         ORDER BY p.sort_key, p.id"
    ))?;
    let kids: Vec<PageRow> = st
        .query_map(params![src.workspace_id, src.id], page_row)?
        .collect::<rusqlite::Result<_>>()?;
    drop(st);
    let mut last: Option<String> = None;
    for k in kids {
        let kp = decode_page(codec, &k)?;
        if !deep && kp.flags.inline != Some(true) {
            continue;
        }
        // An app hub inside a project stays where it is (apps are installed once).
        if kp.app_instance_id.is_some() && kp.app_instance_id != src_app {
            continue;
        }
        let key = key_between(last.as_deref(), None)?;
        copy_tree(
            tx,
            codec,
            &k,
            Some(&id),
            &key,
            deep,
            "",
            clear_template,
            now,
            out,
            ids,
            depth + 1,
        )?;
        last = Some(key);
    }
    if matches!(kind, PageKind::Doc | PageKind::Dashboard | PageKind::App)
        && let Some((mut doc, _)) = load_doc(tx, codec, &src.id)?
    {
        regenerate_ids(&mut doc)?;
        remap_doc_refs(&mut doc, ids);
        insert_or_replace_doc(tx, codec, &id, "page", &doc, 1, now)?;
        out[at].1 = Some(doc);
    }
    if depth == 0 {
        // Databases copied together keep their relations among themselves (not to the originals).
        let back: HashMap<&str, &str> = ids.iter().map(|(k, v)| (v.as_str(), k.as_str())).collect();
        let pairs: Vec<(String, String)> = out
            .iter()
            .filter(|(m, _)| m.kind == PageKind::Database)
            .filter_map(|(m, _)| Some((back.get(m.id.as_str())?.to_string(), m.id.clone())))
            .collect();
        if pairs.len() > 1 {
            crate::repo::databases::relink_copied_databases_tx(tx, codec, &pairs, ids, now)?;
        }
    }
    Ok(())
}

/// A database row that links somewhere: its title, icon and path (its database last).
type LinkingRow = (String, Option<Icon>, Vec<String>);

impl Store {
    pub(crate) fn tree_changed(
        &self,
        workspace_id: &str,
        upserted: Vec<PageMeta>,
        removed: Vec<String>,
    ) {
        self.emit(StoreEvent::TreeChanged {
            workspace_id: workspace_id.to_owned(),
            upserted,
            removed,
        });
    }

    /// A write outside the page commands moved this page's edited time (a spreadsheet edit): the tree (top bar,
    /// project contents, Home's Recent) gets the page's new meta, as it does after a document save.
    pub(crate) fn page_edited(&self, page_id: &str) {
        let Ok(s) = self.session() else { return };
        if let Ok(Some(meta)) = self.read(|c| load_meta(c, &s.codec, page_id))
            && meta.deleted_at.is_none()
        {
            let ws = meta.workspace_id.clone();
            self.tree_changed(&ws, vec![meta], Vec::new());
        }
    }

    /// Every live page of a workspace in depth-first tree order.
    pub fn page_tree(&self, workspace_id: &str) -> Result<Vec<PageMeta>> {
        let s = self.session()?;
        let rows: Vec<PageRow> = self.read(|c| {
            let mut st = c.prepare_cached(&format!(
                "SELECT {PAGE_COLS} FROM pages p WHERE p.workspace_id = ?1 AND p.deleted_at IS NULL ORDER BY p.sort_key, p.id"
            ))?;
            let rows = st.query_map([workspace_id], page_row)?;
            Ok(rows.collect::<rusqlite::Result<_>>()?)
        })?;
        let mut by_parent: HashMap<Option<String>, Vec<PageRow>> = HashMap::new();
        let ids: HashSet<String> = rows.iter().map(|r| r.id.clone()).collect();
        for r in rows {
            // Orphans (parent missing) are shown at the root.
            let key = r.parent_id.clone().filter(|p| ids.contains(p));
            by_parent.entry(key).or_default().push(r);
        }
        let mut out = Vec::with_capacity(ids.len());
        let mut stack: Vec<PageRow> = by_parent.remove(&None).unwrap_or_default();
        stack.reverse();
        while let Some(r) = stack.pop() {
            if let Some(mut kids) = by_parent.remove(&Some(r.id.clone())) {
                kids.reverse();
                stack.extend(kids);
            }
            out.push(meta_of(&s.codec, &r)?);
        }
        Ok(out)
    }

    /// The live database pages of a workspace (any depth), in no particular order: what callers that look for an
    /// app's databases need, without decoding every page of the tree (5,000 pages cost ~15-25 ms per call, which
    /// every finance read paid before its cached ledger could answer, 3c perf).
    pub fn database_pages(&self, workspace_id: &str) -> Result<Vec<PageMeta>> {
        let s = self.session()?;
        let rows: Vec<PageRow> = self.read(|c| {
            let mut st = c.prepare_cached(&format!(
                "SELECT {PAGE_COLS} FROM pages p WHERE p.workspace_id = ?1 AND p.kind = 'database' AND p.deleted_at IS NULL"
            ))?;
            let rows = st.query_map([workspace_id], page_row)?;
            Ok(rows.collect::<rusqlite::Result<_>>()?)
        })?;
        rows.iter().map(|r| meta_of(&s.codec, r)).collect()
    }

    /// Live children of a page (or of the workspace root) in order.
    pub fn page_children(
        &self,
        workspace_id: &str,
        parent_id: Option<&str>,
    ) -> Result<Vec<PageMeta>> {
        let s = self.session()?;
        self.read(|c| {
            let mut st = c.prepare_cached(&format!(
                "SELECT {PAGE_COLS} FROM pages p WHERE p.workspace_id = ?1 AND p.parent_id IS ?2 AND p.deleted_at IS NULL ORDER BY p.sort_key, p.id"
            ))?;
            let rows: Vec<PageRow> = st
                .query_map(params![workspace_id, parent_id], page_row)?
                .collect::<rusqlite::Result<_>>()?;
            rows.iter().map(|r| meta_of(&s.codec, r)).collect()
        })
    }

    /// Ancestors of a page, root first.
    pub fn page_breadcrumbs(&self, id: &str) -> Result<Vec<Breadcrumb>> {
        let s = self.session()?;
        self.read(|c| {
            let mut out = Vec::new();
            let mut cur = load_page(c, id)?
                .ok_or(StoreError::NotFound("page"))?
                .parent_id;
            while let Some(p) = cur {
                if out.len() > MAX_TREE_DEPTH {
                    break;
                }
                let Some(row) = load_page(c, &p)? else { break };
                let payload = decode_page(&s.codec, &row)?;
                out.push(Breadcrumb {
                    id: row.id.clone(),
                    title: payload.title,
                    icon: payload.icon,
                });
                cur = row.parent_id;
            }
            out.reverse();
            Ok(out)
        })
    }

    /// `page_get`.
    pub fn page_get(&self, id: &str) -> Result<PageGet> {
        let s = self.session()?;
        let (meta, doc) = self.read(|c| {
            let meta = load_meta(c, &s.codec, id)?.ok_or(StoreError::NotFound("page"))?;
            let doc = load_doc(c, &s.codec, id)?;
            Ok((meta, doc))
        })?;
        let (doc, doc_rev) = match doc {
            Some((d, r)) => (Some(d), r),
            None => (None, 0),
        };
        Ok(PageGet {
            breadcrumbs: self.page_breadcrumbs(id)?,
            meta,
            doc,
            doc_rev,
        })
    }

    /// `page_get_meta` (missing ids are skipped).
    pub fn page_get_meta(&self, ids: &[String]) -> Result<Vec<PageMeta>> {
        if ids.len() > MAX_IDS {
            return Err(StoreError::TooLarge("too many ids"));
        }
        let s = self.session()?;
        self.read(|c| {
            let mut out = Vec::with_capacity(ids.len());
            for id in ids {
                if let Some(m) = load_meta(c, &s.codec, id)? {
                    out.push(m);
                }
            }
            Ok(out)
        })
    }

    /// `page_create` (any kind; the IPC handler restricts `kind` to `doc` / `dashboard`).
    pub fn page_create(&self, req: PageCreate) -> Result<PageCreated> {
        self.page_create_inner(req, true)
    }

    /// [`Self::page_create`]; `tick` is false for pages the app makes on the user's behalf (daily notes and their
    /// Journal), which must not tick Getting Started's "Write a document".
    fn page_create_inner(&self, req: PageCreate, tick: bool) -> Result<PageCreated> {
        let title = req.title.clone().unwrap_or_default();
        validate_title(&title)?;
        let project = req.flags.as_ref().and_then(|f| f.project) == Some(true);
        if project && req.kind != PageKind::Doc {
            return Err(StoreError::invalid("only documents can be projects"));
        }
        // "Write a document" is a document: a project or a dashboard does not tick it (r1-shell-x-apps).
        let tick = tick && req.kind == PageKind::Doc && !project;
        let s = self.session()?;
        let mut doc = req.doc.clone();
        if let Some(d) = doc.as_mut() {
            normalize(d)?;
        }
        let now = self.now();
        let sess = Arc::clone(&s);
        let (meta, doc_rev, extra) = self.write(move |tx| {
            let codec = &sess.codec;
            check_parent(tx, &req.workspace_id, req.parent_id.as_deref())?;
            let key = position_key(
                tx,
                &req.workspace_id,
                req.parent_id.as_deref(),
                req.after_id.as_deref(),
                None,
                None,
            )?;
            if let Some(tpl) = &req.template_page_id {
                let src = load_page(tx, tpl)?.ok_or(StoreError::NotFound("template page"))?;
                let mut out = Vec::new();
                copy_tree(
                    tx,
                    codec,
                    &src,
                    req.parent_id.as_deref(),
                    &key,
                    true,
                    "",
                    true,
                    now,
                    &mut out,
                    &mut BTreeMap::new(),
                    0,
                )?;
                let mut out = out.into_iter();
                let (mut root, root_doc) = out
                    .next()
                    .ok_or(StoreError::Internal("template copy".into()))?;
                let row = load_page(tx, &root.id)?.ok_or(StoreError::NotFound("page"))?;
                let mut payload = decode_page(codec, &row)?;
                if req.title.is_some() {
                    payload.title.clone_from(&title);
                }
                if req.icon.is_some() {
                    payload.icon.clone_from(&req.icon);
                }
                if let Some(f) = &req.flags {
                    payload.flags.apply(f);
                }
                write_payload(tx, codec, &row, &payload, row.rev + 1, now)?;
                root = load_meta(tx, codec, &root.id)?.ok_or(StoreError::NotFound("page"))?;
                let rev = i64::from(root_doc.is_some());
                let mut extra = vec![(root.clone(), root_doc)];
                extra.extend(out);
                return Ok((root, rev, extra));
            }
            let id = new_id();
            let mut payload = PagePayload::new(&title);
            payload.icon.clone_from(&req.icon);
            // A new document starts with the workspace's page defaults (Settings → Appearance: font, full width,
            // small text; EE-14), as in the browser backend. Only values that differ from the plain default are set.
            if req.kind == PageKind::Doc
                && let Some(ws) = crate::repo::workspaces::load_ws(tx, codec, &req.workspace_id)?
            {
                let d = &ws.payload.defaults;
                payload.flags.font = (d.font != PageFont::Sans).then_some(d.font);
                payload.flags.full_width = d.full_width.then_some(true);
                payload.flags.small_text = d.small_text.then_some(true);
            }
            if let Some(f) = &req.flags {
                payload.flags.apply(f);
            }
            insert_page(
                tx,
                codec,
                &id,
                &req.workspace_id,
                req.parent_id.as_deref(),
                req.kind,
                &key,
                &payload,
                now,
            )?;
            let mut rev = 0;
            if let Some(d) = &doc {
                insert_or_replace_doc(tx, codec, &id, "page", d, 1, now)?;
                rev = 1;
            }
            let meta = load_meta(tx, codec, &id)?.ok_or(StoreError::NotFound("page"))?;
            Ok((meta.clone(), rev, vec![(meta, doc)]))
        })?;
        for (m, d) in &extra {
            self.index_page(&s, m, d.as_ref());
        }
        let mut upserted: Vec<PageMeta> = extra.into_iter().map(|(m, _)| m).collect();
        if let Some(p) = &meta.parent_id
            && let Ok(Some(pm)) = self.read(|c| load_meta(c, &s.codec, p))
        {
            upserted.push(pm);
        }
        self.tree_changed(&meta.workspace_id, upserted, Vec::new());
        if tick {
            self.tour_tick_quiet("create_page");
        }
        Ok(PageCreated { meta, doc_rev })
    }

    /// `page_update_meta`.
    pub fn page_update_meta(&self, id: &str, patch: PageMetaPatch) -> Result<PageMeta> {
        if let Some(t) = &patch.title {
            validate_title(t)?;
        }
        let s = self.session()?;
        let now = self.now();
        let sess = Arc::clone(&s);
        let id = id.to_owned();
        let meta = self.write(move |tx| {
            let row = load_page(tx, &id)?.ok_or(StoreError::NotFound("page"))?;
            if patch.flags.as_ref().and_then(|f| f.project) == Some(true)
                && row.kind != PageKind::Doc.as_str()
            {
                return Err(StoreError::invalid("only documents can be projects"));
            }
            let mut p = decode_page(&sess.codec, &row)?;
            if let Some(t) = patch.title {
                p.title = t;
            }
            if let Some(i) = patch.icon {
                p.icon = i;
            }
            if let Some(c) = patch.cover {
                p.cover = c;
            }
            if let Some(f) = &patch.flags {
                p.flags.apply(f);
            }
            write_payload(tx, &sess.codec, &row, &p, row.rev + 1, now)?;
            load_meta(tx, &sess.codec, &row.id)?.ok_or(StoreError::NotFound("page"))
        })?;
        self.index_page(&s, &meta, None);
        self.emit(StoreEvent::PageChanged {
            id: meta.id.clone(),
            meta_rev: Some(meta.rev),
            doc_rev: None,
        });
        self.tree_changed(&meta.workspace_id, vec![meta.clone()], Vec::new());
        Ok(meta)
    }

    /// `page_move`: re-parents and/or reorders a page (cycle-checked).
    pub fn page_move(
        &self,
        id: &str,
        parent_id: Option<&str>,
        before_id: Option<&str>,
        after_id: Option<&str>,
    ) -> Result<PageMeta> {
        let s = self.session()?;
        let now = self.now();
        let sess = Arc::clone(&s);
        let (id, parent, before, after) = (
            id.to_owned(),
            parent_id.map(str::to_owned),
            before_id.map(str::to_owned),
            after_id.map(str::to_owned),
        );
        let (meta, old_parent) = self.write(move |tx| {
            let row = load_page(tx, &id)?.ok_or(StoreError::NotFound("page"))?;
            if row.deleted_at.is_some() {
                return Err(StoreError::invalid("the page is in the trash"));
            }
            check_parent(tx, &row.workspace_id, parent.as_deref())?;
            // Cycle check: walk up from the new parent.
            let mut cur = parent.clone();
            let mut depth = 0;
            while let Some(p) = cur {
                if p == id {
                    return Err(StoreError::invalid_field(
                        "parentId",
                        "a page cannot be moved into itself",
                    ));
                }
                depth += 1;
                if depth > MAX_TREE_DEPTH {
                    return Err(StoreError::invalid("page tree is too deep"));
                }
                cur = load_page(tx, &p)?.and_then(|r| r.parent_id);
            }
            let key = position_key(
                tx,
                &row.workspace_id,
                parent.as_deref(),
                after.as_deref(),
                before.as_deref(),
                Some(&id),
            )?;
            tx.prepare_cached(
                "UPDATE pages SET parent_id = ?2, sort_key = ?3, updated_at = ?4 WHERE id = ?1",
            )?
            .execute(params![id, parent, key, now])?;
            let meta = load_meta(tx, &sess.codec, &id)?.ok_or(StoreError::NotFound("page"))?;
            Ok((meta, row.parent_id))
        })?;
        self.index_page(&s, &meta, None);
        let mut up = vec![meta.clone()];
        for p in [old_parent, meta.parent_id.clone()].into_iter().flatten() {
            if let Ok(Some(m)) = self.read(|c| load_meta(c, &s.codec, &p)) {
                up.push(m);
            }
        }
        self.tree_changed(&meta.workspace_id, up, Vec::new());
        Ok(meta)
    }

    /// `page_delete`: moves pages (with their live subtrees) to the trash.
    pub fn page_delete(&self, ids: &[String]) -> Result<()> {
        if ids.len() > MAX_IDS {
            return Err(StoreError::TooLarge("too many ids"));
        }
        let s = self.session()?;
        let now = self.now();
        let ids = ids.to_vec();
        let sess = Arc::clone(&s);
        let removed: Vec<(String, Vec<String>)> = self.write(move |tx| {
            let mut out = Vec::new();
            for id in ids {
                let Some(row) = load_page(tx, &id)? else {
                    continue;
                };
                if row.deleted_at.is_some() {
                    continue;
                }
                let sub = subtree_ids(tx, &id, true)?;
                for sid in &sub {
                    tx.prepare_cached(
                        "UPDATE pages SET deleted_at = ?2 WHERE id = ?1 AND deleted_at IS NULL",
                    )?
                    .execute(params![sid, now])?;
                }
                tx.prepare_cached("UPDATE pages SET trash_root = 1 WHERE id = ?1")?
                    .execute([&id])?;
                // Trashed pages leave the workspace's favourites (as the browser backend does). They keep their
                // place in recents (`workspace_open` returns them too; the app lists only pages of its tree, so Home
                // leaves them out while they are in Trash), so a restored page is back in Recent here and after a
                // restart; purging removes them for good.
                if let Some(mut ws) =
                    crate::repo::workspaces::load_ws(tx, &sess.codec, &row.workspace_id)?
                {
                    let gone: HashSet<&String> = sub.iter().collect();
                    let nf = ws.payload.favorites.len();
                    ws.payload.favorites.retain(|f| !gone.contains(f));
                    if ws.payload.favorites.len() != nf {
                        ws.rev += 1;
                        crate::repo::workspaces::save_ws(tx, &sess.codec, &ws, now)?;
                    }
                }
                out.push((row.workspace_id, sub));
            }
            Ok(out)
        })?;
        for (ws, sub) in removed {
            {
                let mut idx = s.search.write();
                for id in &sub {
                    idx.set_hidden(id, true);
                }
            }
            self.tree_changed(&ws, Vec::new(), sub);
        }
        Ok(())
    }

    /// `page_restore`: restores trashed pages (to the root if the parent is gone). Pages that belong inside one another
    /// come back inside one another, whatever order they are named in.
    pub fn page_restore(&self, ids: &[String]) -> Result<Vec<PageMeta>> {
        if ids.len() > MAX_IDS {
            return Err(StoreError::TooLarge("too many ids"));
        }
        let s = self.session()?;
        let sess = Arc::clone(&s);
        let ids = ids.to_vec();
        let restored: Vec<(PageMeta, Vec<String>)> = self.write(move |tx| {
            let mut out = Vec::new();
            // The outer page first: a page whose parent is still in Trash goes to the top level.
            let mut by_depth = Vec::with_capacity(ids.len());
            for id in ids {
                let (mut depth, mut up) = (0usize, load_page(tx, &id)?.and_then(|r| r.parent_id));
                while let Some(p) = up.filter(|_| depth < crate::search::MAX_PATH_DEPTH) {
                    depth += 1;
                    up = load_page(tx, &p)?.and_then(|r| r.parent_id);
                }
                by_depth.push((depth, id));
            }
            by_depth.sort_by_key(|(depth, _)| *depth);
            for (_, id) in by_depth {
                let Some(row) = load_page(tx, &id)? else { continue };
                let Some(at) = row.deleted_at else { continue };
                let sql = "WITH RECURSIVE sub(id) AS (SELECT ?1 UNION ALL SELECT p.id FROM pages p JOIN sub ON p.parent_id = sub.id WHERE p.deleted_at = ?2 AND p.trash_root = 0) SELECT id FROM sub";
                let sub: Vec<String> = {
                    let mut st = tx.prepare_cached(sql)?;
                    let rows = st.query_map(params![id, at], |r| r.get(0))?;
                    rows.collect::<rusqlite::Result<_>>()?
                };
                for sid in &sub {
                    tx.prepare_cached("UPDATE pages SET deleted_at = NULL, trash_root = 0 WHERE id = ?1")?
                        .execute([sid])?;
                }
                let parent_live = match &row.parent_id {
                    Some(p) => load_page(tx, p)?.is_some_and(|r| r.deleted_at.is_none()),
                    None => true,
                };
                if !parent_live {
                    let key = position_key(tx, &row.workspace_id, None, None, None, Some(&id))?;
                    tx.prepare_cached("UPDATE pages SET parent_id = NULL, sort_key = ?2 WHERE id = ?1")?
                        .execute(params![id, key])?;
                }
                let meta = load_meta(tx, &sess.codec, &id)?.ok_or(StoreError::NotFound("page"))?;
                out.push((meta, sub));
            }
            Ok(out)
        })?;
        let mut metas = Vec::new();
        // One change per workspace, however many pages came back: every open screen reads the tree again for each.
        let mut back: BTreeMap<String, Vec<String>> = BTreeMap::new();
        {
            let mut idx = s.search.write();
            for (meta, sub) in restored {
                for id in &sub {
                    idx.set_hidden(id, false);
                }
                back.entry(meta.workspace_id.clone())
                    .or_default()
                    .extend(sub);
                metas.push(meta);
            }
        }
        for (ws, ids) in back {
            let mut upserted = Vec::with_capacity(ids.len());
            for chunk in ids.chunks(MAX_IDS) {
                upserted.extend(self.page_get_meta(chunk)?);
            }
            self.tree_changed(&ws, upserted, Vec::new());
        }
        Ok(metas)
    }

    /// `page_purge`: permanently deletes pages and their subtrees (docs and versions go with them).
    pub fn page_purge(&self, ids: &[String]) -> Result<()> {
        if ids.len() > MAX_IDS {
            return Err(StoreError::TooLarge("too many ids"));
        }
        let s = self.session()?;
        let now = self.now();
        let sess = Arc::clone(&s);
        let ids = ids.to_vec();
        let removed: Vec<(String, Vec<String>)> = self.write(move |tx| {
            let mut out = Vec::new();
            for id in ids {
                let Some(row) = load_page(tx, &id)? else {
                    continue;
                };
                let sub = subtree_ids(tx, &id, false)?;
                crate::repo::rows::delete_row_secrets(tx, &sess.codec, &sub)?;
                tx.prepare_cached("DELETE FROM pages WHERE id = ?1")?
                    .execute([&id])?;
                // Gone for good: out of the workspace's recents (Trash kept them) and favourites.
                if let Some(mut ws) =
                    crate::repo::workspaces::load_ws(tx, &sess.codec, &row.workspace_id)?
                {
                    let gone: HashSet<&String> = sub.iter().collect();
                    let (nf, nr) = (ws.payload.favorites.len(), ws.payload.recents.len());
                    ws.payload.favorites.retain(|f| !gone.contains(f));
                    ws.payload.recents.retain(|r| !gone.contains(r));
                    ws.payload.recent_at.retain(|r, _| !gone.contains(r));
                    if ws.payload.favorites.len() != nf || ws.payload.recents.len() != nr {
                        ws.rev += 1;
                        crate::repo::workspaces::save_ws(tx, &sess.codec, &ws, now)?;
                    }
                }
                out.push((row.workspace_id, sub));
            }
            Ok(out)
        })?;
        if !removed.is_empty() {
            self.search_drop_snapshot(&s);
        }
        for (ws, sub) in removed {
            crate::repo::workbooks::forget_engines(&s, &sub);
            {
                let mut idx = s.search.write();
                let mut links = s.links.write();
                for row in idx.remove_rows_of(&sub.iter().map(String::as_str).collect()) {
                    links.remove(&row);
                }
                for id in &sub {
                    idx.remove(id);
                    links.remove(id);
                }
            }
            self.tree_changed(&ws, Vec::new(), sub);
        }
        Ok(())
    }

    /// `trash_list`: trash roots of a workspace, newest first, optionally filtered by title. A root's `hasChildren`
    /// says whether sub-pages went to Trash with it (they are not listed on their own), so its row can say so.
    pub fn trash_list(&self, workspace_id: &str, q: Option<&str>) -> Result<Vec<PageMeta>> {
        let s = self.session()?;
        let needle = q
            .map(crate::search::tokenize::normalize_term)
            .filter(|n| !n.is_empty());
        self.read(|c| {
            let mut st = c.prepare_cached(&format!(
                "SELECT {PAGE_COLS} FROM pages p WHERE p.workspace_id = ?1 AND p.deleted_at IS NOT NULL AND p.trash_root = 1 ORDER BY p.deleted_at DESC"
            ))?;
            let rows: Vec<PageRow> = st.query_map([workspace_id], page_row)?.collect::<rusqlite::Result<_>>()?;
            let mut kids = c.prepare_cached(
                "SELECT EXISTS(SELECT 1 FROM pages c WHERE c.workspace_id = ?1 AND c.parent_id = ?2 \
                 AND c.deleted_at IS NOT NULL AND c.trash_root = 0)",
            )?;
            let mut out = Vec::new();
            for mut r in rows {
                r.has_children = kids.query_row(rusqlite::params![workspace_id, r.id], |x| x.get(0))?;
                let m = meta_of(&s.codec, &r)?;
                if needle
                    .as_ref()
                    .is_none_or(|n| crate::search::tokenize::normalize_term(&m.title).contains(n.as_str()))
                {
                    out.push(m);
                }
            }
            Ok(out)
        })
    }

    /// `trash_empty` (job): purges every trash root of a workspace, and every deleted row.
    pub fn trash_empty(&self, workspace_id: &str, progress: &dyn Progress) -> Result<usize> {
        let roots: Vec<String> = self
            .trash_list(workspace_id, None)?
            .into_iter()
            .map(|m| m.id)
            .collect();
        let rows = self.trash_rows_all(workspace_id)?;
        let total = (roots.len() + rows.len()) as u64;
        for (i, chunk) in roots.chunks(100).enumerate() {
            if progress.cancelled() {
                return Err(StoreError::Cancelled);
            }
            self.page_purge(chunk)?;
            progress.progress(((i + 1) * 100).min(roots.len()) as u64, total, "trash");
        }
        for (i, chunk) in rows.chunks(crate::repo::rows::MAX_BATCH).enumerate() {
            if progress.cancelled() {
                return Err(StoreError::Cancelled);
            }
            self.trash_rows_purge(chunk)?;
            let done = roots.len() + ((i + 1) * crate::repo::rows::MAX_BATCH).min(rows.len());
            progress.progress(done as u64, total, "trash");
        }
        Ok(roots.len() + rows.len())
    }

    /// Purges trash older than `trashRetentionDays` (maintenance): pages, and rows deleted from a database.
    pub fn trash_purge_expired(&self) -> Result<usize> {
        let days = i64::from(self.vault_settings()?.trash_retention_days);
        let cutoff = self.now() - days * 86_400_000;
        let ids: Vec<String> = self.read(|c| {
            let mut st = c.prepare_cached("SELECT id FROM pages WHERE trash_root = 1 AND deleted_at IS NOT NULL AND deleted_at < ?1")?;
            let rows = st.query_map([cutoff], |r| r.get(0))?;
            Ok(rows.collect::<rusqlite::Result<_>>()?)
        })?;
        for chunk in ids.chunks(100) {
            self.page_purge(chunk)?;
        }
        Ok(ids.len() + self.trash_rows_purge_before(cutoff)?)
    }

    /// `page_duplicate` (job): copies a doc/dashboard page (deep: with its doc-page descendants) right after it.
    pub fn page_duplicate(&self, id: &str, deep: bool) -> Result<PageMeta> {
        let s = self.session()?;
        let now = self.now();
        let sess = Arc::clone(&s);
        let id = id.to_owned();
        let copies = self.write(move |tx| {
            let src = load_page(tx, &id)?.ok_or(StoreError::NotFound("page"))?;
            let key = position_key(
                tx,
                &src.workspace_id,
                src.parent_id.as_deref(),
                Some(&src.id),
                None,
                None,
            )?;
            let mut out = Vec::new();
            copy_tree(
                tx,
                &sess.codec,
                &src,
                src.parent_id.as_deref(),
                &key,
                deep,
                " (copy)",
                false,
                now,
                &mut out,
                &mut BTreeMap::new(),
                0,
            )?;
            Ok(out)
        })?;
        for (m, d) in &copies {
            self.index_page(&s, m, d.as_ref());
        }
        let root = copies
            .first()
            .map(|c| c.0.clone())
            .ok_or(StoreError::Internal("duplicate".into()))?;
        self.tree_changed(
            &root.workspace_id,
            copies.into_iter().map(|c| c.0).collect(),
            Vec::new(),
        );
        Ok(root)
    }

    /// `page_turn_into_page`: moves blocks into a new child page and leaves a `pageRef` in their place.
    /// A `pre_bulk` version of the source doc is saved first.
    pub fn page_turn_into_page(
        &self,
        source_id: &str,
        block_ids: &[String],
        title: &str,
    ) -> Result<(PageMeta, i64)> {
        validate_title(title)?;
        if block_ids.is_empty() || block_ids.len() > 10_000 {
            return Err(StoreError::invalid_field(
                "blockIds",
                "invalid number of blocks",
            ));
        }
        let s = self.session()?;
        let now = self.now();
        let sess = Arc::clone(&s);
        let (source, blocks, title) = (source_id.to_owned(), block_ids.to_vec(), title.to_owned());
        let (meta, new_doc, child_doc, new_rev) = self.write(move |tx| {
            let codec = &sess.codec;
            let src = load_page(tx, &source)?.ok_or(StoreError::NotFound("page"))?;
            let (mut doc, rev) =
                load_doc(tx, codec, &source)?.ok_or(StoreError::NotFound("document"))?;
            crate::repo::versions::insert_version(
                tx,
                codec,
                &source,
                crate::model::VersionTargetKind::PageDoc,
                crate::model::VersionReason::PreBulk,
                None,
                &serde_json::to_value(&doc)?,
                now,
            )?;
            // The first selected block (in document order) is replaced by the page reference.
            let first = {
                let mut first = None;
                crate::doc::walk::for_each_block(&doc, &mut |b| {
                    if first.is_none() && blocks.iter().any(|x| x == b.id) {
                        first = Some(b.id.to_owned());
                    }
                });
                first.ok_or_else(|| StoreError::invalid_field("blockIds", "no such block"))?
            };
            let id = new_id();
            let placeholder = container(
                TipTapNode::new("pageRef").with_attr("pageId", serde_json::json!(id)),
                None,
            )?;
            let ph_id = placeholder.attr_str("id").unwrap_or_default().to_owned();
            crate::doc::walk::insert_before(&mut doc, &first, placeholder);
            let moved = remove_blocks(&mut doc, &blocks);
            normalize(&mut doc)?;
            if find_block(&doc, &ph_id).is_none() {
                return Err(StoreError::Internal(
                    "turn-into-page lost its placeholder".into(),
                ));
            }
            let mut child = TipTapDoc::from_blocks(moved);
            normalize(&mut child)?;
            let key = position_key(tx, &src.workspace_id, Some(&source), None, None, None)?;
            insert_page(
                tx,
                codec,
                &id,
                &src.workspace_id,
                Some(&source),
                PageKind::Doc,
                &key,
                &PagePayload::new(&title),
                now,
            )?;
            insert_or_replace_doc(tx, codec, &id, "page", &child, 1, now)?;
            insert_or_replace_doc(tx, codec, &source, "page", &doc, rev + 1, now)?;
            let meta = load_meta(tx, codec, &id)?.ok_or(StoreError::NotFound("page"))?;
            Ok((meta, doc, child, rev + 1))
        })?;
        self.index_page(&s, &meta, Some(&child_doc));
        if let Ok(Some(src_meta)) = self.read(|c| load_meta(c, &s.codec, source_id)) {
            self.index_page(&s, &src_meta, Some(&new_doc));
            self.tree_changed(&meta.workspace_id, vec![meta.clone(), src_meta], Vec::new());
        }
        self.emit(StoreEvent::PageChanged {
            id: source_id.to_owned(),
            meta_rev: None,
            doc_rev: Some(new_rev),
        });
        Ok((meta, new_rev))
    }

    /// `page_backlinks`: pages and database rows linking here, with snippets (trashed sources excluded).
    pub fn page_backlinks(&self, id: &str) -> Result<Vec<Backlink>> {
        let s = self.session()?;
        let links = s.links.read().backlinks(id);
        let mut out = Vec::new();
        let mut cache: HashMap<String, Option<PageMeta>> = HashMap::new();
        for (source, link) in links {
            let meta = match cache.get(&source) {
                Some(m) => m.clone(),
                None => {
                    let m = self.read(|c| load_meta(c, &s.codec, &source))?;
                    cache.insert(source.clone(), m.clone());
                    m
                }
            };
            let (source_title, source_icon, source_path) = match meta {
                Some(m) if m.deleted_at.is_none() => (m.title, m.icon, None),
                Some(_) => continue,
                None => match self.backlink_row(&s, &source, &mut cache)? {
                    Some((title, icon, path)) => (title, icon, Some(path)),
                    None => continue,
                },
            };
            // Page mentions in the snippet read as "@<current title>".
            let snippet = crate::doc::index::resolve_snippet(&link.snippet, |pid| {
                let m = cache
                    .entry(pid.to_owned())
                    .or_insert_with(|| self.read(|c| load_meta(c, &s.codec, pid)).ok().flatten());
                match m {
                    Some(m) if m.deleted_at.is_none() => {
                        if m.title.is_empty() {
                            "Untitled".to_owned()
                        } else {
                            m.title.clone()
                        }
                    }
                    _ => "Deleted page".to_owned(),
                }
            });
            out.push(Backlink {
                source_id: source,
                source_title,
                source_icon,
                block_id: link.block_id,
                snippet,
                source_kind: source_path.is_some().then(|| "row".to_owned()),
                source_path: source_path.unwrap_or_default(),
            });
        }
        Ok(out)
    }

    /// `page_unlinked_mentions`: places that say this page's title in plain words without linking to it, newest first.
    /// Titles under four letters say too little; pages that link here already are listed by `page_backlinks`.
    pub fn page_unlinked_mentions(&self, id: &str, limit: usize) -> Result<Vec<Backlink>> {
        let s = self.session()?;
        let meta = self
            .read(|c| load_meta(c, &s.codec, id))?
            .ok_or(StoreError::NotFound("page"))?;
        let title = meta.title.trim();
        if title.chars().filter(|c| c.is_alphanumeric()).count() < 4 {
            return Ok(Vec::new());
        }
        let linked: HashSet<String> = s
            .links
            .read()
            .backlinks(id)
            .into_iter()
            .map(|(source, _)| source)
            .collect();
        // (source, its database for a row, block, snippet), taken out of the index before the database is asked.
        type Place = (String, Option<String>, String, String);
        let places: Vec<Place> = {
            let idx = s.search.read();
            idx.places_that_say(title)
                .into_iter()
                .filter(|(d, ..)| d.id != id && !linked.contains(&d.id))
                .map(|(d, at, pos, len)| {
                    let (block, text) = &d.blocks[at];
                    (
                        d.id.clone(),
                        d.db_id.clone(),
                        block.clone(),
                        crate::doc::index::snippet_around(text, pos, len),
                    )
                })
                .collect()
        };
        let mut out: Vec<Backlink> = Vec::new();
        let mut cache: HashMap<String, Option<PageMeta>> = HashMap::new();
        for (source, db, block, snippet) in places {
            if out.len() >= limit.clamp(1, 200) {
                break;
            }
            // The page it is on, or the row's database: gone, in Trash or in another workspace is no place to list.
            let home = db.as_deref().unwrap_or(&source);
            let of = match cache.get(home) {
                Some(m) => m.clone(),
                None => {
                    let m = self.read(|c| load_meta(c, &s.codec, home))?;
                    cache.insert(home.to_owned(), m.clone());
                    m
                }
            };
            let Some(of) =
                of.filter(|m| m.deleted_at.is_none() && m.workspace_id == meta.workspace_id)
            else {
                continue;
            };
            let (source_title, source_icon, path) = if db.is_some() {
                match self.backlink_row(&s, &source, &mut cache)? {
                    Some((title, icon, path)) => (title, icon, Some(path)),
                    None => continue,
                }
            } else {
                (of.title, of.icon, None)
            };
            out.push(Backlink {
                source_id: source,
                source_title,
                source_icon,
                block_id: Some(block),
                snippet,
                source_kind: path.is_some().then(|| "row".to_owned()),
                source_path: path.unwrap_or_default(),
            });
        }
        Ok(out)
    }

    /// The title, icon (its own or its database's) and path of a database row that links somewhere, or `None` when it
    /// is gone or its database is in Trash. Live rows are in the search index, which `page_backlinks`' links come with.
    fn backlink_row(
        &self,
        s: &Arc<Session>,
        id: &str,
        cache: &mut HashMap<String, Option<PageMeta>>,
    ) -> Result<Option<LinkingRow>> {
        let row = {
            let idx = s.search.read();
            idx.get(id).filter(|d| !d.hidden).and_then(|d| {
                Some((
                    d.title.clone(),
                    d.icon.clone(),
                    d.db_id.clone()?,
                    idx.path(id),
                ))
            })
        };
        let Some((title, icon, db, path)) = row else {
            return Ok(None);
        };
        let of = match cache.get(&db) {
            Some(m) => m.clone(),
            None => {
                let m = self.read(|c| load_meta(c, &s.codec, &db))?;
                cache.insert(db, m.clone());
                m
            }
        };
        Ok(of
            .filter(|m| m.deleted_at.is_none())
            .map(|m| (title, icon.or(m.icon), path)))
    }

    /// `page_outline`: headings of a page's doc.
    pub fn page_outline(&self, id: &str) -> Result<Vec<OutlineItem>> {
        let s = self.session()?;
        let doc = self.read(|c| load_doc(c, &s.codec, id))?;
        Ok(doc.map(|(d, _)| extract(&d).outline).unwrap_or_default())
    }

    /// `page_get_block`.
    pub fn page_get_block(&self, page_id: &str, block_id: &str) -> Result<Option<TipTapNode>> {
        let s = self.session()?;
        let doc = self.read(|c| load_doc(c, &s.codec, page_id))?;
        Ok(doc.and_then(|(d, _)| find_block(&d, block_id).cloned()))
    }

    /// `page_set_template`.
    pub fn page_set_template(&self, id: &str, template: bool) -> Result<PageMeta> {
        self.page_update_meta(
            id,
            PageMetaPatch {
                flags: Some(crate::model::PageFlags {
                    template: Some(template),
                    ..Default::default()
                }),
                ..Default::default()
            },
        )
    }

    /// `template_list`: the user's templates (pages flagged as templates, by title) followed by the built-in ones.
    pub fn template_list(&self, workspace_id: &str) -> Result<Vec<TemplateInfo>> {
        let mut mine: Vec<TemplateInfo> = self
            .page_tree(workspace_id)?
            .into_iter()
            .filter(|m| m.flags.template == Some(true))
            .map(|m| TemplateInfo {
                id: m.id,
                title: if m.title.is_empty() {
                    "Untitled".into()
                } else {
                    m.title
                },
                icon: m.icon,
                builtin: false,
                category: "My templates".into(),
                kind: m.kind,
            })
            .collect();
        mine.sort_by(|a, b| a.title.cmp(&b.title));
        mine.extend(builtin_templates()?.into_iter().map(|t| TemplateInfo {
            id: t.id,
            title: t.title,
            icon: Some(t.icon),
            builtin: true,
            category: t.category,
            kind: t.kind,
        }));
        Ok(mine)
    }

    /// `template_apply`: a built-in template (`builtin:*`, the same definitions as the browser backend) becomes a
    /// new page with a fresh copy of its document; a user template is deep-copied (template flag cleared).
    pub fn template_apply(
        &self,
        template_id: &str,
        workspace_id: &str,
        parent_id: Option<&str>,
    ) -> Result<PageMeta> {
        if template_id.starts_with("builtin:") {
            let t = builtin_templates()?
                .into_iter()
                .find(|t| t.id == template_id)
                .ok_or(StoreError::NotFound("template"))?;
            let mut doc = t.doc;
            regenerate_ids(&mut doc)?;
            let mut req = PageCreate::new(workspace_id, parent_id, t.kind, &t.title);
            req.icon = Some(t.icon);
            req.doc = Some(doc);
            let meta = self.page_create(req)?.meta;
            self.tour_tick_quiet("templates");
            return Ok(meta);
        }
        let tpl = self.page_get(template_id)?.meta;
        if tpl.flags.template != Some(true) {
            return Err(StoreError::NotFound("template"));
        }
        let mut req = PageCreate::new(workspace_id, parent_id, tpl.kind, &tpl.title);
        req.icon = tpl.icon;
        req.template_page_id = Some(template_id.to_owned());
        let meta = self.page_create(req)?.meta;
        let made = self.page_get(&meta.id)?;
        if let Some(mut doc) = made.doc
            && crate::doc::template_dates::fill_dates(
                &mut doc,
                self.local_today()?,
                &self.clock_text()?,
            )
        {
            self.page_save_doc(
                &meta.id,
                crate::model::DocOwnerKind::Page,
                doc,
                made.doc_rev,
            )?;
        }
        self.tour_tick_quiet("templates");
        Ok(meta)
    }

    /// The time now as the person writes one ("3:40 PM", "15:40").
    fn clock_text(&self) -> Result<String> {
        let ctx = self.date_ctx()?;
        Ok(chrono::DateTime::from_timestamp_millis(ctx.now_ms)
            .unwrap_or_default()
            .with_timezone(&ctx.tz)
            .format(if self.vault_settings()?.clock == 24 {
                "%H:%M"
            } else {
                "%-I:%M %p"
            })
            .to_string())
    }

    /// A template's title and its text with new block ids and its dates filled in for `day`.
    fn template_doc(
        &self,
        template_id: &str,
        day: chrono::NaiveDate,
    ) -> Result<(String, TipTapDoc)> {
        let (title, mut doc) = if template_id.starts_with("builtin:") {
            let t = builtin_templates()?
                .into_iter()
                .find(|t| t.id == template_id)
                .ok_or(StoreError::NotFound("template"))?;
            (t.title, t.doc)
        } else {
            let t = self.page_get(template_id)?;
            if t.meta.flags.template != Some(true) || t.meta.deleted_at.is_some() {
                return Err(StoreError::NotFound("template"));
            }
            (t.meta.title, t.doc.ok_or(StoreError::NotFound("template"))?)
        };
        regenerate_ids(&mut doc)?;
        crate::doc::template_dates::fill_dates(&mut doc, day, &self.clock_text()?);
        Ok((title, doc))
    }

    /// `template_get`: what a template would put into a page now.
    pub fn template_get(&self, template_id: &str) -> Result<(String, TipTapDoc)> {
        let today = self.local_today()?;
        self.template_doc(template_id, today)
    }

    /// `daily_note_open`: the daily note for `date` (`YYYY-MM-DD`) in the first workspace, created if missing
    /// under a root "Journal" page, newest first. Same titles, icons and order as the browser mock
    /// (`src/backend/mock/commands/daily.ts`): "Thursday, Nov 26, 2026", a sun glyph for today, else a calendar.
    pub fn daily_note_open(&self, date: &str) -> Result<PageMeta> {
        let day = chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d")
            .map_err(|_| StoreError::invalid_field("date", "expected YYYY-MM-DD"))?;
        let s = self.session()?;
        let ws = self
            .workspace_list()?
            .into_iter()
            .next()
            .ok_or(StoreError::NotFound("workspace"))?;
        let key = format!("daily:{date}");
        // (folder id, every daily note's (parent, date, id, sort key)) so the new note can go newest first.
        type Notes = Vec<(Option<String>, String, String, String)>;
        let (existing, folder, notes): (Option<PageMeta>, Option<String>, Notes) = self.read(|c| {
            let mut st = c.prepare_cached(&format!(
                "SELECT {PAGE_COLS} FROM pages p WHERE p.workspace_id = ?1 AND p.deleted_at IS NULL AND p.kind = 'doc'"
            ))?;
            let rows: Vec<PageRow> = st.query_map([&ws.id], page_row)?.collect::<rusqlite::Result<_>>()?;
            let mut found = None;
            let mut folder = None;
            let mut notes = Vec::new();
            for r in rows {
                let p = decode_page(&s.codec, &r)?;
                match p.template_key.as_deref() {
                    Some(k) if k == key => found = Some(to_meta(&r, p)?),
                    // "daily:folder" is the pre-v3 desktop key; "daily:root" the shared one.
                    Some("daily:root" | "daily:folder") => {
                        if folder.is_none() {
                            folder = Some(r.id.clone());
                        }
                    }
                    Some(k) if k.starts_with("daily:") => notes.push((
                        r.parent_id.clone(),
                        k["daily:".len()..].to_owned(),
                        r.id.clone(),
                        r.sort_key.clone(),
                    )),
                    _ => {}
                }
            }
            Ok((found, folder, notes))
        })?;
        if let Some(m) = existing {
            return Ok(m);
        }
        let folder = match folder {
            Some(f) => f,
            None => {
                let mut req = PageCreate::new(&ws.id, None, PageKind::Doc, "Journal");
                req.icon = Some(lucide_icon("notebook"));
                let f = self.page_create_inner(req, false)?.meta;
                self.set_template_key(&f.id, Some("daily:root"))?;
                f.id
            }
        };
        let title = daily_note_title(day);
        let today = self.local_today().ok();
        let mut req = PageCreate::new(&ws.id, Some(&folder), PageKind::Doc, &title);
        req.icon = Some(lucide_icon(if today == Some(day) {
            "sun"
        } else {
            "calendar"
        }));
        // The person's own layout, if they chose one and it is still there.
        let own = match &ws.daily_template_id {
            Some(t) => self.template_doc(t, day).ok().map(|(_, doc)| doc),
            None => None,
        };
        req.doc = Some(match own {
            Some(doc) => doc,
            None => daily_note_doc()?,
        });
        let created = self.page_create_inner(req, false)?.meta;
        // Newest first: go before the newest note that is older than this one (the mock's `beforeId`).
        let mut older: Vec<_> = notes
            .into_iter()
            .filter(|(parent, d, _, _)| {
                parent.as_deref() == Some(folder.as_str()) && d.as_str() < date
            })
            .collect();
        older.sort_by(|a, b| a.3.cmp(&b.3));
        if let Some((_, _, before, _)) = older.first() {
            self.page_move(&created.id, Some(&folder), Some(before), None)?;
        }
        self.set_template_key(&created.id, Some(&key))
    }

    /// Sets `PagePayload.templateKey` (life apps, daily notes).
    pub fn set_template_key(&self, id: &str, key: Option<&str>) -> Result<PageMeta> {
        let s = self.session()?;
        let now = self.now();
        let (id, key) = (id.to_owned(), key.map(str::to_owned));
        let sess = Arc::clone(&s);
        self.write(move |tx| {
            let row = load_page(tx, &id)?.ok_or(StoreError::NotFound("page"))?;
            let mut p = decode_page(&sess.codec, &row)?;
            p.template_key = key;
            write_payload(tx, &sess.codec, &row, &p, row.rev + 1, now)?;
            load_meta(tx, &sess.codec, &id)?.ok_or(StoreError::NotFound("page"))
        })
    }

    /// The decoded payload of a page (for other repositories: life apps, databases).
    pub fn page_payload(&self, id: &str) -> Result<PagePayload> {
        let s = self.session()?;
        self.read(|c| {
            let row = load_page(c, id)?.ok_or(StoreError::NotFound("page"))?;
            decode_page(&s.codec, &row)
        })
    }
}

/// A built-in page template (`src/doc/builtin_templates.json`, shared with the browser backend's
/// `src/backend/mock/lib/templates.ts`).
#[derive(Clone, Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BuiltinTemplate {
    pub id: String,
    pub title: String,
    pub icon: Icon,
    pub category: String,
    pub kind: PageKind,
    pub doc: TipTapDoc,
}

/// The built-in templates, in gallery order.
pub(crate) fn builtin_templates() -> Result<Vec<BuiltinTemplate>> {
    serde_json::from_str(include_str!("../doc/builtin_templates.json"))
        .map_err(|e| StoreError::Internal(format!("built-in templates: {e}")))
}

/// A daily note's title, the same on both backends: "Thursday, Nov 26, 2026" (en-US).
#[must_use]
pub fn daily_note_title(day: chrono::NaiveDate) -> String {
    day.format("%A, %b %-d, %Y").to_string()
}

/// A daily note's starting body (mirrors the mock's `dailyNoteDoc`): Focus with three to-dos, Notes, and an open
/// "What went well?" toggle under End of day.
fn daily_note_doc() -> Result<TipTapDoc> {
    use serde_json::json;
    let h3 = |t: &str| {
        container(
            TipTapNode::new("heading")
                .with_attr("level", json!(3))
                .with_attr("toggle", json!(false))
                .with_attr("collapsed", json!(false))
                .with_content(vec![TipTapNode::text(t)]),
            None,
        )
    };
    let todo = || {
        container(
            TipTapNode::new("todoItem").with_attr("checked", json!(false)),
            None,
        )
    };
    let para = || container(TipTapNode::new("paragraph"), None);
    Ok(TipTapDoc::from_blocks(vec![
        h3("Focus")?,
        todo()?,
        todo()?,
        todo()?,
        h3("Notes")?,
        para()?,
        h3("End of day")?,
        container(
            TipTapNode::new("toggle")
                .with_attr("collapsed", json!(false))
                .with_content(vec![TipTapNode::text("What went well?")]),
            Some(vec![para()?]),
        )?,
    ]))
}

fn lucide_icon(v: &str) -> Icon {
    Icon::Lucide {
        v: v.to_owned(),
        color: None,
    }
}

/// Used by `Session`-holding helpers in other modules.
pub(crate) fn session_meta(store: &Store, s: &Session, id: &str) -> Result<Option<PageMeta>> {
    store.read(|c| load_meta(c, &s.codec, id))
}
