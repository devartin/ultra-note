//! Google and calendar commands (SPEC §9.19, §11.3 "Google and calendars", §17.1).
//!
//! * **Client and accounts.** The OAuth client (Desktop app id + optional secret) is a vault secret with provider
//!   `google-client`; every connected account is a secret with provider `google` holding the refresh token, granted
//!   scopes, e-mail and status. Access tokens live only in memory ([`GoogleSession`] per account, dropped on lock).
//! * **Connect** runs the installed-app flow (loopback listener, PKCE, state) from Rust; the browser is opened with
//!   the system opener. `invalid_grant` marks the account `reauth_required`.
//! * **Calendar.** Selected calendars sync incrementally (sync tokens) into the encrypted kv cache (`gcal.*`);
//!   `calendar_events` reads the cache offline, together with imported ICS calendars and dated database rows shown in
//!   calendar views. `sync:status` reports progress (§11.4).
//! * **Docs / Sheets** import into pages, workbooks or databases and export through `drive.file`.

use std::collections::{BTreeMap, HashMap};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock};

use chrono::{DateTime, NaiveDate, Utc};
use emp_integrations::google::GoogleSession;
use emp_integrations::google::calendar::{GcalCalendar, GcalEvent, list_calendars, sync_events};
use emp_integrations::google::sheets::{ExportCell, ExportSheet};
use emp_integrations::oauth::{ClientCredentials, ConnectOptions, GoogleFeature, GoogleOAuth};
use emp_integrations::{IntegrationError, SecretString};
use emp_store::model::{PageCreate, PageKind, PageMeta, SecretKind};
use emp_store::{Store, chrono_tz};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::{AppHandle, Manager, State, Webview};
use tauri_plugin_opener::OpenerExt;

use super::ics::CalendarEventDto;
use super::import::cancelled_or;
use super::job_sink;
use crate::error::{ApiError, ApiResult, ErrorCode};
use crate::jobs::{JobCtx, JobRef};
use crate::state::{AppState, blocking};
use crate::validate;

/// Secret provider of the OAuth client.
pub const CLIENT_PROVIDER: &str = "google-client";
/// Secret provider of connected accounts.
pub const ACCOUNT_PROVIDER: &str = "google";
/// kv namespace of calendar sync settings and tokens.
pub const SYNC_NS: &str = "gcal.sync";
/// kv namespace of cached events.
pub const EVENTS_NS: &str = "gcal.events";
/// kv namespace of cached calendar lists.
pub const CALENDARS_NS: &str = "gcal.calendars";
/// Sync-link provider for exported docs.
pub const DOCS_LINK: &str = "gdocs";
/// Sync-link provider for exported sheets.
pub const SHEETS_LINK: &str = "gsheets";
/// Events returned by `calendar_events`.
pub const MAX_EVENTS: usize = 10_000;
/// Calendars synced per account.
pub const MAX_CALENDARS: usize = 50;
/// Formula cells read back for a Sheets export (others export as values).
pub const MAX_EXPORT_FORMULAS: usize = 5_000;

fn google_hosts() -> Vec<String> {
    use emp_integrations::netguard::{ConnectorId, HostPolicy};
    match ConnectorId::Google.host_policy() {
        HostPolicy::Exact(h) => h.iter().map(|x| (*x).to_owned()).collect(),
        HostPolicy::AnyPublic => Vec::new(),
    }
}

fn now_ms() -> i64 {
    Utc::now().timestamp_millis()
}

// ───────────────────────────────────────────────────────────────────────────── client and accounts

/// Stored account data (inside the `google` secret).
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountData {
    /// Refresh token.
    #[serde(default)]
    pub refresh_token: String,
    /// Granted scopes.
    #[serde(default)]
    pub scopes: Vec<String>,
    /// E-mail (account label).
    #[serde(default)]
    pub email: String,
    /// OpenID subject.
    #[serde(default)]
    pub subject: String,
    /// Connected at.
    #[serde(default)]
    pub connected_at: i64,
    /// `ok` | `reauth_required`.
    #[serde(default)]
    pub status: String,
    /// Disconnected with its calendar events kept (see [`disconnect_local`]): no token and no permissions, hidden
    /// from `google_status().accounts` and never synced, but its saved events stay in Calendar and search.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub kept: bool,
}

/// `GoogleAccount` (§11.3).
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GoogleAccountDto {
    /// Account id (the secret id).
    pub id: String,
    /// E-mail.
    pub email: String,
    /// Granted scopes.
    pub scopes: Vec<String>,
    /// Connected at.
    pub connected_at: i64,
    /// `ok` | `reauth_required`.
    pub status: String,
}

fn dto(id: &str, d: &AccountData) -> GoogleAccountDto {
    GoogleAccountDto {
        id: id.to_owned(),
        email: d.email.clone(),
        scopes: d.scopes.clone(),
        connected_at: d.connected_at,
        status: if d.status.is_empty() {
            "ok".into()
        } else {
            d.status.clone()
        },
    }
}

fn client(store: &Store) -> ApiResult<Option<ClientCredentials>> {
    let Some(info) = store.secret_find(CLIENT_PROVIDER)?.into_iter().next() else {
        return Ok(None);
    };
    let (data, _) = store.secret_data(&info.id)?;
    let id = data
        .get("clientId")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned();
    if id.is_empty() {
        return Ok(None);
    }
    Ok(Some(ClientCredentials {
        client_id: id,
        client_secret: data
            .get("clientSecret")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(SecretString::from),
    }))
}

fn accounts(store: &Store) -> ApiResult<Vec<(String, AccountData)>> {
    let mut out = Vec::new();
    for info in store.secret_find(ACCOUNT_PROVIDER)? {
        if info.kind != SecretKind::Oauth {
            continue;
        }
        let (data, _) = store.secret_data(&info.id)?;
        if let Ok(d) = serde_json::from_value::<AccountData>(data) {
            out.push((info.id, d));
        }
    }
    Ok(out)
}

fn account(store: &Store, id: &str) -> ApiResult<AccountData> {
    accounts(store)?
        .into_iter()
        .find(|(i, _)| i == id)
        .map(|(_, d)| d)
        .ok_or_else(|| {
            ApiError::new(
                ErrorCode::NotFound,
                "That Google account isn’t connected any more.",
            )
        })
}

fn save_account(store: &Store, id: Option<&str>, d: &AccountData) -> ApiResult<String> {
    let data = serde_json::to_value(d).map_err(|_| ApiError::internal("account json"))?;
    let label = match (d.kept, d.email.is_empty()) {
        (true, true) => "Kept Google Calendar events".to_owned(),
        (true, false) => format!("Kept Google Calendar events of {}", d.email),
        (false, true) => "Google account".to_owned(),
        (false, false) => d.email.clone(),
    };
    Ok(store
        .secret_put_json(
            id,
            ACCOUNT_PROVIDER,
            &label,
            SecretKind::Oauth,
            data,
            google_hosts(),
            None,
        )?
        .id)
}

// ───────────────────────────────────────────────────────────────────────────── sessions

/// Account id → (vault id, session).
type Sessions = HashMap<String, (String, Arc<GoogleSession>)>;

static SESSIONS: LazyLock<Mutex<Sessions>> = LazyLock::new(|| Mutex::new(HashMap::new()));

/// Drops every in-memory access token.
pub fn drop_sessions() {
    SESSIONS.lock().clear();
}

/// The session of `account_id` (built from the stored refresh token).
pub fn session_for(
    state: &AppState,
    store: &Store,
    account_id: &str,
) -> ApiResult<Arc<GoogleSession>> {
    let vault = store.vault_id().to_string();
    if let Some((v, s)) = SESSIONS.lock().get(account_id)
        && *v == vault
    {
        return Ok(Arc::clone(s));
    }
    let creds = client(store)?.ok_or_else(|| {
        ApiError::new(
            ErrorCode::AuthRequired,
            "Set up Google in Settings, Connections first.",
        )
    })?;
    let d = account(store, account_id)?;
    if d.status == "reauth_required" || d.refresh_token.is_empty() {
        return Err(ApiError::new(
            ErrorCode::ReauthRequired,
            format!("Google needs you to sign in again. {RECONNECT}"),
        ));
    }
    let oauth = GoogleOAuth::new(state.net.clone(), creds);
    let s = Arc::new(GoogleSession::new(
        state.net.clone(),
        oauth,
        SecretString::from(d.refresh_token.clone()),
    ));
    SESSIONS
        .lock()
        .insert(account_id.to_owned(), (vault, Arc::clone(&s)));
    Ok(s)
}

/// Maps an integration error to plain words, marking the account `reauth_required` on `invalid_grant`.
pub fn integration_err(app: &AppHandle, account_id: &str, e: IntegrationError) -> ApiError {
    integration_err_for(app, account_id, e, GoogleOp::General)
}

/// [`integration_err`] for a known operation (the message names a document, a spreadsheet or the connection).
pub fn integration_err_for(
    app: &AppHandle,
    account_id: &str,
    e: IntegrationError,
    op: GoogleOp,
) -> ApiError {
    if matches!(e, IntegrationError::ReauthRequired) {
        SESSIONS.lock().remove(account_id);
        let state = app.state::<AppState>();
        if let Ok(store) = state.session_quiet()
            && let Ok(mut d) = account(&store, account_id)
        {
            d.status = "reauth_required".into();
            let _ = save_account(&store, Some(account_id), &d);
        }
    }
    plain_google_error(&e, op)
}

/// What a Google request was for, so its errors can say "document" or "spreadsheet".
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GoogleOp {
    /// Anything (calendar sync, status).
    General,
    /// `google_connect`.
    Connect,
    /// `gdocs_import`.
    ImportDoc,
    /// `gsheets_import`.
    ImportSheet,
    /// `gdocs_export` / `gsheets_export`.
    Export,
}

/// Where to reconnect, in every message that asks for it.
const RECONNECT: &str = "Reconnect Google in Settings, Connections.";

/// An integration error in plain words (EE-29 for Google): what happened and what to do, never the transport
/// error or Google's own wording. The code stays the IPC code of the error.
#[must_use]
pub fn plain_google_error(e: &IntegrationError, op: GoogleOp) -> ApiError {
    use IntegrationError as E;
    let what = match op {
        GoogleOp::ImportDoc => "document",
        GoogleOp::ImportSheet => "spreadsheet",
        _ => "file",
    };
    let code = ErrorCode::parse(e.code().as_str()).unwrap_or(ErrorCode::Internal);
    let message = match e {
        E::Offline => "Offline mode is on, so Ultranote can’t reach Google. You can turn it off in Settings, Privacy & security.".to_owned(),
        E::Network(_)
        | E::Timeout
        | E::BlockedAddress { .. }
        | E::TooManyRedirects
        | E::InsecureUrl(_)
        | E::HostNotAllowed { .. } => {
            "Couldn’t reach Google. Check your internet connection and try again.".to_owned()
        }
        E::CircuitOpen { .. } => "Google failed several times in a row, so Ultranote is waiting a few minutes before trying again.".to_owned(),
        E::RateLimited { .. } | E::Quota(_) => {
            "Google is limiting requests right now. Try again in a minute.".to_owned()
        }
        E::ReauthRequired => format!("Google needs you to sign in again. {RECONNECT}"),
        E::AuthRequired => format!("Google didn’t accept Ultranote’s access. {RECONNECT}"),
        E::NotFound(_) => format!(
            "Google couldn’t find that {what}. Check the link, and that the {what} is shared with the Google account you connected."
        ),
        E::Http { status: 403, message } => {
            let m = message.to_ascii_lowercase();
            if m.contains("has not been used") || m.contains("is disabled") || m.contains("not been enabled") {
                let api = message
                    .split(" API ")
                    .next()
                    .filter(|a| a.len() < 40 && !a.is_empty())
                    .map_or_else(|| "needed".to_owned(), str::to_owned);
                format!("The {api} API is turned off in your Google Cloud project. Turn it on there, wait a minute, then try again.")
            } else if m.contains("insufficient") || m.contains("scope") {
                format!("Ultranote doesn’t have permission for this yet. {RECONNECT}")
            } else {
                format!("Google didn’t let Ultranote open that {what}. Check that the Google account you connected can open it.")
            }
        }
        E::TooLarge { .. } | E::LimitExceeded(_) => {
            format!("That {what} is too large to bring into Ultranote.")
        }
        E::Unsupported(_) => match op {
            GoogleOp::ImportDoc => "That link isn’t a Google Docs document.".to_owned(),
            GoogleOp::ImportSheet => "That link isn’t a Google Sheets spreadsheet.".to_owned(),
            _ => "Google can’t do that with this file.".to_owned(),
        },
        E::Invalid(_) => match op {
            GoogleOp::ImportDoc => DOC_LINK_HELP.to_owned(),
            GoogleOp::ImportSheet => SHEET_LINK_HELP.to_owned(),
            GoogleOp::Connect => "Check the Google client ID and secret in Settings, Connections.".to_owned(),
            _ => "Google didn’t accept the request. Try again.".to_owned(),
        },
        E::Cancelled => "Cancelled.".to_owned(),
        E::AuthTimeout => "Google didn’t hear back from your browser in time. Connect again and finish signing in within five minutes.".to_owned(),
        E::OAuth(m) if m.contains("access_denied") => {
            "You didn’t allow access in Google, so nothing was connected.".to_owned()
        }
        E::OAuth(_) => "Google couldn’t finish signing in. Check the client ID and secret in Settings, Connections, then try again.".to_owned(),
        E::Io(_) if op == GoogleOp::Connect => {
            "Ultranote couldn’t open your browser to sign in to Google. Try again.".to_owned()
        }
        _ => "Google sent something Ultranote couldn’t read. Try again in a moment.".to_owned(),
    };
    let mut out = ApiError::new(code, message);
    if let Some(ms) = e.retry_after_ms() {
        out = out.with_retry_after(ms);
    }
    out
}

fn sync_status(state: &AppState, s: &str, error: Option<String>) {
    state.events.emit(
        crate::events::SYNC_STATUS,
        json!({ "provider": "google", "state": s, "lastSync": now_ms(), "error": error }),
    );
}

async fn session_async(
    app: &AppHandle,
    account_id: &str,
) -> ApiResult<(Store, Arc<GoogleSession>)> {
    let (app2, id) = (app.clone(), account_id.to_owned());
    blocking(move || {
        let state = app2.state::<AppState>();
        // Quiet: scheduled syncs must not count as user activity (the commands already called `session()`).
        let store = state.session_quiet()?;
        let s = session_for(&state, &store, &id)?;
        Ok((store, s))
    })
    .await
}

// ───────────────────────────────────────────────────────────────────────────── status, client, connect

/// `google_status` result.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusDto {
    client_configured: bool,
    accounts: Vec<GoogleAccountDto>,
    /// Accounts disconnected with their calendar events kept (shown in Calendar until deleted).
    kept: Vec<KeptDto>,
}

/// A disconnected account whose calendar events were kept.
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct KeptDto {
    account_id: String,
    email: String,
}

/// The status of `store`: connected accounts, and the disconnected ones whose events were kept.
pub fn status_of(store: &Store) -> ApiResult<StatusDto> {
    let all = accounts(store)?;
    Ok(StatusDto {
        client_configured: client(store)?.is_some(),
        accounts: all
            .iter()
            .filter(|(_, d)| !d.kept)
            .map(|(id, d)| dto(id, d))
            .collect(),
        kept: all
            .into_iter()
            .filter(|(_, d)| d.kept)
            .map(|(id, d)| KeptDto {
                account_id: id,
                email: d.email,
            })
            .collect(),
    })
}

/// `google_status({}) → { clientConfigured, accounts, kept }`.
#[tauri::command]
pub async fn google_status(app: AppHandle, req: super::Empty) -> ApiResult<StatusDto> {
    let _ = req;
    blocking(move || status_of(&app.state::<AppState>().session()?)).await
}

/// The re-auth window for connecting a service (SPEC §9.10), on an **encrypted** workspace only: an unencrypted one
/// has no password to confirm, and asking for one made Google impossible to set up there.
fn reauth_if_encrypted(state: &AppState) -> ApiResult<Store> {
    let store = state.session()?;
    if store.is_encrypted()? {
        store.require_reauth()?;
    }
    Ok(store)
}

/// `google_set_client` request.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SetClientReq {
    client_id: String,
    #[serde(default)]
    client_secret: Option<emp_crypto::SecretString>,
}

/// Validates a Google OAuth client id (`<digits>-<id>.apps.googleusercontent.com`).
pub fn client_id(field: &str, s: &str) -> ApiResult<()> {
    let s = s.trim();
    let ok = s.len() <= 256
        && s.len() > ".apps.googleusercontent.com".len()
        && s.ends_with(".apps.googleusercontent.com")
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_'));
    if ok {
        Ok(())
    } else {
        Err(ApiError::invalid(
            field,
            "That isn’t a Google client ID. It ends in .apps.googleusercontent.com.",
        ))
    }
}

/// `google_set_client({ clientId, clientSecret? }) (reauth) → void`: stores the Desktop-app client as a secret.
#[tauri::command]
pub async fn google_set_client(app: AppHandle, req: SetClientReq) -> ApiResult<()> {
    client_id("clientId", &req.client_id)?;
    if let Some(s) = &req.client_secret {
        validate::bounded(
            "clientSecret",
            emp_crypto::ExposeSecret::expose_secret(s),
            256,
        )?;
    }
    blocking(move || {
        let store = reauth_if_encrypted(&app.state::<AppState>())?;
        save_client(
            &store,
            &req.client_id,
            req.client_secret
                .as_ref()
                .map(emp_crypto::ExposeSecret::expose_secret),
        )?;
        drop_sessions();
        Ok(())
    })
    .await
}

/// Saves the Desktop-app client. An empty or missing secret keeps the one saved for the same client ID (the form
/// says "Leave empty to keep the saved one"). Without any secret Google can't finish signing in, so a client with
/// none saved is refused here, in words that say what to paste, instead of failing later in the browser.
pub fn save_client(store: &Store, client_id: &str, secret: Option<&str>) -> ApiResult<()> {
    let client_id = client_id.trim();
    let existing = store
        .secret_find(CLIENT_PROVIDER)?
        .into_iter()
        .next()
        .map(|i| i.id);
    let secret = match secret.map(str::trim).filter(|s| !s.is_empty()) {
        Some(s) => s.to_owned(),
        None => match client(store)? {
            Some(ClientCredentials {
                client_id: saved,
                client_secret: Some(s),
            }) if saved == client_id => s.expose().to_owned(),
            Some(c) if c.client_id != client_id => {
                return Err(ApiError::invalid(
                    "clientSecret",
                    "Paste this client’s secret too. The saved secret belongs to the client you used before.",
                ));
            }
            _ => {
                return Err(ApiError::invalid(
                    "clientSecret",
                    "Paste the client secret too. Google shows it next to the client ID.",
                ));
            }
        },
    };
    store.secret_put_json(
        existing.as_deref(),
        CLIENT_PROVIDER,
        "Google OAuth client",
        SecretKind::Client,
        json!({ "clientId": client_id, "clientSecret": secret }),
        google_hosts(),
        None,
    )?;
    Ok(())
}

/// `google_connect` request.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ConnectReq {
    feature: GoogleFeature,
    #[serde(default)]
    account_id: Option<String>,
    on_event: tauri::ipc::JavaScriptChannelId,
}

/// `google_connect({ feature, accountId?, onEvent }) (reauth)(job) ⇒ GoogleAccount`: opens the consent page in the
/// system browser and waits (≤ 5 min) for the loopback callback. Scopes are requested incrementally per feature.
#[tauri::command]
pub async fn google_connect(
    webview: Webview,
    state: State<'_, AppState>,
    req: ConnectReq,
) -> ApiResult<JobRef> {
    validate::opt_id("accountId", req.account_id.as_deref())?;
    let store = reauth_if_encrypted(&state)?;
    let creds = client(&store)?
        .ok_or_else(|| ApiError::invalid("feature", "Add your Google client ID first."))?;
    let existing = match &req.account_id {
        Some(id) => Some(account(&store, id)?),
        None => None,
    };
    let sink = job_sink(&webview, &req.on_event);
    let app = webview.app_handle().clone();
    let net = state.net.clone();
    Ok(state
        .jobs
        .spawn("google_connect", true, store.now(), sink, move |ctx| {
            let mut opts = ConnectOptions::for_feature(req.feature, existing.is_none());
            if let Some(e) = &existing {
                opts.login_hint = Some(e.email.clone()).filter(|x| !x.is_empty());
            }
            let oauth = GoogleOAuth::new(net, creds);
            let opener = app.clone();
            let cancel = ctx.cancel_flag();
            let tokens = tauri::async_runtime::block_on(async move {
                // Cancel pressed right after Connect (while Google was still opening) stops here, before a browser
                // opens or the loopback listens (fix3 r3-x-gcancel).
                if cancel.load(std::sync::atomic::Ordering::SeqCst) {
                    return Err(IntegrationError::Cancelled);
                }
                // When no browser opens (none installed, or the desktop has no default), the sign-in link goes to
                // the dialog so the person can open it themselves; the loopback keeps waiting either way.
                let connect = oauth.connect(&opts, |url| {
                    if cancel.load(std::sync::atomic::Ordering::SeqCst) {
                        return Err(IntegrationError::Cancelled);
                    }
                    // On a phone the page opens in a Safari sheet over the app: switching to Safari itself would
                    // freeze Ultranote, and with it the loopback listener that waits for Google's answer.
                    let browser = cfg!(mobile).then_some("inAppBrowser");
                    let opened = opener.opener().open_url(url.as_str(), browser).is_ok();
                    ctx.report(0, 2, Some(&connect_label(opened, url.as_str())));
                    Ok(())
                });
                tokio::pin!(connect);
                loop {
                    tokio::select! {
                        r = &mut connect => return r,
                        () = tokio::time::sleep(std::time::Duration::from_millis(250)) => {
                            if cancel.load(std::sync::atomic::Ordering::SeqCst) {
                                return Err(IntegrationError::Cancelled);
                            }
                        }
                    }
                }
            })
            .map_err(|e| cancelled_or(ctx, plain_google_error(&e, GoogleOp::Connect)))?;
            ctx.report(1, 2, Some("Saving"));
            let identity = tokens.identity.clone();
            let mut d = existing.clone().unwrap_or_default();
            if let Some(rt) = &tokens.refresh_token {
                d.refresh_token = rt.expose().to_owned();
            }
            if d.refresh_token.is_empty() {
                return Err(ApiError::new(
                    ErrorCode::Provider,
                    "Google didn’t give Ultranote lasting access. Connect again.",
                ));
            }
            for s in &tokens.scopes {
                if !d.scopes.contains(s) {
                    d.scopes.push(s.clone());
                }
            }
            if let Some(i) = identity {
                d.subject = i.subject;
                if let Some(e) = i.email {
                    d.email = e;
                }
            }
            if d.connected_at == 0 {
                d.connected_at = now_ms();
            }
            d.status = "ok".into();
            let state = app.state::<AppState>();
            let store = state.session()?;
            let same = account_to_update(&store, req.account_id.as_deref(), &d.subject);
            let id = save_account(&store, same.as_deref(), &d)?;
            SESSIONS.lock().remove(&id);
            ctx.report(2, 2, Some("Connected"));
            Ok(dto(&id, &d))
        }))
}

/// The account a finished sign-in updates: the one asked for, else the one of the same Google identity, so a
/// reconnect updates its secret instead of adding a duplicate. That includes an account disconnected with its
/// calendar events kept: connecting it again picks them back up and syncs on from there.
fn account_to_update(store: &Store, asked: Option<&str>, subject: &str) -> Option<String> {
    if let Some(id) = asked {
        return Some(id.to_owned());
    }
    if subject.is_empty() {
        return None;
    }
    accounts(store)
        .ok()?
        .into_iter()
        .find(|(_, a)| a.subject == subject)
        .map(|(id, _)| id)
}

/// The connect job's first progress label: the browser opened, or (when it couldn't) [`OPEN_LINK_LABEL`] followed by
/// the sign-in link, which the dialog offers to copy.
#[must_use]
pub fn connect_label(opened: bool, url: &str) -> String {
    if opened {
        "Waiting for you to finish in your browser".to_owned()
    } else {
        format!("{OPEN_LINK_LABEL}{url}")
    }
}

/// See [`connect_label`]; the frontend (`signInLinkOf` in `features/integrations/links.ts`) reads the link after it.
pub const OPEN_LINK_LABEL: &str =
    "Your browser didn’t open. Open this link in your browser to sign in: ";

/// `google_disconnect` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DisconnectReq {
    account_id: String,
    revoke: bool,
    delete_cache: bool,
}

/// `google_disconnect({ accountId, revoke, deleteCache }) → void`: revokes the grant (best effort), deletes the
/// secret and optionally the cached calendar data.
#[tauri::command]
pub async fn google_disconnect(app: AppHandle, req: DisconnectReq) -> ApiResult<()> {
    validate::id("accountId", &req.account_id)?;
    let app2 = app.clone();
    let id = req.account_id.clone();
    let (store, d, creds) = blocking(move || {
        let store = app2.state::<AppState>().session()?;
        let d = account(&store, &id)?;
        let c = client(&store)?;
        Ok((store, d, c))
    })
    .await?;
    // A kept record (calendar events only) has no grant left to revoke.
    if req.revoke
        && !d.refresh_token.is_empty()
        && let Some(c) = creds
    {
        let oauth = GoogleOAuth::new(app.state::<AppState>().net.clone(), c);
        if let Err(e) = oauth
            .revoke(&SecretString::from(d.refresh_token.clone()))
            .await
        {
            tracing::info!(
                code = e.code().as_str(),
                "Google revoke failed; deleting locally"
            );
        }
    }
    SESSIONS.lock().remove(&req.account_id);
    blocking(move || disconnect_local(&store, &req.account_id, req.delete_cache)).await
}

/// What disconnecting does on this device (after the optional revoke). With `delete_cache`, or for an account with
/// no saved events, everything goes: the token, the sync settings, the calendar list and the saved events. Without
/// it the account stays as a record of its calendar events only: the refresh token and permissions are dropped, it
/// leaves `google_status().accounts` and is never synced, but its saved events stay in Calendar and search (both
/// read every account record) until it is disconnected again with `delete_cache` (Settings, Connections, "Delete")
/// or the same Google account connects again, which picks them up and syncs on from there. Disconnecting a kept
/// record always deletes it.
pub fn disconnect_local(store: &Store, account_id: &str, delete_cache: bool) -> ApiResult<()> {
    let d = account(store, account_id)?;
    let has_events = settings(store, account_id)?.chunks.values().any(|n| *n > 0);
    if delete_cache || d.kept || !has_events {
        self::delete_cache(store, account_id)?;
        store.kv_delete(SYNC_NS, account_id)?;
        store.kv_delete(CALENDARS_NS, account_id)?;
        store.secret_delete(account_id)?;
    } else {
        let kept = AccountData {
            email: d.email,
            subject: d.subject,
            connected_at: d.connected_at,
            status: "reauth_required".into(),
            kept: true,
            ..AccountData::default()
        };
        save_account(store, Some(account_id), &kept)?;
    }
    super::search::reindex_calendar_events(store);
    Ok(())
}

// ───────────────────────────────────────────────────────────────────────────── calendar

/// Sync settings and state of one account.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncSettings {
    /// Selected calendars.
    #[serde(default)]
    pub calendar_ids: Vec<String>,
    /// Interval in minutes.
    #[serde(default = "default_interval")]
    pub interval_min: u32,
    /// Sync token per calendar.
    #[serde(default)]
    pub tokens: BTreeMap<String, String>,
    /// Cached chunk count per calendar.
    #[serde(default)]
    pub chunks: BTreeMap<String, usize>,
    /// Last successful sync.
    #[serde(default)]
    pub last_sync: Option<i64>,
}

/// SPEC §17.1: "every 5 minutes (the default) while unlocked".
fn default_interval() -> u32 {
    5
}

fn settings(store: &Store, account_id: &str) -> ApiResult<SyncSettings> {
    Ok(store
        .kv_get_any(SYNC_NS, account_id)?
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default())
}

fn cache_key(account: &str, cal: &str, n: usize) -> String {
    format!("{account}:{cal}:{n}")
}

fn load_cached(
    store: &Store,
    account: &str,
    cal: &str,
    chunks: usize,
) -> ApiResult<Vec<GcalEvent>> {
    let mut out = Vec::new();
    for i in 0..chunks {
        if let Some(Value::Array(items)) =
            store.kv_get_any(EVENTS_NS, &cache_key(account, cal, i))?
        {
            out.extend(
                items
                    .into_iter()
                    .filter_map(|v| serde_json::from_value::<GcalEvent>(v).ok()),
            );
        }
    }
    Ok(out)
}

fn save_cached(
    store: &Store,
    account: &str,
    cal: &str,
    old_chunks: usize,
    events: &[GcalEvent],
) -> ApiResult<usize> {
    let mut chunks: Vec<Value> = Vec::new();
    let mut cur = Vec::new();
    let mut size = 0usize;
    for e in events {
        let v = serde_json::to_value(e).map_err(|_| ApiError::internal("event json"))?;
        let n = v.to_string().len();
        if size + n > super::ics::CHUNK_BYTES && !cur.is_empty() {
            chunks.push(Value::Array(std::mem::take(&mut cur)));
            size = 0;
        }
        size += n + 1;
        cur.push(v);
    }
    if !cur.is_empty() {
        chunks.push(Value::Array(cur));
    }
    for (i, c) in chunks.iter().enumerate() {
        store.kv_set_any(EVENTS_NS, &cache_key(account, cal, i), c.clone(), None)?;
    }
    for i in chunks.len()..old_chunks {
        store.kv_delete(EVENTS_NS, &cache_key(account, cal, i))?;
    }
    Ok(chunks.len())
}

fn delete_cache(store: &Store, account: &str) -> ApiResult<()> {
    let s = settings(store, account)?;
    for (cal, n) in &s.chunks {
        for i in 0..*n {
            store.kv_delete(EVENTS_NS, &cache_key(account, cal, i))?;
        }
    }
    Ok(())
}

fn cached_calendars(store: &Store, account: &str) -> ApiResult<Vec<GcalCalendar>> {
    Ok(store
        .kv_get_any(CALENDARS_NS, account)?
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default())
}

/// An `{ accountId }` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AccountReq {
    account_id: String,
}

/// `gcal_calendars({ accountId }) → { id, summary, color, primary, selected }[]` (served from cache when offline).
#[tauri::command]
pub async fn gcal_calendars(app: AppHandle, req: AccountReq) -> ApiResult<Vec<Value>> {
    validate::id("accountId", &req.account_id)?;
    let (store, s) = session_async(&app, &req.account_id).await?;
    let list = match list_calendars(&s).await {
        Ok(l) => {
            let (st, id, l2) = (store.clone(), req.account_id.clone(), l.clone());
            blocking(move || Ok(st.kv_set_any(CALENDARS_NS, &id, json!(l2), None)?)).await?;
            l
        }
        Err(IntegrationError::Offline) => {
            let (st, id) = (store.clone(), req.account_id.clone());
            blocking(move || cached_calendars(&st, &id)).await?
        }
        Err(e) => return Err(integration_err(&app, &req.account_id, e)),
    };
    let (st, id) = (store, req.account_id);
    let sel = blocking(move || settings(&st, &id)).await?;
    Ok(list
        .iter()
        .map(|c| {
            let selected = if sel.calendar_ids.is_empty() { c.selected } else { sel.calendar_ids.contains(&c.id) };
            json!({ "id": c.id, "summary": c.summary, "color": c.color.as_str(), "primary": c.primary, "selected": selected })
        })
        .collect())
}

/// `gcal_set_sync` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SetSyncReq {
    account_id: String,
    calendar_ids: Vec<String>,
    interval_min: u32,
}

/// `gcal_set_sync({ accountId, calendarIds, intervalMin: 5|15|30|60 }) → void`.
#[tauri::command]
pub async fn gcal_set_sync(app: AppHandle, req: SetSyncReq) -> ApiResult<()> {
    validate::id("accountId", &req.account_id)?;
    if ![5, 15, 30, 60].contains(&req.interval_min) {
        return Err(ApiError::invalid("intervalMin", "must be 5, 15, 30 or 60"));
    }
    validate::list_len("calendarIds", req.calendar_ids.len(), MAX_CALENDARS)?;
    for c in &req.calendar_ids {
        validate::non_empty("calendarIds", c, 512)?;
    }
    blocking(move || {
        let store = app.state::<AppState>().session()?;
        account(&store, &req.account_id)?;
        let mut s = settings(&store, &req.account_id)?;
        for removed in s
            .calendar_ids
            .iter()
            .filter(|c| !req.calendar_ids.contains(c))
        {
            for i in 0..s.chunks.get(removed).copied().unwrap_or(0) {
                store.kv_delete(EVENTS_NS, &cache_key(&req.account_id, removed, i))?;
            }
        }
        s.tokens.retain(|k, _| req.calendar_ids.contains(k));
        s.chunks.retain(|k, _| req.calendar_ids.contains(k));
        s.calendar_ids = req.calendar_ids;
        s.interval_min = req.interval_min;
        store.kv_set_any(SYNC_NS, &req.account_id, json!(s), None)?;
        super::search::reindex_calendar_events(&store);
        Ok(())
    })
    .await
}

/// Totals of a sync run.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
pub struct SyncTotals {
    /// New events.
    pub added: usize,
    /// Changed events.
    pub updated: usize,
    /// Removed events.
    pub deleted: usize,
}

/// Merges a sync batch into cached events.
pub fn merge_events(
    cached: Vec<GcalEvent>,
    sync: emp_integrations::google::calendar::EventSync,
    totals: &mut SyncTotals,
) -> Vec<GcalEvent> {
    let mut by_id: BTreeMap<String, GcalEvent> = if sync.full_resync {
        BTreeMap::new()
    } else {
        cached.iter().map(|e| (e.id.clone(), e.clone())).collect()
    };
    let before: BTreeMap<String, GcalEvent> =
        cached.into_iter().map(|e| (e.id.clone(), e)).collect();
    for id in &sync.deleted {
        if by_id.remove(id).is_some() {
            totals.deleted += 1;
        }
    }
    for e in sync.upserts {
        if e.status == emp_integrations::google::calendar::EventStatus::Cancelled {
            if by_id.remove(&e.id).is_some() || before.contains_key(&e.id) {
                totals.deleted += 1;
            }
            continue;
        }
        match before.get(&e.id) {
            Some(old) if *old == e => {}
            Some(_) => totals.updated += 1,
            None => totals.added += 1,
        }
        by_id.insert(e.id.clone(), e);
    }
    if sync.full_resync {
        totals.deleted += before.keys().filter(|k| !by_id.contains_key(*k)).count();
    }
    by_id.into_values().collect()
}

/// Syncs one account's calendars and records the outcome for the retry back-off (a lock is not a failure).
async fn sync_account(app: &AppHandle, account_id: &str, totals: &mut SyncTotals) -> ApiResult<()> {
    let res = sync_account_once(app, account_id, totals).await;
    match &res {
        Ok(()) => note_sync_result(account_id, true),
        Err(e) if e.code != ErrorCode::Locked => note_sync_result(account_id, false),
        Err(_) => {}
    }
    res
}

async fn sync_account_once(
    app: &AppHandle,
    account_id: &str,
    totals: &mut SyncTotals,
) -> ApiResult<()> {
    let (store, s) = session_async(app, account_id).await?;
    let (st, id) = (store.clone(), account_id.to_owned());
    let mut cfg = blocking(move || settings(&st, &id)).await?;
    if cfg.calendar_ids.is_empty() {
        let cals = list_calendars(&s)
            .await
            .map_err(|e| integration_err(app, account_id, e))?;
        cfg.calendar_ids = cals
            .iter()
            .filter(|c| c.selected || c.primary)
            .map(|c| c.id.clone())
            .take(MAX_CALENDARS)
            .collect();
        let (st, id) = (store.clone(), account_id.to_owned());
        blocking(move || Ok(st.kv_set_any(CALENDARS_NS, &id, json!(cals), None)?)).await?;
    }
    for cal in cfg.calendar_ids.clone() {
        let token = cfg.tokens.get(&cal).cloned();
        let sync = sync_events(&s, &cal, token.as_deref(), Utc::now())
            .await
            .map_err(|e| integration_err(app, account_id, e))?;
        let next = sync.next_sync_token.clone();
        let old = cfg.chunks.get(&cal).copied().unwrap_or(0);
        let (st, id, c) = (store.clone(), account_id.to_owned(), cal.clone());
        let cached = blocking(move || load_cached(&st, &id, &c, old)).await?;
        let merged = merge_events(cached, sync, totals);
        let (st, id, c) = (store.clone(), account_id.to_owned(), cal.clone());
        let n = blocking(move || save_cached(&st, &id, &c, old, &merged)).await?;
        cfg.chunks.insert(cal.clone(), n);
        match next {
            Some(t) => {
                cfg.tokens.insert(cal, t);
            }
            None => {
                cfg.tokens.remove(&cal);
            }
        }
    }
    cfg.last_sync = Some(now_ms());
    let (st, id) = (store, account_id.to_owned());
    blocking(move || {
        st.kv_set_any(SYNC_NS, &id, json!(cfg), None)?;
        super::search::reindex_calendar_events(&st);
        Ok(())
    })
    .await
}

// ───────────────────────────────────────────────────────────────────────────── scheduled sync

/// A nudge (window focus regained, unlock after sleep) syncs accounts last synced longer ago than this.
pub const NUDGE_MIN_AGE_MS: i64 = 60_000;

static SCHEDULED_RUNNING: AtomicBool = AtomicBool::new(false);

/// Whether a connected account can read calendars.
#[must_use]
pub fn has_calendar_scope(scopes: &[String]) -> bool {
    scopes.iter().any(|s| {
        s == emp_integrations::oauth::scopes::CALENDAR_READONLY
            || s == emp_integrations::oauth::scopes::CALENDAR_EVENTS
            || s == "https://www.googleapis.com/auth/calendar"
    })
}

/// Whether a calendar sync is due: never synced, or the interval (with `nudge`: at most [`NUDGE_MIN_AGE_MS`])
/// elapsed since the last one.
#[must_use]
pub fn sync_due(last_sync: Option<i64>, interval_min: u32, now_ms: i64, nudge: bool) -> bool {
    let interval = i64::from(interval_min.max(1)) * 60_000;
    let needed = if nudge {
        interval.min(NUDGE_MIN_AGE_MS)
    } else {
        interval
    };
    last_sync.is_none_or(|t| now_ms.saturating_sub(t) >= needed)
}

/// The first retry after a failed calendar sync waits this long; each further failure in a row doubles it, up to the
/// account's own interval. A sync that fails without the offline switch on (no network, a DNS failure, a Google
/// error) keeps `lastSync` in the past, so without this the background ticker would retry at once, over and over.
pub const SYNC_RETRY_FIRST_MS: i64 = 30_000;

/// Calendar syncs that failed, per account: when the last one failed and how many failed in a row. In memory only:
/// a relaunch starts afresh.
static SYNC_FAILURES: LazyLock<Mutex<HashMap<String, (i64, u32)>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

/// When an account may be synced again after `failures` failed syncs in a row, the last at `failed_at` (unix ms).
#[must_use]
pub fn sync_retry_at(failed_at: i64, failures: u32, interval_min: u32) -> i64 {
    let interval = i64::from(interval_min.max(1)) * 60_000;
    let backoff = SYNC_RETRY_FIRST_MS
        .saturating_mul(1i64 << failures.saturating_sub(1).min(16))
        .min(interval.max(SYNC_RETRY_FIRST_MS));
    failed_at.saturating_add(backoff)
}

/// The earliest time a scheduled or nudged sync may retry `account_id` after failures (`None`: no failure pending).
fn retry_not_before(account_id: &str, interval_min: u32) -> Option<i64> {
    SYNC_FAILURES
        .lock()
        .get(account_id)
        .map(|&(at, n)| sync_retry_at(at, n, interval_min))
}

/// Records the outcome of a sync of `account_id` for the retry back-off.
fn note_sync_result(account_id: &str, ok: bool) {
    let mut failures = SYNC_FAILURES.lock();
    if ok {
        failures.remove(account_id);
    } else {
        let e = failures.entry(account_id.to_owned()).or_insert((0, 0));
        *e = (now_ms(), e.1.saturating_add(1));
    }
}

/// Accounts with a calendar sync due (connected, calendar scope granted, not awaiting re-consent, not waiting out a
/// retry after a failure).
fn due_accounts(store: &Store, now: i64, nudge: bool) -> ApiResult<Vec<String>> {
    let mut out = Vec::new();
    for (id, d) in accounts(store)? {
        if d.status == "reauth_required" || !has_calendar_scope(&d.scopes) {
            continue;
        }
        let cfg = settings(store, &id)?;
        if sync_due(cfg.last_sync, cfg.interval_min, now, nudge)
            && retry_not_before(&id, cfg.interval_min).is_none_or(|t| now >= t)
        {
            out.push(id);
        }
    }
    Ok(out)
}

/// When the next scheduled calendar sync is due (unix ms), for the background ticker's sleep: the earliest
/// `lastSync + intervalMin` of the accounts a scheduled sync would consider, or, after a failed sync, the end of its
/// retry back-off ([`sync_retry_at`]). `None` while offline, without a Google
/// client or without such accounts.
pub fn next_sync_at(store: &Store, state: &AppState) -> Option<i64> {
    if state.net.is_offline() || !matches!(client(store), Ok(Some(_))) {
        return None;
    }
    let mut next: Option<i64> = None;
    for (id, d) in accounts(store).ok()? {
        if d.status == "reauth_required" || !has_calendar_scope(&d.scopes) {
            continue;
        }
        let Ok(cfg) = settings(store, &id) else {
            continue;
        };
        let due = cfg
            .last_sync
            .map_or(0, |t| t + i64::from(cfg.interval_min.max(1)) * 60_000);
        // A failed sync leaves `lastSync` in the past: wait out the retry back-off instead.
        let at = retry_not_before(&id, cfg.interval_min).map_or(due, |r| due.max(r));
        next = Some(next.map_or(at, |n| n.min(at)));
    }
    next
}

/// The scheduled Google Calendar sync (SPEC §17.1 "When it syncs"): every account whose `intervalMin` elapsed, or
/// with `nudge` (window focus regained, unlock) whose last sync is older than a minute. Runs in the background,
/// one pass at a time; skipped while locked or offline. Reports `sync:status` like `gcal_sync_now`.
pub fn scheduled_sync(app: &AppHandle, nudge: bool) {
    if SCHEDULED_RUNNING.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let app2 = app.clone();
        let due = blocking(move || {
            let state = app2.state::<AppState>();
            let store = state.session_quiet()?;
            if state.net.is_offline() || client(&store)?.is_none() {
                return Ok(Vec::new());
            }
            due_accounts(&store, now_ms(), nudge)
        })
        .await
        .unwrap_or_default();
        if !due.is_empty() {
            let state = app.state::<AppState>();
            sync_status(&state, "syncing", None);
            let mut totals = SyncTotals::default();
            let mut error = None;
            for id in &due {
                if let Err(e) = sync_account(&app, id, &mut totals).await {
                    if e.code == ErrorCode::Locked {
                        error = None;
                        break;
                    }
                    tracing::info!(code = e.code.as_str(), "scheduled calendar sync failed");
                    error = Some(e.message);
                }
            }
            match error {
                Some(m) => sync_status(&state, "error", Some(m)),
                None => sync_status(&state, "idle", None),
            }
        }
        SCHEDULED_RUNNING.store(false, Ordering::SeqCst);
    });
}

/// `gcal_sync_now` request.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SyncNowReq {
    #[serde(default)]
    account_id: Option<String>,
    on_event: tauri::ipc::JavaScriptChannelId,
}

/// `gcal_sync_now({ accountId?, onEvent })` (job) ⇒ `{ added, updated, deleted }` (every account when omitted).
#[tauri::command]
pub async fn gcal_sync_now(
    webview: Webview,
    state: State<'_, AppState>,
    req: SyncNowReq,
) -> ApiResult<JobRef> {
    validate::opt_id("accountId", req.account_id.as_deref())?;
    let store = state.session()?;
    let ids: Vec<String> = match &req.account_id {
        Some(id) => vec![id.clone()],
        None => accounts(&store)?
            .into_iter()
            .filter(|(_, d)| d.status != "reauth_required")
            .map(|(id, _)| id)
            .collect(),
    };
    let sink = job_sink(&webview, &req.on_event);
    let app = webview.app_handle().clone();
    Ok(state
        .jobs
        .spawn("gcal_sync_now", true, store.now(), sink, move |ctx| {
            let st = app.state::<AppState>();
            sync_status(&st, "syncing", None);
            let mut totals = SyncTotals::default();
            let n = ids.len() as u64;
            for (i, id) in ids.iter().enumerate() {
                ctx.check_cancelled()?;
                ctx.report(i as u64, n, Some("Syncing"));
                if let Err(e) = tauri::async_runtime::block_on(sync_account(&app, id, &mut totals))
                {
                    sync_status(&st, "error", Some(e.message.clone()));
                    return Err(e);
                }
            }
            ctx.report(n, n, Some("Done"));
            sync_status(&st, "idle", None);
            Ok(totals)
        }))
}

// ───────────────────────────────────────────────────────────────────────────── calendar_events

/// Event sources.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    /// Google Calendar cache.
    Google,
    /// Imported ICS calendars.
    Ics,
    /// Dated database rows (calendar views).
    Db,
}

/// `calendar_events` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EventsReq {
    from: String,
    to: String,
    #[serde(default)]
    sources: Option<Vec<Source>>,
    /// What else to show (1.0): the Calendar asks for all of it, Home's day only for what is still open.
    #[serde(default)]
    include: Option<Vec<Include>>,
}

/// What `calendar_events` leaves out unless it is asked for.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Include {
    /// Finished tasks, with `done: true`.
    Done,
    /// The later days of tasks that repeat, with `recurring: true`.
    Repeats,
    /// The due days of Money's bills, income and transfers.
    Bills,
}

/// The days a calendar asks for, in the workspace's time zone: the same days Home and the Calendar page show. An
/// all-day event belongs to the days it names, wherever the person is; an event with a time belongs to the days it
/// touches on the person's own clock (9 PM in New York is still today, though it is tomorrow in UTC).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct EventRange {
    /// First day.
    pub from: NaiveDate,
    /// Last day.
    pub to: NaiveDate,
    /// The moment the range starts.
    pub start: DateTime<Utc>,
    /// The moment after it.
    pub end: DateTime<Utc>,
}

/// The start of a local day (an hour later where the clocks skip midnight).
fn local_midnight(day: NaiveDate, tz: chrono_tz::Tz) -> DateTime<Utc> {
    use chrono::TimeZone as _;
    let at = day.and_time(chrono::NaiveTime::MIN);
    tz.from_local_datetime(&at)
        .earliest()
        .or_else(|| {
            tz.from_local_datetime(&(at + chrono::Duration::hours(1)))
                .earliest()
        })
        .map_or_else(|| at.and_utc(), |t| t.with_timezone(&Utc))
}

impl EventRange {
    /// Whole days `from` to `to` in `tz`.
    #[must_use]
    pub fn days(from: NaiveDate, to: NaiveDate, tz: chrono_tz::Tz) -> Self {
        Self {
            from,
            to,
            start: local_midnight(from, tz),
            end: local_midnight(to.succ_opt().unwrap_or(to), tz),
        }
    }

    /// The range of a request: dates are local days (`to` included), RFC 3339 times are moments.
    fn parse(from: &str, to: &str, tz: chrono_tz::Tz) -> ApiResult<Self> {
        let bound = |field: &str, s: &str| -> ApiResult<(NaiveDate, Option<DateTime<Utc>>)> {
            if let Ok(d) = NaiveDate::parse_from_str(s, "%Y-%m-%d") {
                return Ok((d, None));
            }
            DateTime::parse_from_rfc3339(s)
                .map(|t| {
                    (
                        t.with_timezone(&tz).date_naive(),
                        Some(t.with_timezone(&Utc)),
                    )
                })
                .map_err(|_| ApiError::invalid(field, "must be a date or RFC 3339 time"))
        };
        let (from, at) = bound("from", from)?;
        let (to, until) = bound("to", to)?;
        let mut range = Self::days(from, to, tz);
        range.start = at.unwrap_or(range.start);
        range.end = until.unwrap_or(range.end);
        if to < from || range.end < range.start || (range.end - range.start).num_days() > 401 {
            return Err(ApiError::invalid("to", "ranges are limited to 400 days"));
        }
        Ok(range)
    }

    /// Whether an event (`end` inclusive when all-day) falls in the range.
    #[must_use]
    pub fn covers(&self, start: &str, end: &str, all_day: bool) -> bool {
        if all_day {
            let day = |s: &str| NaiveDate::parse_from_str(s.get(..10)?, "%Y-%m-%d").ok();
            let Some(s) = day(start) else { return false };
            let e = day(end).unwrap_or(s).max(s);
            return s <= self.to && e >= self.from;
        }
        let at = |s: &str| {
            DateTime::parse_from_rfc3339(s)
                .ok()
                .map(|t| t.with_timezone(&Utc))
        };
        let Some(s) = at(start) else { return false };
        // An event that ends at midnight is not on the next day; one without a length is on its own.
        match at(end).filter(|e| *e > s) {
            Some(e) => s < self.end && e > self.start,
            None => s < self.end && s >= self.start,
        }
    }
}

/// The time zone calendars are shown in (Settings; UTC when it is unknown).
fn calendar_zone(store: &Store) -> ApiResult<chrono_tz::Tz> {
    Ok(store
        .vault_settings()?
        .timezone
        .parse()
        .unwrap_or(chrono_tz::Tz::UTC))
}

/// Google events of every account in `range`, from the cache.
pub fn google_events(store: &Store, range: &EventRange) -> ApiResult<Vec<CalendarEventDto>> {
    let mut out = Vec::new();
    for (id, _) in accounts(store)? {
        let cfg = settings(store, &id)?;
        let colors: HashMap<String, emp_integrations::google::convert::BlockColor> =
            cached_calendars(store, &id)?
                .into_iter()
                .map(|c| (c.id, c.color))
                .collect();
        for cal in &cfg.calendar_ids {
            let color = colors
                .get(cal)
                .copied()
                .unwrap_or(emp_integrations::google::convert::BlockColor::Blue);
            for e in load_cached(store, &id, cal, cfg.chunks.get(cal).copied().unwrap_or(0))? {
                let d = e.to_dto(color);
                let end = if d.all_day {
                    super::ics::inclusive_all_day_end(&d.start, &d.end)
                } else {
                    d.end
                };
                if !range.covers(&d.start, &end, d.all_day) {
                    continue;
                }
                out.push(CalendarEventDto {
                    id: d.id,
                    source: d.source,
                    calendar_id: d.calendar_id,
                    title: d.title,
                    start: d.start,
                    end,
                    all_day: d.all_day,
                    tz: d.tz,
                    location: d.location,
                    description: d.description,
                    color: d.color,
                    recurring: d.recurring,
                    done: false,
                    series: None,
                    amount: None,
                    link: None,
                });
            }
        }
    }
    Ok(out)
}

/// Names of every known Google calendar, by its id.
pub(super) fn calendar_names(store: &Store) -> ApiResult<HashMap<String, String>> {
    let mut out = HashMap::new();
    for (id, _) in accounts(store)? {
        for c in cached_calendars(store, &id)? {
            out.insert(c.id, c.summary);
        }
    }
    Ok(out)
}

/// What a dated database row is on the calendar.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum DbSource {
    /// A task's scheduled block (`task.scheduled`).
    Scheduled,
    /// A task's due date (`task.due`), shown only when the task has no scheduled block.
    Due,
    /// A tax deadline (`deadline.date`).
    Deadline,
    /// A row of a person's own database with a calendar view (the Calendar's "Events" and any other).
    Event,
}

/// App databases appear on the calendar through these roles only (no habit log, daily notes or subscriptions).
const ROLE_SOURCES: [(&str, DbSource, &str); 3] = [
    ("task.scheduled", DbSource::Scheduled, "blue"),
    ("task.due", DbSource::Due, "blue"),
    ("deadline.date", DbSource::Deadline, "yellow"),
];

fn role_prop<'a>(
    schema: &'a emp_store::dbmodel::DbSchema,
    role: &str,
) -> Option<&'a emp_store::dbmodel::Property> {
    schema
        .database
        .roles
        .get(role)
        .and_then(|id| schema.property(id))
        .or_else(|| {
            schema
                .properties
                .iter()
                .find(|p| p.role.as_deref() == Some(role))
        })
}

/// Option ids of a status property's "complete" group.
fn complete_options(p: &emp_store::dbmodel::Property) -> Vec<String> {
    p.config
        .get("options")
        .and_then(Value::as_array)
        .map(|opts| {
            opts.iter()
                .filter(|o| o.get("group").and_then(Value::as_str) == Some("complete"))
                .filter_map(|o| o.get("id").and_then(Value::as_str).map(str::to_owned))
                .collect()
        })
        .unwrap_or_default()
}

fn has_date(row: &emp_store::dbmodel::RowDto, prop: &str) -> bool {
    matches!(
        row.values.get(prop),
        Some(emp_store::dbmodel::CellValue::Date { v: Some(_) })
    )
}

fn row_text(row: &emp_store::dbmodel::RowDto, prop: Option<&str>) -> Option<String> {
    match row.values.get(prop?)? {
        emp_store::dbmodel::CellValue::Text { v } => {
            Some(emp_store::dbmodel::rich_plain(v)).filter(|t| !t.trim().is_empty())
        }
        _ => None,
    }
}

/// `v` as many days later, at the same time of day.
fn days_later(
    v: &emp_store::dbmodel::DateValue,
    days: i64,
    tz: chrono_tz::Tz,
) -> Option<(String, String)> {
    use chrono::TimeZone as _;
    let by = chrono::Duration::days(days);
    let at = |s: &str| -> Option<String> {
        if !v.time {
            let d = NaiveDate::parse_from_str(s.get(..10)?, "%Y-%m-%d").ok()?;
            return Some(d.checked_add_signed(by)?.to_string());
        }
        let local = DateTime::parse_from_rfc3339(s)
            .ok()?
            .with_timezone(&tz)
            .naive_local()
            .checked_add_signed(by)?;
        let t = tz.from_local_datetime(&local).earliest().or_else(|| {
            tz.from_local_datetime(&(local + chrono::Duration::hours(1)))
                .earliest()
        })?;
        Some(
            t.with_timezone(&Utc)
                .to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
        )
    };
    let start = at(&v.start)?;
    let end = v.end.as_deref().map_or_else(|| Some(start.clone()), at)?;
    Some((start, end))
}

/// The day a date value falls on in `tz`.
fn local_day(v: &emp_store::dbmodel::DateValue, tz: chrono_tz::Tz) -> Option<NaiveDate> {
    if v.time {
        return Some(
            DateTime::parse_from_rfc3339(&v.start)
                .ok()?
                .with_timezone(&tz)
                .date_naive(),
        );
    }
    NaiveDate::parse_from_str(v.start.get(..10)?, "%Y-%m-%d").ok()
}

/// The later days of a task that repeats, inside `range`: each is what completing the one before it will make. A task
/// that repeats after it is finished has none (nobody knows when that will be).
fn task_repeats(
    rv: &emp_store::dbmodel::RecurrenceValue,
    due: Option<&emp_store::dbmodel::DateValue>,
    shown: &emp_store::dbmodel::DateValue,
    range: &EventRange,
    tz: chrono_tz::Tz,
) -> Vec<(NaiveDate, String, String)> {
    let Some(base) = local_day(due.unwrap_or(shown), tz) else {
        return Vec::new();
    };
    if rv.mode != emp_store::dbmodel::RecurrenceMode::Schedule {
        return Vec::new();
    }
    let Ok(rule) =
        emp_store::life::recurrence::Rule::parse(&rv.rrule, &rv.dtstart, rv.tz.as_deref())
    else {
        return Vec::new();
    };
    // The shown date may be days before or after the due one (a plan): look a little wider, then keep what fits.
    let from = base
        .succ_opt()
        .unwrap_or(base)
        .max(range.from - chrono::Duration::days(31));
    let to = range.to + chrono::Duration::days(31);
    if to < from {
        return Vec::new();
    }
    let last = to.and_hms_opt(23, 59, 59).unwrap_or_default();
    rule.between(from.and_time(chrono::NaiveTime::MIN), last)
        .into_iter()
        .filter_map(|d| {
            let (start, end) = days_later(shown, (d.date() - base).num_days(), tz)?;
            range
                .covers(&start, &end, !shown.time)
                .then(|| (d.date(), start, end))
        })
        .collect()
}

/// Money's bills in `range`: every due day of each row with a schedule. Income and transfers are a calendar of their
/// own (`<database>#income`), so that either can be hidden.
fn bill_events(
    store: &Store,
    schema: &emp_store::dbmodel::DbSchema,
    range: &EventRange,
    out: &mut Vec<CalendarEventDto>,
) {
    use emp_store::dbmodel::CellValue;
    let db = &schema.database.id;
    let col = |role: &str| role_prop(schema, role).map(|p| p.id.clone());
    let (Some(schedule), amount, kind) = (col("rec.schedule"), col("rec.amount"), col("rec.kind"))
    else {
        return;
    };
    for r in super::db::all_rows(store, db, None).unwrap_or_default() {
        let Some(CellValue::Recurrence { v: Some(rv) }) = r.values.get(&schedule) else {
            continue;
        };
        let days = super::finance::due_days(rv, range.from, range.to).unwrap_or_default();
        if days.is_empty() {
            continue;
        }
        let kind = match kind.as_ref().and_then(|k| r.values.get(k)) {
            Some(CellValue::Select { v: Some(o) } | CellValue::Status { v: Some(o) }) => o.as_str(),
            _ => "",
        };
        let other = matches!(kind, "income" | "transfer" | "savings");
        let title = super::finance::text(r.values.get(&schema.database.primary_prop_id));
        let amount = match amount.as_ref().and_then(|a| r.values.get(a)) {
            Some(CellValue::Money { v: Some(v), cur }) => {
                Some(json!({ "amount": v.trim_start_matches('-'), "currency": cur }))
            }
            _ => None,
        };
        for day in days {
            if out.len() >= MAX_EVENTS {
                return;
            }
            out.push(CalendarEventDto {
                id: format!("{}@{day}", r.id),
                source: "db".into(),
                calendar_id: if other {
                    format!("{db}#income")
                } else {
                    db.clone()
                },
                title: if title.trim().is_empty() {
                    "Untitled".into()
                } else {
                    title.clone()
                },
                start: day.to_string(),
                end: day.to_string(),
                all_day: true,
                tz: None,
                location: None,
                description: None,
                color: "purple".into(),
                recurring: true,
                done: false,
                series: None,
                amount: amount.clone(),
                link: Some(json!({ "t": "row", "id": r.id })),
            });
        }
    }
}

/// What is open: [`db_events_with`] without anything extra (Home's day, the phone's widgets).
pub fn db_events(store: &Store, range: &EventRange) -> ApiResult<Vec<CalendarEventDto>> {
    db_events_with(store, range, &[])
}

/// Dated database rows in `range` (≤ 400 days): tasks (scheduled blocks, else due dates; done tasks
/// are left out unless `include` asks for them) and tax deadlines by role, plus every row of a person's own database that has a calendar view (the
/// Calendar's "Events" database among them), with its location and notes. Each row is one event (id = row id).
pub fn db_events_with(
    store: &Store,
    range: &EventRange,
    include: &[Include],
) -> ApiResult<Vec<CalendarEventDto>> {
    use emp_store::dbmodel::{CellValue, PropType};
    let (with_done, repeats) = (
        include.contains(&Include::Done),
        include.contains(&Include::Repeats),
    );
    let tz = calendar_zone(store)?;
    let mut out = Vec::new();
    let (f, t) = (range.from.to_string(), range.to.to_string());
    for ws in store.workspace_list()? {
        for meta in store.db_list(&ws.id)? {
            let Ok(schema) = store.db_get_schema(&meta.id) else {
                continue;
            };
            let cal_view = schema.views.iter().find(|v| v.calendar.is_some());
            let mut sources: Vec<(String, DbSource, &str)> = ROLE_SOURCES
                .iter()
                .filter_map(|(role, kind, color)| {
                    role_prop(&schema, role)
                        .filter(|p| p.kind == PropType::Date)
                        .map(|p| (p.id.clone(), *kind, *color))
                })
                .collect();
            if sources.is_empty() {
                if schema.database.app_instance_id.is_some() {
                    if include.contains(&Include::Bills) {
                        bill_events(store, &schema, range, &mut out);
                    }
                    continue;
                }
                let Some(prop) = cal_view
                    .and_then(|v| v.calendar.as_ref())
                    .map(|c| c.date_prop.clone())
                    .filter(|p| schema.property(p).is_some_and(|x| x.kind == PropType::Date))
                else {
                    continue;
                };
                sources.push((prop, DbSource::Event, "gray"));
            }
            // Range queries run over a view without filters (the calendar view when it has none).
            let base = cal_view
                .filter(|v| v.filter.is_none())
                .or_else(|| schema.views.iter().find(|v| v.filter.is_none()))
                .map(|v| v.id.clone());
            let done_ids = role_prop(&schema, "task.status")
                .map(complete_options)
                .unwrap_or_default();
            let status = role_prop(&schema, "task.status").map(|p| p.id.clone());
            let done_flag = role_prop(&schema, "task.done").map(|p| p.id.clone());
            let scheduled = sources
                .iter()
                .find(|s| s.1 == DbSource::Scheduled)
                .map(|s| s.0.clone());
            let props = super::ics::EventProps::of(&schema);
            let is_done = |r: &emp_store::dbmodel::RowDto| {
                status.as_ref().is_some_and(|p| {
                    matches!(r.values.get(p), Some(CellValue::Status { v: Some(o) } | CellValue::Select { v: Some(o) }) if done_ids.contains(o))
                }) || done_flag
                    .as_ref()
                    .is_some_and(|p| matches!(r.values.get(p), Some(CellValue::Check { v: true })))
            };
            let rule = role_prop(&schema, "task.recurrence")
                .filter(|_| repeats)
                .map(|p| p.id.clone());
            if let Some(rule) = rule {
                let due = role_prop(&schema, "task.due").map(|p| p.id.clone());
                let date = |r: &emp_store::dbmodel::RowDto, p: Option<&String>| match p
                    .and_then(|p| r.values.get(p))
                {
                    Some(CellValue::Date { v }) => v.clone(),
                    _ => None,
                };
                for r in super::db::all_rows(store, &meta.id, None).unwrap_or_default() {
                    let Some(CellValue::Recurrence { v: Some(rv) }) = r.values.get(&rule) else {
                        continue;
                    };
                    if is_done(&r) {
                        continue;
                    }
                    let due = date(&r, due.as_ref());
                    let Some(shown) = date(&r, scheduled.as_ref()).or_else(|| due.clone()) else {
                        continue;
                    };
                    let title =
                        super::finance::text(r.values.get(&schema.database.primary_prop_id));
                    for (day, start, end) in task_repeats(rv, due.as_ref(), &shown, range, tz) {
                        if out.len() >= MAX_EVENTS {
                            return Ok(out);
                        }
                        out.push(CalendarEventDto {
                            id: format!("{}@{day}", r.id),
                            source: "db".into(),
                            calendar_id: meta.id.clone(),
                            title: if title.trim().is_empty() {
                                "Untitled".into()
                            } else {
                                title.clone()
                            },
                            start,
                            end,
                            all_day: !shown.time,
                            tz: shown.tz.clone(),
                            location: None,
                            description: None,
                            color: "blue".into(),
                            recurring: true,
                            done: false,
                            series: None,
                            amount: None,
                            link: Some(json!({ "t": "row", "id": r.id })),
                        });
                    }
                }
            }
            // Repeating events of the person's own: one row each, drawn on every day of its rule.
            if let Some((prop, _, color)) = sources
                .iter()
                .find(|s| s.1 == DbSource::Event && props.repeat.is_some())
            {
                for r in super::db::all_rows(store, &meta.id, None).unwrap_or_default() {
                    let (Some(series), Some(CellValue::Date { v: Some(d) })) =
                        (super::ics::Series::of(&r, props), r.values.get(prop))
                    else {
                        continue;
                    };
                    let Some(base) = local_day(d, tz) else {
                        continue;
                    };
                    // An event of several days may have started before the first day asked for.
                    let end = emp_store::dbmodel::DateValue {
                        start: d.end.clone().unwrap_or_else(|| d.start.clone()),
                        ..d.clone()
                    };
                    let length = local_day(&end, tz)
                        .map_or(0, |e| (e - base).num_days())
                        .max(0);
                    let from = range.from - chrono::Duration::days(length + 1);
                    let title =
                        super::finance::text(r.values.get(&schema.database.primary_prop_id));
                    for day in series.days(base, from, range.to + chrono::Duration::days(1)) {
                        let Some((start, end)) = days_later(d, (day - base).num_days(), tz) else {
                            continue;
                        };
                        if !range.covers(&start, &end, !d.time) {
                            continue;
                        }
                        if out.len() >= MAX_EVENTS {
                            return Ok(out);
                        }
                        out.push(CalendarEventDto {
                            id: if day == base {
                                r.id.clone()
                            } else {
                                format!("{}@{day}", r.id)
                            },
                            source: "db".into(),
                            calendar_id: meta.id.clone(),
                            title: if title.trim().is_empty() {
                                "Untitled".into()
                            } else {
                                title.clone()
                            },
                            start,
                            end,
                            all_day: !d.time,
                            tz: d.tz.clone(),
                            location: row_text(&r, props.location),
                            description: row_text(&r, props.notes),
                            color: (*color).into(),
                            recurring: true,
                            done: false,
                            series: Some(json!({ "rrule": series.rrule, "start": d.start })),
                            amount: None,
                            link: Some(json!({ "t": "row", "id": r.id })),
                        });
                    }
                }
            }
            let mut all: Option<Vec<emp_store::dbmodel::RowDto>> = None;
            for (prop, kind, color) in &sources {
                let rows = match &base {
                    Some(v) => match store.db_query_range(&meta.id, v, prop, &f, &t) {
                        Ok(r) => r,
                        Err(_) => continue,
                    },
                    None => {
                        if all.is_none() {
                            all = Some(
                                super::db::all_rows(store, &meta.id, None).unwrap_or_default(),
                            );
                        }
                        all.clone().unwrap_or_default()
                    }
                };
                for r in rows {
                    let Some(CellValue::Date { v: Some(d) }) = r.values.get(prop) else {
                        continue;
                    };
                    let end = d.end.clone().unwrap_or_else(|| d.start.clone());
                    if !range.covers(&d.start, &end, !d.time)
                        || (*kind == DbSource::Event && super::ics::Series::of(&r, props).is_some())
                    {
                        continue;
                    }
                    let done = is_done(&r);
                    if done && !with_done {
                        continue;
                    }
                    if *kind == DbSource::Due && scheduled.as_ref().is_some_and(|s| has_date(&r, s))
                    {
                        continue;
                    }
                    let title =
                        super::finance::text(r.values.get(&schema.database.primary_prop_id));
                    let (location, description) = match kind {
                        DbSource::Event => {
                            (row_text(&r, props.location), row_text(&r, props.notes))
                        }
                        DbSource::Due => (None, Some("Due".to_owned())),
                        _ => (None, None),
                    };
                    out.push(CalendarEventDto {
                        id: r.id.clone(),
                        source: "db".into(),
                        calendar_id: meta.id.clone(),
                        title: if title.trim().is_empty() {
                            "Untitled".into()
                        } else {
                            title
                        },
                        start: d.start.clone(),
                        end,
                        all_day: !d.time,
                        tz: d.tz.clone(),
                        location,
                        description,
                        color: (*color).into(),
                        recurring: false,
                        done,
                        series: None,
                        amount: None,
                        link: Some(json!({ "t": "row", "id": r.id })),
                    });
                    if out.len() >= MAX_EVENTS {
                        return Ok(out);
                    }
                }
            }
        }
    }
    Ok(out)
}

/// `calendar_events({ from, to, sources?, include? }) → CalendarEvent[]` from local caches only (works offline).
#[tauri::command]
pub async fn calendar_events(app: AppHandle, req: EventsReq) -> ApiResult<Vec<CalendarEventDto>> {
    let sources = req
        .sources
        .unwrap_or_else(|| vec![Source::Google, Source::Ics, Source::Db]);
    validate::list_len("sources", sources.len(), 3)?;
    let include = req.include.unwrap_or_default();
    validate::list_len("include", include.len(), 3)?;
    blocking(move || {
        let store = app.state::<AppState>().session()?;
        let range = EventRange::parse(&req.from, &req.to, calendar_zone(&store)?)?;
        let mut out = Vec::new();
        if sources.contains(&Source::Google) {
            out.extend(google_events(&store, &range)?);
        }
        if sources.contains(&Source::Ics) {
            out.extend(super::ics::local_events(&store, &range, MAX_EVENTS)?);
        }
        if sources.contains(&Source::Db) {
            out.extend(db_events_with(&store, &range, &include)?);
        }
        out.sort_by(|a, b| a.start.cmp(&b.start).then_with(|| a.title.cmp(&b.title)));
        out.truncate(MAX_EVENTS);
        Ok(out)
    })
    .await
}

/// When an event starts, for putting a series' instances in order (all-day ones at UTC midnight).
fn event_start(start: &str) -> Option<DateTime<Utc>> {
    if let Ok(d) = NaiveDate::parse_from_str(start, "%Y-%m-%d") {
        return Some(d.and_time(chrono::NaiveTime::MIN).and_utc());
    }
    DateTime::parse_from_rfc3339(start)
        .ok()
        .map(|t| t.with_timezone(&Utc))
}

/// Search documents of the Google Calendar cache (see [`super::ics::search_docs`]): one hidden document per synced
/// calendar and one per event; a repeating series is one document at its next instance (else its last one).
pub fn search_docs(
    store: &Store,
    now: DateTime<Utc>,
    limit: usize,
    cals: &mut Vec<emp_store::search::SearchDoc>,
    out: &mut Vec<emp_store::search::EventDoc>,
) -> ApiResult<()> {
    for (id, _) in accounts(store)? {
        let cfg = settings(store, &id)?;
        let known: HashMap<String, GcalCalendar> = cached_calendars(store, &id)?
            .into_iter()
            .map(|c| (c.id.clone(), c))
            .collect();
        for cal in &cfg.calendar_ids {
            let info = known.get(cal);
            let color = info
                .map(|c| c.color)
                .unwrap_or(emp_integrations::google::convert::BlockColor::Blue);
            cals.push(super::ics::calendar_doc(
                cal,
                info.map_or("Google Calendar", |c| c.summary.as_str()),
            ));
            // One document per series: the next instance (else the latest).
            let mut series: BTreeMap<
                String,
                (i64, emp_integrations::google::calendar::CalendarEventDto),
            > = BTreeMap::new();
            for e in load_cached(store, &id, cal, cfg.chunks.get(cal).copied().unwrap_or(0))? {
                let key = e.recurring_event_id.clone().unwrap_or_else(|| e.id.clone());
                let d = e.to_dto(color);
                let Some(at) = event_start(&d.start) else {
                    continue;
                };
                let at = at.timestamp_millis();
                let better = match series.get(&key) {
                    None => true,
                    Some((cur, _)) => {
                        let (n, c) = (now.timestamp_millis(), *cur);
                        (at >= n && (c < n || at < c)) || (at < n && c < n && at > c)
                    }
                };
                if better {
                    series.insert(key, (at, d));
                }
            }
            for (at, d) in series.into_values() {
                if out.len() >= limit {
                    return Ok(());
                }
                out.push(super::ics::event_doc(
                    &d.calendar_id,
                    &d.id,
                    &d.title,
                    [d.location.as_deref(), d.description.as_deref()],
                    at,
                    d.start,
                ));
            }
        }
    }
    Ok(())
}

// ───────────────────────────────────────────────────────────────────────────── Docs

/// `gdocs_import` request.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DocsImportReq {
    account_id: String,
    url: String,
    workspace_id: String,
    parent_id: Option<String>,
    on_event: tauri::ipc::JavaScriptChannelId,
}

/// What a pasted Google link should look like, in the words of the error a person sees.
pub const DOC_LINK_HELP: &str = "Paste the link of a Google Doc. Open the document in Google Docs and copy the address; it starts with https://docs.google.com/document/.";
/// [`DOC_LINK_HELP`] for spreadsheets.
pub const SHEET_LINK_HELP: &str = "Paste the link of a Google Sheet. Open the spreadsheet in Google Sheets and copy the address; it starts with https://docs.google.com/spreadsheets/.";

/// What a Google file link points at.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LinkKind {
    /// `docs.google.com/document/…`
    Doc,
    /// `docs.google.com/spreadsheets/…`
    Sheet,
    /// Slides, Forms, Drawings or a Drive file link.
    Other,
}

/// Validates a pasted link (or bare file id) for `want` before anything is sent, with a plain message that says
/// what to paste instead: a Sheet link given to the Docs import (and the other way round), Slides, Drive file links,
/// other sites and links without a file id are refused here (`INVALID`, `details.field`).
pub fn google_link(field: &str, url: &str, want: LinkKind) -> ApiResult<()> {
    let help = if want == LinkKind::Sheet {
        SHEET_LINK_HELP
    } else {
        DOC_LINK_HELP
    };
    let t = url.trim();
    if t.is_empty() || t.len() > validate::MAX_URL {
        return Err(ApiError::invalid(field, help));
    }
    let id_check = |kind: LinkKind| match kind {
        LinkKind::Doc => emp_integrations::google::docs::extract_document_id(t).is_ok(),
        LinkKind::Sheet => emp_integrations::google::sheets::extract_spreadsheet_id(t).is_ok(),
        LinkKind::Other => false,
    };
    // A bare file id (what Google's own share dialogs sometimes give).
    if !t.contains('/') {
        return if id_check(want) {
            Ok(())
        } else {
            Err(ApiError::invalid(field, help))
        };
    }
    let Ok(u) = url::Url::parse(t) else {
        return Err(ApiError::invalid(field, help));
    };
    let host = u.host_str().unwrap_or_default();
    let path = u.path();
    let got = if host == "docs.google.com" && path.contains("/document/") {
        LinkKind::Doc
    } else if host == "docs.google.com" && path.contains("/spreadsheets/") {
        LinkKind::Sheet
    } else if host == "docs.google.com" || host == "drive.google.com" {
        LinkKind::Other
    } else {
        return Err(ApiError::invalid(field, help));
    };
    match (want, got) {
        (LinkKind::Doc, LinkKind::Sheet) => Err(ApiError::invalid(
            field,
            "That’s a link to a Google Sheet. Import it as a spreadsheet instead.",
        )),
        (LinkKind::Sheet, LinkKind::Doc) => Err(ApiError::invalid(
            field,
            "That’s a link to a Google Doc. Import it as a document instead.",
        )),
        (_, LinkKind::Other) if host == "drive.google.com" => Err(ApiError::invalid(
            field,
            format!(
                "That’s a Google Drive link. Open the file in Google {} and copy the address from there.",
                if want == LinkKind::Sheet {
                    "Sheets"
                } else {
                    "Docs"
                }
            ),
        )),
        (_, LinkKind::Other) => Err(ApiError::invalid(
            field,
            "Ultranote can bring in Google Docs and Google Sheets, but not Slides, Forms or Drawings.",
        )),
        _ if u.scheme() != "https" || !id_check(want) => Err(ApiError::invalid(field, help)),
        _ => Ok(()),
    }
}

/// The scope a feature needs on the connected account (Docs import, Sheets import, export to Drive).
fn feature_scope(feature: GoogleFeature) -> &'static str {
    use emp_integrations::oauth::scopes;
    match feature {
        GoogleFeature::Calendar => scopes::CALENDAR_READONLY,
        GoogleFeature::DocsImport => scopes::DOCUMENTS_READONLY,
        GoogleFeature::SheetsImport => scopes::SPREADSHEETS_READONLY,
        GoogleFeature::Export => scopes::DRIVE_FILE,
    }
}

/// `AUTH_REQUIRED` (field `feature`) when the account has not granted what `feature` needs yet; the app then asks
/// Google for it (`google_connect({ feature, accountId })`) and tries again.
pub fn require_scope(store: &Store, account_id: &str, feature: GoogleFeature) -> ApiResult<()> {
    let d = account(store, account_id)?;
    if d.scopes.iter().any(|s| s == feature_scope(feature)) {
        return Ok(());
    }
    let what = match feature {
        GoogleFeature::Calendar => "see your Google Calendar",
        GoogleFeature::DocsImport => "read your Google Docs",
        GoogleFeature::SheetsImport => "read your Google Sheets",
        GoogleFeature::Export => "create files in your Google Drive",
    };
    Err(ApiError::new(
        ErrorCode::AuthRequired,
        format!("Google hasn’t allowed Ultranote to {what} yet. Connect again to allow it."),
    )
    .with_field("feature"))
}

struct NoResolve;
impl emp_store::import::markdown::Resolve for NoResolve {}

/// Maps an integration error for a job body (tests pass a plain mapping; the commands also mark `reauth_required`).
pub type ErrMap<'a> = &'a (dyn Fn(IntegrationError) -> ApiError + Send + Sync);

/// `gdocs_import({ accountId, url, workspaceId, parentId, onEvent })` (job) ⇒ `{ page, warnings }`. The link and the
/// account's permission are checked before the job starts.
#[tauri::command]
pub async fn gdocs_import(
    webview: Webview,
    state: State<'_, AppState>,
    req: DocsImportReq,
) -> ApiResult<JobRef> {
    validate::id("accountId", &req.account_id)?;
    google_link("url", &req.url, LinkKind::Doc)?;
    validate::id("workspaceId", &req.workspace_id)?;
    validate::opt_id("parentId", req.parent_id.as_deref())?;
    let store = state.session()?;
    let s = session_for(&state, &store, &req.account_id)?;
    require_scope(&store, &req.account_id, GoogleFeature::DocsImport)?;
    let sink = job_sink(&webview, &req.on_event);
    let app = webview.app_handle().clone();
    Ok(state
        .jobs
        .spawn("gdocs_import", true, store.now(), sink, move |ctx| {
            let err = |e| integration_err_for(&app, &req.account_id, e, GoogleOp::ImportDoc);
            import_doc(
                &store,
                &s,
                &req.url,
                &req.workspace_id,
                req.parent_id.as_deref(),
                ctx,
                &err,
            )
        }))
}

/// The body of `gdocs_import`: reads the document from Google and creates a page from it.
pub fn import_doc(
    store: &Store,
    s: &GoogleSession,
    url: &str,
    workspace_id: &str,
    parent_id: Option<&str>,
    ctx: &JobCtx,
    err: ErrMap<'_>,
) -> ApiResult<Value> {
    ctx.report(0, 2, Some("Reading the document from Google"));
    let doc =
        tauri::async_runtime::block_on(emp_integrations::google::docs::import_document(s, url))
            .map_err(err)?;
    ctx.check_cancelled()?;
    ctx.report(1, 2, Some("Creating the page"));
    let conv = crate::jobs::catch_panics(|| {
        emp_store::import::html::convert(&doc.content, &mut NoResolve)
    })
    .map_err(|_| ApiError::invalid("url", "This document couldn’t be converted."))??;
    let mut warnings = doc.warnings;
    warnings.extend(
        conv.unsupported
            .iter()
            .map(|u| format!("Converted approximately: {u}")),
    );
    let title: String = conv
        .title
        .clone()
        .filter(|t| !t.trim().is_empty())
        .unwrap_or_else(|| doc.file.name.clone())
        .chars()
        .filter(|c| !c.is_control())
        .take(validate::MAX_TITLE)
        .collect();
    let created = store.page_create(PageCreate {
        workspace_id: workspace_id.to_owned(),
        parent_id: parent_id.map(str::to_owned),
        kind: PageKind::Doc,
        title: Some(title),
        icon: None,
        after_id: None,
        template_page_id: None,
        doc: Some(conv.doc),
        flags: None,
    })?;
    ctx.report(2, 2, Some("Done"));
    Ok(json!({ "page": created.meta, "warnings": warnings }))
}

/// `gdocs_export` request.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DocsExportReq {
    account_id: String,
    page_id: String,
    on_event: tauri::ipc::JavaScriptChannelId,
}

struct TitleResolver(HashMap<String, String>);
impl emp_store::doc::PageResolver for TitleResolver {
    fn title(&self, page_id: &str) -> Option<String> {
        self.0.get(page_id).cloned()
    }
}

/// `gdocs_export({ accountId, pageId, onEvent })` (job) ⇒ `{ fileId, webViewLink }` ("Export again" updates the same
/// file through its sync link).
#[tauri::command]
pub async fn gdocs_export(
    webview: Webview,
    state: State<'_, AppState>,
    req: DocsExportReq,
) -> ApiResult<JobRef> {
    validate::id("accountId", &req.account_id)?;
    validate::id("pageId", &req.page_id)?;
    let store = state.session()?;
    let s = session_for(&state, &store, &req.account_id)?;
    require_scope(&store, &req.account_id, GoogleFeature::Export)?;
    let sink = job_sink(&webview, &req.on_event);
    let app = webview.app_handle().clone();
    Ok(state
        .jobs
        .spawn("gdocs_export", true, store.now(), sink, move |ctx| {
            let err = |e| integration_err_for(&app, &req.account_id, e, GoogleOp::Export);
            export_doc(&store, &s, &req.page_id, &req.account_id, ctx, &err)
        }))
}

/// The body of `gdocs_export`: the page as HTML, uploaded as a Google Doc (or replacing the one exported before).
pub fn export_doc(
    store: &Store,
    s: &GoogleSession,
    page_id: &str,
    account_id: &str,
    ctx: &JobCtx,
    err: ErrMap<'_>,
) -> ApiResult<Value> {
    ctx.report(0, 2, Some("Preparing the page"));
    let page = store.page_get(page_id)?;
    let doc = page.doc.ok_or_else(|| {
        ApiError::invalid("pageId", "Only pages with text can go to Google Docs.")
    })?;
    let titles: HashMap<String, String> = store
        .page_tree(&page.meta.workspace_id)?
        .into_iter()
        .map(|m| (m.id, m.title))
        .collect();
    let html = emp_store::doc::html::to_html(&doc, &TitleResolver(titles));
    let link = store
        .sync_links_for_local(page_id)?
        .into_iter()
        .find(|l| l.provider == DOCS_LINK);
    ctx.check_cancelled()?;
    ctx.report(1, 2, Some("Uploading to Google Docs"));
    let (file, _) =
        tauri::async_runtime::block_on(emp_integrations::google::docs::export_document(
            s,
            &page.meta.title,
            &html,
            link.as_ref().map(|l| l.remote_id.as_str()),
        ))
        .map_err(err)?;
    record_link(
        store,
        DOCS_LINK,
        page_id,
        &file.file_id,
        account_id,
        link.as_ref(),
    )?;
    ctx.report(2, 2, Some("Done"));
    Ok(json!({ "fileId": file.file_id, "webViewLink": file.web_view_link }))
}

fn record_link(
    store: &Store,
    provider: &str,
    local: &str,
    remote: &str,
    account: &str,
    existing: Option<&emp_store::repo::sync_links::SyncLink>,
) -> ApiResult<()> {
    let link = emp_store::repo::sync_links::SyncLink {
        id: existing.map(|l| l.id.clone()).unwrap_or_default(),
        provider: provider.to_owned(),
        local_id: local.to_owned(),
        remote_id: remote.to_owned(),
        etag: None,
        account_id: Some(account.to_owned()),
        last_synced_rev: existing.map_or(0, |l| l.last_synced_rev),
        updated_at: now_ms(),
    };
    store.sync_link_upsert(provider, local, link)?;
    Ok(())
}

// ───────────────────────────────────────────────────────────────────────────── Sheets

/// `gsheets_import` request.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SheetsImportReq {
    account_id: String,
    url: String,
    workspace_id: String,
    parent_id: Option<String>,
    as_database: bool,
    on_event: tauri::ipc::JavaScriptChannelId,
}

fn imported_input(c: &emp_integrations::google::sheets::ImportedCell) -> Option<String> {
    use emp_integrations::google::sheets::CellValue as G;
    if let Some(f) = &c.formula
        && f.is_supported()
    {
        let t = f.text.trim();
        return Some(if t.starts_with('=') {
            t.to_owned()
        } else {
            format!("={t}")
        });
    }
    match &c.value {
        G::Empty => None,
        G::Bool(b) => Some(if *b { "TRUE".into() } else { "FALSE".into() }),
        G::Number(n) => n.is_finite().then(|| n.to_string()),
        // Text that would parse as a formula or number stays text.
        G::Text(t) if t.starts_with(['=', '+', '-', '@']) => Some(format!("'{t}")),
        G::Text(t) => Some(t.clone()),
    }
}

fn imported_text(c: &emp_integrations::google::sheets::ImportedCell) -> String {
    use emp_integrations::google::sheets::CellValue as G;
    match &c.value {
        G::Empty => String::new(),
        G::Bool(b) => b.to_string(),
        G::Number(n) => n.to_string(),
        G::Text(t) => t.clone(),
    }
}

/// CSV with quoting of every field that needs it.
#[must_use]
pub fn to_csv(rows: &[Vec<String>]) -> String {
    let mut out = String::new();
    for r in rows {
        let line: Vec<String> = r
            .iter()
            .map(|f| {
                if f.contains([',', '"', '\n', '\r']) {
                    format!("\"{}\"", f.replace('"', "\"\""))
                } else {
                    f.clone()
                }
            })
            .collect();
        out.push_str(&line.join(","));
        out.push_str("\r\n");
    }
    out
}

/// `gsheets_import({ accountId, url, workspaceId, parentId, asDatabase, onEvent })` (job) ⇒ `{ page, warnings }`:
/// a spreadsheet with every sheet (supported formulas are mapped; others import as values) or, with `asDatabase`,
/// the first sheet as a database. The link and the account's permission are checked before the job starts.
#[tauri::command]
pub async fn gsheets_import(
    webview: Webview,
    state: State<'_, AppState>,
    req: SheetsImportReq,
) -> ApiResult<JobRef> {
    validate::id("accountId", &req.account_id)?;
    google_link("url", &req.url, LinkKind::Sheet)?;
    validate::id("workspaceId", &req.workspace_id)?;
    validate::opt_id("parentId", req.parent_id.as_deref())?;
    let store = state.session()?;
    let s = session_for(&state, &store, &req.account_id)?;
    require_scope(&store, &req.account_id, GoogleFeature::SheetsImport)?;
    let sink = job_sink(&webview, &req.on_event);
    let app = webview.app_handle().clone();
    Ok(state
        .jobs
        .spawn("gsheets_import", true, store.now(), sink, move |ctx| {
            if !req.as_database {
                super::market::ensure_sheet_host(&app, &store);
            }
            let err = |e| integration_err_for(&app, &req.account_id, e, GoogleOp::ImportSheet);
            import_sheet(
                &store,
                &s,
                &req.url,
                &req.workspace_id,
                req.parent_id.as_deref(),
                req.as_database,
                ctx,
                &err,
            )
        }))
}

/// The body of `gsheets_import`.
#[allow(clippy::too_many_arguments)]
pub fn import_sheet(
    store: &Store,
    s: &GoogleSession,
    url: &str,
    workspace_id: &str,
    parent_id: Option<&str>,
    as_database: bool,
    ctx: &JobCtx,
    err: ErrMap<'_>,
) -> ApiResult<Value> {
    ctx.report(0, 2, Some("Reading the spreadsheet from Google"));
    let sp = tauri::async_runtime::block_on(emp_integrations::google::sheets::import_spreadsheet(
        s,
        url,
        emp_integrations::google::sheets::DEFAULT_MAX_CELLS,
    ))
    .map_err(err)?;
    ctx.check_cancelled()?;
    let mut warnings = sp.warnings.clone();
    let title: String = sp
        .meta
        .title
        .chars()
        .filter(|c| !c.is_control())
        .take(validate::MAX_TITLE)
        .collect();
    let title = if title.trim().is_empty() {
        "Imported spreadsheet".to_owned()
    } else {
        title
    };
    if as_database {
        ctx.report(1, 2, Some("Creating the database"));
        let first = sp
            .sheets
            .first()
            .ok_or_else(|| ApiError::invalid("url", "This spreadsheet has nothing to import."))?;
        let rows: Vec<Vec<String>> = first
            .rows
            .iter()
            .map(|r| r.iter().map(imported_text).collect())
            .collect();
        let (page, w) = store
            .sheet_import_file(
                &format!("{title}.csv"),
                to_csv(&rows).as_bytes(),
                workspace_id,
                parent_id,
                true,
                ctx,
            )
            .map_err(|e| cancelled_or(ctx, e.into()))?;
        warnings.extend(w);
        if sp.sheets.len() > 1 {
            warnings.push("Only the first sheet became a database.".into());
        }
        ctx.report(2, 2, Some("Done"));
        return Ok(json!({ "page": page, "warnings": warnings }));
    }
    let created = store.sheet_workbook_create(workspace_id, parent_id, &title, None)?;
    let mut sheet_ids: Vec<String> = created.sheets.iter().map(|m| m.id.clone()).collect();
    let n = sp.sheets.len() as u64;
    for (i, sh) in sp.sheets.iter().enumerate() {
        ctx.check_cancelled()?;
        ctx.report(1 + i as u64, n + 1, Some("Filling in the sheets"));
        let name: String = super::sheet::sheet_name("name", &sh.meta.title)
            .map(|()| sh.meta.title.clone())
            .unwrap_or_else(|_| format!("Sheet{}", i + 1));
        let sid = if i == 0 {
            let id = sheet_ids
                .first()
                .cloned()
                .ok_or_else(|| ApiError::internal("workbook has no sheet"))?;
            let _ = store.sheet_update(
                &id,
                serde_json::from_value(json!({ "name": name }))
                    .map_err(|_| ApiError::internal("patch"))?,
            );
            id
        } else {
            let m = store.sheet_add(
                &created.page.id,
                Some(&name),
                sheet_ids.last().map(String::as_str),
                None,
            )?;
            sheet_ids.push(m.id.clone());
            m.id
        };
        // Formulas Ultranote doesn't support import as their values; the import's warnings name them per sheet.
        let mut edits = Vec::new();
        for (r, row) in sh.rows.iter().enumerate() {
            for (c, cell) in row.iter().enumerate() {
                if let Some(input) = imported_input(cell)
                    && let (Ok(row), Ok(col)) = (u32::try_from(r), u32::try_from(c))
                {
                    edits.push(emp_sheets::CellEdit {
                        row,
                        col,
                        input: Some(input),
                    });
                }
            }
        }
        for chunk in edits.chunks(50_000) {
            store.sheet_set_cells(&sid, chunk.to_vec(), emp_sheets::Rect::default(), None)?;
        }
    }
    warnings.sort();
    warnings.dedup();
    ctx.report(n + 1, n + 1, Some("Done"));
    Ok(json!({ "page": created.page, "warnings": warnings }))
}

/// `gsheets_export.source`.
#[derive(Debug, Deserialize)]
#[serde(untagged)]
pub enum SheetsSource {
    /// A workbook.
    #[serde(rename_all = "camelCase")]
    Workbook {
        /// Workbook.
        workbook_id: String,
    },
    /// A database (optionally through a view).
    #[serde(rename_all = "camelCase")]
    Database {
        /// Database.
        database_id: String,
        /// View.
        #[serde(default)]
        view_id: Option<String>,
    },
}

/// `gsheets_export` request.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SheetsExportReq {
    account_id: String,
    source: SheetsSource,
    on_event: tauri::ipc::JavaScriptChannelId,
}

fn text_cell(s: &str) -> ExportCell {
    if s.is_empty() {
        ExportCell::Empty
    } else if let Ok(n) = s.trim().parse::<f64>() {
        if n.is_finite() {
            ExportCell::Number(n)
        } else {
            ExportCell::Text(s.to_owned())
        }
    } else {
        ExportCell::Text(s.to_owned())
    }
}

fn workbook_sheets(store: &Store, workbook_id: &str) -> ApiResult<Vec<ExportSheet>> {
    let wb = store.sheet_workbook_get(workbook_id)?;
    let mut out = Vec::new();
    let mut formulas = 0usize;
    for m in wb.sheets.iter().filter(|m| !m.hidden) {
        let (rows, cols) = (m.max_row + 1, m.max_col + 1);
        let mut grid = vec![vec![ExportCell::Empty; cols as usize]; rows as usize];
        let band = (1_000_000 / cols.max(1)).max(1);
        let mut r0 = 0;
        while r0 < rows {
            let r1 = (r0 + band - 1).min(rows - 1);
            let range = store.sheet_get_range(
                &m.id,
                emp_sheets::Rect {
                    r0,
                    c0: 0,
                    r1,
                    c1: cols - 1,
                },
            )?;
            let p = &range.data.cells;
            for i in 0..p.r.len() {
                let (r, c) = (p.r[i] as usize, p.c[i] as usize);
                let Some(slot) = grid.get_mut(r).and_then(|row| row.get_mut(c)) else {
                    continue;
                };
                let d = p.d.get(i).cloned().unwrap_or_default();
                *slot = if p.f.get(i) == Some(&1) && formulas < MAX_EXPORT_FORMULAS {
                    formulas += 1;
                    match store.sheet_get_cell(&m.id, p.r[i], p.c[i]) {
                        Ok(info) if info.input.starts_with('=') => ExportCell::Formula(info.input),
                        _ => text_cell(&d),
                    }
                } else {
                    match p.k.get(i) {
                        Some(1) => text_cell(&d),
                        Some(3) => ExportCell::Bool(d.eq_ignore_ascii_case("true")),
                        Some(0) | None => ExportCell::Empty,
                        _ => ExportCell::Text(d),
                    }
                };
            }
            r0 = r1 + 1;
        }
        out.push(ExportSheet {
            title: m.name.clone(),
            rows: grid,
            frozen_rows: m.frozen.rows,
            ..ExportSheet::default()
        });
    }
    Ok(out)
}

/// `gsheets_export({ accountId, source: { workbookId } | { databaseId, viewId? }, onEvent })` (job)
/// ⇒ `{ fileId, webViewLink }` (a new spreadsheet in the user's Drive, scope `drive.file`).
#[tauri::command]
pub async fn gsheets_export(
    webview: Webview,
    state: State<'_, AppState>,
    req: SheetsExportReq,
) -> ApiResult<JobRef> {
    validate::id("accountId", &req.account_id)?;
    match &req.source {
        SheetsSource::Workbook { workbook_id } => validate::id("source.workbookId", workbook_id)?,
        SheetsSource::Database {
            database_id,
            view_id,
        } => {
            validate::id("source.databaseId", database_id)?;
            validate::opt_id("source.viewId", view_id.as_deref())?;
        }
    }
    let store = state.session()?;
    let s = session_for(&state, &store, &req.account_id)?;
    require_scope(&store, &req.account_id, GoogleFeature::Export)?;
    let sink = job_sink(&webview, &req.on_event);
    let app = webview.app_handle().clone();
    Ok(state
        .jobs
        .spawn("gsheets_export", true, store.now(), sink, move |ctx| {
            if matches!(req.source, SheetsSource::Workbook { .. }) {
                super::market::ensure_sheet_host(&app, &store);
            }
            let err = |e| integration_err_for(&app, &req.account_id, e, GoogleOp::Export);
            export_sheet(&store, &s, &req.source, &req.account_id, ctx, &err)
        }))
}

/// The body of `gsheets_export`: a spreadsheet's visible sheets (formulas kept) or a database's rows (through a view
/// when given) as a new Google Sheet.
pub fn export_sheet(
    store: &Store,
    s: &GoogleSession,
    source: &SheetsSource,
    account_id: &str,
    ctx: &JobCtx,
    err: ErrMap<'_>,
) -> ApiResult<Value> {
    ctx.report(0, 2, Some("Preparing the data"));
    let (title, local, sheets) = match source {
        SheetsSource::Workbook { workbook_id } => {
            let meta: PageMeta = store
                .page_get_meta(std::slice::from_ref(workbook_id))?
                .into_iter()
                .next()
                .ok_or_else(|| ApiError::not_found("Spreadsheet"))?;
            (
                meta.title,
                workbook_id.clone(),
                workbook_sheets(store, workbook_id)?,
            )
        }
        SheetsSource::Database {
            database_id,
            view_id,
        } => {
            let schema = store.db_get_schema(database_id)?;
            let rows = store.db_export_table(database_id, view_id.as_deref())?;
            let grid = rows
                .iter()
                .enumerate()
                .map(|(i, r)| {
                    r.iter()
                        .map(|c| {
                            if i == 0 {
                                ExportCell::Text(c.clone())
                            } else {
                                text_cell(c)
                            }
                        })
                        .collect()
                })
                .collect();
            let sheet = ExportSheet {
                title: schema.database.title.clone(),
                rows: grid,
                bold_header: true,
                frozen_rows: 1,
                ..ExportSheet::default()
            };
            (
                schema.database.title.clone(),
                database_id.clone(),
                vec![sheet],
            )
        }
    };
    ctx.check_cancelled()?;
    ctx.report(1, 2, Some("Uploading to Google Sheets"));
    let file = tauri::async_runtime::block_on(
        emp_integrations::google::sheets::export_spreadsheet(s, &title, sheets),
    )
    .map_err(err)?;
    let existing = store
        .sync_links_for_local(&local)?
        .into_iter()
        .find(|l| l.provider == SHEETS_LINK);
    record_link(
        store,
        SHEETS_LINK,
        &local,
        &file.file_id,
        account_id,
        existing.as_ref(),
    )?;
    ctx.report(2, 2, Some("Done"));
    Ok(json!({ "fileId": file.file_id, "webViewLink": file.web_view_link }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn own_events_database_appears_once_with_location_and_notes() {
        // EE-07: `calendar_events` is the only source of the Calendar's own Events rows (the page adds none), and it
        // carries their Location and Notes.
        use emp_store::dbmodel::{
            CellValue, DateValue, DbCreate, Layout, PropType, PropertySpec, rich,
        };
        let (_dir, store) = super::super::finance::test_support::temp_store();
        let ws = store.workspace_list().unwrap().remove(0).id;
        let db = store
            .db_create(DbCreate::new(&ws, None, "Events").with_properties(vec![
                PropertySpec::new("When", PropType::Date),
                PropertySpec::new("Location", PropType::Text),
                PropertySpec::new("Notes", PropType::Text),
            ]))
            .unwrap();
        let schema = store.db_get_schema(&db.page.id).unwrap();
        let prop = |n: &str| schema.property_named(n).unwrap().id.clone();
        store
            .db_view_create(&db.page.id, "Calendar", Layout::Calendar, None)
            .unwrap();
        let mut row = BTreeMap::new();
        row.insert(
            schema.database.primary_prop_id.clone(),
            CellValue::Text { v: rich("Dentist") },
        );
        row.insert(
            prop("When"),
            CellValue::Date {
                v: Some(DateValue {
                    start: "2026-11-27T14:00:00Z".into(),
                    end: Some("2026-11-27T15:00:00Z".into()),
                    time: true,
                    tz: None,
                }),
            },
        );
        row.insert(
            prop("Location"),
            CellValue::Text {
                v: rich("Main St 5"),
            },
        );
        row.insert(
            prop("Notes"),
            CellValue::Text {
                v: rich("Bring card"),
            },
        );
        store
            .db_rows_insert_bulk(&db.page.id, vec![row], None)
            .unwrap();
        let day = |s: &str| NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap();
        let days = |a: &str, b: &str| EventRange::days(day(a), day(b), chrono_tz::Tz::UTC);
        let ev = db_events(&store, &days("2026-11-01", "2026-11-30")).unwrap();
        assert_eq!(ev.len(), 1, "{ev:?}");
        assert_eq!(ev[0].title, "Dentist");
        assert_eq!(ev[0].location.as_deref(), Some("Main St 5"));
        assert_eq!(ev[0].description.as_deref(), Some("Bring card"));
        assert_eq!(ev[0].calendar_id, db.page.id);
        assert!(!ev[0].all_day);
        assert!(
            db_events(&store, &days("2026-12-01", "2026-12-31"))
                .unwrap()
                .is_empty()
        );
        // A database without a calendar view stays off the calendar.
        let plain = store
            .db_create(
                DbCreate::new(&ws, None, "Reading list")
                    .with_properties(vec![PropertySpec::new("Due", PropType::Date)]),
            )
            .unwrap();
        let ps = store.db_get_schema(&plain.page.id).unwrap();
        let mut r2 = BTreeMap::new();
        r2.insert(
            ps.property_named("Due").unwrap().id.clone(),
            CellValue::Date {
                v: Some(DateValue {
                    start: "2026-11-20".into(),
                    end: None,
                    time: false,
                    tz: None,
                }),
            },
        );
        store
            .db_rows_insert_bulk(&plain.page.id, vec![r2], None)
            .unwrap();
        assert_eq!(
            db_events(&store, &days("2026-11-01", "2026-11-30"))
                .unwrap()
                .len(),
            1
        );
    }

    /// What the Calendar adds to a day's events: finished tasks, the later days of a repeating one and Money's bills. Home
    /// asks for none of it and gets what it always did.
    #[test]
    fn the_calendar_shows_what_is_done_what_repeats_and_what_is_due() {
        use emp_store::dbmodel::{
            CellValue, DateValue, RecurrenceMode, RecurrenceValue, RowCreate, rich,
        };
        use emp_store::repo::lifeapps::LifeappInstall;
        let (_dir, store) = super::super::finance::test_support::temp_store();
        let ws = store.workspace_list().unwrap().remove(0).id;
        let install = |app: &str| {
            let id = store
                .lifeapp_install_in(
                    &LifeappInstall {
                        app_id: app.into(),
                        answers: serde_json::Map::new(),
                        mode: emp_store::lifeapps::answers::Mode::Quick,
                        disabled_keys: vec![],
                        workspace_id: ws.clone(),
                        sample_data: false,
                    },
                    None,
                    &emp_store::NoProgress,
                )
                .unwrap()
                .instance_id;
            store.lifeapp_key_map(&id).unwrap()
        };
        let create = |db: &str, values: Vec<(String, CellValue)>| {
            store
                .db_row_create(RowCreate {
                    database_id: db.into(),
                    values: Some(values.into_iter().collect()),
                    ..RowCreate::default()
                })
                .unwrap()
                .id
        };
        let on = |s: &str, time: bool| CellValue::Date {
            v: Some(DateValue {
                start: s.into(),
                end: None,
                time,
                tz: None,
            }),
        };
        let every = |rrule: &str, dtstart: &str, mode: RecurrenceMode| CellValue::Recurrence {
            v: Some(RecurrenceValue {
                rrule: rrule.into(),
                dtstart: dtstart.into(),
                tz: None,
                mode,
            }),
        };
        let words = |s: &str| CellValue::Text { v: rich(s) };
        let k = install("life-os");
        let p = |key: &str| k[&format!("tasks.prop:{key}")].clone();
        let status = |s: &str| CellValue::Status { v: Some(s.into()) };
        let task = |title: &str, st: &str, due: CellValue, rule: Option<CellValue>| {
            let mut v = vec![
                (p("title"), words(title)),
                (p("status"), status(st)),
                (p("due"), due),
            ];
            v.extend(rule.map(|r| (p("recurrence"), r)));
            create(&k["tasks"], v)
        };
        let done = task("Report", "done", on("2027-03-02", false), None);
        let weekdays = every(
            "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR",
            "2027-03-02",
            RecurrenceMode::Schedule,
        );
        let standup = task(
            "Stand up",
            "scheduled",
            on("2027-03-02T09:30:00.000Z", true),
            Some(weekdays),
        );
        task(
            "Cut hair",
            "scheduled",
            on("2027-03-02", false),
            Some(every(
                "FREQ=WEEKLY",
                "2027-03-02",
                RecurrenceMode::Completion,
            )),
        );
        let m = install("money-hq");
        let r = |key: &str| m[&format!("recurring.prop:{key}")].clone();
        let bill = |name: &str, kind: &str, amount: &str, rule: &str, from: &str| {
            create(
                &m["recurring"],
                vec![
                    (r("name"), words(name)),
                    (
                        r("kind"),
                        CellValue::Select {
                            v: Some(kind.into()),
                        },
                    ),
                    (
                        r("amount"),
                        CellValue::Money {
                            v: Some(amount.into()),
                            cur: "USD".into(),
                        },
                    ),
                    (r("schedule"), every(rule, from, RecurrenceMode::Schedule)),
                ],
            )
        };
        let rent = bill("Rent", "bill", "-1200.50", "FREQ=MONTHLY", "2027-01-31");
        bill("Salary", "income", "3000", "FREQ=MONTHLY", "2027-03-05");
        let day = |s: &str| NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap();
        let range = EventRange::days(day("2027-02-25"), day("2027-03-08"), chrono_tz::Tz::UTC);
        let plain = db_events(&store, &range).unwrap();
        assert!(
            plain
                .iter()
                .all(|e| !e.done && !e.recurring && e.color != "purple")
        );
        assert_eq!(plain.len(), 2, "{plain:?}");

        let all = db_events_with(
            &store,
            &range,
            &[Include::Done, Include::Repeats, Include::Bills],
        )
        .unwrap();
        let by = |title: &str| all.iter().filter(|e| e.title == title).collect::<Vec<_>>();
        assert_eq!((by("Report").len(), by("Report")[0].done), (1, true));
        assert_eq!(by("Report")[0].id, done);
        // The one that is due now is the row itself; the later ones are only shown, at the same time, weekdays only.
        let mut starts: Vec<_> = by("Stand up")
            .iter()
            .map(|e| (e.start.clone(), e.recurring))
            .collect();
        starts.sort_unstable();
        let want = ["02", "03", "04", "05", "08"]
            .map(|d| (format!("2027-03-{d}T09:30:00.000Z"), d != "02"));
        assert_eq!(starts, want);
        assert!(by("Stand up").iter().any(|e| e.id == standup));
        assert_eq!(by("Cut hair").len(), 1, "nobody knows when the next one is");
        // Due on the 31st: the last day of February.
        let rents = by("Rent");
        assert_eq!(rents.len(), 1);
        assert_eq!(
            (rents[0].start.as_str(), rents[0].all_day),
            ("2027-02-28", true)
        );
        assert_eq!(rents[0].id, format!("{rent}@2027-02-28"));
        assert_eq!(
            rents[0].amount,
            Some(json!({ "amount": "1200.50", "currency": "USD" }))
        );
        assert_eq!(rents[0].calendar_id, m["recurring"]);
        assert_eq!(
            by("Salary")[0].calendar_id,
            format!("{}#income", m["recurring"])
        );
    }

    /// A repeating event of the person's own is one row: it is on every day of its rule at the same clock time, whatever the
    /// clocks do, without the days left out; it is there for Home too; and the file it is exported to says the same.
    #[test]
    fn own_events_repeat_and_leave_days_out() {
        use emp_store::dbmodel::{
            CellValue, DateValue, DbCreate, Layout, PropType, PropertySpec, RecurrenceMode,
            RecurrenceValue, rich,
        };
        let (_dir, store) = super::super::finance::test_support::temp_store();
        store
            .settings_set_vault(&json!({ "timezone": "America/New_York" }))
            .unwrap();
        let ws = store.workspace_list().unwrap().remove(0).id;
        let db = store
            .db_create(DbCreate::new(&ws, None, "Events").with_properties(vec![
                PropertySpec::new("When", PropType::Date),
                PropertySpec::new("Repeat", PropType::Recurrence),
                PropertySpec::new("Skipped days", PropType::Text),
            ]))
            .unwrap();
        store
            .db_view_create(&db.page.id, "Calendar", Layout::Calendar, None)
            .unwrap();
        let schema = store.db_get_schema(&db.page.id).unwrap();
        let prop = |n: &str| schema.property_named(n).unwrap().id.clone();
        let row = |title: &str, start: &str, end: &str, time: bool, rule: &str, skipped: &str| {
            BTreeMap::from([
                (
                    schema.database.primary_prop_id.clone(),
                    CellValue::Text { v: rich(title) },
                ),
                (
                    prop("When"),
                    CellValue::Date {
                        v: Some(DateValue {
                            start: start.into(),
                            end: Some(end.into()),
                            time,
                            tz: None,
                        }),
                    },
                ),
                (
                    prop("Repeat"),
                    CellValue::Recurrence {
                        v: Some(RecurrenceValue {
                            rrule: rule.into(),
                            dtstart: start[..10].into(),
                            tz: None,
                            mode: RecurrenceMode::Schedule,
                        }),
                    },
                ),
                (prop("Skipped days"), CellValue::Text { v: rich(skipped) }),
            ])
        };
        // Thursdays at 9 PM in New York (Friday in UTC), over the change of the clocks on March 14 2027.
        let lunch = row(
            "Club",
            "2027-03-05T02:00:00.000Z",
            "2027-03-05T03:30:00.000Z",
            true,
            "FREQ=WEEKLY;BYDAY=TH;UNTIL=20270401",
            "2027-03-25, not a day",
        );
        // A weekend away every month, seen from its second day.
        let away = row(
            "Away",
            "2027-02-27",
            "2027-02-28",
            false,
            "FREQ=MONTHLY;BYMONTHDAY=27",
            "",
        );
        store
            .db_rows_insert_bulk(&db.page.id, vec![lunch, away], None)
            .unwrap();
        let day = |s: &str| NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap();
        let tz = chrono_tz::America::New_York;
        let range = |a: &str, b: &str| EventRange::days(day(a), day(b), tz);
        let club = |a: &str, b: &str| -> Vec<(String, String)> {
            db_events(&store, &range(a, b))
                .unwrap()
                .into_iter()
                .filter(|e| e.title == "Club")
                .map(|e| {
                    assert!(e.recurring);
                    assert_eq!(
                        e.series,
                        Some(json!({ "rrule": "FREQ=WEEKLY;BYDAY=TH;UNTIL=20270401", "start": "2027-03-05T02:00:00.000Z" }))
                    );
                    (e.start, e.end)
                })
                .collect()
        };
        let at = |a: &str, b: &str| (a.to_owned(), b.to_owned());
        assert_eq!(
            club("2027-03-01", "2027-04-30"),
            [
                at("2027-03-05T02:00:00.000Z", "2027-03-05T03:30:00.000Z"),
                at("2027-03-12T02:00:00.000Z", "2027-03-12T03:30:00.000Z"),
                // An hour earlier in UTC: still nine in the evening there.
                at("2027-03-19T01:00:00.000Z", "2027-03-19T02:30:00.000Z"),
                at("2027-04-02T01:00:00.000Z", "2027-04-02T02:30:00.000Z"),
            ]
        );
        assert_eq!(club("2027-03-11", "2027-03-11").len(), 1);
        assert!(club("2027-03-25", "2027-03-25").is_empty(), "left out");
        assert!(club("2027-04-08", "2027-04-08").is_empty(), "it has ended");
        let away = db_events(&store, &range("2027-04-28", "2027-04-28")).unwrap();
        assert_eq!(away.len(), 1);
        assert_eq!(
            (away[0].start.as_str(), away[0].end.as_str()),
            ("2027-04-27", "2027-04-28")
        );
        assert!(away[0].id.ends_with("@2027-04-27"));

        // Out to a file and in again: the same days, in a calendar that knows nothing of this one.
        let props = super::super::ics::EventProps {
            zone: Some(tz),
            ..super::super::ics::EventProps::of(&schema)
        };
        let events: Vec<_> = super::super::db::all_rows(&store, &db.page.id, None)
            .unwrap()
            .iter()
            .filter_map(|r| {
                super::super::ics::row_event(
                    r,
                    &schema.database.primary_prop_id,
                    &prop("When"),
                    props,
                    "v",
                )
            })
            .collect();
        let text = emp_integrations::ics::generate_ics(&emp_integrations::ics::ExportCalendar {
            events,
            dtstamp: Utc::now(),
            ..Default::default()
        })
        .unwrap();
        assert!(
            text.contains("DTSTART;TZID=America/New_York:20270304T210000"),
            "{text}"
        );
        assert!(
            text.contains("RRULE:FREQ=WEEKLY;BYDAY=TH;UNTIL=20270402T035959Z"),
            "{text}"
        );
        assert!(
            text.contains("EXDATE;TZID=America/New_York:20270325T210000"),
            "{text}"
        );
        let back = emp_integrations::ics::parse_ics(text.as_bytes(), &Default::default()).unwrap();
        super::super::ics::store_local_calendar(&store, "events.ics", &back).unwrap();
        let again: Vec<String> =
            super::super::ics::local_events(&store, &range("2027-03-01", "2027-04-30"), 100)
                .unwrap()
                .into_iter()
                .filter(|e| e.title == "Club")
                .map(|e| e.start)
                .collect();
        assert_eq!(again.len(), 4, "{again:?}");
    }

    /// An event late in the evening, one in the small hours and an all-day one are each on exactly one day: the
    /// person's own, whatever the date is in UTC. Database rows, imported calendars and Google agree.
    #[test]
    fn events_are_on_the_day_the_person_lives() {
        use emp_store::dbmodel::{
            CellValue, DateValue, DbCreate, Layout, PropType, PropertySpec, rich,
        };
        for (zone, nine_pm, one_am) in [
            // 9 PM on 24 December and 1 AM on 25 December, there.
            (
                "America/Los_Angeles",
                "2026-12-25T05:00:00Z",
                "2026-12-25T09:00:00Z",
            ),
            ("Asia/Tokyo", "2026-12-24T12:00:00Z", "2026-12-24T16:00:00Z"),
            ("UTC", "2026-12-24T21:00:00Z", "2026-12-25T01:00:00Z"),
        ] {
            let (_dir, store) = super::super::finance::test_support::temp_store();
            store
                .settings_set_vault(&json!({ "timezone": zone }))
                .unwrap();
            let ws = store.workspace_list().unwrap().remove(0).id;
            let db = store
                .db_create(
                    DbCreate::new(&ws, None, "Events")
                        .with_properties(vec![PropertySpec::new("When", PropType::Date)]),
                )
                .unwrap();
            store
                .db_view_create(&db.page.id, "Calendar", Layout::Calendar, None)
                .unwrap();
            let when = db.schema.property_named("When").unwrap().id.clone();
            let title = db.schema.database.primary_prop_id.clone();
            let row = |name: &str, start: &str, time: bool| {
                let v = DateValue {
                    start: start.into(),
                    end: None,
                    time,
                    tz: None,
                };
                BTreeMap::from([
                    (title.clone(), CellValue::Text { v: rich(name) }),
                    (when.clone(), CellValue::Date { v: Some(v) }),
                ])
            };
            let rows = vec![
                row("Late film", nine_pm, true),
                row("Night train", one_am, true),
                row("Holiday", "2026-12-25", false),
            ];
            store.db_rows_insert_bulk(&db.page.id, rows, None).unwrap();
            let compact = |s: &str| s.replace(['-', ':'], "");
            let ics = format!(
                "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//t//t//EN\r\n\
                 BEGIN:VEVENT\r\nUID:a\r\nSUMMARY:Late film\r\nDTSTART:{}\r\nDURATION:PT1H\r\nEND:VEVENT\r\n\
                 BEGIN:VEVENT\r\nUID:b\r\nSUMMARY:Night train\r\nDTSTART:{}\r\nDURATION:PT1H\r\nEND:VEVENT\r\n\
                 BEGIN:VEVENT\r\nUID:c\r\nSUMMARY:Holiday\r\nDTSTART;VALUE=DATE:20261225\r\nEND:VEVENT\r\n\
                 END:VCALENDAR\r\n",
                compact(nine_pm),
                compact(one_am)
            );
            let cal = emp_integrations::ics::parse_ics(
                ics.as_bytes(),
                &emp_integrations::ics::IcsLimits::default(),
            )
            .unwrap();
            super::super::ics::store_local_calendar(&store, "team.ics", &cal).unwrap();
            let tz = calendar_zone(&store).unwrap();
            let on = |day: &str| {
                let range = EventRange::parse(day, day, tz).unwrap();
                let names = |v: Vec<CalendarEventDto>| {
                    let mut n: Vec<String> = v.into_iter().map(|e| e.title).collect();
                    n.sort();
                    n
                };
                let db = names(db_events(&store, &range).unwrap());
                let ics = names(super::super::ics::local_events(&store, &range, 100).unwrap());
                assert_eq!(db, ics, "{zone} {day}");
                db
            };
            assert_eq!(on("2026-12-23"), Vec::<String>::new(), "{zone}");
            assert_eq!(on("2026-12-24"), ["Late film"], "{zone}");
            assert_eq!(on("2026-12-25"), ["Holiday", "Night train"], "{zone}");
            assert_eq!(on("2026-12-26"), Vec::<String>::new(), "{zone}");
        }
        // The same rule for the Google cache: an evening call that ends at midnight is not on the next day.
        let la = chrono_tz::Tz::America__Los_Angeles;
        let day = |d: &str| EventRange::parse(d, d, la).unwrap();
        let call = ("2026-12-25T06:00:00Z", "2026-12-25T08:00:00Z");
        assert!(day("2026-12-24").covers(call.0, call.1, false));
        assert!(!day("2026-12-25").covers(call.0, call.1, false));
        // Several days, all-day: on each of them and no other.
        let trip = |d: &str| day(d).covers("2026-12-24", "2026-12-26", true);
        assert_eq!(
            [
                "2026-12-23",
                "2026-12-24",
                "2026-12-25",
                "2026-12-26",
                "2026-12-27"
            ]
            .map(trip),
            [false, true, true, true, false]
        );
    }

    #[test]
    fn scheduled_sync_is_due_by_interval_or_nudge() {
        let now = 10_000_000;
        assert!(sync_due(None, 15, now, false));
        assert!(!sync_due(Some(now - 4 * 60_000), 5, now, false));
        assert!(sync_due(Some(now - 5 * 60_000), 5, now, false));
        // A nudge syncs anything older than a minute, but never more often.
        assert!(sync_due(Some(now - 2 * 60_000), 30, now, true));
        assert!(!sync_due(Some(now - 30_000), 30, now, true));
        assert!(!sync_due(Some(now - 2 * 60_000), 30, now, false));
    }

    #[test]
    fn failed_syncs_back_off_up_to_the_interval() {
        let t = 1_000_000;
        assert_eq!(sync_retry_at(t, 1, 15), t + SYNC_RETRY_FIRST_MS);
        assert_eq!(sync_retry_at(t, 2, 15), t + 2 * SYNC_RETRY_FIRST_MS);
        assert_eq!(sync_retry_at(t, 3, 15), t + 4 * SYNC_RETRY_FIRST_MS);
        // Capped at the account's interval...
        assert_eq!(sync_retry_at(t, 9, 15), t + 15 * 60_000);
        assert_eq!(sync_retry_at(t, u32::MAX, 15), t + 15 * 60_000);
        // ...but never under the first retry.
        assert_eq!(sync_retry_at(t, 4, 0), t + SYNC_RETRY_FIRST_MS * 2);
        note_sync_result("acct-backoff-test", false);
        note_sync_result("acct-backoff-test", false);
        let r = retry_not_before("acct-backoff-test", 15).unwrap();
        assert!(r - now_ms() > SYNC_RETRY_FIRST_MS && r - now_ms() <= 2 * SYNC_RETRY_FIRST_MS);
        note_sync_result("acct-backoff-test", true);
        assert!(retry_not_before("acct-backoff-test", 15).is_none());
        assert_eq!(default_interval(), 5);
    }

    #[test]
    fn calendar_scope_is_required() {
        assert!(has_calendar_scope(&[
            "openid".into(),
            emp_integrations::oauth::scopes::CALENDAR_READONLY.into()
        ]));
        assert!(!has_calendar_scope(&[
            "https://www.googleapis.com/auth/drive.file".into()
        ]));
    }
    use emp_integrations::google::calendar::{EventStatus, EventSync, EventTime};

    fn ev(id: &str, title: &str) -> GcalEvent {
        GcalEvent {
            id: id.into(),
            calendar_id: "primary".into(),
            status: EventStatus::Confirmed,
            title: title.into(),
            description: None,
            location: None,
            start: EventTime::Date(NaiveDate::from_ymd_opt(2026, 11, 26).unwrap()),
            end: EventTime::Date(NaiveDate::from_ymd_opt(2026, 11, 27).unwrap()),
            all_day: true,
            tz: None,
            recurring: false,
            recurring_event_id: None,
            color_hex: None,
            html_link: None,
            updated: None,
        }
    }

    #[test]
    fn incremental_merges_count_changes() {
        let cached = vec![ev("a", "A"), ev("b", "B")];
        let mut cancelled = ev("b", "B");
        cancelled.status = EventStatus::Cancelled;
        let sync = EventSync {
            upserts: vec![ev("a", "A2"), ev("c", "C"), cancelled],
            deleted: vec![],
            next_sync_token: Some("t".into()),
            full_resync: false,
        };
        let mut t = SyncTotals::default();
        let merged = merge_events(cached, sync, &mut t);
        assert_eq!(
            t,
            SyncTotals {
                added: 1,
                updated: 1,
                deleted: 1
            }
        );
        assert_eq!(merged.len(), 2);
    }

    #[test]
    fn full_resync_replaces_the_cache() {
        let cached = vec![ev("a", "A"), ev("b", "B")];
        let sync = EventSync {
            upserts: vec![ev("a", "A")],
            deleted: vec![],
            next_sync_token: None,
            full_resync: true,
        };
        let mut t = SyncTotals::default();
        let merged = merge_events(cached, sync, &mut t);
        assert_eq!(merged.len(), 1);
        assert_eq!(
            t,
            SyncTotals {
                added: 0,
                updated: 0,
                deleted: 1
            }
        );
    }

    #[test]
    fn client_ids_are_checked() {
        assert!(client_id("c", "1234-abc.apps.googleusercontent.com").is_ok());
        assert!(client_id("c", "evil.example.com").is_err());
    }

    const DOC_ID: &str = "1AbCdEfGhIjKlMnOpQrStUvWxYz";

    #[test]
    fn links_are_checked_before_anything_is_sent() {
        let doc = format!("https://docs.google.com/document/d/{DOC_ID}/edit");
        let sheet = format!("https://docs.google.com/spreadsheets/d/{DOC_ID}/edit#gid=0");
        assert!(google_link("url", &doc, LinkKind::Doc).is_ok());
        assert!(google_link("url", &format!("  {doc}  "), LinkKind::Doc).is_ok());
        assert!(google_link("url", DOC_ID, LinkKind::Doc).is_ok());
        assert!(google_link("url", &sheet, LinkKind::Sheet).is_ok());
        let msg = |u: &str, k| google_link("url", u, k).unwrap_err();
        // The wrong kind says which entry to use instead.
        let e = msg(&sheet, LinkKind::Doc);
        assert_eq!(e.code, ErrorCode::Invalid);
        assert_eq!(
            e.details.as_ref().and_then(|d| d.field.as_deref()),
            Some("url")
        );
        assert!(
            e.message.starts_with("That’s a link to a Google Sheet"),
            "{}",
            e.message
        );
        assert!(
            msg(&doc, LinkKind::Sheet)
                .message
                .starts_with("That’s a link to a Google Doc")
        );
        assert!(
            msg("https://drive.google.com/file/d/abc/view", LinkKind::Doc)
                .message
                .contains("Google Drive link")
        );
        assert!(
            msg(
                "https://docs.google.com/presentation/d/1AbCdEfGhIjKlMn/edit",
                LinkKind::Doc
            )
            .message
            .contains("not Slides")
        );
        for bad in [
            "",
            "hello",
            "https://docs.google.com.evil.io/document/d/1AbCdEfGhIjKlMnOp/edit",
            "http://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQr/edit",
            "https://docs.google.com/document/u/0/",
            "https://example.com/document/d/1AbCdEfGhIjKlMnOpQr/edit",
        ] {
            assert_eq!(msg(bad, LinkKind::Doc).message, DOC_LINK_HELP, "{bad}");
        }
        assert_eq!(msg("nope", LinkKind::Sheet).message, SHEET_LINK_HELP);
    }

    #[test]
    fn google_errors_read_as_plain_words() {
        let net = plain_google_error(
            &IntegrationError::Network("connection failed: client error (Connect)".into()),
            GoogleOp::ImportDoc,
        );
        assert_eq!(net.code, ErrorCode::Network);
        assert_eq!(
            net.message,
            "Couldn’t reach Google. Check your internet connection and try again."
        );
        let off = plain_google_error(&IntegrationError::Offline, GoogleOp::Export);
        assert_eq!(off.code, ErrorCode::Offline);
        assert!(off.message.starts_with("Offline mode is on"));
        let gone = plain_google_error(
            &IntegrationError::NotFound("File not found".into()),
            GoogleOp::ImportSheet,
        );
        assert!(
            gone.message
                .starts_with("Google couldn’t find that spreadsheet."),
            "{}",
            gone.message
        );
        let api_off = plain_google_error(
            &IntegrationError::Http {
                status: 403,
                message: "Google Docs API has not been used in project 123 before or it is disabled. Enable it by visiting https://console.developers.google.com/apis/api/docs.googleapis.com/overview?project=123 then retry.".into(),
            },
            GoogleOp::ImportDoc,
        );
        assert_eq!(
            api_off.message,
            "The Google Docs API is turned off in your Google Cloud project. Turn it on there, wait a minute, then try again."
        );
        let scope = plain_google_error(
            &IntegrationError::Http {
                status: 403,
                message: "Request had insufficient authentication scopes.".into(),
            },
            GoogleOp::Export,
        );
        assert!(scope.message.contains("Reconnect Google"));
        let denied = plain_google_error(
            &IntegrationError::OAuth("access_denied".into()),
            GoogleOp::Connect,
        );
        assert_eq!(
            denied.message,
            "You didn’t allow access in Google, so nothing was connected."
        );
        let reauth = plain_google_error(&IntegrationError::ReauthRequired, GoogleOp::General);
        assert_eq!(reauth.code, ErrorCode::ReauthRequired);
        for e in [net, off, gone, api_off, scope, denied, reauth] {
            assert!(
                !e.message.contains("error:") && !e.message.contains("HTTP"),
                "{}",
                e.message
            );
        }
    }

    #[test]
    fn csv_quotes_fields() {
        let rows = vec![
            vec!["a".to_owned(), "b,c".to_owned()],
            vec!["\"q\"".to_owned(), String::new()],
        ];
        assert_eq!(to_csv(&rows), "a,\"b,c\"\r\n\"\"\"q\"\"\",\r\n");
    }

    #[test]
    fn bounds_accept_dates_and_times() {
        let utc = chrono_tz::Tz::UTC;
        let day = EventRange::parse("2026-11-26", "2026-11-26", utc).unwrap();
        assert_eq!((day.end - day.start).num_hours(), 24);
        let from = "2026-11-26T10:00:00+01:00";
        let timed = EventRange::parse(from, "2026-11-27", utc).unwrap();
        assert_eq!(timed.start.to_rfc3339(), "2026-11-26T09:00:00+00:00");
        for (from, to) in [
            ("yesterday", "2026-11-26"),
            ("2026-11-26", "soon"),
            ("2026-11-26", "2026-11-25"),
            ("2026-01-01", "2027-06-01"),
        ] {
            assert!(EventRange::parse(from, to, utc).is_err(), "{from} {to}");
        }
        assert!(EventRange::parse("2026-01-01", "2027-02-04", utc).is_ok());
        // The day the clocks go forward is 23 hours long, the day they go back 25.
        let ny = chrono_tz::Tz::America__New_York;
        let hours = |d: &str| {
            let r = EventRange::parse(d, d, ny).unwrap();
            (r.end - r.start).num_hours()
        };
        assert_eq!((hours("2026-03-08"), hours("2026-11-01")), (23, 25));
        assert_eq!(text_cell("12.5"), ExportCell::Number(12.5));
        assert_eq!(text_cell(""), ExportCell::Empty);
    }

    #[test]
    fn account_status_defaults_to_ok() {
        let d = AccountData {
            email: "a@b.c".into(),
            ..AccountData::default()
        };
        assert_eq!(dto("id", &d).status, "ok");
    }

    const CLIENT: &str = "1234-abc.apps.googleusercontent.com";

    fn saved_secret(store: &Store) -> Option<String> {
        client(store)
            .unwrap()
            .and_then(|c| c.client_secret)
            .map(|s| s.expose().to_owned())
    }

    #[test]
    fn changing_the_client_keeps_the_saved_secret_unless_a_new_one_is_given() {
        let (_dir, store) = super::super::finance::test_support::temp_store();
        // No secret anywhere: refused in words that say what to paste (Google needs it to finish signing in).
        let e = save_client(&store, CLIENT, None).unwrap_err();
        assert_eq!(e.code, ErrorCode::Invalid);
        assert!(
            e.message.starts_with("Paste the client secret too"),
            "{}",
            e.message
        );
        assert!(client(&store).unwrap().is_none());

        save_client(&store, CLIENT, Some(" GOCSPX-one ")).unwrap();
        assert_eq!(saved_secret(&store).as_deref(), Some("GOCSPX-one"));
        // "Leave empty to keep the saved one": the same client ID with no secret (or an empty one) keeps it.
        save_client(&store, &format!(" {CLIENT} "), None).unwrap();
        save_client(&store, CLIENT, Some("  ")).unwrap();
        assert_eq!(saved_secret(&store).as_deref(), Some("GOCSPX-one"));
        // A new secret replaces it.
        save_client(&store, CLIENT, Some("GOCSPX-two")).unwrap();
        assert_eq!(saved_secret(&store).as_deref(), Some("GOCSPX-two"));
        // Another client can't borrow the saved secret.
        let e = save_client(&store, "999-other.apps.googleusercontent.com", None).unwrap_err();
        assert!(
            e.message.contains("belongs to the client you used before"),
            "{}",
            e.message
        );
        assert_eq!(client(&store).unwrap().unwrap().client_id, CLIENT);
        save_client(
            &store,
            "999-other.apps.googleusercontent.com",
            Some("GOCSPX-3"),
        )
        .unwrap();
        let c = client(&store).unwrap().unwrap();
        assert_eq!(c.client_id, "999-other.apps.googleusercontent.com");
        assert_eq!(saved_secret(&store).as_deref(), Some("GOCSPX-3"));
        assert_eq!(store.secret_find(CLIENT_PROVIDER).unwrap().len(), 1);
    }

    /// An account with one cached calendar event, as a sync leaves it.
    fn synced_account(store: &Store, email: &str, subject: &str) -> String {
        let d = AccountData {
            refresh_token: "rt".into(),
            scopes: vec![emp_integrations::oauth::scopes::CALENDAR_READONLY.to_owned()],
            email: email.into(),
            subject: subject.into(),
            connected_at: 1,
            status: "ok".into(),
            kept: false,
        };
        let id = save_account(store, None, &d).unwrap();
        let n = save_cached(store, &id, "primary", 0, &[ev("e1", "Dentist")]).unwrap();
        let cfg = SyncSettings {
            calendar_ids: vec!["primary".into()],
            interval_min: 5,
            chunks: BTreeMap::from([("primary".to_owned(), n)]),
            ..SyncSettings::default()
        };
        store.kv_set_any(SYNC_NS, &id, json!(cfg), None).unwrap();
        id
    }

    fn titles(store: &Store) -> Vec<String> {
        let today = Utc::now().date_naive();
        let far = chrono::Duration::days(3650);
        let range = EventRange::days(today - far, today + far, chrono_tz::Tz::UTC);
        google_events(store, &range)
            .unwrap()
            .into_iter()
            .map(|e| e.title)
            .collect()
    }

    #[test]
    fn disconnecting_keeps_the_events_visible_until_they_are_deleted() {
        let (_dir, store) = super::super::finance::test_support::temp_store();
        let id = synced_account(&store, "robin@example.com", "sub-1");
        assert_eq!(titles(&store), ["Dentist"]);

        // Keep: the events stay in Calendar; the account is gone from status, holds no token and never syncs.
        disconnect_local(&store, &id, false).unwrap();
        assert_eq!(
            titles(&store),
            ["Dentist"],
            "kept events vanished from Calendar"
        );
        let st = status_of(&store).unwrap();
        assert!(st.accounts.is_empty());
        assert_eq!(
            st.kept,
            [KeptDto {
                account_id: id.clone(),
                email: "robin@example.com".into()
            }]
        );
        let kept = account(&store, &id).unwrap();
        assert!(kept.kept && kept.refresh_token.is_empty() && kept.scopes.is_empty());
        assert!(due_accounts(&store, i64::MAX, true).unwrap().is_empty());
        let info = store.secret_find(ACCOUNT_PROVIDER).unwrap();
        assert_eq!(
            info[0].label,
            "Kept Google Calendar events of robin@example.com"
        );

        // The same Google identity connecting again picks the kept record (and its events) up.
        assert_eq!(account_to_update(&store, None, "sub-1"), Some(id.clone()));
        assert_eq!(account_to_update(&store, None, "sub-2"), None);
        assert_eq!(account_to_update(&store, None, ""), None);

        // "Delete" (disconnecting the kept record) removes everything, nothing is left on disk.
        disconnect_local(&store, &id, false).unwrap();
        assert!(titles(&store).is_empty());
        assert!(status_of(&store).unwrap().kept.is_empty());
        assert!(store.secret_find(ACCOUNT_PROVIDER).unwrap().is_empty());
        assert!(store.kv_get_any(SYNC_NS, &id).unwrap().is_none());
        assert!(
            store
                .kv_get_any(EVENTS_NS, &cache_key(&id, "primary", 0))
                .unwrap()
                .is_none()
        );
    }

    #[test]
    fn disconnecting_with_delete_leaves_nothing_behind() {
        let (_dir, store) = super::super::finance::test_support::temp_store();
        let id = synced_account(&store, "robin@example.com", "sub-1");
        disconnect_local(&store, &id, true).unwrap();
        assert!(titles(&store).is_empty());
        let st = status_of(&store).unwrap();
        assert!(st.accounts.is_empty() && st.kept.is_empty());
        assert!(
            store
                .kv_get_any(EVENTS_NS, &cache_key(&id, "primary", 0))
                .unwrap()
                .is_none()
        );
        assert!(store.kv_get_any(SYNC_NS, &id).unwrap().is_none());
        // An account without saved events has nothing to keep.
        let d = AccountData {
            refresh_token: "rt".into(),
            email: "b@example.com".into(),
            ..AccountData::default()
        };
        let other = save_account(&store, None, &d).unwrap();
        disconnect_local(&store, &other, false).unwrap();
        assert!(store.secret_find(ACCOUNT_PROVIDER).unwrap().is_empty());
    }

    #[test]
    fn a_browser_that_does_not_open_hands_the_link_to_the_dialog() {
        let url = "https://accounts.google.com/o/oauth2/v2/auth?client_id=x&state=y";
        assert_eq!(
            connect_label(true, url),
            "Waiting for you to finish in your browser"
        );
        let label = connect_label(false, url);
        assert!(label.starts_with(OPEN_LINK_LABEL) && label.ends_with(url));
    }

    /// Docs and Sheets import and export through the real job bodies, against a local scripted Google server.
    mod pipeline {
        use super::*;
        use emp_integrations::netguard::testing::guard_for;
        use emp_integrations::oauth::{ClientCredentials, TokenSet};
        use emp_integrations::testutil::{Reply, TestServer};

        const HOSTS: [&str; 3] = [
            "docs.googleapis.com",
            "www.googleapis.com",
            "sheets.googleapis.com",
        ];

        fn server(replies: Vec<Reply>) -> TestServer {
            tauri::async_runtime::block_on(TestServer::start(replies))
        }

        fn session(server: &TestServer) -> GoogleSession {
            let guard = guard_for(&HOSTS, server.addr());
            let oauth = GoogleOAuth::new(
                guard.clone(),
                ClientCredentials {
                    client_id: "c.apps.googleusercontent.com".into(),
                    client_secret: None,
                },
            );
            let tokens = TokenSet {
                access_token: SecretString::new("at"),
                expires_at: Utc::now() + chrono::Duration::hours(1),
                refresh_token: Some(SecretString::new("rt")),
                scopes: vec![],
                identity: None,
            };
            GoogleSession::from_tokens(guard, oauth, &tokens).unwrap()
        }

        fn plain(op: GoogleOp) -> impl Fn(IntegrationError) -> ApiError + Send + Sync {
            move |e| plain_google_error(&e, op)
        }

        fn ws(store: &Store) -> String {
            store.workspace_list().unwrap().remove(0).id
        }

        const DOC: &str = r#"{"documentId":"d","title":"Trip plan","body":{"content":[
            {"paragraph":{"paragraphStyle":{"namedStyleType":"HEADING_2"},"elements":[{"textRun":{"content":"Packing\n"}}]}},
            {"paragraph":{"elements":[{"textRun":{"content":"Bring a rain jacket\n"}}]}}]}}"#;

        #[test]
        fn doc_import_creates_a_page_with_the_text() {
            let (_dir, store) = super::super::super::finance::test_support::temp_store();
            let ws = ws(&store);
            let srv = server(vec![Reply::json(200, DOC)]);
            let s = session(&srv);
            let url = format!("https://docs.google.com/document/d/{DOC_ID}/edit");
            let out = import_doc(
                &store,
                &s,
                &url,
                &ws,
                None,
                &JobCtx::detached(),
                &plain(GoogleOp::ImportDoc),
            )
            .unwrap();
            let id = out["page"]["id"].as_str().unwrap().to_owned();
            let page = store.page_get(&id).unwrap();
            assert_eq!(page.meta.kind, PageKind::Doc);
            assert_eq!(page.meta.title, "Trip plan");
            let doc = serde_json::to_string(&page.doc).unwrap();
            assert!(
                doc.contains("Packing") && doc.contains("Bring a rain jacket"),
                "{doc}"
            );
            let reqs = srv.requests();
            assert_eq!(reqs[0].path, format!("/v1/documents/{DOC_ID}"));
            assert_eq!(reqs[0].header("authorization"), Some("Bearer at"));
        }

        #[test]
        fn doc_import_errors_are_plain_and_create_nothing() {
            let (_dir, store) = super::super::super::finance::test_support::temp_store();
            let ws = ws(&store);
            let before = store.page_tree(&ws).unwrap().len();
            let srv = server(vec![
                Reply::json(
                    404,
                    r#"{"error":{"code":404,"message":"Requested entity was not found."}}"#,
                ),
                Reply::json(
                    403,
                    r#"{"error":{"code":403,"message":"The caller does not have permission"}}"#,
                ),
            ]);
            let s = session(&srv);
            let url = format!("https://docs.google.com/document/d/{DOC_ID}/edit");
            let e = import_doc(
                &store,
                &s,
                &url,
                &ws,
                None,
                &JobCtx::detached(),
                &plain(GoogleOp::ImportDoc),
            )
            .unwrap_err();
            assert_eq!(e.code, ErrorCode::NotFound);
            assert!(
                e.message.starts_with("Google couldn’t find that document."),
                "{}",
                e.message
            );
            let e = import_doc(
                &store,
                &s,
                &url,
                &ws,
                None,
                &JobCtx::detached(),
                &plain(GoogleOp::ImportDoc),
            )
            .unwrap_err();
            assert!(
                e.message
                    .starts_with("Google didn’t let Ultranote open that document."),
                "{}",
                e.message
            );
            assert_eq!(store.page_tree(&ws).unwrap().len(), before);
        }

        #[test]
        fn doc_export_uploads_html_and_updates_the_same_file_next_time() {
            let (_dir, store) = super::super::super::finance::test_support::temp_store();
            let ws = ws(&store);
            // A page with text: import one through the same path.
            let srv = server(vec![
                Reply::json(200, DOC),
                Reply::json(
                    200,
                    r#"{"id":"G1","webViewLink":"https://docs.google.com/document/d/G1/edit"}"#,
                ),
                Reply::json(
                    200,
                    r#"{"id":"G1","webViewLink":"https://docs.google.com/document/d/G1/edit"}"#,
                ),
            ]);
            let s = session(&srv);
            let url = format!("https://docs.google.com/document/d/{DOC_ID}/edit");
            let page = import_doc(
                &store,
                &s,
                &url,
                &ws,
                None,
                &JobCtx::detached(),
                &plain(GoogleOp::ImportDoc),
            )
            .unwrap();
            let id = page["page"]["id"].as_str().unwrap().to_owned();
            let out = export_doc(
                &store,
                &s,
                &id,
                "acct",
                &JobCtx::detached(),
                &plain(GoogleOp::Export),
            )
            .unwrap();
            assert_eq!(out["fileId"], "G1");
            assert_eq!(
                out["webViewLink"],
                "https://docs.google.com/document/d/G1/edit"
            );
            let again = export_doc(
                &store,
                &s,
                &id,
                "acct",
                &JobCtx::detached(),
                &plain(GoogleOp::Export),
            )
            .unwrap();
            assert_eq!(again["fileId"], "G1");
            let reqs = srv.requests();
            assert_eq!(reqs[1].method, "POST");
            assert!(
                reqs[1].path.starts_with("/upload/drive/v3/files"),
                "{}",
                reqs[1].path
            );
            let body = reqs[1].body_str();
            assert!(
                body.contains("Bring a rain jacket") && body.contains("\"name\":\"Trip plan\""),
                "{body}"
            );
            // "Export again" replaces the file exported before instead of making a second one.
            assert_eq!(reqs[2].method, "PATCH");
            assert!(reqs[2].path.contains("/G1"), "{}", reqs[2].path);
            let links = store.sync_links_for_local(&id).unwrap();
            assert_eq!(links.len(), 1);
            assert_eq!(links[0].remote_id, "G1");
            // Offline: nothing is sent, and the message says so.
            s.guard().set_offline(true);
            let e = export_doc(
                &store,
                &s,
                &id,
                "acct",
                &JobCtx::detached(),
                &plain(GoogleOp::Export),
            )
            .unwrap_err();
            assert_eq!(e.code, ErrorCode::Offline);
            assert_eq!(srv.requests().len(), 3);
        }

        const META: &str = r#"{"spreadsheetId":"S","properties":{"title":"Trip budget","locale":"en_US"},
            "sheets":[{"properties":{"sheetId":0,"title":"Costs","index":0,"sheetType":"GRID",
              "gridProperties":{"rowCount":10,"columnCount":4,"frozenRowCount":1}}},
              {"properties":{"sheetId":7,"title":"Chart","index":1,"sheetType":"OBJECT"}}]}"#;
        const FORMULAS: &str = r#"{"spreadsheetId":"S","valueRanges":[{"range":"Costs!A1:D10","values":[
            ["Item","Amount","People","Each"],["Hotel",600,3,"=B2/C2"],["Train",90,3,"=GOOGLETRANSLATE(A3)"]]}]}"#;
        const VALUES: &str = r#"{"spreadsheetId":"S","valueRanges":[{"range":"Costs!A1:D10","values":[
            ["Item","Amount","People","Each"],["Hotel",600,3,200],["Train",90,3,"Zug"]]}]}"#;

        #[test]
        fn sheet_import_keeps_formulas_and_freezes_unsupported_ones() {
            let (_dir, store) = super::super::super::finance::test_support::temp_store();
            let ws = ws(&store);
            let srv = server(vec![
                Reply::json(200, META),
                Reply::json(200, FORMULAS),
                Reply::json(200, VALUES),
            ]);
            let s = session(&srv);
            let url = format!("https://docs.google.com/spreadsheets/d/{DOC_ID}/edit#gid=0");
            let out = import_sheet(
                &store,
                &s,
                &url,
                &ws,
                None,
                false,
                &JobCtx::detached(),
                &plain(GoogleOp::ImportSheet),
            )
            .unwrap();
            assert_eq!(out["page"]["title"], "Trip budget");
            assert_eq!(out["page"]["kind"], "sheet");
            let wb = store
                .sheet_workbook_get(out["page"]["id"].as_str().unwrap())
                .unwrap();
            assert_eq!(wb.sheets.len(), 1, "the chart sheet is skipped");
            assert_eq!(wb.sheets[0].name, "Costs");
            let sid = &wb.sheets[0].id;
            assert_eq!(store.sheet_get_cell(sid, 0, 0).unwrap().input, "Item");
            let each = store.sheet_get_cell(sid, 1, 3).unwrap();
            assert_eq!(each.input, "=B2/C2");
            assert_eq!(each.display, "200");
            // GOOGLETRANSLATE isn't supported: its value comes across, with a warning naming it.
            assert_eq!(store.sheet_get_cell(sid, 2, 3).unwrap().input, "Zug");
            let warnings: Vec<String> = serde_json::from_value(out["warnings"].clone()).unwrap();
            assert!(
                warnings.iter().any(|w| w.contains("GOOGLETRANSLATE")),
                "{warnings:?}"
            );
            assert!(warnings.iter().any(|w| w.contains("Chart")), "{warnings:?}");
            assert!(warnings.iter().all(|w| !w.contains('—')), "{warnings:?}");
        }

        #[test]
        fn sheet_import_as_database_makes_rows() {
            let (_dir, store) = super::super::super::finance::test_support::temp_store();
            let ws = ws(&store);
            let srv = server(vec![
                Reply::json(200, META),
                Reply::json(200, FORMULAS),
                Reply::json(200, VALUES),
            ]);
            let s = session(&srv);
            let url = format!("https://docs.google.com/spreadsheets/d/{DOC_ID}/edit");
            let out = import_sheet(
                &store,
                &s,
                &url,
                &ws,
                None,
                true,
                &JobCtx::detached(),
                &plain(GoogleOp::ImportSheet),
            )
            .unwrap();
            assert_eq!(out["page"]["kind"], "database");
            let id = out["page"]["id"].as_str().unwrap();
            let table = store.db_export_table(id, None).unwrap();
            assert_eq!(table[0], vec!["Item", "Amount", "People", "Each"]);
            assert_eq!(table.len(), 3, "{table:?}");
            assert_eq!(table[1][0], "Hotel");
        }

        #[test]
        fn database_and_spreadsheet_export_to_google_sheets() {
            use emp_store::dbmodel::{CellValue, DbCreate, PropType, PropertySpec, rich};
            let (_dir, store) = super::super::super::finance::test_support::temp_store();
            let ws = ws(&store);
            let db = store
                .db_create(
                    DbCreate::new(&ws, None, "Reading list")
                        .with_properties(vec![PropertySpec::new("Pages", PropType::Number)]),
                )
                .unwrap();
            let schema = store.db_get_schema(&db.page.id).unwrap();
            let mut row = BTreeMap::new();
            row.insert(
                schema.database.primary_prop_id.clone(),
                CellValue::Text {
                    v: rich("Middlemarch"),
                },
            );
            row.insert(
                schema.property_named("Pages").unwrap().id.clone(),
                CellValue::Number { v: Some(880.0) },
            );
            store
                .db_rows_insert_bulk(&db.page.id, vec![row], None)
                .unwrap();
            let created = store
                .sheet_workbook_create(&ws, None, "Loan", None)
                .unwrap();
            let sid = created.sheets[0].id.clone();
            let edit = |row, col, input: &str| emp_sheets::CellEdit {
                row,
                col,
                input: Some(input.to_owned()),
            };
            store
                .sheet_set_cells(
                    &sid,
                    vec![
                        edit(0, 0, "Rate"),
                        edit(0, 1, "0.05"),
                        edit(1, 0, "Yearly"),
                        edit(1, 1, "=B1*1000"),
                    ],
                    emp_sheets::Rect::default(),
                    None,
                )
                .unwrap();
            let created_reply = |id: &str, title: &str| {
                Reply::json(
                    200,
                    &format!(
                        r#"{{"spreadsheetId":"{id}","spreadsheetUrl":"https://docs.google.com/spreadsheets/d/{id}/edit","sheets":[{{"properties":{{"sheetId":1,"title":"{title}"}}}}]}}"#
                    ),
                )
            };
            let wb_sheet = created.sheets[0].name.clone();
            let srv = server(vec![
                created_reply("DB1", "Reading list"),
                Reply::json(200, r#"{"spreadsheetId":"DB1"}"#),
                Reply::json(200, r#"{"spreadsheetId":"DB1","replies":[]}"#),
                created_reply("WB1", &wb_sheet),
                Reply::json(200, r#"{"spreadsheetId":"WB1"}"#),
            ]);
            let s = session(&srv);
            let out = export_sheet(
                &store,
                &s,
                &SheetsSource::Database {
                    database_id: db.page.id.clone(),
                    view_id: None,
                },
                "acct",
                &JobCtx::detached(),
                &plain(GoogleOp::Export),
            )
            .unwrap();
            assert_eq!(out["fileId"], "DB1");
            assert_eq!(
                out["webViewLink"],
                "https://docs.google.com/spreadsheets/d/DB1/edit"
            );
            let out = export_sheet(
                &store,
                &s,
                &SheetsSource::Workbook {
                    workbook_id: created.page.id.clone(),
                },
                "acct",
                &JobCtx::detached(),
                &plain(GoogleOp::Export),
            )
            .unwrap();
            assert_eq!(out["fileId"], "WB1");
            let reqs = srv.requests();
            // Database: create, values, header format. Spreadsheet: create, values (nothing to format).
            assert_eq!(reqs.len(), 5);
            assert!(
                reqs[0].body_str().contains("Reading list"),
                "{}",
                reqs[0].body_str()
            );
            let values = reqs[1].body_str();
            assert!(
                values.contains("Middlemarch") && values.contains("880"),
                "{values}"
            );
            let wb_values = reqs[4].body_str();
            assert!(
                wb_values.contains("=B1*1000") && wb_values.contains("Rate"),
                "{wb_values}"
            );
            assert_eq!(
                store.sync_links_for_local(&db.page.id).unwrap()[0].remote_id,
                "DB1"
            );
            assert_eq!(
                store.sync_links_for_local(&created.page.id).unwrap()[0].remote_id,
                "WB1"
            );
        }
    }
}
