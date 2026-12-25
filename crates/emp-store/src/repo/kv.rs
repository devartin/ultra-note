//! Key-value store (SPEC §10.2 `kv`): UI state (`ui.*`) and caches (`market.*`, `fx.rates`, `net.log`, ...).
//!
//! Keys of every namespace other than `ui.*` are stored as `hex(HMAC(k_blind, key))[..32]`, so cache keys such as
//! tickers or remote ids are not visible on disk. Values are `{v:1, value}` payloads through the codec. Entries may
//! carry `expires_at`; expired entries read as absent and are purged by maintenance.

use std::collections::BTreeMap;
use std::sync::Arc;

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::codec::{Codec, RecordLoc};
use crate::vault::Session;
use crate::{Result, Store, StoreError};

/// Maximum serialized value size.
pub const MAX_VALUE_BYTES: usize = 1024 * 1024;
/// Maximum key length.
pub const MAX_KEY_LEN: usize = 512;

#[derive(Serialize, Deserialize)]
struct KvPayload {
    v: u32,
    value: Value,
}

/// `true` for namespaces the webview may use through `kv_*` IPC commands.
#[must_use]
pub fn is_ui_namespace(ns: &str) -> bool {
    ns.strip_prefix("ui.").is_some_and(|r| !r.is_empty()) && valid_ns(ns)
}

fn valid_ns(ns: &str) -> bool {
    !ns.is_empty()
        && ns.len() <= 64
        && ns
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

fn stored_key(session: &Session, ns: &str, key: &str) -> Result<String> {
    if key.is_empty() || key.len() > MAX_KEY_LEN {
        return Err(StoreError::invalid_field("key", "invalid key length"));
    }
    if !valid_ns(ns) {
        return Err(StoreError::invalid_field("ns", "invalid namespace"));
    }
    if ns.starts_with("ui.") {
        Ok(key.to_owned())
    } else {
        let full = session
            .keys()
            .blind_index(&format!("kv:{ns}"), key.as_bytes())?;
        Ok(full.chars().take(32).collect())
    }
}

/// Namespaces filed under one fixed key, with a check that tells their entries apart by shape.
type FixedKey = (&'static str, &'static str, fn(&Value) -> bool);
const FIXED_KEYS: &[FixedKey] = &[
    ("app.prefs", "openExternalHosts", |v| v.is_array()),
    ("emp.tour", "gettingStarted", |v| v.is_object()),
    // Lists are objects with symbols; provider settings hold the state of keys that are gone.
    ("market.config", "watchlists", |v| {
        v.as_array()
            .is_some_and(|l| l.iter().all(|w| w.get("symbols").is_some()))
    }),
    ("snapshots", "folder", |v| v.is_string()),
    ("snapshots", "earlier", |v| v.is_array()),
];
/// Namespaces filed under the id of an installed app.
const PER_APP: &[(&str, &str)] = &[
    ("fin.rules", "money-hq"),
    ("fin.budget", "money-hq"),
    ("fin.networth", "money-hq"),
];

/// Calendars imported from files: an `index` (one entry per calendar, with how many chunks and events it has) and the
/// events in chunks named `events:<calendar id>:<n>`.
const CALENDAR_FILES: &str = "cal.ics";

/// Which entry of [`CALENDAR_FILES`] is which, from `(stored name, value)` in the order they were written. Chunks are
/// written calendar by calendar and the index remembers the counts, so they are only matched when every count agrees.
fn calendar_files<'a>(entries: &[(&'a str, Value)]) -> Vec<(&'a str, String)> {
    let is_index = |v: &Value| {
        v.as_array()
            .is_some_and(|l| !l.is_empty() && l.iter().all(|c| c.get("chunks").is_some()))
    };
    let mut indexes = entries.iter().filter(|(_, v)| is_index(v));
    let (Some((index_name, index)), None) = (indexes.next(), indexes.next()) else {
        return Vec::new();
    };
    let mut out = vec![(*index_name, "index".to_owned())];
    let mut chunks = entries.iter().filter(|(_, v)| !is_index(v));
    let count = |c: &Value, field: &str| c.get(field).and_then(Value::as_u64).unwrap_or(0);
    for c in index.as_array().into_iter().flatten() {
        let Some(id) = c.get("id").and_then(Value::as_str) else {
            return Vec::new();
        };
        let mut events = 0;
        for n in 0..count(c, "chunks") {
            let Some((name, v)) = chunks.next() else {
                return Vec::new();
            };
            events += v.as_array().map_or(0, Vec::len) as u64;
            out.push((name, format!("events:{id}:{n}")));
        }
        if events != count(c, "events") {
            return Vec::new();
        }
    }
    out
}

/// After the vault got a new key ([`Store::recover_device_key`]): the names of internal entries were made with the old
/// one and cannot be read back, only recognised by what they hold. An entry with one possible meaning is filed again:
/// the fixed keys above, what belongs to an app that is installed exactly once, and the calendars imported from files
/// ([`calendar_files`]). The others (price and calendar caches, the search index, undo logs) go: they would never be
/// found again.
pub(crate) fn rekey(tx: &Connection, codec: &Codec) -> Result<()> {
    let name = |ns: &str, key: &str| -> Result<String> {
        let full = codec
            .keys()
            .blind_index(&format!("kv:{ns}"), key.as_bytes())?;
        Ok(full.chars().take(32).collect())
    };
    let mut st = tx.prepare(
        "SELECT ns, key, enc, payload FROM kv WHERE ns NOT LIKE 'ui.%' ORDER BY updated_at, rowid",
    )?;
    let rows: Vec<(String, String, i64, Vec<u8>)> = st
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?
        .collect::<rusqlite::Result<_>>()?;
    drop(st);
    let mut found: BTreeMap<(String, String), Vec<String>> = BTreeMap::new();
    for (ns, stored, enc, payload) in &rows {
        let Ok(p) = codec.decode::<KvPayload>(&RecordLoc::kv(ns, stored)?, *enc, payload) else {
            continue;
        };
        if let Some((_, key, _)) = FIXED_KEYS
            .iter()
            .find(|(n, _, fits)| n == ns && fits(&p.value))
        {
            found
                .entry((ns.clone(), (*key).to_owned()))
                .or_default()
                .push(stored.clone());
        } else if let Some((_, app)) = PER_APP.iter().find(|(n, _)| n == ns) {
            let mut st = tx.prepare("SELECT id FROM lifeapp_instances WHERE app_id = ?1")?;
            let ids: Vec<String> = st
                .query_map([app], |r| r.get(0))?
                .collect::<rusqlite::Result<_>>()?;
            if let [id] = ids.as_slice() {
                found
                    .entry((ns.clone(), id.clone()))
                    .or_default()
                    .push(stored.clone());
            }
        }
    }
    let calendars: Vec<(&str, Value)> = rows
        .iter()
        .filter(|(ns, ..)| ns == CALENDAR_FILES)
        .filter_map(|(ns, stored, enc, payload)| {
            let loc = RecordLoc::kv(ns, stored).ok()?;
            let p = codec.decode::<KvPayload>(&loc, *enc, payload).ok()?;
            Some((stored.as_str(), p.value))
        })
        .collect();
    for (stored, key) in calendar_files(&calendars) {
        found.insert((CALENDAR_FILES.to_owned(), key), vec![stored.to_owned()]);
    }
    let mut keep: Vec<(String, String)> = Vec::new();
    for ((ns, key), stored) in found {
        if let [old] = stored.as_slice() {
            let new = name(&ns, &key)?;
            tx.execute(
                "UPDATE kv SET key = ?3 WHERE ns = ?1 AND key = ?2",
                params![ns, old, new],
            )?;
            keep.push((ns, new));
        }
    }
    for (ns, stored, ..) in &rows {
        if !keep.iter().any(|(n, k)| n == ns && k == stored) {
            tx.execute(
                "DELETE FROM kv WHERE ns = ?1 AND key = ?2",
                params![ns, stored],
            )?;
        }
    }
    Ok(())
}

fn get_value(store: &Store, session: &Session, ns: &str, key: &str) -> Result<Option<Value>> {
    let sk = stored_key(session, ns, key)?;
    let now = store.now();
    let row: Option<(i64, Vec<u8>, Option<i64>)> = store.read(|c| {
        Ok(
            c.prepare_cached("SELECT enc, payload, expires_at FROM kv WHERE ns = ?1 AND key = ?2")?
                .query_row(params![ns, sk], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
                .optional()?,
        )
    })?;
    match row {
        Some((_, _, Some(exp))) if exp <= now => Ok(None),
        Some((enc, payload, _)) => {
            let p: KvPayload = session
                .codec
                .decode(&RecordLoc::kv(ns, &sk)?, enc, &payload)?;
            Ok(Some(p.value))
        }
        None => Ok(None),
    }
}

fn set_value(
    store: &Store,
    session: &Session,
    ns: &str,
    key: &str,
    value: Value,
    expires_at: Option<i64>,
) -> Result<()> {
    let sk = stored_key(session, ns, key)?;
    let payload = KvPayload { v: 1, value };
    if serde_json::to_vec(&payload)?.len() > MAX_VALUE_BYTES {
        return Err(StoreError::TooLarge("kv value"));
    }
    let e = session.codec.encode(&RecordLoc::kv(ns, &sk)?, &payload)?;
    let now = store.now();
    let ns = ns.to_owned();
    store.write(move |tx| {
        tx.prepare_cached(
            "INSERT INTO kv (ns, key, updated_at, expires_at, enc, payload) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(ns, key) DO UPDATE SET updated_at = excluded.updated_at, expires_at = excluded.expires_at,
             enc = excluded.enc, payload = excluded.payload",
        )?
        .execute(params![ns, sk, now, expires_at, e.enc, e.payload])?;
        Ok(())
    })
}

/// Internal: stores a typed value under an internal namespace.
pub(crate) fn put_internal<T: Serialize>(
    store: &Store,
    session: &Arc<Session>,
    ns: &str,
    key: &str,
    value: &T,
) -> Result<()> {
    set_value(store, session, ns, key, serde_json::to_value(value)?, None)
}

/// Internal: reads a typed value from an internal namespace.
pub(crate) fn get_internal<T: serde::de::DeserializeOwned>(
    store: &Store,
    session: &Arc<Session>,
    ns: &str,
    key: &str,
) -> Result<Option<T>> {
    get_value(store, session, ns, key)?
        .map(|v| {
            serde_json::from_value(v).map_err(|e| StoreError::Integrity(format!("kv value: {e}")))
        })
        .transpose()
}

/// Internal: deletes a value.
pub(crate) fn delete_internal(store: &Store, ns: &str, key: &str) -> Result<()> {
    delete_internal_counted(store, ns, key).map(|_| ())
}

/// Internal: deletes a value; returns whether there was one (0 or 1).
pub(crate) fn delete_internal_counted(store: &Store, ns: &str, key: &str) -> Result<usize> {
    let s = store.session()?;
    let sk = stored_key(&s, ns, key)?;
    let ns = ns.to_owned();
    store.write(move |tx| {
        Ok(tx.execute("DELETE FROM kv WHERE ns = ?1 AND key = ?2", params![ns, sk])?)
    })
}

impl Store {
    /// `kv_get` (IPC: `ui.*` namespaces only).
    pub fn kv_get(&self, ns: &str, key: &str) -> Result<Option<Value>> {
        if !is_ui_namespace(ns) {
            return Err(StoreError::invalid_field(
                "ns",
                "only ui.* namespaces are accessible",
            ));
        }
        self.kv_get_any(ns, key)
    }

    /// `kv_set` (IPC: `ui.*` namespaces only). A report under `ui.gettingStarted` also ticks that Getting
    /// Started checklist item.
    pub fn kv_set(&self, ns: &str, key: &str, value: Value) -> Result<()> {
        if !is_ui_namespace(ns) {
            return Err(StoreError::invalid_field(
                "ns",
                "only ui.* namespaces are accessible",
            ));
        }
        let item = crate::repo::tour::ui_item(ns, key, &value).map(str::to_owned);
        self.kv_set_any(ns, key, value, None)?;
        if let Some(item) = item {
            self.tour_tick_quiet(&item);
        }
        Ok(())
    }

    /// `kv_get_many` (IPC: `ui.*` namespaces only). Missing keys are omitted.
    pub fn kv_get_many(&self, ns: &str, keys: &[String]) -> Result<BTreeMap<String, Value>> {
        if keys.len() > 1000 {
            return Err(StoreError::TooLarge("too many keys"));
        }
        let mut out = BTreeMap::new();
        for k in keys {
            if let Some(v) = self.kv_get(ns, k)? {
                out.insert(k.clone(), v);
            }
        }
        Ok(out)
    }

    /// Reads any namespace (app-internal callers: market caches, sync tokens, network log).
    pub fn kv_get_any(&self, ns: &str, key: &str) -> Result<Option<Value>> {
        let s = self.session()?;
        get_value(self, &s, ns, key)
    }

    /// Writes any namespace with an optional expiry (unix ms).
    pub fn kv_set_any(
        &self,
        ns: &str,
        key: &str,
        value: Value,
        expires_at: Option<i64>,
    ) -> Result<()> {
        let s = self.session()?;
        set_value(self, &s, ns, key, value, expires_at)
    }

    /// Deletes a key in any namespace.
    pub fn kv_delete(&self, ns: &str, key: &str) -> Result<()> {
        delete_internal(self, ns, key)
    }

    /// Removes expired entries.
    pub fn kv_purge_expired(&self) -> Result<usize> {
        self.session()?;
        let now = self.now();
        self.write(move |tx| {
            Ok(tx.execute(
                "DELETE FROM kv WHERE expires_at IS NOT NULL AND expires_at <= ?1",
                [now],
            )?)
        })
    }
}
