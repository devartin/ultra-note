//! Life-app commands (SPEC §11.3 "Life apps", §16.1): catalog, recommendations, preview, one-transaction
//! install, instances, tune-up (diff + apply with conflict handling), detach, uninstall, metrics, insights,
//! muting, sample data, checklist ticks and event-driven auto-ticks.
//!
//! **Instance record** (`lifeapp_instances.payload`): `{v, manifestVersion, answers, mode, disabledKeys, keyMap,
//! touched, muted, detached, rootPageId, checklist, fingerprints, schedules, sampleRows, packId}`. `app_id` and
//! `installed_at` are plaintext columns (documented leakage, §9.20).
//!
//! **Ids** are `UUIDv5(instance_id, key)`, so a rebuild from the stored answers reproduces the ids of everything
//! the app generated; tune-ups compare three fingerprints per record — generated at install, generated now and
//! on disk — to tell user edits (`touched`, reported as conflicts) from app changes.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::{Arc, LazyLock, Weak};

use emp_crypto::TableTag;
use parking_lot::{Mutex, RwLock};
use rusqlite::{Connection, OptionalExtension, Transaction, params};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

use crate::codec::{Codec, RecordLoc};
use crate::lifeapps::advisor::{self, Insight};
use crate::lifeapps::answers::{AnswerContext, Mode};
use crate::lifeapps::build::{
    self, Build, BuildCtx, DbRec, ExtraRow, Fingerprints, ReminderSchedule, WbRec, fp,
};
use crate::lifeapps::manifest::{LifeAppManifest, TemplateKind};
use crate::lifeapps::metrics::{self, DbData, MetricData, MetricProvider, MetricValue};
use crate::lifeapps::plan::{self, GenerationPlan, PlanDiff, PlanItem, PlanUpdate, Selection};
use crate::lifeapps::recommend::{self, Recommendation};
use crate::lifeapps::{self as la, LifeAppSummary, sample};
use crate::model::sort_key::{key_between, n_keys_between};
use crate::model::{PageKind, PageMeta, VersionReason, VersionTargetKind, ids::new_id};
use crate::query::model::CellValue;
use crate::repo::databases::{db_loc, insert_prop, load_props, load_world_cached};
use crate::repo::docs::{insert_or_replace_doc, load_doc};
use crate::repo::pages::{
    decode_page, insert_page, load_meta, load_page, position_key, write_payload,
};
use crate::repo::rows::{insert_row, load_rows, save_row_payload};
use crate::repo::versions::insert_version;
use crate::repo::views::{insert_view, load_views};
use crate::vault::{Session, StoreEvent};
use crate::{Progress, Result, Store, StoreError};

// ───────────────────────────────────────────────────────────────────────────── DTOs

/// `lifeapp_preview` request.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LifeappPreview {
    /// App id.
    pub app_id: String,
    /// Answers.
    #[serde(default)]
    pub answers: Map<String, Value>,
    /// Mode.
    pub mode: Mode,
    /// Opted-out template keys.
    #[serde(default)]
    pub disabled_keys: Vec<String>,
}

/// `lifeapp_install` request (the IPC layer strips `onEvent` and passes a [`Progress`]).
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LifeappInstall {
    /// App id.
    pub app_id: String,
    /// Answers.
    #[serde(default)]
    pub answers: Map<String, Value>,
    /// Mode.
    pub mode: Mode,
    /// Opted-out template keys.
    #[serde(default)]
    pub disabled_keys: Vec<String>,
    /// Workspace.
    pub workspace_id: String,
    /// Also add sample data.
    #[serde(default)]
    pub sample_data: bool,
}

/// `lifeapp_install` result.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallResult {
    /// New instance.
    pub instance_id: String,
    /// Hub page.
    pub root_page_id: String,
    /// Every created page / database / workbook id.
    pub created: Vec<String>,
}

/// A checklist item of an instance.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct ChecklistState {
    /// Id.
    pub id: String,
    /// Label.
    pub label: String,
    /// Done.
    pub done: bool,
}

/// `LifeAppInstance` (§11.3).
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LifeAppInstance {
    /// Id.
    pub id: String,
    /// App id.
    pub app_id: String,
    /// Manifest version it was installed (or last upgraded) with.
    pub version: String,
    /// Hub page.
    pub root_page_id: String,
    /// Installed at.
    pub installed_at: i64,
    /// A newer manifest is available.
    pub upgrade_available: bool,
    /// Detached.
    pub detached: bool,
    /// Checklist.
    pub checklist: Vec<ChecklistState>,
    /// Sample rows added by the app (at install or with "Add sample data") are still there: the app menu offers
    /// "Remove sample data" instead of "Add sample data".
    pub has_sample_data: bool,
}

/// `lifeapp_tuneup_apply` result.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct TuneupResult {
    /// Created or changed record ids.
    pub changed: Vec<String>,
}

/// `lifeapp_sample_data` result.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct SampleResult {
    /// Rows added or removed.
    pub rows: usize,
}

/// Stored instance payload.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstancePayload {
    /// Payload version.
    pub v: u32,
    /// Manifest version.
    pub manifest_version: String,
    /// Answers the user gave (unresolved).
    #[serde(default)]
    pub answers: Map<String, Value>,
    /// Wizard mode.
    #[serde(default = "quick")]
    pub mode: Mode,
    /// Opted-out keys.
    #[serde(default)]
    pub disabled_keys: Vec<String>,
    /// Record key → id.
    #[serde(default)]
    pub key_map: BTreeMap<String, String>,
    /// Record id → fields the user changed since generation.
    #[serde(default)]
    pub touched: BTreeMap<String, Vec<String>>,
    /// Rule id → muted until (`null` = until unmuted).
    #[serde(default)]
    pub muted: BTreeMap<String, Option<i64>>,
    /// Detached.
    #[serde(default)]
    pub detached: bool,
    /// Hub page.
    pub root_page_id: String,
    /// Item id → done at.
    #[serde(default)]
    pub checklist: BTreeMap<String, i64>,
    /// Fingerprints of the generated records.
    #[serde(default)]
    pub fingerprints: Fingerprints,
    /// Reminder id → re-arming schedule.
    #[serde(default)]
    pub schedules: BTreeMap<String, StoredSchedule>,
    /// Sample row ids.
    #[serde(default)]
    pub sample_rows: Vec<String>,
    /// Pack used for `pack.*`.
    #[serde(default)]
    pub pack_id: Option<String>,
    /// Vault-open upgrade level applied ([`crate::lifeapps::upkeep::UPGRADE_LEVEL`]; 0 = installed before 1.0).
    #[serde(default)]
    pub upgraded: u32,
    /// Tasks: completed recurring task id → the next occurrence the upkeep created for it, so reopening the
    /// completed one takes the next one back ([`crate::lifeapps::upkeep`]).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub respawns: BTreeMap<String, Respawn>,
    /// Spreadsheet Studio: ordinary spreadsheets made from its templates (newest last), read by its lint metrics
    /// and its "Fill in the inputs" checklist item.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub workbooks: Vec<String>,
    /// Record id → the local day (`YYYY-MM-DD`) the app first made it, for the records whose values read the day
    /// ([`build::Build::dated`]: a habit's Started, a scheduled bill's first day, a repeating reminder's first day).
    /// Rebuilds read those values from that day, so a tune-up on a later day neither lists the record nor re-stamps
    /// it (r5-apps-today). A record the app made before this was kept reads the day the app was set up.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub made_on: BTreeMap<String, String>,
}

/// The next occurrence created when a recurring task was completed.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Respawn {
    /// The new task's row id.
    pub next: String,
    /// The repeat rule the completed task handed over (a `RecurrenceValue`).
    pub rule: Value,
    /// When (ms).
    pub at: i64,
}

fn quick() -> Mode {
    Mode::Quick
}

/// A recurring reminder's schedule with what it needs to be re-armed.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredSchedule {
    /// Schedule.
    #[serde(flatten)]
    pub schedule: ReminderSchedule,
    /// Target kind (`page|row`).
    pub target_kind: String,
    /// Target id.
    pub target_id: String,
    /// Text.
    pub text: String,
}

// ───────────────────────────────────────────────────────────────────────────── process-wide registries

static PACKS: LazyLock<RwLock<BTreeMap<String, Value>>> =
    LazyLock::new(|| RwLock::new(BTreeMap::new()));
static PROVIDER: LazyLock<RwLock<Option<Arc<dyn MetricProvider>>>> =
    LazyLock::new(|| RwLock::new(None));

struct CacheEntry {
    session: Weak<Session>,
    instance: String,
    signature: String,
    values: BTreeMap<String, MetricValue>,
}

/// Metric cache: in memory only, tied to the unlocked session (dropped with it).
static METRIC_CACHE: LazyLock<Mutex<Vec<CacheEntry>>> = LazyLock::new(|| Mutex::new(Vec::new()));

const MAX_CACHE: usize = 64;

/// What metric functions read for one instance, at one signature (see [`Store::metric_data`]).
struct DataEntry {
    session: Weak<Session>,
    instance: String,
    signature: String,
    data: Arc<MetricData>,
}

/// Metric data cache (rows are shared with the database cache): in memory only, tied to the unlocked session.
static DATA_CACHE: LazyLock<Mutex<Vec<DataEntry>>> = LazyLock::new(|| Mutex::new(Vec::new()));

const MAX_DATA_CACHE: usize = 32;

/// Drops every lifeapps cache of decrypted data: metric values, metric data (rows shared with the database cache)
/// and the Tasks / Habits views. Call on lock (lock hygiene: nothing decoded outlives the session); entries of an
/// ended session are otherwise only dropped on the next miss.
pub fn drop_caches() {
    METRIC_CACHE.lock().clear();
    DATA_CACHE.lock().clear();
    crate::lifeapps::views::drop_cache();
}

/// Metric functions that read the clock (not only the day): their results move every minute.
const CLOCK_FNS: &[&str] = &["port.days_since_install"];

/// Apps whose hub is the app itself (Money, Investments, Taxes): they can't be detached (see `lifeapp_detach`).
const FINANCE_HUBS: &[&str] = &["money-hq", "portfolio", "tax-organizer"];

fn reads_clock(m: &LifeAppManifest) -> bool {
    m.metrics
        .iter()
        .any(|x| x.func.as_deref().is_some_and(|f| CLOCK_FNS.contains(&f)))
}

/// `(schema_rev, data_rev)` of a live database (`None` when it is gone or in the Trash).
pub(crate) fn live_db_revs(c: &Connection, id: &str) -> Result<Option<(i64, i64)>> {
    Ok(c.prepare_cached(
        "SELECT d.schema_rev, d.data_rev FROM databases d JOIN pages p ON p.id = d.id \
             WHERE d.id = ?1 AND p.deleted_at IS NULL",
    )?
    .query_row([id], |r| Ok((r.get(0)?, r.get(1)?)))
    .optional()?)
}

fn loc(id: &str, rev: i64) -> RecordLoc {
    RecordLoc::row(
        TableTag::LifeappInstances,
        id,
        u64::try_from(rev).unwrap_or(0),
    )
}

pub(crate) struct InstanceRow {
    pub(crate) id: String,
    pub(crate) workspace_id: String,
    pub(crate) app_id: String,
    pub(crate) installed_at: i64,
    pub(crate) rev: i64,
    pub(crate) payload: InstancePayload,
}

pub(crate) fn load_instance(
    conn: &Connection,
    codec: &Codec,
    id: &str,
) -> Result<Option<InstanceRow>> {
    let raw: Option<(String, String, i64, i64, i64, Vec<u8>)> = conn
        .prepare_cached("SELECT workspace_id, app_id, installed_at, rev, enc, payload FROM lifeapp_instances WHERE id = ?1")?
        .query_row([id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)))
        .optional()?;
    raw.map(|(ws, app, at, rev, enc, payload)| {
        Ok(InstanceRow {
            id: id.to_owned(),
            workspace_id: ws,
            app_id: app,
            installed_at: at,
            rev,
            payload: codec.decode(&loc(id, rev), enc, &payload)?,
        })
    })
    .transpose()
}

pub(crate) fn list_instances(
    conn: &Connection,
    codec: &Codec,
    ws: Option<&str>,
) -> Result<Vec<InstanceRow>> {
    let mut st = conn.prepare_cached(
        "SELECT id, workspace_id FROM lifeapp_instances ORDER BY installed_at, id",
    )?;
    let ids: Vec<(String, String)> = st
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<rusqlite::Result<_>>()?;
    let mut out = Vec::new();
    for (id, w) in ids {
        if ws.is_some_and(|x| x != w) {
            continue;
        }
        match load_instance(conn, codec, &id) {
            Ok(Some(r)) => out.push(r),
            Ok(None) | Err(StoreError::Damaged { .. }) => {}
            Err(e) => return Err(e),
        }
    }
    Ok(out)
}

/// Whether any of `ids` is a row that is still there (not in Trash, not purged). Stops at the first one.
fn any_live_row(conn: &Connection, ids: &[String]) -> Result<bool> {
    let mut st =
        conn.prepare_cached("SELECT 1 FROM db_rows WHERE id = ?1 AND deleted_at IS NULL")?;
    for id in ids {
        if st.exists([id])? {
            return Ok(true);
        }
    }
    Ok(false)
}

pub(crate) fn save_instance(
    tx: &Connection,
    codec: &Codec,
    row: &InstanceRow,
    p: &InstancePayload,
) -> Result<()> {
    let rev = row.rev + 1;
    let e = codec.encode(&loc(&row.id, rev), p)?;
    tx.prepare_cached(
        "UPDATE lifeapp_instances SET rev = ?2, enc = ?3, payload = ?4 WHERE id = ?1",
    )?
    .execute(params![row.id, rev, e.enc, e.payload])?;
    Ok(())
}

pub(crate) fn manifest_of(app_id: &str) -> Result<&'static LifeAppManifest> {
    la::manifest(app_id).ok_or(StoreError::NotFound("app"))
}

/// Derived pack fields for Tax Organizer: `selectedDocuments` (the pack's document list filtered by the income,
/// event and deduction answers, with `expectedBy` dates in the filing year) and `estimatedPeriods`.
pub(crate) fn derive_pack(pack: &Value, answers: &Map<String, Value>) -> Value {
    let mut p = pack.clone();
    let chips = |k: &str| -> BTreeSet<String> {
        answers
            .get(k)
            .and_then(Value::as_array)
            .map(|a| {
                a.iter()
                    .filter_map(Value::as_str)
                    .map(str::to_owned)
                    .collect()
            })
            .unwrap_or_default()
    };
    let (income, events) = (chips("income"), chips("events"));
    let deduction = answers
        .get("deductions")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned();
    let matches = |cond: &str| {
        cond.split('|').any(|c| match c.split_once(':') {
            Some(("income", v)) => income.contains(v),
            Some(("event", v)) => events.contains(v),
            Some(("deduction", v)) => deduction == v || deduction == "itemized" && v == "itemized",
            _ => false,
        })
    };
    let year = pack.get("year").and_then(Value::as_i64).unwrap_or(0);
    let expected = pack.get("expectedBy").cloned().unwrap_or(Value::Null);
    let mut docs = Vec::new();
    let mut seen = BTreeSet::new();
    for group in pack
        .get("documents")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default()
    {
        let tags = |k: &str| group.get(k).and_then(Value::as_str).unwrap_or_default();
        if !matches(tags("when")) || matches(tags("unless")) {
            continue;
        }
        for d in group
            .get("docs")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default()
        {
            let Some(name) = d.as_str() else { continue };
            if !seen.insert(name.to_owned()) {
                continue;
            }
            let by = expected
                .get(name)
                .and_then(Value::as_str)
                .map(|md| format!("{}-{md}", year + 1));
            docs.push(json!({"name": name, "expectedBy": by, "key": crate::lifeapps::metrics::norm(name)}));
        }
    }
    if let Value::Object(o) = &mut p {
        o.insert("selectedDocuments".into(), Value::Array(docs));
        let periods = pack
            .get("estimated")
            .and_then(|e| e.get("periods"))
            .cloned()
            .unwrap_or(Value::Array(Vec::new()));
        o.insert("estimatedPeriods".into(), periods);
    }
    p
}

/// The pack of an instance: `answers` are the user's answers; the pack is derived from them after defaults and
/// recommendations are applied (quick mode leaves most steps unanswered).
pub(crate) fn pack_for(
    m: &LifeAppManifest,
    user: &Map<String, Value>,
    mode: Mode,
    today: chrono::NaiveDate,
) -> (Option<String>, Option<Value>) {
    if m.id != "tax-organizer" {
        return (None, None);
    }
    let resolved = crate::lifeapps::answers::resolve(m, user, mode, today)
        .map(|r| r.answers)
        .unwrap_or_else(|_| user.clone());
    let answers = &resolved;
    let j = answers.get("jurisdiction");
    let country = j
        .and_then(|j| j.get("country"))
        .and_then(Value::as_str)
        .unwrap_or("US")
        .to_lowercase();
    let year = j.and_then(|j| j.get("year")).and_then(Value::as_i64);
    let packs = PACKS.read();
    let pick = |id: &str| packs.get(id).map(|v| (id.to_owned(), v.clone()));
    let found = year
        .and_then(|y| pick(&format!("{country}-federal-{y}")))
        .or_else(|| {
            packs
                .iter()
                .filter(|(_, v)| {
                    v.get("country")
                        .and_then(Value::as_str)
                        .is_some_and(|c| c.eq_ignore_ascii_case(&country))
                })
                .max_by_key(|(_, v)| v.get("year").and_then(Value::as_i64).unwrap_or(0))
                .map(|(k, v)| (k.clone(), v.clone()))
        })
        .or_else(|| pick("generic"));
    match found {
        Some((id, v)) => (Some(id), Some(derive_pack(&v, answers))),
        None => (None, None),
    }
}

// ───────────────────────────────────────────────────────────────────────────── writing builds

fn db_insert(
    tx: &Connection,
    codec: &Codec,
    d: &DbRec,
    ws: &str,
    sort_key: &str,
    now: i64,
) -> Result<()> {
    insert_page(
        tx,
        codec,
        &d.id,
        ws,
        d.parent_id.as_deref(),
        PageKind::Database,
        sort_key,
        &d.page,
        now,
    )?;
    let e = codec.encode(&db_loc(&d.id, 1), &d.db)?;
    tx.prepare_cached("INSERT INTO databases (id, schema_rev, data_rev, rev, enc, payload) VALUES (?1, 1, 1, 1, ?2, ?3)")?
        .execute(params![d.id, e.enc, e.payload])?;
    for p in &d.props {
        insert_prop(tx, codec, &d.id, &p.id, &p.sort_key, &p.payload)?;
    }
    for v in &d.views {
        insert_view(tx, codec, &d.id, &v.id, &v.sort_key, &v.payload)?;
    }
    for r in &d.rows {
        insert_row(tx, codec, &d.id, &r.id, &r.sort_key, &r.payload, now)?;
    }
    Ok(())
}

fn wb_write_rows(tx: &Connection, codec: &Codec, w: &WbRec) -> Result<()> {
    let e = codec.encode(
        &RecordLoc::row(TableTag::Workbooks, &w.id, 1),
        &w.rows.workbook,
    )?;
    tx.prepare_cached(
        "INSERT INTO workbooks (id, rev, enc, payload) VALUES (?1, 1, ?2, ?3)
         ON CONFLICT(id) DO UPDATE SET rev = workbooks.rev + 1, enc = excluded.enc, payload = excluded.payload",
    )?
    .execute(params![w.id, e.enc, e.payload])?;
    // On rewrite the workbook rev was bumped; re-encode with the stored rev.
    let rev: i64 = tx.query_row("SELECT rev FROM workbooks WHERE id = ?1", [&w.id], |r| {
        r.get(0)
    })?;
    if rev != 1 {
        let e = codec.encode(
            &RecordLoc::row(TableTag::Workbooks, &w.id, u64::try_from(rev).unwrap_or(0)),
            &w.rows.workbook,
        )?;
        tx.prepare_cached("UPDATE workbooks SET enc = ?2, payload = ?3 WHERE id = ?1")?
            .execute(params![w.id, e.enc, e.payload])?;
    }
    for (sid, key, sp) in &w.rows.sheets {
        let e = codec.encode(&RecordLoc::row(TableTag::Sheets, sid, 1), sp)?;
        tx.prepare_cached("INSERT INTO sheets (id, workbook_id, sort_key, rev, enc, payload) VALUES (?1, ?2, ?3, 1, ?4, ?5)")?
            .execute(params![sid, w.id, key, e.enc, e.payload])?;
    }
    for (sid, band, bp) in &w.rows.bands {
        let e = codec.encode(&RecordLoc::sheet_band(sid, *band, 1)?, bp)?;
        tx.prepare_cached("INSERT INTO sheet_bands (sheet_id, band, rev, enc, payload) VALUES (?1, ?2, 1, ?3, ?4)")?
            .execute(params![sid, band, e.enc, e.payload])?;
    }
    Ok(())
}

pub(crate) fn wb_insert(
    tx: &Connection,
    codec: &Codec,
    w: &WbRec,
    ws: &str,
    sort_key: &str,
    now: i64,
) -> Result<()> {
    insert_page(
        tx,
        codec,
        &w.id,
        ws,
        w.parent_id.as_deref(),
        PageKind::Sheet,
        sort_key,
        &w.page,
        now,
    )?;
    wb_write_rows(tx, codec, w)
}

fn reminder_insert(tx: &Connection, codec: &Codec, r: &build::RemRec) -> Result<()> {
    let e = codec.encode(&RecordLoc::row(TableTag::Reminders, &r.id, 1), &r.payload)?;
    tx.prepare_cached(
        "INSERT INTO reminders (id, fire_at, fired_at, rev, enc, payload) VALUES (?1, ?2, NULL, 1, ?3, ?4)",
    )?
    .execute(params![r.id, r.fire_at, e.enc, e.payload])?;
    Ok(())
}

/// The days the dated records of `b` were made, as the instance keeps them (`madeOn`).
fn made_on_of(b: &Build) -> BTreeMap<String, String> {
    b.dated
        .iter()
        .map(|(id, d)| (id.clone(), d.day.format("%Y-%m-%d").to_string()))
        .collect()
}

/// The day each record of `inst` was first made, for a rebuild ([`BuildCtx::made_on`]): the day the instance kept,
/// else (a record made before the days were kept) the day the app was set up.
fn made_on_for(inst: &InstanceRow, tz: chrono_tz::Tz) -> BTreeMap<String, chrono::NaiveDate> {
    let installed = chrono::DateTime::<chrono::Utc>::from_timestamp_millis(inst.installed_at)
        .map(|d| d.with_timezone(&tz).date_naive());
    inst.payload
        .fingerprints
        .keys()
        .filter_map(|id| {
            let day = inst
                .payload
                .made_on
                .get(id)
                .and_then(|d| chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d").ok())
                .or(installed)?;
            Some((id.clone(), day))
        })
        .collect()
}

/// Whether `fire_at` is where schedule `s` puts its reminder in `tz` (an occurrence of its rule less its lead days,
/// within the hour a daylight-saving change can shift it): a repeating reminder that fired and was re-armed is
/// still as the app made it, never a change of yours.
fn on_schedule(s: &build::ReminderSchedule, fire_at: i64, tz: chrono_tz::Tz) -> bool {
    const HOUR: i64 = 3_600_000;
    let Ok(rule) = crate::life::recurrence::Rule::parse(&s.rrule, &s.dtstart, Some(tz.name()))
    else {
        return false;
    };
    let occ = fire_at + s.days_before * 86_400_000;
    crate::life::recurrence::next_after_ms(
        &rule,
        occ - 2 * HOUR,
        crate::query::model::RecurrenceMode::Schedule,
    )
    .is_some_and(|n| (n - occ).abs() <= HOUR)
}

/// A row's values as a tune-up writes them over `cur`: the generated `values`, but the cells filled from the day
/// the row was made (`day_props`) stay as the row has them (a habit's Started; a schedule keeps its first day and
/// takes the new rule), so a tune-up never re-stamps them (r5-apps-today).
fn merge_row_values(
    cur: &mut BTreeMap<String, crate::query::CellValue>,
    values: &BTreeMap<String, crate::query::CellValue>,
    day_props: &[String],
) {
    use crate::query::CellValue;
    for (k, v) in values {
        let kept = if day_props.contains(k) {
            match (cur.get(k), v) {
                (Some(CellValue::Date { v: Some(d) }), CellValue::Date { .. }) => {
                    Some(CellValue::Date { v: Some(d.clone()) })
                }
                (
                    Some(CellValue::Recurrence { v: Some(old) }),
                    CellValue::Recurrence { v: Some(new) },
                ) => {
                    let mut r = new.clone();
                    r.dtstart.clone_from(&old.dtstart);
                    Some(CellValue::Recurrence { v: Some(r) })
                }
                _ => None,
            }
        } else {
            None
        };
        cur.insert(k.clone(), kept.unwrap_or_else(|| v.clone()));
    }
}

fn schedules_of(b: &Build) -> BTreeMap<String, StoredSchedule> {
    b.reminders
        .iter()
        .filter_map(|r| {
            r.schedule.clone().map(|s| {
                (
                    r.id.clone(),
                    StoredSchedule {
                        schedule: s,
                        target_kind: serde_json::to_value(r.payload.target_kind)
                            .ok()
                            .and_then(|v| v.as_str().map(str::to_owned))
                            .unwrap_or_else(|| "page".into()),
                        target_id: r.payload.target_id.clone(),
                        text: r.payload.text.clone(),
                    },
                )
            })
        })
        .collect()
}

/// Writes a whole build (fresh install) with its hub under `root_parent` (top level when `None`). Returns created
/// page ids.
fn write_build(
    tx: &Connection,
    codec: &Codec,
    ws: &str,
    b: &Build,
    root_parent: Option<&str>,
    now: i64,
) -> Result<Vec<String>> {
    // Sort keys: the hub goes after the last page of its parent (or the workspace's last root page); children in
    // manifest order.
    let root_key = position_key(tx, ws, root_parent, None, None, None)?;
    let mut keys: BTreeMap<String, String> = BTreeMap::new();
    for children in b.children.values() {
        for (id, k) in children
            .iter()
            .zip(n_keys_between(None, None, children.len())?)
        {
            keys.insert(id.clone(), k);
        }
    }
    let root_id = b.key_map.get(&b.root_key).cloned();
    let key_of = |id: &str, parent: Option<&String>| -> String {
        if parent.is_none() || root_id.as_deref() == Some(id) {
            root_key.clone()
        } else {
            keys.get(id).cloned().unwrap_or_else(|| "V".into())
        }
    };
    let mut created = Vec::new();
    for p in &b.pages {
        insert_page(
            tx,
            codec,
            &p.id,
            ws,
            p.parent_id.as_deref(),
            p.kind,
            &key_of(&p.id, p.parent_id.as_ref()),
            &p.payload,
            now,
        )?;
        insert_or_replace_doc(tx, codec, &p.id, "page", &p.doc, 1, now)?;
        created.push(p.id.clone());
    }
    for d in &b.dbs {
        db_insert(tx, codec, d, ws, &key_of(&d.id, d.parent_id.as_ref()), now)?;
        created.push(d.id.clone());
    }
    for w in &b.workbooks {
        wb_insert(tx, codec, w, ws, &key_of(&w.id, w.parent_id.as_ref()), now)?;
        created.push(w.id.clone());
    }
    for r in &b.reminders {
        reminder_insert(tx, codec, r)?;
    }
    Ok(created)
}

// ───────────────────────────────────────────────────────────────────────────── on-disk fingerprints

/// The cells of a row the app made that hold links arriving from other rows: the far side of each two-way relation
/// the app leaves empty in that row. Filing a transaction under the Checking account the app made adds it to the
/// account's `Transactions`, which is no edit of the account, so its fingerprint takes those cells as the app wrote
/// them and a tune-up does not call the account yours.
fn as_made_links(
    d: &DbRec,
    made: &build::RowRec,
    values: &mut BTreeMap<String, crate::query::CellValue>,
) {
    use crate::query::CellValue;
    use crate::query::config::HasConfig;
    for p in &d.props {
        if p.payload.relation().dual_prop().is_none() {
            continue;
        }
        match made.payload.values.get(&p.id) {
            Some(CellValue::Relation { v }) if !v.is_empty() => {}
            Some(v) => {
                values.insert(p.id.clone(), v.clone());
            }
            None => {
                values.remove(&p.id);
            }
        }
    }
}

/// The values of a generated row as they are on disk, links the app did not make left out; `None` when `id` is no row of
/// `b`, or the row is gone.
pub(crate) fn disk_row_values(
    tx: &Connection,
    codec: &Codec,
    b: &Build,
    id: &str,
) -> Result<Option<BTreeMap<String, CellValue>>> {
    let Some((d, made)) = b
        .dbs
        .iter()
        .find_map(|d| d.rows.iter().find(|r| r.id == id).map(|r| (d, r)))
    else {
        return Ok(None);
    };
    let Some((row, _, deleted)) = crate::repo::rows::load_row(tx, codec, id)? else {
        return Ok(None);
    };
    if deleted.is_some() {
        return Ok(None);
    }
    let mut values = row.payload.values;
    as_made_links(d, made, &mut values);
    Ok(Some(values))
}

pub(crate) fn disk_fingerprint(
    tx: &Connection,
    codec: &Codec,
    b: &Build,
    id: &str,
) -> Result<Option<BTreeMap<String, String>>> {
    if b.pages.iter().any(|p| p.id == id) || b.workbooks.iter().any(|w| w.id == id) {
        let Some(row) = load_page(tx, id)? else {
            return Ok(None);
        };
        if row.deleted_at.is_some() {
            return Ok(None);
        }
        let payload = decode_page(codec, &row)?;
        if row.kind == "sheet" {
            let mut bands = Vec::new();
            let mut st = tx.prepare_cached("SELECT s.id, b.band, b.rev, b.enc, b.payload FROM sheets s JOIN sheet_bands b ON b.sheet_id = s.id WHERE s.workbook_id = ?1 ORDER BY s.sort_key, s.id, b.band")?;
            let raw: Vec<(String, u32, i64, i64, Vec<u8>)> = st
                .query_map([id], |r| {
                    Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
                })?
                .collect::<rusqlite::Result<_>>()?;
            for (sid, band, rev, enc, p) in raw {
                let bp: crate::repo::workbooks::BandPayload = codec.decode(
                    &RecordLoc::sheet_band(&sid, band, u64::try_from(rev).unwrap_or(0))?,
                    enc,
                    &p,
                )?;
                bands.push((sid, band, bp));
            }
            // Generated order: the build lists sheets in tab order, which is the sort-key order on disk.
            return Ok(Some(fp::workbook(&payload.title, &bands)));
        }
        let doc = load_doc(tx, codec, id)?.map(|d| d.0);
        return Ok(Some(fp::page(&payload.title, doc.as_ref())));
    }
    if let Some(d) = b.dbs.iter().find(|d| d.id == id) {
        let Some(row) = load_page(tx, id)? else {
            return Ok(None);
        };
        if row.deleted_at.is_some() {
            return Ok(None);
        }
        let title = decode_page(codec, &row)?.title;
        let props = load_props(tx, codec, id, false)?;
        let mut gp = Vec::new();
        for p in &d.props {
            if let Some(x) = props.iter().find(|x| x.id == p.id) {
                gp.push((x.id.clone(), x.payload.clone()));
            }
        }
        let views = load_views(tx, codec, id)?;
        let gv: Vec<(String, crate::query::model::ViewPayload)> = d
            .views
            .iter()
            .filter_map(|v| {
                views
                    .iter()
                    .find(|x| x.id == v.id)
                    .map(|x| (x.id.clone(), crate::repo::views::view_payload(x)))
            })
            .collect();
        let pr: Vec<(&str, &crate::query::model::PropertyPayload)> =
            gp.iter().map(|(a, b)| (a.as_str(), b)).collect();
        let vr: Vec<(&str, &crate::query::model::ViewPayload)> =
            gv.iter().map(|(a, b)| (a.as_str(), b)).collect();
        return Ok(Some(fp::database(&title, &pr, &vr)));
    }
    if let Some(values) = disk_row_values(tx, codec, b, id)? {
        return Ok(Some(fp::row(&values)));
    }
    if b.reminders.iter().any(|r| r.id == id) {
        let raw: Option<(i64, i64, i64, Vec<u8>)> = tx
            .prepare_cached("SELECT fire_at, rev, enc, payload FROM reminders WHERE id = ?1")?
            .query_row([id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
            .optional()?;
        let Some((fire_at, rev, enc, payload)) = raw else {
            return Ok(None);
        };
        let p: crate::repo::reminders::ReminderPayload = codec.decode(
            &RecordLoc::row(TableTag::Reminders, id, u64::try_from(rev).unwrap_or(0)),
            enc,
            &payload,
        )?;
        return Ok(Some(fp::reminder(&p.text, fire_at)));
    }
    Ok(None)
}

/// One record's comparison for a tune-up.
struct Change {
    key: String,
    id: String,
    fields: Vec<String>,
    conflict: bool,
}

struct Diff {
    add: Vec<String>,
    changes: Vec<Change>,
    keep: Vec<String>,
    touched: BTreeMap<String, Vec<String>>,
}

fn record_ids(b: &Build) -> Vec<(String, String)> {
    let mut v = Vec::new();
    for p in &b.pages {
        v.push((p.key.clone(), p.id.clone()));
    }
    for d in &b.dbs {
        v.push((d.key.clone(), d.id.clone()));
        for r in &d.rows {
            v.push((r.key.clone(), r.id.clone()));
        }
    }
    for w in &b.workbooks {
        v.push((w.key.clone(), w.id.clone()));
    }
    for r in &b.reminders {
        v.push((format!("reminder:{}", r.key), r.id.clone()));
    }
    v
}

/// Spreadsheets made from Spreadsheet Studio templates that its metrics read (the newest).
const STUDIO_METRIC_WORKBOOKS: usize = 8;

/// The spreadsheet template Spreadsheet Studio's setup makes for these resolved answers (`intent`, which defaults
/// to `blank`), or `None` for another app or for "Import a file".
pub(crate) fn studio_intent(m: &LifeAppManifest, resolved: &Map<String, Value>) -> Option<String> {
    if m.id != "spreadsheet-studio" {
        return None;
    }
    let intent = resolved.get("intent").and_then(Value::as_str)?;
    studio_template(m, intent).then(|| intent.to_owned())
}

/// Adds the spreadsheet Spreadsheet Studio's setup makes (`wb_<intent>`, titled as the template) to a preview plan.
fn push_studio_sheet(m: &LifeAppManifest, p: &mut GenerationPlan, intent: &str) {
    let key = format!("wb_{intent}");
    let Some(title) = m.template(&key).and_then(|t| t.title().ok()) else {
        return;
    };
    p.items.push(PlanItem {
        key,
        kind: "sheet".into(),
        title,
        parent_key: None,
        optional: false,
        enabled: true,
        count: None,
    });
    *p.counts.entry("sheet".into()).or_default() += 1;
}

/// Whether `intent` names a Spreadsheet Studio spreadsheet template (`wb_<intent>`; "import" is not one).
pub(crate) fn studio_template(m: &LifeAppManifest, intent: &str) -> bool {
    intent != "import"
        && m.step("intent")
            .and_then(|st| st.options.as_ref())
            .is_some_and(|o| o.iter().any(|o| o.value == intent))
        && m.template(&format!("wb_{intent}")).is_some()
}

/// Generated databases the app cannot work without (non-optional database templates) that are in the Trash or
/// gone. A tune-up brings them back: trashed ones are restored with their rows, purged ones are created again.
fn missing_core_dbs(
    tx: &Connection,
    m: &LifeAppManifest,
    b: &Build,
) -> Result<Vec<(String, String, bool)>> {
    let mut out = Vec::new();
    for d in &b.dbs {
        let core = m
            .template(&d.key)
            .is_some_and(|t| t.kind == TemplateKind::Database && !t.optional);
        if !core {
            continue;
        }
        match load_page(tx, &d.id)? {
            None => out.push((d.key.clone(), d.id.clone(), false)),
            Some(r) if r.deleted_at.is_some() => out.push((d.key.clone(), d.id.clone(), true)),
            Some(_) => {}
        }
    }
    Ok(out)
}

/// What a tune-up does with a record the new answers no longer make.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Gone {
    /// A page, database or spreadsheet: moved to the Trash (a later tune-up that makes it again restores it).
    Trash,
    /// A database row: deleted (a later tune-up that makes it again adds it afresh).
    Row,
    /// A reminder still to come: deleted.
    Reminder,
}

/// A record the app made for the answers it has that the tune-up's answers no longer make.
struct Outdated {
    item: PlanItem,
    id: String,
    /// The database of a row.
    db: Option<String>,
    /// What the tune-up does with it; `None` when it stays (changed or added to by the user, or used by other items).
    gone: Option<Gone>,
}

/// The title a generated row is made with (the text of its database's primary property).
fn made_row_title(b: &Build, key: &str) -> Option<String> {
    b.dbs
        .iter()
        .find_map(|d| d.rows.iter().find(|r| r.key == key).map(|r| (d, r)))
        .and_then(|(d, r)| r.payload.values.get(&d.db.primary_prop_id))
        .map(crate::query::cells::plain_text)
        .filter(|t| !t.trim().is_empty())
}

/// Records `old` (a build of the answers the instance has) makes and `new` (the tune-up's answers) does not
/// (fix2c-apps r2: Taxes tuned up from the United States to Canada kept its IRS deadline reminders, the US deadline
/// rows, the W-2 and the federal pages). Reminders still to come go (repeating ones too); fired one-off reminders are
/// history and are left alone. A row, page, database or spreadsheet goes only as the app made it: unchanged since
/// (its generation fingerprint), with no rows or pages the user added to it, and when no database the app keeps
/// relates to it (rows of a database other databases link to stay, since items may use them). Everything else that
/// is still there stays, and the review says so.
fn outdated(
    tx: &Connection,
    codec: &Codec,
    m: &LifeAppManifest,
    inst: &InstancePayload,
    old: &Build,
    new: &Build,
) -> Result<Vec<Outdated>> {
    let made: BTreeSet<String> = record_ids(new).into_iter().map(|(_, id)| id).collect();
    let as_made = |id: &str, disk: &BTreeMap<String, String>| {
        inst.fingerprints
            .get(id)
            .is_some_and(|g| !g.is_empty() && g.iter().all(|(f, h)| disk.get(f) == Some(h)))
    };
    // Databases the kept ones relate to.
    let linked: BTreeSet<&str> = new
        .dbs
        .iter()
        .flat_map(|d| d.props.iter())
        .filter_map(|p| {
            p.payload
                .config
                .get("targetDatabaseId")
                .and_then(Value::as_str)
        })
        .collect();
    // Pages, databases and spreadsheets on their way out (a page whose only sub-pages also go can go).
    let leaving: BTreeSet<&str> = old
        .pages
        .iter()
        .map(|p| p.id.as_str())
        .chain(old.dbs.iter().map(|d| d.id.as_str()))
        .chain(old.workbooks.iter().map(|w| w.id.as_str()))
        .filter(|id| !made.contains(*id))
        .collect();
    let others_inside = |id: &str| -> Result<bool> {
        let mut st =
            tx.prepare_cached("SELECT id FROM pages WHERE parent_id = ?1 AND deleted_at IS NULL")?;
        let kids: Vec<String> = st
            .query_map([id], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        Ok(kids.iter().any(|k| !leaving.contains(k.as_str())))
    };
    let title_of = |id: &str, made_title: &str| -> Result<String> {
        Ok(match load_page(tx, id)? {
            Some(r) => decode_page(codec, &r)?.title,
            None => made_title.to_owned(),
        })
    };
    let item = |key: &str, kind: &str, title: String, parent: Option<String>| PlanItem {
        key: key.to_owned(),
        kind: kind.to_owned(),
        title,
        parent_key: parent,
        optional: false,
        enabled: true,
        count: None,
    };
    let mut out = Vec::new();
    for p in old.pages.iter().filter(|p| !made.contains(&p.id)) {
        if !inst.fingerprints.contains_key(&p.id) {
            continue;
        }
        let Some(disk) = disk_fingerprint(tx, codec, old, &p.id)? else {
            continue;
        };
        let go = as_made(&p.id, &disk) && !others_inside(&p.id)?;
        let kind = if p.kind == PageKind::Dashboard {
            "dashboard"
        } else {
            "page"
        };
        out.push(Outdated {
            item: item(&p.key, kind, title_of(&p.id, &p.payload.title)?, None),
            id: p.id.clone(),
            db: None,
            gone: go.then_some(Gone::Trash),
        });
    }
    for w in old.workbooks.iter().filter(|w| !made.contains(&w.id)) {
        if !inst.fingerprints.contains_key(&w.id) {
            continue;
        }
        let Some(disk) = disk_fingerprint(tx, codec, old, &w.id)? else {
            continue;
        };
        let go = as_made(&w.id, &disk) && !others_inside(&w.id)?;
        out.push(Outdated {
            item: item(&w.key, "sheet", title_of(&w.id, &w.page.title)?, None),
            id: w.id.clone(),
            db: None,
            gone: go.then_some(Gone::Trash),
        });
    }
    for d in &old.dbs {
        if made.contains(&d.id) {
            // A database the app keeps: the rows the new answers no longer make.
            for r in d.rows.iter().filter(|r| !made.contains(&r.id)) {
                if !inst.fingerprints.contains_key(&r.id) {
                    continue;
                }
                let Some(disk) = disk_fingerprint(tx, codec, old, &r.id)? else {
                    continue;
                };
                let title = crate::repo::rows::load_row(tx, codec, &r.id)?
                    .and_then(|(row, _, _)| {
                        row.payload
                            .values
                            .get(&d.db.primary_prop_id)
                            .map(crate::query::cells::plain_text)
                    })
                    .filter(|t| !t.trim().is_empty())
                    .or_else(|| made_row_title(old, &r.key))
                    .unwrap_or_default();
                let go = as_made(&r.id, &disk) && !linked.contains(d.id.as_str());
                out.push(Outdated {
                    item: item(&r.key, "row", title, Some(d.key.clone())),
                    id: r.id.clone(),
                    db: Some(d.id.clone()),
                    gone: go.then_some(Gone::Row),
                });
            }
            continue;
        }
        if !inst.fingerprints.contains_key(&d.id) {
            continue;
        }
        let Some(disk) = disk_fingerprint(tx, codec, old, &d.id)? else {
            continue;
        };
        // Every row still in it is one the app made (at setup, or sample data), unchanged.
        let rows: Vec<String> = {
            let mut st = tx.prepare_cached(
                "SELECT id FROM db_rows WHERE database_id = ?1 AND deleted_at IS NULL",
            )?;
            st.query_map([&d.id], |r| r.get(0))?
                .collect::<rusqlite::Result<_>>()?
        };
        let mut own = true;
        for rid in &rows {
            let ok = inst.sample_rows.contains(rid)
                || (d.rows.iter().any(|r| &r.id == rid)
                    && disk_fingerprint(tx, codec, old, rid)?.is_some_and(|f| as_made(rid, &f)));
            if !ok {
                own = false;
                break;
            }
        }
        let go = own
            && as_made(&d.id, &disk)
            && !linked.contains(d.id.as_str())
            && !others_inside(&d.id)?;
        out.push(Outdated {
            item: item(&d.key, "database", title_of(&d.id, &d.page.title)?, None),
            id: d.id.clone(),
            db: None,
            gone: go.then_some(Gone::Trash),
        });
    }
    for r in old.reminders.iter().filter(|r| !made.contains(&r.id)) {
        let fired: Option<Option<i64>> = tx
            .prepare_cached("SELECT fired_at FROM reminders WHERE id = ?1")?
            .query_row([&r.id], |x| x.get(0))
            .optional()?;
        let Some(fired) = fired else { continue };
        let repeats = r.schedule.is_some() || inst.schedules.contains_key(&r.id);
        if fired.is_some() && !repeats {
            continue;
        }
        let title = m
            .template(&r.source)
            .and_then(|t| t.title().ok())
            .unwrap_or_else(|| r.payload.text.clone());
        out.push(Outdated {
            item: item(
                &format!("reminder:{}", r.key),
                "reminder",
                title,
                Some(r.source.clone()),
            ),
            id: r.id.clone(),
            db: None,
            gone: Some(Gone::Reminder),
        });
    }
    Ok(out)
}

/// What a tune-up does with a choice of a select-like property (fix3 r3-x-taxdeduct).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum OptMove {
    /// The new answers make it and the database lacks it: added.
    Add,
    /// The old answers made it, the new ones do not, and nothing uses it: taken away.
    Remove,
    /// The old answers made it and the new ones do not, but a row uses it (or you renamed it): it stays.
    Stay,
}

/// A choice a tune-up adds, takes away or leaves.
struct OptChange {
    db_id: String,
    prop_id: String,
    option: crate::query::SelectOption,
    what: OptMove,
    /// As the review lists it: kind `option`, keyed `<db>.prop:<p>.opt:<option>`, titled by the choice, under its
    /// database's key.
    item: PlanItem,
}

/// Whether a cell holds `option`.
fn cell_uses(v: Option<&crate::query::CellValue>, option: &str) -> bool {
    use crate::query::CellValue as C;
    match v {
        Some(C::Select { v: Some(x) } | C::Status { v: Some(x) }) => x == option,
        Some(C::Multi { v }) => v.iter().any(|x| x == option),
        _ => false,
    }
}

/// The choices of the select, multi-select and status properties of databases the app keeps that the tune-up's
/// answers turn on or off (fix3 r3-x-taxdeduct: Taxes moved out of the United States drops "State & local taxes",
/// "HSA contribution" and "Traditional IRA contribution" from Deductions & credits, and moved back adds them). A
/// choice the new answers make that the old ones did not is added unless the property already has it; one the old
/// answers made that the new ones do not goes, unless a row uses it or you renamed it, and then it stays.
fn option_changes(
    tx: &Connection,
    codec: &Codec,
    old: &Build,
    new: &Build,
) -> Result<Vec<OptChange>> {
    use crate::query::PropType;
    use crate::query::config::options;
    let mut out = Vec::new();
    for d in &new.dbs {
        let Some(od) = old.dbs.iter().find(|x| x.id == d.id) else {
            continue;
        };
        let moved: Vec<_> = d
            .props
            .iter()
            .filter(|p| {
                matches!(
                    p.payload.kind,
                    PropType::Select | PropType::MultiSelect | PropType::Status
                )
            })
            .filter_map(|p| {
                let op = od.props.iter().find(|x| x.id == p.id)?;
                let now = options(&p.payload.config);
                let was = options(&op.payload.config);
                let added: Vec<_> = now
                    .iter()
                    .filter(|o| !was.iter().any(|w| w.id == o.id))
                    .cloned()
                    .collect();
                let dropped: Vec<_> = was
                    .iter()
                    .filter(|w| !now.iter().any(|o| o.id == w.id))
                    .cloned()
                    .collect();
                (!added.is_empty() || !dropped.is_empty()).then_some((p, added, dropped))
            })
            .collect();
        if moved.is_empty() || load_page(tx, &d.id)?.is_none_or(|r| r.deleted_at.is_some()) {
            continue;
        }
        let disk = load_props(tx, codec, &d.id, false)?;
        let rows = load_rows(tx, codec, &d.id)?;
        for (p, added, dropped) in moved {
            let Some(dp) = disk.iter().find(|x| x.id == p.id) else {
                continue;
            };
            let have = options(&dp.payload.config);
            let prop_key = p
                .key
                .rsplit(".prop:")
                .next()
                .unwrap_or(p.key.as_str())
                .to_owned();
            let mut push = |o: crate::query::SelectOption, what: OptMove| {
                out.push(OptChange {
                    db_id: d.id.clone(),
                    prop_id: p.id.clone(),
                    item: PlanItem {
                        key: format!("{}.prop:{prop_key}.opt:{}", d.key, o.id),
                        kind: "option".into(),
                        title: o.name.clone(),
                        parent_key: Some(d.key.clone()),
                        optional: false,
                        enabled: true,
                        count: None,
                    },
                    option: o,
                    what,
                });
            };
            for o in added {
                if !have.iter().any(|h| h.id == o.id) {
                    push(o, OptMove::Add);
                }
            }
            for o in dropped {
                let Some(h) = have.iter().find(|h| h.id == o.id) else {
                    continue;
                };
                let used = rows
                    .iter()
                    .any(|r| cell_uses(r.payload.values.get(&p.id), &o.id));
                let renamed = h.name != o.name;
                push(
                    h.clone(),
                    if used || renamed {
                        OptMove::Stay
                    } else {
                        OptMove::Remove
                    },
                );
            }
        }
    }
    Ok(out)
}

/// Writes the choices a tune-up adds and takes away (see [`option_changes`]): added ones go where the new answers
/// place them among the app's choices, a choice you added keeps its place, and ones that stay are left as they are.
/// Returns the databases whose schema changed.
fn apply_option_changes(
    tx: &Connection,
    codec: &Codec,
    new: &Build,
    changes: &[OptChange],
) -> Result<BTreeSet<String>> {
    use crate::query::config::options;
    let mut touched = BTreeSet::new();
    let mut props: BTreeMap<(&str, &str), Vec<&OptChange>> = BTreeMap::new();
    for c in changes.iter().filter(|c| c.what != OptMove::Stay) {
        props
            .entry((c.db_id.as_str(), c.prop_id.as_str()))
            .or_default()
            .push(c);
    }
    for ((db_id, prop_id), cs) in props {
        let Some(row) = load_props(tx, codec, db_id, false)?
            .into_iter()
            .find(|x| x.id == prop_id)
        else {
            continue;
        };
        let order: Vec<String> = new
            .dbs
            .iter()
            .find(|d| d.id == db_id)
            .and_then(|d| d.props.iter().find(|p| p.id == prop_id))
            .map(|p| {
                options(&p.payload.config)
                    .into_iter()
                    .map(|o| o.id)
                    .collect()
            })
            .unwrap_or_default();
        let mut list = options(&row.payload.config);
        list.retain(|o| {
            !cs.iter()
                .any(|c| c.what == OptMove::Remove && c.option.id == o.id)
        });
        for c in cs.iter().filter(|c| c.what == OptMove::Add) {
            // After the nearest choice that comes before it in the new answers' order, else first.
            let rank = order
                .iter()
                .position(|id| *id == c.option.id)
                .unwrap_or(order.len());
            let at = list
                .iter()
                .rposition(|o| {
                    order
                        .iter()
                        .position(|id| *id == o.id)
                        .is_some_and(|r| r < rank)
                })
                .map_or(0, |i| i + 1);
            list.insert(at, c.option.clone());
        }
        let mut payload = row.payload.clone();
        crate::query::config::set(&mut payload.config, "options", &list);
        crate::repo::databases::save_prop(tx, codec, &row, &payload)?;
        touched.insert(db_id.to_owned());
    }
    Ok(touched)
}

/// The settings of a property that a tune-up keeps up to date, by name: its name, whether it is hidden, its description
/// and each configuration key but its choices (`options`, which [`option_changes`] merges choice by choice). A
/// tune-up never changes a property's type or role.
fn prop_settings(p: &crate::query::model::PropertyPayload) -> BTreeMap<String, Value> {
    let mut m = BTreeMap::from([
        ("name".to_owned(), Value::from(p.name.as_str())),
        ("hidden".to_owned(), Value::from(p.hidden)),
        (
            "description".to_owned(),
            p.description.as_deref().map_or(Value::Null, Value::from),
        ),
    ]);
    for (k, v) in &p.config {
        if k != "options" {
            m.insert(format!("config.{k}"), v.clone());
        }
    }
    m
}

/// Sets one of [`prop_settings`] on a property (`null` takes a configuration key away).
fn set_prop_setting(p: &mut crate::query::model::PropertyPayload, key: &str, v: &Value) {
    match key {
        "name" => {
            if let Some(s) = v.as_str() {
                s.clone_into(&mut p.name);
            }
        }
        "hidden" => p.hidden = v.as_bool().unwrap_or(false),
        "description" => p.description = v.as_str().map(str::to_owned),
        k => {
            if let Some(c) = k.strip_prefix("config.") {
                if v.is_null() {
                    p.config.remove(c);
                } else {
                    p.config.insert(c.to_owned(), v.clone());
                }
            }
        }
    }
}

/// A setting a tune-up changes on one of a database's generated properties: what the app made (`was`), what it makes
/// now (`now`) and what the property has (`disk`).
struct SettingMove {
    prop: String,
    key: String,
    was: Value,
    now: Value,
    disk: Value,
}

impl SettingMove {
    /// You changed this setting yourself (to something else than the app now makes).
    fn yours(&self) -> bool {
        self.disk != self.was
    }
}

/// The settings of a database's generated properties that a tune-up changes (r5-apps-currency: Money moved from
/// pounds to euros changes each money column's currency): with the build the app made for the answers it has
/// (`old`), each setting the new answers give another value that the property does not have yet; without it, each
/// setting of the new build the property does not have. A property the old answers did not make, or one you deleted,
/// is left as it is. A tune-up writes these (and only these), so a database it says it updates is updated, and its
/// fingerprint then matches what is on disk.
fn setting_moves(
    tx: &Connection,
    codec: &Codec,
    db: &DbRec,
    old: Option<&DbRec>,
) -> Result<Vec<SettingMove>> {
    let disk = load_props(tx, codec, &db.id, false)?;
    let mut out = Vec::new();
    for p in &db.props {
        let Some(dp) = disk.iter().find(|x| x.id == p.id) else {
            continue;
        };
        let was = match old {
            Some(o) => match o.props.iter().find(|x| x.id == p.id) {
                Some(op) => Some(prop_settings(&op.payload)),
                None => continue,
            },
            None => None,
        };
        let now = prop_settings(&p.payload);
        let have = prop_settings(&dp.payload);
        let keys: BTreeSet<&String> = now
            .keys()
            .chain(have.keys())
            .chain(was.iter().flat_map(BTreeMap::keys))
            .collect();
        for k in keys {
            let n = now.get(k).unwrap_or(&Value::Null);
            let d = have.get(k).unwrap_or(&Value::Null);
            if n == d {
                continue;
            }
            let w = was.as_ref().map_or(d, |w| w.get(k).unwrap_or(&Value::Null));
            if was.is_some() && w == n {
                // The app makes it as it did: a difference is yours, and stays.
                continue;
            }
            out.push(SettingMove {
                prop: p.id.clone(),
                key: k.clone(),
                was: w.clone(),
                now: n.clone(),
                disk: d.clone(),
            });
        }
    }
    Ok(out)
}

/// The keys that stay off for `answers`. First run installs apps without their repeating reminders (nobody asked for
/// them); answering their question differently later asks for one: "Shutdown at 6 PM" turns that reminder on. The ones
/// whose own answer is as it was stay off.
fn still_disabled(
    m: &LifeAppManifest,
    inst: &InstancePayload,
    answers: &Map<String, Value>,
    today: chrono::NaiveDate,
) -> Result<Vec<String>> {
    let off = &inst.disabled_keys;
    let rituals: Vec<_> = m
        .templates
        .iter()
        .filter(|t| t.kind == TemplateKind::Recurring && off.contains(&t.key))
        .collect();
    if rituals.is_empty() || *answers == inst.answers {
        return Ok(off.clone());
    }
    let held = la::answers::resolve(m, &inst.answers, inst.mode, today)?.answers;
    let asked = la::answers::resolve(m, answers, inst.mode, today)?.answers;
    let on: Vec<&String> = rituals
        .into_iter()
        .filter(|t| {
            let spec = format!("{} {}", t.spec, t.when.as_deref().unwrap_or_default());
            answer_paths(&spec)
                .iter()
                .any(|p| at_path(&held, p) != at_path(&asked, p))
        })
        .map(|t| &t.key)
        .collect();
    Ok(off.iter().filter(|k| !on.contains(k)).cloned().collect())
}

/// The answers a template reads: `answers.rituals.daily.time` is `["rituals", "daily", "time"]`.
fn answer_paths(spec: &str) -> Vec<Vec<&str>> {
    spec.split("answers.")
        .skip(1)
        .map(|rest| {
            let end = rest
                .find(|c: char| !(c.is_ascii_alphanumeric() || matches!(c, '_' | '.')))
                .unwrap_or(rest.len());
            rest[..end].split('.').filter(|s| !s.is_empty()).collect()
        })
        .collect()
}

fn at_path<'a>(answers: &'a Map<String, Value>, path: &[&str]) -> Option<&'a Value> {
    let (first, rest) = path.split_first()?;
    rest.iter().try_fold(answers.get(*first)?, |v, k| v.get(k))
}

/// Database `id` of the build for the answers the app has (`old`), when that is what the app made of it: its schema
/// is the one the app holds. It is not after a tune-up whose change to the database you turned down (the answers moved
/// on, the database did not), or a manifest update; the tune-up then knows only that you changed something.
fn made_db<'a>(old: Option<&'a Build>, held: &Fingerprints, id: &str) -> Option<&'a DbRec> {
    let od = old?.dbs.iter().find(|d| d.id == id)?;
    let schema = held.get(id)?.get("schema")?;
    (*schema == od.schema_hash()).then_some(od)
}

/// Deletes the reminders an app made.
fn drop_reminders(tx: &Connection, p: &InstancePayload) -> Result<()> {
    for (_, id) in p.key_map.iter().filter(|(k, _)| k.starts_with("reminder:")) {
        tx.prepare_cached("DELETE FROM reminders WHERE id = ?1")?
            .execute([id])?;
    }
    Ok(())
}

/// Writes a database's [`setting_moves`]; a money column whose currency moves takes every cell in it along (a cell
/// keeps its own currency, which is how it reads), unless each row picks its own. So does the `Currency` of every
/// account still in the old one: an account you edited or added yourself, left behind in it, would drop out of net
/// worth. Whether rows changed.
fn apply_setting_moves(
    tx: &Connection,
    codec: &Codec,
    db_id: &str,
    moves: &[SettingMove],
    now: i64,
) -> Result<bool> {
    use crate::query::PropType;
    use crate::query::config::HasConfig;
    if moves.is_empty() {
        return Ok(false);
    }
    let disk = load_props(tx, codec, db_id, false)?;
    let mut currencies: Vec<(String, String)> = Vec::new();
    // The currencies the columns were in, and the one they are in now.
    let mut was: BTreeSet<String> = BTreeSet::new();
    for row in &disk {
        let mine: Vec<&SettingMove> = moves.iter().filter(|m| m.prop == row.id).collect();
        if mine.is_empty() {
            continue;
        }
        let mut payload = row.payload.clone();
        for m in &mine {
            set_prop_setting(&mut payload, &m.key, &m.now);
        }
        crate::repo::databases::save_prop(tx, codec, row, &payload)?;
        let money = payload.money();
        if payload.kind == PropType::Money
            && !money.per_row_currency
            && mine.iter().any(|m| m.key == "config.currency")
            && let Some(c) = money.currency.filter(|c| !c.trim().is_empty())
        {
            was.extend(
                row.payload
                    .money()
                    .currency
                    .map(|c| c.trim().to_uppercase()),
            );
            currencies.push((row.id.clone(), c));
        }
    }
    let Some(new) = currencies.first().map(|(_, c)| c.clone()) else {
        return Ok(false);
    };
    let account = disk
        .iter()
        .find(|p| p.payload.role.as_deref() == Some("acct.currency"))
        .map(|p| p.id.clone());
    let mut changed = false;
    for r in load_rows(tx, codec, db_id)? {
        let mut p = r.payload.clone();
        let mut hit = false;
        for (pid, c) in &currencies {
            if let Some(CellValue::Money { cur, .. }) = p.values.get_mut(pid)
                && cur != c
            {
                cur.clone_from(c);
                hit = true;
            }
        }
        if let Some(cell) = account.as_ref().and_then(|a| p.values.get_mut(a)) {
            let code = crate::query::cells::plain_text(cell).trim().to_uppercase();
            if was.contains(&code) && code != new {
                *cell = CellValue::text(&new);
                hit = true;
            }
        }
        if hit {
            save_row_payload(tx, codec, &r.id, r.rev, &p, now)?;
            changed = true;
        }
    }
    Ok(changed)
}

/// Whether the row `id` differs between two builds only in its account's `Currency`, and has the new one on disk.
fn only_currency_moved(
    tx: &Connection,
    codec: &Codec,
    old: Option<&Build>,
    new: &Build,
    id: &str,
) -> Result<bool> {
    let row_of = |b: &'_ Build| {
        b.dbs.iter().find_map(|d| {
            let r = d.rows.iter().find(|r| r.id == id)?;
            let prop = d
                .props
                .iter()
                .find(|p| p.payload.role.as_deref() == Some("acct.currency"))?;
            Some((prop.id.clone(), r.payload.values.clone()))
        })
    };
    let (Some((prop, mut was)), Some((_, now))) = (old.and_then(row_of), row_of(new)) else {
        return Ok(false);
    };
    let Some(currency) = now.get(&prop) else {
        return Ok(false);
    };
    was.insert(prop.clone(), currency.clone());
    let hash = crate::lifeapps::build::row_values_hash;
    if hash(&was) != hash(&now) {
        return Ok(false);
    }
    let text = crate::query::cells::plain_text;
    Ok(crate::repo::rows::load_row(tx, codec, id)?
        .is_some_and(|(r, _, _)| r.payload.values.get(&prop).map(text) == Some(text(currency))))
}

/// Compares what is on disk with what the app made (`inst.fingerprints`) and makes now (`b`). `old`, the build the
/// app made for the answers it has, tells which settings of a database's properties the app changes, so a schema
/// change conflicts only when you changed one of those settings yourself (renaming a column does not stop a
/// currency change).
fn diff(
    tx: &Connection,
    codec: &Codec,
    m: &LifeAppManifest,
    inst: &InstancePayload,
    b: &Build,
    old: Option<&Build>,
    tz: chrono_tz::Tz,
) -> Result<Diff> {
    let new_fp = b.fingerprints();
    let mut out = Diff {
        add: Vec::new(),
        changes: Vec::new(),
        keep: Vec::new(),
        touched: inst.touched.clone(),
    };
    let missing = missing_core_dbs(tx, m, b)?;
    // Rows of a core database that is created again come back with it.
    let recreated: BTreeSet<&str> = missing
        .iter()
        .filter(|(_, _, trashed)| !trashed)
        .map(|(k, _, _)| k.as_str())
        .collect();
    for (key, id) in record_ids(b) {
        let Some(disk) = disk_fingerprint(tx, codec, b, &id)? else {
            // Never generated, or deleted by the user: deleted records are only re-created when they are new, or
            // when they are a database the app needs (and then its generated rows too).
            let core = missing.iter().any(|(_, mid, _)| *mid == id)
                || key
                    .split_once(".row:")
                    .is_some_and(|(db, _)| recreated.contains(db));
            if !inst.fingerprints.contains_key(&id) || core {
                out.add.push(key);
            }
            continue;
        };
        let generated = inst.fingerprints.get(&id).cloned().unwrap_or_default();
        let fresh = new_fp.get(&id).cloned().unwrap_or_default();
        // A repeating reminder's time is its schedule (rule, first day and time, lead days), not the moment it
        // fires next: that moves on each time it fires and with the time zone, and neither is a change of the app's
        // or of yours (r5-apps-today). It is moved only when the schedule changes, and counts as yours only when it
        // is off its schedule (snoozed or edited).
        let schedule = b
            .reminders
            .iter()
            .find(|r| r.id == id)
            .and_then(|r| r.schedule.as_ref())
            .zip(inst.schedules.get(&id).map(|s| &s.schedule));
        let fire_on_schedule = match schedule {
            Some((_, kept)) => {
                let at: Option<i64> = tx
                    .prepare_cached("SELECT fire_at FROM reminders WHERE id = ?1")?
                    .query_row([&id], |r| r.get(0))
                    .optional()?;
                at.is_some_and(|at| on_schedule(kept, at, tz))
            }
            None => false,
        };
        let app_moves = |f: &str| match schedule {
            Some((now, kept)) if f == "fireAt" => now != kept,
            _ => generated.get(f) != fresh.get(f),
        };
        let touched: Vec<String> = generated
            .iter()
            .filter(|(f, h)| disk.get(*f).is_some_and(|d| d != *h))
            .filter(|(f, _)| !(f.as_str() == "fireAt" && fire_on_schedule))
            .map(|(f, _)| f.clone())
            .collect();
        if !touched.is_empty() {
            out.touched.insert(id.clone(), touched.clone());
        }
        let changed: Vec<String> = fresh
            .iter()
            .filter(|(f, h)| disk.get(*f) != Some(*h))
            .map(|(f, _)| f.clone())
            .collect();
        // Only fields the app itself changes count; a field the user edited and the app did not change is kept.
        let app_changed: Vec<String> = changed.into_iter().filter(|f| app_moves(f)).collect();
        if app_changed.is_empty() {
            out.keep.push(key);
        } else {
            let schema_yours = || -> Result<bool> {
                let Some(db) = b.dbs.iter().find(|d| d.id == id) else {
                    return Ok(true);
                };
                Ok(match made_db(old, &inst.fingerprints, &id) {
                    Some(od) => setting_moves(tx, codec, db, Some(od))?
                        .iter()
                        .any(SettingMove::yours),
                    // Without what the app made, any change of yours counts.
                    None => true,
                })
            };
            let mut conflict = false;
            for f in app_changed.iter().filter(|f| touched.contains(f)) {
                if f != "schema" || schema_yours()? {
                    conflict = true;
                    break;
                }
            }
            out.changes.push(Change {
                key,
                id,
                fields: app_changed,
                conflict,
            });
        }
    }
    Ok(out)
}

// ───────────────────────────────────────────────────────────────────────────── Store API

/// `{ value, why, source }` of `lifeapp_recommend`.
pub type RecommendResult = Recommendation;

impl Store {
    pub(crate) fn build_ctx(&self, instance_id: &str, pack: Option<Value>) -> Result<BuildCtx> {
        let vs = self.vault_settings()?;
        Ok(BuildCtx {
            instance_id: instance_id.to_owned(),
            now_ms: self.now(),
            tz: vs.timezone.parse().unwrap_or(chrono_tz::UTC),
            currency: vs.base_currency.clone(),
            pack,
            date_fmt: crate::lifeapps::build::sheet_date_format(&vs.date_format).to_owned(),
            made_on: BTreeMap::new(),
        })
    }

    /// Today in the vault's time zone.
    pub(crate) fn local_today(&self) -> Result<chrono::NaiveDate> {
        Ok(self
            .build_ctx("00000000-0000-0000-0000-000000000000", None)?
            .today())
    }

    /// Registers a pack (e.g. the `emp-finance` tax packs, by id such as `us-federal-2026`) for `pack.*`.
    pub fn lifeapps_register_pack(&self, id: &str, pack: Value) {
        PACKS.write().insert(id.to_owned(), pack);
    }

    /// Registers the app's metric implementations (they win over the built-ins they return `Some` for).
    pub fn lifeapps_set_metric_provider(&self, provider: Option<Arc<dyn MetricProvider>>) {
        *PROVIDER.write() = provider;
        METRIC_CACHE.lock().clear();
    }

    /// Drops the lifeapps caches of decrypted data ([`drop_caches`]); call on lock, next to
    /// [`Store::sheets_drop_cache`].
    pub fn lifeapps_drop_cache(&self) {
        drop_caches();
    }

    /// Lifeapps cache entries held for this store's unlocked session (metric values, metric data, views); 0 when
    /// locked. Diagnostics for lock hygiene.
    #[doc(hidden)]
    #[must_use]
    pub fn lifeapps_cached_entries(&self) -> usize {
        let Ok(s) = self.session() else { return 0 };
        let w = Arc::downgrade(&s);
        METRIC_CACHE
            .lock()
            .iter()
            .filter(|e| Weak::ptr_eq(&e.session, &w))
            .count()
            + DATA_CACHE
                .lock()
                .iter()
                .filter(|e| Weak::ptr_eq(&e.session, &w))
                .count()
            + crate::lifeapps::views::cached_for(&w)
    }

    /// `lifeapp_list`: the catalog with installed counts (in `workspace_id`, or overall).
    pub fn lifeapp_list(&self, workspace_id: Option<&str>) -> Result<Vec<LifeAppSummary>> {
        let counts: BTreeMap<String, u32> = self.read(|c| {
            let mut st = c.prepare_cached("SELECT app_id, workspace_id FROM lifeapp_instances")?;
            let rows: Vec<(String, String)> = st
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect::<rusqlite::Result<_>>()?;
            let mut m = BTreeMap::new();
            for (a, w) in rows {
                if workspace_id.is_none_or(|x| x == w) {
                    *m.entry(a).or_default() += 1;
                }
            }
            Ok(m)
        })?;
        Ok(la::catalog()
            .iter()
            .map(|m| LifeAppSummary::of(m, counts.get(&m.id).copied().unwrap_or(0)))
            .collect())
    }

    /// `lifeapp_manifest`.
    pub fn lifeapp_manifest(&self, id: &str) -> Result<LifeAppManifest> {
        manifest_of(id).cloned()
    }

    /// `lifeapp_recommend`.
    pub fn lifeapp_recommend(
        &self,
        app_id: &str,
        step_id: &str,
        answers: &Map<String, Value>,
    ) -> Result<Recommendation> {
        let m = manifest_of(app_id)?;
        let step = m.step(step_id).ok_or(StoreError::NotFound("step"))?;
        let r = step.recommend.as_deref().ok_or_else(|| {
            StoreError::invalid_field("stepId", "this step has no recommendation")
        })?;
        crate::lifeapps::answers::check_answers(answers)?;
        recommend::run(r, answers, self.build_ctx(&new_id(), None)?.today())
            .ok_or(StoreError::NotFound("recommender"))
    }

    /// `lifeapp_preview` (pure: nothing is written).
    pub fn lifeapp_preview(&self, req: &LifeappPreview) -> Result<GenerationPlan> {
        let m = manifest_of(&req.app_id)?;
        let (_, pack) = pack_for(m, &req.answers, req.mode, self.local_today()?);
        let cx = self.build_ctx("00000000-0000-0000-0000-000000000000", pack)?;
        let sel = plan::select(
            m,
            &req.answers,
            req.mode,
            &req.disabled_keys,
            cx.today(),
            cx.pack.as_ref(),
        )?;
        let b = build::build(m, &sel, &cx)?;
        let mut p = plan::preview(&sel, &b);
        // Spreadsheet Studio's first spreadsheet is made next to the hub after the build (as a hub template card makes
        // one), so it is not one of the app's templates: "What gets created" lists it all the same. An unencrypted
        // workspace is the person's choice (1.0 brief §2.4): no warning about it here.
        if let Some(intent) = studio_intent(m, &sel.resolved.answers) {
            push_studio_sheet(m, &mut p, &intent);
        }
        Ok(p)
    }

    /// `lifeapp_install` (job): applies the plan in one transaction and returns the new instance.
    pub fn lifeapp_install(
        &self,
        req: &LifeappInstall,
        progress: &dyn Progress,
    ) -> Result<InstallResult> {
        self.lifeapp_install_in(req, None, progress)
    }

    /// The attached (not detached) instance of `app_id` in `workspace_id`, if any. One instance per app and
    /// workspace is the rule (Ultranote 1.0 brief §2.2); [`Self::lifeapp_install_in`] refuses a second one.
    pub fn lifeapp_installed(&self, workspace_id: &str, app_id: &str) -> Result<Option<String>> {
        let s = self.session()?;
        let rows = self.read(|c| list_instances(c, &s.codec, Some(workspace_id)))?;
        Ok(rows
            .into_iter()
            .find(|r| r.app_id == app_id && !r.payload.detached)
            .map(|r| r.id))
    }

    /// [`Self::lifeapp_install`] with the hub page created under `parent_id` (a live `doc` page of the same
    /// workspace, e.g. a project) instead of at the top level. A second attached instance of the same app in the
    /// workspace is refused with `CONFLICT` (the IPC layer words it "… is already set up").
    pub fn lifeapp_install_in(
        &self,
        req: &LifeappInstall,
        parent_id: Option<&str>,
        progress: &dyn Progress,
    ) -> Result<InstallResult> {
        let m = manifest_of(&req.app_id)?;
        if self.lifeapp_installed(&req.workspace_id, &m.id)?.is_some() {
            return Err(StoreError::Conflict { current_rev: 0 });
        }
        let s = self.session()?;
        let instance_id = new_id();
        let (pack_id, pack) = pack_for(m, &req.answers, req.mode, self.local_today()?);
        let cx = self.build_ctx(&instance_id, pack)?;
        progress.progress(0, 3, "Planning");
        let sel = plan::select(
            m,
            &req.answers,
            req.mode,
            &req.disabled_keys,
            cx.today(),
            cx.pack.as_ref(),
        )?;
        let extra = if req.sample_data {
            sample::generate(
                &m.sample.generator,
                m.sample.seed,
                cx.today(),
                &sel.resolved.answers,
            )
        } else {
            Vec::new()
        };
        let b = build::build_with(m, &sel, &cx, &extra)?;
        if progress.cancelled() {
            return Err(StoreError::Cancelled);
        }
        progress.progress(1, 3, "Creating");
        let root_page_id = b
            .key_map
            .get(&b.root_key)
            .cloned()
            .ok_or_else(|| StoreError::Internal("no hub page".into()))?;
        let sample_rows: Vec<String> = b
            .dbs
            .iter()
            .flat_map(|d| {
                d.rows
                    .iter()
                    .filter(|r| r.source == "sample")
                    .map(|r| r.id.clone())
            })
            .collect();
        let payload = InstancePayload {
            v: 1,
            manifest_version: m.version.clone(),
            answers: req.answers.clone(),
            mode: req.mode,
            disabled_keys: req.disabled_keys.clone(),
            key_map: b.key_map.clone(),
            touched: BTreeMap::new(),
            muted: BTreeMap::new(),
            detached: false,
            root_page_id: root_page_id.clone(),
            checklist: BTreeMap::new(),
            fingerprints: b.fingerprints(),
            schedules: schedules_of(&b),
            sample_rows,
            pack_id,
            upgraded: crate::lifeapps::upkeep::UPGRADE_LEVEL,
            respawns: BTreeMap::new(),
            workbooks: Vec::new(),
            made_on: made_on_of(&b),
        };
        let now = self.now();
        let ws = req.workspace_id.clone();
        let app_id = m.id.clone();
        let (iid, sess) = (instance_id.clone(), Arc::clone(&s));
        let mut b2 = b.clone();
        let parent = parent_id.map(str::to_owned);
        if let Some(p) = &parent
            && let Some(root) = b2.pages.iter_mut().find(|p| p.key == b2.root_key)
        {
            root.parent_id = Some(p.clone());
        }
        let (created, metas) = self.write(move |tx| {
            let codec = &sess.codec;
            let ok: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM workspaces WHERE id = ?1)", [&ws], |r| r.get(0))?;
            if !ok {
                return Err(StoreError::NotFound("workspace"));
            }
            if let Some(pid) = &parent {
                let row = load_page(tx, pid)?.ok_or(StoreError::NotFound("parent page"))?;
                if row.deleted_at.is_some() || row.workspace_id != ws {
                    return Err(StoreError::NotFound("parent page"));
                }
                if row.kind != "doc" {
                    return Err(StoreError::invalid_field("parentId", "apps can only be added to documents and projects"));
                }
                let app_parent = decode_page(codec, &row)?.app_instance_id.is_some();
                if app_parent {
                    return Err(StoreError::invalid_field("parentId", "apps can’t be added inside another app"));
                }
            }
            // One attached instance per app and workspace, checked again inside the write.
            for other in list_instances(tx, codec, Some(&ws))? {
                if other.app_id == app_id && !other.payload.detached {
                    return Err(StoreError::Conflict { current_rev: 0 });
                }
            }
            let created = write_build(tx, codec, &ws, &b2, parent.as_deref(), now)?;
            let e = codec.encode(&loc(&iid, 1), &payload)?;
            tx.prepare_cached("INSERT INTO lifeapp_instances (id, workspace_id, app_id, installed_at, rev, enc, payload) VALUES (?1, ?2, ?3, ?4, 1, ?5, ?6)")?
                .execute(params![iid, ws, app_id, now, e.enc, e.payload])?;
            let metas: Vec<PageMeta> = created.iter().filter_map(|id| load_meta(tx, codec, id).ok().flatten()).collect();
            let parent_meta = match &parent {
                Some(pid) => load_meta(tx, codec, pid)?,
                None => None,
            };
            Ok((created, (metas, parent_meta)))
        })?;
        let (metas, parent_meta) = metas;
        progress.progress(2, 3, "Updating search");
        self.after_write(&s, &b, &metas);
        if let Some(pm) = parent_meta {
            // The parent gained a child: re-announce it so trees update its disclosure.
            self.emit(StoreEvent::TreeChanged {
                workspace_id: pm.workspace_id.clone(),
                upserted: vec![pm],
                removed: Vec::new(),
            });
        }
        let mut created = created;
        // Spreadsheet Studio: the spreadsheet picked in the wizard is an ordinary spreadsheet next to the hub, made
        // exactly as a template card on the hub makes one (it lists under Spreadsheets, not inside the app). The
        // choice is read from the resolved answers, so a step left as it was (Quick setup) makes the step's default
        // ("Blank with best-practice structure"), as the wizard shows it.
        if let Some(intent) = studio_intent(m, &sel.resolved.answers) {
            created.push(self.lifeapp_add_workbook(&instance_id, &intent)?.id);
        }
        progress.progress(3, 3, "Done");
        Ok(InstallResult {
            instance_id,
            root_page_id,
            created,
        })
    }

    pub(crate) fn after_write(&self, s: &Arc<Session>, b: &Build, metas: &[PageMeta]) {
        for meta in metas {
            let doc = b.pages.iter().find(|p| p.id == meta.id).map(|p| &p.doc);
            self.index_page(s, meta, doc);
        }
        let _ = self.db_index_rows();
        if let Some(ws) = metas.first().map(|m| m.workspace_id.clone()) {
            self.emit(StoreEvent::TreeChanged {
                workspace_id: ws,
                upserted: metas.to_vec(),
                removed: Vec::new(),
            });
        }
        for d in &b.dbs {
            self.db_changed(&d.id);
        }
    }

    /// `lifeapp_instances`. The first call of an unlocked session (`workspace_open` makes it while the app opens the
    /// vault) runs the vault-open upgrade of older installs first ([`Store::lifeapp_upgrade_all`]), so roles and
    /// option keys are in place before anything reads the app databases.
    pub fn lifeapp_instances(&self, workspace_id: &str) -> Result<Vec<LifeAppInstance>> {
        let s = self.session()?;
        self.lifeapp_ensure_upgraded();
        // Whether each instance's sample rows are still there: rows deleted by hand don't count, so the app menu
        // offers "Add sample data" again instead of removing nothing.
        let rows = self.read(|c| {
            let rows = list_instances(c, &s.codec, Some(workspace_id))?;
            let mut out = Vec::with_capacity(rows.len());
            for r in rows {
                let live = any_live_row(c, &r.payload.sample_rows)?;
                out.push((r, live));
            }
            Ok(out)
        })?;
        Ok(rows
            .into_iter()
            .filter_map(|(r, has_sample_data)| {
                let m = la::manifest(&r.app_id)?;
                Some(LifeAppInstance {
                    id: r.id.clone(),
                    app_id: r.app_id.clone(),
                    version: r.payload.manifest_version.clone(),
                    root_page_id: r.payload.root_page_id.clone(),
                    installed_at: r.installed_at,
                    upgrade_available: la::version_lt(&r.payload.manifest_version, &m.version),
                    detached: r.payload.detached,
                    checklist: m
                        .checklist
                        .iter()
                        .map(|c| ChecklistState {
                            id: c.id.clone(),
                            label: c.label.clone(),
                            done: r.payload.checklist.contains_key(&c.id),
                        })
                        .collect(),
                    has_sample_data,
                })
            })
            .collect())
    }

    /// The record key → id map of an installed instance (`"accounts"` → database id, `"accounts:checking"` → row
    /// id, …), so callers find generated databases, pages and rows exactly instead of matching titles.
    pub fn lifeapp_key_map(&self, instance_id: &str) -> Result<BTreeMap<String, String>> {
        let s = self.session()?;
        Ok(self.instance(&s, instance_id)?.payload.key_map)
    }

    /// The wizard answers of an installed instance, resolved the way generation saw them: the user's answers,
    /// then step defaults and recommendations for the steps they skipped (Quick mode).
    pub fn lifeapp_answers(&self, instance_id: &str) -> Result<Map<String, Value>> {
        let s = self.session()?;
        let inst = self.instance(&s, instance_id)?;
        let m = la::manifest(&inst.app_id).ok_or(StoreError::NotFound("app"))?;
        let today = self.local_today()?;
        Ok(
            crate::lifeapps::answers::resolve(m, &inst.payload.answers, inst.payload.mode, today)?
                .answers,
        )
    }

    /// The answers exactly as the user gave them (no defaults), as the tune-up wizard pre-fills them.
    pub fn lifeapp_raw_answers(&self, instance_id: &str) -> Result<Map<String, Value>> {
        let s = self.session()?;
        Ok(self.instance(&s, instance_id)?.payload.answers)
    }

    pub(crate) fn instance(&self, s: &Arc<Session>, id: &str) -> Result<InstanceRow> {
        self.read(|c| load_instance(c, &s.codec, id))?
            .ok_or(StoreError::NotFound("app"))
    }

    pub(crate) fn rebuild(
        &self,
        inst: &InstanceRow,
        answers: &Map<String, Value>,
    ) -> Result<(Selection, Build, &'static LifeAppManifest, BuildCtx)> {
        let m = manifest_of(&inst.app_id)?;
        let (_, pack) = pack_for(m, answers, inst.payload.mode, self.local_today()?);
        let mut cx = self.build_ctx(&inst.id, pack)?;
        cx.made_on = made_on_for(inst, cx.tz);
        let sel = plan::select(
            m,
            answers,
            inst.payload.mode,
            &still_disabled(m, &inst.payload, answers, cx.today())?,
            cx.today(),
            cx.pack.as_ref(),
        )?;
        let b = build::build(m, &sel, &cx)?;
        Ok((sel, b, m, cx))
    }

    /// `lifeapp_tuneup_preview`: what re-running the wizard with `answers` would change.
    pub fn lifeapp_tuneup_preview(
        &self,
        instance_id: &str,
        answers: &Map<String, Value>,
    ) -> Result<PlanDiff> {
        let s = self.session()?;
        let inst = self.instance(&s, instance_id)?;
        if inst.payload.detached {
            return Err(StoreError::invalid("this app was detached"));
        }
        let (sel, b, m, cx) = self.rebuild(&inst, answers)?;
        // What the app made for the answers it has, to find what the new answers no longer make.
        let before = self.rebuild(&inst, &inst.payload.answers).ok().map(|x| x.1);
        let (d, gone, opts) = self.read(|c| {
            let d = diff(c, &s.codec, m, &inst.payload, &b, before.as_ref(), cx.tz)?;
            let (gone, opts) = match &before {
                Some(old) => (
                    outdated(c, &s.codec, m, &inst.payload, old, &b)?,
                    option_changes(c, &s.codec, old, &b)?,
                ),
                None => (Vec::new(), Vec::new()),
            };
            Ok((d, gone, opts))
        })?;
        let add: Vec<PlanItem> = sel
            .items
            .iter()
            .filter(|i| i.enabled && d.add.contains(&i.key))
            .cloned()
            .chain(
                d.add
                    .iter()
                    .filter(|k| !sel.items.iter().any(|i| &i.key == *k) && k.contains(".row:"))
                    .map(|k| PlanItem {
                        key: k.clone(),
                        kind: "row".into(),
                        // The row's own title ("Your wage statement (W-2) from your employer is due"), never its key ("w_2").
                        title: made_row_title(&b, k).unwrap_or_else(|| {
                            k.split(".row:")
                                .nth(1)
                                .unwrap_or_default()
                                .replace('_', " ")
                        }),
                        parent_key: k.split(".row:").next().map(str::to_owned),
                        optional: false,
                        enabled: true,
                        count: None,
                    }),
            )
            // Reminders the new answers set (fix2c-apps r3 #2: a tune-up from Canada back to the United States made 10
            // deadline reminders the review never named), one item each as `remove` lists them: titled by the
            // template that sets them ("Deadline reminders"), under its key, so the review groups them alike.
            .chain(d.add.iter().filter_map(|k| {
                let rkey = k.strip_prefix("reminder:")?;
                let r = b.reminders.iter().find(|r| r.key == rkey)?;
                Some(PlanItem {
                    key: k.clone(),
                    kind: "reminder".into(),
                    title: m
                        .template(&r.source)
                        .and_then(|t| t.title().ok())
                        .unwrap_or_else(|| r.payload.text.clone()),
                    parent_key: Some(r.source.clone()),
                    optional: false,
                    enabled: true,
                    count: None,
                })
            }))
            // Choices the new answers add to a property (fix3 r3-x-taxdeduct).
            .chain(
                opts.iter()
                    .filter(|o| o.what == OptMove::Add)
                    .map(|o| o.item.clone()),
            )
            .collect();
        let (remove, stay): (Vec<&Outdated>, Vec<&Outdated>) =
            gone.iter().partition(|o| o.gone.is_some());
        let opt_items = |w: OptMove| {
            opts.iter()
                .filter(move |o| o.what == w)
                .map(|o| o.item.clone())
        };
        Ok(PlanDiff {
            remove: remove
                .into_iter()
                .map(|o| o.item.clone())
                .chain(opt_items(OptMove::Remove))
                .collect(),
            stay: stay
                .into_iter()
                .map(|o| o.item.clone())
                .chain(opt_items(OptMove::Stay))
                .collect(),
            add,
            update: d
                .changes
                .iter()
                .map(|c| PlanUpdate {
                    key: c.key.clone(),
                    fields: c.fields.clone(),
                    conflict: c.conflict,
                })
                .collect(),
            keep: d.keep,
        })
    }

    /// `lifeapp_tuneup_apply` (job): creates new records and updates changed ones. Conflicting records (fields the
    /// user edited) are only overwritten when their key is in `accept_conflicts`; pages get a `pre_lifeapp`
    /// version first.
    pub fn lifeapp_tuneup_apply(
        &self,
        instance_id: &str,
        answers: &Map<String, Value>,
        accept_conflicts: &[String],
        progress: &dyn Progress,
    ) -> Result<TuneupResult> {
        let s = self.session()?;
        let inst = self.instance(&s, instance_id)?;
        if inst.payload.detached {
            return Err(StoreError::invalid("this app was detached"));
        }
        let (_, b, m, cx) = self.rebuild(&inst, answers)?;
        let tz = cx.tz;
        // What the app made for the answers it has, to take away what the new answers no longer make.
        let before = self.rebuild(&inst, &inst.payload.answers).ok().map(|x| x.1);
        progress.progress(0, 2, "Comparing with what you have");
        // Core databases in the Trash are restored first (with their rows); the diff then sees them as live. So are
        // pages, databases and spreadsheets an earlier tune-up moved to the Trash that these answers make again (the
        // app no longer holds their fingerprint, so the diff then brings them up to date).
        let trashed: Vec<String> = self.read(|c| {
            let mut ids: Vec<String> = missing_core_dbs(c, m, &b)?
                .into_iter()
                .filter(|(_, _, trashed)| *trashed)
                .map(|(_, id, _)| id)
                .collect();
            let d = diff(c, &s.codec, m, &inst.payload, &b, before.as_ref(), tz)?;
            for (key, id) in record_ids(&b) {
                if d.add.contains(&key)
                    && !ids.contains(&id)
                    && !inst.payload.fingerprints.contains_key(&id)
                    && load_page(c, &id)?.is_some_and(|r| r.deleted_at.is_some())
                {
                    ids.push(id);
                }
            }
            Ok(ids)
        })?;
        let restored = if trashed.is_empty() {
            Vec::new()
        } else {
            self.page_restore(&trashed)?
                .into_iter()
                .map(|meta| meta.id)
                .collect()
        };
        let now = self.now();
        let accept: BTreeSet<String> = accept_conflicts.iter().cloned().collect();
        let disabled = still_disabled(m, &inst.payload, answers, cx.today())?;
        let answers = answers.clone();
        let sess = Arc::clone(&s);
        let b2 = b.clone();
        let (changed, metas, wb_changed, to_trash, dropped_rows) = self.write(move |tx| {
            let codec = &sess.codec;
            let d = diff(tx, codec, m, &inst.payload, &b2, before.as_ref(), tz)?;
            let gone: Vec<Outdated> = match &before {
                Some(old) => outdated(tx, codec, m, &inst.payload, old, &b2)?
                    .into_iter()
                    .filter(|o| o.gone.is_some())
                    .collect(),
                None => Vec::new(),
            };
            // Choices the new answers turn on or off, decided before anything is written (fix3 r3-x-taxdeduct).
            let opts = match &before {
                Some(old) => option_changes(tx, codec, old, &b2)?,
                None => Vec::new(),
            };
            let mut changed = restored;
            let mut wb_changed: Vec<String> = Vec::new();
            let mut fps = inst.payload.fingerprints.clone();
            let new_fp = b2.fingerprints();
            let add: BTreeSet<&str> = d.add.iter().map(String::as_str).collect();
            // Additions: whole records, rows of existing databases, views, reminders.
            for p in b2.pages.iter().filter(|p| add.contains(p.key.as_str())) {
                let parent = p.parent_id.clone().filter(|pid| load_page(tx, pid).ok().flatten().is_some_and(|r| r.deleted_at.is_none())).or_else(|| Some(inst.payload.root_page_id.clone()));
                let key = position_key(tx, &inst.workspace_id, parent.as_deref(), None, None, None)?;
                insert_page(tx, codec, &p.id, &inst.workspace_id, parent.as_deref(), p.kind, &key, &p.payload, now)?;
                insert_or_replace_doc(tx, codec, &p.id, "page", &p.doc, 1, now)?;
                changed.push(p.id.clone());
            }
            for db in &b2.dbs {
                if add.contains(db.key.as_str()) {
                    let parent = db.parent_id.clone().or_else(|| Some(inst.payload.root_page_id.clone()));
                    let key = position_key(tx, &inst.workspace_id, parent.as_deref(), None, None, None)?;
                    let mut d2 = db.clone();
                    d2.parent_id = parent;
                    db_insert(tx, codec, &d2, &inst.workspace_id, &key, now)?;
                    changed.push(db.id.clone());
                    continue;
                }
                if load_page(tx, &db.id)?.is_none_or(|r| r.deleted_at.is_some()) {
                    continue;
                }
                // Additive schema: missing properties and views.
                let props = load_props(tx, codec, &db.id, true)?;
                let mut last = props.iter().map(|p| p.sort_key.clone()).max();
                let mut schema_changed = false;
                for p in &db.props {
                    if !props.iter().any(|x| x.id == p.id) {
                        let k = key_between(last.as_deref(), None)?;
                        insert_prop(tx, codec, &db.id, &p.id, &k, &p.payload)?;
                        last = Some(k);
                        schema_changed = true;
                    }
                }
                let views = load_views(tx, codec, &db.id)?;
                let mut vlast = views.iter().map(|v| v.sort_key.clone()).max();
                for v in &db.views {
                    let exists: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM db_views WHERE id = ?1)", [&v.id], |r| r.get(0))?;
                    if !exists {
                        let k = key_between(vlast.as_deref(), None)?;
                        insert_view(tx, codec, &db.id, &v.id, &k, &v.payload)?;
                        vlast = Some(k);
                        schema_changed = true;
                    }
                }
                let rows = load_rows(tx, codec, &db.id)?;
                let mut rlast = rows.iter().map(|r| r.sort_key.clone()).max();
                let mut data_changed = false;
                for r in db.rows.iter().filter(|r| add.contains(r.key.as_str())) {
                    let exists: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM db_rows WHERE id = ?1)", [&r.id], |x| x.get(0))?;
                    if exists {
                        continue;
                    }
                    let k = key_between(rlast.as_deref(), None)?;
                    insert_row(tx, codec, &db.id, &r.id, &k, &r.payload, now)?;
                    rlast = Some(k);
                    data_changed = true;
                    changed.push(r.id.clone());
                }
                if schema_changed || data_changed {
                    crate::repo::databases::bump(tx, &db.id, schema_changed, data_changed)?;
                    if schema_changed {
                        changed.push(db.id.clone());
                    }
                }
            }
            for db in apply_option_changes(tx, codec, &b2, &opts)? {
                crate::repo::databases::bump(tx, &db, true, false)?;
                changed.push(db);
            }
            for w in b2.workbooks.iter().filter(|w| add.contains(w.key.as_str())) {
                let parent = w.parent_id.clone().or_else(|| Some(inst.payload.root_page_id.clone()));
                let key = position_key(tx, &inst.workspace_id, parent.as_deref(), None, None, None)?;
                let mut w2 = w.clone();
                w2.parent_id = parent;
                wb_insert(tx, codec, &w2, &inst.workspace_id, &key, now)?;
                changed.push(w.id.clone());
            }
            for r in b2.reminders.iter().filter(|r| add.contains(format!("reminder:{}", r.key).as_str())) {
                reminder_insert(tx, codec, r)?;
                changed.push(r.id.clone());
            }
            // What the new answers no longer make: reminders and rows go now, pages and databases to the Trash after
            // this write (with their sub-pages, as moving them by hand does).
            let mut to_trash = Vec::new();
            let mut emptied = BTreeSet::new();
            let mut dropped_rows = Vec::new();
            for o in &gone {
                match o.gone {
                    Some(Gone::Reminder) => {
                        tx.prepare_cached("DELETE FROM reminders WHERE id = ?1")?
                            .execute([&o.id])?;
                    }
                    Some(Gone::Row) => {
                        tx.prepare_cached("DELETE FROM db_rows WHERE id = ?1")?
                            .execute([&o.id])?;
                        dropped_rows.push(o.id.clone());
                        if let Some(db) = &o.db {
                            emptied.insert(db.clone());
                        }
                    }
                    Some(Gone::Trash) => to_trash.push(o.id.clone()),
                    None => {}
                }
            }
            for db in &emptied {
                crate::repo::databases::bump(tx, db, false, true)?;
                changed.push(db.clone());
            }
            // Updates.
            for c in &d.changes {
                if c.conflict && !accept.contains(&c.key) {
                    continue;
                }
                if let Some(p) = b2.pages.iter().find(|p| p.id == c.id) {
                    let row = load_page(tx, &p.id)?.ok_or(StoreError::NotFound("page"))?;
                    let mut payload = decode_page(codec, &row)?;
                    if c.fields.iter().any(|f| f == "title") {
                        payload.title.clone_from(&p.payload.title);
                        write_payload(tx, codec, &row, &payload, row.rev + 1, now)?;
                    }
                    if c.fields.iter().any(|f| f == "content") {
                        let cur = load_doc(tx, codec, &p.id)?;
                        let rev = cur.as_ref().map_or(0, |x| x.1);
                        if let Some((doc, _)) = cur {
                            insert_version(tx, codec, &p.id, VersionTargetKind::PageDoc, VersionReason::PreLifeapp, Some("Before the setup changed".into()), &serde_json::to_value(&doc)?, now)?;
                        }
                        insert_or_replace_doc(tx, codec, &p.id, "page", &p.doc, rev + 1, now)?;
                    }
                } else if let Some(db) = b2.dbs.iter().find(|d| d.id == c.id) {
                    if c.fields.iter().any(|f| f == "title") {
                        let row = load_page(tx, &db.id)?.ok_or(StoreError::NotFound("page"))?;
                        let mut payload = decode_page(codec, &row)?;
                        payload.title.clone_from(&db.page.title);
                        write_payload(tx, codec, &row, &payload, row.rev + 1, now)?;
                    }
                    // The settings of its properties the new answers change (a money column's currency, with its
                    // cells): what the review lists as an update of the database is written, not only stamped
                    // (r5-apps-currency). Here it is not a conflict, or you chose the app's version.
                    if c.fields.iter().any(|f| f == "schema") {
                        let od = made_db(before.as_ref(), &inst.payload.fingerprints, &db.id);
                        let moves = setting_moves(tx, codec, db, od)?;
                        if !moves.is_empty() {
                            let rows = apply_setting_moves(tx, codec, &db.id, &moves, now)?;
                            crate::repo::databases::bump(tx, &db.id, true, rows)?;
                        }
                    }
                } else if let Some((db, r)) = b2.dbs.iter().find_map(|d| d.rows.iter().find(|r| r.id == c.id).map(|r| (d, r))) {
                    if let Some((cur, _, _)) = crate::repo::rows::load_row(tx, codec, &r.id)? {
                        let mut p = cur.payload.clone();
                        let day_props = b2.dated.get(&r.id).map(|d| d.props.as_slice()).unwrap_or_default();
                        merge_row_values(&mut p.values, &r.payload.values, day_props);
                        save_row_payload(tx, codec, &r.id, cur.rev, &p, now)?;
                        crate::repo::databases::bump(tx, &db.id, false, true)?;
                    }
                } else if let Some(w) = b2.workbooks.iter().find(|w| w.id == c.id) {
                    tx.prepare_cached("DELETE FROM sheets WHERE workbook_id = ?1")?.execute([&w.id])?;
                    wb_write_rows(tx, codec, w)?;
                    wb_changed.push(w.id.clone());
                } else if let Some(r) = b2.reminders.iter().find(|r| r.id == c.id) {
                    let rev: i64 = tx.query_row("SELECT rev FROM reminders WHERE id = ?1", [&r.id], |x| x.get(0))?;
                    let e = codec.encode(&RecordLoc::row(TableTag::Reminders, &r.id, u64::try_from(rev + 1).unwrap_or(0)), &r.payload)?;
                    tx.prepare_cached("UPDATE reminders SET fire_at = ?2, fired_at = NULL, rev = ?3, enc = ?4, payload = ?5 WHERE id = ?1")?
                        .execute(params![r.id, r.fire_at, rev + 1, e.enc, e.payload])?;
                }
                if let Some(f) = new_fp.get(&c.id) {
                    fps.insert(c.id.clone(), f.clone());
                }
                changed.push(c.id.clone());
            }
            // An account you edited yourself follows the app's currency all the same ([`apply_setting_moves`]). When
            // that was the app's only change to it, it is made: the next tune-up must not list it again.
            for c in d.changes.iter().filter(|c| c.conflict && !accept.contains(&c.key)) {
                if only_currency_moved(tx, codec, before.as_ref(), &b2, &c.id)?
                    && let Some(f) = new_fp.get(&c.id)
                {
                    fps.insert(c.id.clone(), f.clone());
                }
            }
            for id in changed.iter() {
                if let Some(f) = new_fp.get(id) {
                    fps.insert(id.clone(), f.clone());
                }
            }
            let mut p = inst.payload.clone();
            p.disabled_keys = disabled;
            p.answers = answers;
            for (k, v) in &b2.key_map {
                p.key_map.insert(k.clone(), v.clone());
            }
            p.fingerprints = fps;
            p.touched = d.touched;
            for id in &changed {
                if accept.iter().any(|k| b2.key_map.get(k) == Some(id) || d.changes.iter().any(|c| &c.key == k && &c.id == id)) {
                    p.touched.remove(id);
                }
            }
            for (k, v) in schedules_of(&b2) {
                p.schedules.insert(k, v);
            }
            // The day each dated record the app holds was made (a record it adds now: today).
            for (id, day) in made_on_of(&b2) {
                if p.fingerprints.contains_key(&id) {
                    p.made_on.entry(id).or_insert(day);
                }
            }
            // The app no longer holds what it took away: a later tune-up that makes it again adds it afresh (or
            // restores it from the Trash) instead of taking it for something the user deleted.
            for o in &gone {
                p.fingerprints.remove(&o.id);
                p.touched.remove(&o.id);
                p.schedules.remove(&o.id);
                p.made_on.remove(&o.id);
                p.key_map.remove(&o.item.key);
                if o.item.kind == "database" {
                    let inner = format!("{}.", o.item.key);
                    p.key_map.retain(|k, _| !k.starts_with(&inner));
                }
            }
            p.manifest_version = manifest_of(&inst.app_id)?.version.clone();
            save_instance(tx, codec, &inst, &p)?;
            changed.sort();
            changed.dedup();
            let metas: Vec<PageMeta> = changed.iter().filter_map(|id| load_meta(tx, codec, id).ok().flatten()).collect();
            Ok((changed, metas, wb_changed, to_trash, dropped_rows))
        })?;
        Self::unindex_rows(&s, &dropped_rows);
        // Only theirs: another open spreadsheet keeps its undo steps.
        crate::repo::workbooks::forget_engines(&s, &wb_changed);
        if !to_trash.is_empty() {
            self.page_delete(&to_trash)?;
        }
        progress.progress(1, 2, "Updating search");
        self.after_write(&s, &b, &metas);
        self.invalidate_metrics(instance_id);
        progress.progress(2, 2, "Done");
        Ok(TuneupResult { changed })
    }

    /// Rows an app deleted for good (a tune-up's "Remove", "Remove sample data") leave search at once, as rows deleted
    /// for good do (`db_rows_purge`): a hit for one would open "This row doesn't exist" until the next launch rebuilt
    /// the index (fix2c-apps r3 #1).
    fn unindex_rows(s: &Arc<Session>, ids: &[String]) {
        if ids.is_empty() {
            return;
        }
        let mut idx = s.search.write();
        let mut links = s.links.write();
        for id in ids {
            idx.remove(id);
            links.remove(id);
        }
    }

    fn strip_app(
        tx: &Transaction<'_>,
        codec: &Codec,
        p: &InstancePayload,
        instance_id: &str,
        now: i64,
    ) -> Result<Vec<String>> {
        let mut out = Vec::new();
        let mut ids: BTreeSet<&String> = p.key_map.values().collect();
        ids.insert(&p.root_page_id);
        for id in ids {
            let Some(row) = load_page(tx, id)? else {
                continue;
            };
            let mut payload = decode_page(codec, &row)?;
            if payload.app_instance_id.as_deref() == Some(instance_id) {
                payload.app_instance_id = None;
                write_payload(tx, codec, &row, &payload, row.rev + 1, now)?;
                out.push(row.id.clone());
            }
        }
        Ok(out)
    }

    /// `lifeapp_detach`: generated content becomes ordinary content; metrics, insights, tune-ups and the app's own
    /// reminders stop (an app that is gone doesn't tell you to plan your day).
    pub fn lifeapp_detach(&self, instance_id: &str) -> Result<()> {
        let s = self.session()?;
        let inst = self.instance(&s, instance_id)?;
        // The finance hubs are the app itself: they find their databases through the app link this removes, so a
        // detached Money, Investments or Taxes would be an empty hub for good. Uninstalling with "keep" is how their
        // pages and databases outlive the app (the app menu offers that instead).
        if FINANCE_HUBS.contains(&inst.app_id.as_str()) {
            let name = manifest_of(&inst.app_id).map_or("This app", |m| m.title.as_str());
            return Err(StoreError::invalid(format!(
                "{name} can’t be detached. To keep its pages and databases without the app, uninstall it and keep them."
            )));
        }
        let now = self.now();
        let (sess, iid) = (Arc::clone(&s), instance_id.to_owned());
        let metas = self.write(move |tx| {
            let codec = &sess.codec;
            let stripped = Self::strip_app(tx, codec, &inst.payload, &iid, now)?;
            // Its reminders go with the app, as on uninstall: nothing would explain them any more.
            for (_, id) in inst
                .payload
                .key_map
                .iter()
                .filter(|(k, _)| k.starts_with("reminder:"))
            {
                tx.prepare_cached("DELETE FROM reminders WHERE id = ?1")?
                    .execute([id])?;
            }
            let mut p = inst.payload.clone();
            drop_reminders(tx, &p)?;
            p.key_map.retain(|k, _| !k.starts_with("reminder:"));
            p.schedules.clear();
            p.detached = true;
            save_instance(tx, codec, &inst, &p)?;
            Ok(stripped
                .iter()
                .filter_map(|id| load_meta(tx, codec, id).ok().flatten())
                .collect::<Vec<_>>())
        })?;
        self.invalidate_metrics(instance_id);
        if let Some(ws) = metas.first().map(|m| m.workspace_id.clone()) {
            self.emit(StoreEvent::TreeChanged {
                workspace_id: ws,
                upserted: metas,
                removed: Vec::new(),
            });
        }
        Ok(())
    }

    /// `lifeapp_uninstall`: removes the instance and its reminders. With `keep_content` the generated pages stay
    /// (as ordinary pages); otherwise they move to the trash (restorable for the trash retention period). This is
    /// also the "Undo {App} setup" action.
    pub fn lifeapp_uninstall(&self, instance_id: &str, keep_content: bool) -> Result<()> {
        let s = self.session()?;
        let inst = self.instance(&s, instance_id)?;
        let now = self.now();
        let (sess, iid) = (Arc::clone(&s), instance_id.to_owned());
        let p = inst.payload.clone();
        let metas = self.write(move |tx| {
            let codec = &sess.codec;
            let stripped = if keep_content {
                Self::strip_app(tx, codec, &p, &iid, now)?
            } else {
                Vec::new()
            };
            drop_reminders(tx, &p)?;
            tx.prepare_cached("DELETE FROM lifeapp_instances WHERE id = ?1")?
                .execute([&iid])?;
            Ok(stripped
                .iter()
                .filter_map(|id| load_meta(tx, codec, id).ok().flatten())
                .collect::<Vec<_>>())
        })?;
        self.invalidate_metrics(instance_id);
        if keep_content {
            if let Some(ws) = metas.first().map(|m| m.workspace_id.clone()) {
                self.emit(StoreEvent::TreeChanged {
                    workspace_id: ws,
                    upserted: metas,
                    removed: Vec::new(),
                });
            }
        } else {
            let tops: Vec<String> = self.read(|c| {
                let mut out = Vec::new();
                for id in inst
                    .payload
                    .key_map
                    .values()
                    .chain(std::iter::once(&inst.payload.root_page_id))
                {
                    if let Some(r) = load_page(c, id)?
                        && r.deleted_at.is_none()
                        && r.parent_id
                            .as_ref()
                            .is_none_or(|pid| !inst.payload.key_map.values().any(|v| v == pid))
                    {
                        out.push(r.id);
                    }
                }
                out.sort();
                out.dedup();
                Ok(out)
            })?;
            self.page_delete(&tops)?;
        }
        Ok(())
    }

    pub(crate) fn invalidate_metrics(&self, instance_id: &str) {
        METRIC_CACHE.lock().retain(|e| e.instance != instance_id);
        DATA_CACHE.lock().retain(|e| e.instance != instance_id);
    }

    /// Everything metric functions read for an instance, through the session cache.
    ///
    /// The cache signature comes first and costs a few indexed reads: today, the instance record's revision, each
    /// database's `(schema_rev, data_rev)` (and those of other apps' databases when a metric reads them), the
    /// Spreadsheet Studio counters and, only when a metric reads the clock, the minute. Rows are loaded only on a
    /// miss, through the database cache (`load_world_cached`: unchanged databases are not decoded again and rows are
    /// shared, never copied), so a warm call never touches a row and an edit re-decodes only what it changed.
    pub(crate) fn metric_data(
        &self,
        s: &Arc<Session>,
        inst: &InstanceRow,
        m: &LifeAppManifest,
    ) -> Result<(Arc<MetricData>, String)> {
        let cx = self.build_ctx(&inst.id, None)?;
        let db_keys: Vec<String> = m
            .templates
            .iter()
            .filter(|t| t.kind == TemplateKind::Database)
            .map(|t| t.key.clone())
            .collect();
        let key_map = inst.payload.key_map.clone();
        let needs_others = m
            .metrics
            .iter()
            .any(|x| x.func.as_deref() == Some("tax.taxes_fund"));
        // Spreadsheet Studio's spreadsheets: generated ones (installs before 1.0) and the ones made from its
        // templates (the newest few, to bound the work).
        let mut studio: Vec<String> = m
            .templates
            .iter()
            .filter(|t| t.kind == TemplateKind::Workbook)
            .filter_map(|t| key_map.get(&t.key).cloned())
            .collect();
        studio.extend(
            inst.payload
                .workbooks
                .iter()
                .rev()
                .take(STUDIO_METRIC_WORKBOOKS)
                .cloned(),
        );
        let mut signature = format!("{}|{}|i{}", cx.today(), cx.tz.name(), inst.rev);
        if reads_clock(m) {
            signature.push_str(&format!("|m{}", cx.now_ms / 60_000));
        }
        // Which databases the metrics read: (template key, id) of this instance, and of the others when needed.
        let others_of: Vec<(String, BTreeMap<String, String>, Vec<String>)> = if needs_others {
            self.read(|c| list_instances(c, &s.codec, Some(&inst.workspace_id)))?
                .into_iter()
                .filter(|o| o.id != inst.id && !o.payload.detached)
                .filter_map(|o| {
                    let om = la::manifest(&o.app_id)?;
                    let keys: Vec<String> = om
                        .templates
                        .iter()
                        .filter(|t| t.kind == TemplateKind::Database)
                        .map(|t| t.key.clone())
                        .collect();
                    Some((o.app_id.clone(), o.payload.key_map.clone(), keys))
                })
                .collect()
        } else {
            Vec::new()
        };
        let is_studio = m.id == "spreadsheet-studio";
        let ws = inst.workspace_id.clone();
        let (live, live_others, workbook_count, studio_live, inputs_filled) = self.read(|c| {
            let revs = |km: &BTreeMap<String, String>,
                        keys: &[String],
                        sig: &mut String|
             -> Result<Vec<(String, String, i64)>> {
                let mut out = Vec::new();
                for k in keys {
                    let Some(id) = km.get(k) else { continue };
                    let Some((schema_rev, data_rev)) = live_db_revs(c, id)? else {
                        continue;
                    };
                    sig.push_str(&format!("|{id}:{schema_rev}:{data_rev}"));
                    out.push((k.clone(), id.clone(), data_rev));
                }
                Ok(out)
            };
            let mut sig = String::new();
            let live = revs(&key_map, &db_keys, &mut sig)?;
            let mut live_others = Vec::new();
            for (app, km, keys) in &others_of {
                sig.push_str(&format!("|{app}"));
                live_others.push((app.clone(), revs(km, keys, &mut sig)?));
            }
            let workbook_count: u32 = if is_studio {
                c.query_row(
                    "SELECT COUNT(*) FROM pages WHERE workspace_id = ?1 AND kind = 'sheet' AND deleted_at IS NULL",
                    [&ws],
                    |r| r.get(0),
                )?
            } else {
                0
            };
            let mut studio_live = Vec::new();
            let mut filled = 0u32;
            for id in &studio {
                if !load_page(c, id)?.is_some_and(|r| r.deleted_at.is_none() && r.kind == "sheet") {
                    continue;
                }
                // The first tab holds the inputs; a band rewritten after the build means someone typed there.
                let rev: Option<i64> = c
                    .query_row(
                        "SELECT MAX(b.rev) FROM sheet_bands b WHERE b.sheet_id = (SELECT s.id FROM sheets s WHERE s.workbook_id = ?1 ORDER BY s.sort_key, s.id LIMIT 1)",
                        [id],
                        |r| r.get(0),
                    )
                    .optional()?
                    .flatten();
                if rev.is_some_and(|r| r > 1) {
                    filled += 1;
                }
                // Lint reads every cell: its inputs change when any band of the spreadsheet is rewritten.
                let (max_rev, bands): (i64, i64) = c.query_row(
                    "SELECT COALESCE(MAX(b.rev), 0), COUNT(*) FROM sheet_bands b JOIN sheets s ON s.id = b.sheet_id WHERE s.workbook_id = ?1",
                    [id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )?;
                sig.push_str(&format!("|wb:{id}:{max_rev}:{bands}"));
                studio_live.push(id.clone());
            }
            sig.push_str(&format!("|sheets:{workbook_count}|inputs:{filled}"));
            Ok((
                (live, sig),
                live_others,
                workbook_count,
                studio_live,
                filled,
            ))
        })?;
        let (live, db_sig) = live;
        signature.push_str(&db_sig);
        let weak = Arc::downgrade(s);
        {
            let cache = DATA_CACHE.lock();
            if let Some(e) = cache.iter().find(|e| {
                e.instance == inst.id && e.signature == signature && Weak::ptr_eq(&e.session, &weak)
            }) {
                return Ok((Arc::clone(&e.data), signature));
            }
        }
        // Miss: resolve the answers and load the databases (shared rows from the database cache).
        let resolved = crate::lifeapps::answers::resolve(
            m,
            &inst.payload.answers,
            inst.payload.mode,
            cx.today(),
        )?;
        let (_, pack) = pack_for(m, &inst.payload.answers, inst.payload.mode, cx.today());
        let load = |c: &Connection,
                    km: &BTreeMap<String, String>,
                    live: &[(String, String, i64)]|
         -> Result<BTreeMap<String, DbData>> {
            let mut out = BTreeMap::new();
            for (k, id, data_rev) in live {
                let world = match load_world_cached(c, s, id) {
                    Ok(w) => w,
                    Err(StoreError::NotFound(_)) => continue,
                    Err(e) => return Err(e),
                };
                let Some(d) = world.db(id) else { continue };
                let prefix = format!("{k}.prop:");
                let by_key = km
                    .iter()
                    .filter_map(|(kk, v)| {
                        kk.strip_prefix(&prefix).map(|p| (p.to_owned(), v.clone()))
                    })
                    .collect();
                out.insert(
                    k.clone(),
                    DbData {
                        id: id.clone(),
                        props: d.props.clone(),
                        by_key,
                        roles: d.info.roles.clone(),
                        rows: d.rows.clone(),
                        data_rev: *data_rev,
                        tz: cx.tz,
                    },
                );
            }
            Ok(out)
        };
        let (dbs, others) = self.read(|c| {
            let dbs = load(c, &key_map, &live)?;
            let mut others = BTreeMap::new();
            for ((app, km, _), (_, lo)) in others_of.iter().zip(&live_others) {
                others.insert(app.clone(), load(c, km, lo)?);
            }
            Ok((dbs, others))
        })?;
        let mut lint = BTreeMap::new();
        for id in &studio_live {
            if let Ok(items) = self.sheet_lint(id) {
                for i in items {
                    *lint.entry(i.rule).or_insert(0u32) += 1;
                }
            }
        }
        // Figures in the currency the person chose for the app, else the workspace's (r5-apps-currency).
        let currency = crate::lifeapps::answers::chosen_currency(&resolved.answers)
            .unwrap_or_else(|| cx.currency.clone());
        let data = Arc::new(MetricData {
            app_id: m.id.clone(),
            instance_id: inst.id.clone(),
            answers: resolved.answers,
            today: cx.today(),
            tz: cx.tz,
            now_ms: cx.now_ms,
            installed_at: inst.installed_at,
            currency,
            pack,
            dbs,
            others,
            lint,
            workbook_count,
            inputs_filled,
        });
        {
            let mut cache = DATA_CACHE.lock();
            cache.retain(|e| {
                e.session.strong_count() > 0
                    && !(e.instance == inst.id && Weak::ptr_eq(&e.session, &weak))
            });
            if cache.len() >= MAX_DATA_CACHE {
                cache.remove(0);
            }
            cache.push(DataEntry {
                session: weak,
                instance: inst.id.clone(),
                signature: signature.clone(),
                data: Arc::clone(&data),
            });
        }
        Ok((data, signature))
    }

    fn compute_metrics(
        &self,
        s: &Arc<Session>,
        inst: &InstanceRow,
    ) -> Result<(BTreeMap<String, MetricValue>, Arc<MetricData>)> {
        let m = manifest_of(&inst.app_id)?;
        let (data, mut sig) = self.metric_data(s, inst, m)?;
        let weak = Arc::downgrade(s);
        let cached = |sig: &str| {
            METRIC_CACHE
                .lock()
                .iter()
                .find(|e| {
                    e.instance == inst.id && e.signature == sig && Weak::ptr_eq(&e.session, &weak)
                })
                .map(|e| e.values.clone())
        };
        // The provider's values read data outside this instance's databases (e.g. Portfolio and market prices). A
        // provider that names what they read (`cache_key`) is asked only on a miss; one that does not is asked on
        // every pass, and its values are part of the signature, so a cached pass never serves stale ones.
        let provider = PROVIDER.read().clone();
        let key = provider.as_deref().and_then(|p| p.cache_key(self, &data));
        if let Some(k) = &key {
            sig.push_str(&format!("|pk:{k}"));
            if let Some(values) = cached(&sig) {
                return Ok((values, data));
            }
        }
        let overrides = provider
            .as_deref()
            .map(|p| p.overrides(self, &data))
            .unwrap_or_default();
        if key.is_none() {
            for (k, v) in &overrides {
                sig.push_str(&format!("|ov:{k}={}", v.value));
            }
            if let Some(values) = cached(&sig) {
                return Ok((values, data));
            }
        }
        let values = metrics::compute_all(m, &data, &overrides);
        {
            let mut cache = METRIC_CACHE.lock();
            cache.retain(|e| e.session.strong_count() > 0 && e.instance != inst.id);
            if cache.len() >= MAX_CACHE {
                cache.remove(0);
            }
            cache.push(CacheEntry {
                session: weak,
                instance: inst.id.clone(),
                signature: sig,
                values: values.clone(),
            });
        }
        self.auto_tick_metrics(s, inst, m, &data, &values)?;
        Ok((values, data))
    }

    fn auto_tick_metrics(
        &self,
        s: &Arc<Session>,
        inst: &InstanceRow,
        m: &LifeAppManifest,
        data: &MetricData,
        values: &BTreeMap<String, MetricValue>,
    ) -> Result<()> {
        let ctx = metrics::context(data, values);
        let due: Vec<String> = m
            .checklist
            .iter()
            .filter(|c| !inst.payload.checklist.contains_key(&c.id))
            .filter(|c| {
                c.auto_tick.as_ref().is_some_and(|a| {
                    a.event == "metrics"
                        && crate::lifeapps::answers::test(a.where_.as_deref(), &ctx)
                })
            })
            .map(|c| c.id.clone())
            .collect();
        if !due.is_empty() {
            self.tick(s, &inst.id, &due)?;
        }
        Ok(())
    }

    pub(crate) fn tick(&self, s: &Arc<Session>, instance_id: &str, items: &[String]) -> Result<()> {
        let now = self.now();
        let (sess, iid, items) = (Arc::clone(s), instance_id.to_owned(), items.to_vec());
        self.write(move |tx| {
            let inst = load_instance(tx, &sess.codec, &iid)?.ok_or(StoreError::NotFound("app"))?;
            let mut p = inst.payload.clone();
            for i in &items {
                p.checklist.entry(i.clone()).or_insert(now);
            }
            if p != inst.payload {
                save_instance(tx, &sess.codec, &inst, &p)?;
            }
            Ok(())
        })
    }

    /// `lifeapp_metrics`: the named metrics (all when `names` is empty).
    pub fn lifeapp_metrics(
        &self,
        instance_id: &str,
        names: &[String],
    ) -> Result<BTreeMap<String, MetricValue>> {
        let s = self.session()?;
        let inst = self.instance(&s, instance_id)?;
        if inst.payload.detached {
            return Ok(BTreeMap::new());
        }
        let (mut values, _) = self.compute_metrics(&s, &inst)?;
        if !names.is_empty() {
            for n in names {
                if !values.contains_key(n) {
                    return Err(StoreError::invalid_field(
                        "names",
                        format!("unknown metric {n}"),
                    ));
                }
            }
            values.retain(|k, _| names.contains(k));
        }
        Ok(values)
    }

    /// `lifeapp_insights`: ranked insights of one instance, or of every attached instance when `None` (Home).
    pub fn lifeapp_insights(&self, instance_id: Option<&str>) -> Result<Vec<Insight>> {
        let s = self.session()?;
        let instances = match instance_id {
            Some(id) => vec![self.instance(&s, id)?],
            None => self.read(|c| list_instances(c, &s.codec, None))?,
        };
        let mut out = Vec::new();
        for inst in instances.iter().filter(|i| !i.payload.detached) {
            let Some(m) = la::manifest(&inst.app_id) else {
                continue;
            };
            let (values, data) = self.compute_metrics(&s, inst)?;
            out.extend(advisor::evaluate(
                m,
                &data,
                &values,
                &inst.payload.key_map,
                &inst.payload.muted,
                self.now(),
            ));
        }
        advisor::rank(&mut out);
        Ok(out)
    }

    /// `lifeapp_insight_mute`: mutes a rule until `until` (`None` unmutes).
    pub fn lifeapp_insight_mute(
        &self,
        instance_id: &str,
        rule_id: &str,
        until: Option<i64>,
    ) -> Result<()> {
        let s = self.session()?;
        let inst = self.instance(&s, instance_id)?;
        let m = manifest_of(&inst.app_id)?;
        if !m.advisor.iter().any(|r| r.id == rule_id) {
            return Err(StoreError::NotFound("advisor rule"));
        }
        let (sess, iid, rid) = (Arc::clone(&s), instance_id.to_owned(), rule_id.to_owned());
        self.write(move |tx| {
            let inst = load_instance(tx, &sess.codec, &iid)?.ok_or(StoreError::NotFound("app"))?;
            let mut p = inst.payload.clone();
            match until {
                Some(t) => {
                    p.muted.insert(rid, Some(t));
                }
                None => {
                    p.muted.remove(&rid);
                }
            }
            save_instance(tx, &sess.codec, &inst, &p)
        })
    }

    /// `lifeapp_checklist_tick`.
    pub fn lifeapp_checklist_tick(&self, instance_id: &str, item_id: &str) -> Result<()> {
        let s = self.session()?;
        let inst = self.instance(&s, instance_id)?;
        let m = manifest_of(&inst.app_id)?;
        if !m.checklist.iter().any(|c| c.id == item_id) {
            return Err(StoreError::NotFound("checklist item"));
        }
        self.tick(&s, instance_id, &[item_id.to_owned()])
    }

    /// Auto-ticks checklist items listening for `event` (`finance.import_committed`, `budget.assigned`, …).
    /// `data` fields are visible to `where` conditions as `answers.event_<field>`. Returns `(instance, item)` pairs.
    pub fn lifeapp_event(
        &self,
        event: &str,
        data: &Map<String, Value>,
    ) -> Result<Vec<(String, String)>> {
        let s = self.session()?;
        let instances = self.read(|c| list_instances(c, &s.codec, None))?;
        let mut out = Vec::new();
        for inst in instances.iter().filter(|i| !i.payload.detached) {
            let Some(m) = la::manifest(&inst.app_id) else {
                continue;
            };
            let mut answers = inst.payload.answers.clone();
            for (k, v) in data {
                answers.insert(format!("event_{k}"), v.clone());
            }
            let ctx = AnswerContext::new(&answers, self.build_ctx(&inst.id, None)?.today());
            let items: Vec<String> = m
                .checklist
                .iter()
                .filter(|c| !inst.payload.checklist.contains_key(&c.id))
                .filter(|c| {
                    c.auto_tick.as_ref().is_some_and(|a| {
                        a.event == event
                            && crate::lifeapps::answers::test(a.where_.as_deref(), &ctx)
                    })
                })
                .map(|c| c.id.clone())
                .collect();
            if !items.is_empty() {
                self.tick(&s, &inst.id, &items)?;
                out.extend(items.into_iter().map(|i| (inst.id.clone(), i)));
            }
        }
        Ok(out)
    }

    /// `lifeapp_sample_data`: adds (`on`) or removes the instance's sample rows. Returns the rows affected.
    pub fn lifeapp_sample_data(&self, instance_id: &str, on: bool) -> Result<SampleResult> {
        let s = self.session()?;
        let inst = self.instance(&s, instance_id)?;
        let now = self.now();
        let sess = Arc::clone(&s);
        if !on {
            let (n, removed, changed) = self.write(move |tx| {
                let codec = &sess.codec;
                let mut n = 0;
                let mut dbs = BTreeSet::new();
                let mut removed = Vec::new();
                for id in &inst.payload.sample_rows {
                    let row: Option<(String, Option<i64>)> = tx
                        .query_row(
                            "SELECT database_id, deleted_at FROM db_rows WHERE id = ?1",
                            [id],
                            |r| Ok((r.get(0)?, r.get(1)?)),
                        )
                        .optional()?;
                    if let Some((db, deleted_at)) = row {
                        // A sample row already in Trash goes too, but only the rows still there are counted.
                        let gone = tx
                            .prepare_cached("DELETE FROM db_rows WHERE id = ?1")?
                            .execute([id])?;
                        if deleted_at.is_none() {
                            n += gone;
                        }
                        dbs.insert(db);
                        removed.push(id.clone());
                    }
                }
                for db in &dbs {
                    crate::repo::databases::bump(tx, db, false, true)?;
                }
                let mut p = inst.payload.clone();
                p.sample_rows.clear();
                save_instance(tx, codec, &inst, &p)?;
                Ok((n, removed, dbs))
            })?;
            Self::unindex_rows(&s, &removed);
            self.invalidate_metrics(instance_id);
            // The open screens hear of it as of any other write.
            for db in &changed {
                self.db_changed(db);
            }
            return Ok(SampleResult { rows: n });
        }
        // Sample rows are already there: adding again would double them (the mock answers the same way). When they
        // were all deleted by hand, new ones are added (the ids of the old ones are replaced below).
        if self.read(|c| any_live_row(c, &inst.payload.sample_rows))? {
            return Ok(SampleResult { rows: 0 });
        }
        let m = manifest_of(&inst.app_id)?;
        let (_, pack) = pack_for(
            m,
            &inst.payload.answers,
            inst.payload.mode,
            self.local_today()?,
        );
        let cx = self.build_ctx(&inst.id, pack)?;
        let sel = plan::select(
            m,
            &inst.payload.answers,
            inst.payload.mode,
            &inst.payload.disabled_keys,
            cx.today(),
            cx.pack.as_ref(),
        )?;
        let extra: Vec<ExtraRow> = sample::generate(
            &m.sample.generator,
            m.sample.seed,
            cx.today(),
            &sel.resolved.answers,
        );
        let b = build::build_with(m, &sel, &cx, &extra)?;
        let (n, changed) = self.write(move |tx| {
            let codec = &sess.codec;
            let mut ids = Vec::new();
            let mut dbs = Vec::new();
            for d in &b.dbs {
                let exists = load_page(tx, &d.id)?.is_some_and(|r| r.deleted_at.is_none());
                if !exists {
                    continue;
                }
                let rows = load_rows(tx, codec, &d.id)?;
                let mut last = rows.iter().map(|r| r.sort_key.clone()).max();
                let mut changed = false;
                for r in d.rows.iter().filter(|r| r.source == "sample") {
                    // Sample ids are the same every time: one still there is kept; one the person moved to Trash is
                    // replaced by a fresh copy (it was sample data, never theirs).
                    let deleted_at: Option<Option<i64>> = tx
                        .query_row(
                            "SELECT deleted_at FROM db_rows WHERE id = ?1",
                            [&r.id],
                            |x| x.get(0),
                        )
                        .optional()?;
                    match deleted_at {
                        Some(None) => continue,
                        Some(Some(_)) => {
                            tx.prepare_cached("DELETE FROM db_rows WHERE id = ?1")?
                                .execute([&r.id])?;
                        }
                        None => {}
                    }
                    let k = key_between(last.as_deref(), None)?;
                    insert_row(tx, codec, &d.id, &r.id, &k, &r.payload, now)?;
                    last = Some(k);
                    ids.push(r.id.clone());
                    changed = true;
                }
                if changed {
                    crate::repo::databases::bump(tx, &d.id, false, true)?;
                    dbs.push(d.id.clone());
                }
            }
            let mut p = inst.payload.clone();
            p.sample_rows.extend(ids.iter().cloned());
            p.sample_rows.sort();
            p.sample_rows.dedup();
            save_instance(tx, codec, &inst, &p)?;
            Ok((ids.len(), dbs))
        })?;
        let _ = self.db_index_rows();
        self.invalidate_metrics(instance_id);
        for db in &changed {
            self.db_changed(db);
        }
        Ok(SampleResult { rows: n })
    }

    /// Re-arms recurring life-app reminders that have fired: each gets its next occurrence. Call after the
    /// scheduler fires reminders. Returns the number re-armed.
    pub fn lifeapp_rearm_reminders(&self) -> Result<usize> {
        let s = self.session()?;
        let instances = self.read(|c| list_instances(c, &s.codec, None))?;
        // An app detached before 1.0 kept its reminders: they stop here.
        let (gone, instances): (Vec<InstanceRow>, Vec<InstanceRow>) =
            instances.into_iter().partition(|i| i.payload.detached);
        if gone.iter().any(|i| !i.payload.schedules.is_empty()) {
            self.write(move |tx| {
                for i in gone {
                    drop_reminders(tx, &i.payload)?;
                }
                Ok(())
            })?;
        }
        let now = self.now();
        let tz: chrono_tz::Tz = self
            .vault_settings()?
            .timezone
            .parse()
            .unwrap_or(chrono_tz::UTC);
        let mut todo: Vec<(String, i64)> = Vec::new();
        // One detached before its reminders went with it: they fire once more at most.
        for inst in instances.iter().filter(|i| !i.payload.detached) {
            for (id, sch) in &inst.payload.schedules {
                let fired: Option<Option<i64>> = self.read(|c| {
                    Ok(
                        c.prepare_cached("SELECT fired_at FROM reminders WHERE id = ?1")?
                            .query_row([id], |r| r.get(0))
                            .optional()?,
                    )
                })?;
                if !matches!(fired, Some(Some(_))) {
                    continue;
                }
                let Ok(rule) = crate::life::recurrence::Rule::parse(
                    &sch.schedule.rrule,
                    &sch.schedule.dtstart,
                    Some(tz.name()),
                ) else {
                    continue;
                };
                let after = now + sch.schedule.days_before * 86_400_000;
                if let Some(next) = crate::life::recurrence::next_after_ms(
                    &rule,
                    after,
                    crate::query::model::RecurrenceMode::Schedule,
                ) {
                    todo.push((id.clone(), next - sch.schedule.days_before * 86_400_000));
                }
            }
        }
        let n = todo.len();
        if n > 0 {
            self.write(move |tx| {
                for (id, at) in todo {
                    tx.prepare_cached(
                        "UPDATE reminders SET fire_at = ?2, fired_at = NULL WHERE id = ?1",
                    )?
                    .execute(params![id, at])?;
                }
                Ok(())
            })?;
        }
        Ok(n)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pack_derivation_filters_documents() {
        let pack = json!({
            "id": "us-federal-2026", "country": "US", "year": 2026,
            "documents": [{"when": "income:employment", "docs": ["W-2"]}, {"when": "income:interest", "docs": ["1099-INT"]}, {"when": "event:bought_home|deduction:mortgage", "docs": ["1098"]}],
            "expectedBy": {"W-2": "01-31", "1098": "01-31"},
            "estimated": {"periods": [{"id": "Q1", "due": "2026-04-15"}]}
        });
        let answers = json!({"income": ["employment"], "events": ["bought_home"]})
            .as_object()
            .cloned()
            .unwrap();
        let d = derive_pack(&pack, &answers);
        let docs = d["selectedDocuments"].as_array().unwrap();
        assert_eq!(docs.len(), 2);
        assert_eq!(docs[0]["expectedBy"], json!("2027-01-31"));
        assert_eq!(docs[1]["name"], json!("1098"));
        assert_eq!(d["estimatedPeriods"][0]["id"], json!("Q1"));
        let pack = json!({ "year": 2026, "documents": [
            {"when": "income:dividends", "unless": "income:brokerage", "docs": ["1099-DIV"]},
            {"when": "income:brokerage", "docs": ["Consolidated 1099"]}
        ]});
        let names = |income: Value| -> Vec<String> {
            let a = json!({ "income": income }).as_object().cloned().unwrap();
            let d = derive_pack(&pack, &a);
            let docs = d["selectedDocuments"].as_array().unwrap();
            docs.iter()
                .map(|x| x["name"].as_str().unwrap().to_owned())
                .collect()
        };
        assert_eq!(
            names(json!(["dividends", "brokerage"])),
            ["Consolidated 1099"]
        );
        assert_eq!(names(json!(["dividends"])), ["1099-DIV"]);
    }
}
