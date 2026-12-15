//! Reminders (SPEC §10.2 `reminders`, §11.3 "Reminders and jobs"). `fire_at` / `fired_at` are plaintext (for the
//! due index); the target and text live in the payload. The scheduler ([`crate::life::scheduler`]) fires due
//! reminders; the app turns them into `reminder:due` events and OS notifications.
//!
//! 1.0 additions (kept inside the payload, so older readers such as the life-app installer still decode it):
//! * **Anchored reminders** follow the date of their row. A reminder set "1 hour before" an event remembers which
//!   date property it hangs on and the start it was set against; when the row's date moves (a drag in the Calendar,
//!   an edit in Tasks or a database), the next list or scheduler tick moves the reminder by the same amount (whole
//!   days when either side is all-day) and its text names the row's current title and date. The stored text of an
//!   anchored reminder is only the fallback title. A reminder that has already fired is armed again when its row's
//!   date moves so that the reminder's new time is still ahead (an event dragged from this morning to next week
//!   reminds again); one whose new time has passed stays fired, at its new time.
//! * **Target checks.** A reminder whose page or row is in Trash neither fires nor lists (it comes back with a
//!   restore); one whose target was deleted for good is removed.
//! * `event` targets: reminders on read-only calendar events (imported .ics, Google). Their id is the event id.

use std::collections::BTreeSet;
use std::sync::Arc;

use chrono::{DateTime, Datelike, NaiveDate, NaiveDateTime, TimeZone, Timelike};
use chrono_tz::Tz;
use emp_crypto::TableTag;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};

use crate::codec::{Codec, RecordLoc};
use crate::model::ids::{is_block_id, is_record_id, new_id};
use crate::model::settings::VaultSettings;
use crate::model::{Id, Ts};
use crate::query::cells::plain_text;
use crate::query::model::{CellValue, DateValue};
use crate::{Result, Store, StoreError};

/// Allowed snooze durations in minutes.
pub const SNOOZE_MINUTES: [u32; 4] = [5, 15, 60, 1440];
/// Maximum reminders returned by one list call.
pub const MAX_LIST: usize = 1_000;
/// Longest id of an `event` target (calendar event ids are provider strings, not record ids).
pub const MAX_EVENT_ID: usize = 512;
/// Most unfired reminders examined per pass (target checks and anchors).
const MAX_SCAN: usize = 5_000;
/// How far back fired reminders are checked for a moved anchor (their row's date moved after they fired).
const REARM_LOOKBACK_MS: i64 = 30 * 86_400_000;

/// Reminder target kind.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
#[allow(missing_docs)]
pub enum ReminderTarget {
    Page,
    Row,
    Block,
    /// A read-only calendar event (imported .ics or Google); the target id is the event id.
    Event,
}

/// Stored payload.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReminderPayload {
    /// Payload version.
    pub v: u32,
    /// Target kind.
    pub target_kind: ReminderTarget,
    /// Target page / row id.
    pub target_id: Id,
    /// Block inside the page.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub block_id: Option<String>,
    /// Text.
    pub text: String,
}

/// Where an anchored reminder's date lives, and the start it was last moved with.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Anchor {
    /// Date property of the target row.
    prop: Id,
    /// Its start (`YYYY-MM-DD` or an RFC 3339 time) when the reminder was set or last moved.
    at: String,
}

/// The stored payload: [`ReminderPayload`] plus the optional anchor (an extra JSON field older readers ignore).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Stored {
    #[serde(flatten)]
    base: ReminderPayload,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    anchor: Option<Anchor>,
}

#[allow(clippy::trivially_copy_pass_by_ref)]
fn is_false(b: &bool) -> bool {
    !*b
}

/// `Reminder` IPC DTO.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reminder {
    /// Id.
    pub id: Id,
    /// When it fires.
    pub fire_at: Ts,
    /// Target kind.
    pub target_kind: ReminderTarget,
    /// Target id.
    pub target_id: Id,
    /// Block (for block reminders).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub block_id: Option<String>,
    /// Text. Anchored reminders read "<current title> · <current date>".
    pub text: String,
    /// Already fired.
    pub fired: bool,
    /// Repeats (a life-app ritual or bill, re-armed after it fires): removing it ends the series.
    #[serde(skip_serializing_if = "is_false")]
    pub recurring: bool,
    /// Anchored reminders: the start of the row's date it follows (moves when that date moves).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub anchor: Option<String>,
}

/// `reminder_upsert` request.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReminderUpsert {
    /// Existing id (update). An id that no longer exists is created again with that id (undo of a removal).
    #[serde(default)]
    pub id: Option<Id>,
    /// When it fires.
    pub fire_at: Ts,
    /// Target kind.
    pub target_kind: ReminderTarget,
    /// Target id.
    pub target_id: Id,
    /// Block.
    #[serde(default)]
    pub block_id: Option<String>,
    /// Text (for anchored reminders: the title, shown until the row is read).
    pub text: String,
    /// Row reminders only: the start of the row's date this reminder is relative to. The reminder then follows
    /// that date when it moves. Ignored for other targets or when the row has no matching date.
    #[serde(default)]
    pub anchor: Option<String>,
}

/// One stored reminder.
struct Rec {
    id: String,
    fire_at: i64,
    fired: bool,
    rev: i64,
    p: Stored,
}

/// `(id, fire_at, fired_at, rev, enc, payload)`.
type RemRow = (String, i64, Option<i64>, i64, i64, Vec<u8>);

fn loc(id: &str, rev: i64) -> RecordLoc {
    RecordLoc::row(TableTag::Reminders, id, u64::try_from(rev).unwrap_or(0))
}

fn query(
    conn: &Connection,
    codec: &Codec,
    sql: &str,
    args: impl rusqlite::Params,
) -> Result<Vec<Rec>> {
    let mut st = conn.prepare_cached(sql)?;
    let rows: Vec<RemRow> = st
        .query_map(args, |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get(5)?,
            ))
        })?
        .collect::<rusqlite::Result<_>>()?;
    let mut out = Vec::with_capacity(rows.len());
    for (id, fire_at, fired, rev, enc, payload) in rows {
        match codec.decode::<Stored>(&loc(&id, rev), enc, &payload) {
            Ok(p) => out.push(Rec {
                id,
                fire_at,
                fired: fired.is_some(),
                rev,
                p,
            }),
            Err(StoreError::Damaged { .. }) => {}
            Err(e) => return Err(e),
        }
    }
    Ok(out)
}

const COLS: &str = "id, fire_at, fired_at, rev, enc, payload";

// ───────────────────────────────────────────────────────────────────────────── targets

/// What became of a reminder's target.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum TargetState {
    Live,
    /// In Trash (the page, the row, or the row's database): the reminder waits.
    Trashed,
    /// Deleted for good: the reminder goes too.
    Missing,
}

fn target_state(c: &Connection, kind: ReminderTarget, id: &str) -> Result<TargetState> {
    if kind == ReminderTarget::Event {
        return Ok(TargetState::Live);
    }
    // Pages first, then rows: a row opened as a page keeps its row id, so either table may hold it.
    let page: Option<Option<i64>> = c
        .prepare_cached("SELECT deleted_at FROM pages WHERE id = ?1")?
        .query_row([id], |r| r.get(0))
        .optional()?;
    if let Some(deleted) = page {
        return Ok(if deleted.is_some() {
            TargetState::Trashed
        } else {
            TargetState::Live
        });
    }
    let row: Option<(Option<i64>, Option<i64>)> = c
        .prepare_cached(
            "SELECT r.deleted_at, p.deleted_at FROM db_rows r LEFT JOIN pages p ON p.id = r.database_id \
             WHERE r.id = ?1",
        )?
        .query_row([id], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?;
    Ok(match row {
        None => TargetState::Missing,
        Some((None, None)) => TargetState::Live,
        Some(_) => TargetState::Trashed,
    })
}

/// The row's current title and the value of its anchored date property.
fn row_now(
    c: &Connection,
    codec: &Codec,
    row_id: &str,
    prop: &str,
) -> Result<Option<(String, Option<DateValue>)>> {
    let Some((row, db_id, _)) = crate::repo::rows::load_row(c, codec, row_id)? else {
        return Ok(None);
    };
    let title = match crate::repo::databases::load_db(c, codec, &db_id) {
        Ok(db) => row
            .payload
            .values
            .get(&db.payload.primary_prop_id)
            .map(plain_text)
            .unwrap_or_default(),
        Err(StoreError::NotFound(_) | StoreError::Damaged { .. }) => String::new(),
        Err(e) => return Err(e),
    };
    let date = match row.payload.values.get(prop) {
        Some(CellValue::Date { v }) => v.clone(),
        _ => None,
    };
    Ok(Some((title.trim().to_owned(), date)))
}

// ───────────────────────────────────────────────────────────────────────────── dates

fn timed(s: &str) -> bool {
    s.len() > 10
}

/// A timed value as an instant: RFC 3339, or a local date-time read in `tz`.
fn instant(s: &str, tz: Tz) -> Option<DateTime<Tz>> {
    if let Ok(d) = DateTime::parse_from_rfc3339(s) {
        return Some(d.with_timezone(&tz));
    }
    let naive = NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M:%S")
        .or_else(|_| NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M"))
        .ok()?;
    tz.from_local_datetime(&naive).earliest()
}

/// The local day a value falls on.
fn day_of(s: &str, tz: Tz) -> Option<NaiveDate> {
    if timed(s) {
        Some(instant(s, tz)?.date_naive())
    } else {
        NaiveDate::parse_from_str(s.get(..10)?, "%Y-%m-%d").ok()
    }
}

/// `fire_at` moved the way the anchored start moved from `old` to `new`: by the exact amount between two times, or
/// by whole days (keeping the reminder's time of day) when either side is all-day.
fn shifted(fire_at: i64, old: &str, new: &str, tz: Tz) -> Option<i64> {
    if timed(old) && timed(new) {
        let (a, b) = (instant(old, tz)?, instant(new, tz)?);
        return Some(fire_at + (b.timestamp_millis() - a.timestamp_millis()));
    }
    let days = (day_of(new, tz)? - day_of(old, tz)?).num_days();
    if days == 0 {
        return Some(fire_at);
    }
    let local = tz.timestamp_millis_opt(fire_at).single()?.naive_local();
    let moved = local.checked_add_signed(chrono::Duration::days(days))?;
    let back = tz.from_local_datetime(&moved).earliest().or_else(|| {
        // A local time that does not exist on the new day (DST gap): an hour later.
        tz.from_local_datetime(&(moved + chrono::Duration::hours(1)))
            .earliest()
    })?;
    Some(back.timestamp_millis())
}

/// Two starts that mean the same moment (or day).
fn same_start(a: &str, b: &str, tz: Tz) -> bool {
    if a == b {
        return true;
    }
    match (timed(a), timed(b)) {
        (true, true) => instant(a, tz)
            .zip(instant(b, tz))
            .is_some_and(|(x, y)| x == y),
        (false, false) => a.get(..10) == b.get(..10),
        _ => false,
    }
}

/// "Sat, Dec 5, 10:00" — the date in the vault's date order and clock (§3 dates; English names as in the UI).
fn when_text(d: &DateValue, vs: &VaultSettings, tz: Tz, now: i64) -> Option<String> {
    let this_year = tz.timestamp_millis_opt(now).single().map(|n| n.year());
    let (day, time) = if d.time && timed(&d.start) {
        let at = instant(&d.start, tz)?;
        (at.date_naive(), Some((at.hour(), at.minute())))
    } else {
        (day_of(&d.start, tz)?, None)
    };
    let other_year = this_year.is_some_and(|y| y != day.year());
    let wd = day.format("%a");
    let mon = day.format("%b");
    let date = match vs.date_format.as_str() {
        "dmy" if other_year => format!("{wd} {} {mon} {}", day.day(), day.year()),
        "dmy" => format!("{wd} {} {mon}", day.day()),
        "ymd" => format!("{wd} {}", day.format("%Y-%m-%d")),
        _ if other_year => format!("{wd}, {mon} {}, {}", day.day(), day.year()),
        _ => format!("{wd}, {mon} {}", day.day()),
    };
    Some(match time {
        None => date,
        Some((h, m)) if vs.clock == 24 => format!("{date}, {h:02}:{m:02}"),
        Some((h, m)) => {
            let h12 = (h + 11) % 12 + 1;
            let ap = if h < 12 { "AM" } else { "PM" };
            format!("{date}, {h12}:{m:02} {ap}")
        }
    })
}

/// The text of an anchored reminder: the row's title and date as they are now.
fn anchored_text(title: &str, fallback: &str, date: Option<&DateValue>, ctx: &Ctx) -> String {
    let title = if title.is_empty() {
        fallback.trim()
    } else {
        title
    };
    let title = if title.is_empty() { "Reminder" } else { title };
    let when = date.and_then(|d| when_text(d, &ctx.settings, ctx.tz, ctx.now));
    let text = match when {
        Some(w) => format!("{title} · {w}"),
        None => title.to_owned(),
    };
    text.chars().take(1_024).collect()
}

struct Ctx {
    settings: VaultSettings,
    tz: Tz,
    now: i64,
}

/// A change found while resolving reminders.
enum Fix {
    Delete(String),
    Move {
        id: String,
        rev: i64,
        fire_at: i64,
        p: Stored,
    },
}

/// A fired anchored reminder whose row's date has moved since: its new time, and whether that is still ahead.
struct Rearm {
    id: String,
    rev: i64,
    fire_at: i64,
    armed: bool,
    p: Stored,
}

impl Store {
    fn reminder_ctx(&self) -> Result<Ctx> {
        let settings = self.vault_settings()?;
        let tz = settings.timezone.parse().unwrap_or(chrono_tz::UTC);
        Ok(Ctx {
            settings,
            tz,
            now: self.now(),
        })
    }

    /// Ids of recurring reminders (life-app rituals and bills).
    fn recurring_reminder_ids(&self) -> Result<BTreeSet<String>> {
        let s = self.session()?;
        let inst = self.read(|c| crate::repo::lifeapps::list_instances(c, &s.codec, None))?;
        Ok(inst
            .into_iter()
            .flat_map(|i| i.payload.schedules.into_keys())
            .collect())
    }

    /// Checks each reminder's target and moves anchored ones with their row (`follow`: unfired ones only), then
    /// writes what changed. Returns the reminders still to show: live targets only, with their current text.
    fn resolve(&self, recs: Vec<Rec>, follow: bool, recurring: bool) -> Result<Vec<Reminder>> {
        if recs.is_empty() {
            return Ok(Vec::new());
        }
        let s = self.session()?;
        let ctx = self.reminder_ctx()?;
        let rec_ids = if recurring {
            self.recurring_reminder_ids()?
        } else {
            BTreeSet::new()
        };
        let (out, fixes) = self.read(|c| {
            let mut out = Vec::with_capacity(recs.len());
            let mut fixes = Vec::new();
            for mut r in recs {
                match target_state(c, r.p.base.target_kind, &r.p.base.target_id)? {
                    TargetState::Missing => {
                        fixes.push(Fix::Delete(r.id));
                        continue;
                    }
                    TargetState::Trashed => continue,
                    TargetState::Live => {}
                }
                let mut text = r.p.base.text.clone();
                if let Some(a) = r.p.anchor.clone()
                    && let Some((title, date)) = row_now(c, &s.codec, &r.p.base.target_id, &a.prop)?
                {
                    if let Some(d) = date.as_ref().filter(|d| d.start != a.at)
                        && follow
                        && !r.fired
                    {
                        let at = shifted(r.fire_at, &a.at, &d.start, ctx.tz).unwrap_or(r.fire_at);
                        r.fire_at = at;
                        r.p.anchor = Some(Anchor {
                            prop: a.prop.clone(),
                            at: d.start.clone(),
                        });
                        fixes.push(Fix::Move {
                            id: r.id.clone(),
                            rev: r.rev,
                            fire_at: at,
                            p: r.p.clone(),
                        });
                    }
                    text = anchored_text(&title, &r.p.base.text, date.as_ref(), &ctx);
                }
                out.push(Reminder {
                    recurring: rec_ids.contains(&r.id),
                    anchor: r.p.anchor.as_ref().map(|a| a.at.clone()),
                    id: r.id,
                    fire_at: r.fire_at,
                    target_kind: r.p.base.target_kind,
                    target_id: r.p.base.target_id,
                    block_id: r.p.base.block_id,
                    text,
                    fired: r.fired,
                });
            }
            Ok((out, fixes))
        })?;
        if !fixes.is_empty() {
            let sess = Arc::clone(&s);
            self.write(move |tx| {
                for f in fixes {
                    match f {
                        Fix::Delete(id) => {
                            tx.prepare_cached("DELETE FROM reminders WHERE id = ?1")?
                                .execute([id])?;
                        }
                        Fix::Move {
                            id,
                            rev,
                            fire_at,
                            p,
                        } => {
                            let e = sess.codec.encode(&loc(&id, rev + 1), &p)?;
                            // Only if nobody changed it meanwhile (the next pass sees the new row otherwise).
                            tx.prepare_cached(
                                "UPDATE reminders SET fire_at = ?3, rev = ?4, enc = ?5, payload = ?6 \
                                 WHERE id = ?1 AND rev = ?2 AND fired_at IS NULL",
                            )?
                            .execute(params![id, rev, fire_at, rev + 1, e.enc, e.payload])?;
                        }
                    }
                }
                Ok(())
            })?;
        }
        Ok(out)
    }

    /// Fired anchored reminders (of the last [`REARM_LOOKBACK_MS`]) whose row's date moved after they fired move with
    /// it, like unfired ones; those whose new time is still ahead are armed again (`fired_at` cleared), so moving an
    /// event into the future reminds again. A row in Trash or a date that was cleared leaves them as they are.
    fn rearm_moved(&self) -> Result<()> {
        let s = self.session()?;
        let now = self.now();
        let recs = self.read(|c| {
            query(
                c,
                &s.codec,
                &format!("SELECT {COLS} FROM reminders WHERE fired_at IS NOT NULL AND fire_at >= ?1 ORDER BY fire_at, id LIMIT {MAX_SCAN}"),
                [now - REARM_LOOKBACK_MS],
            )
        })?;
        let recs: Vec<Rec> = recs
            .into_iter()
            .filter(|r| r.p.anchor.is_some() && r.p.base.target_kind == ReminderTarget::Row)
            .collect();
        if recs.is_empty() {
            return Ok(());
        }
        let tz = self.reminder_ctx()?.tz;
        let fixes = self.read(|c| {
            let mut fixes = Vec::new();
            for r in recs {
                let Some(a) = r.p.anchor.clone() else {
                    continue;
                };
                if target_state(c, ReminderTarget::Row, &r.p.base.target_id)? != TargetState::Live {
                    continue;
                }
                let Some((_, Some(d))) = row_now(c, &s.codec, &r.p.base.target_id, &a.prop)? else {
                    continue;
                };
                if d.start == a.at {
                    continue;
                }
                let fire_at = shifted(r.fire_at, &a.at, &d.start, tz).unwrap_or(r.fire_at);
                let mut p = r.p.clone();
                p.anchor = Some(Anchor {
                    prop: a.prop,
                    at: d.start,
                });
                fixes.push(Rearm {
                    id: r.id,
                    rev: r.rev,
                    fire_at,
                    armed: fire_at > now,
                    p,
                });
            }
            Ok(fixes)
        })?;
        if fixes.is_empty() {
            return Ok(());
        }
        self.write(move |tx| {
            for f in fixes {
                let e = s.codec.encode(&loc(&f.id, f.rev + 1), &f.p)?;
                // Only if nobody changed it meanwhile (the next pass sees the new row otherwise).
                tx.prepare_cached(
                    "UPDATE reminders SET fire_at = ?3, fired_at = CASE WHEN ?4 THEN NULL ELSE fired_at END, \
                     rev = ?5, enc = ?6, payload = ?7 WHERE id = ?1 AND rev = ?2 AND fired_at IS NOT NULL",
                )?
                .execute(params![f.id, f.rev, f.fire_at, f.armed, f.rev + 1, e.enc, e.payload])?;
            }
            Ok(())
        })
    }

    /// Every unfired reminder, resolved (targets checked, anchors followed; fired ones whose row moved ahead are
    /// armed again first).
    fn unfired_resolved(&self, recurring: bool) -> Result<Vec<Reminder>> {
        self.rearm_moved()?;
        let s = self.session()?;
        let recs = self.read(|c| {
            query(
                c,
                &s.codec,
                &format!("SELECT {COLS} FROM reminders WHERE fired_at IS NULL ORDER BY fire_at, id LIMIT {MAX_SCAN}"),
                [],
            )
        })?;
        self.resolve(recs, true, recurring)
    }

    /// `reminder_list`: reminders firing in `[from, to]`, by time. Reminders of pages or rows in Trash are left out
    /// (they return with a restore); anchored ones have followed their row's date first.
    pub fn reminder_list(&self, from: Ts, to: Ts) -> Result<Vec<Reminder>> {
        let s = self.session()?;
        let mut out: Vec<Reminder> = self
            .unfired_resolved(true)?
            .into_iter()
            .filter(|r| r.fire_at >= from && r.fire_at <= to)
            .collect();
        let fired = self.read(|c| {
            query(
                c,
                &s.codec,
                &format!("SELECT {COLS} FROM reminders WHERE fired_at IS NOT NULL AND fire_at BETWEEN ?1 AND ?2 ORDER BY fire_at, id LIMIT {MAX_LIST}"),
                params![from, to],
            )
        })?;
        out.extend(self.resolve(fired, false, true)?);
        out.sort_by(|a, b| a.fire_at.cmp(&b.fire_at).then_with(|| a.id.cmp(&b.id)));
        out.truncate(MAX_LIST);
        Ok(out)
    }

    /// Unfired reminders of a target (page / row), for chips in the editor.
    pub fn reminder_for_target(&self, target_id: &str) -> Result<Vec<Reminder>> {
        Ok(self
            .unfired_resolved(true)?
            .into_iter()
            .filter(|r| r.target_id == target_id)
            .collect())
    }

    /// `reminder_upsert`.
    pub fn reminder_upsert(&self, req: ReminderUpsert) -> Result<Id> {
        if req.text.chars().count() > 1_024 {
            return Err(StoreError::invalid_field(
                "text",
                "reminder text is limited to 1,024 characters",
            ));
        }
        if req.target_kind == ReminderTarget::Event {
            if req.target_id.trim().is_empty()
                || req.target_id.chars().count() > MAX_EVENT_ID
                || req.target_id.chars().any(char::is_control)
            {
                return Err(StoreError::invalid_field("targetId", "invalid event id"));
            }
        } else if !is_record_id(&req.target_id) {
            return Err(StoreError::invalid_field("targetId", "invalid id"));
        }
        if let Some(id) = &req.id
            && !is_record_id(id)
        {
            return Err(StoreError::invalid_field("id", "invalid id"));
        }
        if let Some(b) = &req.block_id
            && !is_block_id(b)
        {
            return Err(StoreError::invalid_field("blockId", "invalid block id"));
        }
        if req.target_kind == ReminderTarget::Block && req.block_id.is_none() {
            return Err(StoreError::invalid_field(
                "blockId",
                "block reminders need a block id",
            ));
        }
        if let Some(a) = &req.anchor
            && (a.len() > 64 || day_of(a, chrono_tz::UTC).is_none())
        {
            return Err(StoreError::invalid_field("anchor", "invalid date"));
        }
        let s = self.session()?;
        let tz = self.reminder_ctx()?.tz;
        let sess = Arc::clone(&s);
        self.write(move |tx| {
            // The row's date property this reminder follows: the one whose start is the anchor (or the only dated one).
            let anchor = match (&req.anchor, req.target_kind) {
                (Some(a), ReminderTarget::Row) => {
                    crate::repo::rows::load_row(tx, &sess.codec, &req.target_id)?.and_then(
                        |(row, _, _)| {
                            let dated: Vec<(&String, &DateValue)> = row
                                .payload
                                .values
                                .iter()
                                .filter_map(|(k, v)| match v {
                                    CellValue::Date { v: Some(d) } => Some((k, d)),
                                    _ => None,
                                })
                                .collect();
                            dated
                                .iter()
                                .find(|(_, d)| same_start(&d.start, a, tz))
                                .or_else(|| dated.first().filter(|_| dated.len() == 1))
                                .map(|(k, d)| Anchor {
                                    prop: (*k).clone(),
                                    at: d.start.clone(),
                                })
                        },
                    )
                }
                _ => None,
            };
            let payload = Stored {
                base: ReminderPayload {
                    v: 1,
                    target_kind: req.target_kind,
                    target_id: req.target_id,
                    block_id: req.block_id,
                    text: req.text,
                },
                anchor,
            };
            let existing: Option<i64> = match &req.id {
                Some(id) => tx
                    .prepare_cached("SELECT rev FROM reminders WHERE id = ?1")?
                    .query_row([id], |r| r.get(0))
                    .optional()?,
                None => None,
            };
            match (req.id, existing) {
                (Some(id), Some(rev)) => {
                    let e = sess.codec.encode(&loc(&id, rev + 1), &payload)?;
                    tx.prepare_cached("UPDATE reminders SET fire_at = ?2, fired_at = NULL, rev = ?3, enc = ?4, payload = ?5 WHERE id = ?1")?
                        .execute(params![id, req.fire_at, rev + 1, e.enc, e.payload])?;
                    Ok(id)
                }
                (id, _) => {
                    // A removed reminder comes back under its old id (undo), so a life app's schedule still finds it.
                    let id = id.unwrap_or_else(new_id);
                    let e = sess.codec.encode(&loc(&id, 1), &payload)?;
                    tx.prepare_cached("INSERT INTO reminders (id, fire_at, fired_at, rev, enc, payload) VALUES (?1, ?2, NULL, 1, ?3, ?4)")?
                        .execute(params![id, req.fire_at, e.enc, e.payload])?;
                    Ok(id)
                }
            }
        })
    }

    /// `reminder_delete`.
    pub fn reminder_delete(&self, id: &str) -> Result<()> {
        self.session()?;
        let id = id.to_owned();
        let n =
            self.write(move |tx| Ok(tx.execute("DELETE FROM reminders WHERE id = ?1", [id])?))?;
        if n == 0 {
            return Err(StoreError::NotFound("reminder"));
        }
        Ok(())
    }

    /// Deletes the reminders on calendar events of these UIDs (an imported calendar was removed). Event ids are the
    /// UID, or `UID#<start>` for one occurrence of a series. Returns how many went.
    pub fn reminders_delete_for_events(&self, uids: &BTreeSet<String>) -> Result<usize> {
        if uids.is_empty() {
            return Ok(0);
        }
        let s = self.session()?;
        let recs =
            self.read(|c| query(c, &s.codec, &format!("SELECT {COLS} FROM reminders"), []))?;
        let gone: Vec<String> = recs
            .into_iter()
            .filter(|r| {
                r.p.base.target_kind == ReminderTarget::Event
                    && uids.contains(
                        r.p.base
                            .target_id
                            .split_once('#')
                            .map_or(r.p.base.target_id.as_str(), |(u, _)| u),
                    )
            })
            .map(|r| r.id)
            .collect();
        let n = gone.len();
        if n > 0 {
            self.write(move |tx| {
                for id in gone {
                    tx.prepare_cached("DELETE FROM reminders WHERE id = ?1")?
                        .execute([id])?;
                }
                Ok(())
            })?;
        }
        Ok(n)
    }

    /// `reminder_snooze`: fires again `minutes` (5, 15, 60 or 1440) from now.
    pub fn reminder_snooze(&self, id: &str, minutes: u32) -> Result<()> {
        if !SNOOZE_MINUTES.contains(&minutes) {
            return Err(StoreError::invalid_field(
                "minutes",
                "snooze for 5, 15, 60 or 1440 minutes",
            ));
        }
        self.session()?;
        let at = self.now() + i64::from(minutes) * 60_000;
        let id = id.to_owned();
        let n = self.write(move |tx| {
            Ok(tx
                .prepare_cached("UPDATE reminders SET fire_at = ?2, fired_at = NULL WHERE id = ?1")?
                .execute(params![id, at])?)
        })?;
        if n == 0 {
            return Err(StoreError::NotFound("reminder"));
        }
        Ok(())
    }

    /// Unfired reminders with `fire_at <= now` whose target is live (in Trash: they wait; deleted: they go), after
    /// anchored ones have followed their row's date. Anchored texts name the row's current title and date.
    pub fn reminders_due(&self, now: Ts) -> Result<Vec<Reminder>> {
        let mut due: Vec<Reminder> = self
            .unfired_resolved(false)?
            .into_iter()
            .filter(|r| r.fire_at <= now)
            .collect();
        due.truncate(MAX_LIST);
        Ok(due)
    }

    /// Marks reminders as fired.
    pub fn reminders_mark_fired(&self, ids: &[String], at: Ts) -> Result<()> {
        self.session()?;
        let ids = ids.to_vec();
        self.write(move |tx| {
            for id in ids {
                tx.prepare_cached(
                    "UPDATE reminders SET fired_at = ?2 WHERE id = ?1 AND fired_at IS NULL",
                )?
                .execute(params![id, at])?;
            }
            Ok(())
        })
    }

    /// The next unfired reminder time (the scheduler sleeps until then). Readable while locked: it is plaintext.
    pub fn reminder_next_at(&self) -> Result<Option<Ts>> {
        self.read(|c| {
            Ok(
                c.prepare_cached("SELECT min(fire_at) FROM reminders WHERE fired_at IS NULL")?
                    .query_row([], |r| r.get::<_, Option<i64>>(0))?,
            )
        })
    }

    /// Deletes fired reminders older than `before` (maintenance).
    pub fn reminders_purge_fired(&self, before: Ts) -> Result<usize> {
        self.session()?;
        self.write(move |tx| {
            Ok(tx
                .prepare_cached(
                    "DELETE FROM reminders WHERE fired_at IS NOT NULL AND fired_at < ?1",
                )?
                .execute([before])?)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ms(s: &str) -> i64 {
        DateTime::parse_from_rfc3339(s).unwrap().timestamp_millis()
    }

    #[test]
    fn timed_moves_shift_by_the_same_amount() {
        let tz: Tz = "Europe/Berlin".parse().unwrap();
        // 1 hour before Dec 3 10:00 UTC, moved to Dec 5 10:00 UTC.
        let fire = ms("2026-12-03T09:00:00Z");
        assert_eq!(
            shifted(
                fire,
                "2026-12-03T10:00:00.000Z",
                "2026-12-05T10:00:00.000Z",
                tz
            ),
            Some(ms("2026-12-05T09:00:00Z"))
        );
        // Moved earlier by 30 minutes.
        assert_eq!(
            shifted(fire, "2026-12-03T10:00:00Z", "2026-12-03T09:30:00Z", tz),
            Some(ms("2026-12-03T08:30:00Z"))
        );
    }

    #[test]
    fn all_day_moves_keep_the_time_of_day() {
        let tz: Tz = "America/New_York".parse().unwrap();
        // "On the day at 9:00" (local) for Dec 3, moved to Dec 10.
        let fire = ms("2026-12-03T14:00:00Z");
        assert_eq!(
            shifted(fire, "2026-12-03", "2026-12-10", tz),
            Some(ms("2026-12-10T14:00:00Z"))
        );
        // Across the DST change (Mar 8, 2027): still 9:00 local.
        let fire = ms("2027-03-01T14:00:00Z");
        assert_eq!(
            shifted(fire, "2027-03-01", "2027-03-15", tz),
            Some(ms("2027-03-15T13:00:00Z"))
        );
        // All-day to timed: whole days.
        assert_eq!(
            shifted(
                ms("2026-12-03T14:00:00Z"),
                "2026-12-03",
                "2026-12-04T20:00:00Z",
                tz
            ),
            Some(ms("2026-12-04T14:00:00Z"))
        );
        assert_eq!(shifted(1, "nope", "2026-12-04", tz), None);
    }

    #[test]
    fn when_text_follows_date_order_and_clock() {
        let mut vs = VaultSettings {
            clock: 24,
            ..VaultSettings::default()
        };
        let tz = chrono_tz::UTC;
        let now = ms("2026-12-01T08:00:00Z");
        let timed = DateValue {
            start: "2026-12-05T10:00:00.000Z".into(),
            end: None,
            time: true,
            tz: None,
        };
        assert_eq!(
            when_text(&timed, &vs, tz, now).unwrap(),
            "Sat, Dec 5, 10:00"
        );
        vs.clock = 12;
        assert_eq!(
            when_text(&timed, &vs, tz, now).unwrap(),
            "Sat, Dec 5, 10:00 AM"
        );
        vs.date_format = "dmy".into();
        let day = DateValue {
            start: "2027-01-02".into(),
            end: None,
            time: false,
            tz: None,
        };
        assert_eq!(when_text(&day, &vs, tz, now).unwrap(), "Sat 2 Jan 2027");
        vs.date_format = "ymd".into();
        assert_eq!(when_text(&day, &vs, tz, now).unwrap(), "Sat 2027-01-02");
    }

    #[test]
    fn stored_payload_reads_as_the_plain_one() {
        let s = Stored {
            base: ReminderPayload {
                v: 1,
                target_kind: ReminderTarget::Row,
                target_id: "r".into(),
                block_id: None,
                text: "Alpha".into(),
            },
            anchor: Some(Anchor {
                prop: "p".into(),
                at: "2026-12-03".into(),
            }),
        };
        let json = serde_json::to_value(&s).unwrap();
        assert_eq!(json["anchor"]["at"], "2026-12-03");
        let plain: ReminderPayload = serde_json::from_value(json.clone()).unwrap();
        assert_eq!(plain.text, "Alpha");
        let back: Stored = serde_json::from_value(json).unwrap();
        assert_eq!(back, s);
        let old: Stored = serde_json::from_value(
            serde_json::json!({"v":1,"targetKind":"page","targetId":"x","text":"t"}),
        )
        .unwrap();
        assert!(old.anchor.is_none());
    }

    #[test]
    fn same_start_compares_moments() {
        let tz = chrono_tz::UTC;
        assert!(same_start(
            "2026-12-03T10:00:00Z",
            "2026-12-03T10:00:00.000Z",
            tz
        ));
        assert!(same_start("2026-12-03", "2026-12-03", tz));
        assert!(!same_start("2026-12-03", "2026-12-03T10:00:00Z", tz));
    }
}
