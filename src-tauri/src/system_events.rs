//! Native sleep and screen-lock signals (SPEC §9.9 "System sleep", "Screen lock / user switch").
//!
//! * **Linux** (implemented): systemd-logind on the system bus — `Manager.PrepareForSleep(true)` while EMP holds a
//!   `delay` sleep inhibitor, released only after the lock sequence has zeroized the keys; the session's `Lock`
//!   signal and its `LockedHint` property; and `ActiveChanged(true)` from the desktop screen saver on the session bus
//!   (`org.freedesktop.ScreenSaver`, `org.gnome.ScreenSaver`, …). Without a bus (containers, minimal sessions) the
//!   watchers log once and stop.
//! * **macOS**: IOKit `kIOMessageSystemWillSleep` (sleep, on a dedicated power thread that acknowledges with
//!   `IOAllowPowerChange` only after the lock); `NSWorkspaceScreensDidSleepNotification`,
//!   `NSWorkspaceSessionDidResignActiveNotification` (fast user switching) and the distributed
//!   `com.apple.screenIsLocked` (screen lock), observed on the main thread. `NSWorkspaceWillSleepNotification` is
//!   the fallback sleep signal when IOKit registration fails.
//! * **Windows**: `WM_POWERBROADCAST` / `PBT_APMSUSPEND` (via `RegisterSuspendResumeNotification`) and
//!   `WM_WTSSESSION_CHANGE` with `WTS_SESSION_LOCK` / `WTS_CONSOLE_DISCONNECT` / `WTS_REMOTE_DISCONNECT`, on a
//!   message-only window with its own thread.
//!
//! * **iPhone**: none of these. [`crate::lifecycle`] hears that the phone was locked and reports it here; there is no
//!   "sleep" (iOS freezes the app whenever it leaves the screen).
//!
//! The FFI lives in [`crate::platform`]; this module only sees safe callbacks. On macOS and Windows the callbacks
//! hand the signal to one worker thread (the lock sequence never runs on the main thread). A sleep signal delivered
//! on a dedicated OS thread ([`Delivery::MayBlock`](crate::platform::Delivery)) waits for the lock, bounded by
//! [`SLEEP_WAIT`], so the OS suspends after the keys are gone; a signal delivered on the UI main thread never waits,
//! because a screen lock's flush window (`vault:will-lock`, then the UI's last saves over IPC) needs that thread —
//! a sleep arriving during that window therefore still gets its flush. If a platform refuses registration the
//! failure is logged once and the idle lock keeps working. Everywhere, as a backstop, the ticker's monotonic-gap
//! detection ([`crate::autolock::SLEEP_GAP`]) locks after a resume from sleep.
//!
//! Every signal ends in [`handle`], which applies the vault's auto-lock settings (`onSleep`, `onScreenLock`).
//!
//! Each watcher also reports whether it is listening ([`lock_triggers`], `VaultStatus.lockTriggers`), so Settings shows
//! a trigger this computer never reports as unavailable rather than a switch that does nothing.

use std::sync::atomic::{AtomicU8, Ordering};

use emp_store::model::{LockTriggers, TriggerSupport};
use tauri::{AppHandle, Manager};

use crate::autolock::LockReason;
use crate::state::AppState;

/// One native source of a lock trigger.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Source {
    /// The sleep signal (logind `PrepareForSleep`; IOKit / `NSWorkspaceWillSleepNotification`; `PBT_APMSUSPEND`).
    Sleep = 0,
    /// The session's lock signal (logind `Lock`; the macOS / Windows session observers).
    SessionLock = 1,
    /// logind's `LockedHint` property.
    LockedHint = 2,
    /// The `ActiveChanged` watcher on the session bus...
    SaverWatch = 3,
    /// ...and a screen saver service on that bus to send it.
    SaverService = 4,
}

const CHECKING: u8 = 0;
const ON: u8 = 1;
const OFF: u8 = 2;

/// Each [`Source`]'s state: [`CHECKING`] until its watcher reports, then [`ON`] while it listens, [`OFF`] after.
static SOURCES: [AtomicU8; 5] = [const { AtomicU8::new(CHECKING) }; 5];

/// Records whether `source` is being listened to.
pub(crate) fn set_source(source: Source, on: bool) {
    SOURCES[source as usize].store(if on { ON } else { OFF }, Ordering::Relaxed);
}

fn state(source: Source) -> u8 {
    SOURCES[source as usize].load(Ordering::Relaxed)
}

/// Any of the states: on if one is on, else checking if one still is, else off.
fn any_of(states: &[u8]) -> u8 {
    if states.contains(&ON) {
        ON
    } else if states.contains(&CHECKING) {
        CHECKING
    } else {
        OFF
    }
}

/// All of the states: off if one is off, else checking if one still is, else on.
fn all_of(states: &[u8]) -> u8 {
    if states.contains(&OFF) {
        OFF
    } else if states.contains(&CHECKING) {
        CHECKING
    } else {
        ON
    }
}

fn support(state: u8) -> TriggerSupport {
    match state {
        ON => TriggerSupport::Available,
        OFF => TriggerSupport::Unavailable,
        _ => TriggerSupport::Checking,
    }
}

/// Whether this computer reports sleep and screen locks to the app (`VaultStatus.lockTriggers`). A screen lock is
/// heard from the login manager (its lock signal or `LockedHint`) or from a screen saver service on the session bus.
#[must_use]
pub fn lock_triggers() -> LockTriggers {
    let saver = all_of(&[state(Source::SaverWatch), state(Source::SaverService)]);
    LockTriggers {
        sleep: support(state(Source::Sleep)),
        screen_lock: support(any_of(&[
            state(Source::SessionLock),
            state(Source::LockedHint),
            saver,
        ])),
    }
}

/// A native power or session signal.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SystemEvent {
    /// The system is about to sleep.
    Sleep,
    /// The screen was locked or the user session switched away.
    ScreenLocked,
}

/// The lock this signal calls for under `auto_lock`, if any. Screen locks keep the UI's flush window; sleep does not
/// (the sleep inhibitor only delays suspend by a few seconds).
#[must_use]
pub fn lock_for(
    event: SystemEvent,
    auto_lock: &emp_store::model::AutoLock,
) -> Option<(LockReason, bool)> {
    match event {
        SystemEvent::Sleep if auto_lock.on_sleep => Some((LockReason::Sleep, false)),
        SystemEvent::ScreenLocked if auto_lock.on_screen_lock => Some((LockReason::Screen, true)),
        _ => None,
    }
}

/// Applies a system signal: locks an unlocked, encrypted vault when its settings ask for it. Blocking (runs the
/// lock sequence on the calling thread); returns once the keys are gone.
pub fn handle(app: &AppHandle, event: SystemEvent) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    let Some(store) = state.store_opt() else {
        return;
    };
    if !store.is_unlocked() || !store.is_encrypted().unwrap_or(false) {
        return;
    }
    if let Some((reason, grace)) = lock_for(event, &state.auto_lock())
        && let Err(e) = state.lock_now(reason, grace)
    {
        tracing::error!(code = e.code.as_str(), "lock on system signal failed");
    }
}

/// Starts the platform watchers (no-op where none exist).
pub fn start(app: &AppHandle) {
    #[cfg(target_os = "linux")]
    linux::start(app);
    #[cfg(any(target_os = "macos", windows))]
    native::start(app);
    #[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
    {
        let _ = app;
        for s in [
            Source::Sleep,
            Source::SessionLock,
            Source::LockedHint,
            Source::SaverWatch,
            Source::SaverService,
        ] {
            set_source(s, false);
        }
    }
}

/// Unregisters the native observers (macOS / Windows; the Linux bus watchers end with the process).
pub fn stop() {
    #[cfg(any(target_os = "macos", windows))]
    native::stop();
}

/// How long a sleep signal may hold up suspend while the lock sequence runs. The OS bounds this further (Windows
/// gives `PBT_APMSUSPEND` about two seconds); a lock still running then finishes after resume.
pub const SLEEP_WAIT: std::time::Duration = std::time::Duration::from_secs(10);

/// macOS / Windows: the safe side of [`crate::platform::watch_system_signals`].
#[cfg(any(target_os = "macos", windows))]
mod native {
    use std::sync::{Arc, Mutex, PoisonError, mpsc};

    use tauri::AppHandle;

    use super::{SLEEP_WAIT, Source, SystemEvent, handle, set_source};
    use crate::platform::{Delivery, SignalHandler, SignalWatcher, watch_system_signals};

    /// Records what one registration covers: sleep and the session's lock together (the Linux-only sources are off).
    fn registered(on: bool) {
        set_source(Source::Sleep, on);
        set_source(Source::SessionLock, on);
        for s in [Source::LockedHint, Source::SaverWatch, Source::SaverService] {
            set_source(s, false);
        }
    }

    /// The live registration, dropped (unregistered) by [`stop`].
    static WATCHER: Mutex<Option<SignalWatcher>> = Mutex::new(None);

    /// A signal for the worker, with an acknowledgement channel when the caller waits for the lock.
    type Job = (SystemEvent, Option<mpsc::SyncSender<()>>);

    pub(super) fn start(app: &AppHandle) {
        let (tx, rx) = mpsc::channel::<Job>();
        let worker_app = app.clone();
        let spawned = std::thread::Builder::new()
            .name("emp-system-signals".into())
            .spawn(move || {
                // Sequential on purpose: a sleep queued behind a screen lock is acknowledged only once that lock
                // has finished, i.e. after the keys are gone.
                for (event, done) in rx {
                    handle(&worker_app, event);
                    if let Some(done) = done {
                        let _ = done.send(());
                    }
                }
            });
        if spawned.is_err() {
            tracing::warn!("could not start the system signal worker; idle lock still applies");
            registered(false);
            return;
        }
        let handler: SignalHandler = Arc::new(move |event, delivery| {
            // Only a dedicated OS thread may be held: holding the UI main thread would stall the very flush window
            // (event delivery and IPC) that a lock already in progress is waiting on.
            if event == SystemEvent::Sleep && delivery == Delivery::MayBlock {
                let (done_tx, done_rx) = mpsc::sync_channel(1);
                if tx.send((event, Some(done_tx))).is_ok()
                    && done_rx.recv_timeout(SLEEP_WAIT).is_err()
                {
                    tracing::info!("lock still running as the system goes to sleep");
                }
            } else {
                let _ = tx.send((event, None));
            }
        });
        // AppKit observers are registered on the main thread (setup already runs there; `run_on_main_thread`
        // executes immediately in that case). Windows uses its own thread, so any thread will do.
        #[cfg(target_os = "macos")]
        if app.run_on_main_thread(move || register(handler)).is_err() {
            tracing::warn!(
                "could not reach the main thread; native sleep / screen-lock signals are off"
            );
            registered(false);
        }
        #[cfg(windows)]
        register(handler);
    }

    fn register(handler: SignalHandler) {
        match watch_system_signals(handler) {
            Ok(watcher) => {
                *WATCHER.lock().unwrap_or_else(PoisonError::into_inner) = Some(watcher);
                registered(true);
                tracing::info!("native sleep / screen-lock signals registered");
            }
            Err(e) => {
                registered(false);
                tracing::warn!(error = %e, "native sleep / screen-lock signals unavailable; idle lock still applies");
            }
        }
    }

    pub(super) fn stop() {
        // Take it out first so the lock is not held while the observers are removed.
        let watcher = WATCHER
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .take();
        if watcher.is_some() {
            registered(false);
        }
        drop(watcher);
    }
}

#[cfg(target_os = "linux")]
mod linux {
    use std::collections::{BTreeSet, HashMap};

    use tauri::AppHandle;
    use zbus::blocking::fdo::DBusProxy;
    use zbus::blocking::{Connection, MessageIterator, Proxy};
    use zbus::names::BusName;
    use zbus::zvariant::{OwnedFd, OwnedObjectPath, OwnedValue};

    use super::{Source, SystemEvent, handle, set_source};

    const LOGIND: &str = "org.freedesktop.login1";
    const LOGIND_PATH: &str = "/org/freedesktop/login1";
    const MANAGER: &str = "org.freedesktop.login1.Manager";
    const SESSION: &str = "org.freedesktop.login1.Session";
    const PROPERTIES: &str = "org.freedesktop.DBus.Properties";

    /// Runs a watcher on its own thread. The watcher marks its source on once it is subscribed; whenever it ends
    /// (no bus, no login manager, the bus went away) the source is marked off.
    fn spawn(name: &str, source: Source, f: impl FnOnce() -> zbus::Result<()> + Send + 'static) {
        let thread_name = format!("emp-{name}");
        let label = name.to_owned();
        let spawned = std::thread::Builder::new()
            .name(thread_name)
            .spawn(move || {
                if let Err(e) = f() {
                    tracing::info!(watcher = %label, error = %e, "system signal watcher stopped");
                }
                set_source(source, false);
            });
        if spawned.is_err() {
            tracing::warn!(watcher = name, "could not start a system signal watcher");
            set_source(source, false);
        }
    }

    pub(super) fn start(app: &AppHandle) {
        let a = app.clone();
        spawn("logind-sleep", Source::Sleep, move || watch_sleep(&a));
        let a = app.clone();
        spawn("logind-lock", Source::SessionLock, move || {
            watch_session_lock(&a)
        });
        let a = app.clone();
        spawn("logind-lockedhint", Source::LockedHint, move || {
            watch_locked_hint(&a)
        });
        let a = app.clone();
        spawn("screensaver", Source::SaverWatch, move || {
            watch_screensaver(&a)
        });
        spawn(
            "screensaver-service",
            Source::SaverService,
            watch_screensaver_service,
        );
    }

    /// A subscription on a bus where logind is not running would wait forever for signals nobody sends.
    fn require_logind(conn: &Connection) -> zbus::Result<()> {
        let running = DBusProxy::new(conn)?.name_has_owner(BusName::try_from(LOGIND)?)?;
        if running {
            Ok(())
        } else {
            Err(zbus::Error::Failure("logind is not running".into()))
        }
    }

    /// A `delay` sleep inhibitor: suspend waits (up to logind's `InhibitDelayMaxSec`) until the fd is closed.
    fn inhibit(manager: &Proxy<'_>) -> Option<OwnedFd> {
        match manager.call::<_, _, OwnedFd>(
            "Inhibit",
            &(
                "sleep",
                "Ultranote",
                "Locking the vault before sleep",
                "delay",
            ),
        ) {
            Ok(fd) => Some(fd),
            Err(e) => {
                tracing::info!(error = %e, "no sleep inhibitor; relying on resume detection");
                None
            }
        }
    }

    fn watch_sleep(app: &AppHandle) -> zbus::Result<()> {
        let conn = Connection::system()?;
        require_logind(&conn)?;
        let manager = Proxy::new(&conn, LOGIND, LOGIND_PATH, MANAGER)?;
        let signals = manager.receive_signal("PrepareForSleep")?;
        let mut inhibitor = inhibit(&manager);
        set_source(Source::Sleep, true);
        for msg in signals {
            let body = msg.body();
            let Ok(starting) = body.deserialize::<bool>() else {
                continue;
            };
            if starting {
                handle(app, SystemEvent::Sleep);
                // The keys are zeroized (or there was nothing to lock): let the system sleep.
                drop(inhibitor.take());
            } else if inhibitor.is_none() {
                inhibitor = inhibit(&manager);
            }
        }
        Ok(())
    }

    /// The logind session object of this process (`GetSessionByPID`, else the caller's `auto` session), checked to
    /// exist: a process outside any login session never hears its lock.
    fn session_path(conn: &Connection) -> zbus::Result<OwnedObjectPath> {
        require_logind(conn)?;
        let manager = Proxy::new(conn, LOGIND, LOGIND_PATH, MANAGER)?;
        let path = match manager
            .call::<_, _, OwnedObjectPath>("GetSessionByPID", &(std::process::id(),))
        {
            Ok(p) => p,
            Err(_) => OwnedObjectPath::try_from("/org/freedesktop/login1/session/auto")
                .map_err(zbus::Error::from)?,
        };
        let session = Proxy::new(conn, LOGIND, path.clone(), SESSION)?;
        session.get_property::<String>("Id")?;
        Ok(path)
    }

    fn watch_session_lock(app: &AppHandle) -> zbus::Result<()> {
        let conn = Connection::system()?;
        let path = session_path(&conn)?;
        let session = Proxy::new(&conn, LOGIND, path, SESSION)?;
        let signals = session.receive_signal("Lock")?;
        set_source(Source::SessionLock, true);
        for _ in signals {
            handle(app, SystemEvent::ScreenLocked);
        }
        Ok(())
    }

    fn watch_locked_hint(app: &AppHandle) -> zbus::Result<()> {
        let conn = Connection::system()?;
        let path = session_path(&conn)?;
        let props = Proxy::new(&conn, LOGIND, path, PROPERTIES)?;
        let signals = props.receive_signal("PropertiesChanged")?;
        set_source(Source::LockedHint, true);
        for msg in signals {
            let body = msg.body();
            let Ok((iface, changed, _invalidated)) =
                body.deserialize::<(String, HashMap<String, OwnedValue>, Vec<String>)>()
            else {
                continue;
            };
            if iface != SESSION {
                continue;
            }
            let locked = changed
                .get("LockedHint")
                .and_then(|v| bool::try_from(v).ok())
                .unwrap_or(false);
            if locked {
                handle(app, SystemEvent::ScreenLocked);
            }
        }
        Ok(())
    }

    fn watch_screensaver(app: &AppHandle) -> zbus::Result<()> {
        let conn = Connection::session()?;
        let rule = zbus::MatchRule::builder()
            .msg_type(zbus::message::Type::Signal)
            .member("ActiveChanged")?
            .build();
        let signals = MessageIterator::for_match_rule(rule, &conn, Some(16))?;
        set_source(Source::SaverWatch, true);
        for msg in signals {
            let Ok(msg) = msg else {
                continue;
            };
            let is_screensaver = msg
                .header()
                .interface()
                .is_some_and(|i| i.as_str().ends_with(".ScreenSaver"));
            if !is_screensaver {
                continue;
            }
            let body = msg.body();
            if body.deserialize::<bool>().unwrap_or(false) {
                handle(app, SystemEvent::ScreenLocked);
            }
        }
        Ok(())
    }

    /// A screen saver's well-known bus name: `org.freedesktop.ScreenSaver`, `org.gnome.ScreenSaver`,
    /// `org.kde.screensaver`, `org.cinnamon.ScreenSaver`, …
    pub(super) fn is_screensaver_name(name: &str) -> bool {
        name.rsplit('.')
            .next()
            .is_some_and(|last| last.eq_ignore_ascii_case("screensaver"))
    }

    /// Whether a screen saver service is on the session bus to send `ActiveChanged`, followed as services come and
    /// go (one started after Ultranote, at login, still counts).
    fn watch_screensaver_service() -> zbus::Result<()> {
        let conn = Connection::session()?;
        let dbus = DBusProxy::new(&conn)?;
        let changes = dbus.receive_name_owner_changed()?;
        let mut present: BTreeSet<String> = dbus
            .list_names()?
            .into_iter()
            .map(|n| n.to_string())
            .filter(|n| is_screensaver_name(n))
            .collect();
        set_source(Source::SaverService, !present.is_empty());
        for change in changes {
            let Ok(args) = change.args() else {
                continue;
            };
            let name = args.name().to_string();
            if !is_screensaver_name(&name) {
                continue;
            }
            if args.new_owner().is_some() {
                present.insert(name);
            } else {
                present.remove(&name);
            }
            set_source(Source::SaverService, !present.is_empty());
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use emp_store::model::AutoLock;

    #[test]
    fn signals_follow_the_auto_lock_settings() {
        let mut al = AutoLock {
            idle_minutes: Some(15),
            on_sleep: true,
            on_screen_lock: true,
            on_blur_minutes: None,
            max_session_hours: None,
        };
        assert_eq!(
            lock_for(SystemEvent::Sleep, &al),
            Some((LockReason::Sleep, false))
        );
        assert_eq!(
            lock_for(SystemEvent::ScreenLocked, &al),
            Some((LockReason::Screen, true))
        );
        al.on_sleep = false;
        al.on_screen_lock = false;
        assert_eq!(lock_for(SystemEvent::Sleep, &al), None);
        assert_eq!(lock_for(SystemEvent::ScreenLocked, &al), None);
    }

    #[test]
    fn a_trigger_is_available_only_while_a_watcher_listens() {
        // Screen lock: any one source is enough; a source still starting keeps it "checking", never "unavailable".
        assert_eq!(any_of(&[OFF, ON, CHECKING]), ON);
        assert_eq!(any_of(&[OFF, CHECKING, OFF]), CHECKING);
        assert_eq!(any_of(&[OFF, OFF, OFF]), OFF);
        // The screen saver counts only with both its watcher and a service to send the signal.
        assert_eq!(all_of(&[ON, ON]), ON);
        assert_eq!(all_of(&[ON, OFF]), OFF);
        assert_eq!(all_of(&[CHECKING, ON]), CHECKING);
        assert_eq!(all_of(&[CHECKING, OFF]), OFF);
        assert_eq!(support(ON), TriggerSupport::Available);
        assert_eq!(support(OFF), TriggerSupport::Unavailable);
        assert_eq!(support(CHECKING), TriggerSupport::Checking);
    }

    #[test]
    fn the_status_serialises_as_the_ui_reads_it() {
        let t = LockTriggers {
            sleep: TriggerSupport::Unavailable,
            screen_lock: TriggerSupport::Available,
        };
        assert_eq!(
            serde_json::to_value(t).unwrap(),
            serde_json::json!({ "sleep": "unavailable", "screenLock": "available" })
        );
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn screen_saver_services_are_recognised_by_name() {
        for n in [
            "org.freedesktop.ScreenSaver",
            "org.gnome.ScreenSaver",
            "org.kde.screensaver",
            "org.cinnamon.ScreenSaver",
        ] {
            assert!(linux::is_screensaver_name(n), "{n}");
        }
        for n in [
            "org.freedesktop.Notifications",
            ":1.42",
            "org.example.ScreenSaverHelper",
        ] {
            assert!(!linux::is_screensaver_name(n), "{n}");
        }
    }
}
