//! Life-app commands (SPEC §6.5, §11.3 "Life apps", §16).
//!
//! Validated wrappers over `emp-store`'s life-app framework (`repo::lifeapps`): catalog, manifests, wizard
//! recommendations, plan previews, install / tune-up jobs, metrics and the advisor. Newly seen insights are announced
//! with `insight:new` (§11.4).
//!
//! Ultranote 1.0 additions: `lifeapp_install` takes an optional `parentId` (the hub is created inside that document
//! or project) and refuses a second instance of an app (`CONFLICT`, "… is already set up"); `lifeapp_event`
//! reports UI-only checklist events; `lifeapp_add_workbook` makes a new spreadsheet from a Spreadsheet Studio
//! template. [`start_upkeep`] runs the vault-open upgrade of older installs and keeps calculated columns current
//! (Tasks `Done` / recurring tasks, Habits streaks, Money account balances) after every database write.

use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::sync::LazyLock;
use std::sync::mpsc::{Receiver, RecvTimeoutError};
use std::time::{Duration, Instant};

use emp_store::Store;
use emp_store::dbmodel::{CellValue, ComputedKind, ComputedValue};
use emp_store::lifeapps::recommend::Recommendation;
use emp_store::model::PageMeta;
use emp_store::{
    GenerationPlan, Insight, InstallResult, LifeAppInstance, LifeAppManifest, LifeAppSummary,
    LifeappInstall, LifeappPreview, MetricValue, PlanDiff, SampleResult, TuneupResult,
};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use tauri::{AppHandle, Listener, Manager, State, Webview};

use super::import::cancelled_or;
use super::job_sink;
use crate::error::{ApiError, ApiResult, ErrorCode};
use crate::jobs::JobRef;
use crate::state::{AppState, blocking};
use crate::validate;

/// Serialised size limit of wizard answers.
pub const MAX_ANSWERS_BYTES: usize = 256 * 1024;
/// Insights remembered as already announced.
pub const SEEN_INSIGHTS_MAX: usize = 10_000;

static PACKS_REGISTERED: std::sync::Once = std::sync::Once::new();

/// Registers the built-in `emp-finance` tax packs for `pack.*` (Tax Organizer), once per process.
pub fn ensure_packs(store: &emp_store::Store) {
    PACKS_REGISTERED.call_once(|| match emp_finance::tax::pack::builtin_packs() {
        Ok(packs) => {
            for p in packs {
                if let Ok(v) = serde_json::to_value(&p) {
                    store.lifeapps_register_pack(&p.id, v);
                }
            }
        }
        Err(e) => tracing::warn!(error = %e, "tax packs not registered"),
    });
}

fn session(app: &AppHandle) -> ApiResult<emp_store::Store> {
    let store = app.state::<AppState>().session()?;
    ensure_packs(&store);
    // Money HQ's headline metrics come from `finance_overview` (one definition per figure).
    super::finance::ensure_metric_provider(app, &store);
    upgrade(&store);
    Ok(store)
}

/// The once-per-session vault-open upgrade of apps installed by an older version (roles, option ids; see
/// `emp_store::lifeapps::upkeep`). A failure is logged and the app keeps working with what it has.
pub fn upgrade(store: &Store) {
    if let Err(e) = store.lifeapp_upgrade_all() {
        tracing::warn!(code = e.code(), "app upgrade failed");
    }
}

/// Validates a life-app or step id (`[a-z0-9_.-]`, ≤ 64).
pub fn app_id(field: &str, s: &str) -> ApiResult<()> {
    let ok = !s.is_empty()
        && s.len() <= 64
        && s.bytes().all(|b| {
            b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'-' | b'_' | b'.')
        });
    if ok {
        Ok(())
    } else {
        Err(ApiError::invalid(field, "invalid id"))
    }
}

/// Bounds wizard answers.
pub fn answers(field: &str, a: &Map<String, Value>) -> ApiResult<()> {
    validate::list_len(field, a.len(), 500)?;
    let size = serde_json::to_vec(a).map(|v| v.len()).unwrap_or(usize::MAX);
    if size > MAX_ANSWERS_BYTES {
        return Err(ApiError::invalid(field, "answers are too large"));
    }
    fn finite(v: &Value) -> bool {
        match v {
            Value::Number(n) => n.as_f64().is_none_or(f64::is_finite),
            Value::Array(a) => a.iter().all(finite),
            Value::Object(o) => o.values().all(finite),
            _ => true,
        }
    }
    if !a.values().all(finite) {
        return Err(ApiError::invalid(field, "numbers must be finite"));
    }
    Ok(())
}

fn keys(field: &str, v: &[String]) -> ApiResult<()> {
    validate::list_len(field, v.len(), 1_000)?;
    v.iter()
        .try_for_each(|k| validate::non_empty(field, k, 256))
}

/// `lifeapp_list({}) → LifeAppSummary[]`.
#[tauri::command]
pub async fn lifeapp_list(app: AppHandle, req: super::Empty) -> ApiResult<Vec<LifeAppSummary>> {
    let _ = req;
    blocking(move || Ok(session(&app)?.lifeapp_list(None)?)).await
}

/// A `{ id }` request with an app id.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AppIdReq {
    id: String,
}

/// `lifeapp_manifest({ id }) → LifeAppManifest`.
#[tauri::command]
pub async fn lifeapp_manifest(app: AppHandle, req: AppIdReq) -> ApiResult<LifeAppManifest> {
    app_id("id", &req.id)?;
    blocking(move || Ok(session(&app)?.lifeapp_manifest(&req.id)?)).await
}

/// `lifeapp_recommend` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RecommendReq {
    app_id: String,
    step_id: String,
    #[serde(default)]
    answers: Map<String, Value>,
}

/// `lifeapp_recommend({ appId, stepId, answers }) → { value, why, source }`.
#[tauri::command]
pub async fn lifeapp_recommend(app: AppHandle, req: RecommendReq) -> ApiResult<Recommendation> {
    app_id("appId", &req.app_id)?;
    app_id("stepId", &req.step_id)?;
    answers("answers", &req.answers)?;
    blocking(move || {
        Ok(session(&app)?.lifeapp_recommend(&req.app_id, &req.step_id, &req.answers)?)
    })
    .await
}

/// `lifeapp_preview({ appId, answers, mode, disabledKeys }) → GenerationPlan` (pure).
#[tauri::command]
pub async fn lifeapp_preview(app: AppHandle, req: LifeappPreview) -> ApiResult<GenerationPlan> {
    app_id("appId", &req.app_id)?;
    answers("answers", &req.answers)?;
    keys("disabledKeys", &req.disabled_keys)?;
    blocking(move || Ok(session(&app)?.lifeapp_preview(&req)?)).await
}

/// `lifeapp_install` request.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InstallReq {
    app_id: String,
    #[serde(default)]
    answers: Map<String, Value>,
    mode: emp_store::LifeAppMode,
    #[serde(default)]
    disabled_keys: Vec<String>,
    workspace_id: String,
    #[serde(default)]
    sample_data: bool,
    /// Document or project the hub is created in (top level when absent).
    #[serde(default)]
    parent_id: Option<String>,
    on_event: tauri::ipc::JavaScriptChannelId,
}

/// `lifeapp_install({ appId, answers, mode, disabledKeys, workspaceId, sampleData, parentId?, onEvent })` (job)
/// ⇒ `{ instanceId, rootPageId, created }` (one transaction). One instance per app and workspace: a second one is
/// refused with `CONFLICT` before the job starts.
#[tauri::command]
pub async fn lifeapp_install(
    webview: Webview,
    state: State<'_, AppState>,
    req: InstallReq,
) -> ApiResult<JobRef> {
    app_id("appId", &req.app_id)?;
    answers("answers", &req.answers)?;
    keys("disabledKeys", &req.disabled_keys)?;
    validate::id("workspaceId", &req.workspace_id)?;
    validate::opt_id("parentId", req.parent_id.as_deref())?;
    let store = state.session()?;
    ensure_packs(&store);
    let name = store
        .lifeapp_manifest(&req.app_id)
        .map(|m| m.title)
        .unwrap_or_else(|_| "This app".into());
    if store
        .lifeapp_installed(&req.workspace_id, &req.app_id)?
        .is_some()
    {
        return Err(already_installed(&name));
    }
    let sink = job_sink(&webview, &req.on_event);
    let parent_id = req.parent_id;
    let install = LifeappInstall {
        app_id: req.app_id,
        answers: req.answers,
        mode: req.mode,
        disabled_keys: req.disabled_keys,
        workspace_id: req.workspace_id,
        sample_data: req.sample_data,
    };
    Ok(state.jobs.spawn(
        "lifeapp_install",
        true,
        store.now(),
        sink,
        move |ctx| -> ApiResult<InstallResult> {
            store
                .lifeapp_install_in(&install, parent_id.as_deref(), ctx)
                .map_err(|e| match e {
                    // A second install that raced this one past the check above.
                    emp_store::StoreError::Conflict { .. } => already_installed(&name),
                    e => cancelled_or(ctx, e.into()),
                })
        },
    ))
}

/// The refusal of a second instance of an app in a workspace. The wire code is `CONFLICT` (SPEC §11.1 has no
/// `ALREADY_INSTALLED` code; the browser preview refuses the same way), with `details.field = "appId"` and this
/// message, whether the duplicate is caught before the job starts or by the store while two installs race.
fn already_installed(name: &str) -> ApiError {
    ApiError::new(
        ErrorCode::Conflict,
        format!("{name} is already set up. Use Tune up to change it."),
    )
    .with_field("appId")
}

/// A `{ workspaceId }` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkspaceReq {
    workspace_id: String,
}

/// `lifeapp_instances({ workspaceId }) → LifeAppInstance[]`.
#[tauri::command]
pub async fn lifeapp_instances(
    app: AppHandle,
    req: WorkspaceReq,
) -> ApiResult<Vec<LifeAppInstance>> {
    validate::id("workspaceId", &req.workspace_id)?;
    blocking(move || Ok(session(&app)?.lifeapp_instances(&req.workspace_id)?)).await
}

/// `lifeapp_tuneup_preview` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TuneupPreviewReq {
    instance_id: String,
    #[serde(default)]
    answers: Map<String, Value>,
}

/// `lifeapp_tuneup_preview({ instanceId, answers }) → { add, update, keep }`.
#[tauri::command]
pub async fn lifeapp_tuneup_preview(app: AppHandle, req: TuneupPreviewReq) -> ApiResult<PlanDiff> {
    validate::id("instanceId", &req.instance_id)?;
    answers("answers", &req.answers)?;
    blocking(move || {
        let store = session(&app)?;
        let mut diff = store.lifeapp_tuneup_preview(&req.instance_id, &req.answers)?;
        // Portfolio's Lots follow a new cost-basis method, so the review names them (r3-fin-basis review#2).
        super::portfolio::tuneup_lots(&store, &req.instance_id, &req.answers, &mut diff);
        Ok(diff)
    })
    .await
}

/// `lifeapp_tuneup_apply` request.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TuneupApplyReq {
    instance_id: String,
    #[serde(default)]
    answers: Map<String, Value>,
    #[serde(default)]
    accept_conflicts: Vec<String>,
    on_event: tauri::ipc::JavaScriptChannelId,
}

/// `lifeapp_tuneup_apply({ instanceId, answers, acceptConflicts, onEvent })` (job) ⇒ `{ changed }`.
#[tauri::command]
pub async fn lifeapp_tuneup_apply(
    webview: Webview,
    state: State<'_, AppState>,
    req: TuneupApplyReq,
) -> ApiResult<JobRef> {
    validate::id("instanceId", &req.instance_id)?;
    answers("answers", &req.answers)?;
    keys("acceptConflicts", &req.accept_conflicts)?;
    let store = state.session()?;
    ensure_packs(&store);
    let sink = job_sink(&webview, &req.on_event);
    Ok(state.jobs.spawn(
        "lifeapp_tuneup_apply",
        true,
        store.now(),
        sink,
        move |ctx| -> ApiResult<TuneupResult> {
            store
                .lifeapp_tuneup_apply(&req.instance_id, &req.answers, &req.accept_conflicts, ctx)
                .map_err(|e| cancelled_or(ctx, e.into()))
        },
    ))
}

/// An `{ instanceId }` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InstanceReq {
    instance_id: String,
}

/// `lifeapp_detach({ instanceId }) → void` (content stays; the app stops managing it).
#[tauri::command]
pub async fn lifeapp_detach(app: AppHandle, req: InstanceReq) -> ApiResult<()> {
    validate::id("instanceId", &req.instance_id)?;
    blocking(move || Ok(session(&app)?.lifeapp_detach(&req.instance_id)?)).await
}

/// `lifeapp_uninstall` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UninstallReq {
    instance_id: String,
    keep_content: bool,
}

/// `lifeapp_uninstall({ instanceId, keepContent }) → void`.
#[tauri::command]
pub async fn lifeapp_uninstall(app: AppHandle, req: UninstallReq) -> ApiResult<()> {
    validate::id("instanceId", &req.instance_id)?;
    blocking(move || Ok(session(&app)?.lifeapp_uninstall(&req.instance_id, req.keep_content)?))
        .await
}

/// `lifeapp_metrics` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MetricsReq {
    instance_id: String,
    #[serde(default)]
    names: Vec<String>,
}

/// `lifeapp_metrics({ instanceId, names }) → Record<string, { value, display, math, asOf }>` (all when `names` is
/// empty).
#[tauri::command]
pub async fn lifeapp_metrics(
    app: AppHandle,
    req: MetricsReq,
) -> ApiResult<BTreeMap<String, MetricValue>> {
    validate::id("instanceId", &req.instance_id)?;
    validate::list_len("names", req.names.len(), 200)?;
    for n in &req.names {
        app_id("names", n)?;
    }
    blocking(move || {
        let store = session(&app)?;
        crate::jobs::catch_panics(|| store.lifeapp_metrics(&req.instance_id, &req.names))
            .map_err(|_| ApiError::internal("metrics panicked"))?
            .map_err(Into::into)
    })
    .await
}

/// `lifeapp_insights` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InsightsReq {
    #[serde(default)]
    instance_id: Option<String>,
}

static SEEN: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(|| Mutex::new(HashSet::new()));

/// Insights of `list` not announced before in this process.
pub fn unseen(list: &[Insight]) -> Vec<Insight> {
    let mut seen = SEEN.lock();
    if seen.len() > SEEN_INSIGHTS_MAX {
        seen.clear();
    }
    list.iter()
        .filter(|i| {
            i.muted_until.is_none() && seen.insert(format!("{}|{}", i.app_instance_id, i.id))
        })
        .cloned()
        .collect()
}

/// `lifeapp_insights({ instanceId? }) → Insight[]` (every attached instance when omitted, for Home).
#[tauri::command]
pub async fn lifeapp_insights(app: AppHandle, req: InsightsReq) -> ApiResult<Vec<Insight>> {
    validate::opt_id("instanceId", req.instance_id.as_deref())?;
    blocking(move || {
        let state = app.state::<AppState>();
        let store = state.session()?;
        ensure_packs(&store);
        super::finance::ensure_metric_provider(&app, &store);
        let list = crate::jobs::catch_panics(|| store.lifeapp_insights(req.instance_id.as_deref()))
            .map_err(|_| ApiError::internal("advisor panicked"))??;
        for i in unseen(&list) {
            state.events.emit(crate::events::INSIGHT_NEW, i);
        }
        Ok(list)
    })
    .await
}

/// `lifeapp_insight_mute` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MuteReq {
    instance_id: String,
    rule_id: String,
    until: Option<i64>,
}

/// `lifeapp_insight_mute({ instanceId, ruleId, until: Ts|null }) → void`.
#[tauri::command]
pub async fn lifeapp_insight_mute(app: AppHandle, req: MuteReq) -> ApiResult<()> {
    validate::id("instanceId", &req.instance_id)?;
    app_id("ruleId", &req.rule_id)?;
    if let Some(t) = req.until {
        validate::ts("until", t)?;
    }
    blocking(move || {
        Ok(session(&app)?.lifeapp_insight_mute(&req.instance_id, &req.rule_id, req.until)?)
    })
    .await
}

/// `lifeapp_sample_data` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SampleReq {
    instance_id: String,
    on: bool,
}

/// `lifeapp_sample_data({ instanceId, on }) → { rows }`.
#[tauri::command]
pub async fn lifeapp_sample_data(app: AppHandle, req: SampleReq) -> ApiResult<SampleResult> {
    validate::id("instanceId", &req.instance_id)?;
    blocking(move || Ok(session(&app)?.lifeapp_sample_data(&req.instance_id, req.on)?)).await
}

/// `lifeapp_checklist_tick` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TickReq {
    instance_id: String,
    item_id: String,
}

/// `lifeapp_checklist_tick({ instanceId, itemId }) → void`.
#[tauri::command]
pub async fn lifeapp_checklist_tick(app: AppHandle, req: TickReq) -> ApiResult<()> {
    validate::id("instanceId", &req.instance_id)?;
    app_id("itemId", &req.item_id)?;
    blocking(move || Ok(session(&app)?.lifeapp_checklist_tick(&req.instance_id, &req.item_id)?))
        .await
}

/// `lifeapp_event` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EventReq {
    event: String,
    #[serde(default)]
    data: Map<String, Value>,
}

/// A checklist item an event ticked.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TickedItem {
    instance_id: String,
    item_id: String,
}

/// `lifeapp_event({ event, data? }) → { instanceId, itemId }[]`: reports a UI-only event (`ips.signed`,
/// `rebalance.checked`, `tax.status_confirmed`, `habits.reflection_done`, `sheet.exported`, …) and returns the
/// checklist items it ticked.
#[tauri::command]
pub async fn lifeapp_event(app: AppHandle, req: EventReq) -> ApiResult<Vec<TickedItem>> {
    app_id("event", &req.event)?;
    answers("data", &req.data)?;
    blocking(move || {
        let store = session(&app)?;
        Ok(store
            .lifeapp_event(&req.event, &req.data)?
            .into_iter()
            .map(|(instance_id, item_id)| TickedItem {
                instance_id,
                item_id,
            })
            .collect())
    })
    .await
}

/// `lifeapp_add_workbook` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AddWorkbookReq {
    instance_id: String,
    intent: String,
}

/// `lifeapp_add_workbook({ instanceId, intent }) → PageMeta`: a new spreadsheet from a Spreadsheet Studio template,
/// next to the Studio hub (a new one on every call).
#[tauri::command]
pub async fn lifeapp_add_workbook(app: AppHandle, req: AddWorkbookReq) -> ApiResult<PageMeta> {
    validate::id("instanceId", &req.instance_id)?;
    app_id("intent", &req.intent)?;
    blocking(move || Ok(session(&app)?.lifeapp_add_workbook(&req.instance_id, &req.intent)?)).await
}

// ───────────────────────────────────────────────────────────────────────────── Tasks and Habits views

/// A Tasks / Habits view request, read as a plain object and checked field by field, so that every malformed
/// request (a missing or mistyped field, an unknown one) answers `INVALID` with its `field`, as the browser preview
/// does, rather than an uncoded deserialisation error.
#[derive(Debug, Deserialize)]
pub struct ViewReq(Map<String, Value>);

impl ViewReq {
    /// Rejects fields other than `allowed`.
    fn only(&self, allowed: &[&str]) -> ApiResult<()> {
        match self.0.keys().find(|k| !allowed.contains(&k.as_str())) {
            Some(k) => Err(ApiError::invalid(
                &k.chars().take(64).collect::<String>(),
                "unknown field",
            )),
            None => Ok(()),
        }
    }

    fn instance_id(&self) -> ApiResult<String> {
        let id = self
            .0
            .get("instanceId")
            .and_then(Value::as_str)
            .unwrap_or("");
        validate::id("instanceId", id)?;
        Ok(id.to_owned())
    }

    fn today(&self) -> ApiResult<chrono::NaiveDate> {
        validate::ymd(
            "today",
            self.0.get("today").and_then(Value::as_str).unwrap_or(""),
        )
    }

    fn heat_days(&self) -> ApiResult<u32> {
        self.0
            .get("heatDays")
            .and_then(Value::as_u64)
            .and_then(|n| u32::try_from(n).ok())
            .filter(|n| *n <= emp_store::lifeapps::views::MAX_HEAT_DAYS)
            .ok_or_else(|| ApiError::invalid("heatDays", HEAT_DAYS_MSG))
    }
}

/// The `heatDays` rule (the browser preview answers with the same message).
const HEAT_DAYS_MSG: &str = "must be a whole number of days from 0 to 366";

/// `lifeos_today({ instanceId, today }) → LifeOsToday`: the Tasks counts, Home's to-do list (at most 20) and the
/// Review figures, computed in Rust from the cached app data (1.0; constant-size payload).
#[tauri::command]
pub async fn lifeos_today(
    app: AppHandle,
    req: ViewReq,
) -> ApiResult<emp_store::lifeapps::views::LifeOsToday> {
    req.only(&["instanceId", "today"])?;
    let id = req.instance_id()?;
    let today = req.today()?;
    blocking(move || Ok(session(&app)?.lifeos_today(&id, today)?)).await
}

/// `lifeos_lists({ instanceId }) → LifeOsList[]`: one summary per list (progress, next task), in list order.
#[tauri::command]
pub async fn lifeos_lists(
    app: AppHandle,
    req: ViewReq,
) -> ApiResult<Vec<emp_store::lifeapps::views::LifeOsList>> {
    req.only(&["instanceId"])?;
    let id = req.instance_id()?;
    blocking(move || Ok(session(&app)?.lifeos_lists(&id)?)).await
}

/// `habits_view({ instanceId, today, heatDays }) → HabitsView`: today's check-ins, streaks (the definition of the
/// habit's streak columns) and a `heatDays` heatmap per active habit; the payload does not grow with the log.
#[tauri::command]
pub async fn habits_view(
    app: AppHandle,
    req: ViewReq,
) -> ApiResult<emp_store::lifeapps::views::HabitsView> {
    req.only(&["instanceId", "today", "heatDays"])?;
    let id = req.instance_id()?;
    let today = req.today()?;
    let heat_days = req.heat_days()?;
    blocking(move || Ok(session(&app)?.habits_view(&id, today, heat_days)?)).await
}

// ───────────────────────────────────────────────────────────────────────────── upkeep

/// A message to the upkeep worker.
enum Upkeep {
    /// `db:changed` of a database (changed rows, or `None` for "anything").
    Db(String, Option<Vec<String>>),
    /// `page:changed` of a document save.
    Page(String),
    /// `vault:status` (unlock, lock, settings changes).
    Status,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PageChangedMsg {
    id: String,
    #[serde(default)]
    doc_rev: Option<i64>,
}

#[derive(Deserialize)]
struct StatusMsg {
    state: String,
}

/// Writes coalesce until none came for this long before upkeep runs (one command's writes arrive within a few ms)...
const UPKEEP_QUIET: Duration = Duration::from_millis(25);
/// ...but upkeep waits at most this long after the first one.
const UPKEEP_DEBOUNCE: Duration = Duration::from_millis(150);
/// The upkeep worker's thread name (its own writes do not hold the `db:changed` flush).
const UPKEEP_THREAD: &str = "app-upkeep";
/// Counts writes from outside upkeep that hold the `db:changed` flush; a pass releases the hold only when none
/// arrived while it ran (3c perf M3: upkeep's writes go out in the same wave as the edit).
static HOLD_GEN: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
/// Idle wake-up (a new day moves streaks and recurring dates).
const UPKEEP_IDLE: Duration = Duration::from_secs(600);
/// Wait before the first pass of an unlocked session (the vault-open upgrade must not wait for an event; an
/// unencrypted vault can open before this worker listens). One wait, not a poll: while the vault is locked the
/// worker blocks until a message arrives.
const UPKEEP_FIRST: Duration = Duration::from_secs(1);
/// Document saves remembered per pass.
const MAX_PAGES: usize = 256;
/// Money balances are refreshed on unlock at most this often (writes refresh them anyway).
const MONEY_REFRESH: Duration = Duration::from_secs(600);

/// Starts the app upkeep worker. It listens to `db:changed`, `page:changed` and `vault:status` (the store's event
/// sink must not call back into the store, so the listeners only queue work) and, on its own thread: runs the
/// vault-open upgrade as soon as a vault is unlocked (`workspace_open` usually ran it already), keeps Tasks / Habits
/// columns and recurring tasks current ([`Store::lifeapp_react`]), ticks checklist items that follow document saves
/// ([`Store::lifeapp_pages_changed`]) and refreshes Money's account `Balance` / `Cleared balance` columns from the
/// ledger.
pub fn start_upkeep(app: &AppHandle) {
    let (tx, rx) = std::sync::mpsc::channel::<Upkeep>();
    let db_tx = parking_lot::Mutex::new(tx.clone());
    // Database writes reach upkeep as they are queued, before `db:changed` goes out, and hold that event until the
    // pass that reacts to them has written its calculated columns (one wave, not two).
    crate::events::observe_db_changes(move |database_id, row_ids| {
        if std::thread::current().name() != Some(UPKEEP_THREAD) {
            HOLD_GEN.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            crate::events::hold_db_flush();
        }
        let _ = db_tx.lock().send(Upkeep::Db(
            database_id.to_owned(),
            row_ids.map(<[String]>::to_vec),
        ));
    });
    let page_tx = tx.clone();
    app.listen_any(crate::events::PAGE_CHANGED, move |e| {
        if let Ok(m) = serde_json::from_str::<PageChangedMsg>(e.payload())
            && m.doc_rev.is_some()
        {
            let _ = page_tx.send(Upkeep::Page(m.id));
        }
    });
    app.listen_any(crate::events::VAULT_STATUS, move |e| {
        // Lock hygiene: the lifeapps caches of decoded rows go with the session, at once (they touch no store).
        if serde_json::from_str::<StatusMsg>(e.payload()).is_ok_and(|m| m.state != "unlocked") {
            emp_store::repo::lifeapps::drop_caches();
        }
        let _ = tx.send(Upkeep::Status);
    });
    let app = app.clone();
    if let Err(e) = std::thread::Builder::new()
        .name(UPKEEP_THREAD.into())
        .spawn(move || run_upkeep(&app, &rx))
    {
        tracing::warn!(error = %e, "app upkeep worker did not start");
    }
}

fn run_upkeep(app: &AppHandle, rx: &Receiver<Upkeep>) {
    let mut last_day: Option<chrono::NaiveDate> = None;
    let mut money_at: Option<Instant> = None;
    let mut last_pass: Option<Instant> = None;
    loop {
        let mut changes: BTreeMap<String, Option<BTreeSet<String>>> = BTreeMap::new();
        let mut pages: BTreeSet<String> = BTreeSet::new();
        let mut status = false;
        let mut add = |m: Upkeep| match m {
            Upkeep::Db(id, rows) => {
                let e = changes.entry(id).or_insert_with(|| Some(BTreeSet::new()));
                match (e.as_mut(), rows) {
                    (Some(set), Some(rows)) => set.extend(rows),
                    _ => *e = None,
                }
            }
            Upkeep::Page(id) => {
                if pages.len() < MAX_PAGES {
                    pages.insert(id);
                }
            }
            Upkeep::Status => status = true,
        };
        // While no vault is unlocked there is nothing to keep up: block until a message arrives (an unlock sends
        // `vault:status`). Unlocked: wait briefly for the first pass of the session, then for the day to change.
        let unlocked = app
            .state::<AppState>()
            .store_opt()
            .is_some_and(|s| s.is_unlocked());
        let first = if unlocked {
            let wait = if last_day.is_none() {
                UPKEEP_FIRST
            } else {
                UPKEEP_IDLE
            };
            rx.recv_timeout(wait)
        } else {
            rx.recv().map_err(|_| RecvTimeoutError::Disconnected)
        };
        match first {
            Ok(m) => {
                add(m);
                let until = Instant::now() + UPKEEP_DEBOUNCE;
                // After a quiet spell, one edit's writes are gathered once they stop; during a stream of writes
                // (an import, a bulk paste) passes stay at least UPKEEP_DEBOUNCE apart.
                let quiet = if last_pass.is_none_or(|t| t.elapsed() >= UPKEEP_DEBOUNCE) {
                    UPKEEP_QUIET
                } else {
                    UPKEEP_DEBOUNCE
                };
                while let Some(left) = until.checked_duration_since(Instant::now()) {
                    match rx.recv_timeout(left.min(quiet)) {
                        Ok(m) => add(m),
                        Err(RecvTimeoutError::Timeout) => break,
                        Err(RecvTimeoutError::Disconnected) => return,
                    }
                }
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return,
        }
        let held = HOLD_GEN.load(std::sync::atomic::Ordering::SeqCst);
        let release = || {
            if HOLD_GEN.load(std::sync::atomic::Ordering::SeqCst) == held {
                crate::events::release_db_flush();
            }
        };
        let state = app.state::<AppState>();
        let Some(store) = state.store_opt() else {
            release();
            continue;
        };
        if !store.is_unlocked() {
            release();
            // Also dropped by the `vault:status` listener; again here in case a view refilled them meanwhile.
            emp_store::repo::lifeapps::drop_caches();
            last_day = None;
            money_at = None;
            continue;
        }
        ensure_packs(&store);
        if status || last_day.is_none() {
            // The first pass of a session (the vault-open upgrade, which reads every app's databases) and an
            // unlock's refresh of Money's balances (a cold ledger build) run after the first screen has loaded, not
            // while it loads (3c perf P2-9).
            store.wait_background_go(crate::state::POST_UNLOCK_DEFER_MAX);
        }
        last_pass = Some(Instant::now());
        let result = crate::jobs::catch_panics(|| {
            upkeep_pass(&store, &changes, status, &mut last_day, &mut money_at);
            if !pages.is_empty() {
                let ids: Vec<String> = pages.iter().cloned().collect();
                if let Err(e) = store.lifeapp_pages_changed(&ids) {
                    tracing::warn!(code = e.code(), "app upkeep failed");
                }
            }
        });
        if result.is_err() {
            tracing::warn!("app upkeep panicked");
        }
        // Writes that arrived while this pass ran keep the hold: the next pass (at once) reacts to them first.
        release();
    }
}

fn upkeep_pass(
    store: &Store,
    changes: &BTreeMap<String, Option<BTreeSet<String>>>,
    status: bool,
    last_day: &mut Option<chrono::NaiveDate>,
    money_at: &mut Option<Instant>,
) {
    let today = super::finance::local_today(store);
    let new_day = last_day.is_some_and(|d| d != today);
    if status || last_day.is_none() {
        upgrade(store);
    }
    if new_day && let Err(e) = store.lifeapp_upkeep_all() {
        tracing::warn!(code = e.code(), "app upkeep failed");
    }
    // A lot turns long-term on the day its year is up, with no write to any input (r5-fin-lotsterm).
    if new_day || last_day.is_none() {
        super::portfolio::refresh_lot_terms(store);
    }
    *last_day = Some(today);
    let refresh_money =
        new_day || (status && money_at.is_none_or(|t| t.elapsed() >= MONEY_REFRESH));
    let mut money: BTreeSet<String> = BTreeSet::new();
    if !changes.is_empty() {
        let list: Vec<(String, Option<Vec<String>>)> = changes
            .iter()
            .map(|(d, r)| (d.clone(), r.as_ref().map(|s| s.iter().cloned().collect())))
            .collect();
        match store.lifeapp_react(&list) {
            Ok(touched) => {
                // Portfolio's Lots database follows an account's "Basis method" and a tune-up's method (r3-fin-basis).
                super::portfolio::follow_lots(store, &touched, changes);
                money.extend(
                    touched
                        .into_iter()
                        .filter(|(_, app)| app == "money-hq")
                        .map(|(id, _)| id),
                );
            }
            Err(e) => tracing::warn!(code = e.code(), "app upkeep failed"),
        }
    }
    if refresh_money && let Ok(ws) = store.workspace_list() {
        for w in ws {
            if let Ok(Some(id)) = store.lifeapp_installed(&w.id, "money-hq") {
                money.insert(id);
            }
        }
        *money_at = Some(Instant::now());
    }
    for id in money {
        if let Err(e) = money_columns(store, &id) {
            tracing::warn!(code = e.code.as_str(), "money columns not refreshed");
        }
    }
}

fn money_cell(d: emp_finance::Decimal, currency: &str) -> CellValue {
    let d = d.round_dp(2);
    CellValue::Computed {
        v: ComputedValue {
            kind: ComputedKind::Money,
            value: json!(d.normalize().to_string()),
            display: emp_store::lifeapps::metrics::format_money(
                emp_finance::money::to_f64(d),
                currency,
            ),
        },
    }
}

/// Money's calculated columns, from the ledger (the same definitions as the Money hub's figures): account balances,
/// budget lines and the next date of recurring items.
fn money_columns(store: &Store, instance_id: &str) -> ApiResult<()> {
    let l = super::finance::Ledger::load(store, instance_id)?;
    let today = super::finance::local_today(store);
    money_balances(store, &l, today)?;
    budget_lines(store, instance_id, &l)?;
    recurring_next(store, &l, today)?;
    Ok(())
}

/// `Balance` (opening balance plus every counted transaction up to today, the ledger's one definition) and
/// `Cleared balance` (the same over cleared and reconciled transactions) of every account.
fn money_balances(
    store: &Store,
    l: &super::finance::Ledger,
    today: chrono::NaiveDate,
) -> ApiResult<()> {
    let Some(acc) = l.dbs.get("accounts") else {
        return Ok(());
    };
    let bal = acc
        .col_id("acct.balance", &[])
        .or_else(|| acc.keyed_id("balance", &["Balance"]));
    let clr = acc
        .col_id("acct.cleared", &[])
        .or_else(|| acc.keyed_id("cleared", &["Cleared balance"]));
    if bal.is_none() && clr.is_none() {
        return Ok(());
    }
    let mut cleared: HashSet<&str> = HashSet::new();
    if let Some(t) = l.dbs.get("transactions") {
        let col = t.col("txn.cleared", &["Cleared"]);
        for r in &t.rows {
            if let Some(name) = t.option_name(r, col) {
                let n = super::finance::norm(&name);
                if n == "cleared" || n == "reconciled" {
                    cleared.insert(r.id.as_str());
                }
            }
        }
    }
    let mut updates = Vec::new();
    for a in &l.accounts {
        let cur = a.currency.code();
        if let Some(p) = &bal {
            updates.push((
                a.id.clone(),
                p.clone(),
                money_cell(l.balance(a, today), cur),
            ));
        }
        if let Some(p) = &clr {
            let sum: emp_finance::Decimal = l
                .txns
                .iter()
                .filter(|t| t.account_id == a.id && t.counts() && t.date <= today)
                .filter(|t| a.opening_date.is_none_or(|od| t.date >= od))
                .filter(|t| cleared.contains(t.id.as_str()))
                .map(|t| t.amount)
                .sum();
            updates.push((
                a.id.clone(),
                p.clone(),
                money_cell(a.opening_balance + sum, cur),
            ));
        }
    }
    store.lifeapp_set_computed(acc.id(), updates, None)?;
    Ok(())
}

/// `Activity` (the month's net spending in the category, negative = spent) and `Available` (what is left at month
/// end, rollover included) of every budget line, from `emp-finance`'s budget engine.
fn budget_lines(store: &Store, instance_id: &str, l: &super::finance::Ledger) -> ApiResult<()> {
    use emp_finance::budget::{BudgetInput, compute};
    use emp_finance::period::YearMonth;
    let Some(b) = l.dbs.get("budgets") else {
        return Ok(());
    };
    let act = b
        .col_id("budget.activity", &[])
        .or_else(|| b.keyed_id("activity", &["Activity"]));
    let avail = b
        .col_id("budget.available", &[])
        .or_else(|| b.keyed_id("available", &["Available"]));
    if act.is_none() && avail.is_none() {
        return Ok(());
    }
    let month_col = b
        .col_id("budget.month", &[])
        .or_else(|| b.keyed_id("month", &["Month"]));
    let cat_col = b
        .col_id("budget.category", &[])
        .or_else(|| b.keyed_id("category", &["Category"]));
    fn get<'a>(r: &'a emp_store::dbmodel::RowDto, c: &Option<String>) -> Option<&'a CellValue> {
        c.as_ref().and_then(|c| r.values.get(c))
    }
    let lines: Vec<(String, YearMonth, String)> = b
        .rows
        .iter()
        .filter_map(|r| {
            let m = super::finance::text(get(r, &month_col))
                .trim()
                .parse::<YearMonth>()
                .ok()?;
            let c = super::finance::rel(get(r, &cat_col))?;
            Some((r.id.clone(), m, c))
        })
        .collect();
    let (Some(first_line), Some(last_line)) = (
        lines.iter().map(|x| x.1).min(),
        lines.iter().map(|x| x.1).max(),
    ) else {
        return Ok(());
    };
    let first_txn = l
        .txns
        .iter()
        .map(|t| YearMonth::of(t.date))
        .min()
        .unwrap_or(first_line);
    let from = first_txn.min(first_line).max(last_line.plus_months(-120));
    let cfg = super::finance::budget_config(store, instance_id);
    let input = BudgetInput {
        config: &cfg,
        categories: &l.categories,
        txns: &l.txns,
        assignments: &l.assignments,
    };
    let months = compute(&input, from, last_line).map_err(super::finance::fin_err)?;
    let mut updates = Vec::new();
    for (row, m, cat) in &lines {
        let Some(c) = months
            .iter()
            .find(|x| x.month == *m)
            .and_then(|x| x.categories.iter().find(|c| &c.category_id == cat))
        else {
            continue;
        };
        if let Some(p) = &act {
            updates.push((row.clone(), p.clone(), money_cell(c.activity, &l.currency)));
        }
        if let Some(p) = &avail {
            updates.push((row.clone(), p.clone(), money_cell(c.available, &l.currency)));
        }
    }
    store.lifeapp_set_computed(b.id(), updates, None)?;
    Ok(())
}

/// `Next date` of every recurring item with a schedule: its first occurrence from today on.
fn recurring_next(
    store: &Store,
    l: &super::finance::Ledger,
    today: chrono::NaiveDate,
) -> ApiResult<()> {
    use emp_store::life::recurrence::{Rule, next_after};
    let Some(r) = l.dbs.get("recurring") else {
        return Ok(());
    };
    let Some(next_col) = r
        .col_id("rec.next", &[])
        .or_else(|| r.keyed_id("next", &["Next date"]))
    else {
        return Ok(());
    };
    let Some(sched) = r.col_id("rec.schedule", &["Schedule"]) else {
        return Ok(());
    };
    let Some(before) = (today - chrono::Duration::days(1)).and_hms_opt(23, 59, 59) else {
        return Ok(());
    };
    let mut updates = Vec::new();
    for row in &r.rows {
        let Some(CellValue::Recurrence { v: Some(rv) }) = row.values.get(&sched) else {
            continue;
        };
        let Ok(rule) = Rule::parse(&rv.rrule, &rv.dtstart, rv.tz.as_deref()) else {
            continue;
        };
        let Some(next) = next_after(&rule, before, emp_store::dbmodel::RecurrenceMode::Schedule)
        else {
            continue;
        };
        let day = next.date().format("%Y-%m-%d").to_string();
        updates.push((
            row.id.clone(),
            next_col.clone(),
            CellValue::Computed {
                v: ComputedValue {
                    kind: ComputedKind::Date,
                    value: json!(day),
                    display: day,
                },
            },
        ));
    }
    store.lifeapp_set_computed(r.id(), updates, None)?;
    Ok(())
}

// ───────────────────────────────────────────────────────────────────────────── Investments metrics

/// Investments' value-based metrics (`port.*`), from the very valuation `portfolio_summary` gives the hub: the
/// market router's cached quotes where there are some (read only, nothing is fetched here), cost basis otherwise.
/// The built-ins in `emp-store` read the Securities database's "Last price" column, which only sample data fills
/// and the hub ignores, so offline they judged a sample book at made-up prices and online they never saw a live
/// quote. With these, an insight ("One position is 56%", "Max drift is 18.7 percentage points") says what the hub
/// shows. Called by the desktop app's metric provider (`finance.rs`, `FinanceMetrics`); empty for an empty book
/// (the built-ins then report no value either).
pub fn portfolio_metric_overrides(
    store: &Store,
    instance_id: &str,
    router: Option<&emp_integrations::market::MarketRouter>,
) -> ApiResult<BTreeMap<String, MetricValue>> {
    use emp_finance::Decimal;
    use emp_finance::money::{from_f64, to_f64};
    use emp_finance::portfolio::TaxTreatment;
    use emp_finance::portfolio::holdings::PriceQuote;
    use emp_store::lifeapps::metrics::{MathLine, format_money, format_pct};
    use std::collections::HashMap;

    let data = super::portfolio::PortfolioData::load(store, instance_id)?;
    let book = data.book();
    let today = super::finance::local_today(store);
    let mut prices: HashMap<String, PriceQuote> = HashMap::new();
    if let Some(r) = router {
        let held = super::portfolio::PortfolioData::held(&book);
        for k in held.into_keys().take(super::portfolio::MAX_SYMBOLS) {
            if let Some((q, _)) = r.cached_quote(&k)
                && q.is_sane()
                && let Some(as_of) =
                    chrono::DateTime::from_timestamp_millis(q.as_of).map(|t| t.date_naive())
            {
                let prev_close = q
                    .prev_close
                    .filter(|x| x.is_finite() && *x > 0.0)
                    .map(from_f64);
                prices.insert(
                    q.symbol.clone(),
                    PriceQuote {
                        price: from_f64(q.price),
                        prev_close,
                        as_of,
                    },
                );
            }
        }
    }
    let as_of = store.now();
    let s = serde_json::to_value(super::portfolio::summarize(
        &data, &book, &prices, today, as_of,
    ))
    .unwrap_or(Value::Null);
    let holdings = s["holdings"].as_array().cloned().unwrap_or_default();
    let mut out = BTreeMap::new();
    if holdings.is_empty() {
        return Ok(out);
    }
    let cur = data.currency.clone();
    let amount = |v: &Value| -> f64 {
        v["amount"]
            .as_str()
            .and_then(|a| a.parse::<f64>().ok())
            .unwrap_or(0.0)
    };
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
    let name = |h: &Value| h["name"].as_str().unwrap_or("").to_owned();
    let total = amount(&s["totalValue"]);
    let cash = amount(&s["cash"]);

    // Value, position count, today's move, unrealised gain, dividends, fees and returns: the summary's own figures.
    let mut value_math: Vec<MathLine> = holdings
        .iter()
        .map(|h| {
            let how = if h["price"].is_number() {
                "quantity × last price"
            } else {
                "at cost (no price yet)"
            };
            line(&name(h), fm(amount(&h["value"])), Some(how))
        })
        .collect();
    if cash.abs() > 0.0 {
        value_math.push(line("Cash", fm(cash), Some("Investment accounts")));
    }
    out.insert("port.total_value".into(), num(total, fm(total), value_math));
    out.insert(
        "port.position_count".into(),
        MetricValue {
            value: json!(holdings.len()),
            display: holdings.len().to_string(),
            math: vec![line(
                "Positions",
                holdings.len().to_string(),
                Some("Holdings"),
            )],
            as_of,
        },
    );
    for (id, key, label) in [
        ("port.day_change", "dayChange", "Today’s change"),
        ("port.div_ttm", "divTtm", "Dividends, last 12 months"),
        ("port.div_fwd_12m", "divFwd12m", "Dividends, next 12 months"),
        ("port.fees_per_year", "feesPerYear", "Fund fees a year"),
    ] {
        let x = amount(&s[key]);
        out.insert(
            id.into(),
            num(x, fm(x), vec![line(label, fm(x), Some("Holdings"))]),
        );
    }
    let cost = amount(&s["totalCost"]);
    let gain = amount(&s["unrealized"]);
    out.insert(
        "port.unrealized".into(),
        num(
            gain,
            fm(gain),
            vec![
                line("Holdings value", fm(total - cash), None),
                line("Cost basis", fm(cost), Some("Lots")),
            ],
        ),
    );
    for (id, key) in [("port.xirr_ytd", "xirrYtd"), ("port.xirr_all", "xirrAll")] {
        let v = match s[key].as_f64() {
            Some(x) => num(
                x,
                format_pct(x),
                vec![line(
                    "Money-weighted return",
                    format_pct(x),
                    Some("Investment transactions"),
                )],
            ),
            None => none(vec![line(
                "Money-weighted return",
                "Not enough history yet".into(),
                None,
            )]),
        };
        out.insert(id.into(), v);
    }

    // Concentration: the largest holding's share of everything (cash included), as the hub's weights.
    if let Some(h) = holdings.iter().max_by(|a, b| {
        a["weight"]
            .as_f64()
            .unwrap_or(0.0)
            .total_cmp(&b["weight"].as_f64().unwrap_or(0.0))
    }) {
        let w = h["weight"].as_f64().unwrap_or(0.0);
        out.insert(
            "port.max_position_pct".into(),
            num(
                w,
                format_pct(w),
                vec![line(&name(h), format_pct(w), Some("Holdings"))],
            ),
        );
    }

    // Allocation: drift in percentage points (rounded as the hub shows it), classes outside their band, cash share.
    let alloc = s["allocation"].as_array().cloned().unwrap_or_default();
    let alloc_math: Vec<MathLine> = alloc
        .iter()
        .map(|a| {
            let (c, t, d) = (
                a["current"].as_f64().unwrap_or(0.0),
                a["target"].as_f64().unwrap_or(0.0),
                a["drift"].as_f64().unwrap_or(0.0),
            );
            line(
                a["assetClass"].as_str().unwrap_or(""),
                format!("{c:.1}% vs {t:.1}% target ({d:+.1} pp)"),
                Some("Target allocation"),
            )
        })
        .collect();
    let drift = (s["maxDrift"].as_f64().unwrap_or(0.0) * 10.0).round() / 10.0;
    out.insert(
        "port.max_drift".into(),
        num(drift, format!("{drift:.1} pp"), alloc_math.clone()),
    );
    let outside = alloc
        .iter()
        .filter(|a| a["status"].as_str() == Some("outside_band"))
        .count();
    out.insert(
        "port.out_of_band_count".into(),
        MetricValue {
            value: json!(outside),
            display: outside.to_string(),
            math: alloc_math,
            as_of,
        },
    );
    let cash_pct = alloc
        .iter()
        .find(|a| {
            a["assetClass"]
                .as_str()
                .is_some_and(|c| c.eq_ignore_ascii_case("cash"))
        })
        .and_then(|a| a["current"].as_f64())
        .unwrap_or(0.0)
        / 100.0;
    out.insert(
        "port.cash_pct".into(),
        num(
            cash_pct,
            format_pct(cash_pct),
            vec![line("Cash ÷ total", format_pct(cash_pct), Some("Holdings"))],
        ),
    );

    // Price age: the oldest quote used; no quote at all → no value (the hub says "No prices yet").
    let oldest = prices.values().map(|p| p.as_of).min();
    out.insert(
        "port.price_age_days".into(),
        match oldest {
            Some(d) => {
                let days = (today - d).num_days().max(0);
                num(
                    days as f64,
                    format!("{days} days"),
                    vec![line(
                        "Oldest price",
                        d.format("%Y-%m-%d").to_string(),
                        Some("Market data"),
                    )],
                )
            }
            None => none(vec![line(
                "Prices",
                "None yet: holdings are valued at cost".into(),
                None,
            )]),
        },
    );

    // Losses to harvest: priced lots in taxable accounts below their cost (an unpriced lot is at cost: no loss).
    let mut losses = Decimal::ZERO;
    for l in &book.lots {
        let taxable = data
            .treatment
            .get(&l.account_id)
            .copied()
            .unwrap_or_default()
            == TaxTreatment::Taxable;
        if let (true, Some(p)) = (taxable, prices.get(&l.security)) {
            let gain = l.qty * p.price - l.basis;
            if gain < Decimal::ZERO {
                losses += gain;
            }
        }
    }
    let losses = to_f64(losses);
    out.insert(
        "port.taxable_losses".into(),
        num(
            losses,
            fm(losses),
            vec![line(
                "Unrealised losses in taxable accounts",
                fm(losses),
                Some("Lots"),
            )],
        ),
    );
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Investments' insights judge the book as the hub does: offline (no quotes), sample "Last price" values are
    /// ignored and everything is at cost, so concentration and drift match `portfolio_summary` to the digit, the
    /// drift reads as a rounded number and no loss or price age is invented.
    #[test]
    fn investments_metrics_follow_the_hub_valuation() {
        let (_dir, store) = super::super::finance::test_support::temp_store();
        super::super::finance::register_metric_provider(&store);
        let ws = store.workspace_list().unwrap().remove(0).id;
        let req: emp_store::LifeappInstall = serde_json::from_value(json!({
            "appId": "portfolio", "answers": {}, "mode": "quick", "disabledKeys": [], "workspaceId": ws, "sampleData": true
        }))
        .unwrap();
        let inst = store
            .lifeapp_install(&req, &emp_store::NoProgress)
            .unwrap()
            .instance_id;
        let data = super::super::portfolio::PortfolioData::load(&store, &inst).unwrap();
        let book = data.book();
        let today = super::super::finance::local_today(&store);
        let summary = serde_json::to_value(super::super::portfolio::summarize(
            &data,
            &book,
            &std::collections::HashMap::new(),
            today,
            0,
        ))
        .unwrap();
        let top = summary["holdings"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|h| h["weight"].as_f64())
            .fold(0.0f64, f64::max);
        assert!(top > 0.0);
        let o = portfolio_metric_overrides(&store, &inst, None).unwrap();
        let v = |k: &str| o[k].value.as_f64();
        assert!((v("port.max_position_pct").unwrap() - top).abs() < 1e-9);
        let drift = summary["maxDrift"].as_f64().unwrap();
        assert!((v("port.max_drift").unwrap() - (drift * 10.0).round() / 10.0).abs() < 1e-9);
        assert_eq!(v("port.taxable_losses"), Some(0.0));
        assert_eq!(v("port.unrealized"), Some(0.0));
        assert!(o["port.price_age_days"].value.is_null());
        // Through the provider, the insights say the same.
        let ins = store.lifeapp_insights(Some(&inst)).unwrap();
        let pct = format!("{:.1}%", top * 100.0);
        if let Some(c) = ins.iter().find(|i| i.rule_id == "concentration-10") {
            assert!(c.title.contains(&pct), "{} vs {pct}", c.title);
        }
        if let Some(d) = ins.iter().find(|i| i.rule_id == "drift-band") {
            assert!(
                d.body.contains(&format!(
                    "Max drift is {} percentage points",
                    (drift * 10.0).round() / 10.0
                )),
                "{}",
                d.body
            );
        }
        assert!(
            !ins.iter()
                .any(|i| i.rule_id == "harvest-review" || i.rule_id == "stale-prices")
        );
    }

    /// r5-apps-currency (review D1): Money set up in pounds reads in pounds everywhere the desktop shows its figures —
    /// Overview, Home's glance and the headline metrics — and a tune-up to euros moves all of them, with no relabelling
    /// of amounts kept in another currency.
    #[test]
    fn money_figures_follow_the_currency_you_chose() {
        use super::super::finance;
        use emp_finance::period::YearMonth;
        let (_dir, store) = finance::test_support::temp_store();
        finance::register_metric_provider(&store);
        let ws = store.workspace_list().unwrap().remove(0).id;
        let cur =
            |code: &str, fmt: &str| json!({"code": code, "numberFormat": fmt, "monthStartDay": 1});
        let req: emp_store::LifeappInstall = serde_json::from_value(json!({
            "appId": "money-hq", "answers": {"currency": cur("GBP", "en-GB")}, "mode": "quick",
            "disabledKeys": [], "workspaceId": ws, "sampleData": true
        }))
        .unwrap();
        let inst = store
            .lifeapp_install(&req, &emp_store::NoProgress)
            .unwrap()
            .instance_id;
        let check = |code: &str, sign: char| {
            let today = finance::local_today(&store);
            let o = serde_json::to_value(
                finance::overview(&store, &inst, YearMonth::of(today), None).unwrap(),
            )
            .unwrap();
            for k in ["netWorth", "assets", "liabilities", "netWorthDelta30d"] {
                assert_eq!(o[k]["currency"], json!(code), "Overview {k}: {}", o[k]);
            }
            let g = serde_json::to_value(finance::glance(&store, &inst, true).unwrap()).unwrap();
            assert_eq!(g["currency"], json!(code), "Home glance: {g}");
            let m = finance::money_metric_overrides(&store, &inst, None).unwrap();
            let math: Vec<String> = m
                .values()
                .flat_map(|v| v.math.iter().map(|l| l.value.clone()))
                .collect();
            assert!(
                math.iter().any(|v| v.contains(sign)),
                "no figure in {sign}: {math:?}"
            );
            assert!(
                math.iter()
                    .all(|v| !v.contains('$') && (sign == '£' || !v.contains('£'))),
                "a figure in another currency: {math:?}"
            );
        };
        check("GBP", '£');
        let mut a = store.lifeapp_raw_answers(&inst).unwrap();
        a.insert("currency".into(), cur("EUR", "de-DE"));
        store
            .lifeapp_tuneup_apply(&inst, &a, &[], &emp_store::NoProgress)
            .unwrap();
        check("EUR", '€');
    }

    /// r5-apps-currency: Investments values its holdings in the workspace's base currency. Money in another currency
    /// leaves them out of its figures (no exchange rates are kept) instead of adding dollars to pounds; back in the
    /// base currency it counts them again.
    #[test]
    fn money_counts_investments_only_in_their_currency() {
        use super::super::finance;
        let (_dir, store) = finance::test_support::temp_store();
        let ws = store.workspace_list().unwrap().remove(0).id;
        let cur =
            |code: &str, fmt: &str| json!({"code": code, "numberFormat": fmt, "monthStartDay": 1});
        let install = |app: &str, answers: serde_json::Value| {
            let req: emp_store::LifeappInstall = serde_json::from_value(json!({
                "appId": app, "answers": answers, "mode": "quick", "disabledKeys": [], "workspaceId": ws,
                "sampleData": true
            }))
            .unwrap();
            store
                .lifeapp_install(&req, &emp_store::NoProgress)
                .unwrap()
                .instance_id
        };
        let money = install("money-hq", json!({"currency": cur("GBP", "en-GB")}));
        install("portfolio", json!({}));
        let today = finance::local_today(&store);
        let counted = || {
            finance::portfolio_marks_cached(&store, None, &money, today, None)
                .unwrap()
                .is_some()
        };
        assert!(!counted(), "dollar holdings counted in a pound net worth");
        let mut a = store.lifeapp_raw_answers(&money).unwrap();
        a.insert("currency".into(), cur("USD", "en-US"));
        store
            .lifeapp_tuneup_apply(&money, &a, &[], &emp_store::NoProgress)
            .unwrap();
        assert!(counted(), "Money in the base currency left Investments out");
    }

    #[test]
    fn ids_are_restricted() {
        assert!(app_id("id", "money-hq").is_ok());
        assert!(app_id("id", "tax.estimate_v2").is_ok());
        assert!(app_id("id", "Money HQ").is_err());
        assert!(app_id("id", "").is_err());
    }

    #[test]
    fn answers_are_bounded_and_finite() {
        let ok = json!({ "income": 5000, "goals": ["ef", "debt"] });
        assert!(answers("a", ok.as_object().unwrap()).is_ok());
        let big = json!({ "x": "y".repeat(MAX_ANSWERS_BYTES) });
        assert!(answers("a", big.as_object().unwrap()).is_err());
    }

    #[test]
    fn install_request_shape() {
        let r: Result<InstallReq, _> = serde_json::from_value(json!({
            "appId": "money-hq", "answers": {}, "mode": "quick", "disabledKeys": [],
            "workspaceId": "w", "sampleData": true, "onEvent": "__CHANNEL__:3"
        }));
        assert!(r.is_ok());
        let bad: Result<InstallReq, _> = serde_json::from_value(json!({
            "appId": "money-hq", "mode": "quick", "workspaceId": "w", "onEvent": "__CHANNEL__:3", "extra": 1
        }));
        assert!(bad.is_err());
        let under: InstallReq = serde_json::from_value(json!({
            "appId": "habits", "mode": "quick", "workspaceId": "w", "parentId": "p", "onEvent": "__CHANNEL__:3"
        }))
        .unwrap();
        assert_eq!(under.parent_id.as_deref(), Some("p"));
    }

    #[test]
    fn event_and_workbook_request_shapes() {
        let e: EventReq =
            serde_json::from_value(json!({ "event": "ips.signed", "data": { "n": 1 } })).unwrap();
        assert_eq!(e.event, "ips.signed");
        assert!(serde_json::from_value::<EventReq>(json!({ "event": "x", "extra": 1 })).is_err());
        let w: AddWorkbookReq =
            serde_json::from_value(json!({ "instanceId": "i", "intent": "loan" })).unwrap();
        assert_eq!(w.intent, "loan");
    }

    fn view(v: Value) -> ViewReq {
        serde_json::from_value(v).unwrap()
    }

    fn field(r: ApiResult<impl std::fmt::Debug>) -> (String, Option<String>, String) {
        let e = r.unwrap_err();
        let j = serde_json::to_value(&e).unwrap();
        (
            j["code"].as_str().unwrap_or_default().to_owned(),
            j["details"]["field"].as_str().map(str::to_owned),
            j["message"].as_str().unwrap_or_default().to_owned(),
        )
    }

    #[test]
    fn view_requests_answer_invalid_with_their_field() {
        let ok = view(json!({ "instanceId": "abc-1", "today": "2026-11-30", "heatDays": 144 }));
        assert!(ok.only(&["instanceId", "today", "heatDays"]).is_ok());
        assert_eq!(ok.instance_id().unwrap(), "abc-1");
        assert_eq!(ok.heat_days().unwrap(), 144);
        // A day that does not exist, a missing day, a bad heatmap length, an unknown field: INVALID + field.
        let bad = view(json!({ "instanceId": "abc-1", "today": "2026-02-30" }));
        assert_eq!(
            field(bad.today()),
            (
                "INVALID".into(),
                Some("today".into()),
                "must be a date (YYYY-MM-DD)".into()
            )
        );
        assert_eq!(
            field(view(json!({ "instanceId": "abc-1" })).today())
                .1
                .as_deref(),
            Some("today")
        );
        for n in [json!(-1), json!(1.5), json!(367), json!("7")] {
            let (code, f, msg) = field(view(json!({ "heatDays": n })).heat_days());
            assert_eq!(
                (code.as_str(), f.as_deref(), msg.as_str()),
                ("INVALID", Some("heatDays"), HEAT_DAYS_MSG)
            );
        }
        let extra = view(json!({ "instanceId": "abc-1", "extra": 1 }));
        assert_eq!(
            field(extra.only(&["instanceId"])).1.as_deref(),
            Some("extra")
        );
        assert_eq!(
            field(view(json!({ "instanceId": 5 })).instance_id())
                .1
                .as_deref(),
            Some("instanceId")
        );
    }

    #[test]
    fn lock_status_is_read_from_vault_status() {
        let m: StatusMsg =
            serde_json::from_str(r#"{"state":"locked","encrypted":true,"failedAttempts":0}"#)
                .unwrap();
        assert_eq!(m.state, "locked");
    }
}
