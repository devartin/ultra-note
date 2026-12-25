//! Search commands (SPEC §11.3 "Search"). The index is built in memory after unlock and never persisted.
//!
//! Calendar events (1.0): imported `.ics` calendars and the Google Calendar cache live in the encrypted kv store, so
//! the app adds them to the index: on the first query after each index build, and again whenever they change
//! (import, rename, remove, sync, disconnect). Your own Events database is indexed as database rows.

use emp_store::Store;
use emp_store::model::{SearchFilters, SearchQueryResult, SearchStatus};
use serde::Deserialize;
use tauri::{AppHandle, Manager, State, Webview};

use super::vault::JobOnlyReq;
use super::{Empty, job_sink};
use crate::error::ApiResult;
use crate::jobs::JobRef;
use crate::state::{AppState, blocking};
use crate::validate;

/// Most hits per query.
pub const MAX_HITS: usize = 200;
/// Most calendar events kept in the index (imported and Google together).
pub const MAX_INDEXED_EVENTS: usize = 20_000;

/// Replaces the calendar events in the search index (best effort: search still works without them).
pub fn reindex_calendar_events(store: &Store) {
    let run = || -> ApiResult<()> {
        let now = chrono::Utc::now();
        let mut cals = Vec::new();
        let mut events = Vec::new();
        super::ics::search_docs(store, now, MAX_INDEXED_EVENTS, &mut cals, &mut events)?;
        super::google::search_docs(store, now, MAX_INDEXED_EVENTS, &mut cals, &mut events)?;
        store.search_set_events(cals, events)?;
        Ok(())
    };
    if let Err(e) = run() {
        tracing::debug!(error = %e.message, "calendar events not indexed");
    }
}

/// Adds the calendar events once after each index build.
fn ensure_calendar_events(store: &Store) {
    if matches!(store.search_events_indexed(), Ok(false)) {
        reindex_calendar_events(store);
    }
}

/// `search_query` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SearchQueryReq {
    q: String,
    #[serde(default)]
    filters: Option<SearchFilters>,
    /// The open workspace: other workspaces' pages and rows are left out (calendar events are shared).
    #[serde(default)]
    workspace_id: Option<String>,
    limit: u32,
    req_id: u64,
}

fn check_filters(f: &SearchFilters) -> ApiResult<()> {
    validate::opt_id("filters.in", f.within.as_deref())?;
    validate::opt_id("filters.db", f.db.as_deref())?;
    if let Some(k) = &f.kinds {
        validate::list_len("filters.type", k.len(), 16)?;
    }
    if let Some(e) = &f.edited {
        if let Some(t) = e.from {
            validate::ts("filters.edited.from", t)?;
        }
        if let Some(t) = e.to {
            validate::ts("filters.edited.to", t)?;
        }
    }
    Ok(())
}

/// `search_query({ q, filters?, workspaceId?, limit, reqId }) → { reqId, hits, indexReady, tookMs }`. Also parses
/// `in:` / `type:` / `db:` / `edited:` operators inside `q`.
#[tauri::command]
pub async fn search_query(app: AppHandle, req: SearchQueryReq) -> ApiResult<SearchQueryResult> {
    validate::query("q", &req.q)?;
    let limit = validate::limit("limit", req.limit, MAX_HITS)?;
    if let Some(f) = &req.filters {
        check_filters(f)?;
    }
    validate::opt_id("workspaceId", req.workspace_id.as_deref())?;
    blocking(move || {
        let store = app.state::<AppState>().session()?;
        ensure_calendar_events(&store);
        Ok(store.search_query_in(
            req.workspace_id.as_deref(),
            &req.q,
            req.filters.as_ref(),
            limit,
            req.req_id,
        )?)
    })
    .await
}

/// `search_status({}) → { ready, docs, building, progress? }`.
#[tauri::command]
pub async fn search_status(app: AppHandle, req: Empty) -> ApiResult<SearchStatus> {
    let _ = req;
    blocking(move || Ok(app.state::<AppState>().session()?.search_status()?)).await
}

/// `search_reindex({ onEvent })` (job) ⇒ `void`.
#[tauri::command]
pub async fn search_reindex(
    webview: Webview,
    state: State<'_, AppState>,
    req: JobOnlyReq,
) -> ApiResult<JobRef> {
    let store = state.session()?;
    let sink = job_sink(&webview, &req.on_event);
    let now = store.now();
    Ok(state
        .jobs
        .spawn("search_reindex", true, now, sink, move |ctx| {
            store.search_reindex(ctx)?;
            Ok(())
        }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn query_request_shape() {
        let r: SearchQueryReq = serde_json::from_value(serde_json::json!({
            "q": "budget in:abc", "limit": 20, "reqId": 7
        }))
        .unwrap();
        assert_eq!(r.req_id, 7);
        assert!(
            serde_json::from_value::<SearchQueryReq>(serde_json::json!({
                "q": "x", "limit": 20, "reqId": 7, "sql": "drop"
            }))
            .is_err()
        );
    }
}
