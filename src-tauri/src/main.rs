// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
#![forbid(unsafe_code)]

// The platform's allocator: a paired A/B on the release build with the 20k-transaction vault (fix 2C) showed no
// clear win for mimalloc (cold ledger build, Money after Home and idle CPU level, unlock and idle memory better
// without it), so the app does without the extra dependency.
fn main() {
    emp_lib::run()
}
