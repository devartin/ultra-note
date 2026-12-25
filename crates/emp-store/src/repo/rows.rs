//! Database rows (SPEC §8.1, §8.6, §10.2 `db_rows`, §11.3 `db_row_*` / `db_rows_*` / `db_query*` /
//! `db_chart_data` / `row_secret_reveal`).
//!
//! * Values are validated against their property type; derived columns (formula, rollup, created/updated time)
//!   are never stored. `unique_id` values come from the database's monotonic `uidSeq`.
//! * Two-way relations: writing a relation cell updates the paired property of every added / removed target row in
//!   the same transaction.
//! * Templates resolve `@today`, `@now`, `@today±N(d|w|m)`, `@name` and `@seq` when a row is created.
//! * `db_query` runs the [`crate::query::engine`] pipeline over the database and its related databases and returns
//!   a window plus a `queryRev`; a matching `knownQueryRev` short-circuits to `notModified`.
//! * Secret cells store their value in the `secrets` table (provider `emp:row`); rows only keep a mask.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, LazyLock, Weak};
use std::time::Instant;

use chrono::{Duration, Months};
use emp_crypto::{SecretString, TableTag};
use parking_lot::Mutex;
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::Value;

use crate::codec::{Codec, RecordLoc};
use crate::model::sort_key::n_keys_between;
use crate::model::{SearchHitKind, SecretKind, SecurityEvent, TipTapDoc, ids::new_id};
use crate::query::cells;
use crate::query::chart::{DEFAULT_MAX_POINTS, chart_data};
use crate::query::compute::{Evaluator, RowRec, World};
use crate::query::config::HasConfig;
use crate::query::dates::DateCtx;
use crate::query::engine::{self, MAX_WINDOW, QuerySpec, fnv64};
use crate::query::filter;
use crate::query::model::{
    CellValue, ChartData, ChartSpec, DateValue, Filter, FilterOp, GroupValue, PropType, Property,
    QueryRequest, QueryResponse, QueryResult, RowCreate, RowDto, RowGet, RowPayload, RowTemplate,
    RowUpdate, SecretMask, TemplateValue,
};
use crate::repo::databases::{
    bump, bump_edited, live_properties, load_db, load_props, load_world_cached, page_info,
    patch_cached_rows, save_db, uid_value, warm_dbs,
};
use crate::repo::docs::{insert_or_replace_doc, load_doc};
use crate::repo::views::load_view;
use crate::search::SearchDoc;
use crate::vault::Session;
use crate::{Result, Store, StoreError};

/// Maximum rows per bulk call (SPEC §11.3 `db_rows_update` ≤ 1,000).
pub const MAX_BATCH: usize = 1_000;
/// Characters of a row's fields kept for search.
const MAX_FIELD_TEXT: usize = 2_000;
/// Maximum rows per database.
pub const MAX_ROWS: usize = 1_000_000;
/// Maximum rows returned by `db_query_range`.
pub const MAX_RANGE_ROWS: usize = 5_000;
/// Internal provider of row secrets.
pub const ROW_SECRET_PROVIDER: &str = "emp:row";

pub(crate) fn row_loc(id: &str, rev: i64) -> RecordLoc {
    RecordLoc::row(TableTag::DbRows, id, u64::try_from(rev).unwrap_or(0))
}

const ROW_COLS: &str = "r.id, r.sort_key, r.created_at, r.updated_at, r.rev, r.enc, r.payload, \
     EXISTS(SELECT 1 FROM page_docs d WHERE d.owner_id = r.id), r.database_id, r.deleted_at";

/// A row payload, parsed straight from the opened body: going through `serde_json::Value` first (`Codec::decode`)
/// doubled the parsing, which is most of a cold read of a large database (Money's 20k transactions after unlock or
/// a write). A payload of an unknown version is refused as `Codec::decode` refuses it; anything else that does not
/// parse this way takes the general path, which is the one that decides.
fn decode_row_payload(
    codec: &Codec,
    loc: &RecordLoc,
    enc: i64,
    payload: &[u8],
) -> Result<RowPayload> {
    let body = codec.open_body(loc, enc, payload)?;
    if let Ok(p) = serde_json::from_slice::<RowPayload>(&body) {
        if p.v == 0 || u64::from(p.v) > crate::codec::latest_payload_version(TableTag::DbRows) {
            return Err(StoreError::Unsupported(
                "payload written by a newer version of Ultranote",
            ));
        }
        return Ok(p);
    }
    codec.decode(loc, enc, payload)
}

fn read_row(codec: &Codec, r: &rusqlite::Row<'_>) -> Result<(RowRec, String, Option<i64>)> {
    let id: String = r.get(0)?;
    let rev: i64 = r.get(4)?;
    let enc: i64 = r.get(5)?;
    let payload: Vec<u8> = r.get(6)?;
    Ok((
        RowRec {
            payload: decode_row_payload(codec, &row_loc(&id, rev), enc, &payload)?,
            id,
            sort_key: r.get(1)?,
            created_at: r.get(2)?,
            updated_at: r.get(3)?,
            rev,
            has_body: r.get(7)?,
        },
        r.get(8)?,
        r.get(9)?,
    ))
}

/// A row as stored, before its payload is decrypted and parsed.
struct RawRow {
    id: String,
    sort_key: String,
    created_at: i64,
    updated_at: i64,
    rev: i64,
    enc: i64,
    payload: Vec<u8>,
    has_body: bool,
}

impl RawRow {
    /// The decoded row; `None` for a damaged one (skipped, as the integrity check reports it).
    fn decode(self, codec: &Codec) -> Result<Option<RowRec>> {
        match decode_row_payload(codec, &row_loc(&self.id, self.rev), self.enc, &self.payload) {
            Ok(payload) => Ok(Some(RowRec {
                payload,
                id: self.id,
                sort_key: self.sort_key,
                created_at: self.created_at,
                updated_at: self.updated_at,
                rev: self.rev,
                has_body: self.has_body,
            })),
            Err(StoreError::Damaged { .. }) => Ok(None),
            Err(e) => Err(e),
        }
    }
}

/// Rows from which decoding is split across threads: below this one thread is quicker than starting more.
const PARALLEL_DECODE_MIN: usize = 2_000;
/// Rows per batch handed to a decoding thread while SQLite reads on.
const DECODE_BATCH: usize = 500;

/// Puts rows read in the index's order (sort key, then rowid) into manual order (sort key, then id): only rows that
/// share a sort key move, and a stable sort of rows already in sort-key order is one pass.
fn into_manual_order(rows: &mut [RawRow]) {
    rows.sort_by(|a, b| a.sort_key.cmp(&b.sort_key).then_with(|| a.id.cmp(&b.id)));
}

/// Deletes the stored secrets of every row of the databases among `pages` (before the databases go for good: the rows
/// that name them go too, so nothing could delete them later).
pub(crate) fn delete_row_secrets(tx: &Connection, codec: &Codec, pages: &[String]) -> Result<()> {
    for db in pages {
        let holds = load_props(tx, codec, db, true)?
            .iter()
            .any(|p| p.payload.kind == PropType::Secret);
        if !holds {
            continue;
        }
        let ids: Vec<String> = tx
            .prepare_cached("SELECT id FROM db_rows WHERE database_id = ?1")?
            .query_map([db], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        for id in ids {
            let Some((r, _, _)) = load_row(tx, codec, &id)? else {
                continue;
            };
            for sid in r.payload.secrets.values() {
                tx.prepare_cached("DELETE FROM secrets WHERE id = ?1")?
                    .execute([sid])?;
            }
        }
    }
    Ok(())
}

/// Every live row of a database in manual order; damaged rows are skipped (the integrity check reports them).
/// Reading from SQLite is sequential; decrypting and parsing the payloads (most of the cold cost at 20k rows:
/// Money's transactions after unlock or a write) is spread over the available cores, keeping the order. Past the
/// first [`PARALLEL_DECODE_MIN`] rows the two overlap: the decoding threads take batches of rows while SQLite reads
/// the next ones, so a cold read costs about the longer of the two rather than their sum. Rows come in the index's
/// order and rows sharing a sort key are put in id order here: `ORDER BY sort_key, id` made SQLite copy every row,
/// payload included, through a temporary b-tree, ~40% of the read (fix1 r2: Money's cold ledger build).
///
/// Whether a row has a body comes with the row, from a probe of `page_docs`' key. A pass of its own before the read
/// (rows joined to `page_docs`) went through every row's table entry a second time, and with the vault's connection
/// settings (§10.1: the memory map with `cell_size_check`, which checks a page each time it is fetched) a page fetch
/// is what reading rows costs: 20,000 Money transactions read in ~40 ms with the probes and ~58 ms with the extra
/// pass, on the reading thread every cold build waits for (fix 2C, release build).
pub(crate) fn load_rows(conn: &Connection, codec: &Codec, db_id: &str) -> Result<Vec<RowRec>> {
    let mut st = conn.prepare_cached(
        "SELECT r.id, r.sort_key, r.created_at, r.updated_at, r.rev, r.enc, r.payload, \
         EXISTS (SELECT 1 FROM page_docs d WHERE d.owner_id = r.id) FROM db_rows r \
         WHERE r.database_id = ?1 AND r.deleted_at IS NULL ORDER BY r.sort_key",
    )?;
    let mut q = st.query([db_id])?;
    let mut read_row = || -> Result<Option<RawRow>> {
        let Some(r) = q.next()? else {
            return Ok(None);
        };
        Ok(Some(RawRow {
            id: r.get(0)?,
            sort_key: r.get(1)?,
            created_at: r.get(2)?,
            updated_at: r.get(3)?,
            rev: r.get(4)?,
            enc: r.get(5)?,
            payload: r.get(6)?,
            has_body: r.get(7)?,
        }))
    };
    let threads = std::thread::available_parallelism()
        .map_or(1, std::num::NonZeroUsize::get)
        .min(8);
    // The first rows tell whether starting threads is worth it.
    let mut first = Vec::new();
    let mut past_first = None;
    while let Some(r) = read_row()? {
        if first.len() >= PARALLEL_DECODE_MIN {
            past_first = Some(r);
            break;
        }
        first.push(r);
    }
    let past_first = match past_first {
        Some(r) if threads >= 2 => r,
        rest => {
            first.extend(rest);
            while let Some(r) = read_row()? {
                first.push(r);
            }
            into_manual_order(&mut first);
            let mut out = Vec::with_capacity(first.len());
            for r in first {
                if let Some(row) = r.decode(codec)? {
                    out.push(row);
                }
            }
            return Ok(out);
        }
    };
    let (tx, rx) = std::sync::mpsc::channel::<(usize, Vec<RawRow>)>();
    let rx = Mutex::new(rx);
    std::thread::scope(|sc| {
        let rx = &rx;
        let workers: Vec<_> = (0..threads)
            .map(|_| {
                sc.spawn(move || -> Result<Vec<(usize, Vec<RowRec>)>> {
                    let mut done = Vec::new();
                    loop {
                        // The queue's lock is let go before decoding (bound first, not held by a `while let`).
                        let job = rx.lock().recv();
                        // Until the reader has handed out its last batch and the queue is empty.
                        let Ok((i, batch)) = job else {
                            break;
                        };
                        let mut out = Vec::with_capacity(batch.len());
                        for r in batch {
                            if let Some(row) = r.decode(codec)? {
                                out.push(row);
                            }
                        }
                        done.push((i, out));
                    }
                    Ok(done)
                })
            })
            .collect();
        // Batches end between sort keys, so rows sharing one are ordered within a batch.
        let (mut batch, mut batches, mut err) = (Vec::with_capacity(DECODE_BATCH), 0usize, None);
        let mut ready = first.into_iter().chain(std::iter::once(past_first));
        loop {
            let r = match ready.next() {
                Some(r) => r,
                None => match read_row() {
                    Ok(Some(r)) => r,
                    Ok(None) => break,
                    Err(e) => {
                        err = Some(e);
                        break;
                    }
                },
            };
            if batch.len() >= DECODE_BATCH
                && batch
                    .last()
                    .is_some_and(|l: &RawRow| l.sort_key != r.sort_key)
            {
                let mut full = std::mem::replace(&mut batch, Vec::with_capacity(DECODE_BATCH));
                into_manual_order(&mut full);
                // A send fails only once every decoding thread has stopped on an error, reported below.
                let _ = tx.send((batches, full));
                batches += 1;
            }
            batch.push(r);
        }
        if !batch.is_empty() {
            into_manual_order(&mut batch);
            let _ = tx.send((batches, batch));
            batches += 1;
        }
        drop(tx);
        // The reader decodes the batches no decoding thread has taken yet instead of waiting idle for them: on a
        // loaded machine the decoding threads may not even be running (fix round 2C: Money's cold ledger build).
        let mut parts = Vec::with_capacity(batches);
        while err.is_none() {
            let job = rx.lock().try_recv();
            let Ok((i, batch)) = job else {
                break;
            };
            let mut out = Vec::with_capacity(batch.len());
            for r in batch {
                match r.decode(codec) {
                    Ok(Some(row)) => out.push(row),
                    Ok(None) => {}
                    Err(e) => {
                        err = Some(e);
                        break;
                    }
                }
            }
            parts.push((i, out));
        }
        for w in workers {
            match w.join() {
                Ok(Ok(done)) => parts.extend(done),
                Ok(Err(e)) => {
                    err.get_or_insert(e);
                }
                Err(_) => {
                    err.get_or_insert(StoreError::Internal("row decode thread".into()));
                }
            }
        }
        if let Some(e) = err {
            return Err(e);
        }
        parts.sort_unstable_by_key(|(i, _)| *i);
        let mut out = Vec::with_capacity(parts.iter().map(|(_, p)| p.len()).sum());
        for (_, p) in parts {
            out.extend(p);
        }
        Ok(out)
    })
}

/// Whether every key of `keys` (ascending) is in `live` (ascending): one pass over both.
fn keys_within<'a>(keys: impl Iterator<Item = &'a String>, live: &[&str]) -> bool {
    let mut j = 0;
    for k in keys {
        while j < live.len() && live[j] < k.as_str() {
            j += 1;
        }
        if live.get(j) != Some(&k.as_str()) {
            return false;
        }
    }
    true
}

/// Every row of database `ord` of `world` as a [`RowDto`], in order. Large databases are materialised on several
/// threads, one evaluator each (3c perf P1-6: 20,000 Money transactions took ~60-110 ms on one thread, a third of a
/// cold ledger build).
fn row_dtos(world: &World, ord: usize, ctx: DateCtx) -> Result<Vec<RowDto>> {
    const NO_VALUES: &[String] = &[];
    let d = world.at(ord);
    let n = d.rows.len();
    let threads = std::thread::available_parallelism()
        .map_or(1, std::num::NonZeroUsize::get)
        .min(8);
    // Without derived columns a row's values are exactly its stored ones (secrets are stored masked), so they are
    // copied as one map rather than looked up and inserted a property at a time; a row that still holds a value of
    // a deleted property takes the general path (fix1 r2: Money's cold ledger build).
    let stored_only = d.props.iter().all(|p| {
        !matches!(
            p.kind,
            PropType::Formula | PropType::Rollup | PropType::CreatedTime | PropType::UpdatedTime
        )
    });
    let mut live: Vec<&str> = d.props.iter().map(|p| p.id.as_str()).collect();
    live.sort_unstable();
    let live = &live;
    let materialise = |ev: &Evaluator, from: usize, to: usize, out: &mut Vec<RowDto>| {
        for i in from..to {
            let values = &d.rows[i].payload.values;
            let dto = if stored_only && keys_within(values.keys(), live) {
                ev.row_dto(ord, i, Some(NO_VALUES)).map(|mut dto| {
                    dto.values = values.clone();
                    dto
                })
            } else {
                ev.row_dto(ord, i, None)
            };
            out.extend(dto);
        }
    };
    if n < PARALLEL_DECODE_MIN || threads < 2 {
        let mut out = Vec::with_capacity(n);
        materialise(&Evaluator::new(world, ctx), 0, n, &mut out);
        return Ok(out);
    }
    // Chunks are handed out as threads come free rather than split evenly up front, and the calling thread takes
    // them too: on a loaded machine a thread that is run late holds up one chunk, not a fixed share of the rows
    // (fix round 2C: Money's cold ledger build).
    let chunk = n.div_ceil(threads * 4).max(256);
    let next = AtomicUsize::new(0);
    let work = || {
        let ev = Evaluator::new(world, ctx);
        let mut done = Vec::new();
        loop {
            let k = next.fetch_add(1, Ordering::Relaxed);
            let from = k.saturating_mul(chunk);
            if from >= n {
                break;
            }
            let mut out = Vec::with_capacity(chunk);
            materialise(&ev, from, (from + chunk).min(n), &mut out);
            done.push((k, out));
        }
        done
    };
    let mut parts = std::thread::scope(|sc| {
        let helpers: Vec<_> = (1..threads).map(|_| sc.spawn(work)).collect();
        let mut parts = work();
        let mut failed = false;
        for h in helpers {
            match h.join() {
                Ok(done) => parts.extend(done),
                Err(_) => failed = true,
            }
        }
        if failed {
            return Err(StoreError::Internal("row materialise thread".into()));
        }
        Ok(parts)
    })?;
    parts.sort_unstable_by_key(|(k, _)| *k);
    let mut out = Vec::with_capacity(n);
    for (_, p) in parts {
        out.extend(p);
    }
    Ok(out)
}

/// One row (live or trashed) with its database id and `deleted_at`.
pub(crate) fn load_row(
    conn: &Connection,
    codec: &Codec,
    id: &str,
) -> Result<Option<(RowRec, String, Option<i64>)>> {
    let mut st =
        conn.prepare_cached(&format!("SELECT {ROW_COLS} FROM db_rows r WHERE r.id = ?1"))?;
    let mut q = st.query([id])?;
    match q.next()? {
        Some(r) => Ok(Some(read_row(codec, r)?)),
        None => Ok(None),
    }
}

pub(crate) fn insert_row(
    tx: &Connection,
    codec: &Codec,
    db_id: &str,
    id: &str,
    sort_key: &str,
    p: &RowPayload,
    now: i64,
) -> Result<()> {
    let e = codec.encode(&row_loc(id, 1), p)?;
    tx.prepare_cached(
        "INSERT INTO db_rows (id, database_id, sort_key, created_at, updated_at, deleted_at, rev, enc, payload)
         VALUES (?1, ?2, ?3, ?4, ?4, NULL, 1, ?5, ?6)",
    )?
    .execute(params![id, db_id, sort_key, now, e.enc, e.payload])?;
    Ok(())
}

/// Rewrites a row payload (`rev + 1`, `updated_at = now`). Returns the new rev.
pub(crate) fn save_row_payload(
    tx: &Connection,
    codec: &Codec,
    id: &str,
    old_rev: i64,
    p: &RowPayload,
    now: i64,
) -> Result<i64> {
    let rev = old_rev + 1;
    let e = codec.encode(&row_loc(id, rev), p)?;
    tx.prepare_cached(
        "UPDATE db_rows SET rev = ?2, updated_at = ?3, enc = ?4, payload = ?5 WHERE id = ?1",
    )?
    .execute(params![id, rev, now, e.enc, e.payload])?;
    Ok(rev)
}

fn row_keys(tx: &Connection, db_id: &str) -> Result<Vec<(String, String)>> {
    let mut st = tx.prepare_cached(
        "SELECT id, sort_key FROM db_rows WHERE database_id = ?1 AND deleted_at IS NULL ORDER BY sort_key, id",
    )?;
    let rows = st.query_map([db_id], |r| Ok((r.get(0)?, r.get(1)?)))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// The last live row's sort key (one index seek, not a scan of every key).
fn last_row_key(tx: &Connection, db_id: &str) -> Result<Option<String>> {
    Ok(tx
        .prepare_cached(
            "SELECT sort_key FROM db_rows WHERE database_id = ?1 AND deleted_at IS NULL \
             ORDER BY sort_key DESC, id DESC LIMIT 1",
        )?
        .query_row([db_id], |r| r.get(0))
        .optional()?)
}

/// The sort key of the live row right after `(sort_key, id)` in manual order (one index seek).
fn next_row_key(tx: &Connection, db_id: &str, sort_key: &str, id: &str) -> Result<Option<String>> {
    Ok(tx
        .prepare_cached(
            "SELECT sort_key FROM db_rows WHERE database_id = ?1 AND deleted_at IS NULL \
             AND (sort_key > ?2 OR (sort_key = ?2 AND id > ?3)) ORDER BY sort_key, id LIMIT 1",
        )?
        .query_row(params![db_id, sort_key, id], |r| r.get(0))
        .optional()?)
}

/// A key right after the row `(sort_key, id)` (before its next sibling), as [`crate::repo::databases::key_among`]
/// places a copy, without reading every key of the database.
fn key_right_after(tx: &Connection, db_id: &str, sort_key: &str, id: &str) -> Result<String> {
    let next = next_row_key(tx, db_id, sort_key, id)?;
    match crate::model::sort_key::key_between(Some(sort_key), next.as_deref()) {
        Ok(k) => Ok(k),
        Err(_) => {
            let last = last_row_key(tx, db_id)?;
            Ok(crate::model::sort_key::key_between(last.as_deref(), None)?)
        }
    }
}

fn count_rows(tx: &Connection, db_id: &str) -> Result<usize> {
    let n: i64 = tx.query_row(
        "SELECT count(*) FROM db_rows WHERE database_id = ?1 AND deleted_at IS NULL",
        [db_id],
        |r| r.get(0),
    )?;
    Ok(usize::try_from(n).unwrap_or(0))
}

/// Updates the paired property of related rows after `row_id`'s relation `prop` changed from `old` to `new`.
#[allow(clippy::too_many_arguments)]
fn sync_dual(
    tx: &Connection,
    codec: &Codec,
    prop: &Property,
    row_id: &str,
    old: &[String],
    new: &[String],
    now: i64,
    touched: &mut HashSet<String>,
) -> Result<()> {
    sync_dual_tracked(
        tx,
        codec,
        prop,
        row_id,
        old,
        new,
        now,
        touched,
        &mut BTreeMap::new(),
    )
}

/// [`sync_dual`], also recording every row it rewrote (`database id → row ids`), so the caller can bring the cached
/// databases up to date row by row ([`patch_cached_rows`]) instead of decoding them again.
#[allow(clippy::too_many_arguments)]
fn sync_dual_tracked(
    tx: &Connection,
    codec: &Codec,
    prop: &Property,
    row_id: &str,
    old: &[String],
    new: &[String],
    now: i64,
    touched: &mut HashSet<String>,
    rewritten: &mut BTreeMap<String, Vec<String>>,
) -> Result<()> {
    let rc = prop.relation();
    let Some(dual) = rc.dual_prop() else {
        return Ok(());
    };
    let target_props = live_properties(tx, codec, &rc.target_database_id)?;
    let Some(dprop) = target_props.iter().find(|p| p.id == dual) else {
        return Ok(());
    };
    let dual_single = dprop.relation().single();
    let added = new.iter().filter(|x| !old.contains(x));
    let removed = old.iter().filter(|x| !new.contains(x));
    for (tid, add) in added.map(|x| (x, true)).chain(removed.map(|x| (x, false))) {
        let Some((t, tdb, _)) = load_row(tx, codec, tid)? else {
            continue;
        };
        if tdb != rc.target_database_id {
            continue;
        }
        let mut p = t.payload.clone();
        let mut ids = cells::ids(p.values.get(dual));
        let before = ids.clone();
        if add {
            if dual_single {
                // The target row's previous partner loses it.
                for prev in ids.iter().filter(|x| x.as_str() != row_id) {
                    if let Some((pr, pdb, _)) = load_row(tx, codec, prev)? {
                        let mut pp = pr.payload.clone();
                        let mut pids = cells::ids(pp.values.get(&prop.id));
                        pids.retain(|x| x != tid);
                        set_relation(&mut pp, &prop.id, pids);
                        save_row_payload(tx, codec, &pr.id, pr.rev, &pp, now)?;
                        rewritten
                            .entry(pdb.clone())
                            .or_default()
                            .push(pr.id.clone());
                        touched.insert(pdb);
                    }
                }
                ids = vec![row_id.to_owned()];
            } else if !ids.iter().any(|x| x == row_id) {
                ids.push(row_id.to_owned());
            }
        } else {
            ids.retain(|x| x != row_id);
        }
        if ids != before {
            set_relation(&mut p, dual, ids);
            save_row_payload(tx, codec, &t.id, t.rev, &p, now)?;
            rewritten.entry(tdb.clone()).or_default().push(t.id.clone());
            touched.insert(tdb);
        }
    }
    Ok(())
}

fn set_relation(p: &mut RowPayload, prop: &str, ids: Vec<String>) {
    if ids.is_empty() {
        p.values.remove(prop);
    } else {
        p.values
            .insert(prop.to_owned(), CellValue::Relation { v: ids });
    }
}

/// Resolves a template value for a property.
fn resolve_template(
    v: &TemplateValue,
    p: &Property,
    ctx: &DateCtx,
    profile: &str,
    seq: i64,
) -> Option<CellValue> {
    let tok = match v {
        TemplateValue::Cell(c) => return Some(c.clone()),
        TemplateValue::Token(t) => t.trim(),
    };
    let today = ctx.today();
    let date_cell = |d: chrono::NaiveDate| CellValue::Date {
        v: Some(DateValue {
            start: d.format("%Y-%m-%d").to_string(),
            end: None,
            time: false,
            tz: None,
        }),
    };
    if tok == "@now" {
        let now = chrono::DateTime::<chrono::Utc>::from_timestamp_millis(ctx.now_ms)?
            .with_timezone(&ctx.tz)
            .to_rfc3339();
        return Some(match p.kind {
            PropType::Date => CellValue::Date {
                v: Some(DateValue {
                    start: now,
                    end: None,
                    time: true,
                    tz: Some(ctx.tz.name().to_owned()),
                }),
            },
            _ => CellValue::text(&now),
        });
    }
    if let Some(rest) = tok.strip_prefix("@today") {
        let d = if rest.is_empty() {
            Some(today)
        } else {
            let (sign, body) = match rest.chars().next()? {
                '+' => (1, &rest[1..]),
                '-' => (-1, &rest[1..]),
                _ => return cells::from_text(p, tok),
            };
            let unit = body.chars().last()?;
            let n: i64 = body[..body.len() - 1].parse().ok()?;
            let n = n.clamp(0, 36_500) * sign;
            match unit {
                'd' => Some(today + Duration::days(n)),
                'w' => Some(today + Duration::weeks(n)),
                'm' => {
                    let m = Months::new(u32::try_from(n.unsigned_abs()).ok()?);
                    if n >= 0 {
                        today.checked_add_months(m)
                    } else {
                        today.checked_sub_months(m)
                    }
                }
                _ => None,
            }
        }?;
        return Some(match p.kind {
            PropType::Date => date_cell(d),
            _ => CellValue::text(&d.format("%Y-%m-%d").to_string()),
        });
    }
    match tok {
        "@name" => cells::from_text(p, profile).or_else(|| Some(CellValue::text(profile))),
        "@seq" => match p.kind {
            PropType::Number => Some(CellValue::number(seq as f64)),
            _ => Some(CellValue::text(&seq.to_string())),
        },
        // Tokens inside text ("Review @today", "Notes by @name") are expanded in place.
        other if other.contains('@') && matches!(p.kind, PropType::Title | PropType::Text) => {
            cells::from_text(p, &expand_tokens(other, ctx, profile, seq))
        }
        other => cells::from_text(p, other),
    }
}

/// Expands `@today[±N(d|w|m)]`, `@now`, `@name` and `@seq` wherever they appear in a text value.
fn expand_tokens(text: &str, ctx: &DateCtx, profile: &str, seq: i64) -> String {
    let today = ctx.today();
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(i) = rest.find('@') {
        out.push_str(&rest[..i]);
        let tail = &rest[i..];
        let word_end = tail[1..]
            .find(|c: char| !(c.is_ascii_alphanumeric() || matches!(c, '+' | '-')))
            .map_or(tail.len(), |j| j + 1);
        let word = &tail[..word_end];
        let replaced = if word == "@name" {
            Some(profile.to_owned())
        } else if word == "@seq" {
            Some(seq.to_string())
        } else if word == "@now" {
            chrono::DateTime::<chrono::Utc>::from_timestamp_millis(ctx.now_ms).map(|d| {
                d.with_timezone(&ctx.tz)
                    .format("%Y-%m-%d %H:%M")
                    .to_string()
            })
        } else if let Some(off) = word.strip_prefix("@today") {
            let d = if off.is_empty() {
                Some(today)
            } else {
                let (sign, body) = match off.as_bytes()[0] {
                    b'+' => (1i64, &off[1..]),
                    b'-' => (-1i64, &off[1..]),
                    _ => (0i64, ""),
                };
                let unit = body.chars().last();
                let n = body
                    .get(..body.len().saturating_sub(1))
                    .and_then(|n| n.parse::<i64>().ok())
                    .map(|n| n.clamp(0, 36_500) * sign);
                match (unit, n) {
                    (Some('d'), Some(n)) => Some(today + Duration::days(n)),
                    (Some('w'), Some(n)) => Some(today + Duration::weeks(n)),
                    (Some('m'), Some(n)) => {
                        let m = Months::new(u32::try_from(n.unsigned_abs()).unwrap_or(0));
                        if n >= 0 {
                            today.checked_add_months(m)
                        } else {
                            today.checked_sub_months(m)
                        }
                    }
                    _ => None,
                }
            };
            d.map(|d| d.format("%Y-%m-%d").to_string())
        } else {
            None
        };
        match replaced {
            Some(r) => out.push_str(&r),
            None => out.push_str(word),
        }
        rest = &tail[word_end..];
    }
    out.push_str(rest);
    out
}

/// Simple `eq` conditions of a view filter used to pre-fill new rows created from that view.
fn prefill_from_filter(f: &Filter, props: &[Property], out: &mut BTreeMap<String, CellValue>) {
    match f {
        Filter::And { and } => and.iter().for_each(|k| prefill_from_filter(k, props, out)),
        Filter::Or { .. } => {}
        Filter::Cond { prop, op, value } => {
            let Some(p) = props.iter().find(|p| &p.id == prop) else {
                return;
            };
            let v = match (p.kind, op, value) {
                (PropType::Checkbox, FilterOp::Checked, _) => Some(CellValue::Check { v: true }),
                (PropType::Select, FilterOp::Eq, Some(Value::String(s))) => {
                    Some(CellValue::Select { v: Some(s.clone()) })
                }
                (PropType::Status, FilterOp::Eq, Some(Value::String(s))) => {
                    Some(CellValue::Status { v: Some(s.clone()) })
                }
                (
                    PropType::MultiSelect | PropType::Relation,
                    FilterOp::Contains | FilterOp::AnyOf,
                    Some(v),
                ) => {
                    let ids: Vec<String> = match v {
                        Value::String(s) => vec![s.clone()],
                        Value::Array(a) if a.len() == 1 => a
                            .iter()
                            .filter_map(|x| x.as_str().map(str::to_owned))
                            .collect(),
                        _ => Vec::new(),
                    };
                    (!ids.is_empty()).then(|| {
                        if p.kind == PropType::Relation {
                            CellValue::Relation { v: ids }
                        } else {
                            CellValue::Multi { v: ids }
                        }
                    })
                }
                (
                    PropType::Text
                    | PropType::Number
                    | PropType::Url
                    | PropType::Email
                    | PropType::Phone,
                    FilterOp::Eq,
                    Some(Value::String(s)),
                ) => cells::from_text(p, s),
                (PropType::Number, FilterOp::Eq, Some(Value::Number(n))) => {
                    n.as_f64().map(CellValue::number)
                }
                _ => None,
            };
            if let Some(v) = v.and_then(|v| cells::validate(p, v).ok().flatten()) {
                out.entry(p.id.clone()).or_insert(v);
            }
        }
    }
}

/// Validated stored values from user input (read-only and unknown properties rejected).
fn checked_values(
    props: &[Property],
    values: BTreeMap<String, CellValue>,
) -> Result<BTreeMap<String, CellValue>> {
    let mut out = BTreeMap::new();
    for (k, v) in values {
        let p = props
            .iter()
            .find(|p| p.id == k)
            .ok_or_else(|| StoreError::invalid_field("values", "unknown property"))?;
        if p.kind.is_read_only() || p.kind == PropType::Secret {
            return Err(StoreError::invalid_field(
                "values",
                format!("{} is read-only", p.name),
            ));
        }
        if let Some(v) = cells::validate(p, v)? {
            out.insert(k, v);
        }
    }
    Ok(out)
}

/// Inputs of one row insert inside a transaction.
pub(crate) struct NewRow {
    pub values: BTreeMap<String, CellValue>,
    pub icon: Option<crate::model::Icon>,
    pub doc: Option<TipTapDoc>,
    pub tags: Option<Vec<String>>,
}

#[allow(clippy::too_many_arguments)]
/// Inserts a row (uid assignment, dual relations), returning its id. `sort_key` must already be computed.
pub(crate) fn create_row_tx(
    tx: &Connection,
    codec: &Codec,
    db_id: &str,
    props: &[Property],
    row: NewRow,
    sort_key: &str,
    now: i64,
    touched: &mut HashSet<String>,
) -> Result<String> {
    let mut dbr = load_db(tx, codec, db_id)?;
    let mut payload = RowPayload {
        v: 1,
        values: row.values,
        icon: row.icon,
        tags: row.tags,
        secrets: BTreeMap::new(),
    };
    let uid_props: Vec<&Property> = props
        .iter()
        .filter(|p| p.kind == PropType::UniqueId)
        .collect();
    if !uid_props.is_empty() {
        dbr.payload.uid_seq += 1;
        for p in uid_props {
            payload.values.insert(
                p.id.clone(),
                uid_value(dbr.payload.uid_prefix.as_deref(), dbr.payload.uid_seq),
            );
        }
        save_db(tx, codec, &dbr, &dbr.payload)?;
    }
    let id = new_id();
    insert_row(tx, codec, db_id, &id, sort_key, &payload, now)?;
    if let Some(d) = &row.doc {
        insert_or_replace_doc(tx, codec, &id, "row", d, 1, now)?;
    }
    for p in props.iter().filter(|p| p.kind == PropType::Relation) {
        let ids = cells::ids(payload.values.get(&p.id));
        if !ids.is_empty() {
            sync_dual(tx, codec, p, &id, &[], &ids, now, touched)?;
        }
    }
    touched.insert(db_id.to_owned());
    Ok(id)
}

/// The first six text lines (headings, paragraphs, list items, to-dos, quotes, callouts) and the first image of a
/// row page, as the browser backend's card preview reads them.
fn row_preview(doc: &TipTapDoc) -> crate::query::model::RowPreview {
    use crate::query::model::{PreviewLine, RowPreview};
    fn walk(nodes: &[crate::model::TipTapNode], out: &mut RowPreview) {
        for n in nodes {
            if out.lines.len() >= 6 && out.image_id.is_some() {
                return;
            }
            if n.kind == "image"
                && out.image_id.is_none()
                && let Some(a) = n.attr_str("assetId")
            {
                out.image_id = Some(a.to_owned());
            }
            let kind = match n.kind.as_str() {
                "heading" => Some("h"),
                "paragraph" | "quote" | "callout" | "numberedItem" => Some("p"),
                "bulletItem" => Some("li"),
                "todoItem" => Some(
                    if n.attr("checked").and_then(Value::as_bool) == Some(true) {
                        "done"
                    } else {
                        "todo"
                    },
                ),
                _ => None,
            };
            if let Some(kind) = kind
                && out.lines.len() < 6
            {
                let text: String = n
                    .children()
                    .iter()
                    .filter_map(|c| c.text.as_deref())
                    .collect();
                if !text.is_empty() {
                    out.lines.push(PreviewLine {
                        kind: kind.to_owned(),
                        text: text.chars().take(280).collect(),
                    });
                }
            }
            if let Some(c) = &n.content {
                walk(c, out);
            }
        }
    }
    let mut out = RowPreview::default();
    walk(&doc.content, &mut out);
    out
}

/// The query rev inputs: `(db id, data_rev, schema_rev)` of a database and its related databases.
fn rev_inputs(conn: &Connection, codec: &Codec, db_id: &str) -> Result<Vec<(String, i64, i64)>> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    let mut queue = vec![db_id.to_owned()];
    while let Some(d) = queue.pop() {
        if !seen.insert(d.clone()) || out.len() >= crate::query::compute::MAX_WORLD_DBS {
            continue;
        }
        let r: Option<(i64, i64)> = rusqlite::OptionalExtension::optional(
            conn.prepare_cached("SELECT data_rev, schema_rev FROM databases WHERE id = ?1")?
                .query_row([&d], |r| Ok((r.get(0)?, r.get(1)?))),
        )?;
        let Some((dr, sr)) = r else { continue };
        out.push((d.clone(), dr, sr));
        queue.extend(crate::query::compute::relation_targets(&live_properties(
            conn, codec, &d,
        )?));
    }
    out.sort();
    Ok(out)
}

/// A query result before windowing, valid for one cached world (`Arc` identity) and one query fingerprint.
struct QueryCached {
    out: engine::QueryOutput,
    groups: Option<Vec<crate::query::model::QueryGroup>>,
}

struct QueryEntry {
    session: Weak<Session>,
    key: u64,
    world: Arc<World>,
    result: Arc<QueryCached>,
    used: u64,
}

/// Cached query results: scrolling, paging and group columns reuse one filter / sort / group pass.
const MAX_CACHED_QUERIES: usize = 48;

static QUERIES: LazyLock<Mutex<(u64, Vec<QueryEntry>)>> =
    LazyLock::new(|| Mutex::new((0, Vec::new())));

/// Drops cached query results of ended sessions (and, with `all`, everything).
pub(crate) fn prune_queries(all: bool) {
    let mut g = QUERIES.lock();
    g.1.retain(|e| !all && e.session.strong_count() > 0);
}

fn cached_query(s: &Arc<Session>, key: u64, world: &Arc<World>) -> Option<Arc<QueryCached>> {
    let w = Arc::downgrade(s);
    let mut g = QUERIES.lock();
    g.0 += 1;
    let tick = g.0;
    let e = g
        .1
        .iter_mut()
        .find(|e| e.key == key && Arc::ptr_eq(&e.world, world) && Weak::ptr_eq(&e.session, &w))?;
    e.used = tick;
    Some(Arc::clone(&e.result))
}

fn store_query(s: &Arc<Session>, key: u64, world: &Arc<World>, result: &Arc<QueryCached>) {
    let w = Arc::downgrade(s);
    let mut g = QUERIES.lock();
    g.0 += 1;
    let tick = g.0;
    // Results of an older world of the same query are never read again.
    g.1.retain(|e| e.session.strong_count() > 0 && !(e.key == key && Weak::ptr_eq(&e.session, &w)));
    if g.1.len() >= MAX_CACHED_QUERIES
        && let Some(i) =
            g.1.iter()
                .enumerate()
                .min_by_key(|(_, e)| e.used)
                .map(|(i, _)| i)
    {
        g.1.swap_remove(i);
    }
    g.1.push(QueryEntry {
        session: w,
        key,
        world: Arc::clone(world),
        result: Arc::clone(result),
        used: tick,
    });
}

/// The decoded rows of one database at one revision (see [`Store::db_rows_snapshot`]). Opaque; cheap to clone.
#[derive(Clone, Debug)]
pub struct RowsMark(Arc<crate::query::compute::DbData>);

impl RowsMark {
    /// Data revision of the rows.
    #[must_use]
    pub fn data_rev(&self) -> i64 {
        self.0.data_rev
    }

    /// Schema revision of the rows.
    #[must_use]
    pub fn schema_rev(&self) -> i64 {
        self.0.schema_rev
    }
}

/// Rows that changed between two [`RowsMark`]s ([`Store::db_rows_delta`]).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct RowsDelta {
    /// New and changed rows, with their values, in manual order.
    pub upserted: Vec<RowDto>,
    /// Ids of rows that are gone (deleted).
    pub removed: Vec<String>,
}

impl Store {
    /// Updates cached decoded databases after a committed row write (see [`patch_cached_rows`]). The cache is an
    /// optimisation: a failure here only means the next query decodes the database again.
    fn patch_cache(&self, s: &Arc<Session>, by_db: &BTreeMap<String, Vec<String>>) {
        let _ = self.read(|c| {
            for (db, ids) in by_db {
                patch_cached_rows(c, s, db, ids)?;
            }
            Ok(())
        });
    }

    fn index_rows(&self, s: &Arc<Session>, world: &World, db_id: &str, ids: &[String]) {
        if !s.index_state.lock().ready {
            return;
        }
        let Some(ord) = world.ord(db_id) else { return };
        let d = world.at(ord);
        // Row bodies are searchable like page text (block ids let a hit jump to the block), and what they link to counts
        // as a link like any page's ("Linked from").
        let with_body: Vec<&String> = ids
            .iter()
            .filter(|id| d.row_index(id).is_some_and(|i| d.rows[i].has_body))
            .collect();
        let mut bodies: std::collections::HashMap<String, crate::doc::index::DocExtract> =
            if with_body.is_empty() {
                std::collections::HashMap::new()
            } else {
                self.read(|c| {
                    let mut out = std::collections::HashMap::new();
                    for id in &with_body {
                        // A damaged body is reported by the integrity check; the row stays findable by title.
                        if let Ok(Some((doc, _))) = crate::repo::docs::load_doc(c, &s.codec, id) {
                            out.insert((*id).clone(), crate::doc::index::extract(&doc));
                        }
                    }
                    Ok(out)
                })
                .unwrap_or_default()
            };
        // A person looks for a contact by its e-mail, a book by its tag or a bill by its amount or day: rows are found
        // by what their fields show, not by the title alone. Hidden columns stay out (import ids and the like), and so
        // do secrets.
        let fields: Vec<&Property> = d
            .props
            .iter()
            .filter(|p| {
                !p.hidden
                    && matches!(
                        p.kind,
                        PropType::Text
                            | PropType::Url
                            | PropType::Email
                            | PropType::Phone
                            | PropType::Select
                            | PropType::Status
                            | PropType::MultiSelect
                            | PropType::Number
                            | PropType::Money
                            | PropType::Date
                            | PropType::Relation
                            | PropType::Files
                            | PropType::Ticker
                    )
            })
            .collect();
        let blocks_of = |i: usize, idx: &crate::search::SearchIndex| {
            let mut blocks = Vec::new();
            let mut text = String::new();
            let mut days = String::new();
            for p in &fields {
                let Some(v) = d.rows[i].payload.values.get(&p.id) else {
                    continue;
                };
                let shown = match v {
                    // The names of the rows it points to, as the cell shows them.
                    CellValue::Relation { v } => v
                        .iter()
                        .filter_map(|r| {
                            world
                                .locate(r)
                                .map(|(o, j)| world.at(o).row_title(j))
                                .or_else(|| idx.get(r).map(|t| t.title.clone()))
                        })
                        .collect::<Vec<_>>()
                        .join(", "),
                    CellValue::Date { v: Some(d) } => {
                        // "30 December 2026" for "30 dec"; the day in figures goes in a block of its own.
                        let day = |s: &str| {
                            s.get(..10)
                                .and_then(|s| s.parse::<chrono::NaiveDate>().ok())
                        };
                        let (from, to) = (day(&d.start), d.end.as_deref().and_then(day));
                        for d in from.iter().chain(&to) {
                            days.push_str(&format!("{d} "));
                        }
                        from.iter()
                            .chain(&to)
                            .map(|d| d.format("%-d %B %Y").to_string())
                            .collect::<Vec<_>>()
                            .join(" to ")
                    }
                    _ => cells::display(v, p),
                };
                if shown.trim().is_empty() {
                    continue;
                }
                if !text.is_empty() {
                    text.push_str(" · ");
                }
                text.extend(shown.trim().chars().take(MAX_FIELD_TEXT));
                if text.len() >= MAX_FIELD_TEXT {
                    break;
                }
            }
            if !text.is_empty() {
                // No block id: a hit on it opens the row, not a place in its text.
                blocks.push((String::new(), text));
            }
            if !days.is_empty() {
                blocks.push((String::new(), days.trim_end().to_owned()));
            }
            blocks
        };
        let mut idx = s.search.write();
        let mut links = s.links.write();
        for id in ids {
            let Some(i) = d.row_index(id) else {
                idx.remove(id);
                links.remove(id);
                continue;
            };
            let mut blocks: Vec<(String, String)> = Vec::new();
            match bodies.remove(id) {
                Some(x) => {
                    links.set(id, x.links);
                    blocks.extend(x.blocks.into_iter().map(|b| (b.id, b.text)));
                }
                None => links.remove(id),
            }
            blocks.extend(blocks_of(i, &idx));
            idx.upsert(SearchDoc {
                id: id.clone(),
                kind: SearchHitKind::Row,
                title: d.row_title(i),
                icon: d.rows[i].payload.icon.clone(),
                parent_id: Some(db_id.to_owned()),
                db_id: Some(db_id.to_owned()),
                updated_at: d.rows[i].updated_at,
                blocks,
                hidden: false,
            });
        }
    }

    /// (Re-)indexes some rows of one database (rows that are gone are dropped from the index).
    pub(crate) fn db_index_rows_of(&self, db_id: &str, ids: &[String]) -> Result<()> {
        let s = self.session()?;
        let world = match self.read(|c| load_world_cached(c, &s, db_id)) {
            Ok(w) => w,
            Err(StoreError::NotFound(_)) => {
                let mut idx = s.search.write();
                let mut links = s.links.write();
                for id in ids {
                    idx.remove(id);
                    links.remove(id);
                }
                return Ok(());
            }
            Err(e) => return Err(e),
        };
        self.index_rows(&s, &world, db_id, ids);
        Ok(())
    }

    /// Adds every live row of every database to the search index (call after `search:ready`; the page index
    /// build does not include rows).
    pub fn db_index_rows(&self) -> Result<usize> {
        let s = self.session()?;
        let dbs: Vec<String> = self.read(|c| {
            let mut st = c.prepare_cached("SELECT id FROM databases")?;
            let rows = st.query_map([], |r| r.get(0))?;
            Ok(rows.collect::<rusqlite::Result<_>>()?)
        })?;
        let mut n = 0;
        for db in dbs {
            let world = self.read(|c| load_world_cached(c, &s, &db))?;
            let ids: Vec<String> = world
                .db(&db)
                .map(|d| d.rows.iter().map(|r| r.id.clone()).collect())
                .unwrap_or_default();
            n += ids.len();
            self.index_rows(&s, &world, &db, &ids);
        }
        Ok(n)
    }

    /// Row DTOs (with derived values) of rows of one database.
    pub(crate) fn rows_dto(
        &self,
        s: &Arc<Session>,
        db_id: &str,
        ids: &[String],
    ) -> Result<Vec<RowDto>> {
        let ctx = self.date_ctx()?;
        let world = self.read(|c| {
            // Without formulas / rollups a row's DTO depends on the row alone: skip loading the database.
            let props = live_properties(c, &s.codec, db_id)?;
            if props
                .iter()
                .any(|p| matches!(p.kind, PropType::Formula | PropType::Rollup))
            {
                return load_world_cached(c, s, db_id);
            }
            let mut rows = Vec::with_capacity(ids.len());
            for id in ids {
                if let Some((r, d, None)) = load_row(c, &s.codec, id)?
                    && d == db_id
                {
                    rows.push(r);
                }
            }
            let db = load_db(c, &s.codec, db_id)?;
            Ok(Arc::new(World::new(vec![
                crate::query::compute::DbData::new(
                    db_id.to_owned(),
                    String::new(),
                    db.payload,
                    props,
                    rows,
                    db.data_rev,
                    db.schema_rev,
                ),
            ])))
        })?;
        self.index_rows(s, &world, db_id, ids);
        let ev = Evaluator::new(&world, ctx);
        let ord = world.ord(db_id).ok_or(StoreError::NotFound("database"))?;
        let d = world.at(ord);
        Ok(ids
            .iter()
            .filter_map(|id| d.row_index(id))
            .filter_map(|i| ev.row_dto(ord, i, None))
            .collect())
    }

    fn notify_dbs(&self, dbs: impl IntoIterator<Item = String>) {
        self.db_changes(dbs.into_iter().map(|d| (d, None)).collect());
    }

    /// Like [`Self::notify_dbs`], naming the changed rows of each database when `rows` lists them.
    fn notify_dbs_rows(
        &self,
        dbs: impl IntoIterator<Item = String>,
        rows: Option<&BTreeMap<String, Vec<String>>>,
    ) {
        self.db_changes(
            dbs.into_iter()
                .map(|d| {
                    let ids = rows.and_then(|m| m.get(&d).cloned());
                    (d, ids)
                })
                .collect(),
        );
    }

    /// `db_row_create`: values, a template (or the database default) and the filter of `view_id` pre-fill the row.
    pub fn db_row_create(&self, req: RowCreate) -> Result<RowDto> {
        let s = self.session()?;
        let now = self.now();
        let ctx = self.date_ctx()?;
        let profile = self
            .vault_settings()
            .map(|v| v.profile_name)
            .unwrap_or_default();
        let sess = Arc::clone(&s);
        let db_id = req.database_id.clone();
        let (id, touched, is_txn, linked) = self.write(move |tx| {
            let codec = &sess.codec;
            let dbr = load_db(tx, codec, &req.database_id)?;
            let is_txn = dbr.payload.roles.contains_key("txn.amount");
            if count_rows(tx, &req.database_id)? >= MAX_ROWS {
                return Err(StoreError::TooLarge("rows"));
            }
            let props = live_properties(tx, codec, &req.database_id)?;
            let mut values = checked_values(&props, req.values.unwrap_or_default())?;
            let tpl: Option<RowTemplate> = match req
                .template_id
                .as_ref()
                .or(dbr.payload.default_template_id.as_ref())
            {
                Some(t) => {
                    let found = dbr.payload.templates.iter().find(|x| &x.id == t).cloned();
                    if found.is_none() && req.template_id.is_some() {
                        return Err(StoreError::NotFound("template"));
                    }
                    found
                }
                None => None,
            };
            let mut icon = None;
            let mut doc = None;
            if let Some(t) = &tpl {
                let seq = dbr.payload.uid_seq + 1;
                for (k, tv) in &t.values {
                    let Some(p) = props.iter().find(|p| &p.id == k) else {
                        continue;
                    };
                    if values.contains_key(k) || p.kind.is_read_only() || p.kind == PropType::Secret
                    {
                        continue;
                    }
                    if let Some(v) = resolve_template(tv, p, &ctx, &profile, seq)
                        && let Ok(Some(v)) = cells::validate(p, v)
                    {
                        values.insert(k.clone(), v);
                    }
                }
                icon.clone_from(&t.icon);
                if let Some(d) = &t.doc {
                    let mut d = d.clone();
                    crate::doc::schema::regenerate_ids(&mut d)?;
                    crate::doc::schema::normalize(&mut d)?;
                    doc = Some(d);
                }
            }
            if let Some(v) = &req.view_id
                && let Some(f) = load_view(tx, codec, &req.database_id, v)?.filter
            {
                let mut pre = BTreeMap::new();
                prefill_from_filter(&f, &props, &mut pre);
                for (k, v) in pre {
                    values.entry(k).or_insert(v);
                }
            }
            let keys = row_keys(tx, &req.database_id)?;
            let key =
                crate::repo::databases::key_among(&keys, req.after_id.as_deref(), None, None)?;
            // Relation values rewrite paired rows too (possibly in this database).
            let linked = props
                .iter()
                .any(|p| p.kind == PropType::Relation && !cells::ids(values.get(&p.id)).is_empty());
            let mut touched = HashSet::new();
            let id = create_row_tx(
                tx,
                codec,
                &req.database_id,
                &props,
                NewRow {
                    values,
                    icon,
                    doc,
                    tags: None,
                },
                &key,
                now,
                &mut touched,
            )?;
            for d in &touched {
                bump_edited(tx, d, false, true, now)?;
            }
            Ok((id, touched, is_txn, linked))
        })?;
        if !linked {
            self.patch_cache(&s, &BTreeMap::from([(db_id.clone(), vec![id.clone()])]));
        }
        self.db_edited(&touched);
        self.notify_dbs(touched);
        if is_txn {
            self.tour_tick_quiet("add_transaction");
        }
        self.rows_dto(&s, &db_id, std::slice::from_ref(&id))?
            .pop()
            .ok_or(StoreError::NotFound("row"))
    }

    /// `db_rows_preview`: card previews (the first lines of each row's page and its first image) for up to 500
    /// rows in one call. Rows without a body are left out.
    pub fn db_rows_preview(
        &self,
        ids: &[String],
    ) -> Result<BTreeMap<String, crate::query::model::RowPreview>> {
        if ids.len() > MAX_WINDOW {
            return Err(StoreError::TooLarge("too many rows"));
        }
        let s = self.session()?;
        self.read(|c| {
            let mut out = BTreeMap::new();
            for id in ids {
                // A damaged body is reported by the integrity check; the card simply has no preview.
                let Ok(Some((doc, _))) = load_doc(c, &s.codec, id) else {
                    continue;
                };
                out.insert(id.clone(), row_preview(&doc));
            }
            Ok(out)
        })
    }

    /// `db_row_get`: the row, its body document and its neighbours in manual order.
    pub fn db_row_get(&self, id: &str) -> Result<RowGet> {
        let s = self.session()?;
        let (db_id, deleted_at, doc, prev, next) = self.read(|c| {
            let (r, db, deleted) = load_row(c, &s.codec, id)?.ok_or(StoreError::NotFound("row"))?;
            let doc = load_doc(c, &s.codec, id)?;
            // Neighbours in manual order through the (database_id, sort_key) index, not a scan of every key.
            let (prev, next) = if deleted.is_some() {
                (None, None)
            } else {
                let prev: Option<String> = c
                    .prepare_cached(
                        "SELECT id FROM db_rows WHERE database_id = ?1 AND deleted_at IS NULL \
                         AND (sort_key < ?2 OR (sort_key = ?2 AND id < ?3)) \
                         ORDER BY sort_key DESC, id DESC LIMIT 1",
                    )?
                    .query_row(params![db, r.sort_key, id], |x| x.get(0))
                    .optional()?;
                let next: Option<String> = c
                    .prepare_cached(
                        "SELECT id FROM db_rows WHERE database_id = ?1 AND deleted_at IS NULL \
                         AND (sort_key > ?2 OR (sort_key = ?2 AND id > ?3)) \
                         ORDER BY sort_key, id LIMIT 1",
                    )?
                    .query_row(params![db, r.sort_key, id], |x| x.get(0))
                    .optional()?;
                (prev, next)
            };
            Ok((db, deleted, doc, prev, next))
        })?;
        let row = match self.rows_dto(&s, &db_id, &[id.to_owned()])?.pop() {
            Some(r) => r,
            None => {
                // A trashed row: stored values only.
                let (r, _, _) = self
                    .read(|c| load_row(c, &s.codec, id))?
                    .ok_or(StoreError::NotFound("row"))?;
                RowDto {
                    id: r.id,
                    rev: r.rev,
                    sort_key: r.sort_key,
                    created_at: r.created_at,
                    updated_at: r.updated_at,
                    values: r.payload.values,
                    has_body: r.has_body,
                    icon: r.payload.icon,
                    sample: None,
                }
            }
        };
        let (doc, doc_rev) = match doc {
            Some((d, r)) => (Some(d), r),
            None => (None, 0),
        };
        Ok(RowGet {
            row,
            doc,
            doc_rev,
            database_id: db_id,
            deleted_at,
            prev_id: prev,
            next_id: next,
        })
    }

    /// `db_rows_update` (≤ 1,000): `null` clears a value; `baseRev` gives optimistic concurrency.
    ///
    /// Secret cells take a new value as `{ t: 'secret', v: { masked: <value> } }` (an unchanged `••••` mask is
    /// ignored, `null` clears): the value goes to the secrets table through [`Self::db_row_secret_set`], never into
    /// the row.
    pub fn db_rows_update(&self, updates: Vec<RowUpdate>) -> Result<Vec<RowDto>> {
        if updates.len() > MAX_BATCH {
            return Err(StoreError::TooLarge("too many rows"));
        }
        let s = self.session()?;
        // Split secret cells off.
        let mut secrets: Vec<(String, String, Option<String>)> = Vec::new();
        let mut updates = updates;
        self.read(|c| {
            let mut props_of: BTreeMap<String, Vec<Property>> = BTreeMap::new();
            for u in &mut updates {
                let Some((_, db, _)) = load_row(c, &s.codec, &u.id)? else {
                    continue;
                };
                if !props_of.contains_key(&db) {
                    props_of.insert(db.clone(), live_properties(c, &s.codec, &db)?);
                }
                let props = &props_of[&db];
                let keys: Vec<String> = u
                    .values
                    .keys()
                    .filter(|k| {
                        props
                            .iter()
                            .any(|p| &p.id == *k && p.kind == PropType::Secret)
                    })
                    .cloned()
                    .collect();
                for k in keys {
                    let v = u.values.remove(&k).flatten();
                    match v {
                        Some(CellValue::Secret { v: Some(m) }) if m.masked.starts_with("••••") =>
                            {}
                        Some(CellValue::Secret { v: Some(m) }) if !m.masked.is_empty() => {
                            secrets.push((u.id.clone(), k, Some(m.masked)));
                        }
                        Some(CellValue::Secret { .. }) | None => {
                            secrets.push((u.id.clone(), k, None))
                        }
                        Some(_) => {
                            return Err(StoreError::invalid_field(
                                "values",
                                "invalid secret value",
                            ));
                        }
                    }
                }
            }
            Ok(())
        })?;
        if secrets.is_empty() {
            return self.rows_update_values(updates);
        }
        updates.retain(|u| !u.values.is_empty());
        let mut out = if updates.is_empty() {
            Vec::new()
        } else {
            self.rows_update_values(updates)?
        };
        for (row, prop, v) in secrets {
            let dto = match v {
                Some(raw) => self.db_row_secret_set(&row, &prop, &SecretString::from(raw))?,
                None => self.db_row_secret_clear(&row, &prop)?,
            };
            out.retain(|r| r.id != dto.id);
            out.push(dto);
        }
        Ok(out)
    }

    /// Clears a `secret` cell (its stored value is deleted).
    pub fn db_row_secret_clear(&self, row_id: &str, property_id: &str) -> Result<RowDto> {
        let s = self.session()?;
        let now = self.now();
        let sess = Arc::clone(&s);
        let (rid, pid) = (row_id.to_owned(), property_id.to_owned());
        let db = self.write(move |tx| {
            let codec = &sess.codec;
            let (r, db, _) = load_row(tx, codec, &rid)?.ok_or(StoreError::NotFound("row"))?;
            let mut pl = r.payload.clone();
            let sid = pl.secrets.remove(&pid);
            let had = pl.values.remove(&pid).is_some();
            if sid.is_none() && !had {
                return Ok(db);
            }
            if let Some(sid) = sid {
                tx.prepare_cached("DELETE FROM secrets WHERE id = ?1")?
                    .execute([sid])?;
            }
            save_row_payload(tx, codec, &rid, r.rev, &pl, now)?;
            bump_edited(tx, &db, false, true, now)?;
            Ok(db)
        })?;
        self.db_edited([&db]);
        self.db_changed_rows(&db, Some(vec![row_id.to_owned()]));
        self.rows_dto(&s, &db, &[row_id.to_owned()])?
            .pop()
            .ok_or(StoreError::NotFound("row"))
    }

    fn rows_update_values(&self, updates: Vec<RowUpdate>) -> Result<Vec<RowDto>> {
        let s = self.session()?;
        let now = self.now();
        let sess = Arc::clone(&s);
        let (by_db, touched, relations_changed, rewritten) = self.write(move |tx| {
            let codec = &sess.codec;
            let mut by_db: BTreeMap<String, Vec<String>> = BTreeMap::new();
            let mut touched = HashSet::new();
            let mut relations_changed = false;
            let mut rewritten: BTreeMap<String, Vec<String>> = BTreeMap::new();
            let mut props_cache: BTreeMap<String, Vec<Property>> = BTreeMap::new();
            for u in updates {
                let (r, db, deleted) =
                    load_row(tx, codec, &u.id)?.ok_or(StoreError::NotFound("row"))?;
                if deleted.is_some() {
                    return Err(StoreError::invalid("the row is in the trash"));
                }
                if let Some(b) = u.base_rev
                    && b != r.rev
                {
                    return Err(StoreError::Conflict { current_rev: r.rev });
                }
                if !props_cache.contains_key(&db) {
                    props_cache.insert(db.clone(), live_properties(tx, codec, &db)?);
                }
                let props = &props_cache[&db];
                let mut p = r.payload.clone();
                let mut rel_changes = Vec::new();
                for (k, v) in u.values {
                    let prop = props
                        .iter()
                        .find(|x| x.id == k)
                        .ok_or_else(|| StoreError::invalid_field("values", "unknown property"))?;
                    if prop.kind.is_read_only() || prop.kind == PropType::Secret {
                        return Err(StoreError::invalid_field(
                            "values",
                            format!("{} is read-only", prop.name),
                        ));
                    }
                    let old_ids = cells::ids(p.values.get(&k));
                    match v.map(|v| cells::validate(prop, v)).transpose()?.flatten() {
                        Some(v) => p.values.insert(k.clone(), v),
                        None => p.values.remove(&k),
                    };
                    if prop.kind == PropType::Relation {
                        rel_changes.push((prop.clone(), old_ids, cells::ids(p.values.get(&k))));
                    }
                }
                save_row_payload(tx, codec, &r.id, r.rev, &p, now)?;
                for (prop, old, new) in rel_changes {
                    relations_changed = true;
                    sync_dual_tracked(
                        tx,
                        codec,
                        &prop,
                        &r.id,
                        &old,
                        &new,
                        now,
                        &mut touched,
                        &mut rewritten,
                    )?;
                }
                touched.insert(db.clone());
                by_db.entry(db).or_default().push(r.id);
            }
            for d in &touched {
                bump_edited(tx, d, false, true, now)?;
            }
            Ok((by_db, touched, relations_changed, rewritten))
        })?;
        // Every database this wrote is bumped once and every row it rewrote is known (the edited rows and the
        // paired rows of two-way relations), so the cached copies are patched row by row in both cases; a
        // categorised transaction no longer decodes all 20k transactions again (3c perf P1-6).
        let mut patch = by_db.clone();
        for (d, ids) in rewritten {
            patch.entry(d).or_default().extend(ids);
        }
        self.patch_cache(&s, &patch);
        // Relation edits also rewrite paired rows (and rollups elsewhere): those need a full re-query.
        self.db_edited(&touched);
        self.notify_dbs_rows(touched, (!relations_changed).then_some(&by_db));
        let mut out = Vec::new();
        for (db, ids) in by_db {
            out.extend(self.rows_dto(&s, &db, &ids)?);
        }
        Ok(out)
    }

    /// `db_rows_delete` (soft; restorable with `db_rows_restore`).
    pub fn db_rows_delete(&self, ids: &[String]) -> Result<()> {
        if ids.len() > MAX_BATCH {
            return Err(StoreError::TooLarge("too many rows"));
        }
        let s = self.session()?;
        let now = self.now();
        let ids_v = ids.to_vec();
        let by_db = self.write(move |tx| {
            let mut by_db: BTreeMap<String, Vec<String>> = BTreeMap::new();
            for id in ids_v {
                let db: Option<String> = rusqlite::OptionalExtension::optional(
                    tx.prepare_cached(
                        "SELECT database_id FROM db_rows WHERE id = ?1 AND deleted_at IS NULL",
                    )?
                    .query_row([&id], |r| r.get(0)),
                )?;
                let Some(db) = db else { continue };
                tx.prepare_cached("UPDATE db_rows SET deleted_at = ?2 WHERE id = ?1")?
                    .execute(params![id, now])?;
                by_db.entry(db).or_default().push(id);
            }
            for d in by_db.keys() {
                bump_edited(tx, d, false, true, now)?;
            }
            Ok(by_db)
        })?;
        self.patch_cache(&s, &by_db);
        let touched: Vec<String> = by_db.into_keys().collect();
        {
            let mut idx = s.search.write();
            let mut links = s.links.write();
            for id in ids {
                idx.remove(id);
                links.remove(id);
            }
        }
        if !touched.is_empty() {
            self.search_drop_snapshot(&s);
        }
        self.db_edited(&touched);
        self.notify_dbs(touched);
        Ok(())
    }

    /// `db_rows_restore`.
    pub fn db_rows_restore(&self, ids: &[String]) -> Result<Vec<RowDto>> {
        if ids.len() > MAX_BATCH {
            return Err(StoreError::TooLarge("too many rows"));
        }
        let s = self.session()?;
        let now = self.now();
        let ids_v = ids.to_vec();
        let by_db: BTreeMap<String, Vec<String>> = self.write(move |tx| {
            let mut by: BTreeMap<String, Vec<String>> = BTreeMap::new();
            for id in ids_v {
                let db: Option<String> = rusqlite::OptionalExtension::optional(
                    tx.prepare_cached(
                        "SELECT database_id FROM db_rows WHERE id = ?1 AND deleted_at IS NOT NULL",
                    )?
                    .query_row([&id], |r| r.get(0)),
                )?;
                let Some(db) = db else { continue };
                tx.prepare_cached("UPDATE db_rows SET deleted_at = NULL WHERE id = ?1")?
                    .execute([&id])?;
                by.entry(db).or_default().push(id);
            }
            for d in by.keys() {
                bump_edited(tx, d, false, true, now)?;
            }
            Ok(by)
        })?;
        self.patch_cache(&s, &by_db);
        self.db_edited(by_db.keys());
        let mut out = Vec::new();
        for (db, ids) in by_db {
            self.db_changed(&db);
            out.extend(self.rows_dto(&s, &db, &ids)?);
        }
        Ok(out)
    }

    /// Trashed rows of a database (newest first).
    pub fn db_rows_trash(&self, database_id: &str) -> Result<Vec<RowDto>> {
        let s = self.session()?;
        self.read(|c| {
            let mut st = c.prepare_cached(&format!(
                "SELECT {ROW_COLS} FROM db_rows r WHERE r.database_id = ?1 AND r.deleted_at IS NOT NULL ORDER BY r.deleted_at DESC"
            ))?;
            let mut q = st.query([database_id])?;
            let mut out = Vec::new();
            while let Some(r) = q.next()? {
                let (r, _, _) = read_row(&s.codec, r)?;
                out.push(RowDto {
                    id: r.id,
                    rev: r.rev,
                    sort_key: r.sort_key,
                    created_at: r.created_at,
                    updated_at: r.updated_at,
                    values: r.payload.values,
                    has_body: r.has_body,
                    icon: r.payload.icon,
                    sample: None,
                });
            }
            Ok(out)
        })
    }

    /// Permanently deletes rows (their bodies and versions go with them; secrets are deleted).
    pub fn db_rows_purge(&self, ids: &[String]) -> Result<()> {
        if ids.len() > MAX_BATCH {
            return Err(StoreError::TooLarge("too many rows"));
        }
        let s = self.session()?;
        let sess = Arc::clone(&s);
        let ids_v = ids.to_vec();
        let touched = self.write(move |tx| {
            let mut touched = HashSet::new();
            for id in ids_v {
                let Some((r, db, _)) = load_row(tx, &sess.codec, &id)? else {
                    continue;
                };
                for sid in r.payload.secrets.values() {
                    tx.prepare_cached("DELETE FROM secrets WHERE id = ?1")?
                        .execute([sid])?;
                }
                tx.prepare_cached("DELETE FROM db_rows WHERE id = ?1")?
                    .execute([&id])?;
                touched.insert(db);
            }
            for d in &touched {
                bump(tx, d, false, true)?;
            }
            Ok(touched)
        })?;
        {
            let mut idx = s.search.write();
            let mut links = s.links.write();
            for id in ids {
                idx.remove(id);
                links.remove(id);
            }
        }
        self.notify_dbs(touched);
        Ok(())
    }

    /// `db_rows_move`: manual reorder (keeping the given order) and, for board drags, the group value in the same
    /// transaction.
    pub fn db_rows_move(
        &self,
        ids: &[String],
        before_id: Option<&str>,
        after_id: Option<&str>,
        group_value: Option<GroupValue>,
    ) -> Result<Vec<RowDto>> {
        if ids.is_empty() || ids.len() > MAX_BATCH {
            return Err(StoreError::invalid_field("ids", "invalid number of rows"));
        }
        let s = self.session()?;
        let now = self.now();
        let sess = Arc::clone(&s);
        let (ids_v, before, after) = (
            ids.to_vec(),
            before_id.map(str::to_owned),
            after_id.map(str::to_owned),
        );
        let (db, touched, linked) = self.write(move |tx| {
            let codec = &sess.codec;
            let (_, db, _) = load_row(tx, codec, &ids_v[0])?.ok_or(StoreError::NotFound("row"))?;
            let moving: HashSet<&str> = ids_v.iter().map(String::as_str).collect();
            let keys: Vec<(String, String)> = row_keys(tx, &db)?
                .into_iter()
                .filter(|(id, _)| !moving.contains(id.as_str()))
                .collect();
            let (lo, hi) = if let Some(a) = &after {
                let i = keys.iter().position(|(id, _)| id == a).ok_or_else(|| {
                    StoreError::invalid_field("afterId", "not a row of this database")
                })?;
                (
                    Some(keys[i].1.clone()),
                    keys.get(i + 1).map(|k| k.1.clone()),
                )
            } else if let Some(b) = &before {
                let i = keys.iter().position(|(id, _)| id == b).ok_or_else(|| {
                    StoreError::invalid_field("beforeId", "not a row of this database")
                })?;
                (
                    i.checked_sub(1).map(|j| keys[j].1.clone()),
                    Some(keys[i].1.clone()),
                )
            } else {
                (keys.last().map(|k| k.1.clone()), None)
            };
            let new_keys =
                n_keys_between(lo.as_deref(), hi.as_deref(), ids_v.len()).or_else(|_| {
                    n_keys_between(keys.last().map(|k| k.1.as_str()), None, ids_v.len())
                })?;
            let props = live_properties(tx, codec, &db)?;
            let mut touched = HashSet::from([db.clone()]);
            let gv = match &group_value {
                Some(g) => {
                    let p = props.iter().find(|p| p.id == g.prop).ok_or_else(|| {
                        StoreError::invalid_field("groupValue", "unknown property")
                    })?;
                    if p.kind.is_read_only() {
                        return Err(StoreError::invalid_field(
                            "groupValue",
                            "read-only property",
                        ));
                    }
                    Some((p.clone(), cells::validate(p, g.value.clone())?))
                }
                None => None,
            };
            for (id, key) in ids_v.iter().zip(new_keys) {
                let (r, rdb, _) = load_row(tx, codec, id)?.ok_or(StoreError::NotFound("row"))?;
                if rdb != db {
                    return Err(StoreError::invalid_field(
                        "ids",
                        "rows of several databases",
                    ));
                }
                tx.prepare_cached("UPDATE db_rows SET sort_key = ?2 WHERE id = ?1")?
                    .execute(params![id, key])?;
                if let Some((p, v)) = &gv {
                    let mut pl = r.payload.clone();
                    let old = cells::ids(pl.values.get(&p.id));
                    match v {
                        Some(v) => pl.values.insert(p.id.clone(), v.clone()),
                        None => pl.values.remove(&p.id),
                    };
                    save_row_payload(tx, codec, id, r.rev, &pl, now)?;
                    if p.kind == PropType::Relation {
                        let new = cells::ids(pl.values.get(&p.id));
                        sync_dual(tx, codec, p, id, &old, &new, now, &mut touched)?;
                    }
                }
            }
            for d in &touched {
                bump_edited(tx, d, false, true, now)?;
            }
            let linked = gv
                .as_ref()
                .is_some_and(|(p, _)| p.kind == PropType::Relation);
            Ok((db, touched, linked))
        })?;
        if !linked {
            self.patch_cache(&s, &BTreeMap::from([(db.clone(), ids.to_vec())]));
        }
        self.db_edited(&touched);
        self.notify_dbs(touched);
        self.rows_dto(&s, &db, ids)
    }

    /// `db_rows_duplicate`: copies rows (and their bodies) right after each original. Unique ids are re-issued and
    /// secrets are not copied.
    pub fn db_rows_duplicate(&self, ids: &[String]) -> Result<Vec<RowDto>> {
        if ids.len() > MAX_BATCH {
            return Err(StoreError::TooLarge("too many rows"));
        }
        let s = self.session()?;
        let now = self.now();
        let sess = Arc::clone(&s);
        let ids_v = ids.to_vec();
        let (by_db, touched) = self.write(move |tx| {
            let codec = &sess.codec;
            let mut by: BTreeMap<String, Vec<String>> = BTreeMap::new();
            let mut touched = HashSet::new();
            // Properties are decoded once per database and each copy's key comes from two index seeks, so a batch
            // costs O(batch · log N) instead of re-reading every key of the database per copy.
            let mut props_of: HashMap<String, Vec<Property>> = HashMap::new();
            for id in ids_v {
                let Some((r, db, None)) = load_row(tx, codec, &id)? else {
                    continue;
                };
                if !props_of.contains_key(&db) {
                    props_of.insert(db.clone(), live_properties(tx, codec, &db)?);
                }
                let props = props_of.get(&db).cloned().unwrap_or_default();
                let key = key_right_after(tx, &db, &r.sort_key, &id)?;
                let mut values = r.payload.values.clone();
                values.retain(|k, _| {
                    props.iter().any(|p| {
                        &p.id == k && !matches!(p.kind, PropType::UniqueId | PropType::Secret)
                    })
                });
                let doc = load_doc(tx, codec, &id)?
                    .map(|(mut d, _)| {
                        crate::doc::schema::regenerate_ids(&mut d)?;
                        Ok::<_, StoreError>(d)
                    })
                    .transpose()?;
                let new = create_row_tx(
                    tx,
                    codec,
                    &db,
                    &props,
                    NewRow {
                        values,
                        icon: r.payload.icon.clone(),
                        doc,
                        tags: r.payload.tags.clone(),
                    },
                    &key,
                    now,
                    &mut touched,
                )?;
                by.entry(db).or_default().push(new);
            }
            for d in &touched {
                bump_edited(tx, d, false, true, now)?;
            }
            Ok((by, touched))
        })?;
        // The copies join the cached databases row by row (a database copied into is bumped once); databases
        // whose rows a two-way relation rewrote reload on demand.
        self.patch_cache(&s, &by_db);
        self.db_edited(&touched);
        self.notify_dbs(touched);
        let mut out = Vec::new();
        for (db, ids) in by_db {
            out.extend(self.rows_dto(&s, &db, &ids)?);
        }
        Ok(out)
    }

    /// Stores the value of a `secret` cell (write-only; the row keeps `••••` plus the last 4 characters).
    pub fn db_row_secret_set(
        &self,
        row_id: &str,
        property_id: &str,
        value: &SecretString,
    ) -> Result<RowDto> {
        use emp_crypto::ExposeSecret;
        let s = self.session()?;
        let (row, db) = self
            .read(|c| load_row(c, &s.codec, row_id))?
            .map(|(r, db, _)| (r, db))
            .ok_or(StoreError::NotFound("row"))?;
        let props = self.read(|c| live_properties(c, &s.codec, &db))?;
        let p = props
            .iter()
            .find(|p| p.id == property_id && p.kind == PropType::Secret)
            .ok_or_else(|| StoreError::invalid_field("propertyId", "not a secret property"))?;
        let raw = value.expose_secret();
        if raw.is_empty() || raw.len() > 16 * 1024 {
            return Err(StoreError::invalid_field("value", "invalid secret length"));
        }
        let chars: Vec<char> = raw.chars().collect();
        let last4: String = chars[chars.len().saturating_sub(4)..].iter().collect();
        let info = self.secret_put_json(
            row.payload.secrets.get(property_id).map(String::as_str),
            ROW_SECRET_PROVIDER,
            &format!("row:{row_id}:{property_id}"),
            SecretKind::Field,
            Value::String(raw.to_owned()),
            Vec::new(),
            Some(last4.clone()),
        )?;
        let now = self.now();
        let sess = Arc::clone(&s);
        let (rid, pid, db2) = (row_id.to_owned(), p.id.clone(), db.clone());
        self.write(move |tx| {
            let codec = &sess.codec;
            let (r, _, _) = load_row(tx, codec, &rid)?.ok_or(StoreError::NotFound("row"))?;
            let mut pl = r.payload.clone();
            pl.secrets.insert(pid.clone(), info.id.clone());
            pl.values.insert(
                pid,
                CellValue::Secret {
                    v: Some(SecretMask {
                        masked: format!("••••{last4}"),
                    }),
                },
            );
            save_row_payload(tx, codec, &rid, r.rev, &pl, now)?;
            bump_edited(tx, &db2, false, true, now)
        })?;
        self.db_edited([&db]);
        self.db_changed_rows(&db, Some(vec![row_id.to_owned()]));
        self.rows_dto(&s, &db, &[row_id.to_owned()])?
            .pop()
            .ok_or(StoreError::NotFound("row"))
    }

    /// `row_secret_reveal` (reauth): the only command that returns a secret value. Logged as `secret_reveal`.
    pub fn row_secret_reveal(&self, row_id: &str, property_id: &str) -> Result<SecretString> {
        self.require_reauth()?;
        let s = self.session()?;
        let (row, _, _) = self
            .read(|c| load_row(c, &s.codec, row_id))?
            .ok_or(StoreError::NotFound("row"))?;
        let sid = row
            .payload
            .secrets
            .get(property_id)
            .ok_or(StoreError::NotFound("secret"))?;
        let v = self.secret_value(sid)?;
        self.log_security_event(SecurityEvent::SecretReveal)?;
        Ok(v)
    }

    fn query_spec(
        &self,
        s: &Arc<Session>,
        req_db: &str,
        view_id: Option<&str>,
        over: Option<&crate::query::model::QueryOverride>,
    ) -> Result<(QuerySpec, Value)> {
        let view = match view_id {
            Some(v) => Some(self.read(|c| load_view(c, &s.codec, req_db, v))?),
            None => None,
        };
        let mut spec = QuerySpec {
            filter: view.as_ref().and_then(|v| v.filter.clone()),
            sorts: view.as_ref().map(|v| v.sorts.clone()).unwrap_or_default(),
            group_by: view.as_ref().and_then(|v| v.group_by.clone()),
            search: None,
            aggs: view
                .as_ref()
                .map(|v| v.footer_aggs.clone())
                .unwrap_or_default(),
        };
        if let Some(o) = over {
            if let Some(f) = &o.filter {
                spec.filter = Some(f.clone());
            }
            if let Some(so) = &o.sorts {
                spec.sorts.clone_from(so);
            }
            if let Some(g) = &o.group_by {
                spec.group_by.clone_from(g);
            }
            if let Some(q) = &o.search {
                if q.chars().count() > 512 {
                    return Err(StoreError::TooLarge("search"));
                }
                spec.search = Some(q.clone()).filter(|q| !q.trim().is_empty());
            }
        }
        Ok((spec, serde_json::to_value(&view)?))
    }

    /// `db_query`.
    pub fn db_query(&self, req: QueryRequest) -> Result<QueryResponse> {
        if req.window.limit > MAX_WINDOW {
            return Err(StoreError::invalid_field(
                "window",
                "query windows are limited to 500 rows",
            ));
        }
        self.query_inner(req, false)
    }

    /// Every matching row of a view (or of the whole database in manual order) in one pass: Rust callers that need
    /// a whole database (finance ledgers, life apps, exports) use this instead of paging `db_query`.
    pub fn db_query_all(&self, database_id: &str, view_id: Option<&str>) -> Result<Vec<RowDto>> {
        match self.query_inner(QueryRequest::new(database_id, view_id, MAX_WINDOW), true)? {
            QueryResponse::Rows(r) => Ok(r.rows),
            QueryResponse::NotModified { .. } => Ok(Vec::new()),
        }
    }

    /// Decodes the databases `database_ids` into the session cache, in order, so that snapshots taken next find
    /// them decoded (each is skipped when already cached). For a reader that would otherwise wait for a large
    /// database another thread is decoding: it decodes the smaller ones that database's world also needs
    /// meanwhile, instead of the other thread decoding them one after another once it is done (fix round 2C:
    /// Money's cold ledger build). A database that cannot be read is left to the snapshot that needs it.
    pub fn db_rows_warm(&self, database_ids: &[&str]) -> Result<()> {
        let s = self.session()?;
        self.read(|c| warm_dbs(c, &s, database_ids))
    }

    /// Every row of a database in manual order (what [`Self::db_query_all`] returns without a view) and the mark
    /// of the decoded rows they came from, for callers that keep their own copy and later ask
    /// [`Self::db_rows_delta`] what changed (finance ledgers: 3c perf P1-6).
    pub fn db_rows_snapshot(&self, database_id: &str) -> Result<(Vec<RowDto>, RowsMark)> {
        let s = self.session()?;
        let ctx = self.date_ctx()?;
        let world = self.read(|c| load_world_cached(c, &s, database_id))?;
        let ord = world
            .ord(database_id)
            .ok_or(StoreError::NotFound("database"))?;
        let data = Arc::clone(&world.dbs()[ord]);
        let rows = row_dtos(&world, ord, ctx)?;
        Ok((rows, RowsMark(data)))
    }

    /// The rows of a database that changed since `prev` (a mark from [`Self::db_rows_snapshot`] or an earlier
    /// delta): new and changed rows with their values, and the ids of rows that are gone. Cached databases are
    /// patched row by row after writes, so unchanged rows keep their identity and finding the changed ones costs
    /// one pointer comparison per row. `None` when the caller should take a fresh snapshot instead: properties
    /// changed, the database has formulas or rollups (derived values can move without their row changing), or
    /// most rows changed.
    pub fn db_rows_delta(
        &self,
        database_id: &str,
        prev: &RowsMark,
    ) -> Result<Option<(RowsDelta, RowsMark)>> {
        let s = self.session()?;
        let ctx = self.date_ctx()?;
        let world = self.read(|c| load_world_cached(c, &s, database_id))?;
        let ord = world
            .ord(database_id)
            .ok_or(StoreError::NotFound("database"))?;
        let data = Arc::clone(&world.dbs()[ord]);
        let old = &prev.0;
        if Arc::ptr_eq(&data, old) {
            return Ok(Some((RowsDelta::default(), RowsMark(data))));
        }
        if data.id != old.id
            || data.schema_rev != old.schema_rev
            || data.props != old.props
            || data
                .props
                .iter()
                .any(|p| matches!(p.kind, PropType::Formula | PropType::Rollup))
        {
            return Ok(None);
        }
        let before: HashSet<*const crate::query::compute::RowRec> =
            old.rows.iter().map(Arc::as_ptr).collect();
        let changed: Vec<usize> = data
            .rows
            .iter()
            .enumerate()
            .filter(|(_, r)| !before.contains(&Arc::as_ptr(r)))
            .map(|(i, _)| i)
            .collect();
        if changed.len() * 4 > data.rows.len().max(64) {
            return Ok(None);
        }
        let added = changed
            .iter()
            .filter(|&&i| old.row_index(&data.rows[i].id).is_none())
            .count();
        let removed = if old.rows.len() + added == data.rows.len() {
            Vec::new()
        } else {
            old.rows
                .iter()
                .filter(|r| data.row_index(&r.id).is_none())
                .map(|r| r.id.clone())
                .collect()
        };
        let ev = Evaluator::new(&world, ctx);
        let upserted = changed
            .into_iter()
            .filter_map(|i| ev.row_dto(ord, i, None))
            .collect();
        Ok(Some((RowsDelta { upserted, removed }, RowsMark(data))))
    }

    fn query_inner(&self, req: QueryRequest, all: bool) -> Result<QueryResponse> {
        let started = Instant::now();
        let s = self.session()?;
        let ctx = self.date_ctx()?;
        let (spec, view_json) = self.query_spec(
            &s,
            &req.database_id,
            req.view_id.as_deref(),
            req.override_.as_ref(),
        )?;
        let props = self.read(|c| live_properties(c, &s.codec, &req.database_id))?;
        if let Some(f) = &spec.filter {
            filter::validate(f, &props)?;
        }
        // Fingerprint of everything the result depends on.
        let revs = self.read(|c| rev_inputs(c, &s.codec, &req.database_id))?;
        let uses_now = props.iter().any(|p| {
            p.kind == PropType::Formula
                && (p.formula().contains("now(") || p.formula().contains("today("))
        });
        let clock = if uses_now {
            (ctx.now_ms / 60_000).to_string()
        } else {
            ctx.today().to_string()
        };
        // The window-independent part keys the cached result (filter / sort / groups / aggregates).
        let result_print = serde_json::to_vec(&serde_json::json!({
            "db": req.database_id, "revs": revs, "view": view_json, "override": req.override_,
            "clock": clock, "tz": ctx.tz.name(), "ws": ctx.week_start,
        }))?;
        let fingerprint = serde_json::to_vec(&serde_json::json!({
            "revs": revs, "view": view_json, "override": req.override_, "window": req.window,
            "group": req.group, "props": req.props, "clock": clock, "tz": ctx.tz.name(), "ws": ctx.week_start,
        }))?;
        let query_rev = format!("{:016x}", fnv64(&[&fingerprint]));
        if !all && req.known_query_rev.as_deref() == Some(query_rev.as_str()) {
            return Ok(QueryResponse::NotModified {
                req_id: req.req_id,
                not_modified: true,
            });
        }
        let world = self.read(|c| load_world_cached(c, &s, &req.database_id))?;
        let ord = world
            .ord(&req.database_id)
            .ok_or(StoreError::NotFound("database"))?;
        let ev = Evaluator::new(&world, ctx);
        let result_key = fnv64(&[&result_print]);
        let cached = match cached_query(&s, result_key, &world) {
            Some(c) => c,
            None => {
                let out = engine::run(&ev, ord, &spec);
                let groups = out
                    .groups
                    .as_ref()
                    .map(|g| engine::group_dtos(&ev, ord, g, &spec.aggs));
                let c = Arc::new(QueryCached { out, groups });
                store_query(&s, result_key, &world, &c);
                c
            }
        };
        let out = &cached.out;
        let rows: &[usize] = match (&req.group, &out.groups) {
            (Some(g), Some(groups)) => groups
                .iter()
                .find(|x| &x.key == g)
                .map_or(&[][..], |x| x.rows.as_slice()),
            _ => out.rows.as_slice(),
        };
        let total = rows.len();
        let take = if all { usize::MAX } else { req.window.limit };
        let window: Vec<RowDto> = rows
            .iter()
            .skip(req.window.offset)
            .take(take)
            .filter_map(|&r| ev.row_dto(ord, r, req.props.as_deref()))
            .collect();
        Ok(QueryResponse::Rows(QueryResult {
            req_id: req.req_id,
            query_rev,
            total,
            rows: window,
            groups: cached.groups.clone(),
            aggs: out.aggs.clone(),
            took_ms: u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX),
        }))
    }

    /// `db_query_range`: rows of a view whose `date_prop` overlaps `[from, to]` (calendar months).
    pub fn db_query_range(
        &self,
        database_id: &str,
        view_id: &str,
        date_prop: &str,
        from: &str,
        to: &str,
    ) -> Result<Vec<RowDto>> {
        let s = self.session()?;
        let ctx = self.date_ctx()?;
        let (mut spec, _) = self.query_spec(&s, database_id, Some(view_id), None)?;
        let range = Filter::cond(
            date_prop,
            FilterOp::Between,
            Some(serde_json::json!([from, to])),
        );
        spec.filter = Some(match spec.filter.take() {
            Some(f) => Filter::And {
                and: vec![f, range],
            },
            None => range,
        });
        spec.group_by = None;
        let world = self.read(|c| load_world_cached(c, &s, database_id))?;
        let ord = world
            .ord(database_id)
            .ok_or(StoreError::NotFound("database"))?;
        if world.at(ord).prop(date_prop).is_none() {
            return Err(StoreError::invalid_field("dateProp", "unknown property"));
        }
        let ev = Evaluator::new(&world, ctx);
        let out = engine::run(&ev, ord, &spec);
        Ok(out
            .rows
            .iter()
            .take(MAX_RANGE_ROWS)
            .filter_map(|&r| ev.row_dto(ord, r, None))
            .collect())
    }

    /// `db_chart_data`.
    pub fn db_chart_data(
        &self,
        database_id: &str,
        view_id: Option<&str>,
        filter_: Option<Filter>,
        spec: &ChartSpec,
        max_points: Option<usize>,
    ) -> Result<ChartData> {
        let s = self.session()?;
        let ctx = self.date_ctx()?;
        let over = crate::query::model::QueryOverride {
            filter: filter_,
            ..Default::default()
        };
        let (mut qs, _) = self.query_spec(&s, database_id, view_id, Some(&over))?;
        qs.group_by = None;
        qs.aggs.clear();
        let world = self.read(|c| load_world_cached(c, &s, database_id))?;
        let ord = world
            .ord(database_id)
            .ok_or(StoreError::NotFound("database"))?;
        if let Some(f) = &qs.filter {
            filter::validate(f, &world.at(ord).props)?;
        }
        let ev = Evaluator::new(&world, ctx);
        let out = engine::run(&ev, ord, &qs);
        Ok(chart_data(
            &ev,
            ord,
            &out.rows,
            spec,
            max_points.unwrap_or(DEFAULT_MAX_POINTS),
        ))
    }

    /// Bulk insert used by importers and life apps: rows of already-validated values, appended in order, in one
    /// transaction. Returns the new ids.
    pub fn db_rows_insert_bulk(
        &self,
        database_id: &str,
        rows: Vec<BTreeMap<String, CellValue>>,
        tags: Option<Vec<String>>,
    ) -> Result<Vec<String>> {
        let s = self.session()?;
        let now = self.now();
        let sess = Arc::clone(&s);
        let db = database_id.to_owned();
        // Imported transactions (not tagged sample data) count as "Add a transaction" for Getting Started.
        let user_rows = tags.is_none() && !rows.is_empty();
        let (ids, touched, is_txn) = self.write(move |tx| {
            let codec = &sess.codec;
            let is_txn = load_db(tx, codec, &db)?
                .payload
                .roles
                .contains_key("txn.amount");
            let props = live_properties(tx, codec, &db)?;
            if count_rows(tx, &db)? + rows.len() > MAX_ROWS {
                return Err(StoreError::TooLarge("rows"));
            }
            let last = last_row_key(tx, &db)?;
            let keys = n_keys_between(last.as_deref(), None, rows.len())?;
            let mut touched = HashSet::new();
            let mut ids = Vec::with_capacity(rows.len());
            for (values, key) in rows.into_iter().zip(keys) {
                let values = checked_values(&props, values)?;
                ids.push(create_row_tx(
                    tx,
                    codec,
                    &db,
                    &props,
                    NewRow {
                        values,
                        icon: None,
                        doc: None,
                        tags: tags.clone(),
                    },
                    &key,
                    now,
                    &mut touched,
                )?);
            }
            for d in &touched {
                bump_edited(tx, d, false, true, now)?;
            }
            Ok((ids, touched, is_txn))
        })?;
        // New rows join the cached copy of the database instead of every row being decoded again.
        self.patch_cache(&s, &BTreeMap::from([(database_id.to_owned(), ids.clone())]));
        // Imported rows are found at once, not after the next launch (power-docs-data#2). Best effort, like the cache:
        // the rows are saved either way.
        for chunk in ids.chunks(1_000) {
            let _ = self.db_index_rows_of(database_id, chunk);
        }
        self.db_edited(&touched);
        self.notify_dbs(touched);
        if is_txn && user_rows {
            self.tour_tick_quiet("add_transaction");
        }
        Ok(ids)
    }

    /// Writes a life-app `computed` cell (Rust jobs only; the IPC layer never exposes this).
    pub fn db_row_set_computed(
        &self,
        row_id: &str,
        property_id: &str,
        value: CellValue,
    ) -> Result<()> {
        if !matches!(value, CellValue::Computed { .. }) {
            return Err(StoreError::invalid_field("value", "computed cells only"));
        }
        let s = self.session()?;
        let now = self.now();
        let sess = Arc::clone(&s);
        let (rid, pid) = (row_id.to_owned(), property_id.to_owned());
        let db = self.write(move |tx| {
            let codec = &sess.codec;
            let (r, db, _) = load_row(tx, codec, &rid)?.ok_or(StoreError::NotFound("row"))?;
            let props = live_properties(tx, codec, &db)?;
            if !props
                .iter()
                .any(|p| p.id == pid && p.kind == PropType::Computed)
            {
                return Err(StoreError::invalid_field(
                    "propertyId",
                    "not a computed property",
                ));
            }
            let mut pl = r.payload.clone();
            pl.values.insert(pid, value);
            save_row_payload(tx, codec, &rid, r.rev, &pl, now)?;
            bump(tx, &db, false, true)?;
            Ok(db)
        })?;
        self.db_changed_rows(&db, Some(vec![row_id.to_owned()]));
        Ok(())
    }

    /// Title of the database page and every live row title (pickers, exports).
    pub fn db_row_titles(&self, database_id: &str) -> Result<Vec<(String, String)>> {
        let s = self.session()?;
        let world = self.read(|c| load_world_cached(c, &s, database_id))?;
        let d = world
            .db(database_id)
            .ok_or(StoreError::NotFound("database"))?;
        let _ = self.read(|c| page_info(c, &s.codec, database_id))?;
        Ok((0..d.rows.len())
            .map(|i| (d.rows[i].id.clone(), d.row_title(i)))
            .collect())
    }
}

#[cfg(test)]
mod load_rows_tests {
    use super::*;
    use emp_crypto::{Dek, VaultId, VaultKeys};

    fn conn() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(
            "CREATE TABLE db_rows (id TEXT PRIMARY KEY, database_id TEXT NOT NULL, sort_key TEXT NOT NULL, \
             created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER, \
             rev INTEGER NOT NULL DEFAULT 0, enc INTEGER NOT NULL, payload BLOB NOT NULL) STRICT; \
             CREATE INDEX db_rows_db ON db_rows(database_id, sort_key) WHERE deleted_at IS NULL; \
             CREATE TABLE page_docs (owner_id TEXT PRIMARY KEY, owner_kind TEXT NOT NULL, \
             rev INTEGER NOT NULL, updated_at INTEGER NOT NULL, enc INTEGER NOT NULL, payload BLOB NOT NULL) STRICT;",
        )
        .unwrap();
        c
    }

    /// Rows come back in manual order (sort key, then id) however many there are (decoded on this thread, or on
    /// several while SQLite reads on) and in whatever order they were written: here ids fall as rowids rise, and
    /// runs of rows share a sort key, one across the first 2,000 rows and others across the 500-row batches.
    #[test]
    fn rows_load_in_manual_order_with_shared_sort_keys_ordered_by_id() {
        let keys = Arc::new(
            VaultKeys::derive(&Dek::generate(1).unwrap(), &VaultId::generate().unwrap()).unwrap(),
        );
        for encrypt in [false, true] {
            let codec = Codec::new(Arc::clone(&keys), encrypt);
            for n in [10usize, 2_000, 2_001, 2_600] {
                let c = conn();
                let mut expected = Vec::new();
                for i in 0..n {
                    let id = format!("r{:05}", n - i);
                    let key = format!("k{:05}", i / 7 * 7);
                    let p = RowPayload {
                        v: 1,
                        values: BTreeMap::from([("t".to_owned(), CellValue::text(&id))]),
                        ..RowPayload::default()
                    };
                    let e = codec.encode(&row_loc(&id, 1), &p).unwrap();
                    c.execute(
                        "INSERT INTO db_rows (id, database_id, sort_key, created_at, updated_at, rev, enc, payload) \
                         VALUES (?1, 'db', ?2, 0, 0, 1, ?3, ?4)",
                        params![id, key, e.enc, e.payload],
                    )
                    .unwrap();
                    expected.push((key, id));
                }
                expected.sort();
                let got: Vec<(String, String)> = load_rows(&c, &codec, "db")
                    .unwrap()
                    .into_iter()
                    .map(|r| {
                        assert_eq!(
                            r.payload.values.get("t"),
                            Some(&CellValue::text(&r.id)),
                            "each row keeps its own payload"
                        );
                        (r.sort_key, r.id)
                    })
                    .collect();
                assert_eq!(got, expected, "{n} rows, encrypted: {encrypt}");
            }
        }
    }
}
