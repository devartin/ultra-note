//! Finance commands (SPEC §11.3 "Finance", §15, §16.2).
//!
//! `emp-finance` is pure; this module is the glue of §15: it loads the databases of a life-app instance from
//! `emp-store` through the instance's record key map (`lifeapp_key_map`: the generated databases and their
//! properties by manifest key), reads columns **by semantic role** (§15.0) or manifest property key, falling back to
//! roles and manifest titles / property names for databases the key map does not name, converts rows into finance
//! inputs, runs the engines and writes results back as rows. The budget method and month start come from the
//! stored configuration, else from the wizard answers (`lifeapp_answers`).
//!
//! App-side state that has no database of its own lives in the encrypted kv store:
//! * `fin.rules` — categorisation rules per instance (the IPC `Rule` shape, richer than the *Rules* database);
//! * `fin.profiles` — CSV import profiles by header fingerprint (§15.2);
//! * `fin.budget` — the budget configuration per instance (method, month start day);
//! * `fin.networth` — the last month the automatic net-worth snapshot ran, per instance.
//!
//! Statement imports are staged in memory between `finance_import_start`, `_preview` and `_commit` (bounded, 30 min).

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, LazyLock};
use std::time::{Duration, Instant};

use chrono::{Datelike, NaiveDate};
use emp_finance::budget::{self, Assignment, BudgetConfig, BudgetInput, BudgetMethod, BudgetMonth};
use emp_finance::calendar::HolidayCalendar;
use emp_finance::import::{ImportFormat, ImportMapping, ImportOptions, StatementTxn};
use emp_finance::ledger::{Account, AccountType, Category, Txn, balance_as_of};
use emp_finance::money::Currency;
use emp_finance::period::{YearMonth, budget_period};
use emp_finance::rules::{CategoryLearner, Rule, RuleSet, RuleTxn};
use emp_finance::{Decimal, FinanceError};
use emp_store::dbmodel::{
    CellValue, DbSchema, Property, RecurrenceMode, RecurrenceValue, RowDto, RowUpdate, rich,
    rich_plain,
};
use emp_store::model::{PageKind, PageMeta};
use emp_store::query::config::HasConfig;
use emp_store::{MetricValue, Store};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::{AppHandle, Manager, State, Webview};

use super::import::{caps, peek_file};
use super::job_sink;
use super::recent::{Recent, session_cap};
use crate::error::{ApiError, ApiResult, ErrorCode};
use crate::grants::GrantPurpose;
use crate::jobs::JobRef;
use crate::state::{AppState, blocking};
use crate::validate;

#[cfg(test)]
mod bank_tests;
pub mod edit;
pub mod history;
pub mod payees;

/// kv namespace of categorisation rules.
pub const RULES_NS: &str = "fin.rules";
/// kv namespace of CSV import profiles.
pub const PROFILES_NS: &str = "fin.profiles";
/// kv namespace of budget configuration.
pub const BUDGET_NS: &str = "fin.budget";
/// kv namespace recording, per Money HQ instance, the month whose automatic net-worth snapshot check ran.
pub const NETWORTH_NS: &str = "fin.networth";
/// Most months one automatic net-worth catch-up writes.
pub const MAX_AUTO_SNAPSHOT_MONTHS: usize = 120;
/// Staged statement imports.
pub const MAX_IMPORTS: usize = 8;
/// Lifetime of a staged statement import.
pub const IMPORT_TTL: Duration = Duration::from_secs(30 * 60);
/// Rules per instance.
pub const MAX_RULES: usize = 500;

// ───────────────────────────────────────────────────────────────────────────── shared helpers

/// Maps an `emp-finance` error to the IPC error.
#[must_use]
pub fn fin_err(e: FinanceError) -> ApiError {
    match e {
        FinanceError::Invalid(m) => ApiError::new(ErrorCode::Invalid, m),
        FinanceError::Parse { message, .. } => ApiError::new(ErrorCode::Invalid, message),
        FinanceError::TooLarge(m) => ApiError::new(ErrorCode::TooLarge, m),
        FinanceError::NeedsConfirmation(m) => ApiError::new(ErrorCode::TooLarge, m),
        FinanceError::Cancelled => ApiError::new(ErrorCode::Cancelled, "Cancelled"),
        FinanceError::Unsupported(m) => ApiError::unsupported(m),
        e @ FinanceError::MissingRate { .. } => ApiError::new(ErrorCode::Invalid, e.to_string()),
    }
}

/// Local "today" (the vault's clock, local time zone of the device).
#[must_use]
pub fn local_today(store: &Store) -> NaiveDate {
    chrono::DateTime::from_timestamp_millis(store.now())
        .map(|t| t.with_timezone(&chrono::Local).date_naive())
        .unwrap_or_else(|| chrono::Local::now().date_naive())
}

/// A decimal / money string field.
pub fn dec(field: &str, s: &str) -> ApiResult<Decimal> {
    validate::money(field, s.trim())?;
    s.trim()
        .parse()
        .map_err(|_| ApiError::invalid(field, "invalid amount"))
}

/// A `YYYY-MM` field.
pub fn month(field: &str, s: &str) -> ApiResult<YearMonth> {
    if s.len() != 7 {
        return Err(ApiError::invalid(field, "must be a month (YYYY-MM)"));
    }
    s.parse()
        .map_err(|_| ApiError::invalid(field, "must be a month (YYYY-MM)"))
}

/// IPC `Money`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct MoneyDto {
    /// Decimal string.
    pub amount: String,
    /// Currency code.
    pub currency: String,
}

impl MoneyDto {
    /// From a decimal (rounded to cents for display stability).
    #[must_use]
    pub fn of(d: Decimal, currency: &str) -> Self {
        Self {
            amount: d.round_dp(2).normalize().to_string(),
            currency: currency.to_owned(),
        }
    }
}

fn s(d: Decimal) -> String {
    d.round_dp(2).normalize().to_string()
}

// ───────────────────────────────────────────────────────────────────────────── instance databases

/// One database of an instance with its rows.
#[derive(Clone, Debug)]
pub struct InstanceDb {
    /// Schema (properties, roles, views).
    pub schema: DbSchema,
    /// Live rows in manual order (shared with the row cache of [`load_rows`]).
    pub rows: SharedRows,
    /// Manifest property key → property id, from the instance's record key map (empty for databases the app did
    /// not generate).
    pub prop_keys: BTreeMap<String, String>,
}

/// Rows shared with the row cache of [`load_rows`] (cheap to clone); reads like a `Vec<RowDto>`.
#[derive(Clone, Debug, Default)]
pub struct SharedRows(Arc<Vec<RowDto>>);

impl std::ops::Deref for SharedRows {
    type Target = Vec<RowDto>;
    fn deref(&self) -> &Vec<RowDto> {
        &self.0
    }
}

impl<'a> IntoIterator for &'a SharedRows {
    type Item = &'a RowDto;
    type IntoIter = std::slice::Iter<'a, RowDto>;
    fn into_iter(self) -> Self::IntoIter {
        self.0.iter()
    }
}

impl From<Vec<RowDto>> for SharedRows {
    fn from(v: Vec<RowDto>) -> Self {
        SharedRows(Arc::new(v))
    }
}

impl InstanceDb {
    /// Database id.
    #[must_use]
    pub fn id(&self) -> &str {
        &self.schema.database.id
    }

    /// The property for `role`, else the property named one of `names` (case-insensitive).
    #[must_use]
    pub fn col(&self, role: &str, names: &[&str]) -> Option<&Property> {
        if let Some(id) = self.schema.database.roles.get(role)
            && let Some(p) = self.schema.property(id)
        {
            return Some(p);
        }
        if let Some(p) = self
            .schema
            .properties
            .iter()
            .find(|p| p.role.as_deref() == Some(role))
        {
            return Some(p);
        }
        names.iter().find_map(|n| self.schema.property_named(n))
    }

    /// The id of [`InstanceDb::col`].
    #[must_use]
    pub fn col_id(&self, role: &str, names: &[&str]) -> Option<String> {
        self.col(role, names).map(|p| p.id.clone())
    }

    /// The property generated from the manifest property `key` (found even after the user renamed it), else the
    /// property named one of `names` — for columns without a semantic role.
    #[must_use]
    pub fn keyed(&self, key: &str, names: &[&str]) -> Option<&Property> {
        self.prop_keys
            .get(key)
            .and_then(|id| self.schema.property(id))
            .or_else(|| names.iter().find_map(|n| self.schema.property_named(n)))
    }

    /// The id of [`InstanceDb::keyed`].
    #[must_use]
    pub fn keyed_id(&self, key: &str, names: &[&str]) -> Option<String> {
        self.keyed(key, names).map(|p| p.id.clone())
    }

    /// The title property id.
    #[must_use]
    pub fn title_id(&self) -> &str {
        &self.schema.database.primary_prop_id
    }

    /// Title of a row.
    #[must_use]
    pub fn title(&self, r: &RowDto) -> String {
        text(r.values.get(self.title_id()))
    }

    /// The option name of a select / status cell.
    #[must_use]
    pub fn option_name(&self, r: &RowDto, p: Option<&Property>) -> Option<String> {
        let p = p?;
        let id = match r.values.get(&p.id)? {
            CellValue::Select { v: Some(id) } | CellValue::Status { v: Some(id) } => id,
            _ => return None,
        };
        p.select_options()
            .into_iter()
            .find(|o| &o.id == id)
            .map(|o| o.name)
    }

    /// The colour of a select cell.
    #[must_use]
    pub fn option_color(&self, r: &RowDto, p: Option<&Property>) -> Option<String> {
        let p = p?;
        let id = match r.values.get(&p.id)? {
            CellValue::Select { v: Some(id) } | CellValue::Status { v: Some(id) } => id,
            _ => return None,
        };
        p.select_options()
            .into_iter()
            .find(|o| &o.id == id)
            .and_then(|o| serde_json::to_value(o.color).ok())
            .and_then(|v| v.as_str().map(str::to_owned))
    }

    /// The option id of `p` whose normalised name equals `name`.
    #[must_use]
    pub fn option_id(p: &Property, name: &str) -> Option<String> {
        let want = norm(name);
        p.select_options()
            .into_iter()
            .find(|o| norm(&o.name) == want)
            .map(|o| o.id)
    }
}

/// Normalises an option name (`Credit card` → `credit_card`).
#[must_use]
pub fn norm(s: &str) -> String {
    let mut out = String::new();
    for c in s.trim().chars() {
        if c.is_alphanumeric() {
            out.extend(c.to_lowercase());
        } else if !out.ends_with('_') && !out.is_empty() {
            out.push('_');
        }
    }
    out.trim_end_matches('_').to_owned()
}

/// Plain text of a cell.
#[must_use]
pub fn text(v: Option<&CellValue>) -> String {
    match v {
        Some(CellValue::Text { v }) => rich_plain(v),
        Some(
            CellValue::Url { v }
            | CellValue::Email { v }
            | CellValue::Phone { v }
            | CellValue::Ticker { v },
        ) => v.clone().unwrap_or_default(),
        Some(CellValue::Computed { v }) => v.display.clone(),
        _ => String::new(),
    }
}

/// A decimal from a money / number / computed cell.
#[must_use]
pub fn amount(v: Option<&CellValue>) -> Option<Decimal> {
    match v? {
        CellValue::Money { v: Some(s), .. } => s.parse().ok(),
        CellValue::Number { v: Some(x) }
        | CellValue::Rating { v: Some(x) }
        | CellValue::Progress { v: Some(x) } => {
            x.is_finite().then(|| emp_finance::money::from_f64(*x))
        }
        CellValue::Computed { v } => v.value.as_str().and_then(|s| s.parse().ok()).or_else(|| {
            v.value
                .as_f64()
                .filter(|x| x.is_finite())
                .map(emp_finance::money::from_f64)
        }),
        CellValue::Text { v } => rich_plain(v).trim().parse().ok(),
        _ => None,
    }
}

/// The start date of a date cell.
#[must_use]
pub fn date(v: Option<&CellValue>) -> Option<NaiveDate> {
    match v? {
        CellValue::Date { v: Some(d) } => {
            NaiveDate::parse_from_str(d.start.get(..10)?, "%Y-%m-%d").ok()
        }
        CellValue::Computed { v } => v
            .value
            .as_str()
            .and_then(|s| NaiveDate::parse_from_str(s.get(..10)?, "%Y-%m-%d").ok()),
        _ => None,
    }
}

/// The first related id.
#[must_use]
pub fn rel(v: Option<&CellValue>) -> Option<String> {
    match v? {
        CellValue::Relation { v } => v.first().cloned(),
        _ => None,
    }
}

/// A checkbox.
#[must_use]
pub fn check(v: Option<&CellValue>) -> bool {
    matches!(v, Some(CellValue::Check { v: true }))
}

/// Finds the workspace and app id of an instance.
pub fn find_instance(store: &Store, instance_id: &str) -> ApiResult<(String, String)> {
    for ws in store.workspace_list()? {
        if let Some(i) = store
            .lifeapp_instances(&ws.id)?
            .into_iter()
            .find(|i| i.id == instance_id)
        {
            if i.detached {
                return Err(ApiError::invalid("instanceId", "this app was detached"));
            }
            return Ok((ws.id, i.app_id));
        }
    }
    // Plain words (1.0 brief §1): the person knows it as an app, not an "instance".
    Err(ApiError::new(
        ErrorCode::NotFound,
        "This app isn’t in your workspace any more",
    ))
}

/// The live databases of an instance.
pub fn instance_databases(
    store: &Store,
    workspace_id: &str,
    instance_id: &str,
) -> ApiResult<Vec<PageMeta>> {
    // Database pages only: decoding the whole tree cost ~15-25 ms at 5,000 pages (3c perf).
    let mut out: Vec<PageMeta> = store
        .database_pages(workspace_id)?
        .into_iter()
        .filter(|m| {
            m.kind == PageKind::Database
                && m.deleted_at.is_none()
                && m.app_instance_id.as_deref() == Some(instance_id)
        })
        .collect();
    // The tree's order is not needed; a stable one is (classification picks the first match).
    out.sort_by(|a, b| a.sort_key.cmp(&b.sort_key).then_with(|| a.id.cmp(&b.id)));
    Ok(out)
}

/// Classifies a database of a finance app by its roles, then by its title (the fallback for databases the instance's
/// key map does not name, e.g. ones added by hand or by an older manifest).
#[must_use]
pub fn classify(schema: &DbSchema, titles: &BTreeMap<String, String>) -> Option<String> {
    let roles = &schema.database.roles;
    let has = |r: &str| {
        roles.contains_key(r)
            || schema
                .properties
                .iter()
                .any(|p| p.role.as_deref() == Some(r))
    };
    for (role, key) in [
        ("txn.amount", "transactions"),
        ("acct.type", "accounts"),
        ("cat.group", "categories"),
        ("rec.amount", "recurring"),
        ("goal.target", "goals"),
        ("inv.type", "investments"),
        ("sec.ticker", "securities"),
        ("alloc.target", "allocation"),
    ] {
        if has(role) {
            return Some(key.to_owned());
        }
    }
    let t = schema.database.title.trim().to_lowercase();
    titles
        .iter()
        .find(|(_, title)| title.to_lowercase() == t)
        .map(|(k, _)| canonical_key(k).to_owned())
}

/// The key this module files a manifest database template under (the Portfolio manifest's `inv_txns` and `targets`
/// are read as `investments` and `allocation`, the names their roles classify to).
#[must_use]
pub fn canonical_key(template_key: &str) -> &str {
    match template_key {
        "inv_txns" => "investments",
        "targets" => "allocation",
        k => k,
    }
}

/// Template key → title of the database templates of `app_id`'s manifest.
pub fn manifest_titles(store: &Store, app_id: &str) -> BTreeMap<String, String> {
    let Ok(m) = store.lifeapp_manifest(app_id) else {
        return BTreeMap::new();
    };
    let Ok(v) = serde_json::to_value(&m) else {
        return BTreeMap::new();
    };
    v.get("templates")
        .and_then(Value::as_array)
        .map(|ts| {
            ts.iter()
                .filter(|t| t.get("kind").and_then(Value::as_str) == Some("database"))
                .filter_map(|t| {
                    Some((
                        t.get("key")?.as_str()?.to_owned(),
                        t.pointer("/spec/title")?.as_str()?.to_owned(),
                    ))
                })
                .collect()
        })
        .unwrap_or_default()
}

/// The databases of an instance without their rows: `(key, schema, manifest property key → property id)`, keyed the
/// way [`load_instance`] files them. Cheap (schemas only), so it also fingerprints the instance for [`Ledger::load`].
#[derive(Clone)]
pub struct InstanceLayout {
    /// Workspace of the instance.
    pub workspace_id: String,
    /// The databases.
    pub dbs: Vec<(String, DbSchema, BTreeMap<String, String>)>,
}

/// An instance's layout and ledger fingerprint as read at a write stamp ([`Store::write_stamp`]).
#[derive(Clone)]
struct LayoutAt {
    stamp: u64,
    lay: Arc<InstanceLayout>,
    currency: String,
    key: LedgerKey,
}

/// Layouts by instance id, valid while the store's write stamp is unchanged: no command reads the page tree, the
/// app record and every schema again until something was written (3c perf: that took ~25 ms per finance read at
/// 5,000 pages, before a cached ledger could answer). Dropped on lock.
static LAYOUTS: LazyLock<Mutex<Recent<LayoutAt>>> =
    LazyLock::new(|| Mutex::new(Recent::new(MAX_CACHED_LAYOUTS)));
/// Instances whose layout is cached at once.
const MAX_CACHED_LAYOUTS: usize = session_cap(64);

/// The layout and ledger fingerprint of an instance, from [`LAYOUTS`] when nothing was written since they were read.
fn layout_at(store: &Store, instance_id: &str) -> ApiResult<LayoutAt> {
    layout_at_epoch(store, instance_id, cache_epoch())
}

/// [`layout_at`] for a read that started at `epoch` (stored only while no lock happened since).
fn layout_at_epoch(store: &Store, instance_id: &str, epoch: u64) -> ApiResult<LayoutAt> {
    // Read before the vault: a write that commits meanwhile leaves a newer stamp (see `Store::write_stamp`).
    let stamp = store.write_stamp();
    if let Some(e) = LAYOUTS.lock().get(instance_id).filter(|e| e.stamp == stamp) {
        return Ok(e.clone());
    }
    let lay = read_instance_layout(store, instance_id)?;
    let currency = app_currency(store, instance_id);
    let key: LedgerKey = (
        lay.dbs
            .iter()
            .map(|(k, s, _)| {
                (
                    k.clone(),
                    s.database.id.clone(),
                    s.database.data_rev,
                    s.database.schema_rev,
                )
            })
            .collect(),
        currency.clone(),
    );
    let e = LayoutAt {
        stamp,
        lay: Arc::new(lay),
        currency,
        key,
    };
    let mut m = LAYOUTS.lock();
    if !epoch_current(epoch) {
        return Ok(e);
    }
    m.insert(instance_id.to_owned(), e.clone());
    Ok(e)
}

/// Finds the databases of an instance (see [`load_instance`]) without loading their rows.
pub fn instance_layout(store: &Store, instance_id: &str) -> ApiResult<InstanceLayout> {
    Ok((*layout_at(store, instance_id)?.lay).clone())
}

/// [`instance_layout`] read from the vault.
fn read_instance_layout(store: &Store, instance_id: &str) -> ApiResult<InstanceLayout> {
    let (ws, app_id) = find_instance(store, instance_id)?;
    let titles = manifest_titles(store, &app_id);
    let key_map = store.lifeapp_key_map(instance_id).unwrap_or_else(|e| {
        tracing::debug!(
            code = e.code(),
            "life-app key map unavailable; classifying by role"
        );
        BTreeMap::new()
    });
    let metas = instance_databases(store, &ws, instance_id)?;
    let live: HashSet<&str> = metas.iter().map(|m| m.id.as_str()).collect();
    let mut out: Vec<(String, DbSchema, BTreeMap<String, String>)> = Vec::new();
    let mut keys: HashSet<String> = HashSet::new();
    let mut claimed: HashSet<String> = HashSet::new();
    for tkey in titles.keys() {
        let Some(id) = key_map.get(tkey).filter(|id| live.contains(id.as_str())) else {
            continue;
        };
        let key = canonical_key(tkey);
        if keys.contains(key) {
            continue;
        }
        let prefix = format!("{tkey}.prop:");
        let prop_keys = key_map
            .range(prefix.clone()..)
            .take_while(|(k, _)| k.starts_with(&prefix))
            .map(|(k, v)| (k[prefix.len()..].to_owned(), v.clone()))
            .collect();
        out.push((key.to_owned(), store.db_get_schema(id)?, prop_keys));
        keys.insert(key.to_owned());
        claimed.insert(id.clone());
    }
    for meta in &metas {
        if claimed.contains(&meta.id) {
            continue;
        }
        let schema = store.db_get_schema(&meta.id)?;
        let Some(key) = classify(&schema, &titles) else {
            continue;
        };
        if keys.contains(&key) {
            continue;
        }
        keys.insert(key.clone());
        out.push((key, schema, BTreeMap::new()));
    }
    Ok(InstanceLayout {
        workspace_id: ws,
        dbs: out,
    })
}

/// Loads every database of an instance, keyed by template key.
///
/// The databases the app generated are found exactly through the instance's record key map
/// (`Store::lifeapp_key_map`: template key → database id, `<key>.prop:<prop>` → property id), so renaming a database
/// or a column does not lose it. Live databases of the instance that the key map does not name are classified by
/// role, then by manifest title.
pub fn load_instance(
    store: &Store,
    instance_id: &str,
) -> ApiResult<(String, BTreeMap<String, InstanceDb>)> {
    let lay = instance_layout(store, instance_id)?;
    Ok((lay.workspace_id, load_rows(store, lay.dbs)?))
}

/// Rows of a database at a `(data_rev, schema_rev)`, with the store's mark of the decoded rows they came from (for
/// [`Store::db_rows_delta`]).
type RowsEntry = (
    (i64, i64),
    SharedRows,
    Option<emp_store::repo::rows::RowsMark>,
);

/// The rows [`load_rows`] read last, by database id: a write to one database of an instance (a budget assignment,
/// a goal) then re-reads only that database, not the instance's 20k transactions, and a write to some rows of a
/// database patches just those rows (3c perf P1-6). Dropped on lock.
static ROWS: LazyLock<Mutex<Recent<RowsEntry>>> =
    LazyLock::new(|| Mutex::new(Recent::new(MAX_CACHED_ROW_SETS)));
/// Databases whose rows [`ROWS`] keeps at once (a Money app has ten).
const MAX_CACHED_ROW_SETS: usize = session_cap(64);

/// Applies a row delta to rows in manual order (`(sort_key, id)`). Changed rows are replaced in place when they
/// keep their place; new and moved rows are inserted where they belong; removed rows go. Returns whether any row
/// was added, removed or moved.
fn apply_rows_delta(rows: &mut Vec<RowDto>, delta: &emp_store::repo::rows::RowsDelta) -> bool {
    let reordered = !delta.removed.is_empty();
    if !delta.removed.is_empty() {
        let gone: HashSet<&str> = delta.removed.iter().map(String::as_str).collect();
        rows.retain(|r| !gone.contains(r.id.as_str()));
    }
    let mut place: Vec<RowDto> = Vec::new();
    {
        let at: HashMap<&str, usize> = if delta.upserted.len() > 8 {
            rows.iter()
                .enumerate()
                .map(|(i, r)| (r.id.as_str(), i))
                .collect()
        } else {
            HashMap::new()
        };
        let find = |rows: &[RowDto], id: &str| -> Option<usize> {
            if at.is_empty() {
                rows.iter().position(|r| r.id == id)
            } else {
                at.get(id).copied()
            }
        };
        let mut moved: Vec<usize> = Vec::new();
        let mut replace: Vec<(usize, &RowDto)> = Vec::new();
        for r in &delta.upserted {
            match find(rows, &r.id) {
                Some(i) if rows[i].sort_key == r.sort_key => replace.push((i, r)),
                Some(i) => {
                    moved.push(i);
                    place.push(r.clone());
                }
                None => place.push(r.clone()),
            }
        }
        for (i, r) in replace {
            rows[i] = r.clone();
        }
        if !moved.is_empty() {
            let moved: HashSet<usize> = moved.into_iter().collect();
            let mut i = 0;
            rows.retain(|_| {
                let keep = !moved.contains(&i);
                i += 1;
                keep
            });
        }
    }
    let reordered = reordered || !place.is_empty();
    for r in place {
        let at = rows.partition_point(|x| {
            (x.sort_key.as_str(), x.id.as_str()) < (r.sort_key.as_str(), r.id.as_str())
        });
        rows.insert(at, r);
    }
    reordered
}

#[cfg(test)]
thread_local! {
    /// Ledger updates on this thread that patched transactions in place (tests check the fast path is taken).
    static PATCHED_IN_PLACE: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

/// What changed in one database's rows since the cached copy: the cached copy's data revision, the delta and
/// whether rows were added, removed or moved (`None`: read in full).
type RowsChange = Option<(i64, emp_store::repo::rows::RowsDelta, bool)>;

/// Loads (or reuses, or patches) the rows of each database. Also returns, for every database whose rows are not
/// the cached ones, what changed: `Some(delta)` when known, `None` when it was read in full.
///
/// Of the databases read in full (a cold build: all of them), the transactions are read on a second thread while
/// this one reads the others. Reading one assembles every database related to it, each decoded once by whichever
/// reader reaches it first (the store's per-database load gate), so the accounts, categories and payees (whose rows
/// carry the ids of all their transactions) are decoded and turned into rows beside the transactions rather than
/// after them (fix1 r3: Money's cold ledger build). Two threads, not one per database: a reader waiting at a load
/// gate holds one of the store's four connections, and Home's own first reads run beside a cold build.
fn load_rows_tracked(
    store: &Store,
    dbs: Vec<(String, DbSchema, BTreeMap<String, String>)>,
    epoch: u64,
) -> ApiResult<(BTreeMap<String, InstanceDb>, BTreeMap<String, RowsChange>)> {
    let mut out = BTreeMap::new();
    let mut changed = BTreeMap::new();
    // Rows as cached, rows the cache patched, and databases to read in full.
    let mut reused = Vec::new();
    let mut patched = Vec::new();
    let mut fresh: Vec<(String, DbSchema, BTreeMap<String, String>)> = Vec::new();
    ROWS_READ_MS.with(|t| t.set(ReadsMs::default()));
    for (key, schema, prop_keys) in dbs {
        let id = schema.database.id.clone();
        let rev = (schema.database.data_rev, schema.database.schema_rev);
        // Taken out of the cache: when nothing else holds the rows, they are patched in place, not copied.
        let entry = {
            let mut cache = ROWS.lock();
            match cache.get(&id) {
                Some((r, rows, _)) if *r == rev => Some(Ok(rows.clone())),
                Some(_) => cache.remove(&id).map(Err),
                None => None,
            }
        };
        match entry {
            Some(Ok(rows)) => reused.push((key, schema, prop_keys, rows)),
            Some(Err((was, mut rows, Some(mark)))) => match store.db_rows_delta(&id, &mark)? {
                Some((delta, mark)) => {
                    let moved = apply_rows_delta(Arc::make_mut(&mut rows.0), &delta);
                    patched.push((key, schema, prop_keys, rows, mark, (was.0, delta, moved)));
                }
                None => fresh.push((key, schema, prop_keys)),
            },
            _ => fresh.push((key, schema, prop_keys)),
        }
    }
    for (key, schema, prop_keys, rows) in reused {
        out.insert(
            key,
            InstanceDb {
                schema,
                rows,
                prop_keys,
            },
        );
    }
    // Caches what was read and hands the rows over.
    let mut keep = |key: String,
                    schema: DbSchema,
                    prop_keys: BTreeMap<String, String>,
                    rows: SharedRows,
                    mark: emp_store::repo::rows::RowsMark,
                    delta: RowsChange| {
        let id = schema.database.id.clone();
        let at = (mark.data_rev(), mark.schema_rev());
        {
            let mut cache = ROWS.lock();
            if epoch_current(epoch) {
                cache.insert(id, (at, rows.clone(), Some(mark)));
            }
        }
        changed.insert(key.clone(), delta);
        out.insert(
            key,
            InstanceDb {
                schema,
                rows,
                prop_keys,
            },
        );
    };
    for (key, schema, prop_keys, rows, mark, delta) in patched {
        keep(key, schema, prop_keys, rows, mark, Some(delta));
    }
    // Each read with its wall time and the scheduler times of the thread it ran on (diagnostics of a cold build).
    let read = |id: &str| -> ApiResult<(Vec<RowDto>, emp_store::repo::rows::RowsMark, ReadMs)> {
        let t = Instant::now();
        let s0 = thread_sched_ms();
        let (rows, mark) = store.db_rows_snapshot(id)?;
        let (cpu, runq) = match (s0, thread_sched_ms()) {
            (Some((c0, w0)), Some((c1, w1))) => (c1.saturating_sub(c0), w1.saturating_sub(w0)),
            _ => (0, 0),
        };
        Ok((
            rows,
            mark,
            ReadMs {
                wall: u64::try_from(t.elapsed().as_millis()).unwrap_or(u64::MAX),
                cpu,
                runq,
            },
        ))
    };
    type Snap = ApiResult<(Vec<RowDto>, emp_store::repo::rows::RowsMark, ReadMs)>;
    let snaps: Vec<Snap> = match fresh.iter().position(|(k, _, _)| k == "transactions") {
        Some(at) if fresh.len() > 1 => {
            let txn_id = fresh[at].1.database.id.as_str();
            let schemas: Vec<&DbSchema> = fresh.iter().map(|(_, s, _)| s).collect();
            let (warm, rest) = read_plan(&schemas, at);
            std::thread::scope(|sc| {
                let read = &read;
                let txns = sc.spawn(move || read(txn_id));
                // Best effort: a database that cannot be decoded is reported by the read that needs it.
                let warm: Vec<&str> = warm.iter().map(String::as_str).collect();
                let t = Instant::now();
                let _ = store.db_rows_warm(&warm);
                let warm_ms = u64::try_from(t.elapsed().as_millis()).unwrap_or(u64::MAX);
                ROWS_READ_MS.with(|r| r.set(ReadsMs { warm_ms, ..r.get() }));
                let mut snaps: Vec<(usize, Snap)> = rest
                    .into_iter()
                    .map(|i| (i, read(&fresh[i].1.database.id)))
                    .collect();
                // A reader that panicked loses nothing: the transactions are read again here.
                snaps.push((at, txns.join().unwrap_or_else(|_| read(txn_id))));
                snaps.sort_unstable_by_key(|(i, _)| *i);
                snaps.into_iter().map(|(_, snap)| snap).collect()
            })
        }
        _ => fresh.iter().map(|(_, s, _)| read(&s.database.id)).collect(),
    };
    for ((key, schema, prop_keys), snap) in fresh.into_iter().zip(snaps) {
        let (rows, mark, ms) = snap?;
        // Diagnostics of a cold build: the transactions' read, and the other databases' reads together.
        ROWS_READ_MS.with(|t| {
            let mut v = t.get();
            if key == "transactions" {
                v.txns = ms;
            } else {
                v.others.wall = v.others.wall.saturating_add(ms.wall);
                v.others.cpu = v.others.cpu.saturating_add(ms.cpu);
                v.others.runq = v.others.runq.saturating_add(ms.runq);
            }
            t.set(v);
        });
        keep(key, schema, prop_keys, SharedRows::from(rows), mark, None);
    }
    Ok((out, changed))
}

/// How [`load_rows_tracked`] reads the databases beside the transactions (`schemas[at]`), on the calling thread
/// while the transactions are read on another: first it decodes the databases the transactions' rows link to,
/// directly or through one another (the transactions' world, nearest first), which the transactions' reader would
/// otherwise decode one after another once the transactions are decoded; then it reads the databases in the
/// order returned, the ones whose world leaves the transactions out first, since the others wait for the
/// transactions' decode (fix round 2C: Money's cold ledger build, on a loaded machine).
fn read_plan(schemas: &[&DbSchema], at: usize) -> (Vec<String>, Vec<usize>) {
    let by_id: HashMap<&str, &DbSchema> = schemas
        .iter()
        .map(|s| (s.database.id.as_str(), *s))
        .collect();
    // The databases `from`'s world takes in besides it, nearest first (as the store loads a world).
    let linked = |from: &str| -> Vec<String> {
        let mut seen = HashSet::from([from.to_owned()]);
        let mut order = Vec::new();
        let mut queue = std::collections::VecDeque::from([from.to_owned()]);
        while let Some(id) = queue.pop_front() {
            let Some(s) = by_id.get(id.as_str()) else {
                continue;
            };
            for t in emp_store::query::compute::relation_targets(&s.properties) {
                if seen.insert(t.clone()) {
                    order.push(t.clone());
                    queue.push_back(t);
                }
            }
        }
        order
    };
    let Some(txns) = schemas.get(at) else {
        return (Vec::new(), (0..schemas.len()).collect());
    };
    let txn_id = txns.database.id.as_str();
    let mut rest: Vec<usize> = (0..schemas.len()).filter(|i| *i != at).collect();
    rest.sort_by_key(|i| linked(&schemas[*i].database.id).iter().any(|t| t == txn_id));
    (linked(txn_id), rest)
}

/// One read's wall time and its thread's time on a CPU and waiting for one, in ms (diagnostics of a cold build).
#[derive(Clone, Copy, Debug, Default)]
struct ReadMs {
    wall: u64,
    cpu: u64,
    runq: u64,
}

/// The reads of one [`load_rows_tracked`]: the transactions' and the other databases' together, and how long the
/// databases the transactions link to took to decode beside them (wall, ms).
#[derive(Clone, Copy, Debug, Default)]
struct ReadsMs {
    txns: ReadMs,
    others: ReadMs,
    warm_ms: u64,
}

thread_local! {
    /// How long the reads of this thread's last [`load_rows_tracked`] took (diagnostics of a cold build).
    static ROWS_READ_MS: std::cell::Cell<ReadsMs> = const {
        std::cell::Cell::new(ReadsMs {
            txns: ReadMs { wall: 0, cpu: 0, runq: 0 },
            others: ReadMs { wall: 0, cpu: 0, runq: 0 },
            warm_ms: 0,
        })
    };
}

/// CPU time of the whole process so far in ms (every thread, ended ones included; 10 ms ticks): Linux
/// `/proc/self/stat`, `None` elsewhere. Diagnostics only: with a build's wall time it tells how many cores it got.
fn process_cpu_ms() -> Option<u64> {
    let s = std::fs::read_to_string("/proc/self/stat").ok()?;
    let f: Vec<&str> = s.rsplit_once(')')?.1.split_whitespace().collect();
    // After the command name: state (0), ppid, …, utime (11), stime (12), in clock ticks (100 a second on Linux).
    Some((f.get(11)?.parse::<u64>().ok()? + f.get(12)?.parse::<u64>().ok()?) * 10)
}

/// This thread's scheduler times in ms, `(on a CPU, waiting for one)`: Linux `/proc/thread-self/schedstat`, `None`
/// elsewhere. Diagnostics only: they tell a build that was slow for its own work from one that waited for a busy
/// machine.
fn thread_sched_ms() -> Option<(u64, u64)> {
    let s = std::fs::read_to_string("/proc/thread-self/schedstat").ok()?;
    let mut f = s.split_whitespace().map(|x| x.parse::<u64>().ok());
    Some((f.next()?? / 1_000_000, f.next()?? / 1_000_000))
}

fn load_rows(
    store: &Store,
    dbs: Vec<(String, DbSchema, BTreeMap<String, String>)>,
) -> ApiResult<BTreeMap<String, InstanceDb>> {
    Ok(load_rows_tracked(store, dbs, cache_epoch())?.0)
}

// ───────────────────────────────────────────────────────────────────────────── ledger

/// The finance data of a Money HQ instance as `emp-finance` inputs.
#[derive(Clone, Debug, Default)]
pub struct Ledger {
    /// Base currency.
    pub currency: String,
    /// Accounts.
    pub accounts: Vec<Account>,
    /// Transactions.
    pub txns: Vec<Txn>,
    /// Categories.
    pub categories: Vec<Category>,
    /// Category colours.
    pub colors: HashMap<String, String>,
    /// Budget assignments.
    pub assignments: Vec<Assignment>,
    /// Payee names by row id.
    pub payees: HashMap<String, String>,
    /// Per-transaction fields `emp-finance` does not model (cleared state, review flag, source, tags).
    pub txn_meta: HashMap<String, TxnMeta>,
    /// Per-account fields `emp-finance` does not model.
    pub acct_meta: HashMap<String, AcctMeta>,
    /// Per-category fields `emp-finance` does not model.
    pub cat_meta: HashMap<String, CatMeta>,
    /// Revision fingerprint of the databases this ledger was built from (see [`Ledger::load`]).
    pub rev: String,
    /// [`cache_epoch`] when its data was read: views made from it are cached only while that epoch lasts.
    pub epoch: u64,
    /// The raw databases.
    pub dbs: BTreeMap<String, InstanceDb>,
}

/// Transaction fields kept beside [`Txn`].
#[derive(Clone, Debug, Default, PartialEq)]
pub struct TxnMeta {
    /// `txn.cleared` option key: `uncleared`, `cleared` or `reconciled`.
    pub cleared: String,
    /// `txn.reviewed`, `None` when the database has no Reviewed property.
    pub reviewed: Option<bool>,
    /// `txn.source` option key (`manual`, `import`, `rule`), empty when unset.
    pub source: String,
    /// Tag option names.
    pub tags: Vec<String>,
    /// Files kept with it (`txn.receipt`).
    pub receipts: Vec<emp_store::dbmodel::FileRef>,
    /// Row revision.
    pub rev: i64,
}

/// Account fields kept beside [`Account`].
#[derive(Clone, Debug, Default, PartialEq)]
pub struct AcctMeta {
    /// `acct.type` option key.
    pub kind: String,
    /// Institution text.
    pub institution: String,
    /// Last reconciled date.
    pub reconciled: Option<NaiveDate>,
    /// The currency as entered (empty = base).
    pub currency: String,
}

/// Category fields kept beside [`Category`].
#[derive(Clone, Debug, Default, PartialEq)]
pub struct CatMeta {
    /// Colour key.
    pub color: String,
    /// Icon name.
    pub icon: String,
    /// Monthly target.
    pub target: Decimal,
}

/// Known option keys of a select/status property, each with the option names the generated databases (and older
/// installs) use for it. See [`option_key`].
pub type OptionKeys = &'static [(&'static str, &'static [&'static str])];

/// `acct.type`.
pub const ACCT_TYPES: OptionKeys = &[
    ("checking", &[]),
    ("savings", &[]),
    ("credit_card", &["Card"]),
    ("student_loan", &[]),
    ("auto_loan", &["Car loan"]),
    ("mortgage", &[]),
    ("personal_loan", &[]),
    ("investment", &[]),
    ("cash", &[]),
    ("other_asset", &[]),
    ("other_liability", &[]),
];
/// `txn.cleared`.
pub const CLEARED: OptionKeys = &[("uncleared", &[]), ("cleared", &[]), ("reconciled", &[])];
/// `txn.source`.
pub const TXN_SOURCES: OptionKeys = &[("manual", &[]), ("import", &[]), ("rule", &[])];
/// `rec.kind`.
pub const REC_KINDS: OptionKeys = &[
    ("bill", &[]),
    ("income", &[]),
    ("subscription", &[]),
    ("transfer", &[]),
    ("savings", &[]),
];
/// `goal.kind`.
pub const GOAL_KINDS: OptionKeys = &[
    ("emergency", &["Emergency fund"]),
    ("sinking", &["Sinking fund"]),
    ("savings", &["Savings goal"]),
];
/// Goal priority.
pub const PRIORITIES: OptionKeys = &[("high", &[]), ("medium", &[]), ("low", &[])];

/// The semantic key of an option: its id when that is one of `known` (ids equal manifest keys on new installs and in
/// the browser mock), else the known key whose name (or alias) matches the option's name, else the option's
/// normalised name. Comparing keys, never raw option ids, is what keeps older installs (generated ids) working.
#[must_use]
pub fn key_of_option(id: &str, name: &str, known: OptionKeys) -> String {
    if let Some((k, _)) = known.iter().find(|(k, _)| *k == id) {
        return (*k).to_owned();
    }
    let n = norm(name);
    known
        .iter()
        .find(|(k, aliases)| *k == n || aliases.iter().any(|a| norm(a) == n))
        .map_or(n, |(k, _)| (*k).to_owned())
}

/// The key of a select/status cell (see [`key_of_option`]).
#[must_use]
pub fn option_key(r: &RowDto, p: Option<&Property>, known: OptionKeys) -> Option<String> {
    let p = p?;
    let id = match r.values.get(&p.id)? {
        CellValue::Select { v: Some(id) } | CellValue::Status { v: Some(id) } => id,
        _ => return None,
    };
    let o = p.select_options().into_iter().find(|o| &o.id == id)?;
    Some(key_of_option(&o.id, &o.name, known))
}

/// The option id of `p` whose key is `key` (see [`key_of_option`]).
#[must_use]
pub fn option_for_key(p: &Property, key: &str, known: OptionKeys) -> Option<String> {
    p.select_options()
        .into_iter()
        .find(|o| key_of_option(&o.id, &o.name, known) == key)
        .map(|o| o.id)
}

/// A select or status cell holding option `id` of `p`.
#[must_use]
pub fn option_cell(p: &Property, id: String) -> CellValue {
    if p.kind == emp_store::dbmodel::PropType::Status {
        CellValue::Status { v: Some(id) }
    } else {
        CellValue::Select { v: Some(id) }
    }
}

fn account_type(name: Option<&str>) -> AccountType {
    serde_json::from_value(json!(norm(name.unwrap_or("checking"))))
        .unwrap_or(AccountType::OtherAsset)
}

/// Revision fingerprint of a ledger: every instance database's `(key, id, data_rev, schema_rev)` and the base currency.
type LedgerKey = (Vec<(String, String, i64, i64)>, String);

/// Transactions parsed on several threads from this many rows on (see [`Ledger::build`]).
const PARALLEL_TXNS_MIN: usize = 4_000;

/// Cached ledgers by instance id.
type LedgerCache = Recent<(LedgerKey, Arc<Ledger>)>;

/// Ledgers built this session, by instance id (the ledger cache of ULTRANOTE-1.0 §5). Each entry is valid while its
/// databases' revisions are unchanged, so a write anywhere in the instance invalidates it; dropped on lock.
static LEDGERS: LazyLock<Mutex<LedgerCache>> =
    LazyLock::new(|| Mutex::new(Recent::new(MAX_CACHED_LEDGERS)));
/// Instances whose ledger is cached at once.
const MAX_CACHED_LEDGERS: usize = session_cap(8);

/// Lock generation of the session caches ([`LEDGERS`], [`ROWS`], [`LAYOUTS`], [`VIEWS`], [`FRAME_STORED`] and
/// Portfolio's cache), bumped by every [`clear_ledger_cache`]. Work that fills a cache reads it before it reads any
/// data and fills the cache only while it is unchanged (checked under the cache's lock): a build that started
/// before a lock, such as [`prebuild_ledger`] on its own thread, never puts decrypted figures back after the lock
/// cleared them (fix1 K1).
static CACHE_EPOCH: AtomicU64 = AtomicU64::new(0);

/// The current [`CACHE_EPOCH`]: read it before reading the data a cache entry is built from.
#[must_use]
pub fn cache_epoch() -> u64 {
    CACHE_EPOCH.load(Ordering::SeqCst)
}

/// Whether a cache entry built from data read at `epoch` may still be stored (no lock since). Call it with the
/// cache's mutex held, so a lock cannot clear the cache between the check and the insert.
#[must_use]
pub fn epoch_current(epoch: u64) -> bool {
    CACHE_EPOCH.load(Ordering::SeqCst) == epoch
}

/// Ends the current [`CACHE_EPOCH`]: entries built from data read before this call are never stored.
pub fn bump_cache_epoch() {
    CACHE_EPOCH.fetch_add(1, Ordering::SeqCst);
}

/// Tests share the session caches. One that needs its entries to stay from one read to the next holds this for reading;
/// a test that clears the caches (a vault lock) waits for it.
#[cfg(test)]
pub(crate) static KEEP_CACHES: parking_lot::RwLock<()> = parking_lot::RwLock::new(());

/// Drops every cached ledger, row set, layout and ledger view (vault lock, tests). Bumps [`CACHE_EPOCH`] first, so
/// builds still running from before cannot store their results afterwards.
pub fn clear_ledger_cache() {
    #[cfg(test)]
    let _tests = KEEP_CACHES.write();
    bump_cache_epoch();
    LEDGERS.lock().clear();
    ROWS.lock().clear();
    LAYOUTS.lock().clear();
    VIEWS.lock().clear();
    FRAME_STORED.lock().clear();
}

/// Per-instance build gates (single flight): after a write, the 6–8 views Money refetches at once wait for one
/// ledger build instead of each building their own.
pub type BuildGates = LazyLock<Mutex<HashMap<String, Arc<Mutex<()>>>>>;

/// [`BuildGates`] of [`Ledger::load`].
static LEDGER_GATES: BuildGates = LazyLock::new(|| Mutex::new(HashMap::new()));

/// The gate of `id` in `gates` (gates nobody holds are dropped as the map grows).
pub fn build_gate(gates: &BuildGates, id: &str) -> Arc<Mutex<()>> {
    let mut m = gates.lock();
    if m.len() >= 64 {
        m.retain(|_, g| Arc::strong_count(g) > 1);
    }
    Arc::clone(m.entry(id.to_owned()).or_default())
}

/// The vault's base currency (USD when unset or invalid).
fn base_currency(store: &Store) -> String {
    store
        .vault_settings()
        .map(|v| v.base_currency)
        .ok()
        .filter(|c| Currency::new(c).is_ok())
        .unwrap_or_else(|| "USD".into())
}

/// The currency a Money app's figures are in: the one the person chose in its setup (`answers.currency`, as its pages,
/// insights and money columns read it), else the vault's base currency (r5-apps-currency). The ledger, the Overview,
/// Home's glance and budgets all read it, so none of them stays in dollars after a setup or tune-up in pounds.
fn app_currency(store: &Store, instance_id: &str) -> String {
    store
        .lifeapp_answers(instance_id)
        .ok()
        .and_then(|a| emp_store::lifeapps::answers::chosen_currency(&a))
        .filter(|c| Currency::new(c).is_ok())
        .unwrap_or_else(|| base_currency(store))
}

/// The transaction columns [`Ledger::build_txns`] reads, resolved once per database.
struct TxnCols {
    dt: Option<String>,
    am: Option<String>,
    acct: Option<String>,
    cat: Option<String>,
    payee: Option<String>,
    memo: Option<String>,
    tr: Option<String>,
    imp: Option<String>,
    sp: Option<String>,
    raw: String,
    cleared: OptionKeyMap,
    source: OptionKeyMap,
    reviewed: Option<String>,
    /// Tags column: property id and option names by option id.
    tags: Option<(String, HashMap<String, String>)>,
    receipt: Option<String>,
}

/// A select/status column with each option's key worked out once ([`option_key`] per row parsed the options from
/// the property's configuration for every transaction, 3c perf P1-6): `(property id, option id → key)`.
type OptionKeyMap = Option<(String, HashMap<String, String>)>;

/// The [`OptionKeyMap`] of `p` for `known`.
fn option_key_map(p: Option<&Property>, known: OptionKeys) -> OptionKeyMap {
    let p = p?;
    Some((
        p.id.clone(),
        p.select_options()
            .into_iter()
            .map(|o| {
                let k = key_of_option(&o.id, &o.name, known);
                (o.id, k)
            })
            .collect(),
    ))
}

/// [`option_key`] through an [`OptionKeyMap`].
fn mapped_key(r: &RowDto, m: &OptionKeyMap) -> Option<String> {
    let (prop, keys) = m.as_ref()?;
    match r.values.get(prop)? {
        CellValue::Select { v: Some(id) } | CellValue::Status { v: Some(id) } => {
            keys.get(id).cloned()
        }
        _ => None,
    }
}

impl TxnCols {
    fn of(d: &InstanceDb) -> Self {
        let c = |role: &str, n: &str| d.col_id(role, &[n]);
        Self {
            dt: c("txn.date", "Date"),
            am: c("txn.amount", "Amount"),
            acct: c("txn.account", "Account"),
            cat: c("txn.category", "Category"),
            payee: c("txn.payee", "Payee"),
            memo: c("txn.memo", "Memo"),
            tr: c("txn.transfer", "Transfer"),
            imp: c("txn.import_id", "Import ID"),
            sp: c("txn.split_parent", "Split parent"),
            raw: d
                .col_id("txn.raw", &[])
                .unwrap_or_else(|| d.title_id().to_owned()),
            cleared: option_key_map(d.col("txn.cleared", &["Cleared"]), CLEARED),
            source: option_key_map(d.col("txn.source", &["Source"]), TXN_SOURCES),
            reviewed: d.col_id("txn.reviewed", &["Reviewed"]),
            tags: d
                .col("txn.tags", &[])
                .or_else(|| d.keyed("tags", &["Tags"]))
                .map(|p| {
                    (
                        p.id.clone(),
                        p.select_options()
                            .into_iter()
                            .map(|o| (o.id, o.name))
                            .collect(),
                    )
                }),
            receipt: d.col_id("txn.receipt", &["Receipt"]),
        }
    }

    fn get<'a>(&self, r: &'a RowDto, c: &Option<String>) -> Option<&'a CellValue> {
        c.as_ref().and_then(|c| r.values.get(c))
    }

    /// The transaction of one row (`None`: no date or amount, or a part of a deleted split). `live` says whether
    /// a row id exists, `is_parent` whether a row has split parts.
    fn txn(
        &self,
        _d: &InstanceDb,
        r: &RowDto,
        payees: &HashMap<String, String>,
        live: impl Fn(&str) -> bool,
        is_parent: impl Fn(&str) -> bool,
    ) -> Option<(Txn, TxnMeta)> {
        let (Some(date), Some(amount)) =
            (date(self.get(r, &self.dt)), amount(self.get(r, &self.am)))
        else {
            return None;
        };
        // The part of a deleted split goes with it: its money was the parent's (restoring the parent brings it
        // back).
        let split_parent = rel(self.get(r, &self.sp));
        if split_parent.as_deref().is_some_and(|p| !live(p)) {
            return None;
        }
        let raw_s = text(r.values.get(&self.raw));
        let meta = TxnMeta {
            cleared: mapped_key(r, &self.cleared).unwrap_or_else(|| "uncleared".into()),
            reviewed: self.reviewed.as_ref().map(|c| check(r.values.get(c))),
            source: mapped_key(r, &self.source).unwrap_or_default(),
            tags: match &self.tags {
                Some((prop, names)) => match r.values.get(prop) {
                    Some(CellValue::Multi { v }) => {
                        v.iter().filter_map(|id| names.get(id).cloned()).collect()
                    }
                    _ => Vec::new(),
                },
                None => Vec::new(),
            },
            receipts: match self.get(r, &self.receipt) {
                Some(CellValue::Files { v }) => v.clone(),
                _ => Vec::new(),
            },
            rev: r.rev,
        };
        let payee_s = rel(self.get(r, &self.payee))
            .and_then(|p| payees.get(&p).cloned())
            .unwrap_or_else(|| {
                // A name typed by hand stays as it was typed; only what a bank wrote is tidied.
                if meta.source == "manual" && !raw_s.trim().is_empty() {
                    raw_s.split_whitespace().collect::<Vec<_>>().join(" ")
                } else {
                    emp_finance::payee::clean(&raw_s)
                }
            });
        let t = Txn {
            id: r.id.clone(),
            account_id: rel(self.get(r, &self.acct)).unwrap_or_default(),
            date,
            amount,
            payee: payee_s,
            raw: raw_s,
            memo: text(self.get(r, &self.memo)),
            category_id: rel(self.get(r, &self.cat)),
            // A transfer whose other side was deleted is an ordinary transaction again.
            transfer_id: rel(self.get(r, &self.tr)).filter(|t| live(t)),
            import_id: Some(text(self.get(r, &self.imp))).filter(|s| !s.is_empty()),
            split_parent,
            has_splits: is_parent(&r.id),
        };
        Some((t, meta))
    }
}

/// The ledger fingerprint alone (no layout copy): what a cached ledger is checked against.
fn ledger_fingerprint(store: &Store, instance_id: &str) -> ApiResult<LedgerKey> {
    Ok(layout_at(store, instance_id)?.key)
}

/// [`Ledger::rev`] of a fingerprint: FNV-1a over its fields, stable across runs and builds (the Home glance snapshot
/// stores it in the vault).
fn ledger_rev(key: &LedgerKey) -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    let mut eat = |b: &[u8]| {
        for x in b.iter().chain(std::iter::once(&0xff)) {
            h ^= u64::from(*x);
            h = h.wrapping_mul(0x0100_0000_01b3);
        }
    };
    for (k, id, data, schema) in &key.0 {
        eat(k.as_bytes());
        eat(id.as_bytes());
        eat(&data.to_le_bytes());
        eat(&schema.to_le_bytes());
    }
    eat(key.1.as_bytes());
    format!("{h:016x}")
}

/// The cached ledger of `instance_id` when it was built at `key`.
fn cached_ledger(instance_id: &str, key: &LedgerKey) -> Option<Arc<Ledger>> {
    LEDGERS
        .lock()
        .get(instance_id)
        .filter(|(k, _)| k == key)
        .map(|(_, l)| Arc::clone(l))
}

impl Ledger {
    /// The ledger of `instance_id`, from the session cache while none of the instance's databases changed (one
    /// schema read per database to check), else freshly loaded.
    pub fn load(store: &Store, instance_id: &str) -> ApiResult<Arc<Self>> {
        Self::load_since(store, instance_id, cache_epoch())
    }

    /// [`Ledger::load`] for work that started at `epoch` (read with [`cache_epoch`] before any of its data): the
    /// ledger and what it read are cached only while no lock has happened since. A background build that outlives a
    /// lock returns its ledger to its caller and caches nothing.
    pub fn load_since(store: &Store, instance_id: &str, epoch: u64) -> ApiResult<Arc<Self>> {
        let started = Instant::now();
        let key = layout_at_epoch(store, instance_id, epoch)?.key;
        if let Some(l) = cached_ledger(instance_id, &key) {
            return Ok(l);
        }
        let sched0 = thread_sched_ms();
        let proc0 = process_cpu_ms();
        // Single flight: whoever holds the gate builds; the others wait, then find the fresh ledger in the cache.
        let gate = build_gate(&LEDGER_GATES, instance_id);
        let _building = gate.lock();
        let gate_ms = started.elapsed();
        let lay_at = layout_at_epoch(store, instance_id, epoch)?;
        let (lay, currency, key) = ((*lay_at.lay).clone(), lay_at.currency, lay_at.key);
        if let Some(l) = cached_ledger(instance_id, &key) {
            return Ok(l);
        }
        // The previous ledger is taken out of the cache first and lets go of its rows, so that when no command
        // still holds it, the row cache patches the changed rows in place and the ledger updates only what moved
        // (one edited transaction: O(changed rows), 3c perf P1-6).
        let prev = LEDGERS
            .lock()
            .remove(instance_id)
            .and_then(|(_, l)| Arc::try_unwrap(l).ok())
            .filter(|l| l.currency == currency)
            .map(|mut l| {
                let built_from: BTreeMap<String, (String, i64, i64)> = l
                    .dbs
                    .iter()
                    .map(|(k, d)| {
                        (
                            k.clone(),
                            (
                                d.id().to_owned(),
                                d.schema.database.schema_rev,
                                d.schema.database.data_rev,
                            ),
                        )
                    })
                    .collect();
                l.dbs.clear();
                (l, built_from)
            });
        let t0 = Instant::now();
        let (dbs, changed) = load_rows_tracked(store, lay.dbs, epoch)?;
        let rows_ms = t0.elapsed();
        let changed_keys: Vec<&str> = changed.keys().map(String::as_str).collect();
        let base = Currency::new(&currency).map_err(fin_err)?;
        let mut l = match prev {
            Some((mut p, built_from)) => match p.update_in_place(&built_from, dbs, &changed, &base)
            {
                Ok(()) => {
                    // Diagnostics (no content): a slow in-place update names the databases that moved.
                    let ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
                    if ms >= 50 {
                        tracing::info!(
                            ms,
                            changed = ?changed_keys,
                            "money ledger updated in place"
                        );
                    }
                    p
                }
                Err(dbs) => Self::build(dbs, currency)?,
            },
            None => {
                let l = Self::build(dbs, currency)?;
                let ms = |d: Duration| u64::try_from(d.as_millis()).unwrap_or(u64::MAX);
                // This thread's time on a CPU and waiting for one while it built (Linux; 0 elsewhere).
                let (cpu_ms, runq_ms) = match (sched0, thread_sched_ms()) {
                    (Some((c0, w0)), Some((c1, w1))) => {
                        (c1.saturating_sub(c0), w1.saturating_sub(w0))
                    }
                    _ => (0, 0),
                };
                // Diagnostics (no content): where a full build's time goes (`total_ms` from the call, a wait for
                // another build included; the desktop perf spec reads it): the layout and the build gate, the
                // transactions' rows (read, decoded on every core, turned into rows) and the other databases', the
                // ledger itself; and how much of it this thread spent on a CPU or queued for one.
                let reads = ROWS_READ_MS.with(std::cell::Cell::get);
                let proc_cpu_ms = match (proc0, process_cpu_ms()) {
                    (Some(a), Some(b)) => b.saturating_sub(a),
                    _ => 0,
                };
                tracing::info!(
                    gate_ms = ms(gate_ms),
                    rows_ms = ms(rows_ms),
                    txn_rows_ms = reads.txns.wall,
                    txn_cpu_ms = reads.txns.cpu,
                    txn_runq_ms = reads.txns.runq,
                    other_rows_ms = reads.others.wall,
                    other_cpu_ms = reads.others.cpu,
                    other_runq_ms = reads.others.runq,
                    warm_ms = reads.warm_ms,
                    build_ms = ms(t0.elapsed() - rows_ms),
                    total_ms = ms(started.elapsed()),
                    cpu_ms,
                    runq_ms,
                    proc_cpu_ms,
                    txns = l.txns.len(),
                    // Which caller paid for it: `money-prebuild` (Home's glance), else a command's blocking thread.
                    thread = std::thread::current().name().unwrap_or("unnamed"),
                    "money ledger built"
                );
                l
            }
        };
        l.rev = ledger_rev(&key);
        l.epoch = epoch;
        let l = Arc::new(l);
        let mut cache = LEDGERS.lock();
        if !epoch_current(epoch) {
            // A lock cleared the caches while this ledger was being built: its caller gets it, the cache does not.
            return Ok(l);
        }
        cache.insert(instance_id.to_owned(), (key, Arc::clone(&l)));
        Ok(l)
    }

    /// Builds a ledger from loaded databases.
    fn build(dbs: BTreeMap<String, InstanceDb>, currency: String) -> ApiResult<Self> {
        let mut l = Ledger {
            currency,
            ..Ledger::default()
        };
        let base = Currency::new(&l.currency).map_err(fin_err)?;
        l.build_payees(&dbs);
        l.build_accounts(&dbs, &base);
        l.build_categories(&dbs);
        l.build_txns(&dbs);
        l.build_budgets(&dbs);
        l.dbs = dbs;
        Ok(l)
    }

    fn build_payees(&mut self, dbs: &BTreeMap<String, InstanceDb>) {
        self.payees.clear();
        if let Some(d) = dbs.get("payees") {
            for r in d.rows.iter() {
                self.payees.insert(r.id.clone(), d.title(r));
            }
        }
    }

    fn build_accounts(&mut self, dbs: &BTreeMap<String, InstanceDb>, base: &Currency) {
        fn get<'a>(r: &'a RowDto, c: &Option<String>) -> Option<&'a CellValue> {
            c.as_ref().and_then(|c| r.values.get(c))
        }
        self.accounts.clear();
        self.acct_meta.clear();
        let l = self;
        if let Some(d) = dbs.get("accounts") {
            let ty = d.col("acct.type", &["Type"]);
            let cur = d.col_id("acct.currency", &["Currency"]);
            let opening = d.col_id("acct.opening", &["Opening balance"]);
            let apr = d.col_id("acct.apr", &["APR"]);
            let minp = d.col_id("acct.min_payment", &["Min payment"]);
            let limit = d.col_id("acct.limit", &["Credit limit"]);
            let onb = d.col_id("acct.on_budget", &["On budget"]);
            let low = d.col_id("acct.low_threshold", &["Low-balance threshold"]);
            let closed = d.keyed_id("closed", &["Closed"]);
            let inst = d.keyed_id("institution", &["Institution"]);
            let reconciled = d
                .col_id("acct.reconciled", &[])
                .or_else(|| d.keyed_id("last_reconciled", &["Last reconciled"]));
            for r in d.rows.iter() {
                let c = text(get(r, &cur));
                let kind = account_type(option_key(r, ty, ACCT_TYPES).as_deref());
                l.acct_meta.insert(
                    r.id.clone(),
                    AcctMeta {
                        kind: serde_json::to_value(kind)
                            .ok()
                            .and_then(|v| v.as_str().map(str::to_owned))
                            .unwrap_or_else(|| "other_asset".into()),
                        institution: text(get(r, &inst)),
                        reconciled: date(get(r, &reconciled)),
                        currency: c.trim().to_uppercase(),
                    },
                );
                l.accounts.push(Account {
                    id: r.id.clone(),
                    name: d.title(r),
                    kind,
                    currency: Currency::new(c.trim()).unwrap_or_else(|_| base.clone()),
                    // Card and loan openings are amounts owed, whichever sign they were entered with.
                    opening_balance: emp_finance::ledger::opening_as_counted(
                        kind,
                        amount(get(r, &opening)).unwrap_or_default(),
                    ),
                    opening_date: None,
                    apr_pct: amount(get(r, &apr)),
                    min_payment: amount(get(r, &minp)),
                    credit_limit: amount(get(r, &limit)),
                    on_budget: onb.as_ref().is_none_or(|_| check(get(r, &onb))),
                    low_threshold: amount(get(r, &low)),
                    closed: check(get(r, &closed)),
                });
            }
        }
    }

    fn build_categories(&mut self, dbs: &BTreeMap<String, InstanceDb>) {
        self.categories.clear();
        self.cat_meta.clear();
        self.colors.clear();
        let l = self;
        if let Some(d) = dbs.get("categories") {
            let group = d.col("cat.group", &["Group"]);
            let ess = d.col_id("cat.essential", &["Essential"]);
            let roll = d.col_id("cat.rollover", &["Rollover"]);
            let color = d.keyed("color", &["Color"]);
            let icon = d
                .col_id("cat.icon", &[])
                .or_else(|| d.keyed_id("icon", &["Icon"]));
            let target = d.col_id("cat.target", &["Target"]);
            for r in d.rows.iter() {
                l.cat_meta.insert(
                    r.id.clone(),
                    CatMeta {
                        color: d
                            .option_color(r, color)
                            .or_else(|| d.option_color(r, group))
                            .unwrap_or_else(|| "gray".into()),
                        icon: text(icon.as_ref().and_then(|c| r.values.get(c))),
                        target: amount(target.as_ref().and_then(|c| r.values.get(c)))
                            .unwrap_or_default(),
                    },
                );
                let g = d.option_name(r, group).unwrap_or_default();
                let gn = norm(&g);
                if let Some(c) = d
                    .option_color(r, color)
                    .or_else(|| d.option_color(r, group))
                {
                    l.colors.insert(r.id.clone(), c);
                }
                l.categories.push(Category {
                    id: r.id.clone(),
                    name: d.title(r),
                    is_income: gn.contains("income"),
                    is_saving: gn.contains("saving"),
                    group: g,
                    essential: ess.as_ref().is_some_and(|c| check(r.values.get(c))),
                    rollover: roll.as_ref().is_some_and(|c| check(r.values.get(c))),
                    variable: true,
                });
            }
        }
    }

    fn build_txns(&mut self, dbs: &BTreeMap<String, InstanceDb>) {
        self.txns.clear();
        self.txn_meta.clear();
        let Some(d) = dbs.get("transactions") else {
            return;
        };
        let cols = TxnCols::of(d);
        // Rows that exist (deleted rows are gone from `d.rows`; relations to them linger until restored).
        let live: HashSet<&str> = d.rows.iter().map(|r| r.id.as_str()).collect();
        let mut parents = HashSet::new();
        for r in d.rows.iter() {
            if let Some(p) = rel(cols.get(r, &cols.sp)) {
                parents.insert(p);
            }
        }
        let payees = &self.payees;
        let parse = |rows: &[RowDto]| {
            rows.iter()
                .filter_map(|r| {
                    cols.txn(
                        d,
                        r,
                        payees,
                        |id| live.contains(id),
                        |id| parents.contains(id),
                    )
                    .map(|tm| (r.id.clone(), tm))
                })
                .collect::<Vec<_>>()
        };
        let rows: &[RowDto] = &d.rows;
        let threads = std::thread::available_parallelism()
            .map_or(1, std::num::NonZeroUsize::get)
            .min(8);
        // Parsed transactions by row id, in row order.
        type Parsed = Vec<(String, (Txn, TxnMeta))>;
        // 20,000 transactions took ~80-100 ms on one thread, a third of a cold build (3c perf P1-6).
        let parsed: Vec<Parsed> = if rows.len() < PARALLEL_TXNS_MIN || threads < 2 {
            vec![parse(rows)]
        } else {
            // Chunks are handed out as threads come free and this thread takes them too: on a loaded machine a
            // thread that is run late holds up one chunk, not a fixed share of the rows (fix round 2C).
            let chunks: Vec<&[RowDto]> = rows
                .chunks(rows.len().div_ceil(threads * 4).max(256))
                .collect();
            let next = AtomicUsize::new(0);
            let work = || {
                let mut done = Vec::new();
                loop {
                    let k = next.fetch_add(1, Ordering::Relaxed);
                    let Some(c) = chunks.get(k) else {
                        break;
                    };
                    done.push((k, parse(c)));
                }
                done
            };
            let mut parts: Vec<Option<Parsed>> = chunks.iter().map(|_| None).collect();
            std::thread::scope(|sc| {
                let helpers: Vec<_> = (1..threads).map(|_| sc.spawn(work)).collect();
                let mine = work();
                let theirs = helpers
                    .into_iter()
                    .flat_map(|h| h.join().unwrap_or_default());
                for (k, p) in mine.into_iter().chain(theirs) {
                    if let Some(slot) = parts.get_mut(k) {
                        *slot = Some(p);
                    }
                }
            });
            // A parse thread that panicked loses nothing: the chunks it held are parsed again here.
            parts
                .into_iter()
                .zip(&chunks)
                .map(|(p, c)| p.unwrap_or_else(|| parse(c)))
                .collect()
        };
        for (id, (t, m)) in parsed.into_iter().flatten() {
            self.txn_meta.insert(id, m);
            self.txns.push(t);
        }
    }

    fn build_budgets(&mut self, dbs: &BTreeMap<String, InstanceDb>) {
        self.assignments.clear();
        if let Some(d) = dbs.get("budgets") {
            let m = d.keyed_id("month", &["Month"]);
            let cat = d.keyed_id("category", &["Category"]);
            let asg = d.keyed_id("assigned", &["Assigned"]);
            for r in d.rows.iter() {
                let get = |c: &Option<String>| c.as_ref().and_then(|c| r.values.get(c));
                let (Ok(month), Some(category_id)) =
                    (text(get(&m)).trim().parse::<YearMonth>(), rel(get(&cat)))
                else {
                    continue;
                };
                self.assignments.push(Assignment {
                    month,
                    category_id,
                    amount: amount(get(&asg)).unwrap_or_default(),
                });
            }
        }
    }

    /// Brings this ledger up to `dbs` in place, rebuilding only the parts whose databases moved since it was built.
    /// `built_from` names the databases it was built from (key → id, schema and data revision); another set of
    /// databases or schemas is refused (`Err(dbs)`: build afresh). `changed` holds the row deltas the row cache
    /// applied while loading `dbs`; a delta is used only when it starts at the revision the ledger was built from.
    /// One edited or categorised transaction costs O(changed rows) instead of a pass over every transaction (3c
    /// perf P1-6); the result equals [`Ledger::build`] over `dbs`.
    fn update_in_place(
        &mut self,
        built_from: &BTreeMap<String, (String, i64, i64)>,
        dbs: BTreeMap<String, InstanceDb>,
        changed: &BTreeMap<String, RowsChange>,
        base: &Currency,
    ) -> Result<(), BTreeMap<String, InstanceDb>> {
        let same_set = built_from.len() == dbs.len()
            && built_from.iter().all(|(k, (id, schema_rev, _))| {
                dbs.get(k)
                    .is_some_and(|n| n.id() == id && n.schema.database.schema_rev == *schema_rev)
            });
        if !same_set {
            return Err(dbs);
        }
        let moved = |k: &str| {
            built_from
                .get(k)
                .zip(dbs.get(k))
                .is_none_or(|((_, _, data_rev), d)| *data_rev != d.schema.database.data_rev)
        };
        let payees = moved("payees") && dbs.contains_key("payees");
        if payees {
            self.build_payees(&dbs);
        }
        if payees || moved("transactions") {
            let from = built_from.get("transactions").map(|x| x.2);
            let patched = !payees
                && match changed.get("transactions") {
                    Some(Some((was, delta, false))) if Some(*was) == from => {
                        self.patch_txns(&dbs, delta)
                    }
                    _ => false,
                };
            if patched {
                #[cfg(test)]
                PATCHED_IN_PLACE.with(|n| n.set(n.get() + 1));
            } else {
                self.build_txns(&dbs);
            }
        }
        if moved("accounts") {
            self.build_accounts(&dbs, base);
        }
        if moved("categories") {
            self.build_categories(&dbs);
        }
        if moved("budgets") {
            self.build_budgets(&dbs);
        }
        self.dbs = dbs;
        Ok(())
    }

    /// Replaces the transactions of `delta`'s rows in place (rows that kept their place). Only plain value edits
    /// qualify: no split parts or parents and no transfers before or after, and rows that counted still count.
    fn patch_txns(
        &mut self,
        dbs: &BTreeMap<String, InstanceDb>,
        delta: &emp_store::repo::rows::RowsDelta,
    ) -> bool {
        if !delta.removed.is_empty() {
            return false;
        }
        if delta.upserted.is_empty() {
            return true;
        }
        let Some(d) = dbs.get("transactions") else {
            return false;
        };
        let cols = TxnCols::of(d);
        let pos: HashMap<&str, usize> = self
            .txns
            .iter()
            .enumerate()
            .map(|(i, t)| (t.id.as_str(), i))
            .collect();
        let mut updates = Vec::with_capacity(delta.upserted.len());
        for r in &delta.upserted {
            let i = pos.get(r.id.as_str()).copied();
            if let Some(i) = i {
                let t = &self.txns[i];
                if t.split_parent.is_some() || t.has_splits || t.transfer_id.is_some() {
                    return false;
                }
            }
            if rel(cols.get(r, &cols.sp)).is_some() || rel(cols.get(r, &cols.tr)).is_some() {
                return false;
            }
            // A row no split part points at has no parts (checked above for the row before the edit).
            match (i, cols.txn(d, r, &self.payees, |_| true, |_| false)) {
                (Some(i), Some((t, m))) => updates.push((i, t, m)),
                (None, None) => {}
                _ => return false,
            }
        }
        for (i, t, m) in updates {
            self.txn_meta.insert(t.id.clone(), m);
            self.txns[i] = t;
        }
        true
    }

    /// Current balance of an account (opening balance plus transactions up to `as_of`).
    #[must_use]
    pub fn balance(&self, a: &Account, as_of: NaiveDate) -> Decimal {
        balance_as_of(a, &self.txns, as_of)
    }

    /// Net worth as of `as_of` — the one definition, [`emp_finance::networth::point`] (open accounts, sign decides
    /// asset or liability, base currency only without FX rates, investment accounts replaced by Portfolio's market
    /// value `investments` when given). The browser mock's `netWorthAt` implements the same rules.
    pub fn net_worth_point(
        &self,
        as_of: NaiveDate,
        investments: Option<Decimal>,
    ) -> ApiResult<emp_finance::networth::Snapshot> {
        let base = Currency::new(&self.currency).map_err(fin_err)?;
        Ok(emp_finance::networth::point(
            &self.accounts,
            &self.txns,
            as_of,
            &base,
            &emp_finance::fx::FxRates::new(),
            investments,
        ))
    }

    /// Emergency-fund balance (`ef_balance`, §15.5), the same definition as the mock's `emergencyBalance`: the
    /// balance as of `today` of the account linked to the emergency-fund goal; else the larger of that goal's saved
    /// amount and the open savings accounts' total (money in savings is the fund until the goal names an account);
    /// else the savings total.
    #[must_use]
    pub fn ef_balance(&self, today: NaiveDate) -> Decimal {
        let savings: Decimal = self
            .accounts
            .iter()
            .filter(|a| a.kind == AccountType::Savings && !a.closed)
            .map(|a| self.balance(a, today))
            .sum();
        if let Some(d) = self.dbs.get("goals") {
            let kind = d.col("goal.kind", &["Kind", "Type"]);
            let acct = d.col_id("goal.account", &["Account"]);
            let saved = d.col_id("goal.saved", &["Saved"]);
            if let Some(r) = d
                .rows
                .iter()
                .find(|r| option_key(r, kind, GOAL_KINDS).as_deref() == Some("emergency"))
            {
                let linked = acct
                    .as_ref()
                    .and_then(|c| rel(r.values.get(c)))
                    .and_then(|id| self.accounts.iter().find(|a| a.id == id));
                if let Some(a) = linked {
                    return self.balance(a, today);
                }
                return amount(saved.as_ref().and_then(|c| r.values.get(c)))
                    .unwrap_or_default()
                    .max(savings);
            }
        }
        savings
    }

    fn db(&self, key: &str) -> ApiResult<&InstanceDb> {
        self.dbs.get(key).ok_or_else(|| {
            ApiError::new(
                ErrorCode::NotFound,
                format!("This app has no {key} database"),
            )
        })
    }
}

/// The budget configuration of an instance: the stored one (`fin.budget`), else the one the wizard chose
/// ([`budget_config_from_answers`] over `Store::lifeapp_answers`, so Quick-mode installs get the recommended method).
pub fn budget_config(store: &Store, instance_id: &str) -> BudgetConfig {
    if let Some(cfg) = store
        .kv_get_any(BUDGET_NS, instance_id)
        .ok()
        .flatten()
        .and_then(|v| serde_json::from_value(v).ok())
    {
        return cfg;
    }
    let answers = store.lifeapp_answers(instance_id).unwrap_or_else(|e| {
        tracing::debug!(
            code = e.code(),
            "life-app answers unavailable; default budget"
        );
        serde_json::Map::new()
    });
    budget_config_from_answers(&answers)
}

/// The budget configuration of Money HQ's wizard answers (§16.2): `method` (default zero-based),
/// `currency.monthStartDay` (1–28, default 1), and the income buffer for irregular income
/// (`income.stability == "irregular"`) under a method that assigns income.
#[must_use]
pub fn budget_config_from_answers(answers: &serde_json::Map<String, Value>) -> BudgetConfig {
    let method = answers
        .get("method")
        .and_then(|m| serde_json::from_value::<BudgetMethod>(m.clone()).ok())
        .unwrap_or(BudgetMethod::ZeroBased);
    let month_start_day = answers
        .get("currency")
        .and_then(|c| c.get("monthStartDay"))
        .and_then(Value::as_u64)
        .and_then(|d| u8::try_from(d.clamp(1, 28)).ok())
        .unwrap_or(1);
    let irregular = answers
        .get("income")
        .and_then(|i| i.get("stability"))
        .and_then(Value::as_str)
        == Some("irregular");
    BudgetConfig {
        method,
        month_start_day,
        income_buffer: irregular && method.uses_tba(),
        savings_target_pct: None,
    }
}

/// The budget of month `m`, from the first month money was assigned on ([`budget::month`]).
fn budget_month(
    store: &Store,
    instance_id: &str,
    l: &Ledger,
    m: YearMonth,
) -> ApiResult<BudgetMonth> {
    budget_months(store, instance_id, l, &BTreeSet::from([m]))?
        .pop()
        .ok_or_else(|| ApiError::internal("budget"))
}

/// The budgets of `months`, oldest first, each as [`budget::month`] gives it (the months of one budget are computed in
/// one pass).
pub fn budget_months(
    store: &Store,
    instance_id: &str,
    l: &Ledger,
    months: &BTreeSet<YearMonth>,
) -> ApiResult<Vec<BudgetMonth>> {
    let cfg = budget_config(store, instance_id);
    let currency = Currency::new(&l.currency).map_err(fin_err)?;
    let input = BudgetInput {
        config: &cfg,
        currency: &currency,
        categories: &l.categories,
        accounts: &l.accounts,
        txns: &l.txns,
        assignments: &l.assignments,
    };
    let Some(last) = months.last() else {
        return Ok(Vec::new());
    };
    let start = budget::start_month(&input, *last);
    let mut out = Vec::with_capacity(months.len());
    // Before the budget started, a month stands on its own.
    for m in months.iter().filter(|m| **m < start) {
        out.push(budget::month(&input, *m).map_err(fin_err)?);
    }
    out.extend(
        budget::compute(&input, start, *last)
            .map_err(fin_err)?
            .into_iter()
            .filter(|b| months.contains(&b.month)),
    );
    Ok(out)
}

// ───────────────────────────────────────────────────────────────────────────── overview and charts

/// An `{ instanceId, month }` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MonthReq {
    instance_id: String,
    month: String,
}

/// One budget row of the overview.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OverviewBudgetRow {
    category_id: String,
    name: String,
    group: String,
    color: String,
    assigned: MoneyDto,
    activity: MoneyDto,
    available: MoneyDto,
    pace: f64,
}

/// One upcoming bill.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpcomingRow {
    row_id: String,
    name: String,
    due: String,
    amount: MoneyDto,
    autopay: bool,
}

/// `finance_overview` result.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Overview {
    /// `assets − liabilities` as of today ([`Ledger::net_worth_point`]).
    net_worth: MoneyDto,
    net_worth_delta30d: MoneyDto,
    assets: MoneyDto,
    liabilities: MoneyDto,
    /// Portfolio's market value counted in `assets` in place of the investment accounts.
    #[serde(skip_serializing_if = "Option::is_none")]
    investments: Option<MoneyDto>,
    #[serde(skip_serializing_if = "Option::is_none")]
    ef_balance: Option<MoneyDto>,
    #[serde(skip_serializing_if = "Option::is_none")]
    essential_monthly: Option<MoneyDto>,
    #[serde(skip_serializing_if = "Option::is_none")]
    to_be_assigned: Option<MoneyDto>,
    #[serde(skip_serializing_if = "Option::is_none")]
    left_to_spend: Option<MoneyDto>,
    /// What the method allows for spending this month ([`BudgetMonth::left_budget`]), so Overview's Budget card and
    /// "Left to spend" tile read the same figures as Budget's hero (fix round 2C, MO-15).
    #[serde(skip_serializing_if = "Option::is_none")]
    left_budget: Option<MoneyDto>,
    /// Spending counted against it ([`BudgetMonth::left_spent`]).
    #[serde(skip_serializing_if = "Option::is_none")]
    left_spent: Option<MoneyDto>,
    /// The month's outflow without a category ([`BudgetMonth::uncategorized_out`]).
    uncategorized_out: MoneyDto,
    /// The currency of an installed Investments that `net_worth` leaves out because Money uses another one
    /// ([`investments_left_out`]).
    #[serde(skip_serializing_if = "Option::is_none")]
    investments_left_out: Option<String>,
    savings_rate3m: f64,
    /// Income over the `savings_rate3m` window: none means there was nothing to keep from, and the rate (0) reads "—"
    /// rather than 0.0% (fix1 r3).
    income3m: MoneyDto,
    ef_months: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    debt_free_date: Option<String>,
    budget: Vec<OverviewBudgetRow>,
    upcoming: Vec<UpcomingRow>,
    uncategorized: usize,
    as_of: i64,
}

/// The kind of a recurring row: `bill`, `subscription`, `income` or `transfer`. "Savings" is a transfer to one's own
/// savings; a row without a kind is a bill.
fn recurring_kind(r: &RowDto, kind: Option<&Property>) -> String {
    match option_key(r, kind, REC_KINDS).as_deref() {
        Some("savings") => "transfer".to_owned(),
        Some(k) => k.to_owned(),
        None => "bill".to_owned(),
    }
}

/// A recurring amount as money in or out: the kind decides, whichever sign it was entered with (the setup wizard
/// stores what a bill costs as a positive amount).
fn signed(kind: &str, amount: Decimal) -> Decimal {
    if kind == "income" {
        amount.abs()
    } else {
        -amount.abs()
    }
}

/// The next due date of a recurring row (its computed "Next date", else its schedule start).
fn recurring_next(d: &InstanceDb, r: &RowDto) -> Option<NaiveDate> {
    let next = d.keyed_id("next", &["Next date"]);
    if let Some(n) = date(next.as_ref().and_then(|c| r.values.get(c))) {
        return Some(n);
    }
    let sched = d.col_id("rec.schedule", &["Schedule"])?;
    match r.values.get(&sched)? {
        CellValue::Recurrence { v: Some(rv) } => {
            NaiveDate::parse_from_str(rv.dtstart.get(..10)?, "%Y-%m-%d").ok()
        }
        _ => None,
    }
}

/// The debts Money HQ plans with (the Debt tab's `debtInputs` and the browser mock's `debtsOf` build the same
/// list): open liability accounts owing money today, at their minimum payment, or `max($25, 2% of the balance)`
/// when they have none.
pub fn ledger_debts(l: &Ledger, today: NaiveDate) -> Vec<emp_finance::debt::Debt> {
    l.accounts
        .iter()
        .filter(|a| a.kind.is_liability() && !a.closed)
        .filter_map(|a| {
            let owed = -l.balance(a, today);
            (owed > Decimal::ZERO).then(|| emp_finance::debt::Debt {
                name: a.id.clone(),
                balance: owed,
                apr_pct: a.apr_pct.unwrap_or_default(),
                min_payment: a
                    .min_payment
                    .filter(|m| *m > Decimal::ZERO)
                    .unwrap_or_else(|| {
                        (owed / Decimal::from(50))
                            .round_dp(2)
                            .max(Decimal::from(25))
                    }),
            })
        })
        .collect()
}

/// `debtFreeDate` — the one definition behind Money HQ's "Debt-free" tile, the `debt_free_date` life-app metric
/// and its KPI tile: the month the last of [`ledger_debts`] is paid off **paying the minimums only** (no extra, no
/// rollover; the Debt tab's planner shows strategies with extra payments separately), starting next month — this
/// month's payments are already in the ledger. `None` without debts or when the minimums never clear them within
/// 600 months. The browser mock's `finance_overview` computes the same.
fn debt_free_date(l: &Ledger, today: NaiveDate) -> Option<String> {
    let debts = ledger_debts(l, today);
    if debts.is_empty() {
        return None;
    }
    emp_finance::debt::simulate(
        &debts,
        emp_finance::debt::Strategy::MinimumsOnly,
        Decimal::ZERO,
        None,
        YearMonth::of(today).next(),
    )
    .ok()?
    .debt_free()
    .map(|m| m.to_string())
}

// ───────────────────────────────────────────────────────────────────────────── Portfolio valuation (§16.8)

/// Portfolio's market value over time — what Money HQ counts in place of its investment accounts (§16.8 "Investment
/// account values become Net worth assets"). Today's value is `portfolio_summary.totalValue` computed from the
/// cached quotes (same lots and [`emp_finance::portfolio::holdings::value`]); an earlier date values the positions
/// held at the end of that day at that day's cached close, falling back to today's price, then to average cost.
/// Without any market data (offline, no provider, cold cache) every date is valued at cost, like
/// `portfolio_summary` offline. Built by [`portfolio_marks_cached`] — never from the network.
#[derive(Debug, Clone, Default)]
pub struct PortfolioMarks {
    today: NaiveDate,
    now_value: Decimal,
    /// Cash in the investment accounts (sale proceeds and income stay there): part of the value.
    cash: emp_finance::portfolio::cash::CashBook,
    txns: Vec<emp_finance::portfolio::InvTxn>,
    /// How Portfolio rebuilds lots (each account's cost-basis method), for the cost of earlier positions.
    lots: emp_finance::portfolio::lots::RebuildOptions,
    closes: HashMap<String, BTreeMap<NaiveDate, Decimal>>,
    fallback: HashMap<String, Decimal>,
}

impl PortfolioMarks {
    /// Builds the marks from loaded Portfolio data and whatever market data is at hand.
    fn build(
        data: &super::portfolio::PortfolioData,
        prices: &HashMap<String, emp_finance::portfolio::holdings::PriceQuote>,
        mut closes: HashMap<String, BTreeMap<NaiveDate, Decimal>>,
        today: NaiveDate,
    ) -> Self {
        // A fund without a public price counts at the price set by hand in Investments.
        let mut all = prices.clone();
        data.fill_prices(&mut all, today);
        let prices = &all;
        let own = data.own_closes(|s| closes.get(s).is_some_and(|m| !m.is_empty()));
        closes.extend(own);
        let book = data.book();
        let cash = emp_finance::portfolio::cash::replay(&data.txns);
        let now_value =
            emp_finance::portfolio::holdings::value(&book, prices, &data.securities, today)
                .total_value
                + cash.total();
        let mut cost: HashMap<String, (Decimal, Decimal)> = HashMap::new();
        for l in &book.lots {
            let e = cost.entry(l.security.clone()).or_default();
            e.0 += l.qty;
            e.1 += l.basis;
        }
        let mut fallback: HashMap<String, Decimal> = HashMap::new();
        for t in &data.txns {
            if let Some(p) = t.price.filter(|p| *p > Decimal::ZERO) {
                fallback.insert(t.security.clone(), p);
            }
        }
        for (sym, (q, b)) in cost {
            if q > Decimal::ZERO {
                fallback.insert(sym, b / q);
            }
        }
        for (sym, q) in prices {
            fallback.insert(sym.clone(), q.price);
        }
        PortfolioMarks {
            today,
            now_value,
            cash,
            txns: data.txns.clone(),
            lots: data.rebuild_options(),
            closes,
            fallback,
        }
    }

    /// Date of Portfolio's first transaction.
    #[must_use]
    pub fn first_date(&self) -> Option<NaiveDate> {
        self.txns.iter().map(|t| t.date).min()
    }

    /// Portfolio's value at the end of `d` (today and later: the live valuation): positions plus account cash.
    #[must_use]
    pub fn value_at(&self, d: NaiveDate) -> Decimal {
        if d >= self.today {
            return self.now_value;
        }
        let pos = super::portfolio::positions_by_day(&self.txns, &[d]);
        // Without a close that day a position is worth what its lots cost then (as `portfolio_summary` values
        // holdings offline), not today's average cost of whatever is held now.
        let mut basis_then: Option<HashMap<String, Decimal>> = None;
        let mut v = self.cash.total_on(d);
        for (sym, q) in pos.first().into_iter().flatten() {
            let close = self
                .closes
                .get(sym)
                .and_then(|m| m.range(..=d).next_back().map(|(_, c)| *c));
            v += match close {
                Some(c) => *q * c,
                None => basis_then
                    .get_or_insert_with(|| self.basis_on(d))
                    .get(sym)
                    .copied()
                    .unwrap_or_else(|| *q * self.fallback.get(sym).copied().unwrap_or_default()),
            };
        }
        v
    }

    /// Cost basis of the open lots per symbol at the end of `d`.
    fn basis_on(&self, d: NaiveDate) -> HashMap<String, Decimal> {
        let before: Vec<emp_finance::portfolio::InvTxn> =
            self.txns.iter().filter(|t| t.date <= d).cloned().collect();
        let book = emp_finance::portfolio::lots::rebuild(&before, &self.lots);
        let mut m: HashMap<String, Decimal> = HashMap::new();
        for l in &book.lots {
            *m.entry(l.security.clone()).or_default() += l.basis;
        }
        m
    }
}

/// The Portfolio instance installed next to Money HQ instance `money_id` (same workspace), if any, whose value counts
/// in Money's figures: only while Money's figures are in the workspace's base currency, the one Investments values
/// its holdings in. No exchange rates are kept, so Money set up in pounds never adds dollars to its net worth
/// (r5-apps-currency; accounts in another currency are left out the same way).
fn portfolio_instance_for(store: &Store, money_id: &str) -> ApiResult<Option<String>> {
    let Some(pf) = portfolio_beside(store, money_id)? else {
        return Ok(None);
    };
    Ok((layout_at(store, money_id)?.currency == base_currency(store)).then_some(pf))
}

/// The Portfolio instance installed in Money HQ instance `money_id`'s workspace, whatever currency it is in.
fn portfolio_beside(store: &Store, money_id: &str) -> ApiResult<Option<String>> {
    let (ws, _) = find_instance(store, money_id)?;
    Ok(store
        .lifeapp_instances(&ws)?
        .into_iter()
        .find(|i| i.app_id == "portfolio" && !i.detached)
        .map(|i| i.id))
}

/// Investments' currency when [`portfolio_instance_for`] leaves an installed Investments out of Money's figures, so
/// the screen can say why net worth does not include it.
fn investments_left_out(store: &Store, money_id: &str) -> ApiResult<Option<String>> {
    let base = base_currency(store);
    if layout_at(store, money_id)?.currency == base {
        return Ok(None);
    }
    Ok(portfolio_beside(store, money_id)?.map(|_| base))
}

/// What a cache-only valuation could not price from the market caches; [`refresh_marks`] fetches it in the
/// background so the next valuation has it.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct MarksRefresh {
    /// Held symbols without a fresh cached quote.
    pub quotes: Vec<String>,
    /// Held symbols with no cached quote at all (valued at cost today).
    pub unpriced: Vec<String>,
    /// Symbols whose cached daily closes do not cover the history the valuation needs.
    pub bars: Vec<String>,
    /// The currency whose exchange rates were missing (a holding is quoted in another one).
    pub rates: Option<String>,
    /// Start of that history.
    pub from: Option<NaiveDate>,
    /// Its end (the valuation's today).
    pub until: Option<NaiveDate>,
}

impl MarksRefresh {
    /// Whether every held symbol is valued at a cached market price today.
    #[must_use]
    pub fn priced_today(&self) -> bool {
        self.unpriced.is_empty()
    }
}

/// Portfolio's value for Money HQ **from the market caches only** — never the network, so `finance_overview`, the
/// net-worth series and the life-app metrics stay local computations. Today: cached quotes (fresh or stale, the
/// same quotes `portfolio_summary` shows once it has fetched them), cost basis for symbols with none. Earlier
/// dates (back to `history_from`, clamped to Portfolio's first transaction): cached daily closes. Returns `None`
/// without a Portfolio instance, plus what was missing (hand it to [`refresh_marks`]). `router: None` (no market
/// access, tests) values everything at cost, like `portfolio_summary` offline.
pub fn portfolio_marks_cached(
    store: &Store,
    router: Option<&emp_integrations::market::MarketRouter>,
    money_id: &str,
    today: NaiveDate,
    history_from: Option<NaiveDate>,
) -> ApiResult<Option<(PortfolioMarks, MarksRefresh)>> {
    let Some(pf) = portfolio_instance_for(store, money_id)? else {
        return Ok(None);
    };
    let data = super::portfolio::PortfolioData::load(store, &pf)?;
    let mut need = MarksRefresh::default();
    let mut prices = HashMap::new();
    let mut closes: HashMap<String, BTreeMap<NaiveDate, Decimal>> = HashMap::new();
    let first = data.txns.iter().map(|t| t.date).min();
    let from = history_from
        .zip(first)
        .map(|(h, f)| h.max(f))
        .filter(|f| *f < today);
    if let Some(r) = router {
        let book = data.book();
        let held: Vec<String> = super::portfolio::PortfolioData::held(&book)
            .into_keys()
            .take(super::portfolio::MAX_SYMBOLS)
            .collect();
        for k in held {
            let quote = r.cached_quote(&k);
            if let Some((q, _)) = &quote
                && r.cached_rate(&q.currency, &data.currency).is_none()
            {
                need.rates = Some(data.currency.clone());
            }
            match r.cached_quote_in(&k, &data.currency) {
                Some((q, fresh)) if q.is_sane() => {
                    if !fresh {
                        need.quotes.push(k.clone());
                    }
                    if let Some(as_of) =
                        chrono::DateTime::from_timestamp_millis(q.as_of).map(|t| t.date_naive())
                    {
                        prices.insert(
                            q.symbol.clone(),
                            emp_finance::portfolio::holdings::PriceQuote {
                                price: emp_finance::money::from_f64(q.price),
                                prev_close: q
                                    .prev_close
                                    .filter(|x| x.is_finite() && *x > 0.0)
                                    .map(emp_finance::money::from_f64),
                                as_of,
                            },
                        );
                    }
                }
                _ => {
                    need.quotes.push(k.clone());
                    need.unpriced.push(k);
                }
            }
        }
        if let Some(from) = from {
            let mut symbols: Vec<String> = data
                .txns
                .iter()
                .filter(|t| t.date <= today)
                .map(|t| t.security.clone())
                .filter(|s| !s.is_empty())
                .collect();
            symbols.sort();
            symbols.dedup();
            symbols.truncate(super::portfolio::MAX_HISTORY_SYMBOLS);
            let yesterday = today.pred_opt().unwrap_or(today);
            for sym in symbols {
                let key = emp_integrations::market::Symbol::parse(&sym)
                    .map(|s| s.key())
                    .unwrap_or_else(|_| sym.clone());
                let cached = r.bar_cache().get(&key, true);
                if !cached.as_ref().is_some_and(|c| c.covers(from, yesterday)) {
                    need.bars.push(sym.clone());
                }
                if let Some(c) = cached {
                    let Some((rate, _)) = r.cached_rate(&c.currency, &data.currency) else {
                        need.rates = Some(data.currency.clone());
                        continue;
                    };
                    closes.insert(
                        sym,
                        c.bars
                            .values()
                            .filter(|b| b.close.is_finite() && b.close > 0.0)
                            .map(|b| (b.date, emp_finance::money::from_f64(b.close * rate)))
                            .collect(),
                    );
                }
            }
            if !need.bars.is_empty() {
                need.from = Some(from);
                need.until = Some(today);
            }
        }
    }
    Ok(Some((
        PortfolioMarks::build(&data, &prices, closes, today),
        need,
    )))
}

/// Symbols fetched recently by [`refresh_marks`] (symbol → when): a symbol a provider cannot serve is not asked
/// for again on every overview.
static REFRESHED: LazyLock<Mutex<HashMap<String, Instant>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
/// How long [`refresh_marks`] waits before asking for the same symbol again.
pub const MARKS_REFRESH_COOLDOWN: Duration = Duration::from_secs(10 * 60);
/// Per-symbol deadline of a background bars fetch.
pub const MARKS_BARS_DEADLINE: Duration = Duration::from_secs(15);

/// Fetches what [`portfolio_marks_cached`] was missing, in the background (quotes through
/// [`super::market::quotes_for`], daily bars one symbol at a time, each with a deadline). Each symbol is asked for
/// at most once per [`MARKS_REFRESH_COOLDOWN`]. Returns at once.
pub fn refresh_marks(router: Arc<emp_integrations::market::MarketRouter>, need: MarksRefresh) {
    let now = Instant::now();
    let take = |kind: &str, list: Vec<String>| -> Vec<String> {
        let mut seen = REFRESHED.lock();
        seen.retain(|_, at| now.duration_since(*at) < MARKS_REFRESH_COOLDOWN);
        list.into_iter()
            .filter(|s| {
                let k = format!("{kind}:{s}");
                if seen.contains_key(&k) {
                    return false;
                }
                seen.insert(k, now);
                true
            })
            .collect()
    };
    let quotes = take("q", need.quotes);
    let bars = take("b", need.bars);
    let rates = need.rates.filter(|c| super::market::may_fetch_rates(c));
    if quotes.is_empty() && bars.is_empty() && rates.is_none() {
        return;
    }
    tauri::async_runtime::spawn(async move {
        if let Some(c) = &rates {
            super::market::fetch_rates(&router, c).await;
        }
        if !quotes.is_empty() {
            super::market::quotes_for(&router, &quotes).await;
        }
        let (Some(from), Some(today)) = (need.from, need.until) else {
            return;
        };
        for sym in bars {
            let _ = tokio::time::timeout(
                MARKS_BARS_DEADLINE,
                router.bars(
                    &sym,
                    emp_integrations::market::BarInterval::Day,
                    from - chrono::Duration::days(7),
                    today,
                    true,
                    &BTreeMap::new(),
                ),
            )
            .await;
        }
    });
}

/// The app handle, for the market router of work that has only a [`Store`] (the life-app metric provider, the
/// background net-worth snapshot). Set by [`ensure_metric_provider`].
static APP: std::sync::OnceLock<AppHandle> = std::sync::OnceLock::new();

/// The market router of the unlocked vault, when the app has one (none in unit tests).
fn market_router(state: Option<&AppState>) -> Option<Arc<emp_integrations::market::MarketRouter>> {
    match state {
        Some(s) => super::market::router(s).ok(),
        None => APP
            .get()
            .and_then(|a| a.try_state::<AppState>())
            .and_then(|s| super::market::router(&s).ok()),
    }
}

/// Portfolio marks for a Money HQ computation: [`portfolio_marks_cached`] with the app's router, kicking off
/// [`refresh_marks`] for whatever the caches lacked. `None` without a Portfolio instance.
pub fn marks_now(
    store: &Store,
    state: Option<&AppState>,
    money_id: &str,
    history_from: Option<NaiveDate>,
) -> ApiResult<Option<PortfolioMarks>> {
    let router = market_router(state);
    let today = local_today(store);
    let Some((marks, need)) =
        portfolio_marks_cached(store, router.as_deref(), money_id, today, history_from)?
    else {
        return Ok(None);
    };
    if let Some(r) = router {
        refresh_marks(r, need);
    }
    Ok(Some(marks))
}

/// Computes `finance_overview`.
pub fn overview(
    store: &Store,
    instance_id: &str,
    m: YearMonth,
    marks: Option<&PortfolioMarks>,
) -> ApiResult<Overview> {
    let l = Ledger::load(store, instance_id)?;
    overview_of(store, instance_id, &l, m, marks)
}

/// [`overview`] over an already loaded ledger.
fn overview_of(
    store: &Store,
    instance_id: &str,
    l: &Ledger,
    m: YearMonth,
    marks: Option<&PortfolioMarks>,
) -> ApiResult<Overview> {
    let today = local_today(store);
    let cur = l.currency.clone();
    let day30 = today - chrono::Duration::days(30);
    let nw = l.net_worth_point(today, marks.map(|k| k.value_at(today)))?;
    let nw30 = l.net_worth_point(day30, marks.map(|k| k.value_at(day30)))?;
    let bm = budget_month(store, instance_id, l, m)?;
    let period = budget_period(m, budget_config(store, instance_id).month_start_day);
    // To four places (a marker's position): a longer fraction (7/31 = 0.22580645161290322) can come back from the
    // stored first-frame view a last digit off, so the stored answer would not be the computed one.
    let pace = (budget::pace(&period, today) * 10_000.0).round() / 10_000.0;
    let names: HashMap<&str, &Category> = l.categories.iter().map(|c| (c.id.as_str(), c)).collect();
    let budget_rows = bm
        .categories
        .iter()
        .filter_map(|c| {
            let cat = names.get(c.category_id.as_str())?;
            (!cat.is_income).then(|| OverviewBudgetRow {
                category_id: c.category_id.clone(),
                name: cat.name.clone(),
                group: cat.group.clone(),
                color: l
                    .colors
                    .get(&c.category_id)
                    .cloned()
                    .unwrap_or_else(|| "gray".into()),
                assigned: MoneyDto::of(c.assigned, &cur),
                activity: MoneyDto::of(c.activity, &cur),
                available: MoneyDto::of(c.available, &cur),
                pace,
            })
        })
        .collect();
    let mut upcoming = Vec::new();
    if let Some(d) = l.dbs.get("recurring") {
        let am = d.col_id("rec.amount", &["Amount"]);
        let ap = d.col_id("rec.autopay", &["Autopay"]);
        let kind = d.col("rec.kind", &["Kind"]);
        for r in d.rows.iter() {
            // Bills and transfers out; a paycheck is not due.
            let kind = recurring_kind(r, kind);
            if kind == "income" {
                continue;
            }
            let Some(due) = recurring_next(d, r) else {
                continue;
            };
            if due < today || due > today + chrono::Duration::days(30) {
                continue;
            }
            upcoming.push(UpcomingRow {
                row_id: r.id.clone(),
                name: d.title(r),
                due: due.to_string(),
                amount: MoneyDto::of(
                    signed(
                        &kind,
                        amount(am.as_ref().and_then(|c| r.values.get(c))).unwrap_or_default(),
                    ),
                    &cur,
                ),
                autopay: ap.as_ref().is_some_and(|c| check(r.values.get(c))),
            });
        }
        upcoming.sort_by(|a, b| a.due.cmp(&b.due));
    }
    let ef_balance = l.ef_balance(today);
    let essential = emp_finance::metrics::essential_monthly_spend(&l.txns, &l.categories, today);
    Ok(Overview {
        net_worth: MoneyDto::of(nw.net_worth, &cur),
        net_worth_delta30d: MoneyDto::of(nw.net_worth - nw30.net_worth, &cur),
        assets: MoneyDto::of(nw.assets, &cur),
        liabilities: MoneyDto::of(nw.liabilities, &cur),
        investments: marks.map(|k| MoneyDto::of(k.value_at(today), &cur)),
        ef_balance: Some(MoneyDto::of(ef_balance, &cur)),
        essential_monthly: Some(MoneyDto::of(essential, &cur)),
        to_be_assigned: bm.to_be_assigned.map(|x| MoneyDto::of(x, &cur)),
        left_to_spend: bm.left_to_spend.map(|x| MoneyDto::of(x, &cur)),
        left_budget: bm.left_budget.map(|x| MoneyDto::of(x, &cur)),
        left_spent: bm.left_spent.map(|x| MoneyDto::of(x, &cur)),
        uncategorized_out: MoneyDto::of(bm.uncategorized_out, &cur),
        investments_left_out: investments_left_out(store, instance_id)?,
        savings_rate3m: emp_finance::metrics::savings_rate_3m(&l.txns, &l.categories, today)
            .unwrap_or(0.0),
        income3m: {
            let (from, to) = emp_finance::metrics::savings_window(today);
            let s = emp_finance::metrics::income_spending(&l.txns, &l.categories, from, to);
            MoneyDto::of(s.income, &cur)
        },
        ef_months: emp_finance::metrics::ef_months(ef_balance, essential).unwrap_or(0.0),
        debt_free_date: debt_free_date(l, today),
        budget: budget_rows,
        upcoming,
        uncategorized: l
            .txns
            .iter()
            .filter(|t| t.category_id.is_none() && !t.is_transfer() && t.counts())
            .count(),
        as_of: store.now(),
    })
}

// ───────────────────────────────────────────────────────────────────────────── life-app metrics (§16.1)

/// Money HQ's headline life-app metrics exactly as [`overview`] computes them, keyed by metric function id: the one
/// source for the Money HQ KPI tiles (`money-hq.json`), Home insights and their "Show math", and editor KPI blocks.
/// `ef_months` is a manifest expression (`ef_balance ÷ essential_monthly_spend`), so it equals the overview's
/// `efMonths`. A figure the overview does not have (left to spend in a zero-based budget, no debts) is a `null`
/// value — never a different formula. The browser mock's `moneyHook` emits the same values and math.
pub fn money_metric_overrides(
    store: &Store,
    instance_id: &str,
    marks: Option<&PortfolioMarks>,
) -> ApiResult<BTreeMap<String, MetricValue>> {
    use emp_store::lifeapps::metrics::{MathLine, format_money, format_pct};
    let l = Ledger::load(store, instance_id)?;
    let today = local_today(store);
    let o = overview_of(store, instance_id, &l, YearMonth::of(today), marks)?;
    let cur = o.net_worth.currency.clone();
    let as_of = store.now();
    let f = |m: &MoneyDto| m.amount.parse::<f64>().unwrap_or(0.0);
    let fm = |x: f64| format_money(x, &cur);
    let line = |label: &str, value: String, source: Option<&str>| MathLine {
        label: label.to_owned(),
        value,
        source: source.map(str::to_owned),
    };
    let num = |x: f64, display: String, math: Vec<MathLine>| MetricValue {
        value: json!(x + 0.0),
        display,
        math,
        as_of,
    };
    let none = |math: Vec<MathLine>| MetricValue {
        value: Value::Null,
        display: "—".into(),
        math,
        as_of,
    };
    let mut out = BTreeMap::new();
    let (nw, assets, liab) = (f(&o.net_worth), f(&o.assets), f(&o.liabilities));
    let mut nw_math = vec![
        line("Assets", fm(assets), Some("Accounts")),
        line("Liabilities", fm(-liab), Some("Accounts")),
    ];
    if let Some(inv) = &o.investments {
        nw_math.push(line(
            "of which Investments",
            fm(f(inv)),
            Some("Investments"),
        ));
    }
    out.insert("money.net_worth".into(), num(nw, fm(nw), nw_math));
    let d30 = f(&o.net_worth_delta30d);
    out.insert(
        "money.net_worth_delta_30d".into(),
        num(
            d30,
            fm(d30),
            vec![
                line("Net worth today", fm(nw), Some("Accounts")),
                line("30 days ago", fm(nw - d30), Some("Accounts")),
            ],
        ),
    );
    let budget_src = Some("Budget");
    out.insert(
        "money.to_be_assigned".into(),
        match &o.to_be_assigned {
            Some(t) => num(
                f(t),
                fm(f(t)),
                vec![line("To be assigned", fm(f(t)), budget_src)],
            ),
            None => none(Vec::new()),
        },
    );
    out.insert(
        "money.left_to_spend".into(),
        match &o.left_to_spend {
            Some(t) => num(
                f(t),
                fm(f(t)),
                vec![line("Left to spend", fm(f(t)), budget_src)],
            ),
            None => none(Vec::new()),
        },
    );
    let (from, to) = emp_finance::metrics::savings_window(today);
    let flows = emp_finance::metrics::income_spending(&l.txns, &l.categories, from, to);
    let (inc, spend) = (
        emp_finance::money::to_f64(flows.income),
        emp_finance::money::to_f64(flows.spending),
    );
    let rate_math = vec![
        line("Income (3 months)", fm(inc), Some("Transactions")),
        line("Spending (3 months)", fm(spend), Some("Transactions")),
        line("Savings rate", "(income − spending) ÷ income".into(), None),
    ];
    out.insert(
        "money.savings_rate_3m".into(),
        if inc > 0.0 {
            num(o.savings_rate3m, format_pct(o.savings_rate3m), rate_math)
        } else {
            none(rate_math)
        },
    );
    let ess = o.essential_monthly.as_ref().map_or(0.0, f);
    out.insert(
        "money.essential_monthly_spend".into(),
        num(
            ess,
            fm(ess),
            vec![line(
                "Essentials / month (median of the last three 30-day periods)",
                fm(ess),
                Some("Transactions"),
            )],
        ),
    );
    let ef = o.ef_balance.as_ref().map_or(0.0, f);
    out.insert(
        "money.ef_balance".into(),
        num(
            ef,
            fm(ef),
            vec![line("Emergency fund", fm(ef), Some("Goals"))],
        ),
    );
    out.extend(budget_metrics(store, instance_id, &l, today, &cur, as_of)?);
    let debts = ledger_debts(&l, today);
    let debt_math = vec![
        line("Debts", debts.len().to_string(), Some("Accounts")),
        line("Paying", "minimums only".into(), None),
    ];
    out.insert(
        "money.debt_free_date".into(),
        match o
            .debt_free_date
            .as_deref()
            .and_then(|m| m.parse::<YearMonth>().ok())
        {
            Some(m) => MetricValue {
                value: json!(m.to_string()),
                display: m.first_day().format("%b %Y").to_string(),
                math: debt_math,
                as_of,
            },
            None => none(debt_math),
        },
    );
    Ok(out)
}

/// The figures behind the "over budget", "almost spent" and "low balance" insights, by the Budget page's and the
/// forecast's own definitions: a category is over when nothing is left in it (money carried over covers it, a loan
/// payment is its spending), and a transfer to one's own savings takes nothing from the cash there will be.
fn budget_metrics(
    store: &Store,
    instance_id: &str,
    l: &Ledger,
    today: NaiveDate,
    cur: &str,
    as_of: i64,
) -> ApiResult<BTreeMap<String, MetricValue>> {
    use emp_store::lifeapps::metrics::{MathLine, format_money};
    let fm = |d: Decimal| format_money(emp_finance::money::to_f64(d), cur);
    let line = |label: &str, value: String, source: &str| MathLine {
        label: label.to_owned(),
        value,
        source: Some(source.to_owned()),
    };
    let mut out = BTreeMap::new();
    let bm = budget_month(store, instance_id, l, YearMonth::of(today))?;
    // Without an amount assigned this month there is no budget to be over.
    let budgeted = bm.assigned_total > Decimal::ZERO;
    let days_left = bm.period.end.signed_duration_since(today).num_days() + 1;
    let ninety = Decimal::new(9, 1);
    let mut count = |id: &str, hit: &dyn Fn(&emp_finance::budget::CategoryMonth) -> bool| {
        let math: Vec<MathLine> = bm
            .categories
            .iter()
            .filter(|c| budgeted && hit(c))
            .map(|c| {
                let name = l.categories.iter().find(|x| x.id == c.category_id);
                line(
                    name.map_or("", |x| x.name.as_str()),
                    format!("{} of {}", fm(c.spent()), fm(c.assigned + c.rollover)),
                    "Budget",
                )
            })
            .collect();
        out.insert(
            id.to_owned(),
            MetricValue {
                value: json!(math.len()),
                display: math.len().to_string(),
                math,
                as_of,
            },
        );
    };
    count("money.cat_over_count", &|c| bm.is_over(c));
    count("money.cat_90pct_count", &|c| {
        let had = c.assigned + c.rollover;
        days_left >= 10 && had > Decimal::ZERO && !c.overspent() && c.spent() >= had * ninety
    });
    if let Some(plan) = scheduled(l, today, 30) {
        let start: Decimal = plan.accounts.iter().map(|a| a.balance).sum();
        let fc = emp_finance::forecast::cashflow(&emp_finance::forecast::ForecastInput {
            today,
            horizon_days: 30,
            accounts: &plan.accounts,
            spending_account: Some(&plan.spending),
            recurring: &plan.items,
            history: &[],
            categories: &l.categories,
            recurring_txn_ids: &HashSet::new(),
            band: false,
            seed: 0,
            simulations: 1,
        })
        .map_err(fin_err)?;
        let first = emp_finance::money::to_f64(start);
        let (low, day) = fc
            .balance
            .iter()
            .zip(&fc.t)
            .fold(
                (first, today),
                |low, (b, d)| if *b < low.0 { (*b, *d) } else { low },
            );
        out.insert(
            "money.forecast_min_balance_30d".into(),
            MetricValue {
                value: json!(low),
                display: format_money(low, cur),
                math: vec![
                    line("Cash today", fm(start), "Accounts"),
                    line(
                        "Lowest projected balance",
                        format!("{} on {}", format_money(low, cur), day.format("%b %-d")),
                        "Recurring items",
                    ),
                ],
                as_of,
            },
        );
    }
    Ok(out)
}

/// The life-app metric provider of the desktop app: Money HQ's headline metrics from [`money_metric_overrides`]
/// (Portfolio from the market caches, as `finance_overview`); every other app keeps the built-in functions.
struct FinanceMetrics;

impl emp_store::MetricProvider for FinanceMetrics {
    fn overrides(
        &self,
        store: &Store,
        data: &emp_store::lifeapps::metrics::MetricData,
    ) -> BTreeMap<String, MetricValue> {
        // Investments: its value-based metrics from `portfolio_summary`'s valuation (cached quotes, else cost), so
        // its insights say what the hub shows (crosslane 3c-B).
        if data.app_id == "portfolio" {
            let router = market_router(None);
            return super::lifeapp::portfolio_metric_overrides(
                store,
                &data.instance_id,
                router.as_deref(),
            )
            .unwrap_or_else(|e| {
                tracing::info!(
                    code = e.code.as_str(),
                    "portfolio metrics fell back to built-ins"
                );
                BTreeMap::new()
            });
        }
        if data.app_id != "money-hq" {
            return BTreeMap::new();
        }
        #[cfg(test)]
        {
            *OVERRIDES_RUN
                .lock()
                .entry(data.instance_id.clone())
                .or_default() += 1;
        }
        let from = data.today - chrono::Duration::days(31);
        let result = marks_now(store, None, &data.instance_id, Some(from))
            .and_then(|marks| money_metric_overrides(store, &data.instance_id, marks.as_ref()));
        match result {
            Ok(v) => v,
            Err(e) => {
                tracing::info!(
                    code = e.code.as_str(),
                    "finance metrics fell back to built-ins"
                );
                BTreeMap::new()
            }
        }
    }

    /// Names what [`Self::overrides`] reads, so a warm metrics pass (Money's insights, Home's after-paint warm-up)
    /// skips recomputing the overview (3c perf). Other apps get no overrides at all. Money without a linked
    /// Portfolio reads only its own ledger (today and its databases' revisions are in the engine's signature
    /// already; the ledger's revision also covers the base currency). A linked Portfolio's prices move without a
    /// database change, so then it stays `None`: asked on every pass, as before.
    fn cache_key(
        &self,
        store: &Store,
        data: &emp_store::lifeapps::metrics::MetricData,
    ) -> Option<String> {
        // Investments' prices move without a database change: asked on every pass.
        if data.app_id == "portfolio" {
            return None;
        }
        if data.app_id != "money-hq" {
            return Some(String::new());
        }
        if portfolio_instance_for(store, &data.instance_id)
            .ok()?
            .is_some()
        {
            return None;
        }
        let key = ledger_fingerprint(store, &data.instance_id).ok()?;
        Some(format!("ledger:{}", ledger_rev(&key)))
    }
}

/// Money overrides computed per instance (tests: a warm metrics pass must not recompute them).
#[cfg(test)]
static OVERRIDES_RUN: LazyLock<Mutex<HashMap<String, usize>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

static METRIC_PROVIDER: std::sync::Once = std::sync::Once::new();

/// Registers [`FinanceMetrics`] with the life-app engine (once per process) and remembers the app handle for the
/// market router. Called by the life-app commands before they compute metrics, and by `finance_overview`.
pub fn ensure_metric_provider(app: &AppHandle, store: &Store) {
    let _ = APP.set(app.clone());
    register_metric_provider(store);
}

/// Registers [`FinanceMetrics`] (once per process) without an app handle (no market router: Portfolio at cost).
pub fn register_metric_provider(store: &Store) {
    METRIC_PROVIDER.call_once(|| {
        store.lifeapps_set_metric_provider(Some(Arc::new(FinanceMetrics)));
    });
}

/// `finance_overview({ instanceId, month }) → { netWorth, netWorthDelta30d, toBeAssigned?, leftToSpend?, savingsRate3m,
/// efMonths, debtFreeDate?, budget, upcoming, uncategorized, asOf }`.
///
/// Local only: Portfolio is valued from the market caches ([`marks_now`]); missing prices are fetched in the
/// background for the next call.
#[tauri::command]
pub async fn finance_overview(app: AppHandle, req: MonthReq) -> ApiResult<FrameRead<Overview>> {
    validate::id("instanceId", &req.instance_id)?;
    let m = month("month", &req.month)?;
    blocking(move || {
        let state = app.state::<AppState>();
        let store = state.session()?;
        ensure_metric_provider(&app, &store);
        overview_read(&store, Some(&state), &req.instance_id, m)
    })
    .await
}

/// [`finance_overview`] over `store`: from the stored first-frame view while the ledger is not built yet and nothing
/// it was computed from has changed, else computed (and stored for the next start).
fn overview_read(
    store: &Store,
    state: Option<&AppState>,
    instance_id: &str,
    m: YearMonth,
) -> ApiResult<FrameRead<Overview>> {
    // Only this month's overview is stored: it is the one a Money visit opens on (Home primes it). Another month the
    // user browses to is computed, and neither read nor written here, so it never replaces this month's view.
    let today = local_today(store);
    let current = m == YearMonth::of(today);
    // Beside the ledger, the overview reads the budget configuration
    // (method, month start) and whether an Investments in another currency is left out.
    let inputs = json!({
        "month": m.to_string(),
        "budget": budget_config(store, instance_id),
        "leftOut": investments_left_out(store, instance_id)?,
    });
    if current && let Some(v) = frame_view(store, instance_id, FRAME_OVERVIEW, &inputs) {
        return Ok(FrameRead::Stored(v));
    }
    let rev = frame_rev(store, instance_id).filter(|_| current);
    // 30 days of history for the 30-day delta.
    let from = today - chrono::Duration::days(31);
    let marks = marks_now(store, state, instance_id, Some(from))?;
    let ov = overview(store, instance_id, m, marks.as_ref())?;
    if let (Some(rev), None) = (rev, &marks) {
        keep_frame_view(store, instance_id, FRAME_OVERVIEW, &rev, inputs, &ov);
    }
    Ok(FrameRead::Computed(ov))
}

// ───────────────────────────────────────────────────────────────────────────── Home glance (3c perf M2)

/// kv namespace of the Home glance snapshots (key: instance id).
pub const GLANCE_NS: &str = "fin.glance";
/// Bills due within this many days are the glance's alert.
const GLANCE_BILL_DAYS: i64 = 3;
/// Bills kept in the snapshot (the next due dates within this many days).
const GLANCE_BILLS_AHEAD: i64 = 35;

/// `finance_glance` request. `fresh` builds (or reuses) the ledger instead of answering from the stored snapshot.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GlanceReq {
    instance_id: String,
    #[serde(default)]
    fresh: bool,
}

/// The glance's one alert.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GlanceAlert {
    /// `over` (a spending category over budget this month) or `bill` (due within 3 days).
    kind: &'static str,
    /// Category or bill name.
    name: String,
    /// How much over budget, or the bill's amount (a positive decimal).
    amount: String,
    /// The bill's due date.
    #[serde(skip_serializing_if = "Option::is_none")]
    due: Option<String>,
}

/// An upcoming bill in the snapshot.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
struct GlanceBill {
    name: String,
    due: String,
    amount: String,
}

/// What Home's Money line is made of, stored per instance after each computation so Home's first render reads it
/// without building the ledger (20k transactions: ~300 ms cold).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GlanceSnapshot {
    /// [`FRAME_BUILD`] of the build that computed it (empty in snapshots from before it was recorded): another
    /// build's snapshot still answers Home's first render, marked stale so Home asks again with `fresh`.
    #[serde(default)]
    build: String,
    /// [`Ledger::rev`] the figures came from.
    rev: String,
    /// The day (Settings time zone) they were computed on.
    day: String,
    /// Its month (`YYYY-MM`): the budget figures belong to it.
    month: String,
    currency: String,
    /// What is left this month as Budget's hero counts it: left to spend (50/30/20, pay yourself first, track
    /// only) or assigned minus spent in spending envelopes (zero-based, envelopes); `None` without a budget (nothing
    /// to spend and nothing assigned this month).
    left: Option<String>,
    /// What went out against that budget (`left + spent` is the budget itself); without a budget, what went out this
    /// month, `None` when nothing did.
    #[serde(default)]
    spent: Option<String>,
    /// The month's outflow without a category, when there is any ([`BudgetMonth::uncategorized_out`]).
    #[serde(default)]
    uncategorized_out: Option<String>,
    /// The spending category most over budget this month: name and how much over.
    over: Option<(String, String)>,
    /// Bills (not income) with their next due date within [`GLANCE_BILLS_AHEAD`] days.
    bills: Vec<GlanceBill>,
    to_review: usize,
    /// `review` (rows not marked Reviewed) or `categorise` (rows without a category, when there is no Reviewed
    /// column).
    review_kind: String,
    /// When the newest imported row was created (unix ms).
    last_import_at: Option<i64>,
}

/// `finance_glance` result: Money's one line on Home.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GlanceDto {
    currency: String,
    /// `YYYY-MM` the budget figures belong to.
    month: String,
    /// What is left this month as Budget's hero counts it ([`GlanceSnapshot::left`]; negative: over); `None`
    /// without a budget.
    #[serde(skip_serializing_if = "Option::is_none")]
    left: Option<String>,
    /// What went out against the budget this month (`left + spent` is the budget): Home's bar. Without a budget
    /// (`left` absent) the month's spending; absent when nothing went out.
    #[serde(skip_serializing_if = "Option::is_none")]
    spent: Option<String>,
    /// The month's outflow without a category, already taken off `left`; absent when zero.
    #[serde(skip_serializing_if = "Option::is_none")]
    uncategorized_out: Option<String>,
    to_review: usize,
    review_kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    last_import_at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    alert: Option<GlanceAlert>,
    /// Answered from a snapshot older than the data (or another day): ask again with `fresh`.
    stale: bool,
}

/// Home's "left" for a budget month: the figure Budget's hero and Overview show (fix round 2C, MO-15), or `None` when
/// this month has no budget to measure yet (Home then suggests the first steps). `assigned` and `spent` cover the
/// spending envelopes only (no income or savings groups).
///
/// - 50/30/20, pay yourself first and track only: [`BudgetMonth::left_to_spend`], which there is once the month has
///   income or amounts assigned to spending. Without either there is nothing to be over: Home, Overview, Budget and
///   the phone all say what was spent.
/// - Envelopes and zero-based: assigned minus spent, what went out without a category included, once something is
///   assigned this month.
fn glance_left(bm: &BudgetMonth, assigned: Decimal, spent: Decimal) -> Option<Decimal> {
    bm.left_to_spend
        .or_else(|| (assigned > Decimal::ZERO).then(|| assigned - spent - bm.uncategorized_out))
}

/// What went out against the budget [`glance_left`] measures: with it, `left + spent` is the month's budget. Without
/// a budget, all of the month's spending, or `None` when nothing went out.
fn glance_spent(bm: &BudgetMonth, spent: Decimal, budgeted: bool) -> Option<Decimal> {
    match bm.left_spent {
        Some(x) if budgeted => Some(x),
        _ => Some(spent + bm.uncategorized_out).filter(|x| budgeted || *x > Decimal::ZERO),
    }
}

/// The glance figures of a loaded ledger on `today` (the same definitions as Home's old client-side glance and the
/// Overview: spending envelopes exclude income and savings groups).
fn glance_snapshot(
    store: &Store,
    instance_id: &str,
    l: &Ledger,
    today: NaiveDate,
) -> ApiResult<GlanceSnapshot> {
    let m = YearMonth::of(today);
    let bm = budget_month(store, instance_id, l, m)?;
    let cats: HashMap<&str, &Category> = l.categories.iter().map(|c| (c.id.as_str(), c)).collect();
    let (mut assigned, mut spent) = (Decimal::ZERO, Decimal::ZERO);
    let mut over: Option<(&str, Decimal)> = None;
    for c in &bm.categories {
        let Some(cat) = cats.get(c.category_id.as_str()) else {
            continue;
        };
        if cat.is_income || cat.is_saving {
            continue;
        }
        assigned += c.assigned;
        spent -= c.activity;
        if bm.is_over(c) && over.is_none_or(|(_, a)| c.available < a) {
            over = Some((cat.name.as_str(), c.available));
        }
    }
    let mut bills = Vec::new();
    if let Some(d) = l.dbs.get("recurring") {
        let am = d.col_id("rec.amount", &["Amount"]);
        let kind = d.col("rec.kind", &["Kind", "Type"]);
        for r in d.rows.iter() {
            // Money coming in or moving to one's own account is no bill.
            if matches!(recurring_kind(r, kind).as_str(), "income" | "transfer") {
                continue;
            }
            let Some(due) = recurring_next(d, r) else {
                continue;
            };
            if due < today || due > today + chrono::Duration::days(GLANCE_BILLS_AHEAD) {
                continue;
            }
            let a = amount(am.as_ref().and_then(|c| r.values.get(c))).unwrap_or_default();
            bills.push(GlanceBill {
                name: d.title(r),
                due: due.to_string(),
                amount: s(a.abs()),
            });
        }
        bills.sort_by(|a, b| a.due.cmp(&b.due).then_with(|| a.name.cmp(&b.name)));
    }
    let (mut to_review, mut review_kind, mut last_import_at) = (0, "categorise", None);
    if let Some(d) = l.dbs.get("transactions") {
        if let Some(rc) = d.col_id("txn.reviewed", &["Reviewed"]) {
            review_kind = "review";
            to_review = d.rows.iter().filter(|r| !check(r.values.get(&rc))).count();
        } else {
            to_review = l
                .txns
                .iter()
                .filter(|t| t.category_id.is_none() && !t.is_transfer() && t.counts())
                .count();
        }
        let source = d.col("txn.source", &["Source"]);
        last_import_at = d
            .rows
            .iter()
            .filter(|r| option_key(r, source, TXN_SOURCES).as_deref() == Some("import"))
            .map(|r| r.created_at)
            .max();
    }
    let left = glance_left(&bm, assigned, spent);
    Ok(GlanceSnapshot {
        build: FRAME_BUILD.clone(),
        rev: l.rev.clone(),
        day: today.to_string(),
        month: m.to_string(),
        currency: l.currency.clone(),
        spent: glance_spent(&bm, spent, left.is_some()).map(s),
        left: left.map(s),
        uncategorized_out: (!bm.uncategorized_out.is_zero()).then(|| s(bm.uncategorized_out)),
        // "Over budget" needs a budget: with nothing assigned this month Home suggests setting one instead, and no
        // category is called over (walk-enc#7).
        over: over
            .filter(|_| assigned > Decimal::ZERO)
            .map(|(n, a)| (n.to_owned(), s(-a))),
        bills,
        to_review,
        review_kind: review_kind.to_owned(),
        last_import_at,
    })
}

/// The glance a snapshot gives on `today`: the budget figures only for their own month, the bill alert from the
/// stored due dates. `stale` when `rev` (the current ledger fingerprint) or the day moved on, or another build of the
/// app computed it.
fn glance_of(snap: &GlanceSnapshot, today: NaiveDate, rev: &str) -> GlanceDto {
    let month = YearMonth::of(today).to_string();
    let same_month = snap.month == month;
    let day = today.to_string();
    let until = (today + chrono::Duration::days(GLANCE_BILL_DAYS)).to_string();
    // Without a budget this month (`left` is None) nothing is over it, whatever an older snapshot recorded.
    let over = snap
        .over
        .as_ref()
        .filter(|_| same_month && snap.left.is_some())
        .map(|(n, a)| GlanceAlert {
            kind: "over",
            name: n.clone(),
            amount: a.clone(),
            due: None,
        });
    let alert = over.or_else(|| {
        snap.bills
            .iter()
            .find(|b| b.due >= day && b.due <= until)
            .map(|b| GlanceAlert {
                kind: "bill",
                name: b.name.clone(),
                amount: b.amount.clone(),
                due: Some(b.due.clone()),
            })
    });
    GlanceDto {
        currency: snap.currency.clone(),
        month,
        left: snap.left.clone().filter(|_| same_month),
        spent: snap.spent.clone().filter(|_| same_month),
        uncategorized_out: snap.uncategorized_out.clone().filter(|_| same_month),
        to_review: snap.to_review,
        review_kind: snap.review_kind.clone(),
        last_import_at: snap.last_import_at,
        alert,
        stale: snap.rev != rev || snap.day != day || snap.build != *FRAME_BUILD,
    }
}

/// Money's one line on Home ([`finance_glance`]). From the cached ledger when there is one; otherwise, unless
/// `fresh`, from the stored snapshot (no rows are read: Home's first render never builds a cold ledger); otherwise
/// the ledger is built. Every computation refreshes the snapshot.
pub fn glance(store: &Store, instance_id: &str, fresh: bool) -> ApiResult<GlanceDto> {
    let today = local_today(store);
    let key = ledger_fingerprint(store, instance_id)?;
    let rev = ledger_rev(&key);
    let stored: Option<GlanceSnapshot> = store
        .kv_get_any(GLANCE_NS, instance_id)
        .ok()
        .flatten()
        .and_then(|v| serde_json::from_value(v).ok());
    let cached = cached_ledger(instance_id, &key);
    if cached.is_none()
        && !fresh
        && let Some(snap) = &stored
    {
        // Home's first render reads the snapshot; the cold ledger build starts now, beside it, so a Money screen
        // opened right after Home finds the ledger built (3d M1) even when its stored first-frame views are out of
        // date (a new day, data changed since the last session).
        prebuild_ledger(store, instance_id);
        return Ok(glance_of(snap, today, &rev));
    }
    let l = match cached {
        Some(l) => l,
        None => Ledger::load(store, instance_id)?,
    };
    let snap = glance_snapshot(store, instance_id, &l, today)?;
    if stored.as_ref() != Some(&snap)
        && let Ok(v) = serde_json::to_value(&snap)
        && let Err(e) = store.kv_set_any(GLANCE_NS, instance_id, v, None)
    {
        tracing::debug!(code = e.code(), "glance snapshot not stored");
    }
    Ok(glance_of(&snap, today, &snap.rev))
}

/// `finance_glance({ instanceId, fresh? }) → { currency, month, left?, toReview, reviewKind, lastImportAt?, alert?,
/// stale }`: Money's one line on Home, without building a cold ledger on Home's first render (see [`glance`]). Home
/// asks again with `fresh: true` after its first paint when the answer was `stale`, which also warms the ledger
/// for the Money screens.
#[tauri::command]
pub async fn finance_glance(app: AppHandle, req: GlanceReq) -> ApiResult<GlanceDto> {
    validate::id("instanceId", &req.instance_id)?;
    blocking(move || {
        let store = app.state::<AppState>().session()?;
        glance(&store, &req.instance_id, req.fresh)
    })
    .await
}

/// Instances whose ledger [`prebuild_ledger`] is building.
static PREBUILDING: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(|| Mutex::new(HashSet::new()));

/// Builds the ledger of `instance_id` on a background thread (at most one per instance; a screen that asks meanwhile
/// waits for that build instead of starting its own: [`Ledger::load`] is single flight). Best effort.
fn prebuild_ledger(store: &Store, instance_id: &str) {
    // Unit tests check the snapshot path on its own (no thread racing their assertions on the ledger cache).
    if cfg!(test) || !PREBUILDING.lock().insert(instance_id.to_owned()) {
        return;
    }
    // Read on the caller's thread, before the build reads anything: a lock while it runs ends this epoch, and
    // nothing it built is cached afterwards (K1).
    let epoch = cache_epoch();
    let (store, id) = (store.clone(), instance_id.to_owned());
    let spawned = std::thread::Builder::new()
        .name("money-prebuild".into())
        .spawn(move || {
            let t = Instant::now();
            match Ledger::load_since(&store, &id, epoch) {
                Ok(l) => {
                    let _ = ledger_view_cached(&id, &l, local_today(&store));
                    tracing::info!(
                        ms = u64::try_from(t.elapsed().as_millis()).unwrap_or(u64::MAX),
                        "money ledger prebuilt"
                    );
                }
                Err(e) => tracing::debug!(code = e.code.as_str(), "money ledger not prebuilt"),
            }
            PREBUILDING.lock().remove(&id);
        });
    if spawned.is_err() {
        PREBUILDING.lock().remove(instance_id);
    }
}

/// Builds the ledger (and its view for today) of every Money HQ instance that has none cached, so the Money screens
/// open warm. Called once the first screen after a start or an unlock has its data and painted (`app_settled`,
/// 1.0 brief §5 and 3c perf M2: Home's first render never builds it, and the ledger is ready a few hundred
/// milliseconds after Home rather than when Money is first opened). A Money screen opened meanwhile waits for this
/// build instead of starting its own (single flight). Best effort.
pub fn prewarm(store: &Store) {
    let Ok(workspaces) = store.workspace_list() else {
        return;
    };
    for ws in workspaces {
        let Ok(instances) = store.lifeapp_instances(&ws.id) else {
            continue;
        };
        for inst in instances
            .iter()
            .filter(|i| !i.detached && i.app_id == "money-hq")
        {
            let t = Instant::now();
            match Ledger::load(store, &inst.id) {
                Ok(l) => {
                    let _ = ledger_view_cached(&inst.id, &l, local_today(store));
                    tracing::info!(
                        ms = u64::try_from(t.elapsed().as_millis()).unwrap_or(u64::MAX),
                        "money ledger warmed"
                    );
                }
                Err(e) => tracing::debug!(code = e.code.as_str(), "money ledger not warmed"),
            }
        }
    }
}

/// How long data commands must have been quiet before Money's insights are warmed: longer than the post-unlock jobs'
/// wait, so a Money screen opened meanwhile asks for its own after its first frame and the warm-up then finds them
/// cached instead of running beside that screen's first reads.
const INSIGHTS_QUIET: Duration = Duration::from_millis(1500);
/// The longest the warm-up waits for that quiet spell after the first screen settled.
const INSIGHTS_QUIET_MAX: Duration = Duration::from_secs(15);

/// [`prewarm_insights`] once data commands have been quiet for [`INSIGHTS_QUIET`] (at most [`INSIGHTS_QUIET_MAX`]
/// after it is called): low priority, never beside a screen's first reads. Called by `app_settled` last.
pub async fn prewarm_insights_when_quiet(app: AppHandle) {
    let deadline = Instant::now() + INSIGHTS_QUIET_MAX;
    loop {
        let quiet = app.state::<AppState>().activity.last_activity().elapsed();
        if quiet >= INSIGHTS_QUIET || Instant::now() >= deadline {
            break;
        }
        // Until the quiet spell could be over (a command meanwhile pushes it further), not on a fixed tick.
        tokio::time::sleep((INSIGHTS_QUIET - quiet).max(Duration::from_millis(50))).await;
    }
    let _ = tauri::async_runtime::spawn_blocking(move || prewarm_insights(&app)).await;
}

/// Computes Money's insights for every Money HQ instance, so the life-app metric cache (and the metric data behind it)
/// is warm when Money's Overview asks for them (3d M2: a cold pass takes 250–470 ms of CPU at 20k transactions and
/// used to run beside the Overview's first reads). Nothing is computed twice (the engine's cache is keyed by the data
/// it read). Best effort; nothing is announced (`insight:new` belongs to the screens that show them).
pub fn prewarm_insights(app: &AppHandle) {
    // Read before anything is computed: when a lock happens while this runs, what it put in the lifeapps cache is
    // dropped again at the end (K1: decrypted figures never outlive a lock).
    let epoch = cache_epoch();
    let Ok(store) = app.state::<AppState>().session_quiet() else {
        return;
    };
    prewarm_insights_of(&store, app, epoch);
    if !epoch_current(epoch) {
        store.lifeapps_drop_cache();
    }
}

/// The body of [`prewarm_insights`].
fn prewarm_insights_of(store: &Store, app: &AppHandle, epoch: u64) {
    // The same provider as the commands: Money's figures from its ledger (the engine's cache key includes it).
    ensure_metric_provider(app, store);
    let Ok(workspaces) = store.workspace_list() else {
        return;
    };
    for ws in workspaces {
        let Ok(instances) = store.lifeapp_instances(&ws.id) else {
            continue;
        };
        for inst in instances
            .iter()
            .filter(|i| !i.detached && i.app_id == "money-hq")
        {
            if !epoch_current(epoch) {
                return;
            }
            let t = Instant::now();
            match crate::jobs::catch_panics(|| store.lifeapp_insights(Some(&inst.id))) {
                Ok(Ok(list)) => tracing::info!(
                    ms = u64::try_from(t.elapsed().as_millis()).unwrap_or(u64::MAX),
                    insights = list.len(),
                    "money insights warmed"
                ),
                Ok(Err(e)) => tracing::debug!(code = e.code(), "money insights not warmed"),
                Err(_) => tracing::debug!("money insights warm-up panicked"),
            }
        }
    }
}

/// `finance_networth_series` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SeriesReq {
    instance_id: String,
    range: String,
}

/// `finance_networth_series({ instanceId, range: '6m'|'1y'|'3y'|'5y'|'all' }) → { t, assets, liabilities, net,
/// currency }`: stored monthly snapshots, back-filled from transactions where missing.
#[tauri::command]
pub async fn finance_networth_series(
    app: AppHandle,
    req: SeriesReq,
) -> ApiResult<FrameRead<emp_finance::networth::NetWorthSeries>> {
    validate::id("instanceId", &req.instance_id)?;
    let months: Option<i32> = match req.range.as_str() {
        "6m" => Some(6),
        "1y" => Some(12),
        "3y" => Some(36),
        "5y" => Some(60),
        "all" => None,
        _ => return Err(ApiError::invalid("range", "must be 6m, 1y, 3y, 5y or all")),
    };
    blocking(move || {
        let state = app.state::<AppState>();
        let store = state.session()?;
        networth_read(&store, Some(&state), &req.instance_id, &req.range, months)
    })
    .await
}

/// [`finance_networth_series`] over `store`, from the stored first-frame view like [`overview_read`].
fn networth_read(
    store: &Store,
    state: Option<&AppState>,
    instance_id: &str,
    range: &str,
    months: Option<i32>,
) -> ApiResult<FrameRead<emp_finance::networth::NetWorthSeries>> {
    let inputs = json!({ "range": range });
    let kind = format!("{FRAME_NETWORTH}.{range}");
    if let Some(v) = frame_view(store, instance_id, &kind, &inputs) {
        return Ok(FrameRead::Stored(v));
    }
    let rev = frame_rev(store, instance_id);
    let today = local_today(store);
    // `all` reaches back to Portfolio's first transaction (`portfolio_marks_cached` clamps to it).
    let from = match months {
        Some(n) => YearMonth::of(today).plus_months(-n).first_day(),
        None => NaiveDate::MIN,
    };
    let marks = marks_now(store, state, instance_id, Some(from))?;
    let series = networth_series(store, instance_id, months, marks.as_ref())?;
    if let (Some(rev), None) = (rev, &marks) {
        keep_frame_view(store, instance_id, &kind, &rev, inputs, &series);
    }
    Ok(FrameRead::Computed(series))
}

/// The month a Net worth snapshot row records: its title (`YYYY-MM`), else its Date column.
fn snapshot_month(d: &InstanceDb, r: &RowDto, date_col: &Option<String>) -> Option<YearMonth> {
    d.title(r)
        .trim()
        .parse::<YearMonth>()
        .ok()
        .or_else(|| date(date_col.as_ref().and_then(|c| r.values.get(c))).map(YearMonth::of))
}

/// Computes `finance_networth_series` (pure over the store): one [`emp_finance::networth::point`] per month — month
/// ends, the current month as of today, so the last point is exactly the overview's net worth — from the first
/// ledger or Portfolio transaction (before the ledger's first transaction accounts sit at their opening balance).
/// Snapshot rows the user entered (any source but *Automatic*; month from the title `YYYY-MM`, else the Date column)
/// override past months; automatic rows are a record of the same computation and never override it, and the
/// current month is always live. The browser mock's `finance_networth_series` follows the same rules.
pub fn networth_series(
    store: &Store,
    instance_id: &str,
    months: Option<i32>,
    marks: Option<&PortfolioMarks>,
) -> ApiResult<emp_finance::networth::NetWorthSeries> {
    let l = Ledger::load(store, instance_id)?;
    let today = local_today(store);
    let base = Currency::new(&l.currency).map_err(fin_err)?;
    let to = YearMonth::of(today);
    let earliest = l
        .txns
        .iter()
        .map(|t| t.date)
        .chain(marks.and_then(PortfolioMarks::first_date))
        .min()
        .map_or(to, YearMonth::of);
    let from = match months {
        Some(n) => to.plus_months(-(n - 1)),
        None => earliest,
    };
    let mut snaps: BTreeMap<YearMonth, emp_finance::networth::Snapshot> = BTreeMap::new();
    for s in emp_finance::networth::backfill_from_transactions(
        &l.accounts,
        &l.txns,
        from.max(earliest).min(to),
        to,
        today,
        &base,
        &emp_finance::fx::FxRates::new(),
        &|d| marks.map(|k| k.value_at(d)),
    ) {
        snaps.insert(s.month, s);
    }
    if let Some(d) = l.dbs.get("networth") {
        let a = d.keyed_id("assets", &["Assets"]);
        let li = d.keyed_id("liabilities", &["Liabilities"]);
        let source = d.keyed("source", &["Source"]);
        let dcol = d.keyed_id("date", &["Date"]);
        for r in d.rows.iter() {
            let Some(m) = snapshot_month(d, r, &dcol) else {
                continue;
            };
            if m < from || m >= to {
                continue;
            }
            let automatic = d
                .option_name(r, source)
                .is_some_and(|n| matches!(norm(&n).as_str(), "automatic" | "auto"));
            if automatic {
                continue;
            }
            let assets = amount(a.as_ref().and_then(|c| r.values.get(c))).unwrap_or_default();
            let liabilities = amount(li.as_ref().and_then(|c| r.values.get(c)))
                .unwrap_or_default()
                .abs();
            snaps.insert(
                m,
                emp_finance::networth::Snapshot {
                    month: m,
                    as_of: m.last_day(),
                    assets,
                    liabilities,
                    net_worth: assets - liabilities,
                    currency: base.clone(),
                    missing_rates: Vec::new(),
                    source: "snapshot".into(),
                },
            );
        }
    }
    let list: Vec<_> = snaps.into_values().collect();
    Ok(emp_finance::networth::series(&list, &base))
}

// ───────────────────────────────────────────────────────────────────────────── automatic net-worth snapshots

/// The automatic monthly net-worth snapshot (§15.5, §16.2 "Net worth snapshots"): for every Money HQ instance, the
/// first time this runs in a month it adds a row (source *Automatic*) for each month from the latest snapshot row
/// (exclusive) to the current month, valued with [`emp_finance::networth::point`] like the live series (the current
/// month as of today, Portfolio from the market caches). While Portfolio's holdings have no cached price yet the
/// run is deferred (prices are fetched meanwhile) for the first [`SNAPSHOT_PRICE_WAIT_DAYS`] days of the month, so
/// the row records market values; after that, or without market access, holdings without a price are recorded at
/// cost. Returns the ids of the databases that got rows. Runs at unlock and from the background ticker.
pub fn auto_networth_snapshots(store: &Store) -> ApiResult<Vec<String>> {
    let today = local_today(store);
    let this_month = YearMonth::of(today).to_string();
    let mut written = Vec::new();
    for ws in store.workspace_list()? {
        for inst in store.lifeapp_instances(&ws.id)? {
            if inst.detached || inst.app_id != "money-hq" {
                continue;
            }
            let done = store
                .kv_get_any(NETWORTH_NS, &inst.id)?
                .is_some_and(|v| v.as_str() == Some(this_month.as_str()));
            if done {
                continue;
            }
            match networth_snapshot_rows(store, &inst.id, today) {
                Ok(SnapshotRun::Wrote(db)) => written.push(db),
                Ok(SnapshotRun::Nothing) => {}
                Ok(SnapshotRun::Deferred) => continue,
                Err(e) => {
                    tracing::info!(code = e.code.as_str(), "net-worth snapshot skipped");
                    continue;
                }
            }
            store.kv_set_any(NETWORTH_NS, &inst.id, json!(this_month), None)?;
        }
    }
    Ok(written)
}

/// Days into a month the automatic snapshot waits for Portfolio prices before recording holdings at cost.
pub const SNAPSHOT_PRICE_WAIT_DAYS: u32 = 7;

/// Outcome of [`networth_snapshot_rows`].
#[derive(Debug, PartialEq, Eq)]
enum SnapshotRun {
    /// Rows were added to this database.
    Wrote(String),
    /// Nothing to write this month.
    Nothing,
    /// Waiting for market prices; try again on the next run.
    Deferred,
}

/// Writes the missing snapshot rows of one instance.
fn networth_snapshot_rows(
    store: &Store,
    instance_id: &str,
    today: NaiveDate,
) -> ApiResult<SnapshotRun> {
    let l = Ledger::load(store, instance_id)?;
    let Some(d) = l.dbs.get("networth") else {
        return Ok(SnapshotRun::Nothing);
    };
    if l.accounts.is_empty() {
        return Ok(SnapshotRun::Nothing);
    }
    let dcol = d.keyed_id("date", &["Date"]);
    let existing: Vec<YearMonth> = d
        .rows
        .iter()
        .filter_map(|r| snapshot_month(d, r, &dcol))
        .collect();
    let mut months = emp_finance::networth::missing_months(&existing, today);
    if months.len() > MAX_AUTO_SNAPSHOT_MONTHS {
        months.drain(..months.len() - MAX_AUTO_SNAPSHOT_MONTHS);
    }
    let (Some(&first), Some(&last)) = (months.first(), months.last()) else {
        return Ok(SnapshotRun::Nothing);
    };
    let (Some(acol), Some(lcol)) = (
        d.keyed_id("assets", &["Assets"]),
        d.keyed_id("liabilities", &["Liabilities"]),
    ) else {
        return Err(ApiError::invalid(
            "instanceId",
            "the Net worth database is missing columns",
        ));
    };
    let source = d.keyed("source", &["Source"]).and_then(|p| {
        p.select_options()
            .into_iter()
            .find(|o| matches!(norm(&o.name).as_str(), "automatic" | "auto"))
            .map(|o| (p.id.clone(), o.id))
    });
    let base = Currency::new(&l.currency).map_err(fin_err)?;
    let money = |v: Decimal| CellValue::Money {
        v: Some(v.round_dp(2).normalize().to_string()),
        cur: l.currency.clone(),
    };
    // Portfolio from the market caches, like the live series (which recomputes and never reads these rows back).
    let router = market_router(None);
    let cached = portfolio_marks_cached(
        store,
        router.as_deref(),
        instance_id,
        today,
        Some(first.first_day()),
    )?;
    let marks = match cached {
        Some((marks, need)) => {
            let priced = need.priced_today();
            if let Some(r) = router {
                refresh_marks(r, need);
                if !priced && today.day() <= SNAPSHOT_PRICE_WAIT_DAYS {
                    return Ok(SnapshotRun::Deferred);
                }
            }
            Some(marks)
        }
        None => None,
    };
    let rows: Vec<BTreeMap<String, CellValue>> = emp_finance::networth::backfill_from_transactions(
        &l.accounts,
        &l.txns,
        first,
        last,
        today,
        &base,
        &emp_finance::fx::FxRates::new(),
        &|d| marks.as_ref().map(|k| k.value_at(d)),
    )
    .into_iter()
    .filter(|s| months.contains(&s.month))
    .map(|s| {
        let mut values = BTreeMap::new();
        values.insert(
            d.title_id().to_owned(),
            CellValue::text(&s.month.to_string()),
        );
        values.insert(acol.clone(), money(s.assets));
        values.insert(lcol.clone(), money(s.liabilities));
        if let Some((col, opt)) = &source {
            values.insert(
                col.clone(),
                CellValue::Select {
                    v: Some(opt.clone()),
                },
            );
        }
        values
    })
    .collect();
    if rows.is_empty() {
        return Ok(SnapshotRun::Nothing);
    }
    store.db_rows_insert_bulk(d.id(), rows, None)?;
    Ok(SnapshotRun::Wrote(d.id().to_owned()))
}

/// `finance_spending_breakdown` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BreakdownReq {
    instance_id: String,
    from: String,
    to: String,
    by: emp_finance::metrics::BreakdownBy,
}

/// One breakdown row.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BreakdownDto {
    key: String,
    label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    color: Option<String>,
    amount: String,
    pct: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    delta_pct: Option<f64>,
}

/// `finance_spending_breakdown({ instanceId, from, to, by }) → { key, label, color?, amount, pct, deltaPct? }[]`.
#[tauri::command]
pub async fn finance_spending_breakdown(
    app: AppHandle,
    req: BreakdownReq,
) -> ApiResult<Vec<BreakdownDto>> {
    validate::id("instanceId", &req.instance_id)?;
    let from = validate::ymd("from", &req.from)?;
    let to = validate::ymd("to", &req.to)?;
    if to < from || (to - from).num_days() > 3_700 {
        return Err(ApiError::invalid("to", "invalid date range"));
    }
    blocking(move || {
        let store = app.state::<AppState>().session()?;
        let l = Ledger::load(&store, &req.instance_id)?;
        let accounts: HashMap<&str, &str> = l
            .accounts
            .iter()
            .map(|a| (a.id.as_str(), a.name.as_str()))
            .collect();
        Ok(
            emp_finance::metrics::spending_breakdown(&l.txns, &l.categories, req.by, from, to)
                .into_iter()
                .map(|r| BreakdownDto {
                    color: l.colors.get(&r.key).cloned(),
                    label: match req.by {
                        emp_finance::metrics::BreakdownBy::Account => accounts
                            .get(r.key.as_str())
                            .map_or(r.label.clone(), |n| (*n).to_owned()),
                        _ => r.label,
                    },
                    key: r.key,
                    amount: s(r.amount),
                    pct: r.pct,
                    delta_pct: r.delta_pct,
                })
                .collect(),
        )
    })
    .await
}

/// `finance_cashflow_sankey({ instanceId, month }) → { nodes, links }` (income → groups → categories).
#[tauri::command]
pub async fn finance_cashflow_sankey(
    app: AppHandle,
    req: MonthReq,
) -> ApiResult<emp_finance::metrics::Sankey> {
    validate::id("instanceId", &req.instance_id)?;
    let m = month("month", &req.month)?;
    blocking(move || {
        let store = app.state::<AppState>().session()?;
        let l = Ledger::load(&store, &req.instance_id)?;
        let p = budget_period(m, budget_config(&store, &req.instance_id).month_start_day);
        Ok(emp_finance::metrics::cashflow_sankey(
            &l.txns,
            &l.categories,
            p.start,
            p.end,
        ))
    })
    .await
}

// ───────────────────────────────────────────────────────────────────────────── budget

/// One `finance_budget_month` category.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BudgetCategoryDto {
    category_id: String,
    assigned: String,
    activity: String,
    available: String,
    rollover: String,
}

/// `finance_budget_month` result.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BudgetMonthDto {
    categories: Vec<BudgetCategoryDto>,
    to_be_assigned: String,
    currency: String,
    /// The budget method (`fifty_thirty_twenty`, `zero_based`, `pay_yourself_first`, `envelopes`, `track_only`).
    #[serde(skip_serializing_if = "Option::is_none")]
    method: Option<BudgetMethod>,
    /// Income the month budgets with.
    #[serde(skip_serializing_if = "Option::is_none")]
    income: Option<String>,
    /// Left to spend (`leftBudget − leftSpent`; methods without To be assigned).
    #[serde(skip_serializing_if = "Option::is_none")]
    left_to_spend: Option<String>,
    /// What the method allows for spending this month (see `BudgetMonth::left_budget`).
    #[serde(skip_serializing_if = "Option::is_none")]
    left_budget: Option<String>,
    /// Spending counted against it (see `BudgetMonth::left_spent`).
    #[serde(skip_serializing_if = "Option::is_none")]
    left_spent: Option<String>,
    /// The month's outflow without a category; `left_spent` includes it.
    uncategorized_out: String,
    /// The savings share of income (pay yourself first), 0–1.
    #[serde(skip_serializing_if = "Option::is_none")]
    savings_share: Option<f64>,
    /// Totals of the budget's spending lines (every category outside the income groups), summed here in decimals
    /// so the screen only formats them (3c perf P2-13).
    #[serde(skip_serializing_if = "Option::is_none")]
    totals: Option<BudgetTotalsDto>,
    /// The same per category group, in category order.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    groups: Vec<BudgetGroupDto>,
}

/// [`BudgetMonthDto::totals`].
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BudgetTotalsDto {
    assigned: String,
    /// Net spent (−activity).
    spent: String,
    available: String,
}

/// One group of [`BudgetMonthDto::groups`].
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BudgetGroupDto {
    group: String,
    assigned: String,
    activity: String,
    available: String,
}

/// [`BudgetMonthDto::totals`] and [`BudgetMonthDto::groups`]: every non-income category of the ledger (a category
/// without a line this month counts zero), grouped in category order.
fn budget_totals(l: &Ledger, bm: &BudgetMonth) -> (BudgetTotalsDto, Vec<BudgetGroupDto>) {
    let lines: HashMap<&str, &emp_finance::budget::CategoryMonth> = bm
        .categories
        .iter()
        .map(|c| (c.category_id.as_str(), c))
        .collect();
    let mut groups: Vec<(String, [Decimal; 3])> = Vec::new();
    let mut total = [Decimal::ZERO; 3];
    for c in l.categories.iter().filter(|c| !c.is_income) {
        let (a, act, av) = lines
            .get(c.id.as_str())
            .map_or((Decimal::ZERO, Decimal::ZERO, Decimal::ZERO), |b| {
                (b.assigned, b.activity, b.available)
            });
        let i = match groups.iter().position(|(g, _)| *g == c.group) {
            Some(i) => i,
            None => {
                groups.push((c.group.clone(), [Decimal::ZERO; 3]));
                groups.len() - 1
            }
        };
        let g = &mut groups[i].1;
        g[0] += a;
        g[1] += act;
        g[2] += av;
        total[0] += a;
        total[1] -= act;
        total[2] += av;
    }
    (
        BudgetTotalsDto {
            assigned: s(total[0]),
            spent: s(total[1]),
            available: s(total[2]),
        },
        groups
            .into_iter()
            .map(|(group, [a, act, av])| BudgetGroupDto {
                group,
                assigned: s(a),
                activity: s(act),
                available: s(av),
            })
            .collect(),
    )
}

fn budget_dto(bm: &BudgetMonth, currency: &str) -> BudgetMonthDto {
    BudgetMonthDto {
        totals: None,
        groups: Vec::new(),
        method: None,
        income: Some(s(bm.income)),
        left_to_spend: bm.left_to_spend.map(s),
        left_budget: bm.left_budget.map(s),
        left_spent: bm.left_spent.map(s),
        uncategorized_out: s(bm.uncategorized_out),
        savings_share: bm
            .groups
            .iter()
            .find(|g| g.group == budget::GROUP_SAVINGS)
            .map(|g| emp_finance::money::to_f64(g.share)),
        categories: bm
            .categories
            .iter()
            .map(|c| BudgetCategoryDto {
                category_id: c.category_id.clone(),
                assigned: s(c.assigned),
                activity: s(c.activity),
                available: s(c.available),
                rollover: s(c.rollover),
            })
            .collect(),
        to_be_assigned: s(bm.to_be_assigned.unwrap_or_default()),
        currency: currency.to_owned(),
    }
}

/// `finance_budget_month({ instanceId, month }) → { categories, toBeAssigned, currency }`.
#[tauri::command]
pub async fn finance_budget_month(app: AppHandle, req: MonthReq) -> ApiResult<BudgetMonthDto> {
    validate::id("instanceId", &req.instance_id)?;
    let m = month("month", &req.month)?;
    blocking(move || {
        let store = app.state::<AppState>().session()?;
        let l = Ledger::load(&store, &req.instance_id)?;
        let bm = budget_month(&store, &req.instance_id, &l, m)?;
        let mut dto = budget_dto(&bm, &l.currency);
        dto.method = Some(budget_config(&store, &req.instance_id).method);
        let (totals, groups) = budget_totals(&l, &bm);
        dto.totals = Some(totals);
        dto.groups = groups;
        Ok(dto)
    })
    .await
}

/// `finance_budget_assign` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AssignReq {
    instance_id: String,
    month: String,
    category_id: String,
    amount: String,
}

/// `finance_budget_assign` result.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssignDto {
    available: String,
    to_be_assigned: String,
}

/// `finance_budget_assign({ instanceId, month, categoryId, amount }) → { available, toBeAssigned }`: writes the
/// assignment row of the *Budgets* database (creating it when missing).
#[tauri::command]
pub async fn finance_budget_assign(app: AppHandle, req: AssignReq) -> ApiResult<AssignDto> {
    validate::id("instanceId", &req.instance_id)?;
    validate::id("categoryId", &req.category_id)?;
    let m = month("month", &req.month)?;
    let value = dec("amount", &req.amount)?;
    blocking(move || {
        let state = app.state::<AppState>();
        let store = state.session()?;
        let (bm, _) = assign_many(
            &store,
            &req.instance_id,
            m,
            &[(req.category_id.clone(), value)],
        )?;
        Ok(AssignDto {
            available: s(bm
                .category(&req.category_id)
                .map(|c| c.available)
                .unwrap_or_default()),
            to_be_assigned: s(bm.to_be_assigned.unwrap_or_default()),
        })
    })
    .await
}

// ───────────────────────────────────────────────────────────────────────────── statement import

struct StagedImport {
    instance_id: String,
    name: String,
    bytes: Arc<Vec<u8>>,
    format: ImportFormat,
    fingerprint: Option<String>,
    expires: Instant,
}

static IMPORTS: LazyLock<Mutex<HashMap<String, StagedImport>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

/// Drops every staged statement import (lock hygiene: the bytes are decrypted user data).
pub fn clear_staged_imports() {
    clear_ledger_cache();
    super::portfolio::clear_portfolio_cache();
    IMPORTS.lock().clear();
}

/// A staged import: instance, file name, bytes, format and CSV header fingerprint.
type Staged = (String, String, Arc<Vec<u8>>, ImportFormat, Option<String>);

fn staged_import(id: &str) -> ApiResult<Staged> {
    let now = Instant::now();
    let mut m = IMPORTS.lock();
    m.retain(|_, s| s.expires > now);
    let s = m.get(id).ok_or_else(|| {
        ApiError::invalid("importId", "this import expired; choose the file again")
    })?;
    Ok((
        s.instance_id.clone(),
        s.name.clone(),
        Arc::clone(&s.bytes),
        s.format,
        s.fingerprint.clone(),
    ))
}

/// A saved CSV import profile.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportProfile {
    /// Id.
    pub id: String,
    /// Name.
    pub name: String,
    /// Mapping.
    pub mapping: ImportMapping,
    /// The account the layout was imported into: the next file with the same columns goes there too, while it is
    /// open (fix round 2C, MO-17). Absent in profiles saved before.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub account_id: Option<String>,
    /// For a file that holds several accounts: where each of its accounts went (`null` = left out).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub accounts: AccountPicks,
}

/// Where each account a file names goes: an account id, or `None` to leave its rows out.
pub type AccountPicks = BTreeMap<String, Option<String>>;

/// `finance_import_start` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ImportStartReq {
    instance_id: String,
    grant_id: String,
}

/// `finance_import_start` result.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportStartDto {
    import_id: String,
    format: ImportFormat,
    #[serde(skip_serializing_if = "Option::is_none")]
    columns: Option<Vec<String>>,
    sample: Vec<Vec<String>>,
    mapping_guess: ImportMapping,
    #[serde(skip_serializing_if = "Option::is_none")]
    profile_match: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    account_guess: Option<String>,
    row_count: usize,
    encoding: String,
    warnings: Vec<String>,
    /// The two readings of the dates when the file fits both ("MM/DD/YYYY", "DD/MM/YYYY"): the person says which.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    date_ambiguity: Vec<emp_finance::import::DateFormat>,
    /// The accounts the file itself names, when it names several.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    file_accounts: Vec<String>,
}

/// The saved CSV layout for a header fingerprint, if any.
fn profile_of(store: &Store, fingerprint: &str) -> ApiResult<Option<ImportProfile>> {
    Ok(store
        .kv_get_any(PROFILES_NS, fingerprint)?
        .and_then(|v| serde_json::from_value::<ImportProfile>(v).ok()))
}

/// The account a statement most likely belongs to: a saved layout's account while it is open ("the mapping and
/// account are applied automatically", fix round 2C, MO-17); else an account whose name carries the statement's last
/// four digits; else the only open account, only when the statement names none (a savings statement must not land
/// in Checking just because Checking is the only account).
fn account_guess_of(
    l: &Ledger,
    profile: Option<&ImportProfile>,
    last4: Option<&str>,
) -> Option<String> {
    let open: Vec<&Account> = l.accounts.iter().filter(|a| !a.closed).collect();
    profile
        .and_then(|p| p.account_id.as_deref())
        .filter(|id| open.iter().any(|a| a.id == *id))
        .map(str::to_owned)
        .or_else(|| match last4 {
            Some(l4) => open
                .iter()
                .find(|a| a.name.contains(l4))
                .map(|a| a.id.clone()),
            None => (open.len() == 1).then(|| open[0].id.clone()),
        })
}

/// `finance_import_start({ instanceId, grantId }) → { importId, format, columns?, sample, mappingGuess, profileMatch?,
/// accountGuess?, rowCount, encoding }` (CSV, OFX, QFX, QIF; saved CSV profiles apply automatically).
#[tauri::command]
pub async fn finance_import_start(
    app: AppHandle,
    req: ImportStartReq,
) -> ApiResult<ImportStartDto> {
    validate::id("instanceId", &req.instance_id)?;
    validate::grant_id("grantId", &req.grant_id)?;
    blocking(move || {
        let state = app.state::<AppState>();
        let store = state.session()?;
        let l = Ledger::load(&store, &req.instance_id)?;
        // Peeked, not redeemed: the statement is staged below by import id, and the same grant stays usable by a
        // generic importer afterwards (e.g. "import as a table instead").
        let file = peek_file(
            &state,
            &req.grant_id,
            &[GrantPurpose::Import],
            caps::STATEMENT,
        )?;
        let opts = ImportOptions {
            confirmed_large: true,
            ..ImportOptions::default()
        };
        let st = crate::jobs::catch_panics(|| {
            emp_finance::import::start(&file.bytes, Some(&file.name), &opts)
        })
        .map_err(|_| ApiError::invalid("grantId", "This statement could not be read"))?
        .map_err(fin_err)?;
        let mut mapping = st.mapping_guess.clone();
        let mut date_ambiguity = st.date_ambiguity.clone();
        // Dates that read both ways are taken the way this person writes dates, until they say otherwise.
        if date_ambiguity.contains(&emp_finance::import::DateFormat::Dmy)
            && store
                .settings_get()
                .is_ok_and(|x| x.vault.is_some_and(|v| v.day_first()))
        {
            mapping.date_format = Some(emp_finance::import::DateFormat::Dmy);
        }
        let mut profile_match = None;
        let profile = match &st.header_fingerprint {
            Some(fp) => profile_of(&store, fp)?,
            None => None,
        };
        if let Some(p) = &profile {
            mapping = p.mapping.clone();
            date_ambiguity.clear();
            profile_match = Some(json!({ "id": p.id, "name": p.name }));
        }
        let last4 = st
            .account
            .as_ref()
            .and_then(emp_finance::import::StatementAccount::last4);
        let account_guess = account_guess_of(&l, profile.as_ref(), last4.as_deref());
        let import_id = emp_store::model::ids::new_id();
        {
            let now = Instant::now();
            let mut m = IMPORTS.lock();
            m.retain(|_, s| s.expires > now);
            while m.len() >= MAX_IMPORTS {
                let Some(k) = m
                    .iter()
                    .min_by_key(|(_, s)| s.expires)
                    .map(|(k, _)| k.clone())
                else {
                    break;
                };
                m.remove(&k);
            }
            m.insert(
                import_id.clone(),
                StagedImport {
                    instance_id: req.instance_id.clone(),
                    name: file.name.clone(),
                    bytes: Arc::clone(&file.bytes),
                    format: st.format,
                    fingerprint: st.header_fingerprint.clone(),
                    expires: now + IMPORT_TTL,
                },
            );
        }
        Ok(ImportStartDto {
            import_id,
            format: st.format,
            columns: st.columns,
            sample: st.sample,
            mapping_guess: mapping,
            profile_match,
            account_guess,
            row_count: st.row_count,
            encoding: st.encoding,
            warnings: st.warnings,
            date_ambiguity,
            file_accounts: st.file_accounts,
        })
    })
    .await
}

/// One preview row (IPC shape).
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewRowDto {
    idx: usize,
    date: String,
    payee: String,
    raw_payee: String,
    amount: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    category_id: Option<String>,
    confidence: emp_finance::import::preview::Confidence,
    #[serde(skip_serializing_if = "Option::is_none")]
    rule_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    duplicate_of: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    possible_duplicate: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    transfer_pair: Option<String>,
    /// The split lines the file gives this row (QIF `S`/`$`/`E`), imported as the row's split parts (fix round 2C,
    /// MO-16). Empty for a row without splits, a transfer or a duplicate.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    splits: Vec<PreviewSplitDto>,
    /// The account the row goes into, in a file that holds several.
    #[serde(skip_serializing_if = "Option::is_none")]
    account_id: Option<String>,
    #[serde(skip)]
    import_key: String,
    #[serde(skip)]
    memo: String,
    /// The bank has cleared this row: every OFX/QFX row (posted), QIF rows whose `C` field says so; never CSV.
    #[serde(skip)]
    cleared: bool,
}

/// One split line of a statement row (`FinanceImportPreviewRow.splits`).
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewSplitDto {
    /// The category the file's text names, when one matches ([`category_for_file_text`]).
    #[serde(skip_serializing_if = "Option::is_none")]
    category_id: Option<String>,
    /// The file's category text for the line ("Household"), empty when it has none.
    label: String,
    /// The line's memo (QIF `E`).
    #[serde(skip_serializing_if = "Option::is_none")]
    memo: Option<String>,
    /// Signed like the row.
    amount: String,
}

/// `finance_import_preview` result.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewDto {
    rows: Vec<PreviewRowDto>,
    new_count: usize,
    duplicates: usize,
    categorized: usize,
    /// Rows whose split lines do not add up to the row (or change sign): they are imported as one row, and the
    /// review says so (fix round 2C, MO-16).
    #[serde(skip_serializing_if = "is_zero_usize")]
    unsplit: usize,
    /// The closing balance the file reports (OFX `<LEDGERBAL>`, CSV balance column); absent for QIF.
    #[serde(skip_serializing_if = "Option::is_none")]
    statement: Option<StatementDto>,
    /// Rows whose category comes from the built-in list of shops and words ([`emp_finance::merchants`]).
    suggested: usize,
    /// The accounts the file names, when the mapping has an account column.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    file_accounts: Vec<FileAccountDto>,
    /// Category names of the file that the budget does not have, on rows that stay without a category.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    unknown_categories: Vec<String>,
    /// Lines that are no transactions (a total line): how many, and the first of them as they stand in the file.
    #[serde(skip_serializing_if = "Option::is_none")]
    unread: Option<UnreadDto>,
}

/// One account a file names.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileAccountDto {
    name: String,
    /// Rows that carry it.
    rows: usize,
    /// Where they go: chosen, or an account of that name. Absent while nobody said so: its rows are not in the preview.
    #[serde(skip_serializing_if = "Option::is_none")]
    account_id: Option<String>,
    /// The person chose to leave its rows out.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    left_out: bool,
}

/// Lines of a file that were left out.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnreadDto {
    count: usize,
    lines: Vec<String>,
}

/// `FinanceImportPreview.statement` (PROGRAMME-v3 K5 contract delta; see `src/backend/types.ts`).
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatementDto {
    balance: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    as_of: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    currency: Option<String>,
    source: emp_finance::import::BalanceSource,
}

impl From<emp_finance::import::ClosingBalance> for StatementDto {
    fn from(c: emp_finance::import::ClosingBalance) -> Self {
        // Two decimals, like the mock's `centsToStr` ("3495.50"), so both sides send the same string.
        let mut balance = c.balance.round_dp(2);
        balance.rescale(2);
        Self {
            balance: balance.to_string(),
            as_of: c.as_of.map(|d| d.to_string()),
            currency: c.currency,
            source: c.source,
        }
    }
}

fn is_zero_usize(n: &usize) -> bool {
    *n == 0
}

/// The split lines of a statement row as its parts: `None` when the file gives none, `Some(Err(()))` when they
/// cannot be kept (a zero or opposite-sign line, or lines that do not add up to the row), else the parts with the
/// categories their text names. A single line is the row's own category, not a split.
#[allow(clippy::result_unit_err)]
pub fn file_splits(
    categories: &[emp_finance::ledger::Category],
    row: &StatementTxn,
) -> Option<Result<Vec<PreviewSplitDto>, ()>> {
    if row.splits.len() < 2 {
        return None;
    }
    let sum: Decimal = row.splits.iter().map(|p| p.amount).sum();
    let bad = row.splits.iter().any(|p| {
        p.amount.is_zero() || p.amount.is_sign_negative() != row.amount.is_sign_negative()
    });
    if bad || sum != row.amount {
        return Some(Err(()));
    }
    Some(Ok(row
        .splits
        .iter()
        .map(|p| {
            let label = p.category.clone().unwrap_or_default();
            PreviewSplitDto {
                category_id: category_for_file_text(categories, &label, p.amount),
                label,
                memo: p.memo.clone().filter(|m| !m.trim().is_empty()),
                amount: p.amount.normalize().to_string(),
            }
        })
        .collect()))
}

fn rules_of(store: &Store, instance_id: &str) -> ApiResult<Vec<Rule>> {
    Ok(store
        .kv_get_any(RULES_NS, instance_id)?
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default())
}

fn aliases_of(l: &Ledger) -> emp_finance::payee::PayeeAliases {
    let mut a = emp_finance::payee::PayeeAliases::new();
    if let Some(d) = l.dbs.get("payees") {
        let al = d.keyed_id("aliases", &["Aliases"]);
        let dc = d.keyed_id("default_category", &["Default category"]);
        for r in d.rows.iter() {
            let p = emp_finance::payee::PayeeRef {
                payee_id: r.id.clone(),
                name: d.title(r),
                default_category_id: rel(dc.as_ref().and_then(|c| r.values.get(c))),
            };
            a.insert(&p.name, p.clone());
            for alias in text(al.as_ref().and_then(|c| r.values.get(c))).split([',', ';', '\n']) {
                let alias = alias.trim();
                if !alias.is_empty() {
                    a.insert(alias, p.clone());
                }
            }
        }
    }
    a
}

#[cfg(test)]
fn run_preview(
    store: &Store,
    import_id: &str,
    mapping: &ImportMapping,
    account_id: &str,
) -> ApiResult<(String, PreviewDto, Arc<Ledger>, Option<String>)> {
    run_preview_for(store, import_id, mapping, account_id, &AccountPicks::new())
}

/// Texts banks put in a category column that are no category.
fn no_category_text(t: &str) -> bool {
    let t = t.trim().to_lowercase();
    matches!(
        t.as_str(),
        "uncategorized"
            | "uncategorised"
            | "transfer"
            | "transfers"
            | "payment"
            | "payments"
            | "none"
            | "other"
    ) || t.contains("credit card payment")
        || t.contains("transfer")
}

/// The most category names offered to be added at once.
const MAX_UNKNOWN_CATEGORIES: usize = 60;

/// The preview of a staged import. A file that names several accounts (`mapping.account`) is worked out account by
/// account, each against its own rows, and transfers between two of its accounts are paired inside the file.
fn run_preview_for(
    store: &Store,
    import_id: &str,
    mapping: &ImportMapping,
    account_id: &str,
    picks: &AccountPicks,
) -> ApiResult<(String, PreviewDto, Arc<Ledger>, Option<String>)> {
    let (instance_id, name, bytes, format, fingerprint) = staged_import(import_id)?;
    let l = Ledger::load(store, &instance_id)?;
    let known_account = |id: &str| l.accounts.iter().any(|a| a.id == id);
    if !known_account(account_id) {
        return Err(ApiError::invalid("accountId", "unknown account"));
    }
    let opts = ImportOptions {
        confirmed_large: true,
        ..ImportOptions::default()
    };
    let parsed = crate::jobs::catch_panics(|| {
        emp_finance::import::parse(&bytes, Some(&name), Some(mapping), &opts)
    })
    .map_err(|_| ApiError::invalid("mapping", "This statement could not be read"))?
    .map_err(fin_err)?;
    let unread = (!parsed.unread.is_empty()).then(|| UnreadDto {
        count: parsed.unread.len(),
        lines: parsed
            .unread
            .iter()
            .take(5)
            .map(|u| u.text.clone())
            .collect(),
    });
    let mut dto = if mapping.account.is_some() {
        // Where each account of the file goes: what was chosen, else what was chosen the last time a file of this layout
        // came in, else the account of the same name.
        let saved = match &fingerprint {
            Some(fp) => profile_of(store, fp)?
                .map(|p| p.accounts)
                .unwrap_or_default(),
            None => AccountPicks::new(),
        };
        let mut found: Vec<FileAccountDto> = Vec::new();
        let mut groups: Vec<Vec<StatementTxn>> = Vec::new();
        for r in parsed.transactions() {
            let name = r.account.clone().unwrap_or_default();
            let at = found
                .iter()
                .position(|f| f.name == name)
                .unwrap_or_else(|| {
                    let pick = picks.get(&name).or_else(|| saved.get(&name));
                    let by_name = || {
                        l.accounts
                            .iter()
                            .find(|a| !a.closed && norm(&a.name) == norm(&name))
                            .map(|a| a.id.clone())
                    };
                    found.push(FileAccountDto {
                        account_id: match pick {
                            Some(chosen) => chosen.clone().filter(|id| known_account(id)),
                            None => by_name(),
                        },
                        left_out: matches!(pick, Some(None)),
                        name: name.clone(),
                        rows: 0,
                    });
                    groups.push(Vec::new());
                    found.len() - 1
                });
            found[at].rows += 1;
            groups[at].push(r.clone());
        }
        // Two accounts of the file may be put into one here.
        let mut into: BTreeMap<String, Vec<StatementTxn>> = BTreeMap::new();
        for (f, rows) in found.iter().zip(groups) {
            if let Some(id) = &f.account_id {
                into.entry(id.clone()).or_default().extend(rows);
            }
        }
        let mut all = PreviewDto {
            rows: Vec::new(),
            new_count: 0,
            duplicates: 0,
            categorized: 0,
            unsplit: 0,
            statement: None,
            suggested: 0,
            file_accounts: found,
            unknown_categories: Vec::new(),
            unread: None,
        };
        for (id, rows) in into {
            let part = preview_rows(store, &instance_id, &l, &rows, format, &id)?;
            all.new_count += part.new_count;
            all.duplicates += part.duplicates;
            all.categorized += part.categorized;
            all.suggested += part.suggested;
            all.unsplit += part.unsplit;
            for c in part.unknown_categories {
                if !all.unknown_categories.contains(&c) {
                    all.unknown_categories.push(c);
                }
            }
            all.rows.extend(part.rows.into_iter().map(|mut r| {
                r.account_id = Some(id.clone());
                r
            }));
        }
        all.rows.sort_by_key(|r| r.idx);
        pair_inside_file(&mut all.rows, &l);
        all
    } else {
        let rows: Vec<StatementTxn> = parsed.transactions().cloned().collect();
        let account_name = l
            .accounts
            .iter()
            .find(|a| a.id == account_id)
            .map(|a| a.name.clone())
            .unwrap_or_default();
        let mut one = preview_rows(store, &instance_id, &l, &rows, format, account_id)?;
        one.statement = parsed
            .closing_balance(&account_name)
            .map(StatementDto::from);
        one
    };
    dto.unread = unread;
    Ok((instance_id, dto, l, fingerprint))
}

/// Pairs the two sides of a transfer that are both in the file (money out of its Checking, into its Savings): each gets the
/// other as its `transferPair`, written `#` and the row's index.
fn pair_inside_file(rows: &mut [PreviewRowDto], l: &Ledger) {
    let owned: HashSet<String> = l.accounts.iter().map(|a| a.id.clone()).collect();
    let cands: Vec<emp_finance::transfers::TransferCandidate> = rows
        .iter()
        .filter(|r| r.duplicate_of.is_none() && r.transfer_pair.is_none() && r.splits.is_empty())
        .filter_map(|r| {
            Some(emp_finance::transfers::TransferCandidate {
                id: r.idx.to_string(),
                account_id: r.account_id.clone()?,
                date: r.date.parse().ok()?,
                amount: r.amount.parse().ok()?,
                linked: false,
            })
        })
        .collect();
    let mut twin: HashMap<String, String> = HashMap::new();
    for p in emp_finance::transfers::detect(&cands, &owned) {
        twin.insert(p.outflow.clone(), p.inflow.clone());
        twin.insert(p.inflow, p.outflow);
    }
    for r in rows {
        if let Some(t) = twin.get(&r.idx.to_string()) {
            r.transfer_pair = Some(format!("#{t}"));
        }
    }
}

/// The preview of `rows` going into one account.
fn preview_rows(
    store: &Store,
    instance_id: &str,
    l: &Ledger,
    rows: &[StatementTxn],
    format: ImportFormat,
    account_id: &str,
) -> ApiResult<PreviewDto> {
    let existing: Vec<emp_finance::dedupe::Existing> = l
        .txns
        .iter()
        .filter(|t| t.account_id == account_id)
        .map(|t| emp_finance::dedupe::Existing {
            id: t.id.clone(),
            import_id: t.import_id.clone(),
            date: t.date,
            amount: t.amount,
            payee: t.payee.clone(),
        })
        .collect();
    let others: Vec<emp_finance::transfers::TransferCandidate> = l
        .txns
        .iter()
        .filter(|t| t.account_id != account_id)
        .map(|t| emp_finance::transfers::TransferCandidate {
            id: t.id.clone(),
            account_id: t.account_id.clone(),
            date: t.date,
            amount: t.amount,
            linked: t.transfer_id.is_some(),
        })
        .collect();
    let owned: HashSet<String> = l.accounts.iter().map(|a| a.id.clone()).collect();
    let rules = RuleSet::compile(&rules_of(store, instance_id)?).map_err(fin_err)?;
    let mut learner = CategoryLearner::new();
    for t in &l.txns {
        if let Some(c) = &t.category_id {
            learner.observe(&t.payee, c);
        }
    }
    let aliases = aliases_of(l);
    // The category text of a row: QIF `L`, a CSV category column, or a single QIF split line.
    let file_text = |r: &StatementTxn| {
        r.category.clone().or_else(|| match r.splits.as_slice() {
            [only] => only.category.clone(),
            _ => None,
        })
    };
    let category_named = |names: &[String]| {
        names.iter().find_map(|n| {
            l.categories
                .iter()
                .find(|c| norm(&c.name) == norm(n))
                .map(|c| c.id.clone())
        })
    };
    let edits = merchant_edits_of(store, instance_id);
    let file_category = |r: &StatementTxn| {
        let text = file_text(r)?;
        // YNAB calls every inflow "Ready to Assign": what the payee says ("Interest") is worth more than that.
        if text.to_lowercase().ends_with("ready to assign")
            && let Some(c) =
                emp_finance::merchants::recognise(&r.payee, r.amount > Decimal::ZERO, &edits)
                    .and_then(|h| category_named(&h.categories))
        {
            return Some(c);
        }
        category_for_file_text(&l.categories, &text, r.amount)
    };
    let cx = emp_finance::import::preview::PreviewContext {
        account_id,
        format,
        existing: &existing,
        aliases: &aliases,
        rules: &rules,
        learner: &learner,
        other_accounts: &others,
        owned_accounts: &owned,
        category_named: &category_named,
        file_category: &file_category,
        merchant_edits: &edits,
    };
    let mut p = emp_finance::import::preview::preview(rows, &cx);
    // Split lines the file gives (QIF `S`/`$`): the row becomes a split with those parts, whatever a rule or past
    // choice would have picked for the whole row (fix round 2C, MO-16).
    let mut splits: HashMap<usize, Vec<PreviewSplitDto>> = HashMap::new();
    let mut unsplit = 0usize;
    for r in rows {
        match file_splits(&l.categories, r) {
            Some(Ok(parts)) => {
                splits.insert(r.idx, parts);
            }
            Some(Err(())) => unsplit += 1,
            None => {}
        }
    }
    for r in &mut p.rows {
        if r.transfer_pair.is_some() || r.duplicate_of.is_some() {
            splits.remove(&r.idx);
            continue;
        }
        if splits.contains_key(&r.idx) {
            if r.category_id.take().is_some() {
                p.categorized -= 1;
            }
            if r.confidence == emp_finance::import::preview::Confidence::Suggested {
                p.suggested -= 1;
            }
            r.rule_id = None;
            r.confidence = emp_finance::import::preview::Confidence::Learned;
        }
    }
    // The file's own categories the budget does not have, where they would have helped.
    let bare: HashSet<usize> = p
        .rows
        .iter()
        .filter(|r| {
            r.category_id.is_none() && r.duplicate_of.is_none() && r.transfer_pair.is_none()
        })
        .map(|r| r.idx)
        .collect();
    let mut unknown_categories: Vec<String> = Vec::new();
    for r in rows.iter().filter(|r| bare.contains(&r.idx)) {
        if unknown_categories.len() >= MAX_UNKNOWN_CATEGORIES {
            break;
        }
        if let Some(t) = r.category.as_deref().map(str::trim)
            && !t.is_empty()
            && !splits.contains_key(&r.idx)
            && !no_category_text(t)
            && !unknown_categories.iter().any(|x| x == t)
        {
            unknown_categories.push(t.chars().take(80).collect());
        }
    }
    // A split row counts as categorised when every part has a category.
    p.categorized += splits
        .values()
        .filter(|parts| parts.iter().all(|x| x.category_id.is_some()))
        .count();
    let memos: HashMap<usize, String> = rows
        .iter()
        .map(|r| (r.idx, r.memo.clone().unwrap_or_default()))
        .collect();
    let cleared: HashMap<usize, bool> = rows
        .iter()
        .map(|r| {
            let c = match format {
                ImportFormat::Ofx | ImportFormat::Qfx => true,
                ImportFormat::Qif => emp_finance::import::qif_cleared(r.cleared.as_deref()),
                ImportFormat::Csv => false,
            };
            (r.idx, c)
        })
        .collect();
    Ok(PreviewDto {
        rows: p
            .rows
            .into_iter()
            .map(|r| PreviewRowDto {
                memo: memos.get(&r.idx).cloned().unwrap_or_default(),
                cleared: cleared.get(&r.idx).copied().unwrap_or(false),
                idx: r.idx,
                date: r.date.to_string(),
                payee: r.payee,
                raw_payee: r.raw_payee,
                amount: r.amount.normalize().to_string(),
                category_id: r.category_id,
                confidence: r.confidence,
                rule_id: r.rule_id,
                duplicate_of: r.duplicate_of,
                possible_duplicate: r.possible_duplicate,
                transfer_pair: r.transfer_pair,
                splits: splits.remove(&r.idx).unwrap_or_default(),
                account_id: None,
                import_key: r.import_id,
            })
            .collect(),
        new_count: p.new_count,
        duplicates: p.duplicates,
        categorized: p.categorized,
        unsplit,
        statement: None,
        suggested: p.suggested,
        file_accounts: Vec::new(),
        unknown_categories,
        unread: None,
    })
}

/// What the person changed in the built-in list of shops and words (Rules, "Known shops"): kv `ui.money`,
/// `merchants:<instance>`.
fn merchant_edits_of(store: &Store, instance_id: &str) -> emp_finance::merchants::Edits {
    store
        .kv_get_any("ui.money", &format!("merchants:{instance_id}"))
        .ok()
        .flatten()
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default()
}

/// Bank and card-export category names that share no word with a Money category, and the categories they mean
/// (the first that exists wins). Keys are the name's words, lower case, without "and". The browser mock keeps the
/// same table (`FILE_CATEGORY_SYNONYMS` in `src/backend/mock/commands/finance.ts`).
const FILE_CATEGORY_SYNONYMS: &[(&str, &[&str])] = &[
    ("food drink", &["Dining out"]),
    ("restaurants", &["Dining out"]),
    ("restaurant", &["Dining out"]),
    ("dining", &["Dining out"]),
    ("fast food", &["Dining out"]),
    ("coffee shops", &["Coffee"]),
    ("coffee shop", &["Coffee"]),
    ("gas", &["Transportation"]),
    ("fuel", &["Transportation"]),
    ("gas fuel", &["Transportation"]),
    ("automotive", &["Transportation"]),
    ("auto transport", &["Transportation"]),
    ("public transportation", &["Transportation"]),
    ("parking", &["Transportation"]),
    ("rideshare", &["Transportation"]),
    ("taxi", &["Transportation"]),
    ("bills utilities", &["Utilities"]),
    ("health wellness", &["Medical"]),
    ("health fitness", &["Medical"]),
    ("health", &["Medical"]),
    ("healthcare", &["Medical"]),
    ("pharmacy", &["Medical"]),
    ("doctor", &["Medical"]),
    ("streaming", &["Subscriptions"]),
    ("salary", &["Paycheck"]),
    ("payroll", &["Paycheck"]),
    ("wages", &["Paycheck"]),
    ("paychecks", &["Paycheck"]),
    ("ready to assign", &["Paycheck", "Other income"]),
    ("auto maintenance", &["Transportation"]),
    ("public transit", &["Transportation", "Transit"]),
    ("taxi ride shares", &["Transportation", "Transit"]),
    ("restaurants bars", &["Dining out"]),
    ("gas electric", &["Utilities"]),
    (
        "internet cable",
        &["Internet", "Phone & internet", "Utilities"],
    ),
    ("interest", &["Other income"]),
    ("merchandise", &["Shopping"]),
];

/// The category a statement's own category text names (QIF `L`: `Housing:Rent`, `Income:Salary`,
/// `Utilities:Electric`; a CSV category column: `Shopping`, `Food & Drink`): the most specific part first, matched to
/// a category name word for word (`Rent` → "Rent / Mortgage"), then through the common bank names in
/// [`FILE_CATEGORY_SYNONYMS`] (`Food & Drink` → "Dining out"); an `Income` part picks an income category for money
/// in. `None` when nothing matches.
#[must_use]
pub fn category_for_file_text(
    categories: &[emp_finance::ledger::Category],
    text: &str,
    amount: Decimal,
) -> Option<String> {
    let words = |s: &str| -> Vec<String> {
        s.split(|c: char| !c.is_alphanumeric())
            .filter(|w| !w.is_empty())
            .map(str::to_lowercase)
            .collect()
    };
    let parts: Vec<&str> = text
        .split(':')
        .map(str::trim)
        .filter(|p| !p.is_empty())
        .rev()
        .collect();
    for part in &parts {
        let want = words(part);
        if want.is_empty() {
            continue;
        }
        let hit = categories.iter().find(|c| {
            let have = words(&c.name);
            have == want
                || have.first() == want.first()
                || (want.len() == 1 && have.iter().any(|w| *w == want[0]))
        });
        if let Some(c) = hit {
            return Some(c.id.clone());
        }
        let key = want
            .iter()
            .filter(|w| *w != "and")
            .map(String::as_str)
            .collect::<Vec<_>>()
            .join(" ");
        let synonym = FILE_CATEGORY_SYNONYMS
            .iter()
            .find(|(k, _)| *k == key)
            .and_then(|(_, names)| {
                names
                    .iter()
                    .find_map(|n| categories.iter().find(|c| c.name.eq_ignore_ascii_case(n)))
            });
        if let Some(c) = synonym {
            return Some(c.id.clone());
        }
    }
    if amount > Decimal::ZERO && parts.iter().any(|p| p.eq_ignore_ascii_case("income")) {
        return categories
            .iter()
            .find(|c| c.is_income)
            .map(|c| c.id.clone());
    }
    None
}

/// `finance_import_preview` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ImportPreviewReq {
    import_id: String,
    mapping: ImportMapping,
    account_id: String,
    #[serde(default)]
    accounts: AccountPicks,
}

fn check_accounts(picks: &AccountPicks) -> ApiResult<()> {
    validate::list_len("accounts", picks.len(), 100)?;
    for (name, id) in picks {
        validate::bounded("accounts", name, 500)?;
        validate::opt_id("accounts", id.as_deref())?;
    }
    Ok(())
}

fn check_mapping(m: &ImportMapping) -> ApiResult<()> {
    for c in [
        m.date, m.amount, m.debit, m.credit, m.payee, m.memo, m.balance, m.category, m.kind,
        m.account,
    ]
    .into_iter()
    .flatten()
    {
        if c >= 512 {
            return Err(ApiError::invalid("mapping", "column out of range"));
        }
    }
    Ok(())
}

/// `finance_import_preview({ importId, mapping, accountId }) → { rows, newCount, duplicates, categorized }` (dedupe,
/// transfer pairing, rules and learned categories; nothing is written).
#[tauri::command]
pub async fn finance_import_preview(
    app: AppHandle,
    req: ImportPreviewReq,
) -> ApiResult<PreviewDto> {
    validate::id("importId", &req.import_id)?;
    validate::id("accountId", &req.account_id)?;
    check_mapping(&req.mapping)?;
    check_accounts(&req.accounts)?;
    blocking(move || {
        let store = app.state::<AppState>().session()?;
        Ok(run_preview_for(
            &store,
            &req.import_id,
            &req.mapping,
            &req.account_id,
            &req.accounts,
        )?
        .1)
    })
    .await
}

/// A per-row override.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RowOverride {
    #[serde(default)]
    category_id: Option<String>,
    #[serde(default)]
    payee: Option<String>,
}

/// `finance_import_commit` request.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ImportCommitReq {
    import_id: String,
    mapping: ImportMapping,
    account_id: String,
    #[serde(default)]
    skip: Vec<usize>,
    #[serde(default)]
    overrides: BTreeMap<String, RowOverride>,
    #[serde(default)]
    save_profile_as: Option<String>,
    /// Where each account the file names goes (a file with `mapping.account`).
    #[serde(default)]
    accounts: AccountPicks,
    on_event: tauri::ipc::JavaScriptChannelId,
}

/// `finance_import_commit({ importId, mapping, accountId, skip, overrides, saveProfileAs?, onEvent })` (job)
/// ⇒ `{ inserted, skipped, transfersLinked, importId }`. Exact duplicates are always skipped.
#[tauri::command]
pub async fn finance_import_commit(
    webview: Webview,
    state: State<'_, AppState>,
    req: ImportCommitReq,
) -> ApiResult<JobRef> {
    validate::id("importId", &req.import_id)?;
    validate::id("accountId", &req.account_id)?;
    check_mapping(&req.mapping)?;
    check_accounts(&req.accounts)?;
    validate::list_len("skip", req.skip.len(), 5_000_000)?;
    validate::list_len("overrides", req.overrides.len(), 100_000)?;
    let mut overrides: HashMap<usize, RowOverride> = HashMap::new();
    for (k, v) in req.overrides {
        let idx: usize = k
            .parse()
            .map_err(|_| ApiError::invalid("overrides", "keys are row indexes"))?;
        validate::opt_id("overrides.categoryId", v.category_id.as_deref())?;
        if let Some(p) = &v.payee {
            validate::title("overrides.payee", p)?;
        }
        overrides.insert(idx, v);
    }
    if let Some(n) = &req.save_profile_as {
        validate::non_empty("saveProfileAs", n, 128)?;
    }
    let store = state.session()?;
    let sink = job_sink(&webview, &req.on_event);
    let cell = super::import::import_cell();
    let out = Arc::clone(&cell);
    let job = state.jobs.spawn(
        "finance_import_commit",
        true,
        store.now(),
        sink,
        move |ctx| {
            let (undo_id, result) = commit_import_for(
                &store,
                ctx,
                &req.import_id,
                &req.mapping,
                &req.account_id,
                &req.accounts,
                &req.skip,
                &overrides,
                req.save_profile_as.as_deref(),
            )?;
            *out.lock() = Some(undo_id);
            Ok(result)
        },
    );
    super::import::remember_job(&job, cell);
    Ok(job)
}

#[cfg(test)]
#[allow(clippy::too_many_arguments)]
fn commit_import(
    store: &Store,
    ctx: &crate::jobs::JobCtx,
    import_id: &str,
    mapping: &ImportMapping,
    account_id: &str,
    skip: &[usize],
    overrides: &HashMap<usize, RowOverride>,
    save_profile_as: Option<&str>,
) -> ApiResult<(String, Value)> {
    commit_import_for(
        store,
        ctx,
        import_id,
        mapping,
        account_id,
        &AccountPicks::new(),
        skip,
        overrides,
        save_profile_as,
    )
}

/// The body of `finance_import_commit` (also called directly by tests): writes the previewed rows, links transfers,
/// saves the CSV profile and records undo. Returns `(undo import id, result json)`.
///
/// Every inserted row carries `txn.cleared` (OFX/QFX rows are bank-posted, so cleared; QIF follows its `C`
/// field; CSV has no status, so uncleared), `txn.source = import` and `txn.reviewed = false` — the same as the
/// mock (`src/backend/mock/commands/finance.ts`). Dedupe is unchanged: exact duplicates are always skipped.
#[allow(clippy::too_many_arguments)]
fn commit_import_for(
    store: &Store,
    ctx: &crate::jobs::JobCtx,
    import_id: &str,
    mapping: &ImportMapping,
    account_id: &str,
    picks: &AccountPicks,
    skip: &[usize],
    overrides: &HashMap<usize, RowOverride>,
    save_profile_as: Option<&str>,
) -> ApiResult<(String, Value)> {
    ctx.report(0, 3, Some("Checking"));
    let (_, preview, l, fingerprint) =
        run_preview_for(store, import_id, mapping, account_id, picks)?;
    ctx.check_cancelled()?;
    let d = l.db("transactions")?;
    let c = |role: &str, n: &str| d.col_id(role, &[n]);
    let (dt, am, acct, cat, memo, imp, tr) = (
        c("txn.date", "Date"),
        c("txn.amount", "Amount"),
        c("txn.account", "Account"),
        c("txn.category", "Category"),
        c("txn.memo", "Memo"),
        c("txn.import_id", "Import ID"),
        c("txn.transfer", "Transfer"),
    );
    let raw = d
        .col_id("txn.raw", &[])
        .unwrap_or_else(|| d.title_id().to_owned());
    // Status/select cells hold option ids; resolve them once by option key (renamed options still match).
    let cleared_col = d.col("txn.cleared", &["Cleared"]);
    let cleared_opt = |want: &str| cleared_col.and_then(|p| option_for_key(p, want, CLEARED));
    let (opt_cleared, opt_uncleared) = (cleared_opt("cleared"), cleared_opt("uncleared"));
    let source = d
        .col("txn.source", &["Source"])
        .and_then(|p| option_for_key(p, "import", TXN_SOURCES).map(|o| (p.id.clone(), o)));
    let payee_col = d.col_id("txn.payee", &["Payee"]);
    // The clean payee of a row (a rule's rename, a payee alias or the user's edit) is kept as a Payee relation; the
    // title keeps the bank's description. Payee rows by lower-case name, created once per name.
    let mut payee_ids: HashMap<String, String> = l
        .dbs
        .get("payees")
        .map(|p| {
            p.rows
                .iter()
                .map(|r| (p.title(r).trim().to_lowercase(), r.id.clone()))
                .collect()
        })
        .unwrap_or_default();
    let reviewed = d.col_id("txn.reviewed", &["Reviewed"]);
    let skip: HashSet<usize> = skip.iter().copied().collect();
    let mut rows = Vec::new();
    let mut pairs = Vec::new();
    // The file's row index of each inserted row (its other half may be a row of the same file).
    let mut indexes: Vec<usize> = Vec::new();
    let mut parts: Vec<Vec<PreviewSplitDto>> = Vec::new();
    let mut skipped = 0usize;
    // The first statement into an empty account with no opening balance sets the opening balance from the file's
    // closing balance (OFX `<LEDGERBAL>`), so the account then shows what the bank shows.
    let fresh = !l.txns.iter().any(|t| t.account_id == account_id)
        && l.accounts
            .iter()
            .any(|a| a.id == account_id && a.opening_balance.is_zero());
    let mut through_statement = Decimal::ZERO;
    let statement_date = preview
        .statement
        .as_ref()
        .and_then(|st| st.as_of.as_deref())
        .and_then(|d| NaiveDate::parse_from_str(d, "%Y-%m-%d").ok());
    for r in &preview.rows {
        if skip.contains(&r.idx) || r.duplicate_of.is_some() {
            skipped += 1;
            continue;
        }
        if let (Some(sd), Ok(day), Ok(a)) = (
            statement_date,
            NaiveDate::parse_from_str(&r.date, "%Y-%m-%d"),
            r.amount.parse::<Decimal>(),
        ) && day <= sd
        {
            through_statement += a;
        }
        let o = overrides.get(&r.idx);
        let account = r.account_id.as_deref().unwrap_or(account_id);
        let cur = l.currency_of(account);
        let mut v = BTreeMap::new();
        v.insert(raw.clone(), CellValue::text(&r.raw_payee));
        let payee = o
            .and_then(|o| o.payee.clone())
            .unwrap_or_else(|| r.payee.clone());
        let payee = payee.trim();
        if let Some(col) = &payee_col
            && !payee.is_empty()
            && payee != emp_finance::payee::clean(&r.raw_payee)
        {
            let key = payee.to_lowercase();
            let id = match payee_ids.get(&key) {
                Some(id) => Some(id.clone()),
                None => {
                    let id = payee_row(store, &l, payee)?;
                    if let Some(id) = &id {
                        payee_ids.insert(key, id.clone());
                    }
                    id
                }
            };
            if let Some(id) = id {
                v.insert(col.clone(), rel_cell(Some(&id)));
            }
        }
        if let Some(p) = &dt {
            v.insert(
                p.clone(),
                CellValue::Date {
                    v: Some(emp_store::dbmodel::DateValue {
                        start: r.date.clone(),
                        end: None,
                        time: false,
                        tz: None,
                    }),
                },
            );
        }
        if let Some(p) = &am {
            v.insert(
                p.clone(),
                CellValue::Money {
                    v: Some(r.amount.clone()),
                    cur: cur.clone(),
                },
            );
        }
        if let Some(p) = &acct {
            v.insert(
                p.clone(),
                CellValue::Relation {
                    v: vec![account.to_owned()],
                },
            );
        }
        let chosen = o.and_then(|o| o.category_id.clone());
        // The file's split lines become the row's split parts, unless the user picked one category for the row.
        parts.push(if chosen.is_none() && !r.splits.is_empty() {
            r.splits.clone()
        } else {
            Vec::new()
        });
        let category = chosen.or_else(|| r.category_id.clone());
        if let (Some(p), Some(cid)) = (&cat, category) {
            v.insert(p.clone(), CellValue::Relation { v: vec![cid] });
        }
        if let (Some(p), false) = (&memo, r.memo.is_empty()) {
            v.insert(p.clone(), CellValue::text(&r.memo));
        }
        if let Some(p) = &imp {
            v.insert(p.clone(), CellValue::text(&r.import_key));
        }
        let status = if r.cleared {
            &opt_cleared
        } else {
            &opt_uncleared
        };
        if let (Some(p), Some(opt)) = (cleared_col, status) {
            v.insert(
                p.id.clone(),
                CellValue::Status {
                    v: Some(opt.clone()),
                },
            );
        }
        if let Some((p, opt)) = &source {
            v.insert(
                p.clone(),
                CellValue::Select {
                    v: Some(opt.clone()),
                },
            );
        }
        if let Some(p) = &reviewed {
            v.insert(p.clone(), CellValue::Check { v: false });
        }
        pairs.push(r.transfer_pair.clone());
        indexes.push(r.idx);
        rows.push(v);
    }
    ctx.report(1, 3, Some("Saving"));
    let mut ids = Vec::new();
    for chunk in rows.chunks(1_000) {
        ctx.check_cancelled()?;
        ids.extend(store.db_rows_insert_bulk(d.id(), chunk.to_vec(), None)?);
    }
    // Split parts (fix round 2C, MO-16): one row per file split line, linked to its parent like `txn_split`'s
    // parts — same date, account, status and bank text, the line's category, and its memo. A line whose category
    // text matches nothing stays uncategorised (the split dialog can pick one) and keeps the text in its memo.
    let split_parent = c("txn.split_parent", "Split parent");
    let mut part_rows = Vec::new();
    if let Some(sp) = &split_parent {
        for ((parent, row), lines) in ids.iter().zip(&rows).zip(&parts) {
            // A part is in its transaction's currency.
            let cur = match am.as_ref().and_then(|p| row.get(p)) {
                Some(CellValue::Money { cur, .. }) => cur.clone(),
                _ => l.currency.clone(),
            };
            for line in lines {
                let mut v = BTreeMap::new();
                for col in [
                    Some(&raw),
                    dt.as_ref(),
                    acct.as_ref(),
                    cleared_col.map(|p| &p.id),
                    source.as_ref().map(|(p, _)| p),
                ]
                .into_iter()
                .flatten()
                {
                    if let Some(cell) = row.get(col) {
                        v.insert(col.clone(), cell.clone());
                    }
                }
                if let Some(p) = &am {
                    v.insert(
                        p.clone(),
                        CellValue::Money {
                            v: Some(line.amount.clone()),
                            cur: cur.clone(),
                        },
                    );
                }
                if let (Some(p), Some(cid)) = (&cat, &line.category_id) {
                    v.insert(p.clone(), rel_cell(Some(cid)));
                }
                let note = match (&line.category_id, line.label.trim(), line.memo.as_deref()) {
                    (None, l, Some(m)) if !l.is_empty() => Some(format!("{l} · {m}")),
                    (None, l, None) if !l.is_empty() => Some(l.to_owned()),
                    (_, _, m) => m.map(str::to_owned),
                };
                if let (Some(p), Some(n)) = (&memo, note) {
                    v.insert(p.clone(), CellValue::text(&n));
                }
                v.insert(sp.clone(), rel_cell(Some(parent)));
                if let Some(p) = &reviewed {
                    v.insert(p.clone(), CellValue::Check { v: false });
                }
                part_rows.push(v);
            }
        }
    }
    let mut undo_ids = ids.clone();
    for chunk in part_rows.chunks(1_000) {
        ctx.check_cancelled()?;
        undo_ids.extend(store.db_rows_insert_bulk(d.id(), chunk.to_vec(), None)?);
    }
    ctx.report(2, 3, Some("Linking transfers"));
    let mut linked = 0usize;
    if let Some(tp) = &tr {
        let mut updates = Vec::new();
        let by_index: HashMap<usize, &String> = indexes.iter().copied().zip(&ids).collect();
        for ((id, pair), idx) in ids.iter().zip(&pairs).zip(&indexes) {
            // Both halves are in the file: linked once, when the later one comes; not at all when one was left out.
            let inside = match pair.as_deref().and_then(|p| p.strip_prefix('#')) {
                Some(n) => match n
                    .parse::<usize>()
                    .ok()
                    .and_then(|n| Some((n, by_index.get(&n)?)))
                {
                    Some((n, other)) if n < *idx => Some((*other).clone()),
                    _ => continue,
                },
                None => None,
            };
            if let Some(other) = &inside.or_else(|| pair.clone()) {
                updates.push(RowUpdate::one(
                    id,
                    tp,
                    Some(CellValue::Relation {
                        v: vec![other.clone()],
                    }),
                ));
                updates.push(RowUpdate::one(
                    other,
                    tp,
                    Some(CellValue::Relation {
                        v: vec![id.clone()],
                    }),
                ));
                linked += 1;
            }
        }
        for chunk in updates.chunks(1_000) {
            store.db_rows_update(chunk.to_vec())?;
        }
    }
    let mut opening = None;
    if fresh
        && statement_date.is_some()
        && let Some(st) = &preview.statement
        && let Ok(closing) = st.balance.parse::<Decimal>()
        && let Some(col) = l
            .db("accounts")?
            .col_id("acct.opening", &["Opening balance"])
    {
        // Banks print a card or loan balance either way round (−1,063.59 or 1,063.59 owed); for a liability it is
        // always an amount owed, so count it as negative (as `reconcile.ts` reads the statement figure).
        let liability = l
            .accounts
            .iter()
            .find(|a| a.id == account_id)
            .is_some_and(|a| a.kind.is_liability());
        let closing = if liability { -closing.abs() } else { closing };
        let value = closing - through_statement;
        if !value.is_zero() {
            store.db_rows_update(vec![RowUpdate::one(
                account_id,
                &col,
                Some(money_cell(value, &l.currency_of(account_id))),
            )])?;
            opening = Some(m2(value));
        }
    }
    if let (Some(name), Some(fp)) = (save_profile_as, &fingerprint) {
        // Saving the same layout again keeps its id; the account is the one this file went into.
        let id = profile_of(store, fp)?.map_or_else(emp_store::model::ids::new_id, |p| p.id);
        let profile = ImportProfile {
            id,
            name: name.trim().to_owned(),
            mapping: mapping.clone(),
            account_id: Some(account_id.to_owned()),
            accounts: preview
                .file_accounts
                .iter()
                .filter(|f| f.account_id.is_some() || f.left_out)
                .map(|f| (f.name.clone(), f.account_id.clone()))
                .collect(),
        };
        store.kv_set_any(PROFILES_NS, fp, json!(profile), None)?;
    }
    let undo_id = emp_store::model::ids::new_id();
    super::ics::save_row_undo(store, &undo_id, &undo_ids)?;
    ctx.report(3, 3, Some("Done"));
    let mut out = json!({ "inserted": ids.len(), "skipped": skipped, "transfersLinked": linked, "importId": undo_id });
    if let Some(o) = opening {
        out["openingBalance"] = json!(o);
    }
    Ok((undo_id, out))
}

// ───────────────────────────────────────────────────────────────────────────── rules

/// An `{ instanceId }` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InstanceReq {
    instance_id: String,
}

/// `finance_rules_list({ instanceId }) → Rule[]` (priority order).
#[tauri::command]
pub async fn finance_rules_list(app: AppHandle, req: InstanceReq) -> ApiResult<Vec<Rule>> {
    validate::id("instanceId", &req.instance_id)?;
    blocking(move || {
        let store = app.state::<AppState>().session()?;
        let mut rules = rules_of(&store, &req.instance_id)?;
        rules.sort_by_key(|r| r.priority);
        Ok(rules)
    })
    .await
}

/// A rule as sent by `finance_rule_upsert` (`id` optional, no `timesApplied`).
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RuleInput {
    #[serde(default)]
    id: Option<String>,
    name: String,
    priority: i64,
    when: emp_finance::rules::When,
    then: emp_finance::rules::Then,
    #[serde(rename = "continue")]
    continue_: bool,
}

/// `finance_rule_upsert` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RuleUpsertReq {
    instance_id: String,
    rule: RuleInput,
}

/// `finance_rule_upsert({ instanceId, rule }) → Rule` (regexes are size-limited; invalid rules are rejected).
#[tauri::command]
pub async fn finance_rule_upsert(app: AppHandle, req: RuleUpsertReq) -> ApiResult<Rule> {
    validate::id("instanceId", &req.instance_id)?;
    validate::opt_id("rule.id", req.rule.id.as_deref())?;
    validate::title("rule.name", &req.rule.name)?;
    validate::list_len("rule.when.all", req.rule.when.all.len(), 32)?;
    blocking(move || {
        let store = app.state::<AppState>().session()?;
        let mut rules = rules_of(&store, &req.instance_id)?;
        let id = req
            .rule
            .id
            .clone()
            .unwrap_or_else(emp_store::model::ids::new_id);
        let times = rules
            .iter()
            .find(|r| r.id == id)
            .map_or(0, |r| r.times_applied);
        let rule = Rule {
            id: id.clone(),
            name: req.rule.name,
            priority: req.rule.priority,
            when: req.rule.when,
            then: req.rule.then,
            continue_: req.rule.continue_,
            times_applied: times,
        };
        emp_finance::rules::validate_rule(&rule).map_err(fin_err)?;
        match rules.iter_mut().find(|r| r.id == id) {
            Some(r) => *r = rule.clone(),
            None => {
                if rules.len() >= MAX_RULES {
                    return Err(ApiError::invalid("rule", "too many rules"));
                }
                rules.push(rule.clone());
            }
        }
        store.kv_set_any(RULES_NS, &req.instance_id, json!(rules), None)?;
        Ok(rule)
    })
    .await
}

/// `finance_rule_delete` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RuleDeleteReq {
    instance_id: String,
    id: String,
}

/// `finance_rule_delete({ instanceId, id }) → void`.
#[tauri::command]
pub async fn finance_rule_delete(app: AppHandle, req: RuleDeleteReq) -> ApiResult<()> {
    validate::id("instanceId", &req.instance_id)?;
    validate::id("id", &req.id)?;
    blocking(move || {
        let store = app.state::<AppState>().session()?;
        let mut rules = rules_of(&store, &req.instance_id)?;
        let n = rules.len();
        rules.retain(|r| r.id != req.id);
        if rules.len() == n {
            return Err(ApiError::not_found("rule"));
        }
        store.kv_set_any(RULES_NS, &req.instance_id, json!(rules), None)?;
        Ok(())
    })
    .await
}

/// `finance_rules_apply` request.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RulesApplyReq {
    instance_id: String,
    scope: RulesScope,
    dry_run: bool,
    on_event: tauri::ipc::JavaScriptChannelId,
}

/// Which transactions `finance_rules_apply` touches.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum RulesScope {
    /// Only uncategorised transactions.
    Uncategorized,
    /// Every transaction.
    All,
}

/// `finance_rules_apply({ instanceId, scope, dryRun, onEvent })` (job) ⇒ `{ changed, sample }`.
#[tauri::command]
pub async fn finance_rules_apply(
    webview: Webview,
    state: State<'_, AppState>,
    req: RulesApplyReq,
) -> ApiResult<JobRef> {
    validate::id("instanceId", &req.instance_id)?;
    let store = state.session()?;
    let sink = job_sink(&webview, &req.on_event);
    Ok(state
        .jobs
        .spawn("finance_rules_apply", true, store.now(), sink, move |ctx| {
            rules_apply(&store, ctx, &req.instance_id, req.scope, req.dry_run)
        }))
}

/// The body of `finance_rules_apply` (also called by tests): runs the rules over the ledger and, unless `dry_run`,
/// writes what they decide — the category, a renamed payee (a Payees row, created once per name) and a transfer link
/// to the matching amount in another account — and adds to each rule's `timesApplied`.
pub fn rules_apply(
    store: &Store,
    ctx: &crate::jobs::JobCtx,
    instance_id: &str,
    scope: RulesScope,
    dry_run: bool,
) -> ApiResult<Value> {
    let l = Ledger::load(store, instance_id)?;
    let mut rules = rules_of(store, instance_id)?;
    let set = RuleSet::compile(&rules).map_err(fin_err)?;
    let d = l.db("transactions")?;
    let cat = d.col_id("txn.category", &["Category"]);
    let payee_col = d.col_id("txn.payee", &["Payee"]);
    let transfer_col = d.col_id("txn.transfer", &["Transfer"]);
    let names: HashMap<&str, &str> = l
        .categories
        .iter()
        .map(|c| (c.id.as_str(), c.name.as_str()))
        .collect();
    let acct_name: HashMap<&str, &str> = l
        .accounts
        .iter()
        .map(|a| (a.id.as_str(), a.name.as_str()))
        .collect();
    // Payee rows by lower-case name, so a rename used many times creates its row once.
    let mut payee_ids: HashMap<String, String> = l
        .dbs
        .get("payees")
        .map(|p| {
            p.rows
                .iter()
                .map(|r| (p.title(r).trim().to_lowercase(), r.id.clone()))
                .collect()
        })
        .unwrap_or_default();
    // Counterparts already claimed by a transfer this run.
    let mut paired: HashSet<String> = HashSet::new();
    let mut updates: Vec<RowUpdate> = Vec::new();
    let mut sample = Vec::new();
    let mut applied: HashMap<String, u64> = HashMap::new();
    let mut changed = 0usize;
    let total = l.txns.len() as u64;
    for (i, t) in l.txns.iter().enumerate() {
        if i % 500 == 0 {
            ctx.check_cancelled()?;
            ctx.report(i as u64, total, Some("Matching"));
        }
        if t.is_transfer()
            || paired.contains(&t.id)
            || (scope == RulesScope::Uncategorized && t.category_id.is_some())
        {
            continue;
        }
        let o = set.apply(&RuleTxn {
            payee: &t.payee,
            raw: &t.raw,
            memo: &t.memo,
            amount: t.amount,
            account_id: &t.account_id,
            date: t.date,
        });
        if o.matched.is_empty() {
            continue;
        }
        let mut values: BTreeMap<String, Option<CellValue>> = BTreeMap::new();
        let mut what: Vec<String> = Vec::new();
        if let (Some(to), Some(col)) = (&o.category_id, &cat)
            && t.category_id.as_deref() != Some(to.as_str())
            && !t.has_splits
            && names.contains_key(to.as_str())
        {
            values.insert(
                col.clone(),
                Some(CellValue::Relation {
                    v: vec![to.clone()],
                }),
            );
            what.push(
                names
                    .get(to.as_str())
                    .copied()
                    .unwrap_or_default()
                    .to_owned(),
            );
        }
        if let (Some(name), Some(col)) = (
            o.rename_payee
                .as_deref()
                .map(str::trim)
                .filter(|n| !n.is_empty()),
            &payee_col,
        ) && name != t.payee
        {
            let key = name.to_lowercase();
            let id = match payee_ids.get(&key) {
                Some(id) => Some(id.clone()),
                None if dry_run => Some(String::new()),
                None => {
                    let id = payee_row(store, &l, name)?;
                    if let Some(id) = &id {
                        payee_ids.insert(key, id.clone());
                    }
                    id
                }
            };
            if let Some(id) = id {
                values.insert(col.clone(), Some(rel_cell(Some(&id))));
                what.push(format!("“{name}”"));
            }
        }
        if o.mark_transfer
            && let Some(col) = &transfer_col
        {
            // The matching amount, the other way, in another of the user's accounts within the transfer
            // window, not linked yet (closest date first).
            let counterpart = l
                .txns
                .iter()
                .filter(|c| {
                    c.account_id != t.account_id
                        && acct_name.contains_key(c.account_id.as_str())
                        && c.amount == -t.amount
                        && c.transfer_id.is_none()
                        && c.counts()
                        && c.split_parent.is_none()
                        && !paired.contains(&c.id)
                        && (c.date - t.date).num_days().abs()
                            <= emp_finance::transfers::TRANSFER_DAYS
                })
                .min_by_key(|c| ((c.date - t.date).num_days().abs(), c.id.clone()))
                .map(|c| (c.id.clone(), c.account_id.clone()));
            if let Some((cid, cacct)) = &counterpart {
                values.insert(col.clone(), Some(rel_cell(Some(cid))));
                updates.push(RowUpdate::one(cid, col, Some(rel_cell(Some(&t.id)))));
                paired.insert(cid.clone());
                let other = acct_name
                    .get(cacct.as_str())
                    .copied()
                    .unwrap_or("another account");
                what.push(if t.amount < Decimal::ZERO {
                    format!("transfer to {other}")
                } else {
                    format!("transfer from {other}")
                });
            }
        }
        if values.is_empty() {
            continue;
        }
        for r in &o.matched {
            *applied.entry(r.clone()).or_default() += 1;
        }
        changed += 1;
        if sample.len() < 20 {
            sample.push(json!({
                "rowId": t.id,
                "from": t.category_id.as_deref().and_then(|c| names.get(c)).copied(),
                "to": format!("{} → {}", t.payee, what.join(", ")),
            }));
        }
        updates.push(RowUpdate {
            id: t.id.clone(),
            values,
            base_rev: None,
        });
    }
    if !dry_run && changed > 0 {
        for chunk in updates.chunks(1_000) {
            ctx.check_cancelled()?;
            store.db_rows_update(chunk.to_vec())?;
        }
        for r in &mut rules {
            r.times_applied += applied.get(&r.id).copied().unwrap_or(0);
        }
        store.kv_set_any(RULES_NS, instance_id, json!(rules), None)?;
    }
    ctx.report(total, total, Some("Done"));
    Ok(json!({ "changed": changed, "sample": sample }))
}

// ───────────────────────────────────────────────────────────────────────────── recurring

/// One detected recurring series (IPC shape).
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecurringDto {
    payee: String,
    cadence: emp_finance::recurring::Cadence,
    amount: MoneyDto,
    next_due: String,
    confidence: f64,
    row_ids: Vec<String>,
    kind: emp_finance::recurring::RecurringKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    price_change: Option<Value>,
    /// The two days of a `semimonthly` series, 31 for the last day.
    #[serde(skip_serializing_if = "Option::is_none")]
    month_days: Option<[u32; 2]>,
}

/// `finance_recurring_detect({ instanceId }) → { payee, cadence, amount, nextDue, confidence, rowIds, priceChange? }[]`
/// (series already in *Recurring* are omitted).
#[tauri::command]
pub async fn finance_recurring_detect(
    app: AppHandle,
    req: InstanceReq,
) -> ApiResult<Vec<RecurringDto>> {
    validate::id("instanceId", &req.instance_id)?;
    blocking(move || {
        let store = app.state::<AppState>().session()?;
        let l = Ledger::load(&store, &req.instance_id)?;
        let today = local_today(&store);
        let known: HashSet<String> = l
            .dbs
            .get("recurring")
            .map(|d| {
                d.rows
                    .iter()
                    .map(|r| emp_finance::payee::payee_key(&d.title(r)))
                    .collect()
            })
            .unwrap_or_default();
        let txns: Vec<emp_finance::recurring::RecurringTxn> = l
            .txns
            .iter()
            .filter(|t| !t.is_transfer() && t.counts())
            .map(|t| emp_finance::recurring::RecurringTxn {
                id: t.id.clone(),
                date: t.date,
                amount: t.amount,
                payee: if t.payee.is_empty() {
                    t.raw.clone()
                } else {
                    t.payee.clone()
                },
            })
            .collect();
        let cal = HolidayCalendar::us_federal(today.year() - 1..=today.year() + 1);
        Ok(emp_finance::recurring::detect(&txns, &cal, Some(today))
            .into_iter()
            .filter(|c| !known.contains(&emp_finance::payee::payee_key(&c.payee)))
            .map(|c| RecurringDto {
                amount: MoneyDto::of(c.amount, &l.currency),
                next_due: c.next_due.to_string(),
                confidence: c.confidence,
                cadence: c.cadence,
                kind: c.kind,
                month_days: c.days.map(|d| [d.0, d.1]),
                price_change: c
                    .price_change
                    .map(|p| json!({ "from": s(p.from), "to": s(p.to) })),
                payee: c.payee,
                row_ids: c.row_ids,
            })
            .collect())
    })
    .await
}

/// One accepted recurring item.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AcceptItem {
    payee: String,
    cadence: String,
    amount: AcceptMoney,
    next_due: String,
    kind: String,
    /// The two days of `semimonthly`, 31 for the last day.
    #[serde(default)]
    month_days: Option<Vec<u32>>,
}

/// IPC `Money` on input.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AcceptMoney {
    amount: String,
    currency: String,
}

/// `finance_recurring_accept` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AcceptReq {
    instance_id: String,
    items: Vec<AcceptItem>,
}

/// The kinds a recurring item can be given (`RecurringItemKind`).
const RECURRING_KINDS: [&str; 4] = ["bill", "subscription", "income", "transfer"];

/// The RRULE of a cadence; `semimonthly` ("twice a month") needs its two days.
pub fn cadence_rule(cadence: &str, days: Option<&[u32]>) -> ApiResult<String> {
    if cadence != "semimonthly" {
        return cadence_rrule(cadence).map(str::to_owned);
    }
    match days {
        Some([a, b]) if a != b && (1..=31).contains(a) && (1..=31).contains(b) => {
            Ok(emp_finance::recurring::MonthDays(*a.min(b), *a.max(b)).rrule())
        }
        _ => Err(ApiError::invalid(
            "monthDays",
            "choose two different days of the month",
        )),
    }
}

/// The RRULE of a cadence that its first date says everything about.
pub fn cadence_rrule(cadence: &str) -> ApiResult<&'static str> {
    Ok(match cadence {
        "weekly" => "FREQ=WEEKLY",
        "biweekly" => "FREQ=WEEKLY;INTERVAL=2",
        "monthly" => "FREQ=MONTHLY",
        "quarterly" => "FREQ=MONTHLY;INTERVAL=3",
        "yearly" => "FREQ=YEARLY",
        _ => return Err(ApiError::invalid("items.cadence", "unknown cadence")),
    })
}

/// `finance_recurring_accept({ instanceId, items }) → { created }`: one *Recurring* row per item.
#[tauri::command]
pub async fn finance_recurring_accept(app: AppHandle, req: AcceptReq) -> ApiResult<Value> {
    validate::id("instanceId", &req.instance_id)?;
    if req.items.is_empty() {
        return Err(ApiError::invalid("items", "must not be empty"));
    }
    validate::list_len("items", req.items.len(), 500)?;
    for i in &req.items {
        validate::title("items.payee", &i.payee)?;
        cadence_rule(&i.cadence, i.month_days.as_deref())?;
        dec("items.amount.amount", &i.amount.amount)?;
        Currency::new(&i.amount.currency)
            .map_err(|_| ApiError::invalid("items.amount.currency", "invalid currency"))?;
        validate::ymd("items.nextDue", &i.next_due)?;
        if !RECURRING_KINDS.contains(&i.kind.as_str()) {
            return Err(ApiError::invalid(
                "items.kind",
                "must be bill, subscription, income or transfer",
            ));
        }
    }
    blocking(move || {
        let state = app.state::<AppState>();
        let store = state.session()?;
        let l = Ledger::load(&store, &req.instance_id)?;
        let d = l.db("recurring")?;
        let am = d.col_id("rec.amount", &["Amount"]);
        let sc = d.col_id("rec.schedule", &["Schedule"]);
        let kind = d.col("rec.kind", &["Kind"]).cloned();
        let account = d.col_id("rec.account", &["Account"]);
        let category = d.col_id("rec.category", &["Category"]);
        let mut rows = Vec::new();
        for i in &req.items {
            // Its account and category are those of the last payment it was found in, as in the browser mock: without the
            // account the forecast would take a card's bill out of Checking.
            let key = emp_finance::payee::payee_key(&i.payee);
            let last = l
                .txns
                .iter()
                .filter(|t| emp_finance::payee::payee_key(&t.payee) == key)
                .max_by_key(|t| t.date);
            let mut v = BTreeMap::new();
            v.insert(
                d.title_id().to_owned(),
                CellValue::Text {
                    v: rich(i.payee.trim()),
                },
            );
            if let Some(p) = &am {
                v.insert(
                    p.clone(),
                    CellValue::Money {
                        v: Some(i.amount.amount.clone()),
                        cur: i.amount.currency.clone(),
                    },
                );
            }
            if let Some(p) = &sc {
                v.insert(
                    p.clone(),
                    CellValue::Recurrence {
                        v: Some(RecurrenceValue {
                            rrule: cadence_rule(&i.cadence, i.month_days.as_deref())?,
                            dtstart: i.next_due.clone(),
                            tz: None,
                            mode: RecurrenceMode::Schedule,
                        }),
                    },
                );
            }
            if let Some(p) = &kind
                && let Some(opt) = option_for_key(p, &i.kind, REC_KINDS)
            {
                v.insert(p.id.clone(), option_cell(p, opt));
            }
            if let (Some(p), Some(t)) = (&account, last)
                && !t.account_id.is_empty()
            {
                v.insert(p.clone(), rel_cell(Some(&t.account_id)));
            }
            if let (Some(p), Some(c)) = (&category, last.and_then(|t| t.category_id.as_deref())) {
                v.insert(p.clone(), rel_cell(Some(c)));
            }
            rows.push(v);
        }
        let created = store.db_rows_insert_bulk(d.id(), rows, None)?;
        Ok(json!({ "created": created }))
    })
    .await
}

// ───────────────────────────────────────────────────────────────────────────── planning (pure)

/// `finance_debt_plan({ debts, strategy, extraMonthly, order?, startMonth }) → { strategies, schedule }`.
#[tauri::command]
pub async fn finance_debt_plan(
    app: AppHandle,
    req: emp_finance::debt::DebtPlanRequest,
) -> ApiResult<emp_finance::debt::DebtPlanResponse> {
    if req.debts.is_empty() {
        return Err(ApiError::invalid("debts", "must not be empty"));
    }
    validate::list_len("debts", req.debts.len(), 100)?;
    for d in &req.debts {
        validate::title("debts.name", &d.name)?;
        dec("debts.balance", &d.balance)?;
        dec("debts.aprPct", &d.apr_pct)?;
        dec("debts.minPayment", &d.min_payment)?;
    }
    dec("extraMonthly", &req.extra_monthly)?;
    blocking(move || {
        app.state::<AppState>().session()?;
        emp_finance::debt::plan(&req).map_err(fin_err)
    })
    .await
}

/// `finance_amortization({ principal, annualRatePct, termMonths, extraMonthly?, startDate }) → { payment,
/// totalInterest, payoffDate, rows }`.
#[tauri::command]
pub async fn finance_amortization(
    app: AppHandle,
    req: emp_finance::amortize::AmortizationRequest,
) -> ApiResult<emp_finance::amortize::Amortization> {
    dec("principal", &req.principal)?;
    dec("annualRatePct", &req.annual_rate_pct)?;
    if req.term_months == 0 || req.term_months > 1_200 {
        return Err(ApiError::invalid("termMonths", "must be 1–1200"));
    }
    if let Some(x) = &req.extra_monthly {
        dec("extraMonthly", x)?;
    }
    validate::ymd("startDate", &req.start_date)?;
    blocking(move || {
        app.state::<AppState>().session()?;
        emp_finance::amortize::schedule(&req).map_err(fin_err)
    })
    .await
}

/// `finance_goal_plan({ target, by, current, annualYieldPct }) → { monthlyRequired, onTrack }`.
#[tauri::command]
pub async fn finance_goal_plan(
    app: AppHandle,
    req: emp_finance::goals::GoalPlanRequest,
) -> ApiResult<emp_finance::goals::GoalPlan> {
    dec("target", &req.target)?;
    dec("current", &req.current)?;
    dec("annualYieldPct", &req.annual_yield_pct)?;
    validate::ymd("by", &req.by)?;
    if let Some(c) = &req.monthly_contribution {
        dec("monthlyContribution", c)?;
    }
    blocking(move || {
        let store = app.state::<AppState>().session()?;
        emp_finance::goals::plan(&req, local_today(&store)).map_err(fin_err)
    })
    .await
}

// ───────────────────────────────────────────────────────────────────────────── forecast

/// The days a recurring item falls on in `[from, to]`; `None` when it has no valid schedule.
///
/// Monthly and yearly rules on a day of the month are counted here, because a bill due on the 31st is paid on the last
/// day of a shorter month (RFC 5545 skips the month) and one due on 29 February on the 28th. Every other rule goes
/// through the app's recurrence engine.
#[must_use]
pub fn due_days(rv: &RecurrenceValue, from: NaiveDate, to: NaiveDate) -> Option<Vec<NaiveDate>> {
    let start_s = rv.dtstart.get(..10)?;
    let start = NaiveDate::parse_from_str(start_s, "%Y-%m-%d").ok()?;
    let rule = rv.rrule.trim().trim_start_matches("RRULE:");
    let (mut freq, mut interval, mut until, mut count) = (String::new(), 1i32, None, None);
    let mut on: Vec<u32> = Vec::new();
    let mut plain = true;
    let mut without_end: Vec<&str> = Vec::new();
    for part in rule.split(';').filter(|p| !p.trim().is_empty()) {
        let (k, v) = part.split_once('=')?;
        let v = v.trim();
        match k.trim().to_ascii_uppercase().as_str() {
            "FREQ" => freq = v.to_ascii_uppercase(),
            "INTERVAL" => interval = v.parse().ok().filter(|n| (1..=1000).contains(n))?,
            "UNTIL" => {
                until = Some(NaiveDate::parse_from_str(v.get(..8)?, "%Y%m%d").ok()?);
                continue;
            }
            "COUNT" => count = Some(v.parse::<usize>().ok()?),
            // The last day of the month (-1) is day 31 held to the month's length; other days from the end (-2) go to the
            // engine.
            "BYMONTHDAY" => match v
                .split(',')
                .map(|d| match d.trim() {
                    "-1" => Ok(31),
                    d => d.parse::<u32>(),
                })
                .collect()
            {
                Ok(d) => on = d,
                Err(_) => plain = false,
            },
            "WKST" => {}
            _ => plain = false,
        }
        without_end.push(part);
    }
    if !matches!(freq.as_str(), "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY") {
        return None;
    }
    let last = until.map_or(to, |u| u.min(to));
    let months = match freq.as_str() {
        "MONTHLY" => interval,
        // "Every year on the 15th" is the 15th of its month, not of all twelve.
        "YEARLY" if on.is_empty() || on == [start.day()] => interval * 12,
        _ => 0,
    };
    if !plain || months == 0 || on.iter().any(|d| !(1..=31).contains(d)) {
        let rule = without_end.join(";");
        let rule = emp_store::life::recurrence::Rule::parse(&rule, start_s, None).ok()?;
        let hms = |d: NaiveDate, h, m, s| d.and_hms_opt(h, m, s).unwrap_or_default();
        return Some(
            rule.between(hms(from, 0, 0, 0), hms(last, 23, 59, 59))
                .into_iter()
                .map(|t| t.date())
                .collect(),
        );
    }
    if on.is_empty() {
        on.push(start.day());
    }
    on.sort_unstable();
    let mut out = Vec::new();
    let mut seen = 0usize;
    let mut m = YearMonth::of(start);
    while m.first_day() <= last && count.is_none_or(|c| seen < c) {
        let mut days: Vec<NaiveDate> = on.iter().map(|d| m.day_clamped(*d)).collect();
        days.dedup();
        for d in days {
            if d < start || d > last || count.is_some_and(|c| seen >= c) {
                continue;
            }
            seen += 1;
            if d >= from {
                out.push(d);
            }
        }
        m = m.plus_months(months);
    }
    Some(out)
}

/// `finance_forecast` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ForecastReq {
    instance_id: String,
    horizon_days: u32,
    band: bool,
}

/// `finance_forecast` result.
#[derive(Debug, Default, Serialize)]
pub struct ForecastDto {
    t: Vec<String>,
    balance: Vec<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    p10: Option<Vec<f64>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    p90: Option<Vec<f64>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    threshold: Option<f64>,
    breaches: Vec<Value>,
}

/// The accounts a forecast adds up: open on-budget cash accounts in the ledger's currency.
fn forecast_accounts(l: &Ledger) -> Vec<&Account> {
    l.accounts
        .iter()
        .filter(|a| {
            a.kind.is_liquid()
                && a.on_budget
                && !a.closed
                && a.currency.code().eq_ignore_ascii_case(&l.currency)
        })
        .collect()
}

/// What a forecast projects before any everyday spending: the cash accounts and the recurring items on their days.
struct Scheduled {
    accounts: Vec<emp_finance::forecast::ForecastAccount>,
    /// The account everyday spending comes out of: the first checking account.
    spending: String,
    items: Vec<emp_finance::forecast::RecurringItem>,
    /// For each of `items`, the days it fell on in the last 90 days, also before it was entered.
    past: Vec<Vec<NaiveDate>>,
}

/// The days a schedule fell on in `[from, to]`, also before it was entered: its start is often the next due date.
fn past_days(rv: &RecurrenceValue, from: NaiveDate, to: NaiveDate) -> Vec<NaiveDate> {
    let Some(start) = rv
        .dtstart
        .get(..10)
        .and_then(|d| NaiveDate::parse_from_str(d, "%Y-%m-%d").ok())
    else {
        return Vec::new();
    };
    let next = due_days(rv, start, start + chrono::Duration::days(800));
    let Some(mut day) = next.and_then(|d| d.first().copied()) else {
        return Vec::new();
    };
    let part = |name: &str| {
        rv.rrule
            .split([';', ':'])
            .filter_map(|p| p.split_once('='))
            .find(|(k, _)| k.trim().eq_ignore_ascii_case(name))
            .map(|(_, v)| v.trim().to_ascii_uppercase())
    };
    let every: i32 = part("INTERVAL").and_then(|v| v.parse().ok()).unwrap_or(1);
    let every = every.clamp(1, 1000);
    let weeks = matches!(part("FREQ").as_deref(), Some("WEEKLY" | "DAILY"));
    // Whole years back (52 weeks for weekly rules) keep the pattern of days.
    while day > from {
        day = if weeks {
            day - chrono::Duration::days(364 * i64::from(every))
        } else {
            let year = day.year() - every;
            day.with_year(year)
                .or_else(|| NaiveDate::from_ymd_opt(year, 2, 28))
                .unwrap_or(from)
        };
    }
    let earlier = RecurrenceValue {
        rrule: rv
            .rrule
            .split(';')
            .filter(|p| !p.trim().to_ascii_uppercase().starts_with("COUNT="))
            .collect::<Vec<_>>()
            .join(";"),
        dtstart: day.to_string(),
        ..rv.clone()
    };
    due_days(&earlier, from, to).unwrap_or_default()
}

/// [`Scheduled`] for the `horizon_days` after `today`; `None` without a cash account.
fn scheduled(l: &Ledger, today: NaiveDate, horizon_days: u32) -> Option<Scheduled> {
    use emp_finance::forecast::{ForecastAccount, RecurringItem, Schedule};
    let cash = forecast_accounts(l);
    let first = cash.first()?;
    let accounts: Vec<ForecastAccount> = cash
        .iter()
        .map(|a| ForecastAccount {
            id: a.id.clone(),
            balance: l.balance(a, today),
            low_threshold: a.low_threshold,
        })
        .collect();
    let spending = cash
        .iter()
        .find(|a| a.kind == AccountType::Checking)
        .unwrap_or(first)
        .id
        .clone();
    let end = today + chrono::Duration::days(i64::from(horizon_days));
    let known = |id: &String| l.accounts.iter().any(|a| &a.id == id);
    // What is bought on a card of the budget comes out of the spending account, as everyday spending does: paying the
    // card off only settles it.
    let on_card = |id: &str| {
        l.accounts
            .iter()
            .any(|a| a.id == id && a.on_budget && a.kind.is_liability())
    };
    let mut items: Vec<RecurringItem> = Vec::new();
    let mut past = Vec::new();
    if let Some(d) = l.dbs.get("recurring") {
        let am = d.col_id("rec.amount", &["Amount"]);
        let sc = d.col_id("rec.schedule", &["Schedule"]);
        let ac = d.col_id("rec.account", &["Account"]);
        let to = d.col_id("rec.to_account", &["To account"]);
        let kind = d.col("rec.kind", &["Kind"]);
        for r in d.rows.iter() {
            let get = |c: &Option<String>| c.as_ref().and_then(|c| r.values.get(c));
            let Some(CellValue::Recurrence { v: Some(rv) }) = get(&sc) else {
                continue;
            };
            let (Some(dates), Some(amt)) = (
                due_days(rv, today + chrono::Duration::days(1), end),
                amount(get(&am)),
            ) else {
                continue;
            };
            let kind = recurring_kind(r, kind);
            let name = d.title(r);
            let account_id = rel(get(&ac))
                .filter(|id| known(id) && !on_card(id))
                .unwrap_or_else(|| spending.clone());
            // A transfer without a chosen destination goes to the first savings account of the forecast. One that
            // names an account outside it (a brokerage) leaves the forecast.
            let to_account = (kind == "transfer")
                .then(|| {
                    rel(get(&to)).filter(known).or_else(|| {
                        cash.iter()
                            .find(|a| a.kind == AccountType::Savings && a.id != account_id)
                            .map(|a| a.id.clone())
                    })
                })
                .flatten();
            if to_account.as_deref().is_some_and(on_card) {
                continue;
            }
            past.push(past_days(
                rv,
                today - chrono::Duration::days(93),
                today + chrono::Duration::days(4),
            ));
            items.push(RecurringItem {
                name,
                amount: signed(&kind, amt),
                account_id,
                to_account,
                schedule: Schedule::Dates { dates },
            });
        }
    }
    Some(Scheduled {
        accounts,
        spending,
        items,
        past,
    })
}

/// `finance_forecast` (testable body).
pub fn forecast(
    store: &Store,
    instance_id: &str,
    horizon_days: u32,
    band: bool,
) -> ApiResult<ForecastDto> {
    use emp_finance::forecast::{
        DEFAULT_SIMULATIONS, ForecastInput, ScheduledItem, cashflow, scheduled_rows,
    };
    let l = Ledger::load(store, instance_id)?;
    let today = local_today(store);
    // No cash account yet: nothing to project, as the browser mock answers.
    let Some(plan) = scheduled(&l, today, horizon_days) else {
        return Ok(ForecastDto::default());
    };
    let seed = {
        use std::hash::{Hash, Hasher};
        let mut h = std::collections::hash_map::DefaultHasher::new();
        store.vault_id().to_string().hash(&mut h);
        YearMonth::of(today).to_string().hash(&mut h);
        h.finish()
    };
    // What is spent from off-budget accounts, or in another currency, does not come out of these accounts.
    let outside: HashSet<&str> = l
        .accounts
        .iter()
        .filter(|a| !a.on_budget || !a.currency.code().eq_ignore_ascii_case(&l.currency))
        .map(|a| a.id.as_str())
        .collect();
    let history: Vec<Txn> = l
        .txns
        .iter()
        .filter(|t| (0..90).contains(&(today - t.date).num_days()))
        .filter(|t| !outside.contains(t.account_id.as_str()))
        .cloned()
        .collect();
    // An item paid from an account outside the forecast is not projected: its payments stay in what is spent.
    let paid_from_here: Vec<ScheduledItem<'_>> = plan
        .items
        .iter()
        .zip(&plan.past)
        .filter(|(i, _)| plan.accounts.iter().any(|a| a.id == i.account_id))
        .map(|(i, past)| ScheduledItem {
            name: &i.name,
            amount: i.amount,
            past: past.clone(),
        })
        .collect();
    let ids = scheduled_rows(&paid_from_here, &history, today);
    let fc = cashflow(&ForecastInput {
        today,
        horizon_days,
        accounts: &plan.accounts,
        spending_account: Some(&plan.spending),
        recurring: &plan.items,
        history: &history,
        categories: &l.categories,
        recurring_txn_ids: &ids,
        band,
        seed,
        simulations: DEFAULT_SIMULATIONS,
    })
    .map_err(fin_err)?;
    Ok(ForecastDto {
        t: fc.t.iter().map(ToString::to_string).collect(),
        balance: fc.balance,
        p10: fc.p10,
        p90: fc.p90,
        threshold: fc.threshold,
        breaches: fc
            .breaches
            .into_iter()
            .map(|b| {
                json!({ "date": b.date.to_string(), "accountId": b.account_id, "amount": s(b.amount),
                        "topOutflows": b.top_outflows })
            })
            .collect(),
    })
}

/// `finance_forecast({ instanceId, horizonDays, band }) → { t, balance, p10?, p90?, threshold?, breaches }` (on-budget
/// cash accounts; recurring items expanded, a transfer arriving in its other account; everyday spending without the
/// payments the schedule already projects, bootstrapped for the band).
#[tauri::command]
pub async fn finance_forecast(app: AppHandle, req: ForecastReq) -> ApiResult<ForecastDto> {
    validate::id("instanceId", &req.instance_id)?;
    if req.horizon_days == 0 || req.horizon_days > emp_finance::forecast::MAX_HORIZON_DAYS {
        return Err(ApiError::invalid("horizonDays", "must be 1–730"));
    }
    blocking(move || {
        let store = app.state::<AppState>().session()?;
        forecast(&store, &req.instance_id, req.horizon_days, req.band)
    })
    .await
}

// ───────────────────────────────────────────────────────────────────────────── ledger views (ULTRANOTE-1.0 §5)
//
// Money HQ reads compact, pre-computed views of the (cached) ledger instead of every row: balances, cleared
// balances and history are exact decimals computed here, select/status values travel as option keys, and writes
// take keys too (`finance_txns_update`, `finance_txn_create`, `finance_txn_split`, `finance_reconcile`,
// `finance_goal_upsert`, `finance_budget_assign_many`), so the frontend never handles generated option ids.

/// Days of daily balance history per account in [`finance_ledger`].
pub const HISTORY_DAYS: usize = 90;
/// Most rows per [`finance_txns_query`] window.
pub const MAX_TXN_WINDOW: usize = 1_000;
/// Most recent transactions in [`finance_ledger`].
pub const RECENT_TXNS: usize = 8;

/// Money with exactly two decimals ("12.50").
fn m2(d: Decimal) -> String {
    let mut d = d.round_dp(2);
    d.rescale(2);
    d.to_string()
}

/// `FinanceLedger.dbs`: the instance's database ids.
#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LedgerDbsDto {
    accounts: Option<String>,
    categories: Option<String>,
    transactions: Option<String>,
    recurring: Option<String>,
    goals: Option<String>,
    budgets: Option<String>,
    payees: Option<String>,
}

/// One account of [`FinanceLedgerDto`].
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LedgerAccountDto {
    id: String,
    name: String,
    #[serde(rename = "type")]
    kind: String,
    institution: String,
    /// ISO code as entered; empty means the base currency.
    currency: String,
    opening: String,
    apr: Option<f64>,
    min_payment: String,
    limit: Option<String>,
    on_budget: bool,
    low_threshold: Option<String>,
    reconciled: Option<String>,
    closed: bool,
    /// Balance as of today (future-dated rows excluded).
    balance: String,
    /// Cleared balance as of today: opening plus cleared and reconciled rows.
    cleared: String,
    /// End-of-day balances of the last [`HISTORY_DAYS`] days, oldest first (chart data).
    history: Vec<f64>,
}

/// One category of [`FinanceLedgerDto`].
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LedgerCategoryDto {
    id: String,
    name: String,
    group: String,
    color: String,
    icon: String,
    essential: bool,
    rollover: bool,
    target: String,
    is_income: bool,
}

/// One recurring item of [`FinanceLedgerDto`].
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LedgerRecurringDto {
    id: String,
    name: String,
    amount: String,
    rrule: String,
    dtstart: String,
    account_id: Option<String>,
    /// Where a transfer goes.
    #[serde(skip_serializing_if = "Option::is_none")]
    to_account_id: Option<String>,
    category_id: Option<String>,
    kind: String,
    autopay: bool,
    variable: bool,
    prev_amount: Option<String>,
    cancel_url: String,
}

/// One goal of [`FinanceLedgerDto`].
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LedgerGoalDto {
    id: String,
    name: String,
    kind: String,
    target: String,
    date: Option<String>,
    saved: String,
    account_id: Option<String>,
    priority: String,
    icon: String,
}

/// One transaction (top level, with its split parts nested).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LedgerTxnDto {
    id: String,
    rev: i64,
    date: String,
    payee: String,
    raw: String,
    memo: String,
    amount: String,
    account_id: Option<String>,
    category_id: Option<String>,
    transfer_id: Option<String>,
    /// The account of the other side of a transfer.
    transfer_account_id: Option<String>,
    split_parent: Option<String>,
    cleared: String,
    reviewed: Option<bool>,
    source: String,
    tags: Vec<String>,
    /// Receipts kept with it.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    receipts: Vec<emp_store::dbmodel::FileRef>,
    splits: Vec<LedgerTxnDto>,
}

/// `FinanceLedger.counts`.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LedgerCountsDto {
    txns: usize,
    to_review: Option<usize>,
    uncategorized: usize,
}

/// `finance_ledger` result.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FinanceLedgerDto {
    rev: String,
    currency: String,
    today: String,
    dbs: LedgerDbsDto,
    has_reviewed: bool,
    accounts: Vec<LedgerAccountDto>,
    categories: Vec<LedgerCategoryDto>,
    recurring: Vec<LedgerRecurringDto>,
    goals: Vec<LedgerGoalDto>,
    recent: Vec<LedgerTxnDto>,
    counts: LedgerCountsDto,
    /// Recurring and goal totals, summed here in decimals (3c perf P2-13).
    totals: LedgerTotalsDto,
}

/// [`FinanceLedgerDto::totals`] (decimal strings).
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LedgerTotalsDto {
    /// Bills, subscriptions and transfers per month.
    monthly_out: String,
    /// Scheduled income per month.
    monthly_in: String,
    /// Subscriptions per year.
    subscriptions_year: String,
    /// Every goal's target.
    goals_target: String,
    /// Saved toward them (each goal capped at its target; a goal linked to an account counts that account's
    /// balance).
    goals_saved: String,
    /// What the goals with a date still ahead need a month, together ([`emp_finance::goals::plan`] of each, a goal
    /// linked to an account earning [`GOAL_ACCOUNT_YIELD_PCT`]): the Goals screen's "Needs about … a month".
    goals_monthly: String,
}

/// The yield the Goals screen assumes for a goal linked to an account (savings), in percent; unlinked goals earn
/// nothing. The screen's per-goal plans ask `finance_goal_plan` with the same figure.
pub const GOAL_ACCOUNT_YIELD_PCT: &str = "4.1";

/// Occurrences per month of a recurrence rule (the Recurring screen's `perMonth`): daily 30.44, weekly 4.345,
/// yearly 1/12, else monthly, each divided by `INTERVAL`; a rule on several days counts each ("on the 1st and 15th").
fn per_month(rrule: &str) -> Decimal {
    let mut freq = "MONTHLY";
    let mut interval = Decimal::ONE;
    let mut days = Decimal::ONE;
    for part in rrule.trim_start_matches("RRULE:").split(';') {
        match part.split_once('=') {
            Some(("FREQ", f)) => freq = f,
            Some(("BYMONTHDAY" | "BYDAY", v)) => {
                days = Decimal::from(v.split(',').filter(|x| !x.trim().is_empty()).count().max(1));
            }
            Some(("INTERVAL", n)) => {
                if let Ok(n) = n.trim().parse::<u32>()
                    && n > 0
                {
                    interval = Decimal::from(n);
                }
            }
            _ => {}
        }
    }
    let base = match freq {
        "DAILY" => Decimal::new(3044, 2),
        "WEEKLY" => Decimal::new(4345, 3) * days,
        "YEARLY" => Decimal::ONE / Decimal::from(12),
        _ => days,
    };
    base / interval
}

fn ledger_totals(
    l: &Ledger,
    today: NaiveDate,
    recurring: &[LedgerRecurringDto],
    goals: &[LedgerGoalDto],
) -> LedgerTotalsDto {
    let (mut out, mut inc, mut subs) = (Decimal::ZERO, Decimal::ZERO, Decimal::ZERO);
    for r in recurring {
        let monthly = r.amount.parse::<Decimal>().unwrap_or_default().abs() * per_month(&r.rrule);
        match r.kind.as_str() {
            // Money moved to one's own savings is money the month cannot spend either ("Bills & transfers").
            "bill" | "transfer" => out += monthly,
            "subscription" => {
                out += monthly;
                subs += monthly * Decimal::from(12);
            }
            "income" => inc += monthly,
            _ => {}
        }
    }
    let (mut target, mut saved, mut monthly) = (Decimal::ZERO, Decimal::ZERO, Decimal::ZERO);
    for g in goals {
        let t = g.target.parse::<Decimal>().unwrap_or_default();
        let have = g
            .account_id
            .as_ref()
            .and_then(|id| l.accounts.iter().find(|a| &a.id == id))
            .map_or_else(
                || g.saved.parse::<Decimal>().unwrap_or_default(),
                |a| l.balance(a, today),
            );
        target += t;
        saved += have.min(t);
        // A date that has passed has no monthly plan (it would ask for the whole gap in one month).
        if let Some(by) = g
            .date
            .as_deref()
            .filter(|d| *d > today.to_string().as_str())
        {
            let req = emp_finance::goals::GoalPlanRequest {
                target: g.target.clone(),
                by: by.to_owned(),
                current: m2(have),
                annual_yield_pct: if g.account_id.is_some() {
                    GOAL_ACCOUNT_YIELD_PCT.to_owned()
                } else {
                    "0".to_owned()
                },
                monthly_contribution: None,
            };
            if let Ok(p) = emp_finance::goals::plan(&req, today) {
                monthly += p.monthly_required;
            }
        }
    }
    LedgerTotalsDto {
        monthly_out: s(out),
        monthly_in: s(inc),
        subscriptions_year: s(subs),
        goals_target: s(target),
        goals_saved: s(saved),
        goals_monthly: s(monthly),
    }
}

impl Ledger {
    /// A transaction's cleared key; split parts take their parent's.
    fn cleared_of(&self, t: &Txn) -> &str {
        let id = t.split_parent.as_deref().unwrap_or(&t.id);
        self.txn_meta
            .get(id)
            .or_else(|| self.txn_meta.get(&t.id))
            .map_or("uncleared", |m| m.cleared.as_str())
    }

    /// Cleared balance of `a` as of `as_of`: opening plus counted rows (split parts, not their parent) that are
    /// cleared or reconciled and dated on or before it — the reconcile figure.
    #[must_use]
    pub fn cleared_balance(&self, a: &Account, as_of: NaiveDate) -> Decimal {
        a.opening_balance
            + self
                .txns
                .iter()
                .filter(|t| t.account_id == a.id && t.counts() && t.date <= as_of)
                .filter(|t| self.cleared_of(t) != "uncleared")
                .map(|t| t.amount)
                .sum::<Decimal>()
    }

    /// Top-level transactions (split parts nested), newest first; rows with the same date keep database order.
    fn top_level(&self) -> Vec<&Txn> {
        let ids: HashSet<&str> = self.txns.iter().map(|t| t.id.as_str()).collect();
        let mut top: Vec<&Txn> = self
            .txns
            .iter()
            .filter(|t| t.split_parent.as_deref().is_none_or(|p| !ids.contains(p)))
            .collect();
        top.sort_by_key(|t| std::cmp::Reverse(t.date));
        top
    }

    fn txn_dto(
        &self,
        t: &Txn,
        parts: &HashMap<&str, Vec<&Txn>>,
        by_id: &HashMap<&str, &Txn>,
    ) -> LedgerTxnDto {
        let meta = self.txn_meta.get(&t.id).cloned().unwrap_or_default();
        LedgerTxnDto {
            id: t.id.clone(),
            rev: meta.rev,
            date: t.date.to_string(),
            payee: t.payee.clone(),
            raw: t.raw.clone(),
            memo: t.memo.clone(),
            amount: m2(t.amount),
            account_id: Some(t.account_id.clone()).filter(|s| !s.is_empty()),
            category_id: t.category_id.clone(),
            transfer_account_id: t
                .transfer_id
                .as_deref()
                .and_then(|o| by_id.get(o))
                .map(|o| o.account_id.clone())
                .filter(|s| !s.is_empty()),
            transfer_id: t.transfer_id.clone(),
            split_parent: t.split_parent.clone(),
            cleared: self.cleared_of(t).to_owned(),
            reviewed: meta.reviewed,
            source: meta.source,
            tags: meta.tags,
            receipts: meta.receipts,
            splits: parts
                .get(t.id.as_str())
                .map(|v| {
                    v.iter()
                        .map(|c| self.txn_dto(c, &HashMap::new(), by_id))
                        .collect()
                })
                .unwrap_or_default(),
        }
    }

    fn txn_index(&self) -> (HashMap<&str, Vec<&Txn>>, HashMap<&str, &Txn>) {
        let mut parts: HashMap<&str, Vec<&Txn>> = HashMap::new();
        for t in &self.txns {
            if let Some(p) = t.split_parent.as_deref() {
                parts.entry(p).or_default().push(t);
            }
        }
        (
            parts,
            self.txns.iter().map(|t| (t.id.as_str(), t)).collect(),
        )
    }

    fn has_reviewed(&self) -> bool {
        self.dbs
            .get("transactions")
            .is_some_and(|d| d.col_id("txn.reviewed", &["Reviewed"]).is_some())
    }

    /// Whether a top-level row still needs a category (not a transfer, not split).
    fn needs_category(t: &Txn) -> bool {
        t.category_id.is_none() && !t.is_transfer() && !t.has_splits
    }
}

/// End-of-day balances of `a` over the `days` days ending `today`, oldest first.
fn balance_history(l: &Ledger, a: &Account, today: NaiveDate, days: usize) -> Vec<f64> {
    let mut rows: Vec<&Txn> = l
        .txns
        .iter()
        .filter(|t| t.account_id == a.id && t.counts() && t.date <= today)
        .collect();
    rows.sort_by_key(|t| std::cmp::Reverse(t.date));
    let mut bal = l.balance(a, today);
    let mut out = Vec::with_capacity(days);
    let mut k = 0;
    for d in 0..days {
        let day = today - chrono::Duration::days(i64::try_from(d).unwrap_or(0));
        out.push(emp_finance::money::to_f64(bal));
        while k < rows.len() && rows[k].date >= day {
            bal -= rows[k].amount;
            k += 1;
        }
    }
    out.reverse();
    out
}

fn recurring_rows(l: &Ledger) -> Vec<LedgerRecurringDto> {
    let Some(d) = l.dbs.get("recurring") else {
        return Vec::new();
    };
    let am = d.col_id("rec.amount", &["Amount"]);
    let sched = d.col_id("rec.schedule", &["Schedule"]);
    let acct = d.col_id("rec.account", &["Account"]);
    let to_acct = d.col_id("rec.to_account", &["To account"]);
    let cat = d.col_id("rec.category", &["Category"]);
    let kind = d.col("rec.kind", &["Kind"]);
    let auto = d.col_id("rec.autopay", &["Autopay"]);
    let var = d
        .col_id("rec.variable", &[])
        .or_else(|| d.keyed_id("variable", &["Variable"]));
    let prev = d.col_id("rec.prev_amount", &[]);
    let cancel = d
        .col_id("rec.cancel_url", &[])
        .or_else(|| d.keyed_id("cancel_url", &[]));
    let get = |r: &RowDto, c: &Option<String>| c.as_ref().and_then(|c| r.values.get(c)).cloned();
    d.rows
        .iter()
        .map(|r| {
            let (rrule, dtstart) = match get(r, &sched) {
                Some(CellValue::Recurrence { v: Some(rv) }) => (
                    rv.rrule.trim_start_matches("RRULE:").to_owned(),
                    rv.dtstart.get(..10).unwrap_or_default().to_owned(),
                ),
                _ => ("FREQ=MONTHLY".to_owned(), String::new()),
            };
            let kind = recurring_kind(r, kind);
            LedgerRecurringDto {
                id: r.id.clone(),
                name: d.title(r),
                amount: m2(signed(
                    &kind,
                    amount(get(r, &am).as_ref()).unwrap_or_default(),
                )),
                rrule,
                dtstart,
                account_id: rel(get(r, &acct).as_ref()),
                to_account_id: rel(get(r, &to_acct).as_ref()),
                category_id: rel(get(r, &cat).as_ref()),
                kind,
                autopay: check(get(r, &auto).as_ref()),
                variable: check(get(r, &var).as_ref()),
                prev_amount: amount(get(r, &prev).as_ref()).map(m2),
                cancel_url: text(get(r, &cancel).as_ref()),
            }
        })
        .collect()
}

fn goal_rows(l: &Ledger) -> Vec<LedgerGoalDto> {
    let Some(d) = l.dbs.get("goals") else {
        return Vec::new();
    };
    let kind = d.col("goal.kind", &["Kind", "Type"]);
    let target = d.col_id("goal.target", &["Target"]);
    let date_c = d.col_id("goal.date", &["Target date"]);
    let saved = d.col_id("goal.saved", &["Saved"]);
    let acct = d.col_id("goal.account", &["Account"]);
    let prio = d
        .col("goal.priority", &[])
        .or_else(|| d.keyed("priority", &["Priority"]));
    let icon = d.col_id("goal.icon", &[]);
    let get = |r: &RowDto, c: &Option<String>| c.as_ref().and_then(|c| r.values.get(c)).cloned();
    d.rows
        .iter()
        .map(|r| LedgerGoalDto {
            id: r.id.clone(),
            name: d.title(r),
            kind: option_key(r, kind, GOAL_KINDS).unwrap_or_else(|| "savings".into()),
            target: m2(amount(get(r, &target).as_ref()).unwrap_or_default()),
            date: date(get(r, &date_c).as_ref()).map(|x| x.to_string()),
            saved: m2(amount(get(r, &saved).as_ref()).unwrap_or_default()),
            account_id: rel(get(r, &acct).as_ref()),
            priority: option_key(r, prio, PRIORITIES).unwrap_or_else(|| "medium".into()),
            icon: Some(text(get(r, &icon).as_ref()))
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "target".into()),
        })
        .collect()
}

/// `finance_ledger` over a loaded ledger (pure).
#[must_use]
pub fn ledger_view(l: &Ledger, today: NaiveDate) -> FinanceLedgerDto {
    let id_of = |k: &str| l.dbs.get(k).map(|d| d.id().to_owned());
    let accounts = l
        .accounts
        .iter()
        .map(|a| {
            let meta = l.acct_meta.get(&a.id).cloned().unwrap_or_default();
            LedgerAccountDto {
                id: a.id.clone(),
                name: Some(a.name.clone())
                    .filter(|n| !n.trim().is_empty())
                    .unwrap_or_else(|| "Untitled account".into()),
                kind: meta.kind,
                institution: meta.institution,
                currency: if meta.currency.is_empty() {
                    String::new()
                } else {
                    a.currency.code().to_owned()
                },
                opening: m2(a.opening_balance),
                apr: a.apr_pct.map(emp_finance::money::to_f64),
                min_payment: m2(a.min_payment.unwrap_or_default()),
                limit: a.credit_limit.map(m2),
                on_budget: a.on_budget,
                low_threshold: a.low_threshold.map(m2),
                reconciled: meta.reconciled.map(|d| d.to_string()),
                closed: a.closed,
                balance: m2(l.balance(a, today)),
                cleared: m2(l.cleared_balance(a, today)),
                history: balance_history(l, a, today, HISTORY_DAYS),
            }
        })
        .collect();
    let categories = l
        .categories
        .iter()
        .map(|c| {
            let meta = l.cat_meta.get(&c.id).cloned().unwrap_or_default();
            LedgerCategoryDto {
                id: c.id.clone(),
                name: Some(c.name.clone())
                    .filter(|n| !n.trim().is_empty())
                    .unwrap_or_else(|| "Untitled".into()),
                group: Some(c.group.clone())
                    .filter(|g| !g.is_empty())
                    .unwrap_or_else(|| "Everyday".into()),
                color: meta.color,
                icon: Some(meta.icon)
                    .filter(|i| !i.is_empty())
                    .unwrap_or_else(|| "circle-dollar-sign".into()),
                essential: c.essential,
                rollover: c.rollover,
                target: m2(meta.target),
                is_income: c.is_income,
            }
        })
        .collect();
    let top = l.top_level();
    let (parts, by_id) = l.txn_index();
    let has_reviewed = l.has_reviewed();
    let recurring = recurring_rows(l);
    let goals = goal_rows(l);
    let totals = ledger_totals(l, today, &recurring, &goals);
    FinanceLedgerDto {
        rev: l.rev.clone(),
        currency: l.currency.clone(),
        today: today.to_string(),
        dbs: LedgerDbsDto {
            accounts: id_of("accounts"),
            categories: id_of("categories"),
            transactions: id_of("transactions"),
            recurring: id_of("recurring"),
            goals: id_of("goals"),
            budgets: id_of("budgets"),
            payees: id_of("payees"),
        },
        has_reviewed,
        accounts,
        categories,
        recurring,
        goals,
        totals,
        recent: top
            .iter()
            .take(RECENT_TXNS)
            .map(|t| l.txn_dto(t, &parts, &by_id))
            .collect(),
        counts: LedgerCountsDto {
            txns: top.len(),
            to_review: has_reviewed.then(|| {
                top.iter()
                    .filter(|t| l.txn_meta.get(&t.id).and_then(|m| m.reviewed) == Some(false))
                    .count()
            }),
            uncategorized: top.iter().filter(|t| Ledger::needs_category(t)).count(),
        },
    }
}

/// `finance_ledger({ instanceId }) → FinanceLedger`: accounts with exact balances, cleared balances and 90-day
/// history, categories, recurring items, goals, the latest transactions and the review counts — one cached ledger
/// build instead of every row of five databases over IPC.
#[tauri::command]
pub async fn finance_ledger(
    app: AppHandle,
    req: InstanceReq,
) -> ApiResult<FrameRead<FinanceLedgerDto>> {
    validate::id("instanceId", &req.instance_id)?;
    blocking(move || {
        let state = app.state::<AppState>();
        let store = state.session()?;
        ledger_read(&store, &req.instance_id)
    })
    .await
}

/// [`finance_ledger`] over `store`, from the stored first-frame view like [`overview_read`].
fn ledger_read(store: &Store, instance_id: &str) -> ApiResult<FrameRead<FinanceLedgerDto>> {
    let inputs = json!({});
    if let Some(v) = frame_view(store, instance_id, FRAME_LEDGER, &inputs) {
        return Ok(FrameRead::Stored(v));
    }
    let l = Ledger::load(store, instance_id)?;
    let view = ledger_view_cached(instance_id, &l, local_today(store));
    if portfolio_instance_for(store, instance_id)
        .ok()
        .flatten()
        .is_none()
    {
        keep_frame_view(store, instance_id, FRAME_LEDGER, &l.rev, inputs, &view);
    }
    Ok(FrameRead::Computed(view))
}

// ───────────────────────────────────────────────────────────────────────────── first-frame views (3d M1)

/// kv namespace of the stored first-frame views (key: `<kind>:<instance id>`): what Money's Overview shows first
/// — the ledger view, the month's overview and the net worth series — each with what it was computed from. A Money
/// visit right after a start no longer waits for the cold ledger build (~250–300 ms at 20k transactions, 1.0 brief
/// §5: Overview ≤ 300 ms): while the ledger is not built yet, a stored view computed from exactly the same data (the
/// same ledger revision: every Money database's data and schema revision and the base currency), on the same day,
/// from the same inputs, is the answer. Nothing is served when an Investments app feeds net worth (prices move without
/// a database change), nor a view stored by another build of the app ([`FRAME_BUILD`]). Encrypted like every kv value.
pub const FRAME_NS: &str = "fin.frame";
const FRAME_LEDGER: &str = "ledger";
const FRAME_OVERVIEW: &str = "overview";
const FRAME_NETWORTH: &str = "networth";

/// Format of the stored first-frame views and the Home glance snapshot: bump it when what they hold, or how a figure
/// in them is computed, changes.
const FRAME_FORMAT: u32 = 3;

/// The build that computed a stored view: the app version, [`FRAME_FORMAT`] and this executable's size and
/// modification time. A view stored by any other build (an update, a rebuild with a fixed figure or a new field) is
/// never served as the first frame: an update's first Money visit computes, and Home's glance counts as stale.
static FRAME_BUILD: LazyLock<String> = LazyLock::new(|| {
    let exe = std::env::current_exe()
        .and_then(std::fs::metadata)
        .map(|m| {
            let mtime = m
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map_or(0, |d| d.as_millis());
            format!("{}.{mtime}", m.len())
        })
        .unwrap_or_default();
    format!("{}+{FRAME_FORMAT}+{exe}", env!("CARGO_PKG_VERSION"))
});

/// A read answered from its stored first-frame view or computed now: both serialize to the same JSON.
#[derive(Debug, Serialize)]
#[serde(untagged)]
pub enum FrameRead<T> {
    /// Computed now.
    Computed(T),
    /// The stored view (computed from the same data earlier).
    Stored(Value),
}

/// A stored first-frame view.
#[derive(Debug, Serialize, Deserialize)]
struct FrameView {
    /// [`FRAME_BUILD`] of the build that computed it (views from before it was recorded fail to read: not served).
    build: String,
    /// [`Ledger::rev`] of the data it was computed from.
    rev: String,
    /// The day it was computed for.
    day: NaiveDate,
    /// The request and the other inputs it was computed from.
    inputs: Value,
    /// The answer as sent.
    value: Value,
}

/// What is stored per view in this process (`rev|day|inputs` hashed): an unchanged view is not written again. Holds
/// no figures.
static FRAME_STORED: LazyLock<Mutex<HashMap<String, String>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

fn frame_key(kind: &str, instance_id: &str) -> String {
    format!("{kind}:{instance_id}")
}

/// FNV-1a over what a view was computed from (for [`FRAME_STORED`]).
fn frame_sig(rev: &str, day: NaiveDate, inputs: &Value) -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in format!("{rev}|{day}|{inputs}").bytes() {
        h ^= u64::from(b);
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    format!("{h:016x}")
}

/// The ledger revision of the data now, read before computing a view (so a view is never labelled with a revision
/// newer than its data).
fn frame_rev(store: &Store, instance_id: &str) -> Option<String> {
    ledger_fingerprint(store, instance_id)
        .ok()
        .map(|k| ledger_rev(&k))
}

/// The stored view of `kind` when it is exactly what would be computed now (see [`FRAME_NS`]); only while the ledger
/// is not in memory (once it is, computing takes a few milliseconds).
fn frame_view(store: &Store, instance_id: &str, kind: &str, inputs: &Value) -> Option<Value> {
    let key = ledger_fingerprint(store, instance_id).ok()?;
    if cached_ledger(instance_id, &key).is_some() {
        return None;
    }
    if portfolio_instance_for(store, instance_id).ok()?.is_some() {
        return None;
    }
    let stored: FrameView = serde_json::from_value(
        store
            .kv_get_any(FRAME_NS, &frame_key(kind, instance_id))
            .ok()??,
    )
    .ok()?;
    (stored.build == *FRAME_BUILD
        && stored.rev == ledger_rev(&key)
        && stored.day == local_today(store)
        && &stored.inputs == inputs)
        .then_some(stored.value)
}

/// Stores `value` as the first-frame view of `kind`, computed from the data at `rev` (best effort; written only when
/// what it was computed from changed).
fn keep_frame_view<T: Serialize>(
    store: &Store,
    instance_id: &str,
    kind: &str,
    rev: &str,
    inputs: Value,
    value: &T,
) {
    let epoch = cache_epoch();
    let day = local_today(store);
    let key = frame_key(kind, instance_id);
    let sig = frame_sig(rev, day, &inputs);
    if FRAME_STORED.lock().get(&key) == Some(&sig) {
        return;
    }
    let Ok(value) = serde_json::to_value(value) else {
        return;
    };
    let view = FrameView {
        build: FRAME_BUILD.clone(),
        rev: rev.to_owned(),
        day,
        inputs,
        value,
    };
    let stored = serde_json::to_value(&view).map_err(|_| ()).and_then(|v| {
        store.kv_set_any(FRAME_NS, &key, v, None).map_err(|e| {
            tracing::debug!(code = e.code(), "first-frame view not stored");
        })
    });
    if stored.is_ok() {
        let mut m = FRAME_STORED.lock();
        if epoch_current(epoch) {
            m.insert(key, sig);
        }
    }
}

/// Ledger views by instance id, with the ledger revision and day they were made for: the view walks every
/// transaction (top level, splits, counts, balances: ~14 ms at 20,000), and Money asks for it on every screen.
static VIEWS: LazyLock<Mutex<Recent<ViewEntry>>> =
    LazyLock::new(|| Mutex::new(Recent::new(MAX_CACHED_LEDGERS)));

/// A cached ledger view: the ledger revision and day it was made for, and the view.
type ViewEntry = (String, NaiveDate, FinanceLedgerDto);

/// [`ledger_view`] of `l` on `today`, made once per ledger revision and day.
pub fn ledger_view_cached(instance_id: &str, l: &Ledger, today: NaiveDate) -> FinanceLedgerDto {
    if let Some((_, _, v)) = VIEWS
        .lock()
        .get(instance_id)
        .filter(|(rev, day, _)| *rev == l.rev && *day == today)
    {
        return v.clone();
    }
    let v = ledger_view(l, today);
    let mut m = VIEWS.lock();
    // A view of a ledger read before a lock is not kept after it (`Ledger::epoch`).
    if !epoch_current(l.epoch) {
        return v;
    }
    m.insert(instance_id.to_owned(), (l.rev.clone(), today, v.clone()));
    v
}

/// `finance_txns_query` request.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TxnsQueryReq {
    instance_id: String,
    /// `all` (default), `review`, `uncategorized`, `transfers`, `income` or `receipt` (has one).
    #[serde(default)]
    filter: Option<String>,
    #[serde(default)]
    account_id: Option<String>,
    #[serde(default)]
    search: Option<String>,
    #[serde(default)]
    offset: usize,
    limit: usize,
    /// Only transactions of this category (a split counts by its parts there).
    #[serde(default)]
    category_id: Option<String>,
    /// First day, included.
    #[serde(default)]
    from: Option<String>,
    /// Last day, included.
    #[serde(default)]
    to: Option<String>,
}

/// `finance_txns_query` counts (over every top-level row, whatever the filter).
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TxnsCountsDto {
    all: usize,
    review: Option<usize>,
    uncategorized: usize,
}

/// `finance_txns_query` result.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TxnsQueryDto {
    rows: Vec<LedgerTxnDto>,
    /// Rows matching the filter.
    total: usize,
    /// Money in / out of the matching rows, transfers excluded.
    inflow: String,
    outflow: String,
    counts: TxnsCountsDto,
}

/// `finance_txns_query` over a loaded ledger (pure).
pub fn txns_query(l: &Ledger, req: &TxnsQueryReq) -> ApiResult<TxnsQueryDto> {
    let filter = req.filter.as_deref().unwrap_or("all");
    if ![
        "all",
        "review",
        "uncategorized",
        "transfers",
        "income",
        "receipt",
    ]
    .contains(&filter)
    {
        return Err(ApiError::invalid("filter", "unknown filter"));
    }
    let day =
        |field: &str, s: &Option<String>| s.as_deref().map(|s| validate::ymd(field, s)).transpose();
    let (first_day, last_day) = (day("from", &req.from)?, day("to", &req.to)?);
    let needle = req.search.as_deref().unwrap_or("").trim().to_lowercase();
    // An amount as typed ("-82.17", "$1,500") matches the absolute amount.
    let amount_needle: String = needle
        .chars()
        .filter(|c| c.is_ascii_digit() || *c == '.')
        .collect();
    let amount_needle = (!amount_needle.is_empty()
        && needle
            .chars()
            .all(|c| c.is_ascii_digit() || matches!(c, '.' | ',' | '-' | '\u{2212}' | '$' | ' ')))
    .then_some(amount_needle);
    let (parts_of, by_id) = l.txn_index();
    // The rows of a transaction in the category asked for: its split parts, or itself.
    let in_category = |t: &Txn, c: &str| -> Decimal {
        match parts_of.get(t.id.as_str()).filter(|_| t.has_splits) {
            Some(ps) => ps
                .iter()
                .filter(|p| p.category_id.as_deref() == Some(c))
                .map(|p| p.amount)
                .sum(),
            None => t.amount,
        }
    };
    let has_category = |t: &Txn, c: &str| match parts_of.get(t.id.as_str()).filter(|_| t.has_splits)
    {
        Some(ps) => ps.iter().any(|p| p.category_id.as_deref() == Some(c)),
        None => t.category_id.as_deref() == Some(c),
    };
    let cat_name: HashMap<&str, String> = l
        .categories
        .iter()
        .map(|c| (c.id.as_str(), c.name.to_lowercase()))
        .collect();
    let top = l.top_level();
    let reviewed = |t: &Txn| l.txn_meta.get(&t.id).and_then(|m| m.reviewed);
    let matching: Vec<&Txn> = top
        .iter()
        .copied()
        .filter(|t| req.account_id.as_deref().is_none_or(|a| t.account_id == a))
        .filter(|t| first_day.is_none_or(|d| t.date >= d) && last_day.is_none_or(|d| t.date <= d))
        .filter(|t| {
            req.category_id
                .as_deref()
                .is_none_or(|c| has_category(t, c))
        })
        .filter(|t| match filter {
            "uncategorized" => Ledger::needs_category(t),
            "review" => reviewed(t) == Some(false),
            "transfers" => t.is_transfer(),
            "income" => t.amount > Decimal::ZERO && !t.is_transfer(),
            "receipt" => l
                .txn_meta
                .get(&t.id)
                .is_some_and(|m| !m.receipts.is_empty()),
            _ => true,
        })
        .filter(|t| {
            needle.is_empty()
                || t.payee.to_lowercase().contains(&needle)
                || t.raw.to_lowercase().contains(&needle)
                || t.memo.to_lowercase().contains(&needle)
                || t.category_id
                    .as_deref()
                    .and_then(|c| cat_name.get(c))
                    .is_some_and(|n| n.contains(&needle))
                // A split's parts are searched by category too.
                || parts_of.get(t.id.as_str()).is_some_and(|ps| {
                    ps.iter().any(|p| {
                        p.category_id
                            .as_deref()
                            .and_then(|c| cat_name.get(c))
                            .is_some_and(|n| n.contains(&needle))
                    })
                })
                || m2(t.amount.abs()).contains(&needle)
                || amount_needle
                    .as_deref()
                    .is_some_and(|a| m2(t.amount.abs()).contains(a))
        })
        .collect();
    let (mut inflow, mut outflow) = (Decimal::ZERO, Decimal::ZERO);
    let off_budget: HashSet<&str> = l
        .accounts
        .iter()
        .filter(|a| !a.on_budget)
        .map(|a| a.id.as_str())
        .collect();
    for t in &matching {
        let amount = match req.category_id.as_deref() {
            // Within a category the total is that category's: a loan payment or an investment counts although it is
            // a transfer, as in the budget; a transfer between two budget accounts does not.
            Some(c) => {
                let inside = t.transfer_id.as_deref().is_some_and(|other| {
                    by_id
                        .get(other)
                        .is_none_or(|o| !off_budget.contains(o.account_id.as_str()))
                });
                if inside {
                    continue;
                }
                in_category(t, c)
            }
            None if t.is_transfer() => continue,
            None => t.amount,
        };
        if amount > Decimal::ZERO {
            inflow += amount;
        } else {
            outflow -= amount;
        }
    }
    let limit = req.limit.min(MAX_TXN_WINDOW);
    Ok(TxnsQueryDto {
        rows: matching
            .iter()
            .skip(req.offset)
            .take(limit)
            .map(|t| l.txn_dto(t, &parts_of, &by_id))
            .collect(),
        total: matching.len(),
        inflow: m2(inflow),
        outflow: m2(outflow),
        counts: TxnsCountsDto {
            all: top.len(),
            review: l
                .has_reviewed()
                .then(|| top.iter().filter(|t| reviewed(t) == Some(false)).count()),
            uncategorized: top.iter().filter(|t| Ledger::needs_category(t)).count(),
        },
    })
}

/// `finance_txns_query({ instanceId, filter?, accountId?, search?, offset, limit, categoryId?, from?, to? }) → { rows,
/// total, inflow, outflow, counts }`: the Transactions tab's filtered, searched window (newest first) with exact totals.
#[tauri::command]
pub async fn finance_txns_query(app: AppHandle, req: TxnsQueryReq) -> ApiResult<TxnsQueryDto> {
    validate::id("instanceId", &req.instance_id)?;
    validate::opt_id("accountId", req.account_id.as_deref())?;
    validate::opt_id("categoryId", req.category_id.as_deref())?;
    if let Some(q) = &req.search {
        validate::query("search", q)?;
    }
    validate::list_len("limit", req.limit, MAX_TXN_WINDOW)?;
    blocking(move || {
        let state = app.state::<AppState>();
        let store = state.session()?;
        let l = Ledger::load(&store, &req.instance_id)?;
        txns_query(&l, &req)
    })
    .await
}

/// Deserialises a field that may be absent (`None`), `null` (`Some(None)`) or a value.
fn double_opt<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<Option<String>>, D::Error> {
    Option::<String>::deserialize(d).map(Some)
}

/// One `finance_txns_update` patch.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TxnPatch {
    id: String,
    /// A category id, or `null` to clear it.
    #[serde(default, deserialize_with = "double_opt")]
    category_id: Option<Option<String>>,
    #[serde(default)]
    memo: Option<String>,
    #[serde(default)]
    date: Option<String>,
    #[serde(default)]
    amount: Option<String>,
    /// `uncleared`, `cleared` or `reconciled`.
    #[serde(default)]
    cleared: Option<String>,
    #[serde(default)]
    reviewed: Option<bool>,
    /// A new payee name (found or added in *Payees*, like `finance_txn_create`).
    #[serde(default)]
    payee: Option<String>,
    /// Moves the transaction (with its split parts) to another account. Not for a transfer.
    #[serde(default)]
    account_id: Option<String>,
    /// The files kept with it as receipts, all of them (an empty list removes them).
    #[serde(default)]
    receipts: Option<Vec<emp_store::dbmodel::FileRef>>,
}

/// `finance_txns_update` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TxnsUpdateReq {
    instance_id: String,
    updates: Vec<TxnPatch>,
}

/// A `{ updated }` result.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdatedDto {
    updated: usize,
    /// After one transaction got another payee: how many others still carry the name it had (offered to be renamed too,
    /// `finance_payee_rename`).
    #[serde(skip_serializing_if = "is_zero_usize")]
    alike: usize,
}

fn money_cell(d: Decimal, cur: &str) -> CellValue {
    CellValue::Money {
        v: Some(m2(d)),
        cur: cur.to_owned(),
    }
}

fn date_cell(d: NaiveDate) -> CellValue {
    CellValue::Date {
        v: Some(emp_store::dbmodel::DateValue {
            start: d.to_string(),
            end: None,
            time: false,
            tz: None,
        }),
    }
}

fn rel_cell(id: Option<&str>) -> CellValue {
    CellValue::Relation {
        v: id.map(|s| vec![s.to_owned()]).unwrap_or_default(),
    }
}

impl Ledger {
    /// The currency code of an account (the base currency for unknown accounts).
    fn currency_of(&self, account_id: &str) -> String {
        self.accounts
            .iter()
            .find(|a| a.id == account_id)
            .map_or_else(|| self.currency.clone(), |a| a.currency.code().to_owned())
    }

    /// The option id of `role`'s property in database `db` for `key`.
    fn option(
        &self,
        db: &str,
        role: &str,
        names: &[&str],
        key: &str,
        known: OptionKeys,
    ) -> Option<(String, CellValue)> {
        let p = self.dbs.get(db)?.col(role, names)?;
        let id = option_for_key(p, key, known)?;
        Some((p.id.clone(), option_cell(p, id)))
    }
}

/// `finance_txns_update` (testable body): applies semantic patches as one batch.
pub fn txns_update(store: &Store, instance_id: &str, updates: &[TxnPatch]) -> ApiResult<usize> {
    let l = Ledger::load(store, instance_id)?;
    let d = l.db("transactions")?;
    let c = |role: &str, n: &str| d.col_id(role, &[n]);
    let (cat, memo, dt, am, rev, acct_col, payee_col) = (
        c("txn.category", "Category"),
        c("txn.memo", "Memo"),
        c("txn.date", "Date"),
        c("txn.amount", "Amount"),
        c("txn.reviewed", "Reviewed"),
        c("txn.account", "Account"),
        c("txn.payee", "Payee"),
    );
    let raw_col = d
        .col_id("txn.raw", &[])
        .unwrap_or_else(|| d.title_id().to_owned());
    let cats: HashSet<&str> = l.categories.iter().map(|c| c.id.as_str()).collect();
    let (parts, _) = l.txn_index();
    let mut out = Vec::new();
    // Payee rows added by this batch, by lower-case name (two edits naming the same new payee share one row).
    let mut new_payees: HashMap<String, String> = HashMap::new();
    // Payee rows this batch renames (the first spelling given wins).
    let mut respelled: HashSet<String> = HashSet::new();
    for u in updates {
        let Some(t) = l.txns.iter().find(|t| t.id == u.id) else {
            return Err(ApiError::not_found("transaction"));
        };
        let mut values: BTreeMap<String, Option<CellValue>> = BTreeMap::new();
        let my_parts = parts.get(t.id.as_str());
        // The account the transaction ends up in, and its currency (the amount cell is written in it).
        let account = match &u.account_id {
            Some(a) if a != &t.account_id => {
                if !l.accounts.iter().any(|x| &x.id == a) {
                    return Err(ApiError::invalid("accountId", "unknown account"));
                }
                if t.is_transfer() {
                    return Err(ApiError::invalid(
                        "accountId",
                        "a transfer stays between its two accounts: delete it and add it again to move it",
                    ));
                }
                if t.split_parent.is_some() {
                    return Err(ApiError::invalid(
                        "accountId",
                        "this is part of a split: move the transaction instead",
                    ));
                }
                a.as_str()
            }
            _ => t.account_id.as_str(),
        };
        let moved = account != t.account_id;
        let cur = l.currency_of(account);
        if moved {
            let p = acct_col
                .clone()
                .ok_or_else(|| ApiError::invalid("accountId", "no Account column"))?;
            values.insert(p.clone(), Some(rel_cell(Some(account))));
            // A split's parts are the same money: they move with it, in the new account's currency.
            let recur = cur != l.currency_of(&t.account_id);
            for part in my_parts.into_iter().flatten() {
                out.push(RowUpdate::one(&part.id, &p, Some(rel_cell(Some(account)))));
                if recur && let Some(a) = &am {
                    out.push(RowUpdate::one(
                        &part.id,
                        a,
                        Some(money_cell(part.amount, &cur)),
                    ));
                }
            }
        }
        if let Some(name) = &u.payee {
            let name = name.trim();
            validate::non_empty("payee", name, 500)?;
            if name != t.payee {
                let key = name.to_lowercase();
                // The transaction's own Payees row, when the new name is that payee's name in other capitals (only
                // then is the edit a new spelling of its payee; checked by name first, so a bulk edit scans no rows).
                let own = match (&payee_col, l.dbs.get("payees")) {
                    (Some(p), Some(pd)) if t.payee.trim().to_lowercase() == key => d
                        .rows
                        .iter()
                        .find(|r| r.id == t.id)
                        .and_then(|r| rel(r.values.get(p)))
                        .filter(|pid| {
                            pd.rows
                                .iter()
                                .any(|r| &r.id == pid && pd.title(r).trim().to_lowercase() == key)
                        }),
                    _ => None,
                };
                let respell = own.is_some();
                // The Payees row it names (its own, or found, or added once per batch), when transactions link to one.
                let pid = match (own, new_payees.get(&key)) {
                    (Some(id), _) => Some(id),
                    (None, Some(id)) => Some(id.clone()),
                    (None, None) if payee_col.is_some() => {
                        let id = payee_row(store, &l, name)?;
                        if let Some(id) = &id {
                            new_payees.insert(key.clone(), id.clone());
                        }
                        id
                    }
                    (None, None) => None,
                };
                let linked = match (&payee_col, pid) {
                    (Some(p), Some(pid)) => {
                        values.insert(p.clone(), Some(rel_cell(Some(&pid))));
                        // Payees are matched without regard to capitals, and a transaction shows its payee's own
                        // name: a name that differs from its own payee's only in capitals is a new spelling of that
                        // payee, so the row takes it (fixing the capitals fixes them on all of its transactions).
                        // Without this a case-only edit was saved but never shown (fix1 review: 'Pingo Doce' →
                        // 'PINGO DOCE'). A transaction moved onto another payee joins it as that payee is spelled:
                        // it never renames the payee's other transactions (fix1 r2 review: an Undo of that edit
                        // could not put their name back), the same as adding a transaction with that name.
                        if respell
                            && let Some(pd) = l.dbs.get("payees")
                            && let Some(row) = pd.rows.iter().find(|r| r.id == pid)
                            && pd.title(row).trim() != name
                            && respelled.insert(pid.clone())
                        {
                            out.push(RowUpdate::one(
                                &pid,
                                pd.title_id(),
                                Some(CellValue::text(name)),
                            ));
                        }
                        true
                    }
                    _ => false,
                };
                // An imported row keeps the bank's own text (shown under the payee); a row entered by hand, or one
                // whose payee lives only in that text, takes the new name there too.
                let source = l
                    .txn_meta
                    .get(&t.id)
                    .map(|m| m.source.as_str())
                    .unwrap_or_default();
                if !linked || source != "import" {
                    values.insert(raw_col.clone(), Some(CellValue::text(name)));
                    for part in my_parts.into_iter().flatten() {
                        out.push(RowUpdate::one(
                            &part.id,
                            &raw_col,
                            Some(CellValue::text(name)),
                        ));
                    }
                }
            }
        }
        if let Some(cid) = &u.category_id {
            if let Some(id) = cid
                && !cats.contains(id.as_str())
            {
                return Err(ApiError::invalid("categoryId", "unknown category"));
            }
            let p = cat
                .clone()
                .ok_or_else(|| ApiError::invalid("categoryId", "no Category column"))?;
            values.insert(p, Some(rel_cell(cid.as_deref())));
        }
        if let Some(files) = &u.receipts {
            validate::list_len("receipts", files.len(), 20)?;
            let p = d
                .col_id("txn.receipt", &["Receipt"])
                .ok_or_else(|| ApiError::invalid("receipts", "no Receipt column"))?;
            values.insert(p, Some(CellValue::Files { v: files.clone() }));
        }
        if let Some(m) = &u.memo {
            validate::bounded("memo", m, 10_000)?;
            if let Some(p) = &memo {
                values.insert(p.clone(), Some(CellValue::text(m)));
            }
        }
        if let Some(s) = &u.date {
            let day = validate::ymd("date", s)?;
            if t.split_parent.is_some() && day != t.date {
                return Err(ApiError::invalid(
                    "date",
                    "this is part of a split: change the transaction’s date instead",
                ));
            }
            if let Some(p) = &dt {
                values.insert(p.clone(), Some(date_cell(day)));
                // A split's parts are the same transaction: they move with it.
                for part in my_parts.into_iter().flatten() {
                    out.push(RowUpdate::one(&part.id, p, Some(date_cell(day))));
                }
                // So does the other side of a transfer that was on the same day.
                if day != t.date
                    && let Some(twin) = t
                        .transfer_id
                        .as_deref()
                        .and_then(|id| l.txns.iter().find(|x| x.id == id))
                    && twin.date == t.date
                {
                    out.push(RowUpdate::one(&twin.id, p, Some(date_cell(day))));
                }
            }
        }
        if let Some(s) = &u.amount {
            let v = dec("amount", s)?;
            if my_parts.is_some_and(|p| !p.is_empty()) && v != t.amount {
                return Err(ApiError::invalid(
                    "amount",
                    "this transaction is split: change its parts, or remove the split first",
                ));
            }
            if t.split_parent.is_some() && v != t.amount {
                return Err(ApiError::invalid(
                    "amount",
                    "this is part of a split: edit the split instead",
                ));
            }
            if let Some(p) = &am {
                values.insert(p.clone(), Some(money_cell(v, &cur)));
                // The other side of a transfer that mirrors this one follows it (same currency, opposite sign), so
                // the money stays in one place or the other, never in both or neither.
                if v != t.amount
                    && let Some(twin) = t
                        .transfer_id
                        .as_deref()
                        .and_then(|id| l.txns.iter().find(|x| x.id == id))
                    && twin.amount == -t.amount
                    && l.currency_of(&twin.account_id) == cur
                {
                    out.push(RowUpdate::one(&twin.id, p, Some(money_cell(-v, &cur))));
                }
            }
        } else if moved
            && cur != l.currency_of(&t.account_id)
            && let Some(p) = &am
        {
            // The same amount, now in the new account's currency.
            values.insert(p.clone(), Some(money_cell(t.amount, &cur)));
        }
        if let Some(r) = u.reviewed
            && let Some(p) = &rev
        {
            values.insert(p.clone(), Some(CellValue::Check { v: r }));
        }
        let mut cleared_cell = None;
        if let Some(k) = &u.cleared {
            if !CLEARED.iter().any(|(c, _)| c == k) {
                return Err(ApiError::invalid(
                    "cleared",
                    "must be uncleared, cleared or reconciled",
                ));
            }
            let (p, cell) = l
                .option("transactions", "txn.cleared", &["Cleared"], k, CLEARED)
                .ok_or_else(|| ApiError::invalid("cleared", "no Cleared option for this value"))?;
            values.insert(p.clone(), Some(cell.clone()));
            cleared_cell = Some((p, cell));
        }
        // A split's parts share its cleared state.
        if let Some((p, cell)) = cleared_cell {
            for part in parts.get(t.id.as_str()).into_iter().flatten() {
                out.push(RowUpdate::one(&part.id, &p, Some(cell.clone())));
            }
        }
        if !values.is_empty() {
            out.push(RowUpdate {
                id: t.id.clone(),
                values,
                base_rev: None,
            });
        }
    }
    let n = out.len();
    for chunk in out.chunks(1_000) {
        store.db_rows_update(chunk.to_vec())?;
    }
    Ok(n)
}

/// `finance_txns_update({ instanceId, updates: [{ id, categoryId?, memo?, date?, amount?, cleared?, reviewed?, payee?,
/// accountId? }] }) → { updated }`: edits transactions by meaning (`cleared` is a key), in one batch. A new payee is
/// found (regardless of capitals: a new spelling of the transaction's own payee renames it, another payee keeps its
/// spelling) or added in *Payees*; a move to another account takes the split parts along (transfers cannot move); a new
/// amount on one side of a mirrored transfer moves the other side with it.
#[tauri::command]
pub async fn finance_txns_update(app: AppHandle, req: TxnsUpdateReq) -> ApiResult<UpdatedDto> {
    validate::id("instanceId", &req.instance_id)?;
    validate::list_len("updates", req.updates.len(), 1_000)?;
    for u in &req.updates {
        validate::id("updates.id", &u.id)?;
        if let Some(Some(c)) = &u.category_id {
            validate::id("updates.categoryId", c)?;
        }
        validate::opt_id("updates.accountId", u.account_id.as_deref())?;
        if let Some(p) = &u.payee {
            validate::non_empty("updates.payee", p, 500)?;
        }
    }
    blocking(move || {
        let state = app.state::<AppState>();
        let store = state.session()?;
        let alike = match req.updates.as_slice() {
            [u] if u.payee.is_some() => {
                let l = Ledger::load(&store, &req.instance_id)?;
                l.txns
                    .iter()
                    .find(|t| t.id == u.id)
                    .filter(|t| u.payee.as_deref().map(str::trim) != Some(t.payee.as_str()))
                    .map_or(0, |was| {
                        let key = emp_finance::payee::payee_key(&was.payee);
                        l.txns
                            .iter()
                            .filter(|t| t.id != was.id && payees::carries_name(&l, t, &key))
                            .count()
                    })
            }
            _ => 0,
        };
        Ok(UpdatedDto {
            updated: txns_update(&store, &req.instance_id, &req.updates)?,
            alike,
        })
    })
    .await
}

/// `finance_txns_delete` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TxnsDeleteReq {
    instance_id: String,
    ids: Vec<String>,
}

/// An `{ ids }` result.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeletedDto {
    ids: Vec<String>,
}

/// `finance_txns_delete` (testable body): deletes transactions with their split parts (a part stands for its whole
/// split). Returns every row deleted, for undo (`db_rows_restore`).
pub fn txns_delete(store: &Store, instance_id: &str, ids: &[String]) -> ApiResult<Vec<String>> {
    let l = Ledger::load(store, instance_id)?;
    let d = l.db("transactions")?;
    let sp = d.col_id("txn.split_parent", &["Split parent"]);
    let parent_of = |r: &RowDto| sp.as_ref().and_then(|c| rel(r.values.get(c)));
    let rows: HashMap<&str, &RowDto> = d.rows.iter().map(|r| (r.id.as_str(), r)).collect();
    let mut want: BTreeSet<String> = BTreeSet::new();
    for id in ids {
        let Some(r) = rows.get(id.as_str()) else {
            return Err(ApiError::not_found("transaction"));
        };
        match parent_of(r).filter(|p| rows.contains_key(p.as_str())) {
            Some(p) => want.insert(p),
            None => want.insert(id.clone()),
        };
    }
    for r in d.rows.iter() {
        if parent_of(r).is_some_and(|p| want.contains(&p)) {
            want.insert(r.id.clone());
        }
    }
    let out: Vec<String> = want.into_iter().collect();
    for chunk in out.chunks(1_000) {
        store.db_rows_delete(chunk)?;
    }
    Ok(out)
}

/// `finance_txns_delete({ instanceId, ids }) → { ids }`: deletes transactions and their split parts (restorable).
#[tauri::command]
pub async fn finance_txns_delete(app: AppHandle, req: TxnsDeleteReq) -> ApiResult<DeletedDto> {
    validate::id("instanceId", &req.instance_id)?;
    validate::list_len("ids", req.ids.len(), 5_000)?;
    for id in &req.ids {
        validate::id("ids", id)?;
    }
    blocking(move || {
        let state = app.state::<AppState>();
        let store = state.session()?;
        Ok(DeletedDto {
            ids: txns_delete(&store, &req.instance_id, &req.ids)?,
        })
    })
    .await
}

/// `finance_txn_create` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TxnCreateReq {
    instance_id: String,
    date: String,
    payee: String,
    /// Signed: outflows negative.
    amount: String,
    account_id: String,
    #[serde(default)]
    category_id: Option<String>,
    #[serde(default)]
    memo: Option<String>,
}

/// An `{ id }` result.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdDto {
    id: String,
}

/// The payee row named `name` (case-insensitive), created when missing; `None` without a Payees database.
fn payee_row(store: &Store, l: &Ledger, name: &str) -> ApiResult<Option<String>> {
    let Some(d) = l.dbs.get("payees") else {
        return Ok(None);
    };
    let want = name.trim().to_lowercase();
    if let Some(r) = d
        .rows
        .iter()
        .find(|r| d.title(r).trim().to_lowercase() == want)
    {
        return Ok(Some(r.id.clone()));
    }
    let mut v = BTreeMap::new();
    v.insert(d.title_id().to_owned(), CellValue::text(name.trim()));
    Ok(store
        .db_rows_insert_bulk(d.id(), vec![v], None)?
        .into_iter()
        .next())
}

/// `finance_txn_create` (testable body).
pub fn txn_create(store: &Store, req: &TxnCreateReq) -> ApiResult<String> {
    let day = validate::ymd("date", &req.date)?;
    let value = dec("amount", &req.amount)?;
    let l = Ledger::load(store, &req.instance_id)?;
    if !l.accounts.iter().any(|a| a.id == req.account_id) {
        return Err(ApiError::invalid("accountId", "unknown account"));
    }
    if let Some(c) = &req.category_id
        && !l.categories.iter().any(|x| &x.id == c)
    {
        return Err(ApiError::invalid("categoryId", "unknown category"));
    }
    let d = l.db("transactions")?;
    let c = |role: &str, n: &str| d.col_id(role, &[n]);
    let raw = d
        .col_id("txn.raw", &[])
        .unwrap_or_else(|| d.title_id().to_owned());
    let mut v = BTreeMap::new();
    v.insert(raw, CellValue::text(req.payee.trim()));
    if let Some(p) = c("txn.date", "Date") {
        v.insert(p, date_cell(day));
    }
    if let Some(p) = c("txn.amount", "Amount") {
        v.insert(p, money_cell(value, &l.currency_of(&req.account_id)));
    }
    if let Some(p) = c("txn.account", "Account") {
        v.insert(p, rel_cell(Some(&req.account_id)));
    }
    if let (Some(p), Some(cid)) = (c("txn.category", "Category"), &req.category_id) {
        v.insert(p, rel_cell(Some(cid)));
    }
    if let (Some(p), Some(m)) = (
        c("txn.memo", "Memo"),
        req.memo.as_ref().filter(|m| !m.trim().is_empty()),
    ) {
        v.insert(p, CellValue::text(m.trim()));
    }
    if let Some((p, cell)) = l.option(
        "transactions",
        "txn.cleared",
        &["Cleared"],
        "uncleared",
        CLEARED,
    ) {
        v.insert(p, cell);
    }
    if let Some((p, cell)) = l.option(
        "transactions",
        "txn.source",
        &["Source"],
        "manual",
        TXN_SOURCES,
    ) {
        v.insert(p, cell);
    }
    // Entered by hand, field by field: nothing left to review.
    if let Some(p) = c("txn.reviewed", "Reviewed") {
        v.insert(p, CellValue::Check { v: true });
    }
    if let (Some(p), Some(pid)) = (c("txn.payee", "Payee"), payee_row(store, &l, &req.payee)?) {
        v.insert(p, rel_cell(Some(&pid)));
    }
    store
        .db_rows_insert_bulk(d.id(), vec![v], None)?
        .into_iter()
        .next()
        .ok_or_else(|| ApiError::internal("transaction not created"))
}

/// `finance_txn_create({ instanceId, date, payee, amount, accountId, categoryId?, memo? }) → { id }`: a manual
/// transaction (uncleared, source manual, reviewed), its payee found or added in *Payees*.
#[tauri::command]
pub async fn finance_txn_create(app: AppHandle, req: TxnCreateReq) -> ApiResult<IdDto> {
    validate::id("instanceId", &req.instance_id)?;
    validate::id("accountId", &req.account_id)?;
    validate::opt_id("categoryId", req.category_id.as_deref())?;
    validate::non_empty("payee", &req.payee, 500)?;
    if let Some(m) = &req.memo {
        validate::bounded("memo", m, 10_000)?;
    }
    blocking(move || {
        let state = app.state::<AppState>();
        let store = state.session()?;
        Ok(IdDto {
            id: txn_create(&store, &req)?,
        })
    })
    .await
}

/// One part of `finance_txn_split`.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SplitPart {
    category_id: String,
    /// Signed like the parent.
    amount: String,
}

/// `finance_txn_split` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TxnSplitReq {
    instance_id: String,
    parent_id: String,
    /// Empty removes the split.
    parts: Vec<SplitPart>,
}

/// A `{ parts }` result.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SplitDto {
    parts: usize,
}

/// `finance_txn_split` (testable body).
pub fn txn_split(store: &Store, req: &TxnSplitReq) -> ApiResult<usize> {
    let l = Ledger::load(store, &req.instance_id)?;
    let Some(parent) = l.txns.iter().find(|t| t.id == req.parent_id) else {
        return Err(ApiError::not_found("transaction"));
    };
    if parent.split_parent.is_some() || parent.is_transfer() {
        return Err(ApiError::invalid(
            "parentId",
            "this transaction cannot be split",
        ));
    }
    let cats: HashSet<&str> = l.categories.iter().map(|c| c.id.as_str()).collect();
    let mut parts = Vec::new();
    for p in &req.parts {
        let a = dec("parts.amount", &p.amount)?;
        if !cats.contains(p.category_id.as_str()) {
            return Err(ApiError::invalid("parts.categoryId", "unknown category"));
        }
        if a.is_zero() || a.is_sign_negative() != parent.amount.is_sign_negative() {
            return Err(ApiError::invalid(
                "parts.amount",
                "each part must have the transaction’s sign",
            ));
        }
        parts.push((p.category_id.clone(), a));
    }
    if !parts.is_empty() && parts.iter().map(|(_, a)| *a).sum::<Decimal>() != parent.amount {
        return Err(ApiError::invalid(
            "parts",
            "the parts must add up to the transaction",
        ));
    }
    let d = l.db("transactions")?;
    let c = |role: &str, n: &str| d.col_id(role, &[n]);
    let old: Vec<String> = l
        .txns
        .iter()
        .filter(|t| t.split_parent.as_deref() == Some(parent.id.as_str()))
        .map(|t| t.id.clone())
        .collect();
    if !old.is_empty() {
        store.db_rows_delete(&old)?;
    }
    if parts.is_empty() {
        return Ok(0);
    }
    let raw = d
        .col_id("txn.raw", &[])
        .unwrap_or_else(|| d.title_id().to_owned());
    let cur = l.currency_of(&parent.account_id);
    let cleared = l.option(
        "transactions",
        "txn.cleared",
        &["Cleared"],
        l.cleared_of(parent),
        CLEARED,
    );
    let reviewed = c("txn.reviewed", "Reviewed");
    let rows: Vec<BTreeMap<String, CellValue>> = parts
        .iter()
        .map(|(cat, a)| {
            let mut v = BTreeMap::new();
            v.insert(raw.clone(), CellValue::text(&parent.raw));
            if let Some(p) = c("txn.date", "Date") {
                v.insert(p, date_cell(parent.date));
            }
            if let Some(p) = c("txn.amount", "Amount") {
                v.insert(p, money_cell(*a, &cur));
            }
            if let Some(p) = c("txn.account", "Account") {
                v.insert(p, rel_cell(Some(&parent.account_id)));
            }
            if let Some(p) = c("txn.category", "Category") {
                v.insert(p, rel_cell(Some(cat)));
            }
            if let Some(p) = c("txn.split_parent", "Split parent") {
                v.insert(p, rel_cell(Some(&parent.id)));
            }
            if let Some((p, cell)) = &cleared {
                v.insert(p.clone(), cell.clone());
            }
            if let Some(p) = &reviewed {
                v.insert(p.clone(), CellValue::Check { v: true });
            }
            v
        })
        .collect();
    let n = store.db_rows_insert_bulk(d.id(), rows, None)?.len();
    if let Some(p) = c("txn.category", "Category") {
        store.db_rows_update(vec![RowUpdate::one(&parent.id, &p, Some(rel_cell(None)))])?;
    }
    Ok(n)
}

/// `finance_txn_split({ instanceId, parentId, parts: [{ categoryId, amount }] }) → { parts }`: replaces a
/// transaction's split parts (they must add up to it exactly); no parts removes the split.
#[tauri::command]
pub async fn finance_txn_split(app: AppHandle, req: TxnSplitReq) -> ApiResult<SplitDto> {
    validate::id("instanceId", &req.instance_id)?;
    validate::id("parentId", &req.parent_id)?;
    validate::list_len("parts", req.parts.len(), 100)?;
    for p in &req.parts {
        validate::id("parts.categoryId", &p.category_id)?;
    }
    blocking(move || {
        let state = app.state::<AppState>();
        let store = state.session()?;
        Ok(SplitDto {
            parts: txn_split(&store, &req)?,
        })
    })
    .await
}

/// `finance_reconcile` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReconcileReq {
    instance_id: String,
    account_id: String,
    as_of: String,
    /// `false` previews the cleared balance; `true` also locks the cleared rows as reconciled.
    commit: bool,
}

/// `finance_reconcile` result.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReconcileDto {
    /// Cleared balance as of `asOf` (ledger sign: debts negative).
    cleared: String,
    /// Cleared rows locked (commit) or that would be locked (preview).
    count: usize,
    /// The account's last reconciled date after the call.
    reconciled: Option<String>,
}

/// `finance_reconcile` (testable body).
pub fn reconcile(store: &Store, req: &ReconcileReq) -> ApiResult<ReconcileDto> {
    let as_of = validate::ymd("asOf", &req.as_of)?;
    let l = Ledger::load(store, &req.instance_id)?;
    let Some(a) = l.accounts.iter().find(|a| a.id == req.account_id) else {
        return Err(ApiError::invalid("accountId", "unknown account"));
    };
    let cleared = l.cleared_balance(a, as_of);
    // Every row (parents and parts) of this account still only "cleared" up to the date.
    let lock: Vec<&Txn> = l
        .txns
        .iter()
        .filter(|t| t.account_id == a.id && t.date <= as_of && l.cleared_of(t) == "cleared")
        .collect();
    let count = lock.iter().filter(|t| t.counts()).count();
    let mut reconciled = l.acct_meta.get(&a.id).and_then(|m| m.reconciled);
    if req.commit {
        if let Some((p, cell)) = l.option(
            "transactions",
            "txn.cleared",
            &["Cleared"],
            "reconciled",
            CLEARED,
        ) {
            let updates: Vec<RowUpdate> = lock
                .iter()
                .map(|t| RowUpdate::one(&t.id, &p, Some(cell.clone())))
                .collect();
            for chunk in updates.chunks(1_000) {
                store.db_rows_update(chunk.to_vec())?;
            }
        } else if !lock.is_empty() {
            return Err(ApiError::invalid(
                "accountId",
                "the Cleared column has no Reconciled option",
            ));
        }
        let d = l.db("accounts")?;
        if let Some(p) = d
            .col_id("acct.reconciled", &[])
            .or_else(|| d.keyed_id("last_reconciled", &["Last reconciled"]))
        {
            store.db_rows_update(vec![RowUpdate::one(&a.id, &p, Some(date_cell(as_of)))])?;
            reconciled = Some(as_of);
        }
    }
    Ok(ReconcileDto {
        cleared: m2(cleared),
        count,
        reconciled: reconciled.map(|d| d.to_string()),
    })
}

/// `finance_reconcile({ instanceId, accountId, asOf, commit }) → { cleared, count, reconciled }`: the cleared
/// balance to compare with a statement and, on commit, locks the cleared rows as reconciled and records the date.
#[tauri::command]
pub async fn finance_reconcile(app: AppHandle, req: ReconcileReq) -> ApiResult<ReconcileDto> {
    validate::id("instanceId", &req.instance_id)?;
    validate::id("accountId", &req.account_id)?;
    blocking(move || {
        let state = app.state::<AppState>();
        let store = state.session()?;
        reconcile(&store, &req)
    })
    .await
}

/// `finance_goal_upsert` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GoalUpsertReq {
    instance_id: String,
    /// Absent creates a goal.
    #[serde(default)]
    id: Option<String>,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    target: Option<String>,
    /// A date, or `null` to clear it.
    #[serde(default, deserialize_with = "double_opt")]
    date: Option<Option<String>>,
    /// `emergency`, `sinking` or `savings`.
    #[serde(default)]
    kind: Option<String>,
    #[serde(default)]
    saved: Option<String>,
}

/// `finance_goal_upsert` (testable body).
pub fn goal_upsert(store: &Store, req: &GoalUpsertReq) -> ApiResult<String> {
    let l = Ledger::load(store, &req.instance_id)?;
    let d = l.db("goals")?;
    let mut v: BTreeMap<String, CellValue> = BTreeMap::new();
    if let Some(n) = &req.name {
        validate::non_empty("name", n, 500)?;
        v.insert(d.title_id().to_owned(), CellValue::text(n.trim()));
    }
    if let (Some(t), Some(p)) = (&req.target, d.col_id("goal.target", &["Target"])) {
        v.insert(p, money_cell(dec("target", t)?, &l.currency));
    }
    if let (Some(s), Some(p)) = (&req.saved, d.col_id("goal.saved", &["Saved"])) {
        v.insert(p, money_cell(dec("saved", s)?, &l.currency));
    }
    let date_col = d.col_id("goal.date", &["Target date"]);
    let mut clear_date = false;
    match (&req.date, &date_col) {
        (Some(Some(s)), Some(p)) => {
            let day = validate::ymd("date", s)?;
            // A target date lies ahead. A goal whose date has since passed can still be edited without moving it.
            let unchanged = req
                .id
                .as_ref()
                .and_then(|id| d.rows.iter().find(|r| &r.id == id))
                .and_then(|r| date(r.values.get(p)))
                == Some(day);
            if day < local_today(store) && !unchanged {
                return Err(ApiError::invalid("date", "choose a date from today on"));
            }
            v.insert(p.clone(), date_cell(day));
        }
        (Some(None), Some(_)) => clear_date = true,
        _ => {}
    }
    if let Some(k) = &req.kind {
        if !GOAL_KINDS.iter().any(|(g, _)| g == k) {
            return Err(ApiError::invalid(
                "kind",
                "must be emergency, sinking or savings",
            ));
        }
        if let Some((p, cell)) = l.option("goals", "goal.kind", &["Kind", "Type"], k, GOAL_KINDS) {
            v.insert(p, cell);
        }
    }
    match &req.id {
        Some(id) => {
            if !d.rows.iter().any(|r| &r.id == id) {
                return Err(ApiError::not_found("goal"));
            }
            let mut values: BTreeMap<String, Option<CellValue>> =
                v.into_iter().map(|(k, c)| (k, Some(c))).collect();
            if let (true, Some(p)) = (clear_date, date_col) {
                values.insert(p, None);
            }
            store.db_rows_update(vec![RowUpdate {
                id: id.clone(),
                values,
                base_rev: None,
            }])?;
            Ok(id.clone())
        }
        None => {
            if req.name.is_none() || req.target.is_none() {
                return Err(ApiError::invalid(
                    "name",
                    "a new goal needs a name and a target",
                ));
            }
            if let Some(p) = d.col_id("goal.saved", &["Saved"]) {
                v.entry(p)
                    .or_insert_with(|| money_cell(Decimal::ZERO, &l.currency));
            }
            store
                .db_rows_insert_bulk(d.id(), vec![v], None)?
                .into_iter()
                .next()
                .ok_or_else(|| ApiError::internal("goal not created"))
        }
    }
}

/// `finance_goal_upsert({ instanceId, id?, name?, target?, date?, kind?, saved? }) → { id }`: creates or edits a
/// goal (`kind` is a key).
#[tauri::command]
pub async fn finance_goal_upsert(app: AppHandle, req: GoalUpsertReq) -> ApiResult<IdDto> {
    validate::id("instanceId", &req.instance_id)?;
    validate::opt_id("id", req.id.as_deref())?;
    blocking(move || {
        let state = app.state::<AppState>();
        let store = state.session()?;
        Ok(IdDto {
            id: goal_upsert(&store, &req)?,
        })
    })
    .await
}

/// `finance_account_create` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AccountCreateReq {
    instance_id: String,
    name: String,
    /// `acct.type` key.
    #[serde(rename = "type")]
    kind: String,
    /// Opening balance; for cards and loans the amount owed (either sign).
    #[serde(default)]
    opening: Option<String>,
    #[serde(default)]
    institution: Option<String>,
    #[serde(default)]
    apr: Option<f64>,
    #[serde(default)]
    limit: Option<String>,
    #[serde(default)]
    min_payment: Option<String>,
    /// Default: on budget for checking, savings, cash and credit cards.
    #[serde(default)]
    on_budget: Option<bool>,
}

/// `finance_account_create` (testable body).
pub fn account_create(store: &Store, req: &AccountCreateReq) -> ApiResult<String> {
    if !ACCT_TYPES.iter().any(|(k, _)| *k == req.kind) {
        return Err(ApiError::invalid("type", "unknown account type"));
    }
    let l = Ledger::load(store, &req.instance_id)?;
    let d = l.db("accounts")?;
    let mut v: BTreeMap<String, CellValue> = BTreeMap::new();
    v.insert(d.title_id().to_owned(), CellValue::text(req.name.trim()));
    let p = d
        .col("acct.type", &["Type"])
        .ok_or_else(|| ApiError::invalid("type", "the Accounts database has no Type column"))?;
    let o = option_for_key(p, &req.kind, ACCT_TYPES)
        .ok_or_else(|| ApiError::invalid("type", "the Type column has no option for this"))?;
    v.insert(p.id.clone(), option_cell(p, o));
    let money = |field: &str, s: &Option<String>| -> ApiResult<Option<Decimal>> {
        s.as_deref()
            .filter(|x| !x.trim().is_empty())
            .map(|x| dec(field, x))
            .transpose()
    };
    if let (Some(c), Some(x)) = (
        d.col_id("acct.opening", &["Opening balance"]),
        money("opening", &req.opening)?,
    ) {
        v.insert(c, money_cell(x, &l.currency));
    }
    if let (Some(c), Some(x)) = (
        d.col_id("acct.limit", &["Credit limit"]),
        money("limit", &req.limit)?,
    ) {
        v.insert(c, money_cell(x, &l.currency));
    }
    if let (Some(c), Some(x)) = (
        d.col_id("acct.min_payment", &["Min payment"]),
        money("minPayment", &req.min_payment)?,
    ) {
        v.insert(c, money_cell(x, &l.currency));
    }
    if let (Some(c), Some(x)) = (d.col_id("acct.apr", &["APR"]), req.apr) {
        validate::finite("apr", x)?;
        v.insert(c, CellValue::number(x));
    }
    if let (Some(c), Some(x)) = (
        d.keyed_id("institution", &["Institution"]),
        req.institution
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty()),
    ) {
        v.insert(c, CellValue::text(x));
    }
    let on_budget = req.on_budget.unwrap_or(matches!(
        req.kind.as_str(),
        "checking" | "savings" | "cash" | "credit_card"
    ));
    if let Some(c) = d.col_id("acct.on_budget", &["On budget"]) {
        v.insert(c, CellValue::Check { v: on_budget });
    }
    store
        .db_rows_insert_bulk(d.id(), vec![v], None)?
        .into_iter()
        .next()
        .ok_or_else(|| ApiError::internal("account not created"))
}

/// `finance_account_create({ instanceId, name, type, opening?, institution?, apr?, limit?, minPayment?, onBudget? })
/// → { id }`: adds an account (`type` is a key).
#[tauri::command]
pub async fn finance_account_create(app: AppHandle, req: AccountCreateReq) -> ApiResult<IdDto> {
    validate::id("instanceId", &req.instance_id)?;
    validate::non_empty("name", &req.name, 500)?;
    if let Some(i) = &req.institution {
        validate::bounded("institution", i, 500)?;
    }
    blocking(move || {
        let state = app.state::<AppState>();
        let store = state.session()?;
        Ok(IdDto {
            id: account_create(&store, &req)?,
        })
    })
    .await
}

/// One `finance_budget_assign_many` item.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AssignItem {
    category_id: String,
    amount: String,
}

/// `finance_budget_assign_many` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AssignManyReq {
    instance_id: String,
    month: String,
    items: Vec<AssignItem>,
}

/// One category of `finance_budget_assign_many`'s result.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssignedDto {
    category_id: String,
    available: String,
}

/// `finance_budget_assign_many` result.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssignManyDto {
    to_be_assigned: String,
    categories: Vec<AssignedDto>,
}

/// Writes budget assignments for `m` (one update batch, one insert batch) and returns the month afterwards.
pub fn assign_many(
    store: &Store,
    instance_id: &str,
    m: YearMonth,
    items: &[(String, Decimal)],
) -> ApiResult<(BudgetMonth, Arc<Ledger>)> {
    let l = Ledger::load(store, instance_id)?;
    for (cid, _) in items {
        if !l.categories.iter().any(|c| &c.id == cid) {
            return Err(ApiError::not_found("category"));
        }
    }
    let d = l.db("budgets")?;
    let (Some(mcol), Some(ccol), Some(acol)) = (
        d.keyed_id("month", &["Month"]),
        d.keyed_id("category", &["Category"]),
        d.keyed_id("assigned", &["Assigned"]),
    ) else {
        return Err(ApiError::invalid(
            "instanceId",
            "the Budgets database is missing columns",
        ));
    };
    let mut updates = Vec::new();
    let mut inserts = Vec::new();
    let month_s = m.to_string();
    for (cid, value) in items {
        let money = CellValue::Money {
            v: Some(value.normalize().to_string()),
            cur: l.currency.clone(),
        };
        let existing = d.rows.iter().find(|r| {
            text(r.values.get(&mcol)).trim() == month_s
                && rel(r.values.get(&ccol)).as_deref() == Some(cid)
        });
        match existing {
            Some(r) => updates.push(RowUpdate::one(&r.id, &acol, Some(money))),
            None => {
                let name = l
                    .categories
                    .iter()
                    .find(|c| &c.id == cid)
                    .map_or_else(String::new, |c| c.name.clone());
                let mut values = BTreeMap::new();
                values.insert(
                    d.title_id().to_owned(),
                    CellValue::text(&format!("{name} · {m}")),
                );
                values.insert(mcol.clone(), CellValue::text(&month_s));
                values.insert(ccol.clone(), rel_cell(Some(cid)));
                values.insert(acol.clone(), money);
                inserts.push(values);
            }
        }
    }
    for chunk in updates.chunks(1_000) {
        store.db_rows_update(chunk.to_vec())?;
    }
    if !inserts.is_empty() {
        store.db_rows_insert_bulk(d.id(), inserts, None)?;
    }
    let l = Ledger::load(store, instance_id)?;
    let bm = budget_month(store, instance_id, &l, m)?;
    Ok((bm, l))
}

/// `finance_budget_assign_many({ instanceId, month, items: [{ categoryId, amount }] }) → { toBeAssigned,
/// categories: [{ categoryId, available }] }`: Fill targets and Cover overspending in one call.
#[tauri::command]
pub async fn finance_budget_assign_many(
    app: AppHandle,
    req: AssignManyReq,
) -> ApiResult<AssignManyDto> {
    validate::id("instanceId", &req.instance_id)?;
    validate::list_len("items", req.items.len(), 1_000)?;
    let m = month("month", &req.month)?;
    let mut items = Vec::with_capacity(req.items.len());
    for i in &req.items {
        validate::id("items.categoryId", &i.category_id)?;
        items.push((i.category_id.clone(), dec("items.amount", &i.amount)?));
    }
    blocking(move || {
        let state = app.state::<AppState>();
        let store = state.session()?;
        let (bm, _) = assign_many(&store, &req.instance_id, m, &items)?;
        Ok(AssignManyDto {
            to_be_assigned: s(bm.to_be_assigned.unwrap_or_default()),
            categories: items
                .iter()
                .map(|(cid, _)| AssignedDto {
                    category_id: cid.clone(),
                    available: s(bm.category(cid).map(|c| c.available).unwrap_or_default()),
                })
                .collect(),
        })
    })
    .await
}

/// Test helpers shared by the domain command modules.
#[cfg(test)]
mod file_categories {
    use super::*;

    #[test]
    fn qif_category_text_finds_a_category() {
        let c = |id: &str, name: &str, income: bool| emp_finance::ledger::Category {
            id: id.into(),
            name: name.into(),
            group: if income {
                "Income".into()
            } else {
                "Needs".into()
            },
            is_income: income,
            essential: false,
            rollover: false,
            variable: true,
            is_saving: false,
        };
        let cats = vec![
            c("pay", "Paycheck", true),
            c("rent", "Rent / Mortgage", false),
            c("util", "Utilities", false),
            c("groc", "Groceries", false),
            c("dine", "Dining out", false),
            c("trans", "Transportation", false),
            c("shop", "Shopping", false),
        ];
        let d = |s: &str| s.parse::<Decimal>().unwrap();
        // A card export's own category column (MO-N06): common bank names map through the synonym table.
        for (text, want) in [
            ("Food & Drink", "dine"),
            ("Gas", "trans"),
            ("Bills & Utilities", "util"),
            ("Shopping", "shop"),
            ("Restaurants", "dine"),
        ] {
            assert_eq!(
                category_for_file_text(&cats, text, d("-6.75")).as_deref(),
                Some(want),
                "{text}"
            );
        }
        assert_eq!(
            category_for_file_text(&cats, "Housing:Rent", d("-1500")).as_deref(),
            Some("rent")
        );
        assert_eq!(
            category_for_file_text(&cats, "Utilities:Electric", d("-64.20")).as_deref(),
            Some("util")
        );
        assert_eq!(
            category_for_file_text(&cats, "Income:Salary", d("3100")).as_deref(),
            Some("pay")
        );
        assert_eq!(
            category_for_file_text(&cats, "groceries", d("-82.17")).as_deref(),
            Some("groc")
        );
        assert_eq!(
            category_for_file_text(&cats, "Hobbies:Kites", d("-20")),
            None
        );
    }
}

#[cfg(test)]
pub(crate) mod test_support {
    /// An unencrypted temporary vault with one workspace.
    pub(crate) fn temp_store() -> (tempfile::TempDir, emp_store::Store) {
        let dir = tempfile::tempdir().unwrap();
        let mut opts = emp_store::StoreOptions::new(dir.path().join("device.key"));
        opts.background_indexing = false;
        let created = emp_store::Store::create(
            dir.path(),
            emp_store::CreateOptions {
                password: None,
                kdf: emp_crypto::KdfParams::INSECURE_TEST,
                auto_lock: emp_store::model::AutoLock::default(),
                workspace_name: Some("Test".into()),
            },
            opts,
        )
        .unwrap();
        (dir, created.store)
    }

    /// Installs `app_id` with sample data; returns (workspace id, instance id).
    pub(crate) fn install(store: &emp_store::Store, app_id: &str) -> (String, String) {
        let ws = store.workspace_list().unwrap().remove(0).id;
        let req: emp_store::LifeappInstall = serde_json::from_value(serde_json::json!({
            "appId": app_id, "answers": {}, "mode": "quick", "disabledKeys": [], "workspaceId": ws, "sampleData": true
        }))
        .unwrap();
        let r = store.lifeapp_install(&req, &emp_store::NoProgress).unwrap();
        (ws, r.instance_id)
    }
}

#[cfg(test)]
mod parity {
    //! Mock ↔ desktop parity (PROGRAMME-v3 K5): the fixture `crates/emp-finance/tests/fixtures/parity/fixture.json`
    //! runs through the app's own command path here and through the browser mock in
    //! `src/backend/mock/parity.test.ts`; both must produce exactly its `expect`.

    use super::*;
    use emp_store::Clock;

    const FIXTURE: &str =
        include_str!("../../../crates/emp-finance/tests/fixtures/parity/fixture.json");
    const DIR: &str = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../crates/emp-finance/tests/fixtures/parity/"
    );

    struct Fixed(i64);
    impl Clock for Fixed {
        fn now_ms(&self) -> i64 {
            self.0
        }
    }

    fn m2(s: &str) -> String {
        let mut d: Decimal = s.trim().parse().unwrap();
        d = d.round_dp(2);
        d.rescale(2);
        d.to_string()
    }

    fn rate(x: f64) -> f64 {
        (x * 1e10).round() / 1e10
    }

    pub(super) fn store_at(today: &str) -> (tempfile::TempDir, Store) {
        let dir = tempfile::tempdir().unwrap();
        let mut opts = emp_store::StoreOptions::new(dir.path().join("device.key"));
        opts.background_indexing = false;
        let ms = chrono::DateTime::parse_from_rfc3339(&format!("{today}T15:30:00Z"))
            .unwrap()
            .timestamp_millis();
        opts.clock = Arc::new(Fixed(ms));
        let created = emp_store::Store::create(
            dir.path(),
            emp_store::CreateOptions {
                password: None,
                kdf: emp_crypto::KdfParams::INSECURE_TEST,
                auto_lock: emp_store::model::AutoLock::default(),
                workspace_name: Some("Parity".into()),
            },
            opts,
        )
        .unwrap();
        (dir, created.store)
    }

    fn stage(instance: &str, name: &str, bytes: Vec<u8>) -> (String, ImportMapping) {
        let opts = ImportOptions {
            confirmed_large: true,
            ..ImportOptions::default()
        };
        let st = emp_finance::import::start(&bytes, Some(name), &opts).unwrap();
        let id = emp_store::model::ids::new_id();
        IMPORTS.lock().insert(
            id.clone(),
            StagedImport {
                instance_id: instance.to_owned(),
                name: name.to_owned(),
                bytes: Arc::new(bytes),
                format: st.format,
                fingerprint: st.header_fingerprint,
                expires: Instant::now() + IMPORT_TTL,
            },
        );
        (id, st.mapping_guess)
    }

    #[test]
    fn parity_fixture_matches_the_mock() {
        let fx: Value = serde_json::from_str(FIXTURE).unwrap();
        let today_s = fx["today"].as_str().unwrap();
        let (_dir, store) = store_at(today_s);
        let today = local_today(&store);
        assert_eq!(today.to_string(), today_s);
        let ws = store.workspace_list().unwrap().remove(0).id;
        let req: emp_store::LifeappInstall = serde_json::from_value(json!({
            "appId": "money-hq", "answers": {}, "mode": "quick", "disabledKeys": [], "workspaceId": ws, "sampleData": false
        }))
        .unwrap();
        let inst = store
            .lifeapp_install(&req, &emp_store::NoProgress)
            .unwrap()
            .instance_id;
        let l = Ledger::load(&store, &inst).unwrap();
        let cur = l.currency.clone();
        let money = |v: &str| CellValue::Money {
            v: Some(v.to_owned()),
            cur: cur.clone(),
        };

        // Accounts.
        let a = l.db("accounts").unwrap();
        let a_type = a.col("acct.type", &["Type"]).unwrap();
        let a_open = a.col_id("acct.opening", &["Opening balance"]).unwrap();
        let a_budget = a.col_id("acct.on_budget", &["On budget"]).unwrap();
        let mut acct: HashMap<String, String> = HashMap::new();
        for x in fx["accounts"].as_array().unwrap() {
            let name = x["name"].as_str().unwrap();
            let mut v = BTreeMap::new();
            v.insert(a.title_id().to_owned(), CellValue::text(name));
            v.insert(
                a_type.id.clone(),
                CellValue::Select {
                    v: InstanceDb::option_id(a_type, x["type"].as_str().unwrap()),
                },
            );
            v.insert(a_open.clone(), money(x["opening"].as_str().unwrap()));
            v.insert(a_budget.clone(), CellValue::Check { v: true });
            let id = store
                .db_rows_insert_bulk(a.id(), vec![v], None)
                .unwrap()
                .remove(0);
            acct.insert(name.to_owned(), id);
        }

        // Transactions (entered by hand: cleared, reviewed, source manual).
        let d = l.db("transactions").unwrap();
        let col = |role: &str, n: &str| d.col_id(role, &[n]).unwrap();
        let cleared = d.col("txn.cleared", &["Cleared"]).unwrap();
        let source = d.col("txn.source", &["Source"]).unwrap();
        let mut rows = Vec::new();
        for t in fx["transactions"].as_array().unwrap() {
            let cat = t["category"].as_str().unwrap();
            let cid = l
                .categories
                .iter()
                .find(|c| c.name == cat)
                .unwrap_or_else(|| panic!("desktop has no category {cat}"))
                .id
                .clone();
            let mut v = BTreeMap::new();
            v.insert(
                d.col_id("txn.raw", &[])
                    .unwrap_or_else(|| d.title_id().to_owned()),
                CellValue::text(t["payee"].as_str().unwrap()),
            );
            v.insert(
                col("txn.date", "Date"),
                CellValue::Date {
                    v: Some(emp_store::dbmodel::DateValue {
                        start: t["date"].as_str().unwrap().to_owned(),
                        end: None,
                        time: false,
                        tz: None,
                    }),
                },
            );
            v.insert(
                col("txn.amount", "Amount"),
                money(t["amount"].as_str().unwrap()),
            );
            v.insert(
                col("txn.account", "Account"),
                CellValue::Relation {
                    v: vec![acct[t["account"].as_str().unwrap()].clone()],
                },
            );
            v.insert(
                col("txn.category", "Category"),
                CellValue::Relation { v: vec![cid] },
            );
            v.insert(
                cleared.id.clone(),
                CellValue::Status {
                    v: InstanceDb::option_id(cleared, "cleared"),
                },
            );
            v.insert(
                source.id.clone(),
                CellValue::Select {
                    v: InstanceDb::option_id(source, "manual"),
                },
            );
            v.insert(
                col("txn.reviewed", "Reviewed"),
                CellValue::Check { v: true },
            );
            rows.push(v);
        }
        store.db_rows_insert_bulk(d.id(), rows, None).unwrap();
        let before: HashSet<String> = Ledger::load(&store, &inst)
            .unwrap()
            .db("transactions")
            .unwrap()
            .rows
            .iter()
            .map(|r| r.id.clone())
            .collect();

        // Statement imports through the command path (`run_preview` + the `finance_import_commit` job body).
        let mut imports = Vec::new();
        for imp in fx["imports"].as_array().unwrap() {
            let file = imp["file"].as_str().unwrap();
            let bytes = std::fs::read(format!("{DIR}{file}")).unwrap();
            let (id, guess) = stage(&inst, file, bytes);
            let mapping: ImportMapping = match imp.get("mapping") {
                Some(m) => serde_json::from_value(m.clone()).unwrap(),
                None => guess,
            };
            let account = acct[imp["account"].as_str().unwrap()].clone();
            let (_, pv, _, _) = run_preview(&store, &id, &mapping, &account).unwrap();
            let (_, r) = commit_import(
                &store,
                &crate::jobs::JobCtx::detached(),
                &id,
                &mapping,
                &account,
                &[],
                &HashMap::new(),
                None,
            )
            .unwrap();
            imports.push(json!({
                "file": file,
                "inserted": r["inserted"],
                "skipped": r["skipped"],
                "newCount": pv.new_count,
                "duplicates": pv.duplicates,
                "statement": pv.statement.as_ref().map(|s| serde_json::to_value(s).unwrap()),
            }));
        }
        let l = Ledger::load(&store, &inst).unwrap();
        let d = l.db("transactions").unwrap();
        let reviewed = d.col_id("txn.reviewed", &["Reviewed"]).unwrap();
        let opt = |p: &Property, r: &RowDto| d.option_name(r, Some(p)).map(|n| norm(&n));
        let date_col = d.col_id("txn.date", &["Date"]).unwrap();
        let amt_col = d.col_id("txn.amount", &["Amount"]).unwrap();
        let mut imported: Vec<Value> = d
            .rows
            .iter()
            .filter(|r| !before.contains(&r.id))
            .map(|r| {
                let date = match r.values.get(&date_col) {
                    Some(CellValue::Date { v: Some(dv) }) => dv.start.clone(),
                    _ => String::new(),
                };
                let amount = match r.values.get(&amt_col) {
                    Some(CellValue::Money { v: Some(a), .. }) => m2(a),
                    _ => String::new(),
                };
                let rv = match r.values.get(&reviewed) {
                    Some(CellValue::Check { v }) => json!(v),
                    _ => Value::Null,
                };
                json!({ "date": date, "amount": amount, "cleared": opt(d.col("txn.cleared", &[]).unwrap(), r),
                        "source": opt(d.col("txn.source", &[]).unwrap(), r), "reviewed": rv })
            })
            .collect();
        imported.sort_by_key(|v| {
            format!(
                "{}{}",
                v["date"].as_str().unwrap_or(""),
                v["amount"].as_str().unwrap_or("")
            )
        });

        let month: YearMonth = fx["month"].as_str().unwrap().parse().unwrap();
        let ov = serde_json::to_value(overview(&store, &inst, month, None).unwrap()).unwrap();
        let from = month.first_day();
        let spent: Decimal = emp_finance::metrics::spending_breakdown(
            &l.txns,
            &l.categories,
            emp_finance::metrics::BreakdownBy::Category,
            from,
            today,
        )
        .iter()
        .map(|r| r.amount)
        .sum();
        let mut tax = Vec::new();
        for t in fx["tax"].as_array().unwrap() {
            let input: emp_finance::tax::engine::TaxInput =
                serde_json::from_value(t["input"].clone()).unwrap();
            let e = super::super::tax::run_estimate(&input, today).unwrap();
            tax.push(json!({
                "name": t["name"],
                "agi": m2(&e.agi.to_string()),
                "taxable": m2(&e.taxable.to_string()),
                "deduction": {
                    "kind": e.deduction.kind,
                    "amount": m2(&e.deduction.amount.to_string()),
                    "standardWouldBe": m2(&e.deduction.standard_would_be.to_string()),
                    "itemizedWouldBe": e.deduction.itemized_would_be.map(|x| m2(&x.to_string())),
                },
                "totalTax": m2(&e.total_tax.to_string()),
                "balance": m2(&e.balance.to_string()),
                "effectiveRate": rate(e.effective_rate),
            }));
        }
        // Tax Organizer Deductions rows → TaxInput (the Tax hub's path): category option (by name; desktop option
        // ids are generated) → engine kind, amount × pct (a fraction).
        let req: emp_store::LifeappInstall = serde_json::from_value(json!({
            "appId": "tax-organizer", "answers": {}, "mode": "quick", "disabledKeys": [], "workspaceId": ws, "sampleData": false
        }))
        .unwrap();
        let tax_inst = store
            .lifeapp_install(&req, &emp_store::NoProgress)
            .unwrap()
            .instance_id;
        let (_, dbs) = load_instance(&store, &tax_inst).unwrap();
        let ded = &dbs["deductions"];
        let cat = ded.col("taxded.category", &[]).unwrap();
        let pct_col = ded.col_id("taxded.pct", &[]).unwrap();
        let amt = ded.col_id("taxded.amount", &[]).unwrap();
        let categories: Vec<String> = cat.select_options().into_iter().map(|o| o.name).collect();
        let mut rows = Vec::new();
        for r in fx["deductionRows"]["rows"].as_array().unwrap() {
            let name = r["category"].as_str().unwrap();
            let mut v = BTreeMap::new();
            v.insert(
                ded.title_id().to_owned(),
                CellValue::text(r["desc"].as_str().unwrap()),
            );
            v.insert(
                cat.id.clone(),
                CellValue::Select {
                    v: Some(
                        InstanceDb::option_id(cat, name)
                            .unwrap_or_else(|| panic!("desktop has no deduction category {name}")),
                    ),
                },
            );
            v.insert(amt.clone(), money(r["amount"].as_str().unwrap()));
            v.insert(
                pct_col.clone(),
                CellValue::Number {
                    v: r["pct"].as_f64(),
                },
            );
            rows.push(v);
        }
        store.db_rows_insert_bulk(ded.id(), rows, None).unwrap();
        let (_, dbs) = load_instance(&store, &tax_inst).unwrap();
        let ded = &dbs["deductions"];
        let kinds: HashMap<String, String> = fx["deductionCategories"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|c| {
                Some((
                    c["name"].as_str()?.to_owned(),
                    c["kind"].as_str()?.to_owned(),
                ))
            })
            .collect();
        let itemized: Vec<Value> = ded
            .rows
            .iter()
            .filter_map(|r| {
                let kind = kinds.get(&ded.option_name(r, ded.col("taxded.category", &[]))?)?;
                let a: Decimal = match r.values.get(&amt) {
                    Some(CellValue::Money { v: Some(a), .. }) => a.parse().ok()?,
                    _ => return None,
                };
                let p = match r.values.get(&pct_col) {
                    Some(CellValue::Number { v: Some(p) }) => Decimal::try_from(*p).ok()?,
                    _ => Decimal::ONE,
                };
                Some(json!({ "kind": kind, "amount": m2(&(a * p).to_string()) }))
            })
            .collect();
        let mut d_input = fx["deductionRows"]["input"].clone();
        d_input["deductions"]["itemized"] = Value::Array(itemized.clone());
        let d_input: emp_finance::tax::engine::TaxInput = serde_json::from_value(d_input).unwrap();
        let de = super::super::tax::run_estimate(&d_input, today).unwrap();
        let deduction_rows = json!({
            "categories": categories,
            "itemized": itemized,
            "deduction": {
                "kind": de.deduction.kind,
                "amount": m2(&de.deduction.amount.to_string()),
                "standardWouldBe": m2(&de.deduction.standard_would_be.to_string()),
                "itemizedWouldBe": de.deduction.itemized_would_be.map(|x| m2(&x.to_string())),
            },
            "totalTax": m2(&de.total_tax.to_string()),
        });
        let names: Vec<&str> = fx["deductionCategories"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|c| c["name"].as_str())
            .collect();
        assert_eq!(
            categories, names,
            "Deductions categories differ from the fixture"
        );

        let amount = |k: &str| m2(ov[k]["amount"].as_str().unwrap_or("0"));
        let to_review = imported
            .iter()
            .filter(|r| r["reviewed"] == json!(false))
            .count();
        let got = json!({
            "netWorth": amount("netWorth"),
            "assets": amount("assets"),
            "liabilities": amount("liabilities"),
            "savingsRate3m": rate(ov["savingsRate3m"].as_f64().unwrap()),
            "spent": m2(&spent.to_string()),
            "toReview": to_review,
            "imports": imports,
            "imported": imported,
            "tax": tax,
            "deductionRows": deduction_rows,
        });
        if std::env::var("PARITY_PRINT").is_ok() {
            println!("{}", serde_json::to_string_pretty(&got).unwrap());
        }
        assert_eq!(
            got, fx["expect"],
            "desktop figures differ from the parity fixture"
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn option_names_normalise() {
        assert_eq!(norm("Credit card"), "credit_card");
        assert_eq!(norm("Savings & Debt"), "savings_debt");
        assert_eq!(account_type(Some("Credit card")), AccountType::CreditCard);
        assert_eq!(account_type(Some("Mystery")), AccountType::OtherAsset);
        assert_eq!(account_type(None), AccountType::Checking);
    }

    #[test]
    fn months_and_amounts_validate() {
        assert_eq!(month("m", "2026-11").unwrap().to_string(), "2026-11");
        assert!(month("m", "2026-13").is_err());
        assert!(month("m", "2026-1").is_err());
        assert_eq!(
            dec("a", "12.50").unwrap(),
            "12.50".parse::<Decimal>().unwrap()
        );
        assert!(dec("a", "1e5").is_err());
    }

    #[test]
    fn money_dto_rounds_to_cents() {
        let m = MoneyDto::of("12.345".parse().unwrap(), "USD");
        assert_eq!(m.amount, "12.34");
        assert_eq!(MoneyDto::of(Decimal::from(5), "EUR").amount, "5");
    }

    #[test]
    fn a_schedule_falls_on_the_days_people_pay() {
        let day = |s: &str| s.parse::<NaiveDate>().unwrap();
        let due = |rrule: &str, start: &str, from: &str, to: &str| -> Option<Vec<String>> {
            let rv = RecurrenceValue {
                rrule: rrule.into(),
                dtstart: start.into(),
                tz: None,
                mode: RecurrenceMode::Schedule,
            };
            due_days(&rv, day(from), day(to)).map(|v| v.iter().map(ToString::to_string).collect())
        };
        // Rent due on the 31st is paid on the last day of a shorter month, also in a leap year.
        assert_eq!(
            due("FREQ=MONTHLY", "2027-12-31", "2028-01-01", "2028-04-30").unwrap(),
            ["2028-01-31", "2028-02-29", "2028-03-31", "2028-04-30"]
        );
        // A bill set up today for the 1st is due on the 1st, not on the day it was set up.
        assert_eq!(
            due(
                "FREQ=MONTHLY;BYMONTHDAY=1",
                "2026-12-24",
                "2026-12-25",
                "2027-02-28"
            )
            .unwrap(),
            ["2027-01-01", "2027-02-01"]
        );
        // Paid twice a month.
        assert_eq!(
            due(
                "FREQ=MONTHLY;BYMONTHDAY=1,15",
                "2026-12-24",
                "2026-12-25",
                "2027-02-01"
            )
            .unwrap(),
            ["2027-01-01", "2027-01-15", "2027-02-01"]
        );
        assert_eq!(
            due(
                "RRULE:FREQ=MONTHLY;INTERVAL=3;UNTIL=20270801",
                "2026-01-15",
                "2027-01-01",
                "2028-01-01"
            )
            .unwrap(),
            ["2027-01-15", "2027-04-15", "2027-07-15"]
        );
        assert_eq!(
            due(
                "FREQ=MONTHLY;COUNT=2",
                "2026-11-05",
                "2026-12-01",
                "2027-12-01"
            )
            .unwrap(),
            ["2026-12-05"]
        );
        assert_eq!(
            due("FREQ=YEARLY", "2024-02-29", "2027-01-01", "2028-12-31").unwrap(),
            ["2027-02-28", "2028-02-29"]
        );
        assert_eq!(
            due(
                "FREQ=YEARLY;BYMONTHDAY=9",
                "2026-03-09",
                "2026-12-24",
                "2027-12-31"
            )
            .unwrap(),
            ["2027-03-09"]
        );
        assert_eq!(
            due(
                "FREQ=WEEKLY;INTERVAL=2;UNTIL=20270115",
                "2026-12-18",
                "2026-12-24",
                "2027-03-01"
            )
            .unwrap(),
            ["2027-01-01", "2027-01-15"]
        );
        assert_eq!(
            due(
                "FREQ=MONTHLY;BYMONTHDAY=-1",
                "2026-12-01",
                "2027-02-01",
                "2027-02-28"
            )
            .unwrap(),
            ["2027-02-28"]
        );
        assert!(due("FREQ=HOURLY", "2026-12-01", "2027-02-01", "2027-02-28").is_none());
        assert!(
            due(
                "FREQ=MONTHLY;BYMONTHDAY=40",
                "2026-12-01",
                "2027-02-01",
                "2027-02-28"
            )
            .is_none()
        );
        assert_eq!(per_month("FREQ=MONTHLY;BYMONTHDAY=1,15"), Decimal::TWO);
        assert_eq!(per_month("FREQ=MONTHLY;BYMONTHDAY=3"), Decimal::ONE);
        assert_eq!(cadence_rrule("biweekly").unwrap(), "FREQ=WEEKLY;INTERVAL=2");
        assert!(cadence_rrule("daily").is_err());
    }

    #[test]
    fn finance_errors_map_to_codes() {
        assert_eq!(fin_err(FinanceError::invalid("x")).code, ErrorCode::Invalid);
        assert_eq!(fin_err(FinanceError::Cancelled).code, ErrorCode::Cancelled);
        assert_eq!(
            fin_err(FinanceError::TooLarge("x".into())).code,
            ErrorCode::TooLarge
        );
    }

    #[test]
    fn cells_are_read_by_kind() {
        assert_eq!(
            amount(Some(&CellValue::Money {
                v: Some("-4.20".into()),
                cur: "USD".into()
            })),
            Some("-4.20".parse().unwrap())
        );
        assert_eq!(amount(Some(&CellValue::Number { v: Some(f64::NAN) })), None);
        assert_eq!(
            rel(Some(&CellValue::Relation {
                v: vec!["a".into(), "b".into()]
            }))
            .as_deref(),
            Some("a")
        );
        assert!(check(Some(&CellValue::Check { v: true })));
        assert_eq!(
            date(Some(&CellValue::Date {
                v: Some(emp_store::dbmodel::DateValue {
                    start: "2026-03-04T10:00:00Z".into(),
                    end: None,
                    time: true,
                    tz: None
                })
            })),
            NaiveDate::from_ymd_opt(2026, 3, 4)
        );
    }

    #[test]
    fn pure_planners_run() {
        let req: emp_finance::debt::DebtPlanRequest = serde_json::from_value(json!({
            "debts": [{ "name": "Card", "balance": "2000", "aprPct": "24", "minPayment": "60" }],
            "strategy": "avalanche", "extraMonthly": "100", "startMonth": "2026-11"
        }))
        .unwrap();
        let p = emp_finance::debt::plan(&req).unwrap();
        assert!(!p.strategies.is_empty());
        let a: emp_finance::amortize::AmortizationRequest = serde_json::from_value(json!({
            "principal": "10000", "annualRatePct": "6", "termMonths": 12, "startDate": "2026-01-01"
        }))
        .unwrap();
        assert_eq!(emp_finance::amortize::schedule(&a).unwrap().rows.len(), 12);
    }

    #[test]
    fn loads_a_money_hq_ledger_and_computes_the_overview() {
        let (_dir, store) = test_support::temp_store();
        let (_, inst) = test_support::install(&store, "money-hq");
        let l = Ledger::load(&store, &inst).unwrap();
        assert!(!l.accounts.is_empty(), "accounts");
        assert!(!l.categories.is_empty(), "categories");
        assert!(!l.txns.is_empty(), "transactions");
        assert!(l.dbs.contains_key("budgets"));
        let today = local_today(&store);
        let o = overview(&store, &inst, YearMonth::of(today), None).unwrap();
        let v = serde_json::to_value(&o).unwrap();
        assert!(v["netWorth"]["amount"].is_string());
        assert!(v["budget"].is_array());
        let bm = budget_month(&store, &inst, &l, YearMonth::of(today)).unwrap();
        assert!(!bm.categories.is_empty());
        let sankey = emp_finance::metrics::cashflow_sankey(
            &l.txns,
            &l.categories,
            today - chrono::Duration::days(90),
            today,
        );
        assert!(!sankey.nodes.is_empty());
    }

    /// "Kept from income · 3 months" (fix1 r3, OTHER): the overview reports the income behind the rate, so with no
    /// income in those 3 months the tile reads "—" rather than 0.0%.
    #[test]
    fn the_overview_reports_the_income_behind_the_savings_rate() {
        let (_dir, store) = test_support::temp_store();
        let (_, inst) = test_support::install(&store, "money-hq");
        let today = local_today(&store);
        let month = YearMonth::of(today);
        let (from, to) = emp_finance::metrics::savings_window(today);
        let l = Ledger::load(&store, &inst).unwrap();
        let income: HashSet<&str> = l
            .categories
            .iter()
            .filter(|c| c.is_income)
            .map(|c| c.id.as_str())
            .collect();
        let earned: Vec<String> = l
            .txns
            .iter()
            .filter(|t| t.counts() && !t.is_transfer() && t.date >= from && t.date <= to)
            .filter(|t| t.category_id.as_deref().is_some_and(|c| income.contains(c)))
            .map(|t| t.id.clone())
            .collect();
        let sum: Decimal = l
            .txns
            .iter()
            .filter(|t| earned.contains(&t.id))
            .map(|t| t.amount)
            .sum();
        let v = serde_json::to_value(overview(&store, &inst, month, None).unwrap()).unwrap();
        assert_eq!(money_of(&v["income3m"]), sum.round_dp(2));
        assert!(
            !earned.is_empty(),
            "the sample has income in the last 3 months"
        );
        txns_delete(&store, &inst, &earned).unwrap();
        let v = serde_json::to_value(overview(&store, &inst, month, None).unwrap()).unwrap();
        assert_eq!(money_of(&v["income3m"]), Decimal::ZERO);
        assert_eq!(v["savingsRate3m"].as_f64(), Some(0.0));
    }

    fn money_of(v: &serde_json::Value) -> Decimal {
        v["amount"].as_str().unwrap().parse().unwrap()
    }

    #[test]
    fn net_worth_is_one_figure_on_every_screen() {
        let (_dir, store) = test_support::temp_store();
        let (_, money) = test_support::install(&store, "money-hq");
        let today = local_today(&store);
        let month = YearMonth::of(today);
        assert!(
            portfolio_marks_cached(&store, None, &money, today, None)
                .unwrap()
                .is_none()
        );
        let check = |marks: Option<&PortfolioMarks>| {
            let o = serde_json::to_value(overview(&store, &money, month, marks).unwrap()).unwrap();
            let (nw, a, li) = (
                money_of(&o["netWorth"]),
                money_of(&o["assets"]),
                money_of(&o["liabilities"]),
            );
            assert_eq!(nw, a - li);
            // The hero (series' last point) and the overview (Accounts tiles, Home) are the same number.
            for months in [Some(6), Some(12), None] {
                let s = networth_series(&store, &money, months, marks).unwrap();
                let last = s.net.last().copied().unwrap();
                assert!(
                    (last - emp_finance::money::to_f64(nw)).abs() < 0.005,
                    "{last} vs {nw}"
                );
            }
            o
        };
        let without = check(None);
        assert!(without.get("investments").is_none());

        // With Portfolio installed its value replaces the investment accounts, once.
        test_support::install(&store, "portfolio");
        let (marks, need) = portfolio_marks_cached(&store, None, &money, today, None)
            .unwrap()
            .expect("portfolio");
        assert_eq!(
            need,
            MarksRefresh::default(),
            "no router: nothing to refetch"
        );
        let with = check(Some(&marks));
        let inv = money_of(&with["investments"]);
        assert_eq!(inv, marks.value_at(today));
        let l = Ledger::load(&store, &money).unwrap();
        let ledger_inv: Decimal = l
            .accounts
            .iter()
            .filter(|a| a.kind == AccountType::Investment && !a.closed)
            .map(|a| l.balance(a, today))
            .sum();
        assert_eq!(
            money_of(&with["netWorth"]) - money_of(&without["netWorth"]),
            inv - ledger_inv
        );
        // efMonths is exactly efBalance / essentialMonthly.
        let ef = emp_finance::money::to_f64(money_of(&with["efBalance"]));
        let ess = emp_finance::money::to_f64(money_of(&with["essentialMonthly"]));
        if ess > 0.0 {
            assert!((with["efMonths"].as_f64().unwrap() - ef / ess).abs() < 1e-9);
        }
    }

    #[test]
    fn life_app_metrics_are_the_overview_figures() {
        let (_dir, store) = test_support::temp_store();
        let (_, money) = test_support::install(&store, "money-hq");
        test_support::install(&store, "portfolio");
        register_metric_provider(&store);
        let today = local_today(&store);
        let from = today - chrono::Duration::days(31);
        let marks = portfolio_marks_cached(&store, None, &money, today, Some(from))
            .unwrap()
            .map(|(m, _)| m);
        let o = serde_json::to_value(
            overview(&store, &money, YearMonth::of(today), marks.as_ref()).unwrap(),
        )
        .unwrap();
        let m = store.lifeapp_metrics(&money, &[]).unwrap();
        let val = |k: &str| m.get(k).map(|v| v.value.clone()).unwrap_or(Value::Null);
        let num = |k: &str| val(k).as_f64().unwrap_or(f64::NAN);
        let dec = |k: &str| emp_finance::money::to_f64(money_of(&o[k]));
        assert!((num("net_worth") - dec("netWorth")).abs() < 0.005);
        assert!((num("net_worth_delta_30d") - dec("netWorthDelta30d")).abs() < 0.005);
        assert!((num("savings_rate_3m") - o["savingsRate3m"].as_f64().unwrap()).abs() < 1e-9);
        assert!((num("essential_monthly_spend") - dec("essentialMonthly")).abs() < 0.005);
        assert!((num("ef_balance") - dec("efBalance")).abs() < 0.005);
        assert!(
            (num("ef_months") - o["efMonths"].as_f64().unwrap()).abs() < 1e-6,
            "{} vs {}",
            num("ef_months"),
            o["efMonths"]
        );
        assert_eq!(
            val("debt_free_date").as_str(),
            o["debtFreeDate"].as_str(),
            "one debt-free date"
        );
        for (metric, field) in [
            ("to_be_assigned", "toBeAssigned"),
            ("left_to_spend", "leftToSpend"),
        ] {
            match o.get(field) {
                Some(v) => {
                    assert!((num(metric) - emp_finance::money::to_f64(money_of(v))).abs() < 0.005)
                }
                None => assert!(val(metric).is_null(), "{metric}: no figure, no fallback"),
            }
        }
        // "Show math" reproduces the result.
        let math = &m["net_worth"].math;
        assert_eq!(math[0].label, "Assets");
        assert_eq!(math[1].label, "Liabilities");
        assert!(marks.is_some());
        assert_eq!(
            math.get(2).map(|l| l.label.as_str()),
            Some("of which Investments"),
            "the provider, not the built-in, computed it"
        );
    }

    #[test]
    fn debt_free_date_is_the_minimum_payments_plan() {
        let (_dir, store) = test_support::temp_store();
        let (_, money) = test_support::install(&store, "money-hq");
        let today = local_today(&store);
        let l = Ledger::load(&store, &money).unwrap();
        let debts = ledger_debts(&l, today);
        let o = serde_json::to_value(overview(&store, &money, YearMonth::of(today), None).unwrap())
            .unwrap();
        // The sample's card and loan are entered as amounts owed (positive openings): they are debts, and
        // liabilities in net worth — never assets.
        assert_eq!(debts.len(), 2, "card and student loan");
        let owed: Decimal = debts.iter().map(|d| d.balance).sum();
        assert!(money_of(&o["liabilities"]) >= owed);
        // The Debt tab's planner, same debts, minimums only, starting next month.
        let req = emp_finance::debt::DebtPlanRequest {
            debts: debts
                .iter()
                .map(|d| emp_finance::debt::DebtInput {
                    name: d.name.clone(),
                    balance: d.balance.to_string(),
                    apr_pct: d.apr_pct.to_string(),
                    min_payment: d.min_payment.to_string(),
                })
                .collect(),
            strategy: emp_finance::debt::Strategy::Avalanche,
            extra_monthly: "0".into(),
            order: None,
            start_month: YearMonth::of(today).next(),
        };
        let plan = emp_finance::debt::plan(&req).unwrap();
        let min = plan
            .strategies
            .iter()
            .find(|s| s.strategy == "minimum")
            .unwrap();
        assert_eq!(
            o.get("debtFreeDate").and_then(Value::as_str),
            min.payoff_date.map(|m| m.to_string()).as_deref()
        );
        assert!(debts.iter().all(|d| d.min_payment > Decimal::ZERO));
    }

    #[test]
    fn the_series_reaches_back_to_portfolio_history() {
        let (_dir, store) = test_support::temp_store();
        let (_, money) = test_support::install(&store, "money-hq");
        test_support::install(&store, "portfolio");
        let today = local_today(&store);
        let (marks, _) = portfolio_marks_cached(&store, None, &money, today, Some(NaiveDate::MIN))
            .unwrap()
            .unwrap();
        let l = Ledger::load(&store, &money).unwrap();
        let ledger_first = l.txns.iter().map(|t| t.date).min().unwrap();
        let first = marks.first_date().unwrap().min(ledger_first);
        let s = networth_series(&store, &money, None, Some(&marks)).unwrap();
        assert_eq!(s.t.first().cloned(), Some(YearMonth::of(first).to_string()));
        assert!(
            (s.net.last().copied().unwrap()
                - emp_finance::money::to_f64(
                    l.net_worth_point(today, Some(marks.value_at(today)))
                        .unwrap()
                        .net_worth
                ))
            .abs()
                < 0.005
        );
    }

    #[test]
    fn manual_snapshots_override_past_months_but_automatic_ones_do_not() {
        let (_dir, store) = test_support::temp_store();
        let (_, inst) = test_support::install(&store, "money-hq");
        let today = local_today(&store);
        let l = Ledger::load(&store, &inst).unwrap();
        let d = l.dbs.get("networth").unwrap();
        let ids: Vec<String> = d.rows.iter().map(|r| r.id.clone()).collect();
        store.db_rows_delete(&ids).unwrap();
        let (acol, lcol) = (
            d.keyed_id("assets", &["Assets"]).unwrap(),
            d.keyed_id("liabilities", &["Liabilities"]).unwrap(),
        );
        let auto = d.keyed("source", &["Source"]).and_then(|p| {
            p.select_options()
                .into_iter()
                .find(|o| norm(&o.name) == "automatic")
                .map(|o| (p.id.clone(), o.id))
        });
        let cur = YearMonth::of(today);
        let row = |m: YearMonth, assets: &str, automatic: bool| {
            let mut v = BTreeMap::new();
            v.insert(d.title_id().to_owned(), CellValue::text(&m.to_string()));
            v.insert(
                acol.clone(),
                CellValue::Money {
                    v: Some(assets.into()),
                    cur: "USD".into(),
                },
            );
            v.insert(
                lcol.clone(),
                CellValue::Money {
                    v: Some("0".into()),
                    cur: "USD".into(),
                },
            );
            if let (true, Some((col, opt))) = (automatic, &auto) {
                v.insert(
                    col.clone(),
                    CellValue::Select {
                        v: Some(opt.clone()),
                    },
                );
            }
            v
        };
        store
            .db_rows_insert_bulk(
                d.id(),
                vec![
                    row(cur.plus_months(-1), "1", false),
                    row(cur.plus_months(-2), "2", true),
                    row(cur, "3", false),
                ],
                None,
            )
            .unwrap();
        let s = networth_series(&store, &inst, Some(6), None).unwrap();
        let at = |m: YearMonth| {
            s.t.iter()
                .position(|t| *t == m.to_string())
                .map(|i| s.net[i])
        };
        assert_eq!(
            at(cur.plus_months(-1)),
            Some(1.0),
            "a manual snapshot is the user's record"
        );
        assert_ne!(
            at(cur.plus_months(-2)),
            Some(2.0),
            "automatic rows never override the computation"
        );
        assert_ne!(at(cur), Some(3.0), "the current month is always live");
    }

    #[test]
    fn automatic_networth_snapshot_fills_the_current_month_once() {
        let (_dir, store) = test_support::temp_store();
        let (_, inst) = test_support::install(&store, "money-hq");
        let l = Ledger::load(&store, &inst).unwrap();
        let d = l.dbs.get("networth").expect("net worth database");
        let ids: Vec<String> = d.rows.iter().map(|r| r.id.clone()).collect();
        store.db_rows_delete(&ids).unwrap();

        let written = auto_networth_snapshots(&store).unwrap();
        assert_eq!(written, vec![d.id().to_owned()]);
        let l = Ledger::load(&store, &inst).unwrap();
        let d = l.dbs.get("networth").unwrap();
        assert_eq!(d.rows.len(), 1);
        let today = local_today(&store);
        assert_eq!(d.title(&d.rows[0]), YearMonth::of(today).to_string());
        let src = d.keyed("source", &["Source"]);
        assert_eq!(d.option_name(&d.rows[0], src).as_deref(), Some("Automatic"));
        let assets = d.keyed_id("assets", &["Assets"]).unwrap();
        assert!(matches!(
            d.rows[0].values.get(&assets),
            Some(CellValue::Money { v: Some(_), .. })
        ));

        // Once per month: a second run writes nothing.
        assert!(auto_networth_snapshots(&store).unwrap().is_empty());
    }

    #[test]
    fn budget_config_follows_the_wizard_answers() {
        let a = |v: Value| v.as_object().cloned().unwrap();
        let c = budget_config_from_answers(&a(json!({
            "method": "fifty_thirty_twenty",
            "currency": { "code": "USD", "monthStartDay": 15 },
            "income": { "stability": "irregular" }
        })));
        assert_eq!(c.method, BudgetMethod::FiftyThirtyTwenty);
        assert_eq!(c.month_start_day, 15);
        assert!(!c.income_buffer, "50/30/20 assigns no income");
        let c = budget_config_from_answers(&a(json!({
            "method": "zero_based",
            "currency": { "monthStartDay": 31 },
            "income": { "stability": "irregular" }
        })));
        assert_eq!(c.method, BudgetMethod::ZeroBased);
        assert_eq!(c.month_start_day, 28);
        assert!(c.income_buffer);
        let c = budget_config_from_answers(&a(json!({ "method": "made_up" })));
        assert_eq!(c.method, BudgetMethod::ZeroBased);
        assert_eq!(c.month_start_day, 1);
    }

    #[test]
    fn budget_config_prefers_stored_then_answers() {
        let (_dir, store) = test_support::temp_store();
        let (_, inst) = test_support::install(&store, "money-hq");
        let answers = store.lifeapp_answers(&inst).unwrap();
        let expected: BudgetMethod = serde_json::from_value(answers["method"].clone()).unwrap();
        assert_eq!(budget_config(&store, &inst).method, expected);
        let stored = BudgetConfig {
            method: BudgetMethod::Envelopes,
            month_start_day: 5,
            income_buffer: false,
            savings_target_pct: None,
        };
        store
            .kv_set_any(BUDGET_NS, &inst, json!(stored), None)
            .unwrap();
        assert_eq!(budget_config(&store, &inst), stored);
    }

    #[test]
    fn generated_databases_are_found_after_renames() {
        let (_dir, store) = test_support::temp_store();
        let (_, inst) = test_support::install(&store, "money-hq");
        let l = Ledger::load(&store, &inst).unwrap();
        let budgets = l.dbs.get("budgets").expect("budgets").clone();
        let assigned = budgets.keyed_id("assigned", &["Assigned"]).unwrap();
        let before = l.assignments.len();
        assert!(before > 0, "sample budget assignments");
        // Rename the database and its roleless column: title and name heuristics would both miss it now.
        store
            .page_update_meta(
                budgets.id(),
                emp_store::model::PageMetaPatch {
                    title: Some("Spending plan".into()),
                    ..Default::default()
                },
            )
            .unwrap();
        store
            .db_property_update(
                &assigned,
                emp_store::dbmodel::PropertyPatch {
                    name: Some("Planned".into()),
                    ..Default::default()
                },
            )
            .unwrap();
        let l = Ledger::load(&store, &inst).unwrap();
        let d = l.dbs.get("budgets").expect("budgets after rename");
        assert_eq!(d.id(), budgets.id());
        assert_eq!(
            d.keyed_id("assigned", &["Assigned"]).as_deref(),
            Some(assigned.as_str())
        );
        assert_eq!(l.assignments.len(), before);
        assert!(l.dbs.contains_key("transactions"));
    }

    #[test]
    fn unknown_instances_are_not_found() {
        let (_dir, store) = test_support::temp_store();
        let e = Ledger::load(&store, "00000000-0000-0000-0000-000000000000").unwrap_err();
        assert_eq!(e.code, ErrorCode::NotFound);
    }

    // ── ledger views and key-based writes (ULTRANOTE-1.0 §5)

    fn d(s: &str) -> Decimal {
        s.parse().unwrap()
    }

    /// The parts of a ledger the incremental update must reproduce exactly.
    fn ledger_parts(l: &Ledger) -> impl PartialEq + std::fmt::Debug + use<> {
        (
            l.txns.clone(),
            l.txn_meta.clone(),
            l.accounts.clone(),
            l.acct_meta.clone(),
            l.categories.clone(),
            l.cat_meta.clone(),
            l.colors.clone(),
            l.assignments.clone(),
            l.payees.clone(),
            l.dbs
                .iter()
                .map(|(k, d)| (k.clone(), d.rows.to_vec()))
                .collect::<Vec<_>>(),
        )
    }

    /// The ledger built from scratch over the databases as they are now.
    fn fresh_ledger(store: &Store, inst: &str) -> Ledger {
        let lay = instance_layout(store, inst).unwrap();
        let dbs: BTreeMap<String, InstanceDb> = lay
            .dbs
            .into_iter()
            .map(|(k, schema, prop_keys)| {
                let rows =
                    super::super::db::all_rows(store, schema.database.id.as_str(), None).unwrap();
                (
                    k,
                    InstanceDb {
                        schema,
                        rows: SharedRows::from(rows),
                        prop_keys,
                    },
                )
            })
            .collect();
        Ledger::build(dbs, base_currency(store)).unwrap()
    }

    #[test]
    fn a_cold_build_decodes_the_transactions_world_beside_them_and_reads_the_rest_first() {
        let (_dir, store) = test_support::temp_store();
        let inst = empty_money(&store);
        let lay = read_instance_layout(&store, &inst).unwrap();
        let schemas: Vec<&DbSchema> = lay.dbs.iter().map(|(_, s, _)| s).collect();
        let key_of = |id: &str| {
            lay.dbs
                .iter()
                .find(|(_, s, _)| s.database.id == id)
                .map(|(k, _, _)| k.as_str())
        };
        let at = lay
            .dbs
            .iter()
            .position(|(k, _, _)| k == "transactions")
            .unwrap();
        let (warm, rest) = read_plan(&schemas, at);
        let warm: Vec<&str> = warm.iter().map(|id| key_of(id).unwrap()).collect();
        // What the transactions link to, and the budget lines their categories link to: nothing else (recurring,
        // goals, rules, ... link to the transactions' world, not the other way round).
        let mut linked = warm.clone();
        linked.sort_unstable();
        assert_eq!(linked, ["accounts", "budgets", "categories", "payees"]);
        let pos = |k: &str| warm.iter().position(|w| *w == k).unwrap();
        assert!(
            pos("budgets") > pos("categories"),
            "nearest first: {warm:?}"
        );
        // Every other database is read once, the ones that do not wait for the transactions' decode first.
        let mut all = rest.clone();
        all.sort_unstable();
        assert_eq!(
            all,
            (0..lay.dbs.len()).filter(|i| *i != at).collect::<Vec<_>>()
        );
        let read: Vec<&str> = rest.iter().map(|i| lay.dbs[*i].0.as_str()).collect();
        if let Some(n) = read.iter().position(|k| *k == "networth") {
            assert_eq!(n, 0, "net worth links to nothing: {read:?}");
        }
        // Without transactions in the layout's reach, nothing is warmed.
        assert_eq!(read_plan(&schemas, lay.dbs.len()).0, Vec::<String>::new());
    }

    #[test]
    fn a_large_cold_build_parses_every_transaction_once_in_row_order() {
        let (_dir, store) = test_support::temp_store();
        let inst = empty_money(&store);
        let l = Ledger::load(&store, &inst).unwrap();
        let acct = checking_of(&l);
        let cats: Vec<String> = l
            .categories
            .iter()
            .filter(|c| !c.is_income)
            .map(|c| c.id.clone())
            .collect();
        let tdb = l.db("transactions").unwrap().id().to_owned();
        drop(l);
        for i in 0..12_i64 {
            txn_create(
                &store,
                &TxnCreateReq {
                    instance_id: inst.clone(),
                    date: (NaiveDate::from_ymd_opt(2026, 11, 30).unwrap()
                        - chrono::Duration::days(i * 9))
                    .to_string(),
                    payee: format!("Shop {}", i % 5),
                    amount: format!("-{}.{:02}", 10 + i, i * 7 % 100),
                    account_id: acct.clone(),
                    category_id: Some(cats[i as usize % cats.len()].clone()),
                    memo: None,
                },
            )
            .unwrap();
        }
        clear_ledger_cache();
        let small: Decimal = Ledger::load(&store, &inst)
            .unwrap()
            .txns
            .iter()
            .map(|t| t.amount)
            .sum();
        // 4,500 rows (12 × 375): past the parallel parse's threshold, in many chunks.
        let seed: Vec<BTreeMap<String, CellValue>> = store
            .db_rows_snapshot(&tdb)
            .unwrap()
            .0
            .into_iter()
            .map(|r| r.values)
            .collect();
        assert_eq!(seed.len(), 12);
        let more: Vec<BTreeMap<String, CellValue>> =
            seed.iter().cycle().take(4_500 - 12).cloned().collect();
        for chunk in more.chunks(1_000) {
            store
                .db_rows_insert_bulk(&tdb, chunk.to_vec(), None)
                .unwrap();
        }
        const { assert!(4_500 >= PARALLEL_TXNS_MIN) };
        clear_ledger_cache();
        let l = Ledger::load(&store, &inst).unwrap();
        let rows = store.db_rows_snapshot(&tdb).unwrap().0;
        assert_eq!(
            l.txns.iter().map(|t| t.id.as_str()).collect::<Vec<_>>(),
            rows.iter().map(|r| r.id.as_str()).collect::<Vec<_>>()
        );
        assert_eq!(l.txn_meta.len(), 4_500);
        let total: Decimal = l.txns.iter().map(|t| t.amount).sum();
        assert_eq!(total, small * Decimal::from(375));
    }

    #[test]
    fn the_ledger_updated_in_place_equals_a_fresh_build_after_each_kind_of_edit() {
        let _caches = KEEP_CACHES.read();
        let (_dir, store) = test_support::temp_store();
        let inst = empty_money(&store);
        let l = Ledger::load(&store, &inst).unwrap();
        let acct = l.accounts[0].id.clone();
        let cats: Vec<String> = l.categories.iter().map(|c| c.id.clone()).collect();
        let mut ids = Vec::new();
        for (i, (day, amt)) in [
            ("2026-01-03", "-12.50"),
            ("2026-01-04", "-40"),
            ("2026-01-05", "2500"),
            ("2026-01-06", "-7.25"),
        ]
        .into_iter()
        .enumerate()
        {
            let req: TxnCreateReq = serde_json::from_value(json!({
                "instanceId": inst, "date": day, "payee": format!("Shop {i}"), "amount": amt, "accountId": acct,
            }))
            .unwrap();
            ids.push(txn_create(&store, &req).unwrap());
        }
        drop(l);
        let check = |what: &str| {
            let l = Ledger::load(&store, &inst).unwrap();
            assert_eq!(
                ledger_parts(&l),
                ledger_parts(&fresh_ledger(&store, &inst)),
                "after {what}"
            );
        };
        check("creating transactions");
        // Value edits of existing rows: categorise (a two-way relation), memo, amount, review flag.
        let edits = [
            json!([{ "id": ids[0], "categoryId": cats[1] }]),
            json!([{ "id": ids[1], "memo": "Lunch" }]),
            json!([{ "id": ids[3], "amount": "-9.75" }]),
            json!([{ "id": ids[0], "categoryId": cats[2] }, { "id": ids[1], "categoryId": cats[1] }]),
            json!([{ "id": ids[2], "date": "2026-01-02" }]),
        ];
        for (i, e) in edits.into_iter().enumerate() {
            let patched_before = PATCHED_IN_PLACE.get();
            let patch: Vec<TxnPatch> = serde_json::from_value(e).unwrap();
            txns_update(&store, &inst, &patch).unwrap();
            check(&format!("edit {i}"));
            // Every value edit was applied row by row (the categorised rows' two-way relation included).
            assert_eq!(
                PATCHED_IN_PLACE.get(),
                patched_before + 1,
                "edit {i} rebuilt every transaction"
            );
        }
        // A budget assignment (Budgets only), a deletion, a new account.
        let m = YearMonth::of(NaiveDate::from_ymd_opt(2026, 1, 1).unwrap());
        assign_many(
            &store,
            &inst,
            m,
            &[(cats[1].clone(), Decimal::new(5000, 2))],
        )
        .unwrap();
        check("a budget assignment");
        txns_delete(&store, &inst, &[ids[3].clone()]).unwrap();
        check("a deletion");
        let req: AccountCreateReq = serde_json::from_value(json!({
            "instanceId": inst, "name": "Savings", "type": "savings", "opening": "100"
        }))
        .unwrap();
        account_create(&store, &req).unwrap();
        check("a new account");
    }

    /// Drops one instance's cached ledger (tests run in parallel and share the cache).
    fn forget_ledger(inst: &str) {
        LEDGERS.lock().remove(inst);
    }

    /// The JSON of a read, without the moment it was made (`asOf`).
    fn frame_json<T: Serialize>(r: &FrameRead<T>) -> Value {
        let mut v = serde_json::to_value(r).unwrap();
        if let Some(o) = v.as_object_mut() {
            o.remove("asOf");
        }
        v
    }

    #[test]
    fn money_first_frame_reads_come_from_stored_views_until_their_data_changes() {
        let (_dir, store) = test_support::temp_store();
        let inst = empty_money(&store);
        let l = Ledger::load(&store, &inst).unwrap();
        let acct = l.accounts[0].id.clone();
        let cat = l
            .categories
            .iter()
            .find(|c| !c.is_income && !c.is_saving)
            .unwrap()
            .id
            .clone();
        drop(l);
        let today = local_today(&store);
        let m = YearMonth::of(today);
        let req: TxnCreateReq = serde_json::from_value(json!({
            "instanceId": inst, "date": today.to_string(), "payee": "Corner Grocery", "amount": "-42.10",
            "accountId": acct, "categoryId": cat,
        }))
        .unwrap();
        let id = txn_create(&store, &req).unwrap();
        // Computed (and stored) while the ledger is built.
        let ov = overview_read(&store, None, &inst, m).unwrap();
        let lv = ledger_read(&store, &inst).unwrap();
        let nw = networth_read(&store, None, &inst, "1y", Some(12)).unwrap();
        assert!(matches!(ov, FrameRead::Computed(_)) && matches!(lv, FrameRead::Computed(_)));
        // A new session (no ledger in memory): the same answers from the stored views, and no ledger is built.
        forget_ledger(&inst);
        let ov2 = overview_read(&store, None, &inst, m).unwrap();
        let lv2 = ledger_read(&store, &inst).unwrap();
        let nw2 = networth_read(&store, None, &inst, "1y", Some(12)).unwrap();
        assert!(
            matches!(ov2, FrameRead::Stored(_))
                && matches!(lv2, FrameRead::Stored(_))
                && matches!(nw2, FrameRead::Stored(_))
        );
        assert_eq!(frame_json(&ov2), frame_json(&ov));
        assert_eq!(frame_json(&lv2), frame_json(&lv));
        assert_eq!(frame_json(&nw2), frame_json(&nw));
        assert!(
            LEDGERS.lock().get(&inst).is_none(),
            "the stored views build no ledger"
        );
        // Another month or range is not what was stored: computed.
        assert!(matches!(
            overview_read(&store, None, &inst, m.plus_months(-1)).unwrap(),
            FrameRead::Computed(_)
        ));
        // ...and browsing another month leaves this month's stored view in place for the next session.
        forget_ledger(&inst);
        let back = overview_read(&store, None, &inst, m).unwrap();
        assert!(matches!(back, FrameRead::Stored(_)));
        assert_eq!(frame_json(&back), frame_json(&ov));
        forget_ledger(&inst);
        assert!(matches!(
            networth_read(&store, None, &inst, "6m", Some(6)).unwrap(),
            FrameRead::Computed(_)
        ));
        // The data moved since: never the stored answer, even with no ledger in memory.
        let patch: Vec<TxnPatch> =
            serde_json::from_value(json!([{ "id": id, "amount": "-50.00" }])).unwrap();
        txns_update(&store, &inst, &patch).unwrap();
        forget_ledger(&inst);
        let ov3 = overview_read(&store, None, &inst, m).unwrap();
        assert!(matches!(ov3, FrameRead::Computed(_)));
        assert_ne!(
            frame_json(&ov3),
            frame_json(&ov),
            "the edit moved the overview"
        );
        // ...and the next session reads the view stored after that edit.
        forget_ledger(&inst);
        assert_eq!(
            frame_json(&overview_read(&store, None, &inst, m).unwrap()),
            frame_json(&ov3)
        );
        // A view another build of the app stored (an update that changes a figure or adds a field), or one from
        // before builds were recorded, is never the first frame: computed, and stored again for this build.
        let key = frame_key(FRAME_OVERVIEW, &inst);
        for older in [json!("0.9.0+1+older"), Value::Null] {
            let mut v = store.kv_get_any(FRAME_NS, &key).unwrap().unwrap();
            match older {
                Value::Null => {
                    v.as_object_mut().unwrap().remove("build");
                }
                b => v["build"] = b,
            }
            store.kv_set_any(FRAME_NS, &key, v, None).unwrap();
            FRAME_STORED.lock().remove(&key);
            forget_ledger(&inst);
            assert!(matches!(
                overview_read(&store, None, &inst, m).unwrap(),
                FrameRead::Computed(_)
            ));
            forget_ledger(&inst);
            assert!(matches!(
                overview_read(&store, None, &inst, m).unwrap(),
                FrameRead::Stored(_)
            ));
        }
    }

    #[test]
    fn the_glance_answers_from_its_snapshot_until_asked_fresh() {
        let (_dir, store) = test_support::temp_store();
        let inst = empty_money(&store);
        let l = Ledger::load(&store, &inst).unwrap();
        let acct = l.accounts[0].id.clone();
        let cat = l
            .categories
            .iter()
            .find(|c| !c.is_income && !c.is_saving)
            .unwrap()
            .id
            .clone();
        drop(l);
        let today = local_today(&store);
        let req: TxnCreateReq = serde_json::from_value(json!({
            "instanceId": inst, "date": today.to_string(), "payee": "Corner Grocery", "amount": "-42.10",
            "accountId": acct, "categoryId": cat,
        }))
        .unwrap();
        let id = txn_create(&store, &req).unwrap();
        // First ever: no snapshot, so the ledger is built and the snapshot stored. (Only this instance's cached
        // ledger is dropped: other tests share the cache.)
        forget_ledger(&inst);
        let first = glance(&store, &inst, false).unwrap();
        assert!(!first.stale);
        assert_eq!(first.month, YearMonth::of(today).to_string());
        // A new session (no cached ledger): answered from the snapshot, without building the ledger.
        forget_ledger(&inst);
        let again = glance(&store, &inst, false).unwrap();
        assert!(!again.stale);
        assert_eq!(again.to_review, first.to_review);
        assert!(
            LEDGERS.lock().get(&inst).is_none(),
            "the snapshot path builds no ledger"
        );
        // Data moved since the snapshot: still answered from it, but marked stale; `fresh` rebuilds.
        let patch: Vec<TxnPatch> =
            serde_json::from_value(json!([{ "id": id, "memo": "Milk" }])).unwrap();
        txns_update(&store, &inst, &patch).unwrap();
        forget_ledger(&inst);
        assert!(glance(&store, &inst, false).unwrap().stale);
        let fresh = glance(&store, &inst, true).unwrap();
        assert!(!fresh.stale);
        assert!(!glance(&store, &inst, false).unwrap().stale);
        // A snapshot another build of the app computed (an update): still Home's first answer, but stale, and the
        // fresh answer stores this build's.
        let mut v = store.kv_get_any(GLANCE_NS, &inst).unwrap().unwrap();
        v["build"] = json!("0.9.0+1+older");
        store.kv_set_any(GLANCE_NS, &inst, v, None).unwrap();
        forget_ledger(&inst);
        assert!(glance(&store, &inst, false).unwrap().stale);
        assert!(!glance(&store, &inst, true).unwrap().stale);
        forget_ledger(&inst);
        assert!(!glance(&store, &inst, false).unwrap().stale);
    }

    /// walk-enc#7: with nothing assigned this month, spending in a category is not "over budget" on Home (under
    /// zero-based Home suggests setting a budget instead); once the month has a budget, an overspent category is the
    /// alert.
    #[test]
    fn the_glance_calls_nothing_over_budget_without_a_budget() {
        let (_dir, store) = test_support::temp_store();
        let inst = empty_money(&store);
        store
            .kv_set_any(
                BUDGET_NS,
                &inst,
                json!({ "method": "zero_based", "monthStartDay": 1 }),
                None,
            )
            .unwrap();
        let l = Ledger::load(&store, &inst).unwrap();
        let acct = checking_of(&l);
        let cat = l
            .categories
            .iter()
            .find(|c| !c.is_income && !c.is_saving)
            .unwrap()
            .id
            .clone();
        drop(l);
        let today = local_today(&store);
        let req: TxnCreateReq = serde_json::from_value(json!({
            "instanceId": inst, "date": today.to_string(), "payee": "Pingo Doce", "amount": "-42.80",
            "accountId": acct, "categoryId": cat,
        }))
        .unwrap();
        txn_create(&store, &req).unwrap();
        let g = glance(&store, &inst, true).unwrap();
        assert!(g.left.is_none(), "no budget this month");
        assert!(
            g.alert.as_ref().is_none_or(|a| a.kind != "over"),
            "nothing is over a budget that does not exist: {:?}",
            g.alert
        );
        // An older snapshot that recorded an "over" without a budget is not shown as one either.
        let mut v = store.kv_get_any(GLANCE_NS, &inst).unwrap().unwrap();
        v["over"] = json!(["Groceries", "42.80"]);
        let snap: GlanceSnapshot = serde_json::from_value(v).unwrap();
        assert!(glance_of(&snap, today, &snap.rev).alert.is_none());
        // With a budget, the overspent category is the alert.
        assign_many(
            &store,
            &inst,
            YearMonth::of(today),
            &[(cat.clone(), Decimal::new(1000, 2))],
        )
        .unwrap();
        let g = glance(&store, &inst, true).unwrap();
        // Home's bar: what went out, of a budget that is `left + spent`.
        assert_eq!(g.left.as_deref(), Some("-32.8"));
        assert_eq!(g.spent.as_deref(), Some("42.8"));
        let a = g.alert.expect("an over-budget alert");
        assert_eq!(a.kind, "over");
        assert_eq!(a.amount, "32.8");
    }

    #[test]
    fn a_warm_metrics_pass_reuses_the_money_overrides_until_the_ledger_moves() {
        let (_dir, store) = test_support::temp_store();
        register_metric_provider(&store);
        let inst = empty_money(&store);
        let runs = || OVERRIDES_RUN.lock().get(&inst).copied().unwrap_or(0);
        let first = store.lifeapp_metrics(&inst, &[]).unwrap();
        let after_first = runs();
        assert!(after_first >= 1, "the first pass computes the overrides");
        let again = store.lifeapp_metrics(&inst, &[]).unwrap();
        assert_eq!(runs(), after_first, "a warm pass skips them");
        assert_eq!(
            first.get("net_worth").map(|v| v.value.clone()),
            again.get("net_worth").map(|v| v.value.clone())
        );
        // A transaction moves the ledger: the next pass computes them again, with the new figure.
        let l = Ledger::load(&store, &inst).unwrap();
        let req: TxnCreateReq = serde_json::from_value(json!({
            "instanceId": inst, "date": local_today(&store).to_string(), "payee": "Corner Grocery",
            "amount": "-42.10", "accountId": l.accounts[0].id,
        }))
        .unwrap();
        drop(l);
        txn_create(&store, &req).unwrap();
        let moved = store.lifeapp_metrics(&inst, &[]).unwrap();
        assert!(runs() > after_first);
        assert_ne!(
            moved.get("net_worth").map(|v| v.value.clone()),
            first.get("net_worth").map(|v| v.value.clone())
        );
    }

    /// A Money HQ install without sample rows: the Quick-mode Checking account and the default categories.
    fn empty_money(store: &Store) -> String {
        let ws = store.workspace_list().unwrap().remove(0).id;
        let req: emp_store::LifeappInstall = serde_json::from_value(json!({
            "appId": "money-hq", "answers": {}, "mode": "quick", "disabledKeys": [], "workspaceId": ws, "sampleData": false
        }))
        .unwrap();
        store
            .lifeapp_install(&req, &emp_store::NoProgress)
            .unwrap()
            .instance_id
    }

    #[test]
    fn option_keys_survive_generated_ids_and_renames() {
        assert_eq!(
            key_of_option("credit_card", "Anything", ACCT_TYPES),
            "credit_card"
        );
        assert_eq!(
            key_of_option(
                "6f1c2b1e-0000-5000-8000-000000000000",
                "Credit card",
                ACCT_TYPES
            ),
            "credit_card"
        );
        assert_eq!(key_of_option("x1", "Sinking fund", GOAL_KINDS), "sinking");
        assert_eq!(
            key_of_option("x2", "Emergency fund", GOAL_KINDS),
            "emergency"
        );
        assert_eq!(key_of_option("x3", "Reconciled", CLEARED), "reconciled");
        assert_eq!(
            key_of_option("x4", "Something else", CLEARED),
            "something_else"
        );
    }

    #[test]
    fn the_ledger_is_cached_until_a_database_changes() {
        let (_dir, store) = test_support::temp_store();
        clear_ledger_cache();
        let inst = empty_money(&store);
        let a = Ledger::load(&store, &inst).unwrap();
        let b = Ledger::load(&store, &inst).unwrap();
        assert!(
            Arc::ptr_eq(&a, &b),
            "unchanged databases reuse the cached ledger"
        );
        let acct = a.accounts[0].id.clone();
        txn_create(
            &store,
            &TxnCreateReq {
                instance_id: inst.clone(),
                date: "2026-01-10".into(),
                payee: "Corner Cafe".into(),
                amount: "-12.50".into(),
                account_id: acct,
                category_id: None,
                memo: None,
            },
        )
        .unwrap();
        let c = Ledger::load(&store, &inst).unwrap();
        assert!(!Arc::ptr_eq(&a, &c), "a write invalidates the cache");
        assert_eq!(c.txns.len(), a.txns.len() + 1);
        assert_ne!(a.rev, c.rev);
    }

    /// K1: a ledger build that started before a lock (its epoch read before the lock cleared the caches) hands its
    /// ledger to its caller but stores nothing in the session caches: no ledger, rows, layout or view of the vault
    /// outlives the lock.
    #[test]
    fn a_build_started_before_a_lock_caches_nothing() {
        let (_dir, store) = test_support::temp_store();
        let inst = empty_money(&store);
        let lay = instance_layout(&store, &inst).unwrap();
        let db_ids: Vec<String> = lay
            .dbs
            .iter()
            .map(|(_, s, _)| s.database.id.clone())
            .collect();
        forget_ledger(&inst);
        // The build reads its epoch, then the vault locks (`drop_volatile_state` → `clear_ledger_cache`) before it
        // stores anything.
        let epoch = cache_epoch();
        clear_ledger_cache();
        let l = Ledger::load_since(&store, &inst, epoch).unwrap();
        assert!(!l.accounts.is_empty(), "the caller still gets its ledger");
        let _ = ledger_view_cached(&inst, &l, local_today(&store));
        assert!(
            LEDGERS.lock().get(&inst).is_none(),
            "no ledger cached after the lock"
        );
        assert!(
            VIEWS
                .lock()
                .get(&inst)
                .is_none_or(|(rev, _, _)| *rev != l.rev),
            "no ledger view cached after the lock"
        );
        assert!(
            LAYOUTS.lock().get(&inst).is_none(),
            "no layout cached after the lock"
        );
        let mut rows = ROWS.lock();
        for id in &db_ids {
            assert!(rows.get(id).is_none(), "no row set cached after the lock");
        }
        drop(rows);
        // Portfolio's cache follows the same epoch.
        let pf_epoch = cache_epoch();
        super::super::portfolio::clear_portfolio_cache();
        assert!(
            !epoch_current(pf_epoch),
            "clearing Portfolio's cache ends the epoch"
        );
    }

    #[test]
    fn manual_transactions_clear_split_and_reconcile_by_key() {
        let (_dir, store) = test_support::temp_store();
        let inst = empty_money(&store);
        let l = Ledger::load(&store, &inst).unwrap();
        let acct = l
            .accounts
            .iter()
            .find(|a| a.kind == AccountType::Checking)
            .unwrap()
            .id
            .clone();
        let cats: Vec<String> = l
            .categories
            .iter()
            .filter(|c| !c.is_income)
            .map(|c| c.id.clone())
            .collect();
        let new = |payee: &str, amount: &str, date: &str| {
            txn_create(
                &store,
                &TxnCreateReq {
                    instance_id: inst.clone(),
                    date: date.into(),
                    payee: payee.into(),
                    amount: amount.into(),
                    account_id: acct.clone(),
                    category_id: Some(cats[0].clone()),
                    memo: Some("lunch".into()),
                },
            )
            .unwrap()
        };
        let cafe = new("Corner Cafe", "-12.50", "2026-01-10");
        let shop = new("Hardware Store", "-100.00", "2026-01-12");
        let l = Ledger::load(&store, &inst).unwrap();
        let t = l.txns.iter().find(|t| t.id == cafe).unwrap();
        assert_eq!(t.payee, "Corner Cafe", "the payee row gives the exact name");
        assert_eq!(t.amount, d("-12.50"));
        let m = &l.txn_meta[&cafe];
        assert_eq!(
            (m.cleared.as_str(), m.source.as_str(), m.reviewed),
            ("uncleared", "manual", Some(true))
        );

        // Cleared by key.
        let patch: Vec<TxnPatch> = serde_json::from_value(
            json!([{ "id": cafe, "cleared": "cleared", "categoryId": null }]),
        )
        .unwrap();
        assert_eq!(txns_update(&store, &inst, &patch).unwrap(), 1);
        let l = Ledger::load(&store, &inst).unwrap();
        assert_eq!(l.txn_meta[&cafe].cleared, "cleared");
        assert!(
            l.txns
                .iter()
                .find(|t| t.id == cafe)
                .unwrap()
                .category_id
                .is_none(),
            "null clears the category"
        );
        let bad: Vec<TxnPatch> =
            serde_json::from_value(json!([{ "id": cafe, "cleared": "maybe" }])).unwrap();
        assert!(txns_update(&store, &inst, &bad).is_err());

        // Split −100 into −60 / −40: the balance is unchanged, the parts carry the categories.
        let before = l.balance(
            l.accounts.iter().find(|a| a.id == acct).unwrap(),
            local_today(&store),
        );
        let split = |parts: Value| {
            txn_split(
                &store,
                &serde_json::from_value(
                    json!({ "instanceId": inst, "parentId": shop, "parts": parts }),
                )
                .unwrap(),
            )
        };
        assert!(split(json!([{ "categoryId": cats[0], "amount": "-60" }, { "categoryId": cats[1], "amount": "-30" }])).is_err(), "parts must add up");
        assert!(split(json!([{ "categoryId": cats[0], "amount": "-160" }, { "categoryId": cats[1], "amount": "60" }])).is_err(), "parts keep the sign");
        assert_eq!(split(json!([{ "categoryId": cats[0], "amount": "-60" }, { "categoryId": cats[1], "amount": "-40" }])).unwrap(), 2);
        let l = Ledger::load(&store, &inst).unwrap();
        let a = l.accounts.iter().find(|a| a.id == acct).unwrap();
        assert_eq!(l.balance(a, local_today(&store)), before);
        let parts: Vec<&Txn> = l
            .txns
            .iter()
            .filter(|t| t.split_parent.as_deref() == Some(shop.as_str()))
            .collect();
        assert_eq!(parts.len(), 2);
        assert!(
            l.txns
                .iter()
                .find(|t| t.id == shop)
                .unwrap()
                .category_id
                .is_none()
        );
        let view = ledger_view(&l, local_today(&store));
        let top = view.recent.iter().find(|t| t.id == shop).unwrap();
        assert_eq!(top.splits.len(), 2);
        assert_eq!(top.amount, "-100.00");

        // Reconcile: only the cleared cafe row counts on Jan 31; commit locks it and records the date.
        let opening = a.opening_balance;
        let r = reconcile(
            &store,
            &serde_json::from_value(json!({ "instanceId": inst, "accountId": acct, "asOf": "2026-01-31", "commit": false })).unwrap(),
        )
        .unwrap();
        assert_eq!(r.cleared, m2(opening - d("12.50")));
        assert_eq!(r.count, 1);
        let r = reconcile(
            &store,
            &serde_json::from_value(json!({ "instanceId": inst, "accountId": acct, "asOf": "2026-01-31", "commit": true })).unwrap(),
        )
        .unwrap();
        assert_eq!(r.reconciled.as_deref(), Some("2026-01-31"));
        let l = Ledger::load(&store, &inst).unwrap();
        assert_eq!(l.txn_meta[&cafe].cleared, "reconciled");
        assert_eq!(
            l.acct_meta[&acct].reconciled,
            Some("2026-01-31".parse().unwrap())
        );
        assert_eq!(l.txn_meta[&shop].cleared, "uncleared");
    }

    #[test]
    fn the_transactions_query_filters_searches_and_totals_exactly() {
        let (_dir, store) = test_support::temp_store();
        let inst = empty_money(&store);
        let acct = Ledger::load(&store, &inst).unwrap().accounts[0].id.clone();
        for (p, a, day) in [
            ("Payroll", "3100.00", "2026-01-02"),
            ("Rent", "-1500.00", "2026-01-03"),
            ("Coffee", "-0.10", "2026-01-04"),
            ("Coffee", "-0.20", "2026-01-05"),
        ] {
            txn_create(
                &store,
                &serde_json::from_value(json!({ "instanceId": inst, "date": day, "payee": p, "amount": a, "accountId": acct })).unwrap(),
            )
            .unwrap();
        }
        let l = Ledger::load(&store, &inst).unwrap();
        let q = |v: Value| txns_query(&l, &serde_json::from_value(v).unwrap()).unwrap();
        let all = q(json!({ "instanceId": inst, "limit": 2 }));
        assert_eq!((all.total, all.rows.len()), (4, 2));
        assert_eq!(all.rows[0].payee, "Coffee");
        assert_eq!(all.rows[0].date, "2026-01-05", "newest first");
        assert_eq!(
            (all.inflow.as_str(), all.outflow.as_str()),
            ("3100.00", "1500.30")
        );
        let coffee = q(json!({ "instanceId": inst, "search": "coffee", "offset": 0, "limit": 10 }));
        assert_eq!(coffee.total, 2);
        assert_eq!(coffee.outflow, "0.30", "0.10 + 0.20 is exactly 0.30");
        let typed = q(json!({ "instanceId": inst, "search": "-0.20", "limit": 10 }));
        assert_eq!(typed.total, 1, "an amount typed with its sign matches");
        assert_eq!(
            q(json!({ "instanceId": inst, "search": "$1,500", "limit": 10 })).total,
            1
        );
        let income = q(json!({ "instanceId": inst, "filter": "income", "limit": 10 }));
        assert_eq!(income.total, 1);
        assert_eq!(
            q(json!({ "instanceId": inst, "filter": "uncategorized", "limit": 10 }))
                .counts
                .uncategorized,
            4
        );
        assert!(
            txns_query(
                &l,
                &serde_json::from_value(
                    json!({ "instanceId": inst, "filter": "nope", "limit": 1 })
                )
                .unwrap()
            )
            .is_err()
        );
    }

    #[test]
    fn accounts_goals_and_batch_assignments_are_written_by_key() {
        let (_dir, store) = test_support::temp_store();
        let inst = empty_money(&store);
        let card = account_create(
            &store,
            &serde_json::from_value(json!({ "instanceId": inst, "name": "Visa", "type": "credit_card", "opening": "1500", "apr": 22.9, "limit": "5000" })).unwrap(),
        )
        .unwrap();
        assert!(
            account_create(
                &store,
                &serde_json::from_value(json!({ "instanceId": inst, "name": "X", "type": "boat" }))
                    .unwrap()
            )
            .is_err()
        );
        let l = Ledger::load(&store, &inst).unwrap();
        let a = l.accounts.iter().find(|a| a.id == card).unwrap();
        assert_eq!(a.kind, AccountType::CreditCard);
        assert_eq!(
            a.opening_balance,
            d("-1500"),
            "a card's opening is an amount owed"
        );
        assert!(a.on_budget);
        let v = ledger_view(&l, local_today(&store));
        let va = v.accounts.iter().find(|x| x.id == card).unwrap();
        assert_eq!(
            (va.kind.as_str(), va.balance.as_str(), va.limit.as_deref()),
            ("credit_card", "-1500.00", Some("5000.00"))
        );
        assert_eq!(va.history.len(), HISTORY_DAYS);

        let goal = goal_upsert(
            &store,
            &serde_json::from_value(json!({ "instanceId": inst, "name": "Holiday", "target": "1200", "kind": "sinking", "date": "2027-06-01" })).unwrap(),
        )
        .unwrap();
        goal_upsert(
            &store,
            &serde_json::from_value(json!({ "instanceId": inst, "id": goal, "saved": "300" }))
                .unwrap(),
        )
        .unwrap();
        // A target date in the past is refused, for a new goal and as a new date for an existing one.
        for body in [
            json!({ "instanceId": inst, "name": "Old", "target": "100", "date": "2020-01-01" }),
            json!({ "instanceId": inst, "id": goal, "date": "0030-12-06" }),
        ] {
            let e = goal_upsert(&store, &serde_json::from_value(body).unwrap()).unwrap_err();
            assert!(format!("{e:?}").contains("date"), "{e:?}");
        }
        // Re-saving the goal's own date is fine.
        goal_upsert(
            &store,
            &serde_json::from_value(
                json!({ "instanceId": inst, "id": goal, "date": "2027-06-01" }),
            )
            .unwrap(),
        )
        .unwrap();
        let l = Ledger::load(&store, &inst).unwrap();
        let g = goal_rows(&l).into_iter().find(|g| g.id == goal).unwrap();
        assert_eq!(
            (
                g.kind.as_str(),
                g.target.as_str(),
                g.saved.as_str(),
                g.date.as_deref()
            ),
            ("sinking", "1200.00", "300.00", Some("2027-06-01"))
        );

        let cats: Vec<String> = l
            .categories
            .iter()
            .filter(|c| !c.is_income)
            .take(3)
            .map(|c| c.id.clone())
            .collect();
        let m: YearMonth = "2026-11".parse().unwrap();
        let items: Vec<(String, Decimal)> = cats.iter().map(|c| (c.clone(), d("100.25"))).collect();
        let (bm, _) = assign_many(&store, &inst, m, &items).unwrap();
        for c in &cats {
            assert_eq!(bm.category(c).unwrap().assigned, d("100.25"));
        }
        // Again with new amounts: rows are updated, not duplicated.
        let items: Vec<(String, Decimal)> = cats.iter().map(|c| (c.clone(), d("50"))).collect();
        let (bm, l) = assign_many(&store, &inst, m, &items).unwrap();
        assert_eq!(bm.category(&cats[0]).unwrap().assigned, d("50"));
        assert_eq!(l.assignments.iter().filter(|a| a.month == m).count(), 3);
    }

    /// `cargo test -p emp-app --release -- --ignored --nocapture twenty_thousand`: Money's Overview inputs at 20k
    /// transactions (ULTRANOTE-1.0 §5 target: Overview ≤ 300 ms). Prints cold and cached timings.
    #[test]
    #[ignore = "benchmark"]
    fn twenty_thousand_transactions_bench() {
        let (_dir, store) = test_support::temp_store();
        clear_ledger_cache();
        let inst = empty_money(&store);
        let l = Ledger::load(&store, &inst).unwrap();
        let acct = l.accounts[0].id.clone();
        let cats: Vec<String> = l.categories.iter().map(|c| c.id.clone()).collect();
        let d = l.db("transactions").unwrap();
        let c = |role: &str, n: &str| d.col_id(role, &[n]).unwrap();
        let (dt, am, ac, ca) = (
            c("txn.date", "Date"),
            c("txn.amount", "Amount"),
            c("txn.account", "Account"),
            c("txn.category", "Category"),
        );
        let raw = d
            .col_id("txn.raw", &[])
            .unwrap_or_else(|| d.title_id().to_owned());
        let start: NaiveDate = "2021-01-01".parse().unwrap();
        let rows: Vec<BTreeMap<String, CellValue>> = (0..20_000)
            .map(|i| {
                let mut v = BTreeMap::new();
                v.insert(raw.clone(), CellValue::text(&format!("Payee {}", i % 300)));
                v.insert(
                    dt.clone(),
                    date_cell(start + chrono::Duration::days(i64::from(i / 11))),
                );
                v.insert(
                    am.clone(),
                    money_cell(Decimal::new(-i64::from(i % 9000) - 100, 2), "USD"),
                );
                v.insert(ac.clone(), rel_cell(Some(&acct)));
                v.insert(ca.clone(), rel_cell(Some(&cats[i as usize % cats.len()])));
                v
            })
            .collect();
        for chunk in rows.chunks(1_000) {
            store
                .db_rows_insert_bulk(d.id(), chunk.to_vec(), None)
                .unwrap();
        }
        let today = local_today(&store);
        let m = YearMonth::of(today);
        clear_ledger_cache();
        let t = Instant::now();
        let l = Ledger::load(&store, &inst).unwrap();
        let cold = t.elapsed();
        let t = Instant::now();
        let _ = Ledger::load(&store, &inst).unwrap();
        let warm = t.elapsed();
        let t = Instant::now();
        let v = ledger_view(&l, today);
        let view = t.elapsed();
        let t = Instant::now();
        let _ = overview(&store, &inst, m, None).unwrap();
        let ov = t.elapsed();
        let t = Instant::now();
        let page = txns_query(
            &l,
            &serde_json::from_value(
                json!({ "instanceId": inst, "search": "payee 7", "limit": 200 }),
            )
            .unwrap(),
        )
        .unwrap();
        let q = t.elapsed();
        assert_eq!(v.counts.txns, 20_000);
        assert!(page.total > 0);
        // A budget assignment changes only the Budgets database: the 20k transaction rows come from the row cache.
        let cat = l
            .categories
            .iter()
            .find(|c| !c.is_income)
            .unwrap()
            .id
            .clone();
        assign_many(&store, &inst, m, &[(cat.clone(), Decimal::new(2500, 2))]).unwrap();
        let t = Instant::now();
        let _ = Ledger::load(&store, &inst).unwrap();
        let after_assign = t.elapsed();
        // Categorising one row invalidates the transactions; the views Money refetches at once (8 here) share one
        // update. Nothing else holds the ledger (as in the app between commands), so it is updated in place.
        let id = l.txns[0].id.clone();
        let id2 = l.txns[1].id.clone();
        let tdb = l.db("transactions").unwrap().id().to_owned();
        drop(l);
        let patch: Vec<TxnPatch> =
            serde_json::from_value(json!([{ "id": id, "categoryId": cat }])).unwrap();
        txns_update(&store, &inst, &patch).unwrap();
        let t = Instant::now();
        let loaded: Vec<Arc<Ledger>> = std::thread::scope(|sc| {
            let hs: Vec<_> = (0..8)
                .map(|_| sc.spawn(|| Ledger::load(&store, &inst).unwrap()))
                .collect();
            hs.into_iter().map(|h| h.join().unwrap()).collect()
        });
        let eight = t.elapsed();
        assert!(
            loaded.iter().all(|x| Arc::ptr_eq(x, &loaded[0])),
            "one build, shared"
        );
        drop(loaded);
        // One more edit (a memo), then one load: what Money's next refetch pays.
        let patch: Vec<TxnPatch> =
            serde_json::from_value(json!([{ "id": id2, "memo": "Lunch with Sam" }])).unwrap();
        txns_update(&store, &inst, &patch).unwrap();
        let t = Instant::now();
        let _ = Ledger::load(&store, &inst).unwrap();
        let one_edit = t.elapsed();
        // Where a full rebuild's time goes: materialising every row (decoded rows cached) and building the ledger.
        let t = Instant::now();
        let all = super::super::db::all_rows(&store, &tdb, None).unwrap();
        let rows_dto = t.elapsed();
        let lay = instance_layout(&store, &inst).unwrap();
        let dbs = load_rows(&store, lay.dbs).unwrap();
        let t = Instant::now();
        let _ = Ledger::build(dbs, "USD".into()).unwrap();
        let build = t.elapsed();
        println!(
            "20k txns: ledger cold {cold:?}, cached {warm:?}, ledger view {view:?}, overview (cached ledger) {ov:?}, search {q:?}, \
             after a budget assignment {after_assign:?}, 8 concurrent loads after categorising one row {eight:?}, \
             one load after a memo edit {one_edit:?}; full rebuild parts: all_rows of {} rows (decoded rows cached) \
             {rows_dto:?}, Ledger::build {build:?}",
            all.len()
        );
    }

    /// `cargo test -p emp-app --release -- --ignored --nocapture cold_ledger_build`: the cold ledger build of a launch
    /// (the vault opened afresh, nothing decoded yet) at 20k transactions shaped like the desktop perf seed, plain and
    /// password-protected, and where its time goes (fix1 review: the perf gate's cold build ≤ 300 ms).
    #[test]
    #[ignore = "benchmark"]
    fn cold_ledger_build_bench() {
        for pw in [None, Some("plinth-ocelot-marzipan-quaver-87")] {
            let dir = tempfile::tempdir().unwrap();
            let opts = || {
                let mut o = emp_store::StoreOptions::new(dir.path().join("device.key"));
                o.background_indexing = false;
                o
            };
            let secret = || pw.map(|p| emp_crypto::SecretString::from(p.to_owned()));
            let vault = dir.path().join("vault");
            let store = Store::create_at(
                &vault,
                emp_store::CreateOptions {
                    password: secret(),
                    kdf: emp_crypto::KdfParams::INSECURE_TEST,
                    auto_lock: emp_store::model::AutoLock::default(),
                    workspace_name: Some("Test".into()),
                },
                opts(),
            )
            .unwrap()
            .store;
            let inst = empty_money(&store);
            let l = Ledger::load(&store, &inst).unwrap();
            let acct = checking_of(&l);
            let cats: Vec<String> = l
                .categories
                .iter()
                .filter(|c| !c.is_income)
                .map(|c| c.id.clone())
                .collect();
            let tdb = l.db("transactions").unwrap().id().to_owned();
            drop(l);
            let shops = [
                "Corner Grocery",
                "Metro Transit",
                "City Power",
                "Bookshop",
                "Cafe Lumen",
                "Pharmacy",
                "Hardware Co",
                "Cinema",
            ];
            for i in 0..48 {
                txn_create(
                    &store,
                    &TxnCreateReq {
                        instance_id: inst.clone(),
                        date: (NaiveDate::from_ymd_opt(2026, 11, 30).unwrap()
                            - chrono::Duration::days(i * 15))
                        .to_string(),
                        payee: shops[i as usize % shops.len()].into(),
                        amount: format!("-{:.2}", 12.0 + i as f64 * 3.17),
                        account_id: acct.clone(),
                        category_id: Some(cats[i as usize % cats.len()].clone()),
                        memo: None,
                    },
                )
                .unwrap();
            }
            let seed: Vec<BTreeMap<String, CellValue>> = store
                .db_rows_snapshot(&tdb)
                .unwrap()
                .0
                .into_iter()
                .map(|r| r.values)
                .collect();
            let all: Vec<BTreeMap<String, CellValue>> = seed
                .iter()
                .cycle()
                .take(20_000 - seed.len())
                .cloned()
                .collect();
            for chunk in all.chunks(1_000) {
                store
                    .db_rows_insert_bulk(&tdb, chunk.to_vec(), None)
                    .unwrap();
            }
            store.close().unwrap();
            drop(store);
            let open = || {
                let s = Store::open(&vault, opts()).unwrap();
                match secret() {
                    Some(p) => s.unlock(&p).unwrap(),
                    None => s.unlock_device().unwrap(),
                };
                clear_ledger_cache();
                s
            };
            // CPU time: this thread's (ms, from `/proc/thread-self/schedstat`) and the process's (ms, 10 ms ticks):
            // wall time alone says little on a busy machine.
            let cpu = || {
                let thread = std::fs::read_to_string("/proc/thread-self/schedstat")
                    .ok()
                    .and_then(|s| s.split_whitespace().next()?.parse::<u128>().ok())
                    .unwrap_or(0)
                    / 1_000_000;
                // Fields after the command name: state, ppid, …, utime (12th), stime (13th), in 10 ms ticks.
                let process = std::fs::read_to_string("/proc/self/stat")
                    .ok()
                    .and_then(|s| {
                        let f: Vec<&str> = s.rsplit_once(')')?.1.split_whitespace().collect();
                        Some(
                            (f.get(11)?.parse::<u128>().ok()? + f.get(12)?.parse::<u128>().ok()?)
                                * 10,
                        )
                    })
                    .unwrap_or(0);
                (thread, process)
            };
            let timed = |f: &mut dyn FnMut()| {
                let (t0, p0) = cpu();
                let w = Instant::now();
                f();
                let (t1, p1) = cpu();
                (w.elapsed().as_millis(), t1 - t0, p1 - p0)
            };
            let mut loads = Vec::new();
            let mut parts = Vec::new();
            for _ in 0..5 {
                let store = open();
                let mut n = 0;
                loads.push(timed(&mut || {
                    n = Ledger::load(&store, &inst).unwrap().txns.len();
                }));
                assert_eq!(n, 20_000);
                store.close().unwrap();
                // The same work, piece by piece, on another fresh session: the transactions first (their rows
                // decoded, then turned into row DTOs), then the same again (DTOs only), then the ledger.
                let store = open();
                let mut lay = None;
                let layout = timed(&mut || lay = Some(instance_layout(&store, &inst).unwrap()));
                let lay = lay.unwrap();
                let cold = timed(&mut || drop(store.db_rows_snapshot(&tdb).unwrap()));
                let again = timed(&mut || drop(store.db_rows_snapshot(&tdb).unwrap()));
                let mut each = Vec::new();
                let others = timed(&mut || {
                    for (key, s, _) in &lay.dbs {
                        let t = Instant::now();
                        let n = store.db_rows_snapshot(&s.database.id).unwrap().0.len();
                        each.push(format!("{key} {n}: {}", t.elapsed().as_millis()));
                    }
                });
                let dbs = load_rows(&store, lay.dbs.clone()).unwrap();
                let mut dbs = Some(dbs);
                let build =
                    timed(&mut || drop(Ledger::build(dbs.take().unwrap(), "USD".into()).unwrap()));
                parts.push(format!(
                    "layout {layout:?} txns cold {cold:?} again {again:?} others {others:?} ({}) build {build:?}",
                    each.join(", ")
                ));
                store.close().unwrap();
            }
            println!(
                "cold ledger build ({}), (wall, thread cpu, process cpu) ms: loads {loads:?}\n  {}",
                if pw.is_some() { "encrypted" } else { "plain" },
                parts.join("\n  ")
            );
        }
    }

    #[test]
    fn a_first_statement_sets_the_opening_balance_from_its_closing_balance() {
        let (_dir, store) = test_support::temp_store();
        let inst = empty_money(&store);
        let acct = Ledger::load(&store, &inst).unwrap().accounts[0].id.clone();
        let bytes = std::fs::read(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../crates/emp-finance/tests/fixtures/checking.ofx"
        ))
        .unwrap();
        let opts = ImportOptions {
            confirmed_large: true,
            ..ImportOptions::default()
        };
        let st = emp_finance::import::start(&bytes, Some("checking.ofx"), &opts).unwrap();
        let id = emp_store::model::ids::new_id();
        IMPORTS.lock().insert(
            id.clone(),
            StagedImport {
                instance_id: inst.clone(),
                name: "checking.ofx".into(),
                bytes: Arc::new(bytes),
                format: st.format,
                fingerprint: st.header_fingerprint,
                expires: Instant::now() + IMPORT_TTL,
            },
        );
        let (_, r) = commit_import(
            &store,
            &crate::jobs::JobCtx::detached(),
            &id,
            &st.mapping_guess,
            &acct,
            &[],
            &HashMap::new(),
            None,
        )
        .unwrap();
        assert_eq!(r["inserted"], 7);
        assert_eq!(
            r["openingBalance"], "2000.00",
            "5,553.63 closing − 3,553.63 of transactions"
        );
        let l = Ledger::load(&store, &inst).unwrap();
        let a = l.accounts.iter().find(|a| a.id == acct).unwrap();
        assert_eq!(l.balance(a, "2026-01-31".parse().unwrap()), d("5553.63"));
        assert_eq!(
            l.cleared_balance(a, "2026-01-31".parse().unwrap()),
            d("5553.63"),
            "OFX rows are cleared"
        );
    }

    fn checking_of(l: &Ledger) -> String {
        l.accounts
            .iter()
            .find(|a| a.kind == AccountType::Checking)
            .unwrap()
            .id
            .clone()
    }

    fn add_txn(
        store: &Store,
        inst: &str,
        acct: &str,
        payee: &str,
        amount: &str,
        date: &str,
    ) -> String {
        txn_create(
            store,
            &TxnCreateReq {
                instance_id: inst.into(),
                date: date.into(),
                payee: payee.into(),
                amount: amount.into(),
                account_id: acct.into(),
                category_id: None,
                memo: None,
            },
        )
        .unwrap()
    }

    /// walk-enc#2: a transaction's payee, amount, date, account, category and note are edited in place through
    /// `finance_txns_update`, and the inverse patch (what the Undo of the edit sends) puts every field back. Split
    /// parts move with their transaction; a transfer cannot change accounts, and a new amount on one side moves its
    /// mirrored other side.
    #[test]
    fn a_transaction_is_edited_in_place_and_the_edit_undone() {
        let (_dir, store) = test_support::temp_store();
        let inst = empty_money(&store);
        let l = Ledger::load(&store, &inst).unwrap();
        let checking = checking_of(&l);
        let cats: Vec<String> = l
            .categories
            .iter()
            .filter(|c| !c.is_income && !c.is_saving)
            .take(2)
            .map(|c| c.id.clone())
            .collect();
        drop(l);
        let savings = account_create(
            &store,
            &serde_json::from_value(
                json!({ "instanceId": inst, "name": "Savings", "type": "savings" }),
            )
            .unwrap(),
        )
        .unwrap();
        let id = add_txn(
            &store,
            &inst,
            &checking,
            "pingo doce",
            "-42.80",
            "2026-03-10",
        );
        let update = |v: Value| {
            let patch: Vec<TxnPatch> = serde_json::from_value(v).unwrap();
            txns_update(&store, &inst, &patch)
        };
        let balance = |l: &Ledger, acct: &str| {
            let a = l.accounts.iter().find(|a| a.id == acct).unwrap();
            balance_as_of(a, &l.txns, NaiveDate::from_ymd_opt(2030, 1, 1).unwrap())
        };
        update(json!([{ "id": id, "payee": "Pingo Doce Lisboa", "amount": "-24.80", "date": "2026-03-11",
            "accountId": savings, "categoryId": cats[0], "memo": "Weekly shop" }]))
        .unwrap();
        let l = Ledger::load(&store, &inst).unwrap();
        let t = l.txns.iter().find(|t| t.id == id).unwrap();
        assert_eq!(t.payee, "Pingo Doce Lisboa");
        assert_eq!(
            t.raw, "Pingo Doce Lisboa",
            "a hand-entered row takes the new name"
        );
        assert_eq!(t.amount, Decimal::new(-2480, 2));
        assert_eq!(t.date, NaiveDate::from_ymd_opt(2026, 3, 11).unwrap());
        assert_eq!(t.account_id, savings);
        assert_eq!(t.category_id.as_deref(), Some(cats[0].as_str()));
        assert_eq!(t.memo, "Weekly shop");
        assert_eq!(
            balance(&l, &checking),
            Decimal::ZERO,
            "the money left Checking"
        );
        assert_eq!(balance(&l, &savings), Decimal::new(-2480, 2));
        drop(l);
        // The Undo of that edit: the previous values, as the Transactions tab sends them.
        update(
            json!([{ "id": id, "payee": "pingo doce", "amount": "-42.80", "date": "2026-03-10",
            "accountId": checking, "categoryId": null, "memo": "" }]),
        )
        .unwrap();
        let l = Ledger::load(&store, &inst).unwrap();
        let t = l.txns.iter().find(|t| t.id == id).unwrap();
        assert_eq!(
            (
                t.payee.as_str(),
                t.raw.as_str(),
                t.amount,
                t.account_id.as_str()
            ),
            (
                "pingo doce",
                "pingo doce",
                Decimal::new(-4280, 2),
                checking.as_str()
            )
        );
        assert_eq!(t.category_id, None);
        assert_eq!(t.memo, "");
        assert_eq!(balance(&l, &checking), Decimal::new(-4280, 2));
        assert_eq!(balance(&l, &savings), Decimal::ZERO);
        drop(l);
        // A new spelling of the same payee (capitals only) is shown, on every transaction of that payee (fix1 review:
        // it was saved in the bank-text cell only and the row kept showing the old spelling).
        let other = add_txn(
            &store,
            &inst,
            &checking,
            "Pingo Doce",
            "-5.00",
            "2026-03-09",
        );
        let payee_of = |id: &str| {
            let l = Ledger::load(&store, &inst).unwrap();
            let t = l.txns.iter().find(|t| t.id == id).unwrap();
            (t.payee.clone(), t.raw.clone())
        };
        assert_eq!(
            payee_of(&other).0,
            "pingo doce",
            "the payee is found regardless of capitals"
        );
        update(json!([{ "id": id, "payee": "PINGO DOCE" }])).unwrap();
        assert_eq!(
            payee_of(&id),
            ("PINGO DOCE".to_owned(), "PINGO DOCE".to_owned())
        );
        assert_eq!(payee_of(&other).0, "PINGO DOCE", "one payee, one spelling");
        update(json!([{ "id": id, "payee": "pingo doce" }])).unwrap();
        assert_eq!(payee_of(&id).0, "pingo doce", "and the Undo puts it back");
        assert_eq!(payee_of(&other).0, "pingo doce");
        // Another transaction moved onto that payee in other capitals joins it as it is spelled: the payee's other
        // transactions keep their name, so the Undo of the edit (its old payee back) leaves nothing renamed (fix1 r2
        // review: 'Lidl Portugal' → 'PINGO doce' renamed every 'Pingo Doce' row, and the Undo did not rename them back).
        let third = add_txn(
            &store,
            &inst,
            &checking,
            "Lidl Portugal",
            "-7.00",
            "2026-03-08",
        );
        update(json!([{ "id": third, "payee": "PINGO doce" }])).unwrap();
        assert_eq!(
            payee_of(&third).0,
            "pingo doce",
            "it joined the known payee"
        );
        assert_eq!(
            (payee_of(&id).0, payee_of(&other).0),
            ("pingo doce".to_owned(), "pingo doce".to_owned()),
            "nothing else was renamed"
        );
        update(json!([{ "id": third, "payee": "Lidl Portugal" }])).unwrap();
        assert_eq!(payee_of(&third).0, "Lidl Portugal", "the Undo");
        assert_eq!(
            (payee_of(&id).0, payee_of(&other).0),
            ("pingo doce".to_owned(), "pingo doce".to_owned())
        );
        txns_delete(&store, &inst, &[other, third]).unwrap();
        // A split moves with its parts.
        let split: TxnSplitReq = serde_json::from_value(json!({ "instanceId": inst, "parentId": id,
            "parts": [{ "categoryId": cats[0], "amount": "-40" }, { "categoryId": cats[1], "amount": "-2.80" }] }))
        .unwrap();
        txn_split(&store, &split).unwrap();
        update(json!([{ "id": id, "accountId": savings }])).unwrap();
        let l = Ledger::load(&store, &inst).unwrap();
        let parts: Vec<&Txn> = l
            .txns
            .iter()
            .filter(|t| t.split_parent.as_deref() == Some(id.as_str()))
            .collect();
        assert_eq!(parts.len(), 2);
        assert!(
            parts.iter().all(|p| p.account_id == savings),
            "the parts moved too"
        );
        assert_eq!(balance(&l, &checking), Decimal::ZERO);
        assert_eq!(balance(&l, &savings), Decimal::new(-4280, 2));
        drop(l);
        // A transfer: its accounts stay, its mirrored other side follows a new amount.
        let out = add_txn(&store, &inst, &checking, "To savings", "-100", "2026-03-12");
        let inn = add_txn(
            &store,
            &inst,
            &savings,
            "From checking",
            "100",
            "2026-03-12",
        );
        let l = Ledger::load(&store, &inst).unwrap();
        let tr = l
            .db("transactions")
            .unwrap()
            .col_id("txn.transfer", &["Transfer"])
            .unwrap();
        drop(l);
        store
            .db_rows_update(vec![
                RowUpdate::one(&out, &tr, Some(rel_cell(Some(&inn)))),
                RowUpdate::one(&inn, &tr, Some(rel_cell(Some(&out)))),
            ])
            .unwrap();
        let err = update(json!([{ "id": out, "accountId": savings }])).unwrap_err();
        assert_eq!(err.code, ErrorCode::Invalid);
        update(json!([{ "id": out, "amount": "-120" }])).unwrap();
        let l = Ledger::load(&store, &inst).unwrap();
        let amount = |id: &str| l.txns.iter().find(|t| t.id == id).unwrap().amount;
        assert_eq!(amount(&out), Decimal::new(-120, 0));
        assert_eq!(
            amount(&inn),
            Decimal::new(120, 0),
            "the other side followed"
        );
        drop(l);
        // A new day moves both sides of the transfer.
        update(json!([{ "id": inn, "date": "2026-03-14" }])).unwrap();
        let l = Ledger::load(&store, &inst).unwrap();
        let day = |id: &str| l.txns.iter().find(|t| t.id == id).unwrap().date;
        assert_eq!(day(&out), NaiveDate::from_ymd_opt(2026, 3, 14).unwrap());
        assert_eq!(day(&inn), NaiveDate::from_ymd_opt(2026, 3, 14).unwrap());
        // An empty payee is refused.
        drop(l);
        assert!(update(json!([{ "id": out, "payee": "  " }])).is_err());
    }

    /// 3c perf: the layout and ledger fingerprint are read once per write (no page-tree pass per finance read), and
    /// the ledger view once per ledger revision and day; any write is seen at once.
    #[test]
    fn layouts_and_views_are_reused_until_something_is_written() {
        let (_dir, store) = test_support::temp_store();
        clear_ledger_cache();
        let inst = empty_money(&store);
        // The stamp is process-wide and tests run in parallel: the reuse is checked when nothing else wrote meanwhile.
        let stamp = store.write_stamp();
        let a = layout_at(&store, &inst).unwrap();
        let b = layout_at(&store, &inst).unwrap();
        if store.write_stamp() == stamp {
            assert!(
                Arc::ptr_eq(&a.lay, &b.lay),
                "nothing written: the same layout"
            );
        }
        let today = local_today(&store);
        let l = Ledger::load(&store, &inst).unwrap();
        let v1 = ledger_view_cached(&inst, &l, today);
        assert_eq!(
            serde_json::to_value(&v1).unwrap(),
            serde_json::to_value(ledger_view(&l, today)).unwrap()
        );
        let acct = checking_of(&l);
        drop(l);
        add_txn(
            &store,
            &inst,
            &acct,
            "Corner Grocery",
            "-12.40",
            &today.to_string(),
        );
        let c = layout_at(&store, &inst).unwrap();
        assert!(!Arc::ptr_eq(&a.lay, &c.lay), "a write: read again");
        assert_ne!(a.key, c.key, "the transactions' data revision moved");
        let l = Ledger::load(&store, &inst).unwrap();
        let v2 = ledger_view_cached(&inst, &l, today);
        assert_eq!(v2.counts.txns, v1.counts.txns + 1);
        assert_eq!(
            serde_json::to_value(&v2).unwrap(),
            serde_json::to_value(ledger_view(&l, today)).unwrap()
        );
    }

    /// 3c perf P2-13: the Goals screen's "needs about … a month" is summed in Rust, the same plan per dated goal
    /// the screen asks `finance_goal_plan` for.
    #[test]
    fn goal_totals_include_the_monthly_need_of_dated_goals() {
        let (_dir, store) = test_support::temp_store();
        clear_ledger_cache();
        let inst = empty_money(&store);
        let today = local_today(&store);
        // The install's own goals (an emergency fund) count too: compare with the totals before.
        let before = ledger_view(&Ledger::load(&store, &inst).unwrap(), today).totals;
        let by = (today + chrono::Duration::days(400)).to_string();
        for (name, target, date) in [
            ("Trip", "1200", Some(by.clone())),
            ("Bike", "650.50", Some(by.clone())),
            ("Undated", "390", None),
        ] {
            let req: GoalUpsertReq = serde_json::from_value(json!({ "instanceId": inst, "name": name, "target": target, "date": date, "kind": "savings", "saved": "100" })).unwrap();
            goal_upsert(&store, &req).unwrap();
        }
        let l = Ledger::load(&store, &inst).unwrap();
        let v = ledger_view(&l, today);
        let want: Decimal = ["1200", "650.50"]
            .iter()
            .map(|t| {
                emp_finance::goals::plan(
                    &emp_finance::goals::GoalPlanRequest {
                        target: (*t).into(),
                        by: by.clone(),
                        current: "100.00".into(),
                        annual_yield_pct: "0".into(),
                        monthly_contribution: None,
                    },
                    today,
                )
                .unwrap()
                .monthly_required
            })
            .sum();
        assert!(want > Decimal::ZERO);
        let num = |x: &str| x.parse::<Decimal>().unwrap();
        assert_eq!(
            num(&v.totals.goals_monthly) - num(&before.goals_monthly),
            want
        );
        assert_eq!(
            num(&v.totals.goals_target) - num(&before.goals_target),
            d("2240.50")
        );
        // Once the dates have passed there is no monthly plan for these goals (as on the screen).
        let later = ledger_view(&l, today + chrono::Duration::days(401));
        assert!(num(&later.totals.goals_monthly) < num(&v.totals.goals_monthly));
    }

    #[test]
    fn deleting_a_split_takes_its_parts_and_their_money() {
        let (_dir, store) = test_support::temp_store();
        let inst = empty_money(&store);
        let l = Ledger::load(&store, &inst).unwrap();
        let acct = checking_of(&l);
        let cats: Vec<String> = l
            .categories
            .iter()
            .filter(|c| !c.is_income)
            .map(|c| c.id.clone())
            .collect();
        let today = local_today(&store);
        let opening = l.balance(l.accounts.iter().find(|a| a.id == acct).unwrap(), today);
        let shop = add_txn(&store, &inst, &acct, "Split Shop", "-100.00", "2026-01-12");
        txn_split(
            &store,
            &serde_json::from_value(json!({ "instanceId": inst, "parentId": shop, "parts": [
                { "categoryId": cats[0], "amount": "-60" }, { "categoryId": cats[1], "amount": "-40" }] }))
            .unwrap(),
        )
        .unwrap();
        let bal = |store: &Store| {
            let l = Ledger::load(store, &inst).unwrap();
            let a = l.accounts.iter().find(|a| a.id == acct).unwrap();
            (l.balance(a, today), ledger_view(&l, today).counts.txns)
        };
        assert_eq!(bal(&store), (opening - d("100"), 1));
        // Deleting the parent (what the row menu and bulk Delete call) removes the parts too.
        let gone = txns_delete(&store, &inst, std::slice::from_ref(&shop)).unwrap();
        assert_eq!(gone.len(), 3, "the parent and its two parts");
        assert_eq!(bal(&store), (opening, 0), "the money goes with the split");
        // Undo restores all three.
        store.db_rows_restore(&gone).unwrap();
        assert_eq!(bal(&store), (opening - d("100"), 1));
        // A part stands for its whole split.
        let part = Ledger::load(&store, &inst)
            .unwrap()
            .txns
            .iter()
            .find(|t| t.split_parent.as_deref() == Some(shop.as_str()))
            .unwrap()
            .id
            .clone();
        assert_eq!(txns_delete(&store, &inst, &[part]).unwrap().len(), 3);
        store.db_rows_restore(&gone).unwrap();
        // Deleting only the parent elsewhere (the raw database) leaves orphan parts: they no longer count.
        store.db_rows_delete(std::slice::from_ref(&shop)).unwrap();
        assert_eq!(bal(&store), (opening, 0));
    }

    #[test]
    fn a_split_parent_moves_its_parts_and_keeps_its_amount() {
        let (_dir, store) = test_support::temp_store();
        let inst = empty_money(&store);
        let l = Ledger::load(&store, &inst).unwrap();
        let acct = checking_of(&l);
        let cats: Vec<String> = l
            .categories
            .iter()
            .filter(|c| !c.is_income)
            .map(|c| c.id.clone())
            .collect();
        let p = add_txn(&store, &inst, &acct, "Market", "-50.00", "2026-11-21");
        txn_split(
            &store,
            &serde_json::from_value(json!({ "instanceId": inst, "parentId": p, "parts": [
                { "categoryId": cats[0], "amount": "-30" }, { "categoryId": cats[1], "amount": "-20" }] }))
            .unwrap(),
        )
        .unwrap();
        let patch = |v: Value| {
            txns_update(
                &store,
                &inst,
                &serde_json::from_value::<Vec<TxnPatch>>(v).unwrap(),
            )
        };
        assert!(
            patch(json!([{ "id": p, "amount": "-75.00" }])).is_err(),
            "a split's amount is its parts'"
        );
        patch(json!([{ "id": p, "date": "2026-10-01" }])).unwrap();
        let l = Ledger::load(&store, &inst).unwrap();
        let day: NaiveDate = "2026-10-01".parse().unwrap();
        let parts: Vec<&Txn> = l
            .txns
            .iter()
            .filter(|t| t.split_parent.as_deref() == Some(p.as_str()))
            .collect();
        assert_eq!(parts.len(), 2);
        assert!(
            parts.iter().all(|t| t.date == day),
            "the parts move with the parent"
        );
        assert!(patch(json!([{ "id": parts[0].id, "date": "2026-09-01" }])).is_err());
    }

    #[test]
    fn rules_rename_payees_and_link_transfers() {
        let (_dir, store) = test_support::temp_store();
        let inst = empty_money(&store);
        let l = Ledger::load(&store, &inst).unwrap();
        let checking = checking_of(&l);
        let savings = account_create(
            &store,
            &serde_json::from_value(
                json!({ "instanceId": inst, "name": "Savings", "type": "savings" }),
            )
            .unwrap(),
        )
        .unwrap();
        let fuel = l
            .categories
            .iter()
            .find(|c| !c.is_income)
            .unwrap()
            .id
            .clone();
        let shell = add_txn(
            &store,
            &inst,
            &checking,
            "SHELL OIL 57444",
            "-41.20",
            "2026-01-08",
        );
        let out = add_txn(
            &store,
            &inst,
            &checking,
            "ONLINE TRANSFER",
            "-500.00",
            "2026-01-10",
        );
        let inn = add_txn(
            &store,
            &inst,
            &savings,
            "ONLINE TRANSFER",
            "500.00",
            "2026-01-11",
        );
        let rules: Vec<Rule> = serde_json::from_value(json!([
            { "id": "r1", "name": "Shell fuel", "priority": 10, "continue": false,
              "when": { "all": [{ "field": "raw", "op": "contains", "value": "SHELL" }] },
              "then": { "categoryId": fuel, "renamePayee": "Shell Gas" } },
            { "id": "r2", "name": "Transfers", "priority": 20, "continue": false,
              "when": { "all": [{ "field": "raw", "op": "contains", "value": "TRANSFER" }, { "field": "amount", "op": "lt", "value": 0 }] },
              "then": { "markTransfer": true } },
        ]))
        .unwrap();
        store
            .kv_set_any(RULES_NS, &inst, json!(rules), None)
            .unwrap();
        let dry = rules_apply(
            &store,
            &crate::jobs::JobCtx::detached(),
            &inst,
            RulesScope::All,
            true,
        )
        .unwrap();
        assert_eq!(dry["changed"], 2);
        assert_eq!(
            Ledger::load(&store, &inst)
                .unwrap()
                .txns
                .iter()
                .find(|t| t.id == shell)
                .unwrap()
                .payee,
            "SHELL OIL 57444",
            "a dry run writes nothing"
        );
        let r = rules_apply(
            &store,
            &crate::jobs::JobCtx::detached(),
            &inst,
            RulesScope::All,
            false,
        )
        .unwrap();
        assert_eq!(r["changed"], 2);
        let l = Ledger::load(&store, &inst).unwrap();
        let t = |id: &str| l.txns.iter().find(|t| t.id == id).unwrap();
        assert_eq!(t(&shell).payee, "Shell Gas", "renamed through a Payees row");
        assert_eq!(t(&shell).category_id.as_deref(), Some(fuel.as_str()));
        assert_eq!(
            t(&out).transfer_id.as_deref(),
            Some(inn.as_str()),
            "linked to the matching deposit"
        );
        assert_eq!(t(&inn).transfer_id.as_deref(), Some(out.as_str()));
        let applied: Vec<u64> = rules_of(&store, &inst)
            .unwrap()
            .iter()
            .map(|r| r.times_applied)
            .collect();
        assert_eq!(applied, vec![1, 1]);
        // A second run finds nothing left to do.
        let again = rules_apply(
            &store,
            &crate::jobs::JobCtx::detached(),
            &inst,
            RulesScope::All,
            false,
        )
        .unwrap();
        assert_eq!(again["changed"], 0);
    }

    #[test]
    fn a_card_statement_owed_balance_counts_as_owed_whichever_sign_the_bank_printed() {
        let (_dir, store) = test_support::temp_store();
        let inst = empty_money(&store);
        let card = account_create(
            &store,
            &serde_json::from_value(
                json!({ "instanceId": inst, "name": "Amex", "type": "credit_card" }),
            )
            .unwrap(),
        )
        .unwrap();
        let text = std::fs::read_to_string(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../crates/emp-finance/tests/fixtures/card.qfx"
        ))
        .unwrap();
        assert!(
            text.contains("<BALAMT>-1063.59"),
            "fixture prints the owed balance as negative"
        );
        let bytes = text
            .replace("<BALAMT>-1063.59", "<BALAMT>1063.59")
            .into_bytes();
        let opts = ImportOptions {
            confirmed_large: true,
            ..ImportOptions::default()
        };
        let st = emp_finance::import::start(&bytes, Some("card_pos.qfx"), &opts).unwrap();
        let id = emp_store::model::ids::new_id();
        IMPORTS.lock().insert(
            id.clone(),
            StagedImport {
                instance_id: inst.clone(),
                name: "card_pos.qfx".into(),
                bytes: Arc::new(bytes),
                format: st.format,
                fingerprint: st.header_fingerprint,
                expires: Instant::now() + IMPORT_TTL,
            },
        );
        let (_, r) = commit_import(
            &store,
            &crate::jobs::JobCtx::detached(),
            &id,
            &st.mapping_guess,
            &card,
            &[],
            &HashMap::new(),
            None,
        )
        .unwrap();
        assert!(r["openingBalance"].is_string(), "{r}");
        let l = Ledger::load(&store, &inst).unwrap();
        let a = l.accounts.iter().find(|a| a.id == card).unwrap();
        let as_of = l
            .txns
            .iter()
            .filter(|t| t.account_id == card)
            .map(|t| t.date)
            .max()
            .unwrap();
        assert_eq!(
            l.balance(a, as_of.max("2026-01-31".parse().unwrap())),
            d("-1063.59"),
            "owed 1,063.59, as the statement says"
        );
    }

    #[test]
    fn investment_trades_move_money_between_holdings_and_account_cash() {
        let (_dir, store) = test_support::temp_store();
        let money = empty_money(&store);
        let ws = store.workspace_list().unwrap().remove(0).id;
        let pf = store
            .lifeapp_install(
                &serde_json::from_value(json!({ "appId": "portfolio", "answers": {}, "mode": "quick", "disabledKeys": [], "workspaceId": ws, "sampleData": false })).unwrap(),
                &emp_store::NoProgress,
            )
            .unwrap()
            .instance_id;
        let today = local_today(&store);
        let nw = || {
            let marks = portfolio_marks_cached(&store, None, &money, today, None)
                .unwrap()
                .map(|(m, _)| m);
            let l = Ledger::load(&store, &money).unwrap();
            l.net_worth_point(today, marks.as_ref().map(|m| m.value_at(today)))
                .unwrap()
                .net_worth
        };
        let base = nw();
        let day = |n: i64| (today - chrono::Duration::days(n)).to_string();
        let t = |v: Value| {
            super::super::portfolio::trade(&store, &serde_json::from_value(v).unwrap()).unwrap()
        };
        let buy = t(
            json!({ "instanceId": pf, "date": day(30), "type": "buy", "symbol": "VTI", "qty": "10", "price": "200" }),
        );
        // Offline (no prices), holdings are valued at cost: the buy brings 2,000 of new money into the account.
        assert_eq!(nw() - base, d("2000"));
        t(
            json!({ "instanceId": pf, "date": day(20), "type": "sell", "symbol": "VTI", "qty": "4", "price": "250", "accountId": buy.account_id }),
        );
        // The sale's 1,000 stays as cash; 6 shares at cost (1,200): +200, the realised gain.
        assert_eq!(nw() - base, d("2200"));
        t(
            json!({ "instanceId": pf, "date": day(10), "type": "dividend", "symbol": "VTI", "amount": "30", "accountId": buy.account_id }),
        );
        assert_eq!(
            nw() - base,
            d("2230"),
            "the dividend is cash in the account"
        );
        t(
            json!({ "instanceId": pf, "date": day(5), "type": "withdraw", "amount": "1030", "accountId": buy.account_id }),
        );
        assert_eq!(nw() - base, d("1200"), "cash taken out leaves Investments");
        // The value 15 days ago (after the sale, before the dividend) is 1,200 + 1,000 cash.
        let marks = portfolio_marks_cached(&store, None, &money, today, None)
            .unwrap()
            .unwrap()
            .0;
        assert_eq!(
            marks.value_at(today - chrono::Duration::days(15)),
            d("2200")
        );
    }

    #[test]
    fn the_budget_month_explains_left_to_spend() {
        let (_dir, store) = test_support::temp_store();
        let inst = empty_money(&store);
        store
            .kv_set_any(
                BUDGET_NS,
                &inst,
                json!({ "method": "track_only", "monthStartDay": 1 }),
                None,
            )
            .unwrap();
        let l = Ledger::load(&store, &inst).unwrap();
        let acct = checking_of(&l);
        let income = l
            .categories
            .iter()
            .find(|c| c.is_income)
            .unwrap()
            .id
            .clone();
        let spend = l
            .categories
            .iter()
            .find(|c| !c.is_income && !c.is_saving)
            .unwrap()
            .id
            .clone();
        let mk = |p: &str, a: &str, c: &str| {
            txn_create(
                &store,
                &TxnCreateReq {
                    instance_id: inst.clone(),
                    date: "2026-03-05".into(),
                    payee: p.into(),
                    amount: a.into(),
                    account_id: acct.clone(),
                    category_id: Some(c.into()),
                    memo: None,
                },
            )
            .unwrap()
        };
        mk("Payroll", "3000.00", &income);
        mk("Market", "-120.00", &spend);
        let l = Ledger::load(&store, &inst).unwrap();
        let mut dto = budget_dto(
            &budget_month(&store, &inst, &l, "2026-03".parse().unwrap()).unwrap(),
            "USD",
        );
        dto.method = Some(budget_config(&store, &inst).method);
        let v = serde_json::to_value(&dto).unwrap();
        assert_eq!(v["method"], "track_only");
        assert_eq!(
            (
                v["income"].as_str(),
                v["leftBudget"].as_str(),
                v["leftSpent"].as_str(),
                v["leftToSpend"].as_str()
            ),
            (Some("3000"), Some("3000"), Some("120"), Some("2880"))
        );
    }

    #[test]
    fn the_emergency_fund_is_the_savings_until_the_goal_names_an_account() {
        let (_dir, store) = test_support::temp_store();
        let inst = empty_money(&store);
        let savings = account_create(
            &store,
            &serde_json::from_value(json!({ "instanceId": inst, "name": "Savings", "type": "savings", "opening": "10504.12" })).unwrap(),
        )
        .unwrap();
        goal_upsert(&store, &serde_json::from_value(json!({ "instanceId": inst, "name": "Emergency fund", "kind": "emergency", "target": "15000", "saved": "500" })).unwrap()).unwrap();
        let l = Ledger::load(&store, &inst).unwrap();
        assert!(l.accounts.iter().any(|a| a.id == savings));
        assert_eq!(
            l.ef_balance(local_today(&store)),
            d("10504.12"),
            "not the goal's 500"
        );
    }

    /// Stages a statement file for `run_preview`/`commit_import` the way `finance_import_start` does.
    fn stage_file(
        inst: &str,
        name: &str,
        bytes: Vec<u8>,
    ) -> (String, ImportMapping, Option<String>) {
        let opts = ImportOptions {
            confirmed_large: true,
            ..ImportOptions::default()
        };
        let st = emp_finance::import::start(&bytes, Some(name), &opts).unwrap();
        let id = emp_store::model::ids::new_id();
        IMPORTS.lock().insert(
            id.clone(),
            StagedImport {
                instance_id: inst.to_owned(),
                name: name.to_owned(),
                bytes: Arc::new(bytes),
                format: st.format,
                fingerprint: st.header_fingerprint.clone(),
                expires: Instant::now() + IMPORT_TTL,
            },
        );
        (id, st.mapping_guess, st.header_fingerprint)
    }

    fn fixture(name: &str) -> Vec<u8> {
        std::fs::read(format!(
            "{}/../crates/emp-finance/tests/fixtures/{name}",
            env!("CARGO_MANIFEST_DIR")
        ))
        .unwrap()
    }

    /// MO-16: a QIF transaction's split lines (`S`/`E`/`$`) are previewed and imported as its split parts — the
    /// parent keeps no category, each part keeps its line's category (or, when its text names none, the text in its
    /// memo) and the import's undo removes the parts too.
    #[test]
    fn qif_split_lines_import_as_split_parts() {
        let (_dir, store) = test_support::temp_store();
        let inst = empty_money(&store);
        let l = Ledger::load(&store, &inst).unwrap();
        let acct = checking_of(&l);
        let groceries = l
            .categories
            .iter()
            .find(|c| c.name == "Groceries")
            .unwrap()
            .id
            .clone();
        let (id, mapping, _) = stage_file(&inst, "register.qif", fixture("register.qif"));
        let (_, pv, _, _) = run_preview(&store, &id, &mapping, &acct).unwrap();
        assert_eq!(pv.unsplit, 0);
        let wf = pv
            .rows
            .iter()
            .find(|r| r.raw_payee == "Whole Foods")
            .unwrap();
        assert_eq!(wf.category_id, None, "a split row has no single category");
        assert_eq!(wf.splits.len(), 2);
        assert_eq!(
            wf.splits[0].category_id.as_deref(),
            Some(groceries.as_str())
        );
        assert_eq!(wf.splits[0].amount, "-70.17");
        assert_eq!(wf.splits[1].label, "Household");
        assert_eq!(wf.splits[1].category_id, None, "no Household category");
        assert_eq!(wf.splits[1].memo.as_deref(), Some("Paper towels"));
        let json = serde_json::to_value(wf).unwrap();
        assert_eq!(
            json["splits"][1]["amount"], "-12",
            "normalised like the row's amount"
        );
        assert!(
            serde_json::to_value(&pv.rows[0])
                .unwrap()
                .get("splits")
                .is_none(),
            "rows without splits leave the field out"
        );

        let (undo, r) = commit_import(
            &store,
            &crate::jobs::JobCtx::detached(),
            &id,
            &mapping,
            &acct,
            &[],
            &HashMap::new(),
            None,
        )
        .unwrap();
        assert_eq!(r["inserted"], 4, "the file's four transactions");
        let l = Ledger::load(&store, &inst).unwrap();
        let parent = l
            .txns
            .iter()
            .find(|t| t.raw == "Whole Foods" && t.split_parent.is_none())
            .unwrap();
        assert!(parent.has_splits);
        assert_eq!(parent.category_id, None);
        let mut parts: Vec<&Txn> = l
            .txns
            .iter()
            .filter(|t| t.split_parent.as_deref() == Some(parent.id.as_str()))
            .collect();
        parts.sort_by_key(|t| t.amount);
        assert_eq!(parts.len(), 2);
        assert_eq!(parts[0].amount, d("-70.17"));
        assert_eq!(parts[0].category_id.as_deref(), Some(groceries.as_str()));
        assert_eq!(parts[1].amount, d("-12.00"));
        assert_eq!(parts[1].category_id, None);
        assert_eq!(parts[1].memo, "Household · Paper towels");
        assert!(
            parts
                .iter()
                .all(|p| p.date == parent.date && p.account_id == acct)
        );
        // The parts count once: the account balance moves by the file's total, not twice the split row.
        let a = l.accounts.iter().find(|a| a.id == acct).unwrap();
        assert_eq!(
            l.balance(a, "2026-01-31".parse().unwrap()),
            d("3100.00") - d("1500.00") - d("82.17") - d("64.20")
        );
        // Undo removes the parents and their parts.
        assert_eq!(
            super::super::ics::undo_rows(&store, &undo).unwrap(),
            Some(6)
        );
        assert!(Ledger::load(&store, &inst).unwrap().txns.is_empty());
    }

    /// MO-16: split lines that do not add up to the transaction are not kept as parts; the row imports whole and the
    /// preview counts it so the review can say so.
    #[test]
    fn qif_splits_that_do_not_add_up_import_as_one_row() {
        let (_dir, store) = test_support::temp_store();
        let inst = empty_money(&store);
        let acct = checking_of(&Ledger::load(&store, &inst).unwrap());
        let qif = "!Type:Bank\nD01/07'26\nT-82.17\nPWhole Foods\nSGroceries\n$-70.17\nSHousehold\n$-10.00\n^\nD01/08'26\nT-5.00\nPCorner shop\nSGroceries\n$-5.00\n^\n";
        let (id, mapping, _) = stage_file(&inst, "odd.qif", qif.as_bytes().to_vec());
        let (_, pv, _, _) = run_preview(&store, &id, &mapping, &acct).unwrap();
        assert_eq!(pv.unsplit, 1);
        assert!(pv.rows.iter().all(|r| r.splits.is_empty()));
        let shop = pv
            .rows
            .iter()
            .find(|r| r.raw_payee == "Corner shop")
            .unwrap();
        assert!(
            shop.category_id.is_some(),
            "a single split line is the row's own category"
        );
    }

    /// MO-17: a saved CSV layout remembers the account its file went into; the next file with the same columns is
    /// guessed into it while it is open, and saving the layout again keeps its id.
    #[test]
    fn a_saved_import_layout_remembers_its_account() {
        let (_dir, store) = test_support::temp_store();
        let inst = empty_money(&store);
        let card = account_create(
            &store,
            &serde_json::from_value(
                json!({ "instanceId": inst, "name": "Sapphire card", "type": "credit_card" }),
            )
            .unwrap(),
        )
        .unwrap();
        let (id, mapping, fp) = stage_file(&inst, "card_export.csv", fixture("card_export.csv"));
        let fp = fp.unwrap();
        let l = Ledger::load(&store, &inst).unwrap();
        assert_eq!(account_guess_of(&l, None, None), None, "two open accounts");
        commit_import(
            &store,
            &crate::jobs::JobCtx::detached(),
            &id,
            &mapping,
            &card,
            &[],
            &HashMap::new(),
            Some("Sapphire export"),
        )
        .unwrap();
        let saved = profile_of(&store, &fp).unwrap().unwrap();
        assert_eq!(saved.account_id.as_deref(), Some(card.as_str()));
        assert_eq!(
            saved.mapping.category,
            Some(3),
            "the Category column is kept"
        );
        let l = Ledger::load(&store, &inst).unwrap();
        assert_eq!(account_guess_of(&l, Some(&saved), None), Some(card.clone()));
        // Saved again: same id.
        let (id2, _, _) = stage_file(&inst, "card_export.csv", fixture("card_export.csv"));
        commit_import(
            &store,
            &crate::jobs::JobCtx::detached(),
            &id2,
            &mapping,
            &card,
            &[],
            &HashMap::new(),
            Some("Sapphire export"),
        )
        .unwrap();
        assert_eq!(profile_of(&store, &fp).unwrap().unwrap().id, saved.id);
        // A profile saved before 2C has no account and still reads.
        let old: ImportProfile =
            serde_json::from_value(json!({ "id": "p1", "name": "Old", "mapping": serde_json::to_value(&mapping).unwrap() }))
                .unwrap();
        assert_eq!(old.account_id, None);
        // An account that is gone (or closed) is not guessed: with two open accounts, nothing is.
        let gone = ImportProfile {
            account_id: Some("gone".into()),
            ..saved.clone()
        };
        assert_eq!(account_guess_of(&l, Some(&gone), None), None);
    }

    /// MO-N06: a CSV's own Category column fills in rows nothing else categorised, through the same names and
    /// card-export synonyms as a QIF category ("Food & Drink" → Dining out, "Gas" → Transportation).
    #[test]
    fn a_csv_category_column_categorises_rows() {
        let (_dir, store) = test_support::temp_store();
        let inst = empty_money(&store);
        let l = Ledger::load(&store, &inst).unwrap();
        let acct = checking_of(&l);
        let cat = |n: &str| {
            l.categories
                .iter()
                .find(|c| c.name == n)
                .unwrap()
                .id
                .clone()
        };
        let (id, mapping, _) = stage_file(&inst, "card_export.csv", fixture("card_export.csv"));
        assert_eq!(mapping.category, Some(3));
        let (_, pv, _, _) = run_preview(&store, &id, &mapping, &acct).unwrap();
        let of = |p: &str| {
            pv.rows
                .iter()
                .find(|r| r.raw_payee.contains(p))
                .unwrap()
                .category_id
                .clone()
        };
        assert_eq!(of("NETFLIX"), Some(cat("Entertainment")));
        assert_eq!(of("SHELL OIL"), Some(cat("Transportation")));
        assert_eq!(of("AMAZON"), Some(cat("Shopping")));
        // Without the column mapped, nothing comes from the file: what is there is only a suggestion of the built-in list.
        let mut none = mapping.clone();
        none.category = None;
        let (_, pv, _, _) = run_preview(&store, &id, &none, &acct).unwrap();
        assert_eq!(
            pv.rows
                .iter()
                .find(|r| r.raw_payee.contains("SHELL OIL"))
                .unwrap()
                .confidence,
            emp_finance::import::preview::Confidence::Suggested
        );
    }

    /// MO-15: under 50/30/20 Overview's "Left to spend", Budget's hero and Home's glance read one figure — the
    /// needs and wants targets less what was spent in them — not $0 from empty envelopes.
    #[test]
    fn overview_budget_and_glance_agree_on_left_to_spend() {
        let (_dir, store) = test_support::temp_store();
        let inst = empty_money(&store);
        store
            .kv_set_any(
                BUDGET_NS,
                &inst,
                json!({ "method": "fifty_thirty_twenty", "monthStartDay": 1 }),
                None,
            )
            .unwrap();
        let l = Ledger::load(&store, &inst).unwrap();
        let acct = checking_of(&l);
        let income = l
            .categories
            .iter()
            .find(|c| c.is_income)
            .unwrap()
            .id
            .clone();
        let groceries = l
            .categories
            .iter()
            .find(|c| c.name == "Groceries")
            .unwrap()
            .id
            .clone();
        drop(l);
        let today = local_today(&store);
        let mk = |p: &str, a: &str, c: &str| {
            txn_create(
                &store,
                &TxnCreateReq {
                    instance_id: inst.clone(),
                    date: today.to_string(),
                    payee: p.into(),
                    amount: a.into(),
                    account_id: acct.clone(),
                    category_id: Some(c.into()),
                    memo: None,
                },
            )
            .unwrap()
        };
        mk("Payroll", "4000.00", &income);
        mk("Market", "-250.00", &groceries);
        let month = YearMonth::of(today);
        let ov = serde_json::to_value(overview(&store, &inst, month, None).unwrap()).unwrap();
        // Needs 50% + wants 30% of 4,000 = 3,200 to spend; 250 spent on needs.
        let amt = |k: &str| d(ov[k]["amount"].as_str().unwrap());
        assert_eq!(amt("leftBudget"), d("3200"));
        assert_eq!(amt("leftSpent"), d("250"));
        assert_eq!(amt("leftToSpend"), d("2950"));
        assert!(ov.get("toBeAssigned").is_none());
        let l = Ledger::load(&store, &inst).unwrap();
        let bm = budget_month(&store, &inst, &l, month).unwrap();
        assert_eq!(bm.left_to_spend, Some(d("2950")));
        let g = glance(&store, &inst, true).unwrap();
        assert_eq!(
            g.left.as_deref().map(d),
            Some(d("2950")),
            "Home says the same"
        );
    }

    /// A name typed by hand is kept letter for letter; what a bank wrote in capitals is tidied.
    #[test]
    fn a_typed_name_keeps_its_letters() {
        let (_dir, store) = test_support::temp_store();
        let inst = empty_money(&store);
        let l = Ledger::load(&store, &inst).unwrap();
        let acct = checking_of(&l);
        drop(l);
        for payee in ["Lunch with Helena", "krause GmbH", "ACME"] {
            txn_create(
                &store,
                &TxnCreateReq {
                    instance_id: inst.clone(),
                    date: local_today(&store).to_string(),
                    payee: payee.into(),
                    amount: "-24.50".into(),
                    account_id: acct.clone(),
                    category_id: None,
                    memo: None,
                },
            )
            .unwrap();
        }
        let l = Ledger::load(&store, &inst).unwrap();
        let mut names: Vec<&str> = l.txns.iter().map(|t| t.payee.as_str()).collect();
        names.sort_unstable();
        assert_eq!(names, ["ACME", "Lunch with Helena", "krause GmbH"]);
    }

    /// Money without income (Home, Overview and Budget from the same data): with nothing assigned nothing is left or
    /// over, only spent; what was assigned is the budget as soon as there is some; zero-based by the same rule.
    #[test]
    fn glance_without_income_reads_the_plan_or_what_was_spent() {
        let (_dir, store) = test_support::temp_store();
        let inst = empty_money(&store);
        let set_method = |m: &str| {
            store
                .kv_set_any(
                    BUDGET_NS,
                    &inst,
                    json!({ "method": m, "monthStartDay": 1 }),
                    None,
                )
                .unwrap();
        };
        set_method("fifty_thirty_twenty");
        let today = local_today(&store);
        let month = YearMonth::of(today);
        assert_eq!(
            glance(&store, &inst, true).unwrap().left,
            None,
            "nothing counts yet: Home shows its first steps"
        );
        let l = Ledger::load(&store, &inst).unwrap();
        let acct = checking_of(&l);
        let spend: Vec<String> = [budget::GROUP_NEEDS, budget::GROUP_WANTS]
            .iter()
            .map(|g| {
                l.categories
                    .iter()
                    .find(|c| c.group == *g)
                    .unwrap()
                    .id
                    .clone()
            })
            .collect();
        let income = l
            .categories
            .iter()
            .find(|c| c.is_income)
            .unwrap()
            .id
            .clone();
        drop(l);
        for (payee, amount, cat) in [
            ("Rent", "-1400.00", &spend[0]),
            ("Market", "-60.00", &spend[1]),
        ] {
            txn_create(
                &store,
                &TxnCreateReq {
                    instance_id: inst.clone(),
                    date: today.to_string(),
                    payee: payee.into(),
                    amount: amount.into(),
                    account_id: acct.clone(),
                    category_id: Some(cat.clone()),
                    memo: None,
                },
            )
            .unwrap();
        }
        let ov = serde_json::to_value(overview(&store, &inst, month, None).unwrap()).unwrap();
        let l = Ledger::load(&store, &inst).unwrap();
        let bm = budget_month(&store, &inst, &l, month).unwrap();
        assert_eq!((bm.left_budget, bm.left_to_spend), (None, None));
        assert!(ov.get("leftToSpend").is_none() && ov.get("leftBudget").is_none());
        let g = glance(&store, &inst, true).unwrap();
        assert_eq!(g.left, None, "nothing is left or over");
        assert_eq!(g.spent.as_deref().map(d), Some(d("1460")), "what went out");
        // Paid last month changes nothing: this month has neither income nor a plan.
        txn_create(
            &store,
            &TxnCreateReq {
                instance_id: inst.clone(),
                date: month.prev().first_day().to_string(),
                payee: "Payroll".into(),
                amount: "4000.00".into(),
                account_id: acct.clone(),
                category_id: Some(income),
                memo: None,
            },
        )
        .unwrap();
        assert_eq!(glance(&store, &inst, true).unwrap().left, None);
        // A plan for rent alone: it is the budget, on all of them, and the groceries nobody planned are spent from it.
        assign_many(&store, &inst, month, &[(spend[0].clone(), d("2000"))]).unwrap();
        let ov = serde_json::to_value(overview(&store, &inst, month, None).unwrap()).unwrap();
        let amt = |k: &str| d(ov[k]["amount"].as_str().unwrap());
        assert_eq!(
            (amt("leftBudget"), amt("leftSpent"), amt("leftToSpend")),
            (d("2000"), d("1460"), d("540"))
        );
        let g = glance(&store, &inst, true).unwrap();
        assert_eq!(g.left.as_deref().map(d), Some(d("540")));
        assert_eq!(g.spent.as_deref().map(d), Some(d("1460")));
        assert!(
            g.alert.is_none(),
            "a category without an amount has no limit to be over: {:?}",
            g.alert
        );
        assign_many(&store, &inst, month, &[(spend[0].clone(), Decimal::ZERO)]).unwrap();
        // Zero-based with nothing assigned: no budget this month yet, so Home says what was spent.
        set_method("zero_based");
        let g = glance(&store, &inst, true).unwrap();
        assert_eq!(g.left, None);
        assert_eq!(g.spent.as_deref().map(d), Some(d("1460")));
    }
}
