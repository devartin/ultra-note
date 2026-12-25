//! # emp-app (`emp_lib`)
//!
//! The Tauri application core of EMP: window and webview security (SPEC §9.12–§9.13), the IPC command surface
//! (§11), vault session and auto-lock (§9.9), file grants (§9.14), the `emp-asset` protocol (D-09), jobs with
//! progress channels, events (§11.4), logging without secrets (§9.23) and process hardening (§9.11).
//!
//! ## Layout
//! * [`state`] — [`state::AppState`]: the open [`emp_store::Store`], session checks, re-auth and the lock sequence.
//! * [`commands`] — one module per §11.3 group; [`commands::ALL_COMMANDS`] is the normative allowlist.
//! * [`jobs`], [`grants`], [`events`], [`autolock`], [`navigation`], [`protocol`], [`keychain`], [`clipboard`],
//!   [`logging`], [`validate`], [`error`] — the building blocks commands use.
//! * [`background`] (ticker) and [`system_events`] (native sleep / screen-lock signals) drive automatic work.
//! * [`lifecycle`] (leaving and returning), [`share`] (files in and out) and `biometric` (Face ID) are the iPhone app.
//!
//! ## Desktop and phone
//! tauri-build sets `cfg(desktop)` or `cfg(mobile)`; `mobile` means iOS, the only phone target. Commands keep their
//! names and shapes on both; one that cannot work on a phone answers `UNSUPPORTED` with a reason, never silence.
//!
//! ## Adding domain commands
//! Write the command in its `commands/<group>.rs` module, then add its path to the marked block in
//! [`run`]'s `generate_handler!`. The name must already be in [`commands::ALL_COMMANDS`] (it is the SPEC list).

#![deny(unsafe_code)]
// Not on a phone: `tauri::mobile_entry_point` writes an undocumented `start_app` next to `run`.
#![cfg_attr(desktop, warn(missing_docs))]

#[cfg(target_os = "android")]
compile_error!("the phone app is iOS only: src/platform has no Android side");

pub mod autolock;
pub mod background;
#[cfg(mobile)]
pub mod biometric;
pub mod clipboard;
pub mod commands;
pub mod error;
pub mod events;
pub mod grants;
pub mod jobs;
pub mod keychain;
pub mod lifecycle;
pub mod logging;
#[cfg(target_os = "macos")]
pub mod mac_menu;
pub mod navigation;
pub mod platform;
pub mod protocol;
pub mod share;
pub mod state;
pub mod system_events;
pub mod validate;

#[cfg(desktop)]
use tauri::WindowEvent;
use tauri::utils::config::{Csp, CspDirectiveSources};
use tauri::webview::{NewWindowResponse, PermissionResponse};
use tauri::{AppHandle, Manager, RunEvent, WebviewWindowBuilder};
#[cfg(desktop)]
use tauri_plugin_window_state::StateFlags;

use crate::events::MAIN_WINDOW;
#[cfg(desktop)]
use crate::grants::{GrantMode, GrantPurpose};
use crate::state::AppState;

/// How long to wait for `app_ready` before showing the window anyway. Every phase (first run, lock screen, shell)
/// reports ready within a few hundred milliseconds of its first render, so this only covers a frontend that failed.
pub const SHOW_FALLBACK: std::time::Duration = std::time::Duration::from_secs(2);

/// The window background for a theme setting: the theme canvas (`--bg-canvas` in `src/styles/tokens.css`, which
/// `index.html` also paints before the app loads and every first screen fills), so the native window never flashes
/// white, nor steps from another grey, before the webview's first frame. `None` for "system": the OS theme is only
/// known once the window exists.
#[must_use]
pub fn window_background(theme: &str) -> Option<tauri::window::Color> {
    match theme {
        "light" => Some(tauri::window::Color(0xf0, 0xf0, 0xf0, 0xff)),
        "dark" => Some(tauri::window::Color(0x12, 0x12, 0x12, 0xff)),
        "midnight" => Some(tauri::window::Color(0, 0, 0, 0xff)),
        _ => None,
    }
}

/// The background for the OS theme (used when the theme setting is "system").
#[must_use]
pub fn system_background(theme: tauri::Theme) -> tauri::window::Color {
    match theme {
        tauri::Theme::Dark => tauri::window::Color(0x12, 0x12, 0x12, 0xff),
        _ => tauri::window::Color(0xf0, 0xf0, 0xf0, 0xff),
    }
}

/// The persisted theme setting: from the vault's device settings, or the pending ones before a vault exists (and
/// while the vault is not open yet: [`apply_vault_theme`] corrects the window once it is).
fn boot_theme(app: &AppHandle) -> String {
    let state = app.state::<AppState>();
    state
        .store_at_start()
        .and_then(|s| s.device_settings().ok())
        .unwrap_or_else(|| state.pending_device_settings_resolved())
        .theme
}

/// Gives the (still hidden) window the background of the vault's theme once the vault is open, when it differs from
/// the one it was created with.
fn apply_vault_theme(app: &AppHandle) {
    let state = app.state::<AppState>();
    let Some(theme) = state
        .store_at_start()
        .and_then(|s| s.device_settings().ok())
        .map(|d| d.theme)
    else {
        return;
    };
    #[cfg(mobile)]
    lifecycle::apply_theme(app, &theme);
    if theme == state.pending_device_settings_resolved().theme {
        return;
    }
    if let Some(w) = app.get_webview_window(MAIN_WINDOW) {
        let color = window_background(&theme);
        // An iPhone follows the system by itself (`lifecycle`); tao calls every iPhone light.
        #[cfg(desktop)]
        let color = color.or_else(|| w.theme().ok().map(system_background));
        if let Some(color) = color {
            let _ = w.set_background_color(Some(color));
        }
    }
}

/// The origin of the isolation iframe for a build's random isolation schema.
#[must_use]
pub fn isolation_frame_origin(schema: &str, windows: bool) -> String {
    if windows {
        format!("http://{schema}.localhost")
    } else {
        format!("{schema}:")
    }
}

/// Replaces `frame-src` with exactly the isolation iframe's origin. SPEC §9.12 sets `frame-src 'none'`, which would
/// also block the isolation frame Tauri injects; this keeps every other frame blocked (D-13).
pub fn allow_isolation_frame(csp: &mut Option<Csp>, origin: &str) {
    if let Some(Csp::DirectiveMap(map)) = csp {
        map.insert(
            "frame-src".into(),
            CspDirectiveSources::List(vec![origin.to_owned()]),
        );
    }
}

fn patch_context_csp(context: &mut tauri::Context<tauri::Wry>) {
    #[allow(irrefutable_let_patterns)]
    let origin = if let tauri::Pattern::Isolation { schema, .. } = context.pattern() {
        Some(isolation_frame_origin(schema, cfg!(windows)))
    } else {
        None
    };
    if let Some(origin) = origin {
        let security = &mut context.config_mut().app.security;
        allow_isolation_frame(&mut security.csp, &origin);
        allow_isolation_frame(&mut security.dev_csp, &origin);
    }
}

#[cfg(desktop)]
pub(crate) fn focus_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(MAIN_WINDOW) {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// How long a window takes to leave full screen; hidden before that it leaves an empty black space behind.
#[cfg(target_os = "macos")]
const LEAVE_FULL_SCREEN: std::time::Duration = std::time::Duration::from_millis(900);

/// Hides the window (its close button and Cmd+W on a Mac).
#[cfg(target_os = "macos")]
pub fn hide_window(window: &tauri::Window) {
    if !window.is_fullscreen().unwrap_or(false) {
        let _ = window.hide();
        return;
    }
    let _ = window.set_fullscreen(false);
    let window = window.clone();
    std::thread::spawn(move || {
        std::thread::sleep(LEAVE_FULL_SCREEN);
        let _ = window.hide();
    });
}

/// Builds the main window from its config entry (`create: false`) with the navigation policy of §9.13.
fn create_main_window(app: &tauri::App) -> tauri::Result<()> {
    let Some(config) = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == MAIN_WINDOW)
        .cloned()
    else {
        return Err(tauri::Error::WindowNotFound);
    };
    let nav_app = app.handle().clone();
    let dev_origin = app.config().build.dev_url.clone();
    let theme = boot_theme(app.handle());
    let mut builder = WebviewWindowBuilder::from_config(app.handle(), &config)?;
    if let Some(color) = window_background(&theme) {
        builder = builder.background_color(color);
    }
    let builder = builder
        .on_navigation(move |url| {
            if navigation::is_app_url(url, dev_origin.as_ref()) {
                return true;
            }
            if matches!(url.scheme(), "http" | "https") {
                // Route web links to the confirmation flow instead of navigating the app webview.
                if let Ok(target) = navigation::classify_external(url.as_str()) {
                    let state = nav_app.state::<AppState>();
                    if let Err(e) = commands::app::request_open(&nav_app, &state, target) {
                        tracing::debug!(code = e.code.as_str(), "navigation link refused");
                    }
                }
            }
            false
        })
        .on_new_window(|_url, _features| NewWindowResponse::Deny)
        .on_download(|_webview, _event| false)
        // §9.13: every webview permission request (camera, microphone, geolocation, notifications, clipboard-read,
        // display capture, …) is denied on every platform; OS features are driven from Rust only.
        .on_permission_request(|_webview, kind| {
            tracing::debug!(kind = ?kind, "webview permission request denied");
            PermissionResponse::Deny
        });
    #[cfg(windows)]
    let builder = builder.decorations(false);
    let window = builder.build()?;
    // An iPhone follows the system by itself (`lifecycle`); tao calls every iPhone light, a white flash in the dark.
    if cfg!(desktop)
        && window_background(&theme).is_none()
        && let Ok(os) = window.theme()
    {
        let _ = window.set_background_color(Some(system_background(os)));
    }
    #[cfg(mobile)]
    lifecycle::apply_theme(app.handle(), &theme);
    Ok(())
}

/// Focus and dropped files. A phone window has neither: [`lifecycle`] follows the app instead, because pulling down
/// Control Centre or answering Face ID also takes the focus away.
#[cfg(desktop)]
fn on_window_event(window: &tauri::Window, event: &WindowEvent) {
    if window.label() != MAIN_WINDOW {
        return;
    }
    let app = window.app_handle().clone();
    match event {
        // On a Mac closing the window leaves the app in the Dock: reminders and calendar sync go on, and a click on its
        // icon brings the window back as it was (`RunEvent::Reopen`). The page saves when it loses the focus.
        #[cfg(target_os = "macos")]
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            hide_window(window);
        }
        WindowEvent::Focused(focused) => {
            let focused = *focused;
            tauri::async_runtime::spawn_blocking(move || {
                let state = app.state::<AppState>();
                state
                    .activity
                    .focus_changed(focused, std::time::Instant::now());
                // A blur limit starts (or stops) counting: the ticker recomputes its next deadline.
                background::wake();
                if focused {
                    background::on_focus_regained(&app);
                } else {
                    state.check_auto_lock(false);
                }
            });
        }
        WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, position }) => {
            let scale = window.scale_factor().unwrap_or(1.0);
            let pos = position.to_logical::<f64>(scale);
            let paths = paths.clone();
            tauri::async_runtime::spawn_blocking(move || {
                let state = app.state::<AppState>();
                if state.session().is_err() {
                    return;
                }
                let mut grants = Vec::new();
                for p in paths.into_iter().take(validate::MAX_LIST) {
                    let Ok(path) = grants::canonicalize_for(&p, GrantMode::Read) else {
                        continue;
                    };
                    // Files, and folders of notes (everything-else#7): `canonicalize_for` lets nothing else through.
                    if let Ok(g) = state
                        .grants
                        .issue(path, GrantPurpose::Drop, GrantMode::Read)
                    {
                        grants.push(g);
                    }
                }
                if !grants.is_empty() {
                    state.events.emit(
                        events::FILE_DROPPED,
                        events::FileDropped {
                            grants,
                            x: pos.x,
                            y: pos.y,
                        },
                    );
                }
            });
        }
        _ => {}
    }
}

fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let data_dir = app.path().app_data_dir()?;
    logging::init(&data_dir.join("logs"));
    logging::install_panic_hook();
    tracing::info!(
        version = env!("CARGO_PKG_VERSION"),
        platform = commands::app::platform(),
        "Ultranote starting"
    );
    #[cfg(mobile)]
    share::start();
    let state = AppState::new(app.handle(), data_dir)?;
    app.manage(state);
    create_main_window(app)?;
    // The window exists first; the vault opens after it, and an unencrypted one is unlocked (3c perf P2-9). App
    // upkeep starts after that unlock, as before, so a plain launch does not rebuild Money's figures while Home
    // loads.
    let handle = app.handle().clone();
    if let Err(e) = std::thread::Builder::new()
        .name("emp-boot-unlock".into())
        .spawn(move || {
            handle
                .state::<AppState>()
                .boot(|_| apply_vault_theme(&handle));
            commands::lifeapp::start_upkeep(&handle);
        })
    {
        tracing::error!(error = %e, "start-up unlock thread did not start");
        let handle = app.handle().clone();
        app.state::<AppState>().boot(|_| apply_vault_theme(&handle));
        commands::lifeapp::start_upkeep(app.handle());
    }
    background::start(app.handle().clone());
    system_events::start(app.handle());
    #[cfg(target_os = "macos")]
    save_before_quit(app.handle());
    #[cfg(target_os = "macos")]
    if let Err(e) = mac_menu::install(app.handle()) {
        tracing::warn!(error = %e, "the menu bar keeps its standard menus");
    }
    #[cfg(mobile)]
    lifecycle::start(app.handle());
    // The window starts hidden and is shown by `app_ready`; show it anyway if the frontend never reports ready.
    let handle = app.handle().clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(SHOW_FALLBACK).await;
        if let Some(w) = handle.get_webview_window(MAIN_WINDOW)
            && !w.is_visible().unwrap_or(true)
        {
            tracing::warn!("frontend did not report ready; showing the window");
            let _ = w.show();
        }
    });
    Ok(())
}

/// How long a quit waits for the page to save what was typed last.
pub const QUIT_GRACE: std::time::Duration = std::time::Duration::from_millis(1_500);

/// Set while macOS waits for the last saves; whoever clears it answers.
static QUIT_WAITING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Ends the wait of a quit that is under way (the page answered, or [`QUIT_GRACE`] is over). Does nothing otherwise.
pub fn finish_quit(_app: &AppHandle) {
    if QUIT_WAITING.swap(false, std::sync::atomic::Ordering::SeqCst) {
        #[cfg(target_os = "macos")]
        platform::end_now();
    }
}

/// Cmd+Q, Quit in the menu or the Dock and logging out end a Mac app without asking the window, so they would lose the
/// words typed in the last moment (saves wait up to 2 s for the typing to pause). The page gets [`QUIT_GRACE`] first.
#[cfg(target_os = "macos")]
fn save_before_quit(app: &AppHandle) {
    use std::sync::atomic::Ordering;
    let handle = app.clone();
    let installed = platform::before_quit(move || {
        let state = handle.state::<AppState>();
        let open = state
            .store_at_start()
            .is_some_and(|s| s.is_unlocked() && handle.get_webview_window(MAIN_WINDOW).is_some());
        if !open {
            return false;
        }
        if !QUIT_WAITING.swap(true, Ordering::SeqCst) {
            state
                .events
                .emit(events::APP_WILL_QUIT, serde_json::json!({}));
            let handle = handle.clone();
            std::thread::spawn(move || {
                std::thread::sleep(QUIT_GRACE);
                finish_quit(&handle);
            });
        }
        true
    });
    if let Err(error) = installed {
        tracing::warn!(%error, "quitting will not wait for the last saves");
    }
}

fn on_exit(app: &AppHandle) {
    system_events::stop();
    let state = app.state::<AppState>();
    state.clipboard.clear_if_ours(app);
    if let Some(store) = state.store_opt() {
        background::snapshot_on_quit(&state);
        state.persist_net_log(&store);
        if let Err(e) = store.close() {
            tracing::warn!(code = e.code(), "closing the vault failed");
        }
    }
    tracing::info!("Ultranote exiting");
}

/// The plugins and window handling of the desktop app.
#[cfg(desktop)]
fn platform_builder() -> tauri::Builder<tauri::Wry> {
    tauri::Builder::default()
        // Must be the first plugin: a second launch focuses the running instance instead.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            focus_main(app);
        }))
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(StateFlags::all() & !StateFlags::VISIBLE)
                .build(),
        )
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_process::init())
        .on_window_event(on_window_event)
}

/// The phone needs none of the desktop's own plugins (Cargo.toml says why, one by one).
#[cfg(mobile)]
fn platform_builder() -> tauri::Builder<tauri::Wry> {
    tauri::Builder::default()
}

/// Runs the application.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    platform::harden_process();
    let mut context = tauri::generate_context!();
    patch_context_csp(&mut context);

    let builder = platform_builder()
        // Links leave the app only through `open_external` (confirm prompt, remembered hosts); the plugin's own
        // click handler would open ⌘/Ctrl-clicked and target=_blank links without asking (ED-08).
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .register_asynchronous_uri_scheme_protocol("emp-asset", |ctx, request, responder| {
            if ctx.webview_label() != MAIN_WINDOW {
                responder.respond(
                    tauri::http::Response::builder()
                        .status(tauri::http::StatusCode::FORBIDDEN)
                        .body(Vec::new())
                        .unwrap_or_default(),
                );
                return;
            }
            let app = ctx.app_handle().clone();
            tauri::async_runtime::spawn_blocking(move || {
                let state = app.state::<AppState>();
                let store = state.store_opt();
                responder.respond(protocol::serve(store.as_ref(), &request));
            });
        })
        // Defence in depth for any webview created later: deny every web permission request (§9.13).
        .on_permission_request(|_webview, _kind| PermissionResponse::Deny)
        .setup(setup)
        .invoke_handler(tauri::generate_handler![
            // ── App, windows, network
            commands::app::app_info,
            commands::app::app_ready,
            commands::app::app_reveal_data_dir,
            commands::app::app_reveal_logs,
            commands::app::app_quit,
            commands::app::app_flushed,
            commands::app::clipboard_copy_secret,
            commands::app::clipboard_clear_secret,
            commands::app::app_set_zoom,
            commands::app::app_check_update,
            commands::app::app_install_update,
            commands::app::open_external,
            commands::app::open_external_confirm,
            commands::app::file_pick,
            commands::app::file_save_grant,
            commands::app::network_activity,
            commands::app::network_set_offline,
            // ── Vault and security
            commands::vault::vault_status,
            commands::vault::vault_open_retry,
            commands::backup::vault_open_options,
            commands::vault::vault_create,
            commands::vault::vault_unlock,
            commands::vault::vault_unlock_recovery,
            commands::vault::vault_lock,
            commands::vault::vault_activity_ping,
            commands::vault::vault_reauth,
            commands::vault::vault_set_auto_lock,
            commands::vault::vault_benchmark_kdf,
            commands::vault::vault_strengthen_kdf,
            commands::vault::vault_change_password,
            commands::vault::vault_enable_encryption,
            commands::vault::vault_disable_encryption,
            commands::vault::vault_recovery_view,
            commands::vault::vault_recovery_regenerate,
            commands::vault::vault_recovery_confirm,
            commands::vault::vault_integrity_check,
            commands::vault::vault_integrity_reseal,
            commands::vault::security_log,
            commands::vault::password_strength,
            commands::vault::password_generate,
            commands::vault::vault_recovery_save_file,
            // ── Secrets
            commands::secrets::secret_list,
            commands::secrets::secret_set,
            commands::secrets::secret_delete,
            // ── Settings and kv
            commands::settings::settings_get,
            commands::settings::settings_set_device,
            commands::settings::settings_set_vault,
            commands::settings::kv_get,
            commands::settings::kv_set,
            commands::settings::kv_get_many,
            commands::settings::settings_detect_region,
            // ── Backup and snapshots
            commands::backup::backup_create,
            commands::backup::backup_restore,
            commands::backup::snapshot_list,
            commands::backup::snapshot_now,
            commands::backup::snapshot_set_folder,
            commands::backup::snapshot_verify,
            commands::backup::snapshot_status,
            commands::backup::snapshot_set_backup_password,
            commands::backup::snapshot_choose_folder,
            commands::backup::snapshot_reveal,
            commands::backup::snapshot_grant,
            commands::backup::backup_vaults,
            commands::backup::backup_vault_open,
            // ── Workspaces
            commands::workspaces::workspace_list,
            commands::workspaces::workspace_create,
            commands::workspaces::workspace_update,
            commands::workspaces::workspace_open,
            // ── Pages and docs
            commands::pages::page_get,
            commands::pages::page_get_meta,
            commands::pages::page_create,
            commands::pages::page_update_meta,
            commands::pages::page_save_doc,
            commands::pages::page_move,
            commands::pages::page_duplicate,
            commands::pages::page_turn_into_page,
            commands::pages::page_delete,
            commands::pages::page_restore,
            commands::pages::page_purge,
            commands::pages::trash_list,
            commands::pages::trash_empty,
            commands::pages::trash_rows,
            commands::pages::trash_rows_purge,
            commands::pages::page_backlinks,
            commands::pages::page_unlinked_mentions,
            commands::pages::page_outline,
            commands::pages::page_get_block,
            commands::pages::template_list,
            commands::pages::template_apply,
            commands::pages::template_get,
            commands::pages::page_set_template,
            commands::pages::daily_note_open,
            commands::pages::page_print,
            // ── Versions
            commands::versions::version_list,
            commands::versions::version_get,
            commands::versions::version_create,
            commands::versions::version_restore,
            commands::versions::version_delete,
            // ── Assets
            commands::assets::asset_import_grants,
            commands::assets::asset_import_bytes,
            commands::assets::asset_get,
            commands::assets::asset_open_external,
            commands::assets::asset_save_as,
            commands::assets::asset_import_url,
            // ── Search
            commands::search::search_query,
            commands::search::search_status,
            commands::search::search_reindex,
            // ── Reminders and jobs
            commands::reminders::reminder_list,
            commands::reminders::reminder_upsert,
            commands::reminders::reminder_delete,
            commands::reminders::reminder_snooze,
            commands::reminders::job_list,
            commands::reminders::job_cancel,
            // ── BEGIN DOMAIN COMMANDS ─────────────────────────────────────────────────────────────────────────
            // Domain team: append `commands::<group>::<command>,` lines here (db, sheet, lifeapp, finance,
            // portfolio, tax, market, google, ics, import, export). Names must be in `commands::ALL_COMMANDS`.
            // ── Databases
            commands::db::db_create,
            commands::db::db_get_schema,
            commands::db::db_update,
            commands::db::db_duplicate,
            commands::db::db_property_create,
            commands::db::db_property_update,
            commands::db::db_property_convert,
            commands::db::db_property_delete,
            commands::db::db_property_reorder,
            commands::db::db_select_option_upsert,
            commands::db::db_select_option_delete,
            commands::db::db_query,
            commands::db::db_query_range,
            commands::db::db_chart_data,
            commands::db::db_row_get,
            commands::db::db_rows_preview,
            commands::db::db_row_create,
            commands::db::db_rows_update,
            commands::db::db_rows_delete,
            commands::db::db_rows_restore,
            commands::db::db_rows_move,
            commands::db::db_rows_duplicate,
            commands::db::db_view_create,
            commands::db::db_view_update,
            commands::db::db_view_delete,
            commands::db::db_view_reorder,
            commands::db::db_view_restore,
            commands::db::db_relation_options,
            commands::db::db_formula_check,
            commands::db::db_import_csv,
            commands::db::db_import_preview,
            commands::db::db_export,
            commands::db::row_secret_reveal,
            // ── Import
            commands::import::import_detect,
            commands::import::import_markdown,
            commands::import::import_notion,
            commands::import::import_ics,
            commands::import::import_undo,
            // ── ICS
            commands::ics::ics_export,
            commands::ics::ics_calendar_list,
            commands::ics::ics_calendar_rename,
            commands::ics::ics_calendar_remove,
            // ── Markets
            commands::market::market_providers,
            commands::market::market_provider_configure,
            commands::market::market_provider_test,
            commands::market::market_search,
            commands::market::market_quotes,
            commands::market::market_bars,
            commands::market::market_indicators,
            commands::market::market_subscribe,
            commands::market::market_unsubscribe,
            commands::market::watchlist_list,
            commands::market::watchlist_save,
            commands::market::fx_rates,
            // ── Sheets
            commands::sheet::sheet_workbook_create,
            commands::sheet::sheet_workbook_get,
            commands::sheet::sheet_get_range,
            commands::sheet::sheet_get_cell,
            commands::sheet::sheet_set_cells,
            commands::sheet::sheet_set_style,
            commands::sheet::sheet_clear,
            commands::sheet::sheet_insert,
            commands::sheet::sheet_delete_span,
            commands::sheet::sheet_resize,
            commands::sheet::sheet_merge,
            commands::sheet::sheet_freeze,
            commands::sheet::sheet_copy,
            commands::sheet::sheet_paste,
            commands::sheet::sheet_fill,
            commands::sheet::sheet_sort,
            commands::sheet::sheet_find,
            commands::sheet::sheet_replace,
            commands::sheet::sheet_add,
            commands::sheet::sheet_update,
            commands::sheet::sheet_remove,
            commands::sheet::sheet_reorder,
            commands::sheet::sheet_named_range_set,
            commands::sheet::sheet_cond_format_set,
            commands::sheet::sheet_list_set,
            commands::sheet::sheet_list_values,
            commands::sheet::sheet_table_at,
            commands::sheet::sheet_version_preview,
            commands::sheet::sheet_chart_set,
            commands::sheet::sheet_undo,
            commands::sheet::sheet_redo,
            commands::sheet::sheet_eval,
            commands::sheet::sheet_selection_stats,
            commands::sheet::sheet_functions,
            commands::sheet::sheet_lint,
            commands::sheet::sheet_import_file,
            commands::sheet::sheet_export,
            commands::sheet::sheet_to_database,
            // ── Life apps
            commands::lifeapp::lifeapp_list,
            commands::lifeapp::lifeapp_manifest,
            commands::lifeapp::lifeapp_recommend,
            commands::lifeapp::lifeapp_preview,
            commands::lifeapp::lifeapp_install,
            commands::lifeapp::lifeapp_instances,
            commands::lifeapp::lifeapp_tuneup_preview,
            commands::lifeapp::lifeapp_tuneup_apply,
            commands::lifeapp::lifeapp_detach,
            commands::lifeapp::lifeapp_uninstall,
            commands::lifeapp::lifeapp_metrics,
            commands::lifeapp::lifeapp_insights,
            commands::lifeapp::lifeapp_insight_mute,
            commands::lifeapp::lifeapp_sample_data,
            commands::lifeapp::lifeapp_checklist_tick,
            commands::lifeapp::lifeapp_event,
            commands::lifeapp::lifeapp_add_workbook,
            commands::lifeapp::lifeos_today,
            commands::lifeapp::lifeos_lists,
            commands::lifeapp::habits_view,
            // ── Finance
            commands::finance::finance_overview,
            commands::finance::finance_networth_series,
            commands::finance::finance_spending_breakdown,
            commands::finance::finance_cashflow_sankey,
            commands::finance::finance_budget_month,
            commands::finance::finance_budget_assign,
            commands::finance::finance_import_start,
            commands::finance::finance_import_preview,
            commands::finance::finance_import_commit,
            commands::finance::finance_rules_list,
            commands::finance::finance_rule_upsert,
            commands::finance::finance_rule_delete,
            commands::finance::finance_rules_apply,
            commands::finance::finance_recurring_detect,
            commands::finance::finance_recurring_accept,
            commands::finance::finance_debt_plan,
            commands::finance::finance_forecast,
            commands::finance::finance_amortization,
            commands::finance::finance_goal_plan,
            commands::finance::finance_ledger,
            commands::finance::finance_txns_query,
            commands::finance::finance_txns_update,
            commands::finance::finance_txn_create,
            commands::finance::finance_txn_split,
            commands::finance::finance_reconcile,
            commands::finance::finance_goal_upsert,
            commands::finance::finance_budget_assign_many,
            commands::finance::finance_account_create,
            commands::finance::finance_txns_delete,
            commands::finance::edit::finance_account_update,
            commands::finance::edit::finance_category_upsert,
            commands::finance::edit::finance_category_delete,
            commands::finance::edit::finance_recurring_upsert,
            commands::finance::edit::finance_txn_link_transfer,
            commands::finance::history::finance_category_history,
            commands::finance::payees::finance_payee_rename,
            // ── Tax
            commands::tax::tax_packs,
            commands::tax::tax_estimate,
            commands::tax::tax_quarterly_plan,
            commands::tax::tax_records,
            commands::tax::tax_doc_status,
            commands::tax::tax_payment_record,
            commands::tax::tax_deduction_add,
            // ── Portfolio
            commands::portfolio::portfolio_rebuild,
            commands::portfolio::portfolio_summary,
            commands::portfolio::portfolio_performance,
            commands::portfolio::portfolio_rebalance_plan,
            commands::portfolio::portfolio_dividends,
            commands::portfolio::portfolio_realized,
            commands::portfolio::portfolio_book,
            commands::portfolio::portfolio_trade,
            commands::portfolio::portfolio_trade_delete,
            commands::portfolio::portfolio_account_create,
            commands::portfolio::broker::portfolio_import_preview,
            commands::portfolio::broker::portfolio_import_commit,
            commands::portfolio::broker::portfolio_import_undo,
            // ── Export
            commands::export::export_pages,
            commands::export::export_everything,
            // ── Google and calendars
            commands::google::google_status,
            commands::google::google_set_client,
            commands::google::google_connect,
            commands::google::google_disconnect,
            commands::google::gcal_calendars,
            commands::google::gcal_set_sync,
            commands::google::gcal_sync_now,
            commands::google::calendar_events,
            commands::google::gdocs_import,
            commands::google::gdocs_export,
            commands::google::gsheets_import,
            commands::google::gsheets_export,
            // ── Performance (3c): Home's Money line from a snapshot
            commands::finance::finance_glance,
            // ── Performance (3c): the first screen settled; the vault's post-unlock jobs may start
            commands::app::app_settled,
            // ── Markets, batched (3d): names and sparkline bars for many symbols at once
            commands::market::market_symbols,
            commands::market::market_bars_batch,
            // ── Recent pages (fix1): the shell records a visit to a page, spreadsheet or database
            commands::workspaces::workspace_touch_recent,
            // ── Sheet charts and filter (fix2)
            commands::sheet::sheet_chart_data,
            commands::sheet::sheet_chart_suggest,
            commands::sheet::sheet_filter_set,
            commands::sheet::sheet_filter_values,
            // ── Sheet charts moved together (fix2b): a chart and the ones it pushes along, one undo step
            commands::sheet::sheet_chart_move,
            // ── Workspaces (1.0): deletes a workspace and everything in it
            commands::workspaces::workspace_delete,
            // ── END DOMAIN COMMANDS ───────────────────────────────────────────────────────────────────────────
            // ── Phone only (`commands::PHONE_COMMANDS`)
            #[cfg(mobile)]
            commands::phone::vault_biometric,
            #[cfg(mobile)]
            commands::phone::vault_biometric_set,
            #[cfg(mobile)]
            commands::phone::vault_unlock_biometric,
            #[cfg(mobile)]
            commands::phone::phone_haptic,
            #[cfg(mobile)]
            commands::phone::phone_export_grant,
            #[cfg(mobile)]
            commands::phone::phone_share,
        ]);

    let app = match builder.build(context) {
        Ok(app) => app,
        Err(e) => {
            tracing::error!(error = %e, "failed to start");
            eprintln!("Ultranote failed to start: {e}");
            std::process::exit(1);
        }
    };
    app.run(|handle, event| match event {
        RunEvent::Exit => on_exit(handle),
        // The Dock icon (or opening the app again) while the window is closed.
        #[cfg(target_os = "macos")]
        RunEvent::Reopen {
            has_visible_windows: false,
            ..
        } => focus_main(handle),
        // A backup opened from AirDrop or Files while the app runs: iOS has put a copy in the inbox.
        #[cfg(mobile)]
        RunEvent::Opened { .. } => {
            let app = handle.clone();
            tauri::async_runtime::spawn_blocking(move || share::announce_incoming(&app));
        }
        _ => {}
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    #[test]
    fn isolation_origin_per_platform() {
        assert_eq!(
            isolation_frame_origin("isolation-abc", false),
            "isolation-abc:"
        );
        assert_eq!(
            isolation_frame_origin("isolation-abc", true),
            "http://isolation-abc.localhost"
        );
    }

    #[test]
    fn frame_src_only_allows_isolation() {
        let mut map = HashMap::new();
        map.insert(
            "frame-src".to_owned(),
            CspDirectiveSources::Inline("'none'".into()),
        );
        map.insert(
            "child-src".to_owned(),
            CspDirectiveSources::Inline("'none'".into()),
        );
        let mut csp = Some(Csp::DirectiveMap(map));
        allow_isolation_frame(&mut csp, "isolation-x:");
        let s = csp.unwrap().to_string();
        assert!(s.contains("frame-src isolation-x:"), "{s}");
        assert!(s.contains("child-src 'none'"), "{s}");
        assert!(!s.contains("frame-src 'none'"), "{s}");
    }

    #[test]
    fn window_background_matches_the_boot_paint() {
        // index.html paints the chassis (html{background:#f0f0f0} / dark #121212 / midnight #000000) before the app
        // loads; tokens.css defines the same `--bg-window`.
        let html =
            std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../index.html")).unwrap();
        let tokens = std::fs::read_to_string(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../src/styles/tokens.css"
        ))
        .unwrap();
        for (theme, hex) in [
            ("light", "#f0f0f0"),
            ("dark", "#121212"),
            ("midnight", "#000000"),
        ] {
            assert!(html.contains(hex), "{theme} {hex}");
            assert!(
                tokens.contains(&format!("--bg-window: {hex}")),
                "{theme} {hex}"
            );
            assert!(window_background(theme).is_some(), "{theme}");
        }
        let tauri::window::Color(r, g, b, a) = window_background("dark").unwrap();
        assert_eq!((r, g, b, a), (0x12, 0x12, 0x12, 0xff));
        let tauri::window::Color(r, g, b, _) = window_background("light").unwrap();
        assert_eq!((r, g, b), (0xf0, 0xf0, 0xf0));
        assert!(window_background("system").is_none());
        let tauri::window::Color(r, ..) = system_background(tauri::Theme::Light);
        assert_eq!(r, 0xf0);
        assert!(SHOW_FALLBACK <= std::time::Duration::from_secs(2));
    }

    /// `tauri.conf.json` with `tauri.ios.conf.json` merged in, as tauri-build and the CLI do (RFC 7396).
    fn ios_config() -> serde_json::Value {
        fn merge(base: &mut serde_json::Value, patch: serde_json::Value) {
            match (base, patch) {
                (serde_json::Value::Object(b), serde_json::Value::Object(p)) => {
                    for (k, v) in p {
                        merge(b.entry(k).or_insert(serde_json::Value::Null), v);
                    }
                }
                (b, p) => *b = p,
            }
        }
        let read = |file: &str| {
            let path = format!("{}/{file}", env!("CARGO_MANIFEST_DIR"));
            serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
        };
        let mut v = read("tauri.conf.json");
        merge(&mut v, read("tauri.ios.conf.json"));
        v
    }

    #[test]
    fn ios_config_is_the_same_app_with_a_phone_window() {
        let v = ios_config();
        // Tauri itself must accept the merged file.
        let config: tauri::utils::config::Config = serde_json::from_value(v.clone()).unwrap();
        assert_eq!(config.identifier, "com.devartin.ultranote");
        assert_eq!(config.bundle.ios.minimum_system_version, "16.0");
        assert_eq!(v["productName"], "Ultranote");
        // The phone page is a different build: it must not end up in, or come from, the desktop's `dist`.
        assert_eq!(v["build"]["frontendDist"], "dist-ios");
        for hook in ["beforeBuildCommand", "beforeDevCommand"] {
            let cmd = v["build"][hook].as_str().unwrap();
            assert!(cmd.starts_with("VITE_PHONE=only "), "{hook}: {cmd}");
        }
        let windows = &config.app.windows;
        assert_eq!(windows.len(), 1);
        let w = &windows[0];
        assert_eq!(w.label, events::MAIN_WINDOW);
        assert!(!w.create && w.devtools == Some(false));
        // Visible from the start (there is no hidden window to wait for), no keyboard bar, and no link previews: they
        // would load pages past the network guard.
        assert!(w.visible && w.disable_input_accessory_view && !w.allow_link_preview);
        // Only the phone's capability, and the desktop's security settings unchanged.
        assert_eq!(
            v["app"]["security"]["capabilities"],
            serde_json::json!(["mobile"])
        );
        let desktop: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        for k in ["pattern", "csp", "assetProtocol", "freezePrototype"] {
            assert_eq!(
                v["app"]["security"][k], desktop["app"]["security"][k],
                "{k}"
            );
        }
    }

    #[test]
    fn ios_plist_explains_itself() {
        let plist = include_str!("../Info.ios.plist");
        for key in [
            "NSFaceIDUsageDescription",
            "NSPhotoLibraryUsageDescription",
            "UIApplicationSceneManifest",
            "UTExportedTypeDeclarations",
            "CFBundleDocumentTypes",
        ] {
            assert!(plist.contains(&format!("<key>{key}</key>")), "{key}");
        }
        assert!(plist.contains(&format!("<string>{}</string>", share::BACKUP_EXTENSION)));
        // An export declaration is the publisher's to make, not ours.
        assert!(!plist.contains("<key>ITSAppUsesNonExemptEncryption</key>"));
    }

    #[test]
    fn release_config_matches_spec() {
        let raw = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/tauri.conf.json"))
            .unwrap();
        let v: serde_json::Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(v["productName"], "Ultranote");
        assert_eq!(v["identifier"], "com.devartin.ultranote");
        let w = &v["app"]["windows"][0];
        assert_eq!(w["title"], "Ultranote");
        assert_eq!(
            (w["width"].as_u64(), w["height"].as_u64()),
            (Some(1280), Some(820))
        );
        assert_eq!(
            (w["minWidth"].as_u64(), w["minHeight"].as_u64()),
            (Some(800), Some(560))
        );
        let sec = &v["app"]["security"];
        assert_eq!(sec["pattern"]["use"], "isolation");
        // Freezing Object.prototype breaks React, decimal.js-light and TipTap at module init in WebKit (they assign
        // `toString`/`valueOf` on plain prototype objects), which crashed Home and most life apps in 0.3.0. The
        // isolation pattern and the strict CSP below remain the defence against injected script.
        assert_eq!(sec["freezePrototype"], false);
        assert_eq!(sec["assetProtocol"]["enable"], false);
        let csp = sec["csp"].to_string();
        assert!(
            !csp.contains("localhost:"),
            "release CSP must not contain dev origins"
        );
        assert!(!csp.contains("unsafe-eval"));
        assert_eq!(sec["csp"]["script-src"], "'self'");
        assert_eq!(sec["csp"]["connect-src"], "ipc: http://ipc.localhost");
        assert_eq!(v["bundle"]["macOS"]["minimumSystemVersion"], "12.0");
        let targets: Vec<&str> = v["bundle"]["targets"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|t| t.as_str())
            .collect();
        for t in ["app", "dmg", "nsis", "msi", "deb", "rpm", "appimage"] {
            assert!(targets.contains(&t), "{t}");
        }
    }
}
