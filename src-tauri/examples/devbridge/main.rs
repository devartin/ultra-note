//! `devbridge`: the real Ultranote backend behind a small HTTP server on 127.0.0.1, so a normal browser (Playwright)
//! can run the real front end against the real Rust code. On macOS nothing else can: WKWebView has no WebDriver.
//!
//! Development only. It is a Cargo example, so no build of the app contains it. The front end's side is
//! `src/backend/bridge.ts` (`VITE_BRIDGE=1`).
//!
//! ```text
//! cargo build -p emp-app --example devbridge
//! target/debug/examples/devbridge --data-dir /tmp/some-new-folder --port 1520 --origin-port 1521
//! ```
//!
//! ## What is real
//! Every command runs through Tauri's own dispatcher (`Webview::on_message`) on a real, off-screen `main` window: the
//! permission check, argument parsing, `Channel`s, events, jobs, the background ticker, the vault and its files.
//! [`handlers`] repeats the command list of `src/lib.rs`; [`start`] repeats its `setup`.
//!
//! ## What is not
//! Native dialogs (answered by the test, see [`server`]), printing, opening other programs, notifications and the
//! keychain (see [`sandbox`] and [`keystore`]), focus and sleep signals, the window itself, the page's
//! Content-Security-Policy, and WebKit: the page runs in whatever browser the test uses.

#![forbid(unsafe_code)]
// It only starts on a Mac, but CI also compiles it on Windows, where nothing calls the server.
#![cfg_attr(not(unix), allow(dead_code))]

mod args;
mod handlers;
mod http;
mod keystore;
#[cfg(unix)]
mod sandbox;
mod server;

use std::io::{Read, Write};
use std::net::{Ipv4Addr, TcpListener};
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::Arc;
use std::time::Duration;

use emp_lib::events::MAIN_WINDOW;
use emp_lib::state::AppState;
use emp_lib::{background, commands, logging, platform};
use tauri::{Manager, RunEvent, WebviewUrl, WebviewWindowBuilder};

use crate::args::Args;
use crate::server::{Bridge, Hub};

fn main() -> ExitCode {
    let raw: Vec<String> = std::env::args().skip(1).collect();
    if raw.iter().any(|a| a == "--help" || a == "-h") {
        println!("{}", args::USAGE);
        return ExitCode::SUCCESS;
    }
    match run(raw) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("devbridge: {e}");
            ExitCode::FAILURE
        }
    }
}

#[cfg(not(unix))]
fn run(_: Vec<String>) -> Result<(), String> {
    Err("the bridge only runs on macOS".into())
}

#[cfg(unix)]
fn run(mut raw: Vec<String>) -> Result<(), String> {
    let args = args::parse(raw.clone()).map_err(|e| format!("{e}\n\n{}", args::USAGE))?;
    let home = std::env::var_os("HOME")
        .map(PathBuf::from)
        .ok_or("HOME is not set")?;
    let data_dir = args::prepare_data_dir(&args.data_dir, &home)?;
    match std::env::var(sandbox::TOKEN_ENV) {
        Ok(token) if token.len() == 64 => {
            sandbox::check()?;
            serve(args, data_dir, token)
        }
        _ => {
            if args.port == 0 {
                // Chosen now, so a restart (after a backup restore) comes back on the same port.
                raw.extend(["--port".into(), free_port()?.to_string()]);
            }
            let mut secret = [0u8; 32];
            getrandom::getrandom(&mut secret).map_err(|e| format!("random token: {e}"))?;
            Err(sandbox::enter(
                &data_dir,
                &home,
                args.network,
                &hex::encode(secret),
                &raw,
            ))
        }
    }
}

fn free_port() -> Result<u16, String> {
    TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
        .and_then(|l| l.local_addr())
        .map(|a| a.port())
        .map_err(|e| format!("no free port: {e}"))
}

/// Writes a file that only this user can read: it holds the token.
fn write_private(file: &Path, text: &str) -> std::io::Result<()> {
    let _ = std::fs::remove_file(file);
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options.open(file)?.write_all(text.as_bytes())
}

/// Binds the port, waiting a moment for a previous process of ours to let go of it.
fn bind(port: u16) -> Result<TcpListener, String> {
    let mut tries = 0;
    loop {
        match TcpListener::bind((Ipv4Addr::LOCALHOST, port)) {
            Ok(l) => {
                l.set_nonblocking(true).map_err(|e| e.to_string())?;
                return Ok(l);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AddrInUse && tries < 50 => {
                tries += 1;
                std::thread::sleep(Duration::from_millis(100));
            }
            Err(e) => return Err(format!("port {port}: {e}")),
        }
    }
}

fn serve(args: Args, data_dir: PathBuf, token: String) -> Result<(), String> {
    platform::harden_process();
    keystore::install(data_dir.join(keystore::FILE));
    for c in commands::ALL_COMMANDS {
        if !handlers::NAMES.contains(c) {
            eprintln!(
                "devbridge: {c} is not served; add it to src-tauri/examples/devbridge/handlers.rs"
            );
        }
    }
    let listener = bind(args.port)?;
    let hub = Arc::new(Hub::default());
    let to_hub = hub.clone();
    // `test`: leave out the embedded Info.plist, which the library already links into this program.
    let mut context = tauri::generate_context!(test = true);
    // Paths Tauri derives from the identifier must never be the installed app's.
    context.config_mut().identifier = "com.devartin.ultranote.devbridge".into();

    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder.activate_ignoring_other_apps(false);
    let builder = builder
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_process::init())
        .channel_interceptor(move |_webview, callback, index, body| {
            to_hub.channel(callback.0, index, body);
            true
        })
        .setup(move |app| Ok(start(app, args, data_dir, listener, hub, token)?))
        .invoke_handler(handlers::handler());
    #[allow(unused_mut)]
    let mut app = builder.build(context).map_err(|e| e.to_string())?;
    // No Dock icon, no menu bar, never the active app.
    #[cfg(target_os = "macos")]
    app.set_activation_policy(tauri::ActivationPolicy::Accessory);
    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            let state = handle.state::<AppState>();
            if let Some(store) = state.store_opt() {
                background::snapshot_on_quit(&state);
                state.persist_net_log(&store);
                let _ = store.close();
            }
        }
    });
    Ok(())
}

/// `setup` of `src/lib.rs`, minus the window's looks and the sleep and screen-lock signals, plus the server.
fn start(
    app: &mut tauri::App,
    args: Args,
    data_dir: PathBuf,
    listener: TcpListener,
    hub: Arc<Hub>,
    token: String,
) -> Result<(), String> {
    let text = |e: &dyn std::fmt::Display| e.to_string();
    logging::init(&data_dir.join("logs"));
    logging::install_panic_hook();
    app.manage(AppState::new(app.handle(), data_dir).map_err(|e| text(&e))?);
    // The backend addresses its window (events, "is it on screen?" for live quotes), so there is one: a single
    // see-through pixel far off every display, which can not take the focus.
    let blank = url::Url::parse("about:blank").map_err(|e| text(&e))?;
    WebviewWindowBuilder::new(app, MAIN_WINDOW, WebviewUrl::External(blank))
        .title("Ultranote devbridge")
        .inner_size(1.0, 1.0)
        .position(-20_000.0, -20_000.0)
        .decorations(false)
        .resizable(false)
        .shadow(false)
        .skip_taskbar(true)
        .focused(false)
        .focusable(false)
        .incognito(true)
        .build()
        .map_err(|e| text(&e))?;

    let handle = app.handle().clone();
    std::thread::Builder::new()
        .name("emp-boot-unlock".into())
        .spawn(move || {
            handle.state::<AppState>().boot(|_| {});
            commands::lifeapp::start_upkeep(&handle);
        })
        .map_err(|e| text(&e))?;
    background::start(app.handle().clone());

    let bridge = Arc::new(Bridge::new(
        app.handle().clone(),
        hub,
        token,
        args.port,
        args.origin_ports,
    ));
    let ready = serde_json::json!({
        "port": args.port,
        "token": bridge.token,
        "instance": bridge.instance,
        "pid": std::process::id(),
    });
    let handle = app.handle().clone();
    tauri::async_runtime::spawn(async move {
        match tokio::net::TcpListener::from_std(listener) {
            Ok(l) => bridge.serve(l).await,
            Err(e) => {
                eprintln!("devbridge: {e}");
                handle.exit(1);
            }
        }
    });
    if let Some(file) = &args.ready_file {
        write_private(file, &ready.to_string()).map_err(|e| format!("--ready-file: {e}"))?;
    } else {
        println!("{ready}");
    }
    if args.exit_with_stdin {
        let handle = app.handle().clone();
        std::thread::spawn(move || {
            let _ = std::io::stdin().read_to_end(&mut Vec::new());
            handle.exit(0);
        });
    }
    Ok(())
}
