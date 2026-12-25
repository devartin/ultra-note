//! Upkeep of installed apps: the vault-open upgrade of pre-1.0 installs and the calculated columns and rules
//! that keep generated databases consistent after every write.
//!
//! * [`Store::lifeapp_upgrade_all`] runs once per unlocked session, before the first instance listing
//!   (`workspace_open`), idempotent and recorded per instance as `InstancePayload.upgraded`. Level 1 brings an
//!   install made with an older manifest to the 1.0 shape: semantic roles on generated properties (`task.status`,
//!   `habit.name`, `iacct.type`, …) and in the database's role map, properties the 1.0 manifest added, and option ids
//!   equal to the manifest option keys (see [`crate::lifeapps::build::option_key_id`]) in options, cells (live and
//!   trashed rows), views and row templates. Level 2 gives generated pages and databases whose title the user never
//!   changed their 1.0 names (Life OS → Tasks, Projects → Lists, Money HQ → Money, Portfolio → Investments, Tax Year
//!   … → Taxes), and turns Spreadsheet Studio's generated spreadsheets into ordinary spreadsheets next to the hub.
//!   Level 3 ticks `On budget` on Money's everyday accounts ([`everyday_accounts_on_budget`]).
//! * [`Store::lifeapp_react`] runs after writes to app databases (the app calls it from its `db:changed`
//!   listener): Tasks keeps the status and the `Done` checkbox in step (whichever the user changed wins) and
//!   `Completed at` with them, spawns the next occurrence of a completed recurring task and takes it back when the
//!   completed one is reopened; Habits refreshes the streak and 30-day-rate columns (from the cached metric data;
//!   the event of that write does not start another Habits pass). Every rule is idempotent, so the writes it makes
//!   (which change the database again) settle after one more pass.
//! * [`Store::lifeapp_pages_changed`] ticks Habits' "Do a weekly reflection" once a to-do on the weekly review page
//!   is checked.
//! * [`Store::lifeapp_add_workbook`] creates a new spreadsheet from a Spreadsheet Studio template.

use std::cell::Cell;
use std::collections::{BTreeMap, BTreeSet};
use std::sync::{Arc, LazyLock, Weak};

use chrono::{Duration, NaiveDate, NaiveTime};
use chrono_tz::Tz;
use emp_crypto::TableTag;
use parking_lot::Mutex;
use rusqlite::params;
use serde_json::{Map, Value, json};

use crate::codec::RecordLoc;
use crate::life::recurrence::{Rule, next_after};
use crate::lifeapps::build::{self, DbRec};
use crate::lifeapps::ids::IdGen;
use crate::lifeapps::metrics;
use crate::lifeapps::plan;
use crate::model::PageMeta;
use crate::model::ids::new_id;
use crate::model::sort_key::key_between;
use crate::query::config::{HasConfig, options};
use crate::query::model::{
    CellValue, ComputedKind, ComputedValue, DateValue, PropType, Property, RecurrenceMode,
    RecurrenceValue, RowCreate, RowPayload, RowUpdate, StatusGroup, TemplateValue, ViewPayload,
};
use crate::repo::databases::{
    bump, insert_prop, load_db, load_props, load_schema, save_db, save_prop,
};
use crate::repo::lifeapps::{
    InstanceRow, Respawn, disk_fingerprint, disk_row_values, list_instances, load_instance,
    manifest_of, save_instance, wb_insert,
};
use crate::repo::pages::{decode_page, load_meta, load_page, position_key, write_payload};
use crate::repo::rows::{load_rows, row_loc};
use crate::vault::{Session, StoreEvent};
use crate::{Result, Store, StoreError};

/// Current upgrade level of an instance (`InstancePayload.upgraded`); fresh installs are created at this level.
pub const UPGRADE_LEVEL: u32 = 3;

/// A session whose instances [`Store::lifeapp_upgrade_all`] already checked (dropped with the session), with the
/// error of an upgrade that ran on behalf of an instance listing, kept for the next explicit call to report.
struct UpgradeMark {
    session: Weak<Session>,
    error: Option<StoreError>,
}

static UPGRADED: LazyLock<Mutex<Vec<UpgradeMark>>> = LazyLock::new(|| Mutex::new(Vec::new()));

/// `data_rev` of each database right after upkeep last wrote its calculated columns ([`Store::lifeapp_set_computed`]).
/// When the only change upkeep hears about for a database is that write, there is nothing to recompute: one
/// check-in costs one Habits pass, not a second one that finds every column already current.
static DERIVED_REVS: LazyLock<Mutex<BTreeMap<String, i64>>> =
    LazyLock::new(|| Mutex::new(BTreeMap::new()));
/// Databases remembered in [`DERIVED_REVS`].
const DERIVED_MAX: usize = 256;

/// Habits upkeep passes run per habits database (diagnostics; see [`Store::lifeapp_habits_passes`]).
static HABITS_PASSES: LazyLock<Mutex<BTreeMap<String, u64>>> =
    LazyLock::new(|| Mutex::new(BTreeMap::new()));

thread_local! {
    /// Set while this thread runs the upgrade: a metric provider that lists instances must not start it again.
    static UPGRADING: Cell<bool> = const { Cell::new(false) };
}

/// Clears [`UPGRADING`] when the upgrade ends (also on an error or a panic).
struct UpgradingGuard;

impl UpgradingGuard {
    fn new() -> Self {
        UPGRADING.with(|u| u.set(true));
        Self
    }
}

impl Drop for UpgradingGuard {
    fn drop(&mut self) {
        UPGRADING.with(|u| u.set(false));
    }
}

/// The last reconciled "done" state of task rows (row id → done) per open session, so the Tasks upkeep can tell
/// which side of a disagreement between the status and the `Done` checkbox the user changed. A row it has not seen
/// yet follows its status. Each session keeps its own rows: a second open store (another vault in the same process,
/// as in the tests that run side by side) must not wipe what this one remembered, or unticking `Done` would read as
/// "never seen" and the status would win.
static TASK_DONE: LazyLock<Mutex<TaskDone>> = LazyLock::new(|| Mutex::new(Vec::new()));
/// The sessions [`TASK_DONE`] remembers rows for, each with its rows (closed sessions are dropped on the next use).
type TaskDone = Vec<(Weak<Session>, BTreeMap<String, bool>)>;
/// Bound of one session's rows in [`TASK_DONE`] (they start over when full).
const TASK_DONE_MAX: usize = 200_000;

/// The rows [`TASK_DONE`] remembers for `session`, after dropping the sessions that have closed.
fn task_done_of<'a, S>(
    t: &'a mut Vec<(Weak<S>, BTreeMap<String, bool>)>,
    session: &Weak<S>,
) -> &'a mut BTreeMap<String, bool> {
    t.retain(|(w, _)| w.strong_count() > 0 || Weak::ptr_eq(w, session));
    let i = match t.iter().position(|(w, _)| Weak::ptr_eq(w, session)) {
        Some(i) => i,
        None => {
            t.push((session.clone(), BTreeMap::new()));
            t.len() - 1
        }
    };
    let rows = &mut t[i].1;
    if rows.len() > TASK_DONE_MAX {
        rows.clear();
    }
    rows
}

/// Completed recurring tasks remembered for "reopen takes the next one back".
const RESPAWNS_MAX: usize = 500;

// ───────────────────────────────────────────────────────────────────────────── helpers

/// Replaces every JSON string equal to a key of `map`. Returns whether anything changed.
fn remap_strings(v: &mut Value, map: &BTreeMap<String, String>) -> bool {
    match v {
        Value::String(s) => match map.get(s.as_str()) {
            Some(n) => {
                s.clone_from(n);
                true
            }
            None => false,
        },
        Value::Array(a) => a.iter_mut().fold(false, |ch, x| remap_strings(x, map) | ch),
        Value::Object(o) => o
            .values_mut()
            .fold(false, |ch, x| remap_strings(x, map) | ch),
        _ => false,
    }
}

/// Remaps the option ids of a select / status / multi-select cell.
fn remap_cell(c: &mut CellValue, map: &BTreeMap<String, String>) -> bool {
    match c {
        CellValue::Select { v: Some(id) } | CellValue::Status { v: Some(id) } => {
            match map.get(id.as_str()) {
                Some(n) => {
                    id.clone_from(n);
                    true
                }
                None => false,
            }
        }
        CellValue::Multi { v } => v
            .iter_mut()
            .fold(false, |ch, id| match map.get(id.as_str()) {
                Some(n) => {
                    id.clone_from(n);
                    true
                }
                None => ch,
            }),
        _ => false,
    }
}

const fn has_options(kind: PropType) -> bool {
    matches!(
        kind,
        PropType::Select | PropType::MultiSelect | PropType::Status
    )
}

/// Rewrites a row payload in place without touching `updated_at` (upkeep is not a user edit).
fn rewrite_row(
    tx: &rusqlite::Connection,
    codec: &crate::codec::Codec,
    id: &str,
    rev: i64,
    p: &RowPayload,
) -> Result<()> {
    let e = codec.encode(&row_loc(id, rev + 1), p)?;
    tx.prepare_cached("UPDATE db_rows SET rev = ?2, enc = ?3, payload = ?4 WHERE id = ?1")?
        .execute(params![id, rev + 1, e.enc, e.payload])?;
    Ok(())
}

fn view_loc(id: &str, rev: i64) -> RecordLoc {
    RecordLoc::row(TableTag::DbViews, id, u64::try_from(rev).unwrap_or(0))
}

/// Level-3 upgrade of Money's Accounts: ticks `On budget` on checking, savings, cash and card accounts (and on accounts
/// without a type). Returns whether anything changed.
///
/// The setup wizard left the box unticked on every account but the first, and the budget counted every account whatever
/// the box said. Now that it goes by the box, those accounts' spending would drop out of the budget; ticked, the budget
/// stays what it was, and unticking one works.
fn everyday_accounts_on_budget(
    tx: &rusqlite::Connection,
    codec: &crate::codec::Codec,
    d: &DbRec,
) -> Result<bool> {
    let prop = |key: &str| {
        let key = format!("{}.prop:{key}", d.key);
        d.props.iter().find(|p| p.key == key).map(|p| p.id.clone())
    };
    let (Some(kind), Some(on)) = (prop("type"), prop("on_budget")) else {
        return Ok(false);
    };
    let rows: Vec<(String, i64, i64, Vec<u8>)> = tx
        .prepare_cached("SELECT id, rev, enc, payload FROM db_rows WHERE database_id = ?1")?
        .query_map([&d.id], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
        })?
        .collect::<rusqlite::Result<_>>()?;
    let mut changed = false;
    for (id, rev, enc, raw) in rows {
        let mut p: RowPayload = match codec.decode(&row_loc(&id, rev), enc, &raw) {
            Ok(p) => p,
            Err(StoreError::Damaged { .. }) => continue,
            Err(e) => return Err(e),
        };
        let everyday = option_of(p.values.get(&kind))
            .is_none_or(|k| matches!(k, "checking" | "savings" | "cash" | "credit_card"));
        if everyday && !matches!(p.values.get(&on), Some(CellValue::Check { v: true })) {
            p.values.insert(on.clone(), CellValue::Check { v: true });
            rewrite_row(tx, codec, &id, rev, &p)?;
            changed = true;
        }
    }
    Ok(changed)
}

/// Level-1 upgrade of one generated database. Returns `(schema changed, data changed)`.
fn upgrade_db(
    tx: &rusqlite::Connection,
    codec: &crate::codec::Codec,
    ids: &IdGen,
    d: &DbRec,
) -> Result<(bool, bool)> {
    let prefix = format!("{}.prop:", d.key);
    let disk = load_props(tx, codec, &d.id, true)?;
    let mut last = disk.iter().map(|p| p.sort_key.clone()).max();
    let mut schema = false;
    let mut data = false;
    let mut maps: BTreeMap<String, BTreeMap<String, String>> = BTreeMap::new();
    let mut live: BTreeSet<String> = disk
        .iter()
        .filter(|p| p.deleted_at.is_none())
        .map(|p| p.id.clone())
        .collect();
    for p in &d.props {
        let Some(prop_key) = p.key.strip_prefix(&prefix) else {
            continue;
        };
        let Some(x) = disk.iter().find(|x| x.id == p.id) else {
            // A property the 1.0 manifest added (additive schema, like a tune-up).
            let k = key_between(last.as_deref(), None)?;
            insert_prop(tx, codec, &d.id, &p.id, &k, &p.payload)?;
            last = Some(k);
            live.insert(p.id.clone());
            schema = true;
            continue;
        };
        let mut pl = x.payload.clone();
        if pl.role.is_none() && p.payload.role.is_some() {
            pl.role.clone_from(&p.payload.role);
        }
        if has_options(pl.kind) {
            let disk_opts = options(&pl.config);
            let mut map = BTreeMap::new();
            for o in options(&p.payload.config) {
                let legacy = build::legacy_option_id(ids, &d.key, prop_key, &o.id);
                if disk_opts.iter().any(|x| x.id == legacy)
                    && !disk_opts.iter().any(|x| x.id == o.id)
                {
                    map.insert(legacy, o.id.clone());
                }
            }
            if !map.is_empty() {
                let mut cfg = Value::Object(std::mem::take(&mut pl.config));
                remap_strings(&mut cfg, &map);
                if let Value::Object(c) = cfg {
                    pl.config = c;
                }
                maps.insert(p.id.clone(), map);
            }
        }
        if pl != x.payload {
            save_prop(tx, codec, x, &pl)?;
            schema = true;
        }
    }
    // Role map and row templates.
    let dbrow = load_db(tx, codec, &d.id)?;
    let mut dp = dbrow.payload.clone();
    for (role, pid) in &d.db.roles {
        if !dp.roles.contains_key(role) && live.contains(pid) {
            dp.roles.insert(role.clone(), pid.clone());
        }
    }
    for t in &mut dp.templates {
        for (pid, tv) in &mut t.values {
            if let (Some(map), TemplateValue::Cell(c)) = (maps.get(pid), tv) {
                remap_cell(c, map);
            }
        }
    }
    if dp != dbrow.payload {
        save_db(tx, codec, &dbrow, &dp)?;
        schema = true;
    }
    if maps.is_empty() {
        return Ok((schema, data));
    }
    // Cells of every row (trashed ones too, so a restore stays valid).
    let rows: Vec<(String, i64, i64, Vec<u8>)> = tx
        .prepare_cached("SELECT id, rev, enc, payload FROM db_rows WHERE database_id = ?1")?
        .query_map([&d.id], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
        })?
        .collect::<rusqlite::Result<_>>()?;
    for (id, rev, enc, raw) in rows {
        let mut p: RowPayload = match codec.decode(&row_loc(&id, rev), enc, &raw) {
            Ok(p) => p,
            Err(StoreError::Damaged { .. }) => continue,
            Err(e) => return Err(e),
        };
        let mut changed = false;
        for (pid, map) in &maps {
            if let Some(c) = p.values.get_mut(pid) {
                changed |= remap_cell(c, map);
            }
        }
        if changed {
            rewrite_row(tx, codec, &id, rev, &p)?;
            data = true;
        }
    }
    // Views (filters, groups, collapsed groups, card settings): option ids are unique UUIDs, so a string match is
    // exact.
    let all: BTreeMap<String, String> = maps
        .values()
        .flatten()
        .map(|(a, b)| (a.clone(), b.clone()))
        .collect();
    let views: Vec<(String, i64, i64, Vec<u8>)> = tx
        .prepare_cached("SELECT id, rev, enc, payload FROM db_views WHERE database_id = ?1")?
        .query_map([&d.id], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
        })?
        .collect::<rusqlite::Result<_>>()?;
    for (id, rev, enc, raw) in views {
        let p: ViewPayload = match codec.decode(&view_loc(&id, rev), enc, &raw) {
            Ok(p) => p,
            Err(StoreError::Damaged { .. }) => continue,
            Err(e) => return Err(e),
        };
        let mut v = serde_json::to_value(&p)?;
        if remap_strings(&mut v, &all) {
            let np: ViewPayload = serde_json::from_value(v)?;
            let e = codec.encode(&view_loc(&id, rev + 1), &np)?;
            tx.prepare_cached(
                "UPDATE db_views SET rev = ?2, enc = ?3, payload = ?4 WHERE id = ?1",
            )?
            .execute(params![id, rev + 1, e.enc, e.payload])?;
            schema = true;
        }
    }
    Ok((schema, data))
}

/// Spreadsheets made from Spreadsheet Studio templates that are remembered per instance.
pub(crate) const STUDIO_WORKBOOKS_MAX: usize = 1_000;

/// Level 2 for Spreadsheet Studio: its generated spreadsheets (`wb_*` keys) become ordinary spreadsheets next to the
/// hub (no longer app-owned, out of the key map, remembered in `workbooks`). Returns the pages changed.
fn release_workbooks(
    tx: &rusqlite::Connection,
    codec: &crate::codec::Codec,
    cur: &InstanceRow,
    payload: &mut crate::repo::lifeapps::InstancePayload,
    now: i64,
) -> Result<Vec<String>> {
    let keys: Vec<(String, String)> = payload
        .key_map
        .iter()
        .filter(|(k, _)| k.starts_with("wb_"))
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect();
    if keys.is_empty() {
        return Ok(Vec::new());
    }
    let parent = match load_page(tx, &payload.root_page_id)? {
        Some(r) if r.deleted_at.is_none() => r.parent_id.filter(|p| {
            load_page(tx, p)
                .ok()
                .flatten()
                .is_some_and(|x| x.deleted_at.is_none())
        }),
        _ => None,
    };
    let mut out = Vec::new();
    for (k, id) in keys {
        payload.key_map.remove(&k);
        payload.fingerprints.remove(&id);
        payload.touched.remove(&id);
        let Some(row) = load_page(tx, &id)? else {
            continue;
        };
        let mut pp = decode_page(codec, &row)?;
        if pp.app_instance_id.as_deref() != Some(cur.id.as_str()) {
            continue;
        }
        if !payload.workbooks.contains(&id) {
            payload.workbooks.push(id.clone());
        }
        pp.app_instance_id = None;
        pp.template_key = None;
        write_payload(tx, codec, &row, &pp, row.rev + 1, now)?;
        if row.deleted_at.is_none()
            && row.parent_id.as_deref() == Some(payload.root_page_id.as_str())
        {
            let key = position_key(
                tx,
                &cur.workspace_id,
                parent.as_deref(),
                None,
                None,
                Some(&id),
            )?;
            tx.prepare_cached("UPDATE pages SET parent_id = ?2, sort_key = ?3 WHERE id = ?1")?
                .execute(params![id, parent, key])?;
        }
        out.push(id);
    }
    Ok(out)
}

/// Whether a document has a checked to-do.
fn has_checked_todo(nodes: &[crate::model::TipTapNode]) -> bool {
    nodes.iter().any(|n| {
        (n.kind == "todoItem"
            && n.attrs
                .as_ref()
                .and_then(|a| a.get("checked"))
                .and_then(Value::as_bool)
                == Some(true))
            || n.content.as_deref().is_some_and(has_checked_todo)
    })
}

/// A property of an app database by role (database role map, then the property's own role), else by manifest key.
fn prop_of<'a>(
    props: &'a [Property],
    roles: &BTreeMap<String, String>,
    key_map: &BTreeMap<String, String>,
    db_key: &str,
    role: &str,
    key: &str,
) -> Option<&'a Property> {
    let id = roles
        .get(role)
        .cloned()
        .or_else(|| {
            props
                .iter()
                .find(|p| p.role.as_deref() == Some(role))
                .map(|p| p.id.clone())
        })
        .or_else(|| key_map.get(&format!("{db_key}.prop:{key}")).cloned())?;
    props.iter().find(|p| p.id == id)
}

/// The "Next" status option (by key, else by name).
fn is_next(id: &str, opts: &[crate::query::model::SelectOption]) -> bool {
    id == "next"
        || opts
            .iter()
            .any(|o| o.id == id && o.name.eq_ignore_ascii_case("next"))
}

fn option_of(v: Option<&CellValue>) -> Option<&str> {
    match v? {
        CellValue::Select { v: Some(id) } | CellValue::Status { v: Some(id) } => Some(id),
        _ => None,
    }
}

/// The day a date falls on where the person lives (9 PM in New York is still that day, though it is the next in UTC).
fn day_of(v: Option<&CellValue>, tz: Tz) -> Option<(NaiveDate, &DateValue)> {
    match v? {
        CellValue::Date { v: Some(d) } => crate::lifeapps::views::day_in(d, tz).map(|day| (day, d)),
        _ => None,
    }
}

/// `d` moved to `day`, keeping its time of day on the person's clock (9 AM stays 9 AM when the clocks change).
fn moved(d: &DateValue, day: NaiveDate, tz: Tz) -> DateValue {
    use chrono::TimeZone as _;
    let timed = d
        .time
        .then(|| chrono::DateTime::parse_from_rfc3339(&d.start).ok())
        .flatten()
        .and_then(|t| {
            let at = day.and_time(t.with_timezone(&tz).time());
            tz.from_local_datetime(&at).earliest().or_else(|| {
                tz.from_local_datetime(&(at + Duration::hours(1)))
                    .earliest()
            })
        });
    DateValue {
        start: match timed {
            Some(t) => format!("{}Z", t.naive_utc().format("%Y-%m-%dT%H:%M:%S")),
            None => day.format("%Y-%m-%d").to_string(),
        },
        end: None,
        time: timed.is_some(),
        tz: d.tz.clone().filter(|_| timed.is_some()),
    }
}

/// The due day of the occurrence after a completed one: on schedule, the first occurrence after the old due day
/// (never earlier than today); after completion, the first occurrence after today.
#[must_use]
pub fn next_due(
    rv: &RecurrenceValue,
    due: Option<NaiveDate>,
    today: NaiveDate,
) -> Option<NaiveDate> {
    let rule = Rule::parse(&rv.rrule, &rv.dtstart, rv.tz.as_deref()).ok()?;
    let end_of = |d: NaiveDate| d.and_time(NaiveTime::from_hms_opt(23, 59, 59).unwrap_or_default());
    let next = match rv.mode {
        RecurrenceMode::Schedule => {
            let base = due.unwrap_or(today).max(today - Duration::days(1));
            next_after(&rule, end_of(base), RecurrenceMode::Schedule)?
        }
        RecurrenceMode::Completion => next_after(
            &rule,
            today.and_time(NaiveTime::from_hms_opt(12, 0, 0).unwrap_or_default()),
            RecurrenceMode::Completion,
        )?,
    };
    Some(next.date())
}

// ───────────────────────────────────────────────────────────────────────────── Store API

impl Store {
    /// Vault-open upgrade of every attached instance below [`UPGRADE_LEVEL`] (once per unlocked session; later
    /// calls return at once). Returns the number of instances upgraded. Calculated columns are refreshed afterwards.
    /// An instance that fails to upgrade is left as it is (and retried next session); the first error is returned
    /// after every other instance was handled.
    pub fn lifeapp_upgrade_all(&self) -> Result<usize> {
        self.upgrade_all(false)
    }

    /// Runs the vault-open upgrade before instances are listed, unless this thread is the one running it. An
    /// error is kept for the next [`Store::lifeapp_upgrade_all`] call (the app's upkeep worker logs it).
    pub(crate) fn lifeapp_ensure_upgraded(&self) {
        if !UPGRADING.with(Cell::get) {
            let _ = self.upgrade_all(true);
        }
    }

    fn upgrade_all(&self, keep_error: bool) -> Result<usize> {
        let s = self.session()?;
        let mut done = UPGRADED.lock();
        done.retain(|w| w.session.strong_count() > 0);
        let weak = Arc::downgrade(&s);
        if let Some(mark) = done.iter_mut().find(|w| Weak::ptr_eq(&w.session, &weak)) {
            return match mark.error.take() {
                Some(e) if !keep_error => Err(e),
                Some(e) => {
                    mark.error = Some(e);
                    Ok(0)
                }
                None => Ok(0),
            };
        }
        let guard = UpgradingGuard::new();
        task_done_of(&mut TASK_DONE.lock(), &weak);
        let instances = self.read(|c| list_instances(c, &s.codec, None))?;
        let mut n = 0;
        let mut first_err = None;
        for inst in instances
            .iter()
            .filter(|i| !i.payload.detached && i.payload.upgraded < UPGRADE_LEVEL)
        {
            match self.upgrade_instance(&s, inst) {
                Ok((dbs, pages)) => {
                    n += 1;
                    self.invalidate_metrics(&inst.id);
                    self.announce_pages(&s, &inst.workspace_id, &pages);
                    for d in dbs {
                        self.db_changed(&d);
                    }
                }
                Err(e) => {
                    first_err.get_or_insert(e);
                }
            }
        }
        done.push(UpgradeMark {
            session: weak.clone(),
            error: None,
        });
        drop(done);
        let upkeep = self.lifeapp_upkeep_all();
        drop(guard);
        let err = first_err.or_else(|| upkeep.err());
        match err {
            Some(e) if keep_error => {
                if let Some(mark) = UPGRADED
                    .lock()
                    .iter_mut()
                    .find(|w| Weak::ptr_eq(&w.session, &weak))
                {
                    mark.error = Some(e);
                }
                Ok(n)
            }
            Some(e) => Err(e),
            None => Ok(n),
        }
    }

    /// Re-indexes pages whose title or place changed and announces them in `tree:changed`.
    fn announce_pages(&self, s: &Arc<Session>, workspace_id: &str, ids: &[String]) {
        if ids.is_empty() {
            return;
        }
        let Ok(loaded) = self.read(|c| {
            let mut out = Vec::new();
            for id in ids {
                if let Some(meta) = load_meta(c, &s.codec, id)? {
                    let doc = crate::repo::docs::load_doc(c, &s.codec, id)?.map(|d| d.0);
                    out.push((meta, doc));
                }
            }
            Ok(out)
        }) else {
            return;
        };
        let mut metas = Vec::new();
        for (meta, doc) in loaded {
            self.index_page(s, &meta, doc.as_ref());
            metas.push(meta);
        }
        self.emit(StoreEvent::TreeChanged {
            workspace_id: workspace_id.to_owned(),
            upserted: metas,
            removed: Vec::new(),
        });
    }

    /// Upgrades one instance. Returns `(databases changed, pages renamed or moved)`.
    fn upgrade_instance(
        &self,
        s: &Arc<Session>,
        inst: &InstanceRow,
    ) -> Result<(Vec<String>, Vec<String>)> {
        let (_, b, _, _) = self.rebuild(inst, &inst.payload.answers)?;
        let ids = IdGen::new(&inst.id)?;
        let sess = Arc::clone(s);
        let iid = inst.id.clone();
        let now = self.now();
        self.write(move |tx| {
            let codec = &sess.codec;
            let Some(cur) = load_instance(tx, codec, &iid)? else {
                return Ok((Vec::new(), Vec::new()));
            };
            if cur.payload.upgraded >= UPGRADE_LEVEL || cur.payload.detached {
                return Ok((Vec::new(), Vec::new()));
            }
            let mut payload = cur.payload.clone();
            // Records the app generated and the user has not changed keep their "untouched" fingerprint.
            let mut before = BTreeMap::new();
            for d in &b.dbs {
                for id in std::iter::once(&d.id).chain(d.rows.iter().map(|r| &r.id)) {
                    if let Some(fp) = disk_fingerprint(tx, codec, &b, id)? {
                        // 0.3.0 hashed a row's amounts with their currency: a row nobody touched since gets the hash
                        // of today, so a tune-up does not take it for the person's own edit.
                        let stored = payload.fingerprints.get(id).and_then(|f| f.get("values"));
                        if stored.is_some()
                            && stored != fp.get("values")
                            && disk_row_values(tx, codec, &b, id)?
                                .is_some_and(|v| stored == Some(&build::fp::legacy_row(&v)))
                        {
                            payload.fingerprints.insert(id.clone(), fp.clone());
                        }
                        before.insert(id.clone(), fp);
                    }
                }
            }
            let mut changed = Vec::new();
            for d in &b.dbs {
                let Some(page) = load_page(tx, &d.id)? else {
                    continue;
                };
                if page.deleted_at.is_some() {
                    continue;
                }
                let (schema, mut data) = upgrade_db(tx, codec, &ids, d)?;
                if cur.app_id == "money-hq" && d.key == "accounts" {
                    data |= everyday_accounts_on_budget(tx, codec, d)?;
                }
                if schema || data {
                    bump(tx, &d.id, schema, data)?;
                    changed.push(d.id.clone());
                }
            }
            for (id, fp) in before {
                if payload.fingerprints.get(&id) == Some(&fp)
                    && let Some(after) = disk_fingerprint(tx, codec, &b, &id)?
                {
                    payload.fingerprints.insert(id, after);
                }
            }
            // Level 2: 1.0 names for generated pages and databases the user never renamed (the title still hashes
            // to what the app generated).
            let fresh = b.fingerprints();
            let titles = b
                .pages
                .iter()
                .map(|p| (&p.id, &p.payload.title))
                .chain(b.dbs.iter().map(|d| (&d.id, &d.page.title)));
            let mut pages = Vec::new();
            for (id, title) in titles {
                let generated = payload.fingerprints.get(id).and_then(|f| f.get("title"));
                let new = fresh.get(id).and_then(|f| f.get("title"));
                let (Some(generated), Some(new)) = (generated.cloned(), new.cloned()) else {
                    continue;
                };
                if generated == new {
                    continue;
                }
                let Some(row) = load_page(tx, id)? else {
                    continue;
                };
                if row.deleted_at.is_some() {
                    continue;
                }
                let mut pp = decode_page(codec, &row)?;
                if build::fp::page(&pp.title, None).get("title") != Some(&generated) {
                    continue;
                }
                pp.title.clone_from(title);
                write_payload(tx, codec, &row, &pp, row.rev + 1, now)?;
                payload
                    .fingerprints
                    .entry(id.clone())
                    .or_default()
                    .insert("title".into(), new);
                pages.push(id.clone());
            }
            // Level 2: Spreadsheet Studio's spreadsheets are ordinary spreadsheets next to the hub (like the ones
            // its template cards make), so they list under Spreadsheets.
            if cur.app_id == "spreadsheet-studio" {
                pages.extend(release_workbooks(tx, codec, &cur, &mut payload, now)?);
            }
            for (k, v) in &b.key_map {
                if cur.app_id == "spreadsheet-studio" && k.starts_with("wb_") {
                    continue;
                }
                payload
                    .key_map
                    .entry(k.clone())
                    .or_insert_with(|| v.clone());
            }
            payload.upgraded = UPGRADE_LEVEL;
            save_instance(tx, codec, &cur, &payload)?;
            Ok((changed, pages))
        })
    }

    /// Runs every upkeep rule over every attached instance (vault open, a new day). Returns the first error after
    /// every instance was handled.
    pub fn lifeapp_upkeep_all(&self) -> Result<()> {
        let s = self.session()?;
        let instances = self.read(|c| list_instances(c, &s.codec, None))?;
        let mut first_err = None;
        for inst in instances.iter().filter(|i| !i.payload.detached) {
            let r = match inst.app_id.as_str() {
                "life-os" => match inst.payload.key_map.get("tasks") {
                    Some(db) => self.upkeep_tasks(&s, inst, db, None),
                    None => Ok(()),
                },
                "habits" => self.upkeep_habits(&s, inst),
                _ => Ok(()),
            };
            if let Err(e) = r {
                first_err.get_or_insert(e);
            }
        }
        first_err.map_or(Ok(()), Err)
    }

    /// Upkeep after writes: `changed` lists `(database id, changed row ids or None for "anything")`. Returns the
    /// `(instance id, app id)` of every attached instance one of the databases belongs to.
    pub fn lifeapp_react(
        &self,
        changed: &[(String, Option<Vec<String>>)],
    ) -> Result<Vec<(String, String)>> {
        if changed.is_empty() {
            return Ok(Vec::new());
        }
        let s = self.session()?;
        let instances = self.read(|c| list_instances(c, &s.codec, None))?;
        let mut out = Vec::new();
        let mut first_err = None;
        for inst in instances.iter().filter(|i| !i.payload.detached) {
            let km = &inst.payload.key_map;
            let hit = |key: &str| {
                km.get(key)
                    .and_then(|id| changed.iter().find(|(d, _)| d == id))
            };
            let mine = changed.iter().any(|(d, _)| km.values().any(|v| v == d));
            if !mine {
                continue;
            }
            out.push((inst.id.clone(), inst.app_id.clone()));
            let r = match inst.app_id.as_str() {
                "life-os" => match hit("tasks") {
                    Some((db, rows)) => self.upkeep_tasks(&s, inst, db, rows.as_deref()),
                    None => Ok(()),
                },
                "habits"
                    if hit("log").is_some() || self.changed_by_user(km.get("habits"), changed) =>
                {
                    self.upkeep_habits(&s, inst)
                }
                _ => Ok(()),
            };
            if let Err(e) = r {
                first_err.get_or_insert(e);
            }
        }
        first_err.map_or(Ok(out), Err)
    }

    /// Whether `db` is among the changed databases for a reason other than upkeep's own calculated-column write
    /// (its `data_rev` moved past the one that write left).
    fn changed_by_user(
        &self,
        db: Option<&String>,
        changed: &[(String, Option<Vec<String>>)],
    ) -> bool {
        let Some(db) = db else { return false };
        if !changed.iter().any(|(d, _)| d == db) {
            return false;
        }
        let Some(derived) = DERIVED_REVS.lock().get(db).copied() else {
            return true;
        };
        match self.read(|c| crate::repo::lifeapps::live_db_revs(c, db)) {
            Ok(Some((_, data_rev))) => data_rev != derived,
            _ => true,
        }
    }

    /// Tasks: the status and the `Done` checkbox stay in step (the Lists progress rollup reads `Done`): when only
    /// one of them changed since the last pass, the other follows it, else the status wins. `Completed at` is set
    /// when a task is done and cleared when it is reopened. Completing a recurring task creates its next
    /// occurrence (the completed one keeps its history and hands the repeat rule to the new one); reopening the
    /// completed one takes the new one back (to the Trash) while it is still open, and the rule returns. Checks off
    /// "Create a list with a next action" once a list has a Next task.
    fn upkeep_tasks(
        &self,
        s: &Arc<Session>,
        inst: &InstanceRow,
        db_id: &str,
        only: Option<&[String]>,
    ) -> Result<()> {
        let (schema, rows) = self.read(|c| {
            let Some(page) = load_page(c, db_id)? else {
                return Ok((None, Vec::new()));
            };
            if page.deleted_at.is_some() {
                return Ok((None, Vec::new()));
            }
            Ok((
                Some(load_schema(c, &s.codec, db_id)?),
                load_rows(c, &s.codec, db_id)?,
            ))
        })?;
        let Some(schema) = schema else {
            return Ok(());
        };
        let km = &inst.payload.key_map;
        let roles = &schema.database.roles;
        let props = &schema.properties;
        let p = |role: &str, key: &str| prop_of(props, roles, km, "tasks", role, key);
        let Some(status) = p("task.status", "status") else {
            return Ok(());
        };
        let (recurrence, due, scheduled) = (
            p("task.recurrence", "recurrence"),
            p("task.due", "due"),
            p("task.scheduled", "scheduled"),
        );
        let (completed, done_flag, project) = (
            p("task.completed", "completed_at"),
            p("task.done", "done_flag").filter(|df| df.kind == PropType::Checkbox),
            p("task.project", "project"),
        );
        let opts = status.select_options();
        let is_done = |id: &str| {
            opts.iter()
                .find(|o| o.id == id)
                .is_some_and(|o| o.group == Some(StatusGroup::Complete) || o.id == "done")
        };
        let next_opt = opts
            .iter()
            .find(|o| o.id == "next")
            .or_else(|| opts.iter().find(|o| o.name.eq_ignore_ascii_case("next")))
            .or_else(|| opts.iter().find(|o| o.group != Some(StatusGroup::Complete)))
            .map(|o| o.id.clone());
        let done_opt = opts
            .iter()
            .find(|o| o.id == "done")
            .or_else(|| opts.iter().find(|o| o.group == Some(StatusGroup::Complete)))
            .map(|o| o.id.clone());
        let status_cell = |id: Option<String>| match status.kind {
            PropType::Select => CellValue::Select { v: id },
            _ => CellValue::Status { v: id },
        };
        let today = self.local_today()?;
        let tz = self.date_ctx()?.tz;
        let today_cell = CellValue::Date {
            v: Some(DateValue {
                start: today.format("%Y-%m-%d").to_string(),
                end: None,
                time: false,
                tz: None,
            }),
        };
        let live: BTreeMap<&str, &crate::query::compute::RowRec> =
            rows.iter().map(|r| (r.id.as_str(), r)).collect();
        let respawns = &inst.payload.respawns;
        let weak = Arc::downgrade(s);
        let mut updates = Vec::new();
        let mut creates = Vec::new();
        let mut take_back: Vec<String> = Vec::new();
        let mut settled: Vec<String> = Vec::new();
        let mut has_next_action = false;
        {
            let mut all = TASK_DONE.lock();
            let synced = task_done_of(&mut all, &weak);
            for r in &rows {
                let v = &r.payload.values;
                let st = option_of(v.get(&status.id));
                let status_done = st.is_some_and(is_done);
                let flag =
                    done_flag.map(|df| matches!(v.get(&df.id), Some(CellValue::Check { v: true })));
                if only.is_some_and(|ids| !ids.contains(&r.id)) {
                    // Unchanged rows: remember the state they agree on.
                    if flag.is_none_or(|f| f == status_done) {
                        synced.entry(r.id.clone()).or_insert(status_done);
                    }
                    if let (Some(pp), Some(st)) = (project, st)
                        && is_next(st, &opts)
                        && matches!(v.get(&pp.id), Some(CellValue::Relation { v }) if !v.is_empty())
                    {
                        has_next_action = true;
                    }
                    continue;
                }
                // The state the last pass left: remembered in memory, else read from `Completed at` (set exactly
                // while a task is done), so a pass after a restart, or after the memory was dropped, still tells
                // which of the two changed (r2a2-x-upkeep: the status used to win, undoing an untick).
                let last = synced.get(&r.id).copied().or_else(|| {
                    completed
                        .filter(|cp| cp.kind == PropType::Date)
                        .map(|cp| matches!(v.get(&cp.id), Some(CellValue::Date { v: Some(_) })))
                });
                // Only the checkbox changed since the last pass: the status follows it.
                let done = match (flag, last) {
                    (Some(f), Some(l)) if f != status_done && status_done == l => f,
                    _ => status_done,
                };
                synced.insert(r.id.clone(), done);
                let mut vals: BTreeMap<String, Option<CellValue>> = BTreeMap::new();
                let mut st_now = st.map(str::to_owned);
                if done != status_done {
                    let target = if done {
                        done_opt.clone()
                    } else {
                        next_opt.clone()
                    };
                    if target.is_some() {
                        vals.insert(status.id.clone(), Some(status_cell(target.clone())));
                        st_now = target;
                    }
                }
                if let (Some(pp), Some(st)) = (project, st_now.as_deref())
                    && is_next(st, &opts)
                    && matches!(v.get(&pp.id), Some(CellValue::Relation { v }) if !v.is_empty())
                {
                    has_next_action = true;
                }
                if let (Some(df), Some(f)) = (done_flag, flag)
                    && f != done
                {
                    vals.insert(df.id.clone(), Some(CellValue::Check { v: done }));
                }
                if let Some(cp) = completed.filter(|cp| cp.kind == PropType::Date) {
                    let has = matches!(v.get(&cp.id), Some(CellValue::Date { v: Some(_) }));
                    if done && !has {
                        vals.insert(cp.id.clone(), Some(today_cell.clone()));
                    } else if !done && has {
                        vals.insert(cp.id.clone(), None);
                    }
                }
                // Reopened after it spawned its next occurrence: take that one back while it is still open, and
                // give the rule back.
                if !done && let Some(rs) = respawns.get(&r.id) {
                    settled.push(r.id.clone());
                    let next_live = live.get(rs.next.as_str()).copied();
                    let next_open = next_live.is_some_and(|n| {
                        !option_of(n.payload.values.get(&status.id)).is_some_and(is_done)
                    });
                    if next_open {
                        take_back.push(rs.next.clone());
                    }
                    if (next_open || next_live.is_none())
                        && let Some(rp) = recurrence
                        && let Ok(rule) = serde_json::from_value::<RecurrenceValue>(rs.rule.clone())
                    {
                        vals.insert(rp.id.clone(), Some(CellValue::Recurrence { v: Some(rule) }));
                    }
                }
                if done
                    && let Some(rp) = recurrence
                    && let Some(CellValue::Recurrence { v: Some(rv) }) = v.get(&rp.id)
                {
                    let old_due = due.and_then(|d| day_of(v.get(&d.id), tz));
                    if let Some(next) = next_due(rv, old_due.map(|x| x.0), today) {
                        let mut nv: BTreeMap<String, CellValue> = BTreeMap::new();
                        let skip: BTreeSet<&str> =
                            [Some(status), completed, done_flag, due, scheduled]
                                .into_iter()
                                .flatten()
                                .map(|x| x.id.as_str())
                                .collect();
                        for prop in props {
                            if skip.contains(prop.id.as_str())
                                || prop.kind.is_read_only()
                                || prop.kind == PropType::Secret
                                || prop.role.as_deref() == Some("task.top3")
                            {
                                continue;
                            }
                            if let Some(c) = v.get(&prop.id) {
                                nv.insert(prop.id.clone(), c.clone());
                            }
                        }
                        nv.insert(status.id.clone(), status_cell(next_opt.clone()));
                        if let Some(df) = done_flag {
                            nv.insert(df.id.clone(), CellValue::Check { v: false });
                        }
                        if let Some(d) = due {
                            let dv = old_due.map_or_else(
                                || DateValue {
                                    start: next.format("%Y-%m-%d").to_string(),
                                    end: None,
                                    time: false,
                                    tz: None,
                                },
                                |(_, dv)| moved(dv, next, tz),
                            );
                            nv.insert(d.id.clone(), CellValue::Date { v: Some(dv) });
                        }
                        if let (Some(sp), Some((old, _))) = (scheduled, old_due)
                            && let Some((sday, sv)) = day_of(v.get(&sp.id), tz)
                        {
                            let shifted = sday + (next - old);
                            nv.insert(
                                sp.id.clone(),
                                CellValue::Date {
                                    v: Some(moved(sv, shifted, tz)),
                                },
                            );
                        }
                        creates.push((r.id.clone(), serde_json::to_value(rv)?, nv));
                        vals.insert(rp.id.clone(), None);
                    }
                }
                if !vals.is_empty() {
                    updates.push(RowUpdate {
                        id: r.id.clone(),
                        values: vals,
                        base_rev: None,
                    });
                }
            }
        }
        for chunk in updates.chunks(crate::repo::rows::MAX_BATCH) {
            self.db_rows_update(chunk.to_vec())?;
        }
        if !take_back.is_empty() {
            self.db_rows_delete(&take_back)?;
        }
        let mut spawned = Vec::new();
        for (after, rule, values) in creates {
            let row = self.db_row_create(RowCreate {
                database_id: db_id.to_owned(),
                values: Some(values),
                after_id: Some(after.clone()),
                view_id: None,
                template_id: None,
            })?;
            self.reminders_carry_over(&after, &row.id)?;
            spawned.push((after, row.id, rule));
        }
        if !spawned.is_empty() || !settled.is_empty() {
            self.save_respawns(s, &inst.id, spawned, &settled)?;
        }
        if has_next_action && !inst.payload.checklist.contains_key("project") {
            self.lifeapp_event("project.next_action_set", &Map::new())?;
        }
        Ok(())
    }

    /// Records the next occurrences created for completed recurring tasks and forgets the ones `settled` (reopened).
    fn save_respawns(
        &self,
        s: &Arc<Session>,
        instance_id: &str,
        spawned: Vec<(String, String, Value)>,
        settled: &[String],
    ) -> Result<()> {
        let now = self.now();
        let (sess, iid, settled) = (Arc::clone(s), instance_id.to_owned(), settled.to_vec());
        self.write(move |tx| {
            let Some(cur) = load_instance(tx, &sess.codec, &iid)? else {
                return Ok(());
            };
            let mut p = cur.payload.clone();
            for id in &settled {
                p.respawns.remove(id);
            }
            for (orig, next, rule) in spawned {
                p.respawns.insert(
                    orig,
                    Respawn {
                        next,
                        rule,
                        at: now,
                    },
                );
            }
            while p.respawns.len() > RESPAWNS_MAX {
                let Some(oldest) = p
                    .respawns
                    .iter()
                    .min_by_key(|(_, r)| r.at)
                    .map(|(k, _)| k.clone())
                else {
                    break;
                };
                p.respawns.remove(&oldest);
            }
            if p != cur.payload {
                save_instance(tx, &sess.codec, &cur, &p)?;
            }
            Ok(())
        })
    }

    /// How many Habits upkeep passes ran for a habits database in this process (diagnostics and tests: one check-in
    /// costs one pass).
    #[doc(hidden)]
    #[must_use]
    pub fn lifeapp_habits_passes(&self, habits_database_id: &str) -> u64 {
        HABITS_PASSES
            .lock()
            .get(habits_database_id)
            .copied()
            .unwrap_or(0)
    }

    /// Habits: the `Current streak`, `Best streak` and `30-day rate` columns of every habit.
    fn upkeep_habits(&self, s: &Arc<Session>, inst: &InstanceRow) -> Result<()> {
        if let Some(db) = inst.payload.key_map.get("habits") {
            let mut g = HABITS_PASSES.lock();
            if g.len() >= DERIVED_MAX && !g.contains_key(db) {
                g.clear();
            }
            *g.entry(db.clone()).or_default() += 1;
        }
        let m = manifest_of(&inst.app_id)?;
        let (data, _) = self.metric_data(s, inst, m)?;
        let Some(h) = data.dbs.get("habits") else {
            return Ok(());
        };
        let col = |role: &str, key: &str| {
            h.col(role)
                .or_else(|| h.col(key))
                .filter(|id| {
                    h.props
                        .iter()
                        .any(|p| p.id == *id && p.kind == PropType::Computed)
                })
                .map(str::to_owned)
        };
        let (cur, best, rate) = (
            col("habit.streak", "current_streak"),
            col("habit.best", "best_streak"),
            col("habit.rate30", "rate_30d"),
        );
        let num = |n: f64, display: String| CellValue::Computed {
            v: ComputedValue {
                kind: ComputedKind::Number,
                value: json!(n),
                display,
            },
        };
        let mut updates = Vec::new();
        for c in metrics::habit_columns(&data) {
            if let Some(p) = &cur {
                updates.push((
                    c.row_id.clone(),
                    p.clone(),
                    num(f64::from(c.current), c.current.to_string()),
                ));
            }
            if let Some(p) = &best {
                updates.push((
                    c.row_id.clone(),
                    p.clone(),
                    num(f64::from(c.best), c.best.to_string()),
                ));
            }
            if let Some(p) = &rate {
                let r = (c.rate_30d * 1000.0).round() / 1000.0;
                updates.push((
                    c.row_id.clone(),
                    p.clone(),
                    num(r, format!("{:.0}%", r * 100.0)),
                ));
            }
        }
        let db = h.id.clone();
        self.lifeapp_set_computed(&db, updates, Some(h.data_rev))?;
        Ok(())
    }

    /// Upkeep after document saves: once a to-do on Habits' weekly review page is checked, the
    /// `habits.reflection_done` event ticks "Do a weekly reflection". Returns what was ticked as
    /// `(instance id, item id)`.
    pub fn lifeapp_pages_changed(&self, page_ids: &[String]) -> Result<Vec<(String, String)>> {
        if page_ids.is_empty() {
            return Ok(Vec::new());
        }
        let s = self.session()?;
        let instances = self.read(|c| list_instances(c, &s.codec, None))?;
        let mut out = Vec::new();
        for inst in instances
            .iter()
            .filter(|i| !i.payload.detached && i.app_id == "habits")
        {
            if inst.payload.checklist.contains_key("reflect") {
                continue;
            }
            let Some(weekly) = inst.payload.key_map.get("weekly") else {
                continue;
            };
            if !page_ids.contains(weekly) {
                continue;
            }
            let doc = self.read(|c| crate::repo::docs::load_doc(c, &s.codec, weekly))?;
            if doc.is_some_and(|(d, _)| has_checked_todo(&d.content)) {
                // The manifest's `autoTick` for the item (`habits.reflection_done`) decides what is ticked.
                out = self.lifeapp_event("habits.reflection_done", &Map::new())?;
                break;
            }
        }
        Ok(out)
    }

    /// Writes app-calculated (`computed`) cells of one database in one transaction, skipping cells that already
    /// hold the value (so upkeep settles). Rows keep their "last edited" time. Returns the rows changed.
    ///
    /// `based_on` is the database's `data_rev` the values were computed from. When the database moved past it
    /// before this write (a user edit landed while the values were computed), the write is not remembered as
    /// upkeep's own ([`DERIVED_REVS`]): the event of that edit still starts a pass that recomputes from it. `None`
    /// remembers the write unconditionally.
    pub fn lifeapp_set_computed(
        &self,
        database_id: &str,
        updates: Vec<(String, String, CellValue)>,
        based_on: Option<i64>,
    ) -> Result<usize> {
        if updates.is_empty() {
            return Ok(0);
        }
        if updates
            .iter()
            .any(|(_, _, v)| !matches!(v, CellValue::Computed { .. }))
        {
            return Err(StoreError::invalid_field("value", "computed cells only"));
        }
        let s = self.session()?;
        let db = database_id.to_owned();
        let ids = self.write(move |tx| {
            let codec = &s.codec;
            let computed: BTreeSet<String> = load_props(tx, codec, &db, false)?
                .into_iter()
                .filter(|p| p.payload.kind == PropType::Computed)
                .map(|p| p.id)
                .collect();
            let mut by_row: BTreeMap<String, Vec<(String, CellValue)>> = BTreeMap::new();
            for (r, p, v) in updates {
                if computed.contains(&p) {
                    by_row.entry(r).or_default().push((p, v));
                }
            }
            let data_rev = |tx: &rusqlite::Connection| {
                tx.query_row("SELECT data_rev FROM databases WHERE id = ?1", [&db], |r| {
                    r.get::<_, i64>(0)
                })
                .ok()
            };
            let before = data_rev(tx);
            let mut changed = Vec::new();
            for (rid, cells) in by_row {
                let Some((r, rdb, deleted)) = crate::repo::rows::load_row(tx, codec, &rid)? else {
                    continue;
                };
                if rdb != db || deleted.is_some() {
                    continue;
                }
                let mut p = r.payload.clone();
                for (pid, v) in cells {
                    if p.values.get(&pid) != Some(&v) {
                        p.values.insert(pid, v);
                    }
                }
                if p != r.payload {
                    rewrite_row(tx, codec, &rid, r.rev, &p)?;
                    changed.push(rid);
                }
            }
            let mut rev = None;
            if !changed.is_empty() {
                bump(tx, &db, false, true)?;
                rev = data_rev(tx);
            }
            let stale = based_on.is_some_and(|b| before != Some(b));
            Ok((changed, rev, stale))
        })?;
        let (ids, rev, stale) = ids;
        if let Some(rev) = rev {
            let mut g = DERIVED_REVS.lock();
            if stale {
                // Computed from data older than the database: the change in between is someone else's.
                g.remove(database_id);
            } else {
                if g.len() >= DERIVED_MAX && !g.contains_key(database_id) {
                    g.clear();
                }
                g.insert(database_id.to_owned(), rev);
            }
        }
        let n = ids.len();
        if n > 0 {
            self.db_changed_rows(database_id, Some(ids));
        }
        Ok(n)
    }

    /// `lifeapp_add_workbook`: a new spreadsheet from a Spreadsheet Studio template (`intent` is a value of the
    /// app's `intent` step other than `import`). It is an ordinary spreadsheet, not part of the app: it goes next to
    /// the Studio hub (top level, or inside the project that holds the hub) and every call makes a new one.
    pub fn lifeapp_add_workbook(&self, instance_id: &str, intent: &str) -> Result<PageMeta> {
        let s = self.session()?;
        let inst = self.instance(&s, instance_id)?;
        if inst.app_id != "spreadsheet-studio" {
            return Err(StoreError::invalid_field(
                "instanceId",
                "not a Spreadsheet Studio app",
            ));
        }
        if inst.payload.detached {
            return Err(StoreError::invalid("this app was detached"));
        }
        let m = manifest_of(&inst.app_id)?;
        if !crate::repo::lifeapps::studio_template(m, intent) {
            return Err(StoreError::invalid_field("intent", "unknown template"));
        }
        // The `wb_*` templates are built only for this call (`answers.add_workbook`), never as part of the app.
        let mut answers = inst.payload.answers.clone();
        answers.insert("intent".into(), Value::String(intent.to_owned()));
        answers.insert("add_workbook".into(), Value::String(intent.to_owned()));
        // A fresh id namespace: every call builds new page and sheet ids.
        let cx = self.build_ctx(&new_id(), None)?;
        let sel = plan::select(
            m,
            &answers,
            inst.payload.mode,
            &inst.payload.disabled_keys,
            cx.today(),
            None,
        )?;
        let b = build::build(m, &sel, &cx)?;
        let key = format!("wb_{intent}");
        let mut w = b
            .workbooks
            .into_iter()
            .find(|w| w.key == key)
            .ok_or(StoreError::NotFound("template"))?;
        w.page.app_instance_id = None;
        w.page.template_key = None;
        let now = self.now();
        let (sess, ws, root, iid) = (
            Arc::clone(&s),
            inst.workspace_id.clone(),
            inst.payload.root_page_id.clone(),
            inst.id.clone(),
        );
        let meta = self.write(move |tx| {
            let codec = &sess.codec;
            let parent = match load_page(tx, &root)? {
                Some(r) if r.deleted_at.is_none() => r.parent_id.filter(|p| {
                    load_page(tx, p)
                        .ok()
                        .flatten()
                        .is_some_and(|x| x.deleted_at.is_none())
                }),
                _ => None,
            };
            // "Loan calculator", then "Loan calculator 2", … among its siblings.
            let sibling_ids: Vec<String> = match &parent {
                Some(p) => tx
                    .prepare_cached("SELECT id FROM pages WHERE workspace_id = ?1 AND parent_id = ?2 AND deleted_at IS NULL")?
                    .query_map(params![ws, p], |r| r.get(0))?
                    .collect::<rusqlite::Result<_>>()?,
                None => tx
                    .prepare_cached("SELECT id FROM pages WHERE workspace_id = ?1 AND parent_id IS NULL AND deleted_at IS NULL")?
                    .query_map(params![ws], |r| r.get(0))?
                    .collect::<rusqlite::Result<_>>()?,
            };
            let mut titles = BTreeSet::new();
            for id in sibling_ids {
                if let Some(r) = load_page(tx, &id)?
                    && let Ok(p) = decode_page(codec, &r)
                {
                    titles.insert(p.title);
                }
            }
            let base = w.page.title.clone();
            let mut n = 1;
            while titles.contains(&w.page.title) {
                n += 1;
                w.page.title = format!("{base} {n}");
            }
            let key = position_key(tx, &ws, parent.as_deref(), None, None, None)?;
            w.parent_id.clone_from(&parent);
            wb_insert(tx, codec, &w, &ws, &key, now)?;
            // Remembered for the app's spreadsheet checks and its checklist.
            if let Some(cur) = load_instance(tx, codec, &iid)? {
                let mut p = cur.payload.clone();
                p.workbooks.push(w.id.clone());
                let extra = p.workbooks.len().saturating_sub(STUDIO_WORKBOOKS_MAX);
                p.workbooks.drain(..extra);
                save_instance(tx, codec, &cur, &p)?;
            }
            load_meta(tx, codec, &w.id)?.ok_or(StoreError::NotFound("page"))
        })?;
        self.index_page(&s, &meta, None);
        self.emit(StoreEvent::TreeChanged {
            workspace_id: meta.workspace_id.clone(),
            upserted: vec![meta.clone()],
            removed: Vec::new(),
        });
        self.invalidate_metrics(instance_id);
        Ok(meta)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Two stores open side by side keep their own task rows: using the second one does not wipe what the first
    /// remembered (an untick in the first would otherwise read as "never seen" and the status would win), and a
    /// closed store's rows go.
    #[test]
    fn task_done_is_kept_per_session() {
        let (a, b) = (Arc::new(1u8), Arc::new(2u8));
        let (wa, wb) = (Arc::downgrade(&a), Arc::downgrade(&b));
        let mut t = Vec::new();
        task_done_of(&mut t, &wa).insert("row".into(), true);
        task_done_of(&mut t, &wb).insert("other".into(), false);
        assert_eq!(task_done_of(&mut t, &wa).get("row"), Some(&true));
        assert_eq!(task_done_of(&mut t, &wb).get("row"), None);
        drop(b);
        task_done_of(&mut t, &wa);
        assert_eq!(t.len(), 1, "the closed session's rows are dropped");
    }

    #[test]
    fn remaps_json_and_cells() {
        let map = BTreeMap::from([("old".to_owned(), "new".to_owned())]);
        let mut v = json!({"filter": {"prop": "p", "value": ["old", "x"]}, "n": 1});
        assert!(remap_strings(&mut v, &map));
        assert_eq!(v["filter"]["value"], json!(["new", "x"]));
        let mut c = CellValue::Multi {
            v: vec!["old".into(), "y".into()],
        };
        assert!(remap_cell(&mut c, &map));
        assert_eq!(
            c,
            CellValue::Multi {
                v: vec!["new".into(), "y".into()]
            }
        );
        let mut c = CellValue::Status {
            v: Some("z".into()),
        };
        assert!(!remap_cell(&mut c, &map));
    }

    #[test]
    fn next_due_follows_the_schedule_and_never_lands_in_the_past() {
        let d = |s: &str| NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap();
        let rv = |mode| RecurrenceValue {
            rrule: "FREQ=WEEKLY;BYDAY=MO".into(),
            dtstart: "2026-11-02".into(),
            tz: None,
            mode,
        };
        // Due Monday 23rd, completed on Friday 27th: the next Monday.
        assert_eq!(
            next_due(
                &rv(RecurrenceMode::Schedule),
                Some(d("2026-11-23")),
                d("2026-11-27")
            ),
            Some(d("2026-11-30"))
        );
        // Completed on its due day: the following week.
        assert_eq!(
            next_due(
                &rv(RecurrenceMode::Schedule),
                Some(d("2026-11-30")),
                d("2026-11-30")
            ),
            Some(d("2026-12-07"))
        );
        let daily = RecurrenceValue {
            rrule: "FREQ=DAILY".into(),
            dtstart: "2026-01-01".into(),
            tz: None,
            mode: RecurrenceMode::Completion,
        };
        assert_eq!(
            next_due(&daily, Some(d("2026-11-01")), d("2026-11-27")),
            Some(d("2026-11-28"))
        );
    }
}
