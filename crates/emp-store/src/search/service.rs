//! Store-level search and indexing: builds the search and backlink indexes after unlock, keeps them current on
//! every save, and answers `search_query` / `search_status`.
//!
//! Between sessions the indexes are kept as a snapshot sealed like every other record (kv namespace
//! `search.snapshot`, written at lock and close). Unlocking loads it and re-indexes only the pages and rows whose
//! `updated_at` moved since (and every row of a database whose properties changed), instead of decoding every page
//! again (3c perf P1-5: ~1.1 s of CPU at 5,000 pages, right while Home loads). A missing, damaged or foreign
//! snapshot falls back to the full build. SPEC §0.1 (amended for 1.0) describes it: the snapshot holds the same text
//! as the pages it was made from and gets the same protection (encrypted vaults seal it); a purge drops it at once
//! and every save removes chunks a larger earlier snapshot left behind.

use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::time::Instant;

use std::collections::{HashMap, HashSet};

use base64::Engine as _;
use serde::{Deserialize, Serialize};

use crate::doc::index::extract;
use crate::model::{
    PageMeta, SearchFilters, SearchHitKind, SearchQueryResult, SearchStatus, TipTapDoc,
};
use crate::repo::docs::load_doc;
use crate::repo::pages::{PAGE_COLS, decode_page, page_row, to_meta};
use crate::search::{EventDoc, LinkIndexAlias, SearchDoc, SearchIndex, parse_query_in};
use crate::vault::{Session, StoreEvent};
use crate::{Progress, Result, Store, StoreError};

/// Maximum query length (SPEC §11.1).
pub const MAX_QUERY_CHARS: usize = 512;

fn search_doc(meta: &PageMeta, blocks: Vec<(String, String)>) -> SearchDoc {
    SearchDoc {
        id: meta.id.clone(),
        kind: match meta.kind {
            crate::model::PageKind::Database => SearchHitKind::Database,
            crate::model::PageKind::Sheet => SearchHitKind::Sheet,
            _ => SearchHitKind::Page,
        },
        title: meta.title.clone(),
        icon: meta.icon.clone(),
        parent_id: meta.parent_id.clone(),
        db_id: None,
        updated_at: meta.updated_at,
        blocks,
        hidden: meta.deleted_at.is_some(),
    }
}

fn apply(
    search: &mut SearchIndex,
    links: &mut LinkIndexAlias,
    meta: &PageMeta,
    doc: Option<&TipTapDoc>,
) {
    match doc {
        Some(d) => {
            let x = extract(d);
            links.set(&meta.id, x.links);
            search.upsert(search_doc(
                meta,
                x.blocks.into_iter().map(|b| (b.id, b.text)).collect(),
            ));
        }
        None => {
            if search.get(&meta.id).is_some() {
                search.update_meta(
                    &meta.id,
                    &meta.title,
                    meta.icon.clone(),
                    meta.parent_id.clone(),
                    meta.updated_at,
                    meta.deleted_at.is_some(),
                );
            } else {
                search.upsert(search_doc(meta, Vec::new()));
            }
        }
    }
}

/// kv namespace of the index snapshot.
const SNAPSHOT_NS: &str = "search.snapshot";
/// Snapshot format version (a different one is ignored and rebuilt). 2: rows are found by their fields too. 3: numbers
/// in every spelling, amounts, dates and linked rows of rows, and the links rows hold.
const SNAPSHOT_VERSION: u32 = 3;
/// Base64 characters per kv entry (kv values are at most 1 MiB).
const SNAPSHOT_CHUNK: usize = 700_000;
/// The chunk size in use ([`SNAPSHOT_CHUNK`]; tests lower it to get several chunks from a small index).
static SNAPSHOT_CHUNK_SIZE: std::sync::atomic::AtomicUsize =
    std::sync::atomic::AtomicUsize::new(SNAPSHOT_CHUNK);

/// Test hook: the number of characters per snapshot chunk (clamped to 16 ..= [`SNAPSHOT_CHUNK`]).
#[doc(hidden)]
pub fn set_snapshot_chunk_size_for_tests(chars: usize) {
    SNAPSHOT_CHUNK_SIZE.store(chars.clamp(16, SNAPSHOT_CHUNK), Ordering::SeqCst);
}

/// What the snapshot holds.
#[derive(Serialize, Deserialize)]
struct Snapshot {
    search: SearchIndex,
    links: LinkIndexAlias,
    /// `schema_rev` of every database when saved: rows of a database whose properties changed are re-indexed (their
    /// titles come from the primary property).
    schemas: HashMap<String, i64>,
}

/// The snapshot's directory entry (`meta`): format, chunk count and a checksum of the joined chunks.
#[derive(Serialize, Deserialize)]
struct SnapshotMeta {
    v: u32,
    chunks: usize,
    sum: String,
}

fn fnv_hex(bytes: &[u8]) -> String {
    format!("{:016x}", crate::query::engine::fnv64(&[bytes]))
}

impl Store {
    /// Saves the indexes as a sealed snapshot when they changed since they were loaded or last saved (called at
    /// lock and close, while the session still holds the keys). Best effort: a failure only means the next unlock
    /// builds the index from scratch.
    pub(crate) fn search_save_snapshot(&self, session: &Arc<Session>) {
        let generation = session.search.read().generation();
        {
            let st = session.index_state.lock();
            if !st.ready || st.building || st.saved_generation == Some(generation) {
                return;
            }
        }
        let schemas = self.read(|c| {
            let mut st = c.prepare_cached("SELECT id, schema_rev FROM databases")?;
            let rows = st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?;
            Ok(rows.collect::<rusqlite::Result<HashMap<_, _>>>()?)
        });
        let Ok(schemas) = schemas else { return };
        let mut cbor = Vec::new();
        {
            let search = session.search.read();
            let links = session.links.read();
            // Serialised from borrowed indexes (no copy): the same layout as `Snapshot`.
            #[derive(Serialize)]
            struct SnapshotRef<'a> {
                search: &'a SearchIndex,
                links: &'a LinkIndexAlias,
                schemas: &'a HashMap<String, i64>,
            }
            let r = SnapshotRef {
                search: &search,
                links: &links,
                schemas: &schemas,
            };
            if ciborium::into_writer(&r, &mut cbor).is_err() {
                return;
            }
        }
        let Ok(packed) = zstd::encode_all(cbor.as_slice(), 3) else {
            return;
        };
        drop(cbor);
        let text = base64::engine::general_purpose::STANDARD.encode(&packed);
        let chunks: Vec<&str> = text
            .as_bytes()
            .chunks(SNAPSHOT_CHUNK_SIZE.load(Ordering::SeqCst))
            .filter_map(|c| std::str::from_utf8(c).ok())
            .collect();
        let meta = SnapshotMeta {
            v: SNAPSHOT_VERSION,
            chunks: chunks.len(),
            sum: fnv_hex(text.as_bytes()),
        };
        for (i, c) in chunks.iter().enumerate() {
            if crate::repo::kv::put_internal(self, session, SNAPSHOT_NS, &format!("c{i}"), c)
                .is_err()
            {
                return;
            }
        }
        if crate::repo::kv::put_internal(self, session, SNAPSHOT_NS, "meta", &meta).is_ok() {
            session.index_state.lock().saved_generation = Some(generation);
        }
        // An earlier, larger snapshot left more chunks: they hold old text (of pages deleted since, too).
        let _ = self.search_delete_chunks(meta.chunks);
    }

    /// Deletes snapshot chunks `c{from}`, `c{from + 1}`, … up to the first that is missing (chunks are always
    /// written from `c0` up, without gaps).
    fn search_delete_chunks(&self, from: usize) -> Result<()> {
        for i in from.. {
            if crate::repo::kv::delete_internal_counted(self, SNAPSHOT_NS, &format!("c{i}"))? == 0 {
                break;
            }
        }
        Ok(())
    }

    /// Deletes the saved snapshot after a permanent delete, so the vault does not keep the purged text until the
    /// next lock or close. The indexes in memory are current; the next lock or close saves them again.
    pub(crate) fn search_drop_snapshot(&self, session: &Arc<Session>) {
        session.index_state.lock().saved_generation = None;
        let _ = crate::repo::kv::delete_internal(self, SNAPSHOT_NS, "meta");
        let _ = self.search_delete_chunks(0);
    }

    /// Reads and checks the snapshot (`None`: none, another format, or damaged).
    fn search_read_snapshot(&self, session: &Arc<Session>) -> Option<Snapshot> {
        let meta: SnapshotMeta =
            crate::repo::kv::get_internal(self, session, SNAPSHOT_NS, "meta").ok()??;
        if meta.v != SNAPSHOT_VERSION {
            return None;
        }
        let mut text = String::new();
        for i in 0..meta.chunks {
            let c: String =
                crate::repo::kv::get_internal(self, session, SNAPSHOT_NS, &format!("c{i}"))
                    .ok()??;
            text.push_str(&c);
        }
        if fnv_hex(text.as_bytes()) != meta.sum {
            return None;
        }
        let packed = base64::engine::general_purpose::STANDARD
            .decode(text)
            .ok()?;
        let cbor = zstd::decode_all(packed.as_slice()).ok()?;
        ciborium::from_reader(cbor.as_slice()).ok()
    }

    /// Installs the snapshot and brings it up to date with the vault: pages whose `updated_at` or trash state
    /// moved are re-read, rows likewise (and every row of a database whose properties changed), documents that are
    /// gone are dropped. Returns the number of documents, or `None` when there is no usable snapshot.
    fn search_resume_snapshot(&self, session: &Arc<Session>) -> Result<Option<usize>> {
        let Some(mut snap) = self.search_read_snapshot(session) else {
            return Ok(None);
        };
        // What the vault holds now: pages (with trash state) and live rows.
        let (pages, rows, schemas) = self.read(|c| {
            let mut st = c.prepare_cached("SELECT id, updated_at, deleted_at FROM pages")?;
            let pages = st
                .query_map([], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        (r.get::<_, i64>(1)?, r.get::<_, Option<i64>>(2)?.is_some()),
                    ))
                })?
                .collect::<rusqlite::Result<HashMap<_, _>>>()?;
            let mut st = c.prepare_cached(
                "SELECT id, database_id, updated_at FROM db_rows WHERE deleted_at IS NULL",
            )?;
            let rows = st
                .query_map([], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        (r.get::<_, String>(1)?, r.get::<_, i64>(2)?),
                    ))
                })?
                .collect::<rusqlite::Result<HashMap<_, _>>>()?;
            let mut st = c.prepare_cached("SELECT id, schema_rev FROM databases")?;
            let schemas = st
                .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?
                .collect::<rusqlite::Result<HashMap<_, _>>>()?;
            Ok((pages, rows, schemas))
        })?;
        let reshaped: HashSet<&str> = schemas
            .iter()
            .filter(|(id, rev)| snap.schemas.get(*id) != Some(rev))
            .map(|(id, _)| id.as_str())
            .collect();
        let mut stale_pages: Vec<String> = Vec::new();
        let mut stale_rows: HashMap<String, Vec<String>> = HashMap::new();
        let mut gone: Vec<String> = Vec::new();
        let mut seen_rows: HashSet<&str> = HashSet::new();
        for d in snap.search.docs() {
            match d.kind {
                SearchHitKind::Row => match rows.get(&d.id) {
                    Some((db, at))
                        if *at == d.updated_at
                            && d.db_id.as_deref() == Some(db.as_str())
                            && !reshaped.contains(db.as_str()) =>
                    {
                        seen_rows.insert(d.id.as_str());
                    }
                    Some((db, _)) => {
                        seen_rows.insert(d.id.as_str());
                        stale_rows.entry(db.clone()).or_default().push(d.id.clone());
                    }
                    None => gone.push(d.id.clone()),
                },
                SearchHitKind::Event => {}
                _ => match pages.get(&d.id) {
                    Some((at, trashed)) if *at == d.updated_at && *trashed == d.hidden => {}
                    Some(_) => stale_pages.push(d.id.clone()),
                    None => gone.push(d.id.clone()),
                },
            }
        }
        for id in pages.keys() {
            if snap.search.get(id).is_none() {
                stale_pages.push(id.clone());
            }
        }
        for (id, (db, _)) in &rows {
            if !seen_rows.contains(id.as_str()) {
                stale_rows.entry(db.clone()).or_default().push(id.clone());
            }
        }
        for id in &gone {
            snap.search.remove(id);
            snap.links.remove(id);
        }
        snap.search.forget_events_supplied();
        let loaded_generation = snap.search.generation();
        *session.search.write() = snap.search;
        *session.links.write() = snap.links;
        let dirty: Vec<String> = {
            let mut st = session.index_state.lock();
            st.ready = true;
            st.resumed = true;
            st.dirty.drain().collect()
        };
        for id in stale_pages.into_iter().chain(dirty) {
            self.reindex_from_db(session, &id)?;
        }
        for (db, ids) in stale_rows {
            for chunk in ids.chunks(1_000) {
                self.db_index_rows_of(&db, chunk)?;
            }
        }
        let fixed = session.search.read().generation() != loaded_generation;
        if !fixed {
            session.index_state.lock().saved_generation = Some(loaded_generation);
        }
        Ok(Some(session.search.read().len()))
    }

    /// Updates the indexes for one page (or marks it dirty while the initial build runs).
    pub(crate) fn index_page(
        &self,
        session: &Arc<Session>,
        meta: &PageMeta,
        doc: Option<&TipTapDoc>,
    ) {
        {
            let mut st = session.index_state.lock();
            if !st.ready {
                st.dirty.insert(meta.id.clone());
                return;
            }
        }
        let mut search = session.search.write();
        let mut links = session.links.write();
        apply(&mut search, &mut links, meta, doc);
    }

    fn reindex_from_db(&self, session: &Arc<Session>, id: &str) -> Result<()> {
        let loaded = self.read(|c| {
            let Some(row) = crate::repo::pages::load_page(c, id)? else {
                return Ok(None);
            };
            let meta = to_meta(&row, decode_page(&session.codec, &row)?)?;
            let doc = load_doc(c, &session.codec, id)?.map(|d| d.0);
            Ok(Some((meta, doc)))
        })?;
        let mut search = session.search.write();
        let mut links = session.links.write();
        match loaded {
            Some((meta, doc)) => apply(&mut search, &mut links, &meta, doc.as_ref()),
            None => {
                search.remove(id);
                links.remove(id);
            }
        }
        Ok(())
    }

    /// Builds both indexes after unlock: from the previous session's snapshot when there is a usable one, else from
    /// the database.
    pub(crate) fn build_indexes(&self, session: &Arc<Session>) -> Result<usize> {
        self.build_indexes_with(session, true)
    }

    /// Builds both indexes; `resume` allows starting from the snapshot (`search_reindex` rebuilds from scratch).
    fn build_indexes_with(&self, session: &Arc<Session>, resume: bool) -> Result<usize> {
        {
            let mut st = session.index_state.lock();
            st.building = true;
            st.progress = 0.0;
        }
        let result = self.build_indexes_inner(session, resume);
        let mut st = session.index_state.lock();
        st.building = false;
        result
    }

    fn build_indexes_inner(&self, session: &Arc<Session>, resume: bool) -> Result<usize> {
        // After unlock: resume from the previous session's snapshot when there is a usable one.
        if resume && let Some(docs) = self.search_resume_snapshot(session)? {
            self.emit(StoreEvent::SearchReady { docs });
            return Ok(docs);
        }
        let ids: Vec<String> = self.read(|c| {
            let mut st = c.prepare_cached("SELECT id FROM pages ORDER BY id")?;
            let rows = st.query_map([], |r| r.get(0))?;
            Ok(rows.collect::<rusqlite::Result<_>>()?)
        })?;
        let total = ids.len().max(1);
        let mut search = SearchIndex::default();
        let mut links = LinkIndexAlias::default();
        for (i, chunk) in ids.chunks(200).enumerate() {
            if session.cancel.load(Ordering::SeqCst) {
                return Err(StoreError::Cancelled);
            }
            let batch: Vec<(PageMeta, Option<TipTapDoc>)> = self.read(|c| {
                let mut out = Vec::with_capacity(chunk.len());
                let mut st =
                    c.prepare_cached(&format!("SELECT {PAGE_COLS} FROM pages p WHERE p.id = ?1"))?;
                for id in chunk {
                    let Some(row) = st.query_map([id], page_row)?.next().transpose()? else {
                        continue;
                    };
                    // Damaged items are skipped here; the integrity check reports them.
                    let Ok(payload) = decode_page(&session.codec, &row) else {
                        continue;
                    };
                    let meta = to_meta(&row, payload)?;
                    let doc = load_doc(c, &session.codec, id).ok().flatten().map(|d| d.0);
                    out.push((meta, doc));
                }
                Ok(out)
            })?;
            for (meta, doc) in &batch {
                apply(&mut search, &mut links, meta, doc.as_ref());
            }
            session.index_state.lock().progress = ((i + 1) * 200).min(total) as f64 / total as f64;
        }
        let docs = search.len();
        *session.search.write() = search;
        *session.links.write() = links;
        let dirty: Vec<String> = {
            let mut st = session.index_state.lock();
            st.ready = true;
            std::mem::take(&mut st.dirty).into_iter().collect()
        };
        for id in dirty {
            self.reindex_from_db(session, &id)?;
        }
        // Database rows (titles and bodies) join the index once it is ready.
        let docs = docs + self.db_index_rows().unwrap_or(0);
        self.emit(StoreEvent::SearchReady { docs });
        Ok(docs)
    }

    /// `search_query`.
    pub fn search_query(
        &self,
        q: &str,
        filters: Option<&SearchFilters>,
        limit: usize,
        req_id: u64,
    ) -> Result<SearchQueryResult> {
        self.search_query_in(None, q, filters, limit, req_id)
    }

    /// `search_query` in one workspace: its pages and the rows of its databases, plus calendar events.
    pub fn search_query_in(
        &self,
        workspace_id: Option<&str>,
        q: &str,
        filters: Option<&SearchFilters>,
        limit: usize,
        req_id: u64,
    ) -> Result<SearchQueryResult> {
        if q.chars().count() > MAX_QUERY_CHARS {
            return Err(StoreError::invalid_field(
                "q",
                "queries are limited to 512 characters",
            ));
        }
        let s = self.session()?;
        let started = Instant::now();
        let now = self.now();
        let mut parsed = parse_query_in(q, filters, &self.date_ctx()?);
        parsed.pages = match workspace_id {
            Some(ws) => self.pages_of_workspace(ws)?,
            None => None,
        };
        let ready = s.index_state.lock().ready;
        if !ready {
            // Someone is searching: the deferred post-unlock jobs (the index build first) start now rather than
            // after the first screen's quiet spell (3c perf P1-5: typing kept postponing them).
            self.background_go();
        }
        let hits = s.search.read().query(&parsed, limit, now);
        Ok(SearchQueryResult {
            req_id,
            hits,
            index_ready: ready,
            took_ms: u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX),
        })
    }

    /// The pages of a workspace (Trash included), or `None` when there is only one workspace to look in.
    fn pages_of_workspace(&self, workspace_id: &str) -> Result<Option<HashSet<String>>> {
        self.read(|c| {
            let others: bool = c
                .prepare_cached("SELECT EXISTS (SELECT 1 FROM workspaces WHERE id <> ?1)")?
                .query_row([workspace_id], |r| r.get(0))?;
            if !others {
                return Ok(None);
            }
            let mut st = c.prepare_cached("SELECT id FROM pages WHERE workspace_id = ?1")?;
            let ids = st.query_map([workspace_id], |r| r.get(0))?;
            Ok(Some(ids.collect::<rusqlite::Result<_>>()?))
        })
    }

    /// Whether this session's search index was resumed from the previous session's snapshot (diagnostics, tests).
    pub fn search_index_resumed(&self) -> Result<bool> {
        Ok(self.session()?.index_state.lock().resumed)
    }

    /// `search_status`.
    pub fn search_status(&self) -> Result<SearchStatus> {
        let s = self.session()?;
        if !s.index_state.lock().ready {
            // The palette asks this when it opens: build the index now (see `search_query`).
            self.background_go();
        }
        let st = s.index_state.lock();
        Ok(SearchStatus {
            ready: st.ready,
            docs: s.search.read().len(),
            building: st.building,
            progress: st.building.then_some(st.progress),
        })
    }

    /// `search_reindex` (job): rebuilds the indexes from scratch.
    pub fn search_reindex(&self, progress: &dyn Progress) -> Result<usize> {
        let s = self.session()?;
        progress.progress(0, 1, "index");
        s.index_state.lock().ready = false;
        let n = self.build_indexes_with(&s, false)?;
        progress.progress(1, 1, "index");
        Ok(n)
    }

    /// Adds or replaces a search document from another repository (rows, databases, sheets, assets).
    pub fn search_upsert_doc(&self, doc: SearchDoc) -> Result<()> {
        let s = self.session()?;
        s.search.write().upsert(doc);
        Ok(())
    }

    /// Whether calendar events are in the index: `false` after every (re)build until
    /// [`Store::search_set_events`] runs, and while the index is still building.
    pub fn search_events_indexed(&self) -> Result<bool> {
        let s = self.session()?;
        if !s.index_state.lock().ready {
            return Ok(true);
        }
        Ok(s.search.read().events_indexed())
    }

    /// Replaces the calendar events in the index (imported calendars and the Google cache live in the app's kv
    /// store, so the app supplies them). `calendars` are hidden documents that give each event its path. Ignored
    /// while the index is building: [`Store::search_events_indexed`] then reports `false` once it is ready.
    pub fn search_set_events(
        &self,
        calendars: Vec<SearchDoc>,
        events: Vec<EventDoc>,
    ) -> Result<()> {
        let s = self.session()?;
        if !s.index_state.lock().ready {
            return Ok(());
        }
        s.search.write().replace_events(calendars, events);
        Ok(())
    }

    /// Removes a search document.
    pub fn search_remove_doc(&self, id: &str) -> Result<()> {
        let s = self.session()?;
        s.search.write().remove(id);
        Ok(())
    }

    /// Blocks until the index is ready (tests and app start-up flows). Returns `false` on timeout.
    pub fn wait_index_ready(&self, timeout: std::time::Duration) -> Result<bool> {
        let deadline = Instant::now() + timeout;
        loop {
            if self.session()?.index_state.lock().ready {
                return Ok(true);
            }
            if Instant::now() > deadline {
                return Ok(false);
            }
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
    }
}
