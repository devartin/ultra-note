//! Background ticker: auto-lock (SPEC §9.9), reminders (§11.3, fired only while the app runs in v1), the persisted
//! network log (§9.18), daily snapshots and the snapshot on quit (§9.21), the scheduled Google Calendar sync
//! (§17.1) and the automatic monthly net-worth snapshot (§15.5).

use std::sync::LazyLock;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager};

use crate::events::{self, ReminderDue};
use crate::state::AppState;

/// The longest the ticker sleeps while a vault is unlocked (the reminder scheduler's own cap: it catches clock changes
/// and reminders written by paths that do not wake the ticker).
pub const MAX_SLEEP_UNLOCKED: Duration =
    Duration::from_millis(emp_store::life::scheduler::MAX_SLEEP_MS as u64);
/// The longest it sleeps while locked or before a vault exists (an unlock wakes it at once).
pub const MAX_SLEEP_LOCKED: Duration = Duration::from_secs(15 * 60);
/// How often `PRAGMA optimize` runs while the app stays open (it also runs after unlock and before close).
pub const OPTIMIZE_EVERY: Duration = Duration::from_secs(6 * 60 * 60);

/// The shortest gap between two passes.
pub const MIN_GAP: Duration = Duration::from_millis(50);

/// The gap before the next pass after `streak` passes in a row found their next deadline already due. A deadline
/// that stays in the past after its pass ran did not get handled (a bug, or work that keeps failing), so the gap
/// doubles from [`MIN_GAP`] up to [`MAX_SLEEP_UNLOCKED`] instead of spinning at 20 passes a second.
#[must_use]
pub fn stuck_gap(streak: u32) -> Duration {
    MIN_GAP
        .saturating_mul(1u32 << streak.saturating_sub(1).min(16))
        .min(MAX_SLEEP_UNLOCKED)
}

/// The page is there to show a reminder: it has opened a workspace since the app started. One that came due while the app
/// was closed would otherwise fire before anybody listens, and its message would be lost.
static LISTENING: AtomicBool = AtomicBool::new(false);

/// The page opened a workspace (`workspace_open`): what came due while the app was closed is told now.
pub fn page_is_open() {
    if !LISTENING.swap(true, Ordering::SeqCst) {
        wake();
    }
}

/// Wakes the ticker before its deadline: an unlock, a focus change, a written reminder or auto-lock setting.
static WAKE: LazyLock<tokio::sync::Notify> = LazyLock::new(tokio::sync::Notify::new);

/// Makes the ticker recompute its next deadline now (3c perf P2-10: it sleeps until the next real deadline instead
/// of waking every 2 s).
pub fn wake() {
    WAKE.notify_one();
}

/// How often the network log is persisted (when it changed).
pub const NET_LOG_EVERY: Duration = Duration::from_secs(60);
/// How often the daily-snapshot condition is checked.
pub const SNAPSHOT_CHECK_EVERY: Duration = Duration::from_secs(15 * 60);
/// Minimum age of the newest snapshot before a scheduled one is taken.
pub const SNAPSHOT_INTERVAL_MS: i64 = 24 * 60 * 60 * 1000;
/// The snapshot on quit is taken only when the newest snapshot is at least this old (§9.21 "at most every 6 h").
pub const QUIT_SNAPSHOT_MIN_AGE_MS: i64 = 6 * 60 * 60 * 1000;
/// How often the automatic net-worth snapshot condition is checked (it writes at most once per month).
pub const NETWORTH_CHECK_EVERY: Duration = Duration::from_secs(60 * 60);
/// Delay between an unlock and its follow-up work (net-worth snapshot, calendar sync), so unlocking stays fast.
pub const AFTER_UNLOCK_DELAY: Duration = Duration::from_secs(3);

static SNAPSHOT_RUNNING: AtomicBool = AtomicBool::new(false);

/// `true` when a scheduled snapshot is due: none exists, or the newest is older than a day.
#[must_use]
pub fn snapshot_due(newest_at: Option<i64>, now_ms: i64) -> bool {
    newest_at.is_none_or(|t| now_ms - t >= SNAPSHOT_INTERVAL_MS)
}

/// `true` when the snapshot on quit is due: none exists, or the newest is at least 6 h old.
#[must_use]
pub fn quit_snapshot_due(newest_at: Option<i64>, now_ms: i64) -> bool {
    newest_at.is_none_or(|t| now_ms - t >= QUIT_SNAPSHOT_MIN_AGE_MS)
}

/// Starts the ticker on the async runtime. It sleeps until the next deadline (the auto-lock decision, the next
/// reminder, the next calendar sync, the periodic checks below) or until [`wake`], so an idle app wakes at most once
/// a minute while unlocked and every 15 minutes while locked, instead of every 2 s.
pub fn start(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut last_net = Instant::now();
        let mut last_snapshot = Instant::now();
        let mut last_networth = Instant::now();
        let mut last_optimize = Instant::now();
        let mut net_generation = 0u64;
        let mut stuck = 0u32;
        let mut next = Instant::now() + MAX_SLEEP_UNLOCKED;
        loop {
            app.state::<AppState>().activity.plan_tick(next);
            tokio::select! {
                () = tokio::time::sleep_until(tokio::time::Instant::from_std(next)) => {}
                () = WAKE.notified() => {}
            }
            let handle = app.clone();
            let do_net = last_net.elapsed() >= NET_LOG_EVERY;
            let do_snapshot = last_snapshot.elapsed() >= SNAPSHOT_CHECK_EVERY;
            let do_networth = last_networth.elapsed() >= NETWORTH_CHECK_EVERY;
            let do_optimize = last_optimize.elapsed() >= OPTIMIZE_EVERY;
            if do_net {
                last_net = Instant::now();
            }
            if do_snapshot {
                last_snapshot = Instant::now();
            }
            if do_networth {
                last_networth = Instant::now();
            }
            if do_optimize {
                last_optimize = Instant::now();
            }
            crate::commands::google::scheduled_sync(&app, false);
            let generation = net_generation;
            let res = tauri::async_runtime::spawn_blocking(move || {
                let state = handle.state::<AppState>();
                state.check_auto_lock(true);
                let ticked = fire_reminders(&handle, &state);
                let mut g = generation;
                if do_net {
                    g = persist_net_log(&state, generation);
                }
                if do_snapshot {
                    maybe_snapshot(&state);
                }
                if do_networth {
                    networth_snapshots(&state);
                }
                if do_optimize && let Ok(store) = state.session_quiet() {
                    let _ = store.optimize_db();
                }
                (g, next_deadline(&state, ticked))
            })
            .await;
            let now = Instant::now();
            let periodic = [
                last_net + NET_LOG_EVERY,
                last_snapshot + SNAPSHOT_CHECK_EVERY,
                last_networth + NETWORTH_CHECK_EVERY,
                last_optimize + OPTIMIZE_EVERY,
            ];
            match res {
                Ok((g, deadline)) => {
                    net_generation = g;
                    // The net log only needs a wake while it has unsaved entries.
                    let net_pending = app.state::<AppState>().net.log().generation() != g;
                    let planned = periodic
                        .into_iter()
                        .skip(usize::from(!net_pending))
                        .chain(deadline)
                        .min()
                        .unwrap_or(now + MAX_SLEEP_LOCKED);
                    stuck = if planned <= now { stuck + 1 } else { 0 };
                    if stuck > 2 {
                        tracing::debug!(stuck, "ticker deadline stays due; backing off");
                    }
                    next = planned.max(now + stuck_gap(stuck));
                }
                Err(_) => {
                    crate::state::PANICKED.store(true, Ordering::SeqCst);
                    next = now + Duration::from_secs(2);
                }
            }
        }
    });
}

/// The next time something is due: the auto-lock decision (encrypted vaults), the next reminder, the next calendar
/// sync, capped at [`MAX_SLEEP_UNLOCKED`] while unlocked and [`MAX_SLEEP_LOCKED`] otherwise. `ticked` is this
/// pass's reminder tick (see [`fire_reminders`]).
fn next_deadline(state: &AppState, ticked: Option<Ticked>) -> Option<Instant> {
    let now = Instant::now();
    let Ok(store) = state.session_quiet() else {
        #[cfg_attr(mobile, allow(unused_mut))]
        let mut next = now + MAX_SLEEP_LOCKED;
        #[cfg(desktop)]
        if let Some(store) = state.store_opt()
            && let Some(at) = locked::next_at(&store)
        {
            let wait = u64::try_from(at.saturating_sub(store.now())).unwrap_or(0);
            next = next.min(now + Duration::from_millis(wait));
        }
        return Some(next);
    };
    let mut next = now + MAX_SLEEP_UNLOCKED;
    if store.is_encrypted().unwrap_or(false)
        && let Some(t) = state.activity.next_deadline(&state.auto_lock(), now)
    {
        next = next.min(t);
    }
    let wall = store.now();
    let in_ms =
        |at: i64| now + Duration::from_millis(u64::try_from(at.saturating_sub(wall)).unwrap_or(0));
    let scheduler = emp_store::Scheduler::new(store.clone());
    // After a tick that fired nothing, reminders it saw but left alone (their page or row is in Trash) are not a
    // reason to wake again: plan for the first one due after it. After a tick that fired something, more may be
    // waiting (it fires a bounded batch), so plan from every unfired reminder.
    let wake = match ticked {
        Some(Ticked { at, fired: 0 }) => scheduler.next_wake_after(at),
        _ => scheduler.next_wake(),
    };
    if let Ok(at) = wake {
        next = next.min(in_ms(at));
    }
    if let Some(at) = crate::commands::google::next_sync_at(&store, state) {
        next = next.min(in_ms(at));
    }
    Some(next)
}

/// A reminder tick: when it started (wall clock, unix ms) and how many reminders it fired.
#[derive(Clone, Copy, Debug)]
struct Ticked {
    at: i64,
    fired: usize,
}

/// Fires due reminders; `None` while locked or when the tick failed.
fn fire_reminders(app: &AppHandle, state: &AppState) -> Option<Ticked> {
    // Firing marks a reminder as shown. On a phone the page may be hidden, or behind the cover and about to be
    // replaced by the lock screen; `lifecycle` wakes the ticker once it can be seen.
    #[cfg(mobile)]
    if !crate::lifecycle::page_visible() {
        return None;
    }
    let store = state.store_opt()?;
    if !store.is_unlocked() {
        #[cfg(desktop)]
        if locked::due(&store) {
            show(app, "You have a reminder", "Unlock Ultranote to see it.");
        }
        return None;
    }
    let at = store.now();
    if !LISTENING.load(Ordering::SeqCst) {
        // Nothing fired and nothing to wake for: opening the page does.
        return Some(Ticked { at, fired: 0 });
    }
    #[cfg(desktop)]
    let already_told = locked::unlocked(at);
    let fired = match emp_store::Scheduler::new(store).tick() {
        Ok(f) => f,
        Err(e) => {
            tracing::warn!(code = e.code(), "reminder tick failed");
            return None;
        }
    };
    let ticked = Ticked {
        at,
        fired: fired.len(),
    };
    for f in fired {
        state.events.emit(
            events::REMINDER_DUE,
            ReminderDue {
                id: f.reminder.id.clone(),
                text: f.reminder.text.clone(),
            },
        );
        // The page shows every one; the system notification is not repeated for one announced while locked.
        #[cfg(desktop)]
        if !already_told.is_some_and(|until| f.reminder.fire_at <= until) {
            notify(app, f);
        }
    }
    // A repeating reminder that just fired has a next time.
    #[cfg(mobile)]
    if ticked.fired > 0 {
        crate::lifecycle::refresh_reminders(app);
    }
    Some(ticked)
}

/// The system notification of a reminder that fired. (On a phone the app only ticks while it is on screen, where the
/// `reminder:due` toast shows it; iOS shows the ones planned by [`crate::lifecycle`] the rest of the time.)
#[cfg(desktop)]
fn notify(app: &AppHandle, f: emp_store::life::scheduler::Fired) {
    let what = if f.missed {
        "Missed reminder"
    } else {
        "Reminder"
    };
    // What it is about comes first: the bold line is the one people read. (A click opens the app, not the thing itself:
    // the plugin reports clicks on a Mac only by asking ten times a second for as long as the notification is there.)
    match f.reminder.text.trim() {
        "" => show(app, what, ""),
        text => show(app, text, what),
    }
}

#[cfg(desktop)]
fn show(app: &AppHandle, title: &str, body: &str) {
    use tauri_plugin_notification::NotificationExt;
    if let Err(e) = app.notification().builder().title(title).body(body).show() {
        tracing::warn!(error = %e, "notification failed");
    }
}

/// Reminders while the workspace is locked (it locks itself after 15 minutes by default, so this is most of them for
/// anyone with a password). Their text is encrypted, their time is not: the person is told that one is due, once per
/// time, and the reminder itself fires as usual after the unlock.
#[cfg(desktop)]
mod locked {
    use std::sync::atomic::{AtomicI64, Ordering};

    use emp_store::Store;

    /// Reminders due up to this time have been announced; `0` before the first look at a locked workspace.
    static ANNOUNCED_UNTIL: AtomicI64 = AtomicI64::new(0);

    /// Looks for a reminder that has come due since the last look. The first look only starts the clock: what was due
    /// before the lock (or while the app was closed) shows after the unlock.
    pub(super) fn due(store: &Store) -> bool {
        due_since(&ANNOUNCED_UNTIL, store)
    }

    pub(super) fn due_since(mark: &AtomicI64, store: &Store) -> bool {
        let now = store.now();
        let since = mark.load(Ordering::SeqCst);
        if since == 0 {
            mark.store(now, Ordering::SeqCst);
            return false;
        }
        match store.reminder_next_after(since) {
            Ok(Some(at)) if at <= now => {
                mark.store(now, Ordering::SeqCst);
                true
            }
            _ => false,
        }
    }

    /// When to look again.
    pub(super) fn next_at(store: &Store) -> Option<i64> {
        let since = ANNOUNCED_UNTIL.load(Ordering::SeqCst).max(1);
        store.reminder_next_after(since).ok().flatten()
    }

    /// The workspace is open: returns the time up to which reminders were announced while it was locked, and forgets
    /// it. (`None`: nothing was looked at.)
    pub(super) fn unlocked(_now: i64) -> Option<i64> {
        Some(ANNOUNCED_UNTIL.swap(0, Ordering::SeqCst)).filter(|t| *t > 0)
    }
}

fn persist_net_log(state: &AppState, last_generation: u64) -> u64 {
    let generation = state.net.log().generation();
    if generation == last_generation {
        return generation;
    }
    if let Some(store) = state.store_opt().filter(emp_store::Store::is_unlocked) {
        state.persist_net_log(&store);
    }
    generation
}

fn maybe_snapshot(state: &AppState) {
    let Some(store) = state.store_opt().filter(emp_store::Store::is_unlocked) else {
        return;
    };
    let Ok(settings) = store.vault_settings() else {
        return;
    };
    if !settings.snapshots.enabled {
        return;
    }
    let newest = store
        .snapshot_list()
        .ok()
        .and_then(|l| l.first().map(|s| s.at));
    if !snapshot_due(newest, store.now()) {
        return;
    }
    if SNAPSHOT_RUNNING.swap(true, Ordering::SeqCst) {
        return;
    }
    let result = store.snapshot_now(crate::commands::backup::BACKUP_KDF, &emp_store::NoProgress);
    SNAPSHOT_RUNNING.store(false, Ordering::SeqCst);
    match result {
        Ok(_) => tracing::info!("scheduled snapshot written"),
        Err(e) => tracing::info!(code = e.code(), "scheduled snapshot skipped"),
    }
}

/// Takes the snapshot on quit (§9.21): only for an unlocked vault with snapshots enabled, and only when the newest
/// snapshot is at least 6 h old. Blocking; called from `app_quit` and the exit handler before the vault closes.
pub fn snapshot_on_quit(state: &AppState) {
    let Some(store) = state.store_opt().filter(emp_store::Store::is_unlocked) else {
        return;
    };
    if !store.vault_settings().is_ok_and(|s| s.snapshots.enabled) {
        return;
    }
    let newest = store
        .snapshot_list()
        .ok()
        .and_then(|l| l.first().map(|s| s.at));
    if !quit_snapshot_due(newest, store.now()) {
        return;
    }
    if SNAPSHOT_RUNNING.swap(true, Ordering::SeqCst) {
        return;
    }
    let result = store.snapshot_now(crate::commands::backup::BACKUP_KDF, &emp_store::NoProgress);
    SNAPSHOT_RUNNING.store(false, Ordering::SeqCst);
    match result {
        Ok(_) => tracing::info!("snapshot on quit written"),
        Err(e) => tracing::info!(code = e.code(), "snapshot on quit skipped"),
    }
}

/// A phone app is leaving the screen, and may never run again: what the desktop leaves to the ticker and to quitting.
/// Blocking, a few seconds at most.
#[cfg(mobile)]
pub fn on_leaving(state: &AppState) {
    let Ok(store) = state.session_quiet() else {
        return;
    };
    state.persist_net_log(&store);
    state.persist_remembered_hosts(&store);
    maybe_snapshot(state);
    let _ = store.optimize_db();
}

/// Writes the automatic monthly net-worth snapshot rows (once per month per Money HQ instance).
fn networth_snapshots(state: &AppState) {
    let Ok(store) = state.session_quiet() else {
        return;
    };
    // The store raises `db:changed` for every database the snapshot rows land in.
    match crate::commands::finance::auto_networth_snapshots(&store) {
        Ok(dbs) if !dbs.is_empty() => {
            tracing::info!(databases = dbs.len(), "net-worth snapshots written")
        }
        Ok(_) => {}
        Err(e) => tracing::info!(code = e.code.as_str(), "net-worth snapshot check failed"),
    }
}

/// Follow-up work after an unlock, run shortly afterwards in the background: the first-unlock-of-the-month
/// net-worth snapshot and a calendar sync nudge ("after waking from sleep", §17.1).
pub fn on_unlock(app: &AppHandle) {
    wake();
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(AFTER_UNLOCK_DELAY).await;
        let handle = app.clone();
        let _ = tauri::async_runtime::spawn_blocking(move || {
            if let Some(state) = handle.try_state::<AppState>() {
                networth_snapshots(&state);
            }
        })
        .await;
        if app.try_state::<AppState>().is_some() {
            crate::commands::google::scheduled_sync(&app, true);
        }
    });
}

/// The main window regained focus: nudge the calendar sync (§17.1 "when the window regains focus").
pub fn on_focus_regained(app: &AppHandle) {
    let unlocked = app
        .try_state::<AppState>()
        .is_some_and(|s| s.session_quiet().is_ok());
    if unlocked {
        crate::commands::google::scheduled_sync(app, true);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Reported as "reminders never fire while locked": one that comes due then is announced once, without its text.
    #[test]
    fn a_reminder_due_while_locked_is_announced_once() {
        use emp_store::repo::reminders::{ReminderTarget, ReminderUpsert};
        struct At(std::sync::Arc<std::sync::atomic::AtomicI64>);
        impl emp_store::Clock for At {
            fn now_ms(&self) -> i64 {
                self.0.load(Ordering::SeqCst)
            }
        }
        let t0 = 1_790_000_000_000;
        let clock = std::sync::Arc::new(std::sync::atomic::AtomicI64::new(t0));
        let dir = tempfile::tempdir().unwrap();
        let mut opts = emp_store::StoreOptions::new(dir.path().join("device.key"));
        opts.clock = std::sync::Arc::new(At(clock.clone()));
        opts.background_indexing = false;
        let store = emp_store::Store::create(
            dir.path(),
            emp_store::CreateOptions {
                password: Some(emp_crypto::SecretString::from(
                    "correct horse battery staple".to_owned(),
                )),
                kdf: emp_crypto::KdfParams::INSECURE_TEST,
                auto_lock: emp_store::model::AutoLock::default(),
                workspace_name: Some("Personal".into()),
            },
            opts,
        )
        .unwrap()
        .store;
        let ws = store.workspace_list().unwrap().remove(0).id;
        let page = store
            .page_create(emp_store::model::PageCreate::new(
                &ws,
                None,
                emp_store::model::PageKind::Doc,
                "Call Ada",
            ))
            .unwrap()
            .meta
            .id;
        for min in [1, 5] {
            store
                .reminder_upsert(ReminderUpsert {
                    fire_at: t0 + min * 60_000,
                    target_kind: ReminderTarget::Page,
                    target_id: page.clone(),
                    text: "Call Ada".into(),
                    id: None,
                    block_id: None,
                    anchor: None,
                    repeat: None,
                })
                .unwrap();
        }
        store.lock().unwrap();
        let mark = std::sync::atomic::AtomicI64::new(0);
        assert!(
            !locked::due_since(&mark, &store),
            "the first look starts the clock"
        );
        clock.store(t0 + 59_000, Ordering::SeqCst);
        assert!(!locked::due_since(&mark, &store));
        clock.store(t0 + 60_000, Ordering::SeqCst);
        assert!(locked::due_since(&mark, &store));
        clock.store(t0 + 61_000, Ordering::SeqCst);
        assert!(!locked::due_since(&mark, &store), "once");
        assert_eq!(
            store.reminder_next_after(t0 + 61_000).unwrap(),
            Some(t0 + 300_000)
        );
        clock.store(t0 + 300_000, Ordering::SeqCst);
        assert!(locked::due_since(&mark, &store));
    }

    #[test]
    fn snapshot_schedule() {
        assert!(snapshot_due(None, 0));
        assert!(!snapshot_due(Some(1_000), 1_000 + SNAPSHOT_INTERVAL_MS - 1));
        assert!(snapshot_due(Some(1_000), 1_000 + SNAPSHOT_INTERVAL_MS));
    }

    #[test]
    fn a_deadline_that_stays_due_backs_off() {
        assert_eq!(stuck_gap(0), MIN_GAP);
        assert_eq!(stuck_gap(1), MIN_GAP);
        assert_eq!(stuck_gap(2), MIN_GAP * 2);
        assert_eq!(stuck_gap(5), MIN_GAP * 16);
        assert_eq!(stuck_gap(40), MAX_SLEEP_UNLOCKED);
        // A minute's worth of stuck passes costs about a dozen wakes, not 1,200.
        let mut t = Duration::ZERO;
        let mut n = 0;
        while t < Duration::from_secs(60) {
            n += 1;
            t += stuck_gap(n);
        }
        assert!(n <= 12, "{n} passes");
    }

    #[test]
    fn quit_snapshot_at_most_every_six_hours() {
        assert!(quit_snapshot_due(None, 0));
        let six_h = 6 * 60 * 60 * 1000;
        assert!(!quit_snapshot_due(Some(1_000), 1_000 + six_h - 1));
        assert!(quit_snapshot_due(Some(1_000), 1_000 + six_h));
    }
}
