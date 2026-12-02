// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
#![forbid(unsafe_code)]

/// Every Rust allocation of the app goes through mimalloc instead of the platform's malloc. Opening a vault's data
/// is allocation-bound: a cold Money ledger decodes 20,000 transactions into small strings and maps on several
/// threads at once, and with glibc's malloc that build took about a quarter more CPU time (fix1 r4, measured on the
/// desktop app).
#[global_allocator]
static GLOBAL: mimalloc::MiMalloc = mimalloc::MiMalloc;

fn main() {
    emp_lib::run()
}
