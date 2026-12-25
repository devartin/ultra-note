//! Platform-specific process hardening (SPEC §9.11) and native sleep / screen-lock signals (SPEC §9.9, see
//! [`crate::system_events`]). The only module allowed to use `unsafe` (FFI calls).
#![allow(unsafe_code)]

/// Applies best-effort process hardening. Failures are logged, never fatal.
///
/// * Linux: `prctl(PR_SET_DUMPABLE, 0)` (no ptrace attach by same-user processes, no core dumps) and
///   `setrlimit(RLIMIT_CORE, 0)`.
/// * macOS and iOS: `setrlimit(RLIMIT_CORE, 0)`; the hardened runtime (macOS) is applied at signing time.
/// * Windows: `SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX)`.
pub fn harden_process() {
    #[cfg(target_os = "linux")]
    {
        // SAFETY: prctl with PR_SET_DUMPABLE takes plain integer arguments and has no memory side effects.
        let rc = unsafe { libc::prctl(libc::PR_SET_DUMPABLE, 0, 0, 0, 0) };
        if rc != 0 {
            tracing::warn!("prctl(PR_SET_DUMPABLE) failed");
        }
    }
    #[cfg(unix)]
    {
        let limit = libc::rlimit {
            rlim_cur: 0,
            rlim_max: 0,
        };
        // SAFETY: `limit` is a valid, initialised rlimit that outlives the call.
        let rc = unsafe { libc::setrlimit(libc::RLIMIT_CORE, &limit) };
        if rc != 0 {
            tracing::warn!("setrlimit(RLIMIT_CORE) failed");
        }
    }
    #[cfg(windows)]
    {
        use windows_sys::Win32::System::Diagnostics::Debug::{
            SEM_FAILCRITICALERRORS, SEM_NOGPFAULTERRORBOX, SetErrorMode,
        };
        // SAFETY: SetErrorMode only changes the process error mode flags.
        unsafe {
            SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX);
        }
    }
}

/// Whether core dumps are disabled for this process (unix only; used by tests and diagnostics).
#[cfg(unix)]
#[must_use]
pub fn core_dumps_disabled() -> bool {
    let mut limit = libc::rlimit {
        rlim_cur: 1,
        rlim_max: 1,
    };
    // SAFETY: `limit` is a valid out-parameter.
    let rc = unsafe { libc::getrlimit(libc::RLIMIT_CORE, &mut limit) };
    rc == 0 && limit.rlim_cur == 0
}

// ── iPhone ──────────────────────────────────────────────────────────────────────────────────────────────────────

#[cfg(mobile)]
pub mod ios;

/// Time since the device started, **including** the time it slept. [`std::time::Instant`] stops while an iPhone (or a
/// Mac) sleeps, so it cannot say how long the app was away.
#[cfg(any(mobile, all(test, target_vendor = "apple")))]
#[must_use]
pub fn continuous_time() -> std::time::Duration {
    let mut t = libc::timespec {
        tv_sec: 0,
        tv_nsec: 0,
    };
    // SAFETY: `t` is a valid out-parameter. On Apple systems CLOCK_MONOTONIC_RAW keeps counting during sleep.
    let rc = unsafe { libc::clock_gettime(libc::CLOCK_MONOTONIC_RAW, &mut t) };
    if rc != 0 {
        return std::time::Duration::ZERO;
    }
    std::time::Duration::new(
        u64::try_from(t.tv_sec).unwrap_or(0),
        u32::try_from(t.tv_nsec).unwrap_or(0),
    )
}

/// Installed memory in bytes (`hw.memsize`), a little less than the advertised size on iPhones.
#[cfg(any(mobile, all(test, target_vendor = "apple")))]
#[must_use]
pub fn physical_memory() -> Option<u64> {
    let mut bytes = 0u64;
    let mut len = size_of::<u64>();
    // SAFETY: `bytes` and `len` are valid out-parameters of the size `hw.memsize` has (64 bits); nothing is set.
    let rc = unsafe {
        libc::sysctlbyname(
            c"hw.memsize".as_ptr(),
            (&raw mut bytes).cast(),
            &mut len,
            std::ptr::null_mut(),
            0,
        )
    };
    (rc == 0 && bytes > 0).then_some(bytes)
}

// ── Native sleep / screen-lock signals (SPEC §9.9) ──────────────────────────────────────────────────────────────

#[cfg(target_os = "macos")]
mod macos;
#[cfg(windows)]
mod windows;

/// How the OS thread that delivers a signal may be treated by the [`SignalHandler`].
#[cfg(any(target_os = "macos", windows))]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Delivery {
    /// A dedicated signal thread (the IOKit power thread on macOS, the signal window's thread on Windows). The OS
    /// waits for the call to return before it suspends, so a
    /// [`SystemEvent::Sleep`](crate::system_events::SystemEvent::Sleep) handler should return only once the vault
    /// is locked (or a bounded wait elapsed).
    MayBlock,
    /// The UI main thread (AppKit observers). The handler must return at once: the lock's flush window (the
    /// `vault:will-lock` event and the UI's final saves) needs that thread to keep running.
    MustNotBlock,
}

/// Receives native power / session signals on an OS-owned thread, described by the [`Delivery`].
#[cfg(any(target_os = "macos", windows))]
pub type SignalHandler =
    std::sync::Arc<dyn Fn(crate::system_events::SystemEvent, Delivery) + Send + Sync + 'static>;

/// A live registration for native sleep / screen-lock signals. Dropping it unregisters every observer.
#[cfg(any(target_os = "macos", windows))]
pub struct SignalWatcher {
    #[cfg(target_os = "macos")]
    _inner: macos::Watcher,
    #[cfg(windows)]
    _inner: windows::Watcher,
}

/// Registers for the platform's sleep and screen-lock signals and forwards them to `handler`.
///
/// * macOS: IOKit `IORegisterForSystemPower` on a dedicated thread with its own run loop
///   (`kIOMessageSystemWillSleep` → `Sleep`, acknowledged with `IOAllowPowerChange` once the handler returns);
///   `NSWorkspaceScreensDidSleepNotification` and `NSWorkspaceSessionDidResignActiveNotification` (fast user
///   switching) on the shared workspace's notification center, and the distributed `com.apple.screenIsLocked`
///   (→ `ScreenLocked`). `NSWorkspaceWillSleepNotification` (→ `Sleep`, not waited for) is observed only when
///   IOKit registration fails. Must be called on the main thread (the distributed notification is delivered
///   through the registering thread's run loop).
/// * Windows: a message-only window on a dedicated thread with its own message loop, registered with
///   `RegisterSuspendResumeNotification` (`WM_POWERBROADCAST` / `PBT_APMSUSPEND` → `Sleep`) and
///   `WTSRegisterSessionNotification` (`WTS_SESSION_LOCK`, `WTS_CONSOLE_DISCONNECT`, `WTS_REMOTE_DISCONNECT` →
///   `ScreenLocked`).
///
/// # Errors
/// A human-readable reason when nothing could be registered (the caller logs it; idle lock still works).
#[cfg(any(target_os = "macos", windows))]
pub fn watch_system_signals(handler: SignalHandler) -> Result<SignalWatcher, String> {
    #[cfg(target_os = "macos")]
    let inner = macos::watch(handler)?;
    #[cfg(windows)]
    let inner = windows::watch(handler)?;
    Ok(SignalWatcher { _inner: inner })
}

/// Asks `ask` before macOS ends the app (Cmd+Q, the Dock, logging out); `true` makes it wait for [`end_now`]. Main
/// thread.
///
/// # Errors
/// Why it could not be installed; the app then ends at once, as before.
#[cfg(target_os = "macos")]
pub fn before_quit(ask: impl Fn() -> bool + Send + Sync + 'static) -> Result<(), String> {
    macos::before_quit(Box::new(ask))
}

/// Lets macOS end the app now (after [`before_quit`] made it wait).
#[cfg(target_os = "macos")]
pub fn end_now() {
    macos::end_now();
}

/// Copies a secret so that clipboard managers skip it; the result says later whether it is still there.
#[cfg(target_os = "macos")]
#[must_use]
pub fn copy_concealed(text: &str) -> Option<isize> {
    macos::copy_concealed(text)
}

/// Empties the clipboard if nothing else was copied since [`copy_concealed`].
#[cfg(target_os = "macos")]
#[must_use]
pub fn clear_copied(count: isize) -> bool {
    macos::clear_copied(count)
}

/// Runs a signal handler without letting a panic unwind into OS code (which would abort the process).
#[cfg(any(target_os = "macos", windows))]
fn deliver(handler: &SignalHandler, event: crate::system_events::SystemEvent, delivery: Delivery) {
    let result =
        std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| handler(event, delivery)));
    if result.is_err() {
        tracing::error!(?event, "system signal handler panicked");
    }
}

#[cfg(all(test, target_vendor = "apple"))]
mod tests {
    use super::*;

    #[test]
    fn device_facts_are_plausible() {
        let a = continuous_time();
        std::thread::sleep(std::time::Duration::from_millis(5));
        let b = continuous_time();
        assert!(b > a && b - a < std::time::Duration::from_secs(60));
        assert!(physical_memory().unwrap() >= 1 << 30);
    }
}
