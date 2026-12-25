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
//! * **Repeating reminders** (`repeat`): when one fires it moves on to the next time of its rule, at the same clock time.
//!   One on a row says the row's current title. One on a habit fires only while that habit is still open today.
//! * **Done tasks** are quiet: a reminder on a task that is ticked neither lists nor fires (it comes back when the task
//!   is reopened in time), and the next occurrence of a repeating task gets a reminder of its own.
//! * **Repeating events** (a row of a person's own table with a Repeat): an anchored reminder rings before every time. It
//!   is armed for the next one that is not in "Skipped days", follows the series when it moves, and is over at its end.
//! * `event` targets: reminders on read-only calendar events (imported .ics, Google). Their id is the event id.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

use chrono::{
    DateTime, Datelike, Duration, NaiveDate, NaiveDateTime, NaiveTime, TimeZone, Timelike,
};
use chrono_tz::Tz;
use emp_crypto::TableTag;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};

use crate::codec::{Codec, RecordLoc};
use crate::life::recurrence::{MAX_HORIZON_DAYS, Rule, next_after_ms};
use crate::model::ids::{is_block_id, is_record_id, new_id};
use crate::model::settings::VaultSettings;
use crate::model::{Id, Ts};
use crate::query::cells::plain_text;
use crate::query::config::HasConfig;
use crate::query::model::{CellValue, DateValue, PropType, RecurrenceMode, StatusGroup};
use crate::{Result, Store, StoreError};

/// Allowed snooze durations in minutes.
pub const SNOOZE_MINUTES: [u32; 4] = [5, 15, 60, 1440];
/// Maximum reminders returned by one list call.
pub const MAX_LIST: usize = 1_000;
/// Longest id of an `event` target (calendar event ids are provider strings, not record ids).
pub const MAX_EVENT_ID: usize = 512;
/// How many times of one repeating reminder are planned ahead on a phone.
const AHEAD_EACH: usize = 7;
/// Most unfired reminders examined per pass (target checks and anchors).
const MAX_SCAN: usize = 5_000;
/// How far back fired reminders are checked for a moved anchor (their row's date moved after they fired).
const REARM_LOOKBACK_MS: i64 = 30 * 86_400_000;
/// How far back the reminders of a repeating task are found when it is done (one that comes once a year, done late).
const CARRY_LOOKBACK_MS: i64 = 400 * 86_400_000;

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
    /// Its start (`YYYY-MM-DD` or an RFC 3339 time) when the reminder was set or last moved. Of a repeating event: the
    /// start of the time it rings for.
    at: String,
    /// A repeating event: when it rings for `at`. A snooze moves `fire_at` only, so the times after it stay right.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    each: Option<i64>,
}

/// The rule of a repeating reminder. Its time of day is read in the workspace's time zone, so 7:30 stays 7:30.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReminderRepeat {
    /// An RFC 5545 rule (`FREQ=WEEKLY;BYDAY=MO`).
    pub rrule: String,
    /// The first time, as a local date-time (`2026-12-24T07:30`).
    pub dtstart: String,
}

impl ReminderRepeat {
    fn rule(&self, tz: Tz) -> std::result::Result<Rule, String> {
        Rule::parse(&self.rrule, &self.dtstart, Some(tz.name()))
    }

    /// The first time after `after` (unix ms), or `None` when the rule has ended.
    fn next(&self, after: i64, tz: Tz) -> Option<i64> {
        next_after_ms(&self.rule(tz).ok()?, after, RecurrenceMode::Schedule)
    }
}

/// The stored payload: [`ReminderPayload`] plus the optional anchor and rule (extra JSON fields older readers ignore).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Stored {
    #[serde(flatten)]
    base: ReminderPayload,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    anchor: Option<Anchor>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    repeat: Option<ReminderRepeat>,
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
    /// Repeats (a rule of its own, or a life-app ritual or bill re-armed after it fires): removing it ends the series.
    #[serde(skip_serializing_if = "is_false")]
    pub recurring: bool,
    /// Anchored reminders: the start of the row's date it follows (moves when that date moves).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub anchor: Option<String>,
    /// The rule of a reminder a person made repeat (a life app's rituals have none here: the app keeps theirs).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub repeat: Option<ReminderRepeat>,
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
    /// Repeats by this rule. It then keeps its own times: no `anchor`.
    #[serde(default)]
    pub repeat: Option<ReminderRepeat>,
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
    /// A task that is done: nothing to remind of. Its time passes without a word.
    Done,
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

/// The workspace of a page, or of the database a row is in.
fn target_workspace(c: &Connection, id: &str) -> Result<Option<String>> {
    Ok(c.prepare_cached(
        "SELECT workspace_id FROM pages WHERE id = ?1 \
         UNION ALL SELECT p.workspace_id FROM db_rows r JOIN pages p ON p.id = r.database_id WHERE r.id = ?1 LIMIT 1",
    )?
    .query_row([id], |r| r.get(0))
    .optional()?)
}

/// What a database's rows are, for the reminders on them.
#[derive(Default)]
struct DbFacts {
    title: String,
    /// Tasks: the status column, and its options that mean done.
    done: Option<(String, Vec<String>)>,
    /// Habits: the app they belong to.
    habits: Option<String>,
    /// A person's own table: its repeat column and its "Skipped days".
    repeat: Option<(String, Option<String>)>,
}

/// The facts of each database, read once per pass.
type Facts = BTreeMap<String, DbFacts>;

fn read_facts(c: &Connection, codec: &Codec, db_id: &str) -> Result<DbFacts> {
    let db = match crate::repo::databases::load_db(c, codec, db_id) {
        Ok(db) => db,
        Err(StoreError::NotFound(_) | StoreError::Damaged { .. }) => return Ok(DbFacts::default()),
        Err(e) => return Err(e),
    };
    let mut out = DbFacts {
        title: db.payload.primary_prop_id.clone(),
        ..DbFacts::default()
    };
    let (page, _) = crate::repo::databases::page_info(c, codec, db_id)?;
    let props = crate::repo::databases::live_properties(c, codec, db_id)?;
    // Only an app's own tables have tasks and habits: every other row is just a row, or an event that repeats.
    if page.app_instance_id.is_none() {
        out.repeat = props
            .iter()
            .find(|p| p.kind == PropType::Recurrence)
            .map(|p| {
                let skipped = props.iter().find(|p| {
                    p.kind == PropType::Text && p.name.eq_ignore_ascii_case(SKIPPED_NAME)
                });
                (p.id.clone(), skipped.map(|p| p.id.clone()))
            });
        return Ok(out);
    }
    let by_role = |role: &str| {
        db.payload
            .roles
            .get(role)
            .and_then(|id| props.iter().find(|p| &p.id == id))
            .or_else(|| props.iter().find(|p| p.role.as_deref() == Some(role)))
    };
    if let Some(p) = by_role("task.status") {
        let done = p
            .select_options()
            .iter()
            .filter(|o| o.id == "done" || o.group == Some(StatusGroup::Complete))
            .map(|o| o.id.clone())
            .collect();
        out.done = Some((p.id.clone(), done));
    }
    if by_role("habit.schedule").is_some() {
        out.habits = page.app_instance_id;
    }
    Ok(out)
}

/// A row as a reminder needs it: its title, one of its dates, whether it is a finished task, the Habits app it is in, and
/// how it repeats.
struct RowNow {
    title: String,
    date: Option<DateValue>,
    done: bool,
    habits: Option<String>,
    series: Option<Series>,
}

/// The name of the text property that holds the days a repeating event leaves out (the Calendar writes it).
const SKIPPED_NAME: &str = "Skipped days";

/// How an event repeats: its rule and the days taken out (deleted, or changed into an event of their own).
struct Series {
    rrule: String,
    skipped: BTreeSet<NaiveDate>,
}

impl Series {
    /// The first time whose reminder comes after `after`: when it rings and the start it rings for. `rang` rings for `at`,
    /// and every other time has the same way to go. `None`: the series is over.
    fn next(
        &self,
        first: &DateValue,
        rang: i64,
        at: &str,
        after: i64,
        tz: Tz,
    ) -> Option<(i64, String)> {
        let day_start = |d: NaiveDate| d.and_time(NaiveTime::MIN);
        let begins = if timed(&first.start) {
            instant(&first.start, tz)?.naive_local()
        } else {
            day_start(day_of(&first.start, tz)?)
        };
        let start_on = |t: NaiveDateTime| {
            if !timed(&first.start) {
                return Some(t.date().to_string());
            }
            let utc = local_time(t, tz)?.with_timezone(&chrono::Utc);
            Some(utc.to_rfc3339_opts(chrono::SecondsFormat::Millis, true))
        };
        // The first start that can matter: the lead is that of `at`, give or take a change of the clocks.
        let own = if timed(at) {
            instant(at, tz)?.timestamp_millis()
        } else {
            local_time(day_start(day_of(at, tz)?), tz)?.timestamp_millis()
        };
        let from = tz
            .timestamp_millis_opt(after + (own - rang))
            .single()?
            .naive_local()
            - Duration::days(2);
        let rule = Rule::parse(
            &self.rrule,
            &begins.format("%Y-%m-%dT%H:%M:%S").to_string(),
            Some(tz.name()),
        )
        .ok();
        let mut low = from.max(begins);
        for ahead in [70, 800, MAX_HORIZON_DAYS] {
            let high = from.max(begins) + Duration::days(ahead);
            let mut times = rule
                .as_ref()
                .map(|r| r.between(low, high))
                .unwrap_or_default();
            // The first day counts also when the rule would not fall on it.
            if low <= begins && !times.contains(&begins) {
                times.insert(0, begins);
            }
            let hit = times
                .into_iter()
                .filter(|t| !self.skipped.contains(&t.date()))
                .filter_map(|t| {
                    let start = start_on(t)?;
                    Some((shifted(rang, at, &start, tz)?, start))
                })
                .find(|(fire, _)| *fire > after);
            if hit.is_some() {
                return hit;
            }
            low = high;
        }
        None
    }
}

fn row_now(
    c: &Connection,
    codec: &Codec,
    facts: &mut Facts,
    row_id: &str,
    prop: Option<&str>,
) -> Result<Option<RowNow>> {
    let Some((row, db_id, _)) = crate::repo::rows::load_row(c, codec, row_id)? else {
        return Ok(None);
    };
    if !facts.contains_key(&db_id) {
        let f = read_facts(c, codec, &db_id)?;
        facts.insert(db_id.clone(), f);
    }
    let Some(f) = facts.get(&db_id) else {
        return Ok(None);
    };
    let values = &row.payload.values;
    let title = values.get(&f.title).map(plain_text).unwrap_or_default();
    let date = match prop.and_then(|p| values.get(p)) {
        Some(CellValue::Date { v }) => v.clone(),
        _ => None,
    };
    let done = f.done.as_ref().is_some_and(|(status, done)| {
        matches!(values.get(status), Some(CellValue::Status { v: Some(o) } | CellValue::Select { v: Some(o) }) if done.contains(o))
    });
    let series = f.repeat.as_ref().and_then(|(repeat, skipped)| {
        let Some(CellValue::Recurrence { v: Some(rule) }) = values.get(repeat) else {
            return None;
        };
        let days = skipped.as_ref().and_then(|p| values.get(p));
        Some(Series {
            rrule: rule.rrule.clone(),
            skipped: days
                .map(plain_text)
                .unwrap_or_default()
                .split(|c: char| !(c.is_ascii_digit() || c == '-'))
                .filter_map(|d| NaiveDate::parse_from_str(d, "%Y-%m-%d").ok())
                .collect(),
        })
    });
    Ok(Some(RowNow {
        title: title.trim().to_owned(),
        date,
        done,
        habits: f.habits.clone(),
        series,
    }))
}

/// Where a reminder on a repeating event goes after `after`: its next time, anchored to that time of the event.
fn next_of_series(
    c: &Connection,
    codec: &Codec,
    facts: &mut Facts,
    r: &Rec,
    after: i64,
    tz: Tz,
) -> Result<Option<(i64, Anchor)>> {
    let Some(a) =
        r.p.anchor
            .as_ref()
            .filter(|_| r.p.base.target_kind == ReminderTarget::Row)
    else {
        return Ok(None);
    };
    let row = row_now(c, codec, facts, &r.p.base.target_id, Some(&a.prop))?;
    let Some((first, series)) = row.and_then(|n| Some((n.date?, n.series?))) else {
        return Ok(None);
    };
    let rang = a.each.unwrap_or(r.fire_at);
    Ok(series
        .next(&first, rang, &a.at, after, tz)
        .map(|(fire_at, at)| {
            let anchor = Anchor {
                prop: a.prop.clone(),
                at,
                each: Some(fire_at),
            };
            (fire_at, anchor)
        }))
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

/// A local time as an instant; one that does not exist that day (the clocks went forward) is an hour later.
fn local_time(t: NaiveDateTime, tz: Tz) -> Option<DateTime<Tz>> {
    tz.from_local_datetime(&t)
        .earliest()
        .or_else(|| tz.from_local_datetime(&(t + Duration::hours(1))).earliest())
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
    let moved = local.checked_add_signed(Duration::days(days))?;
    Some(local_time(moved, tz)?.timestamp_millis())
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
    /// Its time passed with nothing to say (the task is done): on to its next time, or over.
    Pass {
        id: String,
        next: Option<i64>,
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
            let mut facts = Facts::new();
            for mut r in recs {
                let mut state = target_state(c, r.p.base.target_kind, &r.p.base.target_id)?;
                let row =
                    if state == TargetState::Live && r.p.base.target_kind == ReminderTarget::Row {
                        let prop = r.p.anchor.as_ref().map(|a| a.prop.as_str());
                        row_now(c, &s.codec, &mut facts, &r.p.base.target_id, prop)?
                    } else {
                        None
                    };
                if row.as_ref().is_some_and(|n| n.done) {
                    state = TargetState::Done;
                }
                match state {
                    TargetState::Missing => {
                        fixes.push(Fix::Delete(r.id));
                        continue;
                    }
                    TargetState::Trashed => continue,
                    TargetState::Done => {
                        if follow && !r.fired && r.fire_at <= ctx.now {
                            let next = r.p.repeat.as_ref().and_then(|x| x.next(ctx.now, ctx.tz));
                            fixes.push(Fix::Pass { id: r.id, next });
                        }
                        continue;
                    }
                    TargetState::Live => {}
                }
                let mut text = r.p.base.text.clone();
                if r.p.repeat.is_some()
                    && let Some(n) = row.as_ref().filter(|n| !n.title.is_empty())
                {
                    // It says what the row is called now; its own times say the rest.
                    text = n.title.chars().take(1_024).collect();
                } else if let Some(a) = r.p.anchor.clone()
                    && let Some(RowNow {
                        title,
                        date: Some(d),
                        series: Some(series),
                        ..
                    }) = &row
                {
                    // It rings for the next time there is, but one that is due or snoozed rings first.
                    let rang = a.each.unwrap_or(r.fire_at);
                    let mut at = a.at.clone();
                    if follow && !r.fired && r.fire_at > ctx.now && r.fire_at == rang {
                        let Some((fire_at, start)) = series.next(d, rang, &a.at, ctx.now, ctx.tz)
                        else {
                            fixes.push(Fix::Pass {
                                id: r.id,
                                next: None,
                            });
                            continue;
                        };
                        if a.each != Some(fire_at) || a.at != start {
                            r.fire_at = fire_at;
                            r.p.anchor = Some(Anchor {
                                prop: a.prop.clone(),
                                at: start.clone(),
                                each: Some(fire_at),
                            });
                            fixes.push(Fix::Move {
                                id: r.id.clone(),
                                rev: r.rev,
                                fire_at,
                                p: r.p.clone(),
                            });
                            at = start;
                        }
                    }
                    let day = DateValue {
                        start: at,
                        ..d.clone()
                    };
                    text = anchored_text(title, &r.p.base.text, Some(&day), &ctx);
                } else if let Some(a) = r.p.anchor.clone()
                    && let Some(RowNow { title, date, .. }) = row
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
                            each: None,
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
                    recurring: r.p.repeat.is_some() || rec_ids.contains(&r.id),
                    anchor: r.p.anchor.as_ref().map(|a| a.at.clone()),
                    repeat: r.p.repeat,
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
            let now = ctx.now;
            self.write(move |tx| {
                for f in fixes {
                    match f {
                        Fix::Delete(id) => {
                            tx.prepare_cached("DELETE FROM reminders WHERE id = ?1")?
                                .execute([id])?;
                        }
                        Fix::Pass { id, next } => {
                            tx.prepare_cached(
                                "UPDATE reminders SET fire_at = coalesce(?2, fire_at), \
                                 fired_at = CASE WHEN ?2 IS NULL THEN ?3 END WHERE id = ?1 AND fired_at IS NULL",
                            )?
                            .execute(params![id, next, now])?;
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
            let mut facts = Facts::new();
            for r in recs {
                let Some(a) = r.p.anchor.clone() else {
                    continue;
                };
                if target_state(c, ReminderTarget::Row, &r.p.base.target_id)? != TargetState::Live {
                    continue;
                }
                let row = row_now(c, &s.codec, &mut facts, &r.p.base.target_id, Some(&a.prop))?;
                let Some((d, series)) = row.and_then(|n| Some((n.date?, n.series))) else {
                    continue;
                };
                let (fire_at, at, each) = if let Some(series) = series {
                    // It was over; it has times ahead again (its end was moved, or it began to repeat).
                    let rang = a.each.unwrap_or(r.fire_at);
                    let Some((fire_at, at)) = series.next(&d, rang, &a.at, now, tz) else {
                        continue;
                    };
                    (fire_at, at, Some(fire_at))
                } else if d.start == a.at {
                    continue;
                } else {
                    let rang = a.each.unwrap_or(r.fire_at);
                    let fire_at = shifted(rang, &a.at, &d.start, tz).unwrap_or(rang);
                    (fire_at, d.start, None)
                };
                let mut p = r.p.clone();
                p.anchor = Some(Anchor {
                    prop: a.prop,
                    at,
                    each,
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
        self.reminder_list_in(None, from, to)
    }

    /// What a phone hands to the system ahead of time, since the app will not be running then: the reminders until `to`,
    /// each repeating one with its next times (at most [`AHEAD_EACH`]), without today's of a habit that is done.
    pub fn reminders_ahead(&self, from: Ts, to: Ts) -> Result<Vec<Reminder>> {
        let ctx = self.reminder_ctx()?;
        let tz = ctx.tz;
        let mut out = Vec::new();
        for r in self.reminder_list(from, to)? {
            let Some(rule) = r.repeat.clone().filter(|_| !r.fired) else {
                let later = if r.fired || r.anchor.is_none() {
                    Vec::new()
                } else {
                    self.series_ahead(&r, to, &ctx)?
                };
                out.push(r);
                out.extend(later);
                continue;
            };
            let day = |ms: i64| tz.timestamp_millis_opt(ms).single().map(|d| d.date_naive());
            let today = day(from);
            let mut at = Some(r.fire_at);
            for n in 0..AHEAD_EACH {
                let Some(t) = at.filter(|t| *t <= to) else {
                    break;
                };
                let quiet = r.target_kind == ReminderTarget::Row
                    && day(t) == today
                    && !self.habit_wants(&r.target_id, t)?;
                if !quiet {
                    out.push(Reminder {
                        id: if n == 0 {
                            r.id.clone()
                        } else {
                            format!("{}@{n}", r.id)
                        },
                        fire_at: t,
                        ..r.clone()
                    });
                }
                at = rule.next(t, tz);
            }
        }
        Ok(out)
    }

    /// The times after `r` of a reminder on a repeating event, until `to`; none for any other reminder.
    fn series_ahead(&self, r: &Reminder, to: Ts, ctx: &Ctx) -> Result<Vec<Reminder>> {
        let s = self.session()?;
        self.read(|c| {
            let sql = format!("SELECT {COLS} FROM reminders WHERE id = ?1");
            let Some(mut rec) = query(c, &s.codec, &sql, [&r.id])?.pop() else {
                return Ok(Vec::new());
            };
            let mut facts = Facts::new();
            let mut out = Vec::new();
            for n in 1..AHEAD_EACH {
                let after = rec.fire_at;
                let Some((fire_at, anchor)) =
                    next_of_series(c, &s.codec, &mut facts, &rec, after, ctx.tz)?
                        .filter(|(at, _)| *at <= to)
                else {
                    break;
                };
                let row = row_now(c, &s.codec, &mut facts, &r.target_id, Some(&anchor.prop))?;
                let text = row.map_or_else(String::new, |row| {
                    let day = row.date.map(|d| DateValue {
                        start: anchor.at.clone(),
                        ..d
                    });
                    anchored_text(&row.title, &rec.p.base.text, day.as_ref(), ctx)
                });
                out.push(Reminder {
                    id: format!("{}@{n}", r.id),
                    fire_at,
                    anchor: Some(anchor.at.clone()),
                    text,
                    ..r.clone()
                });
                rec.fire_at = fire_at;
                rec.p.anchor = Some(anchor);
            }
            Ok(out)
        })
    }

    /// `reminder_list` of one workspace: reminders on its pages and the rows of its databases, plus those on calendar
    /// events (imported and Google calendars belong to every workspace).
    pub fn reminder_list_in(
        &self,
        workspace_id: Option<&str>,
        from: Ts,
        to: Ts,
    ) -> Result<Vec<Reminder>> {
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
        if let Some(ws) = workspace_id {
            out = self.read(|c| {
                let mut kept = Vec::with_capacity(out.len());
                for r in out {
                    if r.target_kind == ReminderTarget::Event
                        || target_workspace(c, &r.target_id)?.as_deref() == Some(ws)
                    {
                        kept.push(r);
                    }
                }
                Ok(kept)
            })?;
        }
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
        if let Some(r) = &req.repeat
            && (r.dtstart.len() > 64
                || !timed(&r.dtstart)
                || r.rule(tz).is_err()
                || r.next(req.fire_at - 1, tz).is_none())
        {
            return Err(StoreError::invalid_field("repeat", "invalid rule"));
        }
        let sess = Arc::clone(&s);
        self.write(move |tx| {
            // The row's date property this reminder follows: the one whose start is the anchor (or the only dated one).
            let anchor = match (&req.anchor, req.target_kind) {
                (Some(a), ReminderTarget::Row) if req.repeat.is_none() => {
                    let mut facts = Facts::new();
                    let series = row_now(tx, &sess.codec, &mut facts, &req.target_id, None)?
                        .is_some_and(|n| n.series.is_some());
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
                                    // A repeating event: the time it was set on, which may be a later one.
                                    at: if series { a.clone() } else { d.start.clone() },
                                    each: series.then_some(req.fire_at),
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
                repeat: req.repeat,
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
        // A habit that is done, resting or not for today says nothing: its reminder goes on to the next time.
        let mut quiet = Vec::new();
        let mut kept = Vec::with_capacity(due.len());
        for r in due {
            let wanted = r.repeat.is_none()
                || r.target_kind != ReminderTarget::Row
                || self.habit_wants(&r.target_id, r.fire_at)?;
            if wanted {
                kept.push(r);
            } else {
                quiet.push(r.id);
            }
        }
        if !quiet.is_empty() {
            self.reminders_mark_fired(&quiet, now)?;
        }
        Ok(kept)
    }

    /// Whether a reminder due at `fire_at` on this row still has a point. Only habits can say no: when today's is done,
    /// skipped or not scheduled, when the habit is put away, or when the reminder was for a day that is over.
    fn habit_wants(&self, row_id: &str, fire_at: Ts) -> Result<bool> {
        let s = self.session()?;
        let mut facts = Facts::new();
        let row = self.read(|c| row_now(c, &s.codec, &mut facts, row_id, None))?;
        let Some(app) = row.and_then(|n| n.habits) else {
            return Ok(true);
        };
        let ctx = self.reminder_ctx()?;
        let day = |ms: i64| {
            ctx.tz
                .timestamp_millis_opt(ms)
                .single()
                .map(|d| d.date_naive())
        };
        let (Some(today), at) = (day(ctx.now), day(fire_at)) else {
            return Ok(true);
        };
        if at != Some(today) {
            return Ok(false);
        }
        let view = self.habits_view(&app, today, 0)?;
        Ok(view.habits.iter().any(|h| {
            h.id == row_id && h.due && h.today.as_ref().is_none_or(|e| e.status != "done")
        }))
    }

    /// The next occurrence of a repeating task gets the reminders of the one just done: as long before its date as they
    /// were before the old one. One whose new time has already passed is kept, so that the occurrence after it has it.
    pub(crate) fn reminders_carry_over(&self, from: &str, to: &str) -> Result<()> {
        let s = self.session()?;
        let ctx = self.reminder_ctx()?;
        let recs = self.read(|c| {
            query(
                c,
                &s.codec,
                &format!("SELECT {COLS} FROM reminders WHERE fire_at >= ?1 ORDER BY fire_at, id"),
                [ctx.now - CARRY_LOOKBACK_MS],
            )
        })?;
        let recs: Vec<Rec> = recs
            .into_iter()
            .filter(|r| r.p.base.target_kind == ReminderTarget::Row && r.p.base.target_id == from)
            .filter(|r| r.p.anchor.is_some() || r.p.repeat.is_some())
            .collect();
        if recs.is_empty() {
            return Ok(());
        }
        let to = to.to_owned();
        self.write(move |tx| {
            let mut facts = Facts::new();
            for mut r in recs {
                let mut at = r.fire_at;
                if let Some(a) = r.p.anchor.clone() {
                    let row = row_now(tx, &s.codec, &mut facts, &to, Some(&a.prop))?;
                    let Some(d) = row.and_then(|n| n.date) else {
                        continue;
                    };
                    at = shifted(at, &a.at, &d.start, ctx.tz).unwrap_or(at);
                    r.p.anchor = Some(Anchor {
                        prop: a.prop,
                        at: d.start,
                        each: None,
                    });
                }
                r.p.base.target_id.clone_from(&to);
                let id = new_id();
                let e = s.codec.encode(&loc(&id, 1), &r.p)?;
                let fired = (at <= ctx.now).then_some(ctx.now);
                tx.prepare_cached("INSERT INTO reminders (id, fire_at, fired_at, rev, enc, payload) VALUES (?1, ?2, ?3, 1, ?4, ?5)")?
                    .execute(params![id, at, fired, e.enc, e.payload])?;
            }
            Ok(())
        })
    }

    /// Marks reminders as fired. One that repeats goes on to its next time after `at` instead.
    pub fn reminders_mark_fired(&self, ids: &[String], at: Ts) -> Result<()> {
        let s = self.session()?;
        let tz = self.reminder_ctx()?.tz;
        let ids = ids.to_vec();
        self.write(move |tx| {
            let mut facts = Facts::new();
            for id in ids {
                let rec = query(
                    tx,
                    &s.codec,
                    &format!("SELECT {COLS} FROM reminders WHERE id = ?1 AND fired_at IS NULL"),
                    [&id],
                )?
                .pop();
                if let Some(next) = rec
                    .as_ref()
                    .and_then(|r| r.p.repeat.as_ref())
                    .and_then(|r| r.next(at, tz))
                {
                    tx.prepare_cached("UPDATE reminders SET fire_at = ?2 WHERE id = ?1")?
                        .execute(params![id, next])?;
                    continue;
                }
                if let Some(mut r) = rec
                    && r.p.repeat.is_none()
                    && let Some((fire_at, anchor)) =
                        next_of_series(tx, &s.codec, &mut facts, &r, at, tz)?
                {
                    r.p.anchor = Some(anchor);
                    let e = s.codec.encode(&loc(&id, r.rev + 1), &r.p)?;
                    tx.prepare_cached(
                        "UPDATE reminders SET fire_at = ?2, rev = ?3, enc = ?4, payload = ?5 WHERE id = ?1",
                    )?
                    .execute(params![id, fire_at, r.rev + 1, e.enc, e.payload])?;
                    continue;
                }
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

    /// When the first reminder that has not fired is due after `after`. Works while the vault is locked, as
    /// [`Store::reminder_next_at`] does: only the time is readable then, never the text.
    pub fn reminder_next_after(&self, after: Ts) -> Result<Option<Ts>> {
        self.read(|c| {
            Ok(c.prepare_cached(
                "SELECT min(fire_at) FROM reminders WHERE fired_at IS NULL AND fire_at > ?1",
            )?
            .query_row([after], |r| r.get::<_, Option<i64>>(0))?)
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
                each: None,
            }),
            repeat: None,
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
