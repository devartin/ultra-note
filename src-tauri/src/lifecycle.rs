//! Leaving and returning to the app on a phone (docs/design/IPHONE.md N3, N8, N9).
//!
//! iOS freezes an app a few seconds after it leaves the screen and may end it at any time afterwards without telling
//! it, so what the desktop does "on quit" or "every few minutes" happens on the way out instead:
//!
//! 1. **The cover.** A plain view hides an encrypted workspace before iOS takes the app switcher's picture.
//! 2. **Saves.** The page saves its open edits when it is hidden; Rust asks iOS for a little more time, waits for
//!    those commands and writes the network log. A daily backup that is due is made too.
//! 3. **Reminders.** The next [`MAX_PLANNED`] are handed to iOS, which shows them while the app is not running.
//! 4. **The lock.** The workspace locks after [`away_limit`]. "At once" locks on the way out. A longer limit is
//!    checked on the way back in, behind the cover: a frozen app cannot act when the time is up, so until then the key
//!    stays in the frozen process's memory. Locking the phone itself locks the workspace right away when
//!    "Lock with the screen" is on and the app is still awake to hear it.
//!
//! The rules are plain functions, compiled and tested everywhere; only [`phone`] talks to iOS.

use std::time::Duration;

use emp_store::model::AutoLock;
use emp_store::repo::reminders::Reminder;

use crate::autolock::LockReason;

/// How long a workspace stays unlocked while the app is away, when the person has not chosen a time. (The desktop
/// default is "never", but a phone is put down and picked up all day.)
pub const DEFAULT_AWAY: Duration = Duration::from_secs(5 * 60);

/// When an encrypted workspace locks after the app leaves the screen, and why: the "when unfocused" time, or
/// [`DEFAULT_AWAY`], or the idle time if that is shorter.
#[must_use]
pub fn away_limit(auto_lock: &AutoLock) -> (Duration, LockReason) {
    let minutes = |m: u32| Duration::from_secs(u64::from(m) * 60);
    let away = auto_lock.on_blur_minutes.map_or(DEFAULT_AWAY, minutes);
    match auto_lock.idle_minutes.map(minutes) {
        Some(idle) if idle < away => (idle, LockReason::Idle),
        _ => (away, LockReason::Blur),
    }
}

/// The auto-lock settings for the ticker on a phone: a late tick only means that iOS froze the app, which is not the
/// computer going to sleep ([`away_limit`] covers it).
#[must_use]
pub fn ticker_auto_lock(mut auto_lock: AutoLock) -> AutoLock {
    auto_lock.on_sleep = false;
    auto_lock
}

/// Whether the cover may go. It stays while the page behind it still shows a workspace that has been locked: the page
/// is only replaced once iOS lets it run again.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Cover {
    up: bool,
    stale_page: bool,
    on_screen: bool,
}

impl Cover {
    /// The app left the screen; `hide` when there is something to hide.
    pub fn left(&mut self, hide: bool) {
        self.on_screen = false;
        self.up |= hide;
    }

    /// The workspace locked: the page shown now has to be replaced.
    pub fn locked(&mut self) {
        self.stale_page = self.up;
    }

    /// A freshly loaded page has painted. `true` when the cover goes now.
    #[must_use]
    pub fn page_ready(&mut self) -> bool {
        self.stale_page = false;
        self.lift()
    }

    /// The app is on screen again. `true` when the cover goes now.
    #[must_use]
    pub fn returned(&mut self) -> bool {
        self.on_screen = true;
        self.lift()
    }

    /// Whether the person is looking at the cover.
    #[must_use]
    pub fn showing(&self) -> bool {
        self.up && self.on_screen
    }

    /// Whether the person can see the page. Something shown only once (a reminder) has to wait for this: a page
    /// behind the cover may be about to be thrown away.
    #[must_use]
    pub fn page_visible(&self) -> bool {
        self.on_screen && !self.up
    }

    fn lift(&mut self) -> bool {
        let go = self.up && self.on_screen && !self.stale_page;
        if go {
            self.up = false;
        }
        go
    }
}

/// iOS keeps at most 64 scheduled notifications per app and silently drops the rest.
pub const MAX_PLANNED: usize = 60;
/// How far ahead reminders are planned.
pub const PLAN_AHEAD_MS: i64 = 60 * 86_400_000;

/// A notification for iOS to show while the app is not running.
#[derive(Clone, Debug, PartialEq)]
pub struct PlannedNotification {
    /// Stable id (scheduling the same id again replaces it).
    pub id: String,
    /// Seconds from now.
    pub in_secs: f64,
    /// First line.
    pub title: String,
    /// Second line.
    pub body: String,
}

/// The next reminders as notifications, soonest first. `now` is the wall clock in unix ms. iOS stores these itself and
/// shows them on the lock screen, so an encrypted workspace's reminders say only that there is one.
#[must_use]
pub fn plan_reminders(
    reminders: &[Reminder],
    now: i64,
    encrypted: bool,
) -> Vec<PlannedNotification> {
    let mut next: Vec<&Reminder> = reminders
        .iter()
        .filter(|r| !r.fired && r.fire_at > now)
        .collect();
    next.sort_by_key(|r| r.fire_at);
    next.truncate(MAX_PLANNED);
    next.into_iter()
        .map(|r| PlannedNotification {
            id: format!("reminder-{}", r.id),
            in_secs: Duration::from_millis((r.fire_at - now).unsigned_abs()).as_secs_f64(),
            title: "Reminder".into(),
            body: if encrypted {
                "Open Ultranote to see it.".into()
            } else {
                r.text.clone()
            },
        })
        .collect()
}

#[cfg(mobile)]
pub use phone::{
    apply_theme, page_ready, page_visible, refresh_reminders, start, workspace_changed,
    workspace_locked,
};

/// The iOS side: UIKit's notifications in, the steps above out.
#[cfg(mobile)]
mod phone {
    use std::sync::Arc;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::time::{Duration, Instant};

    use parking_lot::Mutex;
    use tauri::{AppHandle, Manager};

    use super::{Cover, PLAN_AHEAD_MS, PlannedNotification, away_limit, plan_reminders};
    use crate::autolock::LockReason;
    use crate::platform::{continuous_time, ios};
    use crate::state::{AppState, WILL_LOCK_GRACE};
    use crate::system_events::{self, SystemEvent};
    use crate::{background, events, share};

    /// A locked page that never reports ready (a broken page) must not leave a blank screen for good.
    const COVER_FALLBACK: Duration = Duration::from_secs(4);

    static WATCHER: Mutex<Option<ios::LifeWatcher>> = Mutex::new(None);
    static KEYBOARD: Mutex<Option<ios::LifeWatcher>> = Mutex::new(None);
    static COVER: Mutex<Cover> = parking_lot::const_mutex(Cover {
        up: false,
        stale_page: false,
        on_screen: true,
    });
    /// [`continuous_time`] when the app left the screen.
    static LEFT_AT: Mutex<Option<Duration>> = Mutex::new(None);
    /// An encrypted workspace is open and unlocked: there is something to hide and to lock.
    static PRIVATE: AtomicBool = AtomicBool::new(false);
    /// The theme's canvas colour; `None` follows the phone.
    static CANVAS: Mutex<Option<(u8, u8, u8)>> = Mutex::new(None);

    /// Starts listening. Call on the main thread, once the window exists.
    pub fn start(app: &AppHandle) {
        let handle = app.clone();
        let handler: ios::LifeHandler = Arc::new(move |event| match event {
            ios::LifeEvent::EnteredBackground => left(&handle),
            ios::LifeEvent::WillEnterForeground => returning(&handle),
            ios::LifeEvent::BecameActive => on_screen(&handle),
            ios::LifeEvent::DeviceLocked => {
                let app = handle.clone();
                tauri::async_runtime::spawn_blocking(move || {
                    system_events::handle(&app, SystemEvent::ScreenLocked);
                });
            }
        });
        match ios::watch_life(&handler) {
            Ok(watcher) => {
                *WATCHER.lock() = Some(watcher);
                system_events::set_source(system_events::Source::SessionLock, true);
            }
            // Without these the workspace would never lock on its own: say so loudly.
            Err(e) => tracing::error!(error = %e, "life cycle observers are off"),
        }
        let handle = app.clone();
        let keyboard: ios::KeyboardHandler = Arc::new(move |height| {
            let payload = events::KeyboardPayload { height };
            handle
                .state::<AppState>()
                .events
                .emit(events::PHONE_KEYBOARD, payload);
        });
        match ios::watch_keyboard(&keyboard) {
            Ok(watcher) => *KEYBOARD.lock() = Some(watcher),
            Err(e) => tracing::error!(error = %e, "keyboard observers are off"),
        }
        let follow = CANVAS.lock().is_none();
        if let Some(window) = app.get_webview_window(events::MAIN_WINDOW)
            && window
                .with_webview(move |w| ios::settle_webview(&w, follow))
                .is_err()
        {
            tracing::warn!("the web view is not there yet");
        }
    }

    /// Runs `f` on the main thread, where UIKit lives.
    fn on_main(app: &AppHandle, f: impl FnOnce() + Send + 'static) {
        if app.run_on_main_thread(f).is_err() {
            tracing::warn!("the main thread is gone");
        }
    }

    fn left(app: &AppHandle) {
        let private = PRIVATE.load(Ordering::SeqCst);
        COVER.lock().left(private);
        if private {
            // Before returning: iOS takes the app switcher's picture right after this.
            ios::show_cover(*CANVAS.lock());
        }
        *LEFT_AT.lock() = Some(continuous_time());
        let task = ios::begin_background_task("Ultranote: save");
        let app = app.clone();
        tauri::async_runtime::spawn_blocking(move || {
            finish_up(&app, private);
            if let Some(task) = task {
                on_main(&app, move || ios::end_background_task(task));
            }
        });
    }

    /// The work of leaving, within the time iOS gives (about 30 s; it takes about two). What must not be lost goes
    /// first. iOS's notification service comes last: it has been seen to keep a caller waiting for as long as there
    /// was time.
    fn finish_up(app: &AppHandle, private: bool) {
        let at = Instant::now();
        let state = app.state::<AppState>();
        let (limit, reason) = away_limit(&state.auto_lock());
        let locks_now = private && limit.is_zero();
        if !locks_now {
            // The page saves by itself when it is hidden; let those commands arrive and finish.
            std::thread::sleep(WILL_LOCK_GRACE);
            if !crate::state::wait_in_flight(crate::state::IN_FLIGHT_GRACE) {
                tracing::warn!("commands were still running when the app left the screen");
            }
        }
        // Read before a lock takes the workspace away.
        let reminders = planned_reminders(app);
        if locks_now {
            // Gives the page its time to save, then waits for the commands it sent.
            if let Err(e) = state.lock_now(reason, true) {
                tracing::error!(code = e.code.as_str(), "locking on the way out failed");
            }
        } else {
            background::on_leaving(&state);
        }
        let saved_ms = at.elapsed().as_millis() as u64;
        if let Some(reminders) = reminders {
            ios::schedule_notifications(&reminders);
        }
        tracing::info!(
            saved_ms,
            total_ms = at.elapsed().as_millis() as u64,
            locked = locks_now,
            "left the screen"
        );
    }

    fn returning(app: &AppHandle) {
        let away = LEFT_AT
            .lock()
            .take()
            .map_or(Duration::ZERO, |t| continuous_time().saturating_sub(t));
        let state = app.state::<AppState>();
        let (limit, reason) = away_limit(&state.auto_lock());
        let overdue = PRIVATE.load(Ordering::SeqCst) && away >= limit;
        if overdue {
            // Now, not when the lock is done: the cover must not lift in between.
            workspace_locked();
        }
        let app = app.clone();
        tauri::async_runtime::spawn_blocking(move || {
            if overdue {
                lock_overdue(&app, reason);
            }
            ios::clear_delivered_notifications();
            background::on_focus_regained(&app);
            share::announce_incoming(&app);
        });
    }

    fn on_screen(app: &AppHandle) {
        let (lifted, waiting) = {
            let mut cover = COVER.lock();
            (cover.returned(), cover.showing())
        };
        if lifted {
            ios::hide_cover();
        }
        if !waiting {
            // What came due while away can be shown now.
            background::wake();
        } else {
            // Counted from here, not from the lock: the app may have been frozen for hours in between.
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(COVER_FALLBACK).await;
                page_ready(&app);
            });
        }
    }

    fn lock_overdue(app: &AppHandle, reason: LockReason) {
        if let Err(e) = app.state::<AppState>().lock_now(reason, false) {
            tracing::error!(code = e.code.as_str(), "locking on the way in failed");
        }
    }

    /// The workspace is locking or has locked: if the cover is up it stays until the page has been replaced.
    pub fn workspace_locked() {
        PRIVATE.store(false, Ordering::SeqCst);
        COVER.lock().locked();
    }

    /// The page reported its first paint (`app_ready`).
    pub fn page_ready(app: &AppHandle) {
        if COVER.lock().page_ready() {
            on_main(app, ios::hide_cover);
            background::wake();
        }
    }

    /// See [`Cover::page_visible`].
    pub fn page_visible() -> bool {
        COVER.lock().page_visible()
    }

    /// The workspace was opened, locked, encrypted or decrypted.
    pub fn workspace_changed(unlocked: bool, encrypted: bool) {
        PRIVATE.store(unlocked && encrypted, Ordering::SeqCst);
    }

    /// Follows the theme setting: status bar, keyboard, pickers, and the cover's colour.
    pub fn apply_theme(app: &AppHandle, theme: &str) {
        let canvas = crate::window_background(theme);
        *CANVAS.lock() = canvas.map(|tauri::window::Color(r, g, b, _)| (r, g, b));
        let dark = match theme {
            "light" => Some(false),
            "dark" | "midnight" => Some(true),
            _ => None,
        };
        on_main(app, move || ios::set_appearance(dark));
    }

    /// Hands iOS the next reminders again after one was added, moved, snoozed or removed.
    pub fn refresh_reminders(app: &AppHandle) {
        let app = app.clone();
        tauri::async_runtime::spawn_blocking(move || refresh_reminders_now(&app));
    }

    fn refresh_reminders_now(app: &AppHandle) {
        if let Some(planned) = planned_reminders(app) {
            ios::schedule_notifications(&planned);
        }
    }

    /// `None` while locked: what was planned before the lock still stands.
    fn planned_reminders(app: &AppHandle) -> Option<Vec<PlannedNotification>> {
        let store = app.state::<AppState>().session_quiet().ok()?;
        let now = store.now();
        match store.reminders_ahead(now, now.saturating_add(PLAN_AHEAD_MS)) {
            Ok(list) => Some(plan_reminders(
                &list,
                now,
                store.is_encrypted().unwrap_or(true),
            )),
            Err(e) => {
                tracing::warn!(code = e.code(), "reminders were not handed to iOS");
                None
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use emp_store::repo::reminders::ReminderTarget;

    fn cfg(idle: Option<u32>, blur: Option<u32>) -> AutoLock {
        AutoLock {
            idle_minutes: idle,
            on_blur_minutes: blur,
            ..AutoLock::default()
        }
    }

    fn mins(m: u64) -> Duration {
        Duration::from_secs(m * 60)
    }

    #[test]
    fn the_away_limit_follows_the_settings() {
        // The defaults (15 minutes idle, no "when unfocused" time) lock after five minutes away.
        assert_eq!(
            away_limit(&AutoLock::default()),
            (mins(5), LockReason::Blur)
        );
        assert_eq!(
            away_limit(&cfg(Some(15), Some(1))),
            (mins(1), LockReason::Blur)
        );
        assert!(away_limit(&cfg(Some(15), Some(0))).0.is_zero());
        // A shorter idle time wins; "never idle" still leaves the time away.
        assert_eq!(away_limit(&cfg(Some(1), None)), (mins(1), LockReason::Idle));
        assert_eq!(away_limit(&cfg(None, None)), (mins(5), LockReason::Blur));
    }

    #[test]
    fn a_frozen_app_is_not_a_sleeping_computer() {
        let t = ticker_auto_lock(AutoLock::default());
        assert!(!t.on_sleep);
        assert_eq!(t.idle_minutes, AutoLock::default().idle_minutes);
        assert!(t.on_screen_lock);
    }

    #[test]
    fn the_cover_goes_on_return_when_nothing_locked() {
        let mut c = Cover::default();
        c.left(true);
        assert!(!c.page_visible());
        assert!(c.returned());
        assert!(c.page_visible());
        assert!(!c.returned(), "only once");
        // Nothing to hide: no cover.
        c.left(false);
        assert!(!c.returned());
    }

    #[test]
    fn the_cover_stays_until_a_locked_page_is_replaced() {
        // Locked on the way in: the old page is still behind the cover when the app is on screen.
        let mut c = Cover::default();
        c.left(true);
        assert!(!c.showing(), "nobody is looking");
        c.locked();
        assert!(!c.returned());
        assert!(c.showing() && !c.page_visible());
        assert!(c.page_ready());
        assert!(!c.showing() && c.page_visible());
        // Locked and reloaded while away: it goes as soon as the app is on screen.
        c.left(true);
        c.locked();
        assert!(!c.page_ready());
        assert!(c.returned());
        // A lock while the app is on screen has no cover to hold.
        c.locked();
        assert!(!c.page_ready());
        c.left(true);
        assert!(c.returned());
    }

    fn reminder(id: &str, fire_at: i64, fired: bool) -> Reminder {
        Reminder {
            id: id.into(),
            fire_at,
            target_kind: ReminderTarget::Page,
            target_id: "p".into(),
            block_id: None,
            text: format!("Call {id}"),
            fired,
            recurring: false,
            anchor: None,
            repeat: None,
        }
    }

    #[test]
    fn reminders_are_planned_soonest_first_and_private_when_encrypted() {
        let list = [
            reminder("late", 90_500, false),
            reminder("done", 50_000, true),
            reminder("past", 500, false),
            reminder("soon", 31_000, false),
        ];
        let plain = plan_reminders(&list, 1_000, false);
        assert_eq!(
            plain
                .iter()
                .map(|n| (n.id.as_str(), n.in_secs, n.body.as_str()))
                .collect::<Vec<_>>(),
            [
                ("reminder-soon", 30.0, "Call soon"),
                ("reminder-late", 89.5, "Call late")
            ]
        );
        for n in plan_reminders(&list, 1_000, true) {
            assert!(!n.body.contains("Call") && !n.title.contains("Call"));
        }
        let many: Vec<Reminder> = (0..200)
            .map(|i| reminder(&i.to_string(), 200_000 - i, false))
            .collect();
        let planned = plan_reminders(&many, 0, false);
        assert_eq!(planned.len(), MAX_PLANNED);
        assert_eq!(planned[0].id, "reminder-199");
    }
}
