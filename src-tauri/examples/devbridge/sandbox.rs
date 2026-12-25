//! The bridge runs inside a macOS sandbox, so a test can not reach the person's own data, browser or notifications.
//!
//! The first process checks its arguments, then replaces itself with `sandbox-exec … devbridge` (same pid). Inside:
//! * nothing in the home folder can be written except the data directory (when it is there at all);
//! * the installed app's data folder can not even be read;
//! * no other program starts, so the backend's "open in the browser / Finder" calls fail harmlessly (server.rs
//!   records them instead);
//! * Notification Center is out of reach: a due reminder still sends its event, but nothing pops up on the Mac;
//! * outgoing connections are refused unless `--network` was given.

use std::os::unix::process::CommandExt;
use std::path::Path;
use std::process::Command;

/// Set for the sandboxed process; holds the per-run token (kept over the restart a backup restore makes).
pub const TOKEN_ENV: &str = "ULTRANOTE_DEVBRIDGE_TOKEN";

const PROFILE: &str = r##"(version 1)
(allow default)
(deny file-write* (subpath (param "HOME")))
(allow file-write* (subpath (param "DATA")))
(deny file-read* file-write* (subpath (string-append (param "HOME") "/Library/Application Support/com.devartin.ultranote")))
(deny process-exec*)
(allow process-exec* (literal (param "EXE")))
(deny mach-lookup (global-name-regex #"^com\.apple\.(usernot|notificationcenter)"))
"##;

const NO_NETWORK: &str = "(deny network-outbound)\n";

/// Refuses to go on unless the sandbox really is around this process: [`TOKEN_ENV`] alone, set by hand or left over in
/// a shell, must not start a bridge that can reach the person's data.
pub fn check() -> Result<(), String> {
    match Command::new("/usr/bin/true").status() {
        Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied => Ok(()),
        _ => Err(format!(
            "not inside its sandbox; start it without {TOKEN_ENV} in the environment"
        )),
    }
}

/// Replaces this process with the sandboxed bridge. Returns only when that failed.
pub fn enter(data_dir: &Path, home: &Path, network: bool, token: &str, args: &[String]) -> String {
    if !cfg!(target_os = "macos") {
        return "the bridge only runs on macOS (elsewhere scripts/e2e drives the real app)".into();
    }
    let exe = match std::env::current_exe().and_then(std::fs::canonicalize) {
        Ok(p) => p,
        Err(e) => return format!("finding this program: {e}"),
    };
    let home = match std::fs::canonicalize(home) {
        Ok(p) => p,
        Err(e) => return format!("home folder: {e}"),
    };
    let profile = format!("{PROFILE}{}", if network { "" } else { NO_NETWORK });
    let define = |k: &str, v: &Path| format!("{k}={}", v.display());
    let e = Command::new("/usr/bin/sandbox-exec")
        .args(["-D", &define("HOME", &home)])
        .args(["-D", &define("DATA", data_dir)])
        .args(["-D", &define("EXE", &exe)])
        .args(["-p", &profile])
        .arg(&exe)
        .args(args)
        // No App Nap: the bridge has no window anyone sees, and macOS would slow its timers down.
        .args(["-NSAppSleepDisabled", "YES"])
        .env(TOKEN_ENV, token)
        .exec();
    format!("starting sandbox-exec: {e}")
}
