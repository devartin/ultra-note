//! Events from Rust to the webview (SPEC §11.4).
//!
//! Every event goes to the `main` window only. [`Events`] is the emitter used by commands and background tasks;
//! [`StoreEventSink`] forwards [`emp_store::StoreEvent`]s.

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::autolock::LockReason;
use crate::grants::FileGrant;

/// `vault:will-lock`.
pub const VAULT_WILL_LOCK: &str = "vault:will-lock";
/// `vault:locked`.
pub const VAULT_LOCKED: &str = "vault:locked";
/// `vault:status`.
pub const VAULT_STATUS: &str = "vault:status";
/// `vault:autolock-soon`.
pub const VAULT_AUTOLOCK_SOON: &str = "vault:autolock-soon";
/// `tree:changed`.
pub const TREE_CHANGED: &str = "tree:changed";
/// `page:changed`.
pub const PAGE_CHANGED: &str = "page:changed";
/// `db:changed`.
pub const DB_CHANGED: &str = "db:changed";
/// `sheet:changed`.
pub const SHEET_CHANGED: &str = "sheet:changed";
/// `search:ready`.
pub const SEARCH_READY: &str = "search:ready";
/// `file:dropped`.
pub const FILE_DROPPED: &str = "file:dropped";
/// `open-external:confirm`.
pub const OPEN_EXTERNAL_CONFIRM: &str = "open-external:confirm";
/// `reminder:due`.
pub const REMINDER_DUE: &str = "reminder:due";
/// `insight:new`.
pub const INSIGHT_NEW: &str = "insight:new";
/// `sync:status`.
pub const SYNC_STATUS: &str = "sync:status";
/// `net:activity`.
pub const NET_ACTIVITY: &str = "net:activity";
/// `market:alert`.
pub const MARKET_ALERT: &str = "market:alert";
/// `update:available`.
pub const UPDATE_AVAILABLE: &str = "update:available";
/// `integrity:warning`.
pub const INTEGRITY_WARNING: &str = "integrity:warning";
/// `menu:command`: an item of the Mac's menu bar; the page runs the palette command `id`.
pub const MENU_COMMAND: &str = "menu:command";
/// `app:will-quit`: the app is about to end; the page sends its last saves and answers with `app_flushed`.
pub const APP_WILL_QUIT: &str = "app:will-quit";
/// `clipboard:cleared`.
pub const CLIPBOARD_CLEARED: &str = "clipboard:cleared";

/// `phone:open-backup`: a backup was opened from AirDrop or Files (a `FileGrant` for `backup_restore`). Phone only.
pub const PHONE_OPEN_BACKUP: &str = "phone:open-backup";
/// `phone:keyboard`: the keyboard is about to cover this much of the app, `0` when it goes away. Phone only.
pub const PHONE_KEYBOARD: &str = "phone:keyboard";

/// The label of the only window in v1.
pub const MAIN_WINDOW: &str = "main";

/// `phone:keyboard` payload.
#[derive(Clone, Copy, Debug, Serialize)]
pub struct KeyboardPayload {
    /// Points from the bottom of the app.
    pub height: f64,
}

/// `vault:will-lock` / `vault:locked` payload.
#[derive(Clone, Copy, Debug, Serialize)]
pub struct LockPayload {
    /// Why.
    pub reason: LockReason,
}

/// `vault:autolock-soon` payload.
#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutolockSoon {
    /// Seconds until the idle lock.
    pub seconds_left: u64,
}

/// `tree:changed` payload.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TreeChanged {
    /// Workspace.
    pub workspace_id: String,
    /// Created or changed pages.
    pub upserted: Vec<emp_store::model::PageMeta>,
    /// Removed page ids.
    pub removed: Vec<String>,
}

/// `page:changed` payload.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PageChanged {
    /// Page id.
    pub id: String,
    /// New meta revision.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub meta_rev: Option<i64>,
    /// New document revision.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub doc_rev: Option<i64>,
    /// Set when the app made this document rev on the person's behalf by ticking one to-do (Getting Started).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub by_app: Option<PageChangedByApp>,
}

/// `page:changed.byApp`: the app ticked the to-do `ticked_block_id` of the document at `base_rev`, which made
/// `docRev`. An editor at `base_rev` ticks the same to-do in its own copy (outside undo history) and carries on from
/// `docRev`; a save based on `base_rev` is saved on top of the tick, so typing on the page never meets a conflict.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PageChangedByApp {
    /// The document rev the tick was made on.
    pub base_rev: i64,
    /// Block id of the to-do the app ticked.
    pub ticked_block_id: String,
}

/// `search:ready` payload.
#[derive(Clone, Copy, Debug, Serialize)]
pub struct SearchReady {
    /// Indexed documents.
    pub docs: usize,
}

/// `integrity:warning` payload.
#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IntegrityWarning {
    /// Damaged records.
    pub damaged: usize,
    /// Manifest root / MAC mismatch.
    pub mset_mismatch: bool,
}

/// `file:dropped` payload.
#[derive(Clone, Debug, Serialize)]
pub struct FileDropped {
    /// One read grant per dropped file.
    pub grants: Vec<FileGrant>,
    /// Drop position (logical px).
    pub x: f64,
    /// Drop position (logical px).
    pub y: f64,
}

/// `open-external:confirm` payload.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenExternalConfirm {
    /// Answer with `open_external_confirm({ requestId, … })`.
    pub request_id: String,
    /// The URL.
    pub url: String,
    /// Host in Unicode.
    pub host: String,
    /// Host in punycode.
    pub punycode: String,
}

/// `reminder:due` payload.
#[derive(Clone, Debug, Serialize)]
pub struct ReminderDue {
    /// Reminder id.
    pub id: String,
    /// Reminder text.
    pub text: String,
}

/// `net:activity` payload.
#[derive(Clone, Debug, Serialize)]
pub struct NetActivity {
    /// Connector id.
    pub connector: String,
    /// Host.
    pub host: String,
}

/// Emits events to the main window.
#[derive(Clone)]
pub struct Events {
    app: AppHandle,
}

impl Events {
    /// An emitter for `app`.
    #[must_use]
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }

    /// The app handle.
    #[must_use]
    pub fn app(&self) -> &AppHandle {
        &self.app
    }

    /// Emits `event` with `payload` to the main window. Failures (window gone) are logged and ignored.
    pub fn emit<P: Serialize + Clone>(&self, event: &str, payload: P) {
        if self.app.get_webview_window(MAIN_WINDOW).is_none() {
            return;
        }
        if let Err(e) = self.app.emit_to(MAIN_WINDOW, event, payload) {
            tracing::debug!(event, error = %e, "emit failed");
        }
    }

    /// `clipboard:cleared {}`.
    pub fn clipboard_cleared(&self) {
        self.emit(CLIPBOARD_CLEARED, serde_json::json!({}));
    }
}

/// `db:changed` events wait this long for more of the same write batch (a write and the relation fan-out it
/// causes, upkeep's calculated columns written right after) before they go out together.
pub const DB_COALESCE_QUIET: std::time::Duration = std::time::Duration::from_millis(16);
/// …but never longer than this after the first one.
pub const DB_COALESCE_MAX: std::time::Duration = std::time::Duration::from_millis(80);

/// While app upkeep reacts to a write (see [`hold_db_flush`]), the batch waits for it, but never longer than this
/// after its first event.
pub const DB_HOLD_MAX: std::time::Duration = std::time::Duration::from_millis(400);

/// A hook that sees every database change as it is queued, on the writing thread and before coalescing (app upkeep
/// listens here, so its calculated-column writes can join the batch of the edit that caused them). It must not call
/// back into the store.
type DbObserver = Box<dyn Fn(&str, Option<&[String]>) + Send + Sync>;
static DB_OBSERVER: std::sync::OnceLock<DbObserver> = std::sync::OnceLock::new();

/// Installs the [`DbObserver`] (once; later calls are ignored).
pub fn observe_db_changes(f: impl Fn(&str, Option<&[String]>) + Send + Sync + 'static) {
    let _ = DB_OBSERVER.set(Box::new(f));
}

/// The flush hold: until when pending `db:changed` events wait for app upkeep (`None`: no hold).
static DB_HOLD: parking_lot::Mutex<Option<std::time::Instant>> = parking_lot::Mutex::new(None);
static DB_HOLD_RELEASED: std::sync::LazyLock<tokio::sync::Notify> =
    std::sync::LazyLock::new(tokio::sync::Notify::new);

/// Holds the `db:changed` flush while app upkeep reacts to a write: its writes then go out in the same wave as the
/// edit (3c perf M3: they came 200-290 ms later as a second wave). A hold ends with [`release_db_flush`] or by
/// itself after [`DB_HOLD_MAX`].
pub fn hold_db_flush() {
    let until = std::time::Instant::now() + DB_HOLD_MAX;
    let mut h = DB_HOLD.lock();
    if h.is_none_or(|t| t < until) {
        *h = Some(until);
    }
}

/// Ends the hold of [`hold_db_flush`]: pending events go out now.
pub fn release_db_flush() {
    *DB_HOLD.lock() = None;
    DB_HOLD_RELEASED.notify_waiters();
}

/// The active hold's end, if any.
fn db_hold() -> Option<std::time::Instant> {
    let mut h = DB_HOLD.lock();
    match *h {
        Some(t) if t > std::time::Instant::now() => Some(t),
        Some(_) => {
            *h = None;
            None
        }
        None => None,
    }
}

/// One database's pending `db:changed`.
#[derive(Clone, Debug, PartialEq)]
struct PendingDb {
    data_rev: i64,
    schema_rev: i64,
    /// `None`: re-query everything.
    row_ids: Option<std::collections::BTreeSet<String>>,
    dependent: bool,
}

/// `db:changed` events of one batch, merged per database in first-seen order (3c perf M3: one Money edit used to
/// send 27 events in 3 waves).
#[derive(Debug, Default)]
pub struct DbBatch {
    order: Vec<String>,
    pending: std::collections::HashMap<String, PendingDb>,
    first: Option<std::time::Instant>,
    last: Option<std::time::Instant>,
}

impl DbBatch {
    /// Adds one event: revisions take the newest, row lists merge (any "everything" wins) and the result is
    /// `dependent` only while every merged event was.
    pub fn add(
        &mut self,
        database_id: String,
        data_rev: i64,
        schema_rev: i64,
        row_ids: Option<Vec<String>>,
        dependent: bool,
        now: std::time::Instant,
    ) {
        self.first.get_or_insert(now);
        self.last = Some(now);
        let rows = row_ids.map(|v| v.into_iter().collect());
        match self.pending.get_mut(&database_id) {
            Some(p) => {
                p.data_rev = p.data_rev.max(data_rev);
                p.schema_rev = p.schema_rev.max(schema_rev);
                p.row_ids = match (p.row_ids.take(), rows) {
                    (Some(mut a), Some(b)) => {
                        a.extend(b);
                        Some(a)
                    }
                    _ => None,
                };
                p.dependent &= dependent;
            }
            None => {
                self.order.push(database_id.clone());
                self.pending.insert(
                    database_id,
                    PendingDb {
                        data_rev,
                        schema_rev,
                        row_ids: rows,
                        dependent,
                    },
                );
            }
        }
    }

    /// When the batch should go out: [`DB_COALESCE_QUIET`] after the last event, at most [`DB_COALESCE_MAX`] after
    /// the first. `None` while empty.
    #[must_use]
    pub fn due(&self) -> Option<std::time::Instant> {
        let (first, last) = (self.first?, self.last?);
        Some((last + DB_COALESCE_QUIET).min(first + DB_COALESCE_MAX))
    }

    /// [`DbBatch::due`] while app upkeep holds the flush until `hold`: not before the hold ends, and never later
    /// than [`DB_HOLD_MAX`] after the first event.
    #[must_use]
    pub fn due_held(&self, hold: Option<std::time::Instant>) -> Option<std::time::Instant> {
        let due = self.due()?;
        Some(match (hold, self.first) {
            (Some(h), Some(first)) => due.max(h.min(first + DB_HOLD_MAX)),
            _ => due,
        })
    }

    /// Takes the merged events (primary changes first, then the dependent ones, each in first-seen order).
    pub fn take(&mut self) -> Vec<crate::commands::db::DbChanged> {
        let order = std::mem::take(&mut self.order);
        let mut pending = std::mem::take(&mut self.pending);
        self.first = None;
        self.last = None;
        let mut out: Vec<crate::commands::db::DbChanged> = order
            .into_iter()
            .filter_map(|id| {
                pending.remove(&id).map(|p| crate::commands::db::DbChanged {
                    database_id: id,
                    data_rev: p.data_rev,
                    schema_rev: p.schema_rev,
                    row_ids: p.row_ids.map(|s| s.into_iter().collect()),
                    dependent: p.dependent,
                })
            })
            .collect();
        out.sort_by_key(|e| e.dependent);
        out
    }
}

/// Forwards store events to the webview.
pub struct StoreEventSink {
    events: Events,
    batch: std::sync::Arc<parking_lot::Mutex<DbBatch>>,
}

impl StoreEventSink {
    /// A sink emitting through `events`.
    #[must_use]
    pub fn new(events: Events) -> Self {
        Self {
            events,
            batch: std::sync::Arc::default(),
        }
    }

    /// Queues a `db:changed`; the first event of a batch starts the flush task.
    fn queue_db(
        &self,
        database_id: String,
        data_rev: i64,
        schema_rev: i64,
        row_ids: Option<Vec<String>>,
        dependent: bool,
    ) {
        if let Some(observe) = DB_OBSERVER.get() {
            observe(&database_id, row_ids.as_deref());
        }
        let start = {
            let mut b = self.batch.lock();
            let was_empty = b.order.is_empty();
            b.add(
                database_id,
                data_rev,
                schema_rev,
                row_ids,
                dependent,
                std::time::Instant::now(),
            );
            was_empty
        };
        if !start {
            return;
        }
        let batch = std::sync::Arc::clone(&self.batch);
        let events = self.events.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                // Subscribe before reading the hold, so a release in between still wakes this task.
                let released = DB_HOLD_RELEASED.notified();
                tokio::pin!(released);
                released.as_mut().enable();
                let due = batch.lock().due_held(db_hold());
                let Some(due) = due else { return };
                let now = std::time::Instant::now();
                if due > now {
                    tokio::select! {
                        () = tokio::time::sleep(due - now) => {}
                        () = &mut released => {}
                    }
                    continue;
                }
                let out = batch.lock().take();
                for e in out {
                    events.emit(DB_CHANGED, e);
                }
                return;
            }
        });
    }
}

impl emp_store::EventSink for StoreEventSink {
    fn emit(&self, event: emp_store::StoreEvent) {
        use emp_store::StoreEvent as E;
        match event {
            E::SearchReady { docs } => self.events.emit(SEARCH_READY, SearchReady { docs }),
            E::IntegrityWarning {
                damaged,
                mset_mismatch,
            } => self.events.emit(
                INTEGRITY_WARNING,
                IntegrityWarning {
                    damaged,
                    mset_mismatch,
                },
            ),
            E::TreeChanged {
                workspace_id,
                upserted,
                removed,
            } => self.events.emit(
                TREE_CHANGED,
                TreeChanged {
                    workspace_id,
                    upserted,
                    removed,
                },
            ),
            E::PageChanged {
                id,
                meta_rev,
                doc_rev,
            } => self.events.emit(
                PAGE_CHANGED,
                PageChanged {
                    id,
                    meta_rev,
                    doc_rev,
                    by_app: None,
                },
            ),
            E::PageTicked {
                id,
                base_rev,
                doc_rev,
                ticked,
            } => self.events.emit(
                PAGE_CHANGED,
                PageChanged {
                    id,
                    meta_rev: None,
                    doc_rev: Some(doc_rev),
                    by_app: Some(PageChangedByApp {
                        base_rev,
                        ticked_block_id: ticked,
                    }),
                },
            ),
            E::DbChanged {
                database_id,
                data_rev,
                schema_rev,
                row_ids,
                dependent,
            } => self.queue_db(database_id, data_rev, schema_rev, row_ids, dependent),
            E::StatusChanged => {
                // The sink must not call back into the store synchronously: re-read the status on the pool.
                let app = self.events.app().clone();
                tauri::async_runtime::spawn_blocking(move || {
                    let state = app.state::<crate::state::AppState>();
                    state.emit_status();
                });
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn payload_shapes() {
        assert_eq!(
            serde_json::to_value(LockPayload {
                reason: LockReason::Idle
            })
            .unwrap(),
            serde_json::json!({ "reason": "idle" })
        );
        assert_eq!(
            serde_json::to_value(AutolockSoon { seconds_left: 42 }).unwrap(),
            serde_json::json!({ "secondsLeft": 42 })
        );
        assert_eq!(
            serde_json::to_value(PageChanged {
                id: "p".into(),
                meta_rev: None,
                doc_rev: Some(3),
                by_app: None,
            })
            .unwrap(),
            serde_json::json!({ "id": "p", "docRev": 3 })
        );
        assert_eq!(
            serde_json::to_value(PageChanged {
                id: "p".into(),
                meta_rev: None,
                doc_rev: Some(4),
                by_app: Some(PageChangedByApp {
                    base_rev: 3,
                    ticked_block_id: "b".into(),
                }),
            })
            .unwrap(),
            serde_json::json!({ "id": "p", "docRev": 4, "byApp": { "baseRev": 3, "tickedBlockId": "b" } })
        );
        assert_eq!(
            serde_json::to_value(IntegrityWarning {
                damaged: 1,
                mset_mismatch: true
            })
            .unwrap(),
            serde_json::json!({ "damaged": 1, "msetMismatch": true })
        );
        let v = serde_json::to_value(OpenExternalConfirm {
            request_id: "r".into(),
            url: "https://a.b/".into(),
            host: "a.b".into(),
            punycode: "a.b".into(),
        })
        .unwrap();
        assert_eq!(v["requestId"], "r");
    }

    #[test]
    fn db_batches_merge_per_database() {
        use std::time::{Duration, Instant};
        let t0 = Instant::now();
        let mut b = DbBatch::default();
        assert!(b.due().is_none());
        // A Money edit: the transactions (one row), then the databases relating to it.
        b.add("txns".into(), 5, 1, Some(vec!["r1".into()]), false, t0);
        b.add("accounts".into(), 3, 1, None, true, t0);
        b.add("budgets".into(), 7, 2, None, true, t0);
        // Upkeep writes calculated columns of one account and one budget line right after.
        let t1 = t0 + Duration::from_millis(5);
        b.add("accounts".into(), 4, 1, Some(vec!["a1".into()]), false, t1);
        b.add("budgets".into(), 8, 2, Some(vec!["b1".into()]), false, t1);
        b.add("txns".into(), 5, 1, None, true, t1);
        b.add("txns".into(), 6, 1, Some(vec!["r2".into()]), false, t1);
        assert_eq!(b.due(), Some(t1 + DB_COALESCE_QUIET));
        let out = b.take();
        assert!(b.due().is_none());
        assert_eq!(out.len(), 3);
        let by: std::collections::HashMap<&str, &crate::commands::db::DbChanged> =
            out.iter().map(|e| (e.database_id.as_str(), e)).collect();
        // A dependent "everything" event merged into a row-limited one widens it to everything.
        assert_eq!(by["txns"].data_rev, 6);
        assert_eq!(by["txns"].row_ids, None);
        assert!(!by["txns"].dependent);
        // Dependent then primary: primary, with the newest revisions (and "everything" from the fan-out).
        assert_eq!(by["accounts"].data_rev, 4);
        assert!(!by["accounts"].dependent);
        assert_eq!(by["accounts"].row_ids, None);
        assert_eq!(by["budgets"].schema_rev, 2);

        // Only dependent events stay dependent; primary changes go first.
        b.add("a".into(), 1, 1, None, true, t0);
        b.add(
            "b".into(),
            1,
            1,
            Some(vec!["x".into(), "y".into()]),
            false,
            t0,
        );
        b.add(
            "b".into(),
            1,
            1,
            Some(vec!["x".into(), "z".into()]),
            false,
            t0,
        );
        let out = b.take();
        assert_eq!(out[0].database_id, "b");
        assert_eq!(
            out[0].row_ids,
            Some(vec!["x".to_owned(), "y".to_owned(), "z".to_owned()])
        );
        assert!(out[1].dependent);

        // A steady stream still goes out within the cap.
        b.add("a".into(), 1, 1, None, false, t0);
        b.add(
            "a".into(),
            2,
            1,
            None,
            false,
            t0 + Duration::from_millis(70),
        );
        assert_eq!(b.due(), Some(t0 + DB_COALESCE_MAX));
        // App upkeep holds the batch: it waits for the hold, but at most DB_HOLD_MAX after the first event.
        assert_eq!(b.due_held(None), b.due());
        let h = t0 + Duration::from_millis(150);
        assert_eq!(b.due_held(Some(h)), Some(h));
        assert_eq!(
            b.due_held(Some(t0 + Duration::from_secs(5))),
            Some(t0 + DB_HOLD_MAX)
        );
        // A hold that ended before the batch was due changes nothing.
        assert_eq!(
            b.due_held(Some(t0 + Duration::from_millis(1))),
            Some(t0 + DB_COALESCE_MAX)
        );
    }

    #[test]
    fn upkeep_holds_expire_on_their_own() {
        release_db_flush();
        assert!(db_hold().is_none());
        hold_db_flush();
        let h = db_hold().unwrap();
        assert!(h > std::time::Instant::now() && h <= std::time::Instant::now() + DB_HOLD_MAX);
        release_db_flush();
        assert!(db_hold().is_none());
    }
}
