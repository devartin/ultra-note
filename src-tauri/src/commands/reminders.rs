//! Reminders and jobs commands (SPEC §11.3 "Reminders and jobs"). Reminders fire only while the app runs (v1); the
//! scheduler tick lives in `crate::background`. On a phone, where the app is rarely running, the next ones are also
//! handed to iOS (`crate::lifecycle`) after every change.

use emp_store::repo::reminders::{MAX_EVENT_ID, Reminder, ReminderTarget, ReminderUpsert};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};

use super::Empty;
use crate::error::{ApiError, ApiResult};
use crate::jobs::JobInfo;
use crate::state::{AppState, blocking};
use crate::validate;

/// `reminder_list` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReminderListReq {
    from: i64,
    to: i64,
    #[serde(default)]
    workspace_id: Option<String>,
}

/// `reminder_list({ from, to, workspaceId? }) → { id, fireAt, targetKind, targetId, text, fired }[]`. With `workspaceId`:
/// reminders on its pages and rows, and those on calendar events.
#[tauri::command]
pub async fn reminder_list(app: AppHandle, req: ReminderListReq) -> ApiResult<Vec<Reminder>> {
    validate::ts("from", req.from)?;
    validate::ts("to", req.to)?;
    if req.to < req.from {
        return Err(ApiError::invalid("to", "must not be before from"));
    }
    validate::opt_id("workspaceId", req.workspace_id.as_deref())?;
    blocking(move || {
        let mut list = app.state::<AppState>().session()?.reminder_list_in(
            req.workspace_id.as_deref(),
            req.from,
            req.to,
        )?;
        list.truncate(validate::MAX_LIST);
        Ok(list)
    })
    .await
}

/// `reminder_upsert` result.
#[derive(Debug, Serialize)]
pub struct IdDto {
    id: String,
}

/// `reminder_upsert({ id?, fireAt, targetKind, targetId, blockId?, text, anchor? }) → { id }`. `anchor` (1.0): the
/// start of the row's date the reminder is relative to, so it follows that date when it moves.
#[tauri::command]
pub async fn reminder_upsert(app: AppHandle, req: ReminderUpsert) -> ApiResult<IdDto> {
    validate::opt_id("id", req.id.as_deref())?;
    validate::ts("fireAt", req.fire_at)?;
    if req.target_kind == ReminderTarget::Event {
        // Calendar event ids come from the provider (an .ics UID, a Google event id).
        validate::bounded("targetId", &req.target_id, MAX_EVENT_ID)?;
    } else {
        validate::id("targetId", &req.target_id)?;
    }
    if let Some(a) = &req.anchor {
        validate::bounded("anchor", a, 64)?;
    }
    if let Some(b) = &req.block_id {
        validate::block_id("blockId", b)?;
    }
    validate::bounded("text", &req.text, validate::MAX_TITLE)?;
    #[cfg(mobile)]
    let handle = app.clone();
    let out = blocking(move || {
        let id = app.state::<AppState>().session()?.reminder_upsert(req)?;
        Ok(IdDto { id })
    })
    .await;
    // The ticker sleeps until the next reminder: a new or moved one may be sooner.
    crate::background::wake();
    #[cfg(mobile)]
    if out.is_ok() {
        // iOS asks the person the first time only: now, when it is clear what the notifications are for.
        crate::platform::ios::request_notification_permission();
        crate::lifecycle::refresh_reminders(&handle);
    }
    out
}

/// An `{ id }` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReminderIdReq {
    id: String,
}

/// `reminder_delete({ id })`.
#[tauri::command]
pub async fn reminder_delete(app: AppHandle, req: ReminderIdReq) -> ApiResult<()> {
    validate::id("id", &req.id)?;
    #[cfg(mobile)]
    let handle = app.clone();
    let out = blocking(move || {
        Ok(app
            .state::<AppState>()
            .session()?
            .reminder_delete(&req.id)?)
    })
    .await;
    #[cfg(mobile)]
    crate::lifecycle::refresh_reminders(&handle);
    out
}

/// `reminder_snooze` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SnoozeReq {
    id: String,
    minutes: u32,
}

/// The snooze options of §11.3.
pub const SNOOZE_MINUTES: [u32; 4] = [5, 15, 60, 1440];

/// `reminder_snooze({ id, minutes: 5|15|60|1440 })`.
#[tauri::command]
pub async fn reminder_snooze(app: AppHandle, req: SnoozeReq) -> ApiResult<()> {
    validate::id("id", &req.id)?;
    if !SNOOZE_MINUTES.contains(&req.minutes) {
        return Err(ApiError::invalid("minutes", "must be 5, 15, 60 or 1440"));
    }
    #[cfg(mobile)]
    let handle = app.clone();
    let out = blocking(move || {
        Ok(app
            .state::<AppState>()
            .session()?
            .reminder_snooze(&req.id, req.minutes)?)
    })
    .await;
    crate::background::wake();
    #[cfg(mobile)]
    crate::lifecycle::refresh_reminders(&handle);
    out
}

/// `job_list({}) → { jobId, kind, done, total, startedAt, cancellable }[]`.
#[tauri::command]
pub async fn job_list(state: State<'_, AppState>, req: Empty) -> ApiResult<Vec<JobInfo>> {
    let _ = req;
    Ok(state.jobs.list())
}

/// `job_cancel` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct JobCancelReq {
    job_id: String,
}

/// `job_cancel({ jobId })`.
#[tauri::command]
pub async fn job_cancel(state: State<'_, AppState>, req: JobCancelReq) -> ApiResult<()> {
    validate::id("jobId", &req.job_id)?;
    state.jobs.cancel(&req.job_id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snooze_options() {
        assert!(SNOOZE_MINUTES.contains(&15));
        assert!(!SNOOZE_MINUTES.contains(&10));
    }
}
