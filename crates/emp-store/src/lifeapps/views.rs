//! Compact read models of the Tasks (`life-os`) and Habits apps (SPEC §11.3 "Life apps", 1.0 additions):
//! `lifeos_today`, `lifeos_lists` and `habits_view`.
//!
//! The screens used to page every task or every habit-log row into the webview and filter, sort and count them in
//! TypeScript; with thousands of rows that cost more than the screen itself. These views do the work here, over the
//! instance's [`MetricData`] (rows shared with the database cache, see `Store::metric_data`), and return a payload
//! whose size does not grow with the data: counts, at most [`MAX_TODOS`] to-dos, one summary per list, and per
//! habit its streaks (the one implementation, [`metrics::habit_column`], that also writes the habit's
//! `Current streak` / `Best streak` / `30-day rate` columns) and a heatmap of a bounded number of days.
//!
//! Each result is cached for the metric-data signature (every database's `(schema_rev, data_rev)`, the instance
//! record, today, the Settings time zone) and the request, so repeated calls between two writes cost a few indexed
//! reads. A timed date (`2026-12-01T07:00:00Z`) counts on its day in the Settings time zone, never on its UTC day.
//! Every figure of a payload uses the request's `today`, streaks included. The cache is dropped on lock
//! ([`crate::repo::lifeapps::drop_caches`]).

use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, LazyLock, Weak};

use chrono::{DateTime, Datelike, Duration, NaiveDate, NaiveDateTime, TimeZone};
use chrono_tz::Tz;
use parking_lot::Mutex;
use serde::Serialize;

use crate::life::habits::{self, Schedule};
use crate::lifeapps::metrics::{self, DbData, MetricData, RowData};
use crate::model::Icon;
use crate::query::model::{DateValue, SelectOption};
use crate::repo::lifeapps::manifest_of;
use crate::vault::Session;
use crate::{Result, Store, StoreError};

/// Home's to-do list holds at most this many tasks.
pub const MAX_TODOS: usize = 20;
/// Longest heatmap (`heatDays`).
pub const MAX_HEAT_DAYS: u32 = 366;
/// Weeks in the Habits "Consistency" chart.
const WEEKS: i64 = 12;

/// Task list keys (status option keys), in their order.
pub const TASK_STATUSES: &[&str] = &["inbox", "next", "scheduled", "waiting", "someday", "done"];
const HABIT_TYPES: &[&str] = &["yes_no", "count", "duration", "quantity", "avoid"];
const HABIT_SCHEDULES: &[&str] = &["daily", "x_per_week", "weekdays", "every_n_days"];
const HABIT_TIMES: &[&str] = &["morning", "afternoon", "evening", "anytime"];
const LOG_STATUSES: &[&str] = &["done", "partial", "skipped", "missed", "frozen"];

// ───────────────────────────────────────────────────────────────────────────── DTOs

/// `lifeos_today` result: the counts of the Tasks header and Home, Home's to-do list and the Review tab's figures.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LifeOsToday {
    /// The Tasks database (`null` when it is missing).
    pub tasks_database_id: Option<String>,
    /// Tasks not done.
    pub open: u32,
    /// Open tasks due or planned for today (or planned for a day that passed), not counting overdue ones.
    pub due_today: u32,
    /// Open tasks due before today.
    pub overdue: u32,
    /// Open tasks in the Inbox.
    pub inbox: u32,
    /// Tasks per list key (`inbox` … `done`; `none` without a status).
    pub by_status: BTreeMap<String, u32>,
    /// Home's "To do": open tasks in the Top 3, overdue, due today or planned for today or before, Top 3 first, then
    /// overdue, then by time; at most [`MAX_TODOS`].
    pub todos: Vec<LifeOsTodo>,
    /// How many tasks qualify for `todos` (it may hold fewer).
    pub todos_total: u32,
    /// Tasks completed in the last 7 days (today included), by area, most first.
    pub done_by_area: Vec<AreaCount>,
    /// Today's row in the daily notes database, if there is one.
    pub daily_note_id: Option<String>,
}

/// One task of Home's to-do list.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LifeOsTodo {
    /// Row id.
    pub id: String,
    /// Title.
    pub title: String,
    /// List key (`inbox` … `someday`).
    pub status: Option<String>,
    /// Due day (`YYYY-MM-DD`).
    pub due: Option<String>,
    /// The time it shows: its time block today, else its due time (an ISO date-time).
    pub at: Option<String>,
    /// Due before today.
    pub late: bool,
    /// Days past due (0 unless late).
    pub days_late: u32,
    /// In today's Top 3.
    pub top3: bool,
    /// Name of its list (`Lists` tab).
    pub list_name: Option<String>,
    /// Repeats.
    pub repeats: bool,
}

/// Completed tasks of one area.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AreaCount {
    /// Area name ("No area" without one).
    pub area: String,
    /// Tasks completed.
    pub done: u32,
}

/// A select / status option as the screens show it.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OptionRef {
    /// Option id.
    pub id: String,
    /// Name.
    pub name: String,
    /// Colour.
    pub color: String,
}

/// A task named by a list.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskRef {
    /// Row id.
    pub id: String,
    /// Title.
    pub title: String,
}

/// One list (`lifeos_lists`), in the lists database's order.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LifeOsList {
    /// Row id.
    pub id: String,
    /// Name.
    pub name: String,
    /// Row icon.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<Icon>,
    /// Status (`Active`, `On hold` …).
    pub status: Option<OptionRef>,
    /// Outcome.
    pub outcome: String,
    /// Deadline (`YYYY-MM-DD`).
    pub deadline: Option<String>,
    /// Area name.
    pub area_name: Option<String>,
    /// Its tasks that are done.
    pub done: u32,
    /// Its tasks.
    pub total: u32,
    /// Its first task in Next or Scheduled.
    pub next: Option<TaskRef>,
}

/// `habits_view` result.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HabitsView {
    /// The habits database.
    pub habits_database_id: Option<String>,
    /// The check-in log database.
    pub log_database_id: Option<String>,
    /// Active habits due today.
    pub due: u32,
    /// How many of them are done (partly done is not done).
    pub done: u32,
    /// This week's check-ins (Monday to today) ÷ what could be expected by now, 0–1. Each habit counts from the day
    /// it started, up to its own target; what can still be done, today or later this week, is not missed yet.
    /// `null` while nothing could have been missed.
    pub week: Option<f64>,
    /// How strict streaks are (the setup answer): `strict`, `never_miss_twice` or `skip_days`.
    pub grace: String,
    /// Check-ins this month.
    pub month_checkins: u32,
    /// Completion (%) of the last 12 calendar weeks, this one included, oldest first, counted as `week` is; weeks
    /// that expected nothing are left out (empty when `heatDays` is 0).
    pub weekly: Vec<WeekPct>,
    /// Active habits, in the habits database's order.
    pub habits: Vec<HabitView>,
}

/// One week of the consistency chart.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WeekPct {
    /// Its Monday (`YYYY-MM-DD`).
    pub week: String,
    /// Completion, 0–100 (one decimal).
    pub pct: f64,
}

/// One habit of `habits_view`.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HabitView {
    /// Row id.
    pub id: String,
    /// Name.
    pub name: String,
    /// Row icon.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<Icon>,
    /// Type key (`yes_no`, `count`, `duration`, `quantity`, `avoid`).
    #[serde(rename = "type")]
    pub kind: String,
    /// Schedule key (`daily`, `x_per_week`, `weekdays`, `every_n_days`).
    pub schedule: String,
    /// Target per week (`x_per_week`).
    pub per_week: u32,
    /// Interval in days (`every_n_days`).
    pub every_n: Option<u32>,
    /// Time of day key (`morning`, `afternoon`, `evening`, `anytime`).
    pub time: String,
    /// Daily target (amount habits).
    pub target: Option<f64>,
    /// Unit of the target.
    pub unit: String,
    /// Cue.
    pub cue: String,
    /// Due today: scheduled, not skipped, and for a weekly target checked in today or not met yet this week.
    pub due: bool,
    /// Days checked in this week (Monday to today), fully or in part.
    pub week_done: u32,
    /// Today's check-in.
    pub today: Option<HabitEntry>,
    /// Current streak (scheduled days, or weeks for weekly targets).
    pub streak: u32,
    /// Best streak.
    pub best: u32,
    /// Completion over the last 30 days, 0–1.
    pub rate30: f64,
    /// The last `heatDays` days, oldest first, ending today: 0 not scheduled · 1 missed (or not checked in yet) ·
    /// 2 skipped · 3 frozen · 4 partly done · 5 done · 6 before the habit started.
    pub heat: Vec<u8>,
}

/// A check-in.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HabitEntry {
    /// Log row id.
    pub row_id: String,
    /// Status key (`done`, `partial`, `skipped`, `missed`, `frozen`).
    pub status: String,
    /// Amount.
    pub value: Option<f64>,
}

// ───────────────────────────────────────────────────────────────────────────── cache

#[derive(Clone)]
enum View {
    Today(LifeOsToday),
    Lists(Vec<LifeOsList>),
    Habits(HabitsView),
}

struct Entry {
    session: Weak<Session>,
    key: String,
    view: View,
}

/// View cache: in memory only, tied to the unlocked session (one entry per instance and view kind).
static VIEWS: LazyLock<Mutex<Vec<Entry>>> = LazyLock::new(|| Mutex::new(Vec::new()));
const MAX_VIEWS: usize = 32;

fn cached(s: &Arc<Session>, key: &str) -> Option<View> {
    let w = Arc::downgrade(s);
    VIEWS
        .lock()
        .iter()
        .find(|e| e.key == key && Weak::ptr_eq(&e.session, &w))
        .map(|e| e.view.clone())
}

/// Drops every cached view (lock hygiene: called with the other lifeapps caches on lock).
pub(crate) fn drop_cache() {
    VIEWS.lock().clear();
}

/// Cached views of one session.
pub(crate) fn cached_for(s: &Weak<Session>) -> usize {
    VIEWS
        .lock()
        .iter()
        .filter(|e| Weak::ptr_eq(&e.session, s))
        .count()
}

fn remember(s: &Arc<Session>, slot: &str, key: String, view: View) {
    let w = Arc::downgrade(s);
    let mut g = VIEWS.lock();
    g.retain(|e| {
        e.session.strong_count() > 0 && !(e.key.starts_with(slot) && Weak::ptr_eq(&e.session, &w))
    });
    if g.len() >= MAX_VIEWS {
        g.remove(0);
    }
    g.push(Entry {
        session: w,
        key,
        view,
    });
}

// ───────────────────────────────────────────────────────────────────────────── helpers

/// The role name when the database maps it, else the manifest key (installs from before roles existed).
fn pick<'a>(d: &DbData, role: &'a str, key: &'a str) -> &'a str {
    if d.roles.contains_key(role) {
        role
    } else {
        key
    }
}

/// Option id → manifest key among `keys`: an app-made option's id IS its key, so a renamed option still matches;
/// the normalised name covers options made by hand (and browser-preview data).
fn key_map(
    opts: &HashMap<String, SelectOption>,
    keys: &[&'static str],
) -> HashMap<String, &'static str> {
    opts.values()
        .filter_map(|o| {
            keys.iter()
                .copied()
                .find(|k| *k == o.id)
                .or_else(|| {
                    let n = metrics::norm(&o.name);
                    keys.iter().copied().find(|k| *k == n)
                })
                .map(|k| (o.id.clone(), k))
        })
        .collect()
}

fn opt_key(
    d: &DbData,
    r: &RowData,
    prop: &str,
    keys: &HashMap<String, &'static str>,
) -> Option<&'static str> {
    d.opt_id(r, prop).and_then(|id| keys.get(id).copied())
}

/// A timed value as an instant: RFC 3339, or a local date-time read in its own zone (else `tz`).
fn instant(v: &DateValue, tz: Tz) -> Option<DateTime<Tz>> {
    if let Ok(t) = DateTime::parse_from_rfc3339(&v.start) {
        return Some(t.with_timezone(&tz));
    }
    let naive = NaiveDateTime::parse_from_str(&v.start, "%Y-%m-%dT%H:%M:%S")
        .or_else(|_| NaiveDateTime::parse_from_str(&v.start, "%Y-%m-%dT%H:%M"))
        .ok()?;
    let own: Tz = v.tz.as_deref().and_then(|z| z.parse().ok()).unwrap_or(tz);
    Some(
        own.from_local_datetime(&naive)
            .earliest()?
            .with_timezone(&tz),
    )
}

/// The day a date value falls on in the Settings time zone `tz`: a timed value (`2026-12-01T07:00:00Z`) is the
/// local day of that instant (11 PM on Nov 30 in Los Angeles), an all-day value its own date (as reminders read it).
pub(crate) fn day_in(v: &DateValue, tz: Tz) -> Option<NaiveDate> {
    if v.start.len() > 10
        && let Some(t) = instant(v, tz)
    {
        return Some(t.date_naive());
    }
    NaiveDate::parse_from_str(v.start.get(..10)?, "%Y-%m-%d").ok()
}

fn ms_of(v: &DateValue, tz: Tz) -> Option<i64> {
    instant(v, tz).map(|t| t.timestamp_millis())
}

/// Name of every row of a database by id (`name` is a role or key).
fn names(d: Option<&DbData>, role: &str, key: &str) -> HashMap<String, String> {
    d.map(|d| {
        let p = pick(d, role, key);
        d.rows
            .iter()
            .map(|r| (r.id.clone(), d.text(r, p)))
            .collect()
    })
    .unwrap_or_default()
}

fn monday_of(d: NaiveDate) -> NaiveDate {
    d - Duration::days(i64::from(d.weekday().num_days_from_monday()))
}

fn utc_day(ms: i64) -> NaiveDate {
    DateTime::from_timestamp_millis(ms).map_or(NaiveDate::MIN, |t| t.date_naive())
}

// ───────────────────────────────────────────────────────────────────────────── Tasks

fn tasks_today(d: &MetricData, today: NaiveDate) -> LifeOsToday {
    let tz = d.tz;
    let mut out = LifeOsToday::default();
    let Some(t) = d.dbs.get("tasks") else {
        return out;
    };
    out.tasks_database_id = Some(t.id.clone());
    let status = pick(t, "task.status", "status");
    let (due_p, sched_p, top_p) = (
        pick(t, "task.due", "due"),
        pick(t, "task.scheduled", "scheduled"),
        pick(t, "task.top3", "top3"),
    );
    let (title_p, project_p, area_p) = (
        pick(t, "task.title", "title"),
        pick(t, "task.project", "project"),
        pick(t, "task.area", "area"),
    );
    let (completed_p, recur_p) = (
        pick(t, "task.completed", "completed"),
        pick(t, "task.recurrence", "recurrence"),
    );
    let keys = key_map(&t.options_by_id(status), TASK_STATUSES);
    let lists = names(d.dbs.get("projects"), "project.name", "name");
    let areas = names(d.dbs.get("areas"), "area.name", "name");
    let week_from = today - Duration::days(6);
    let mut by_area: BTreeMap<String, u32> = BTreeMap::new();
    // (rank, at ms, due, todo)
    let mut picked: Vec<(u8, i64, String, LifeOsTodo)> = Vec::new();
    for r in &t.rows {
        let st = opt_key(t, r, status, &keys);
        *out.by_status
            .entry(st.unwrap_or("none").to_owned())
            .or_default() += 1;
        if st == Some("done") {
            if t.date(r, completed_p).is_some_and(|c| c >= week_from) {
                let area = t
                    .rel_ids(r, area_p)
                    .first()
                    .and_then(|a| areas.get(a))
                    .filter(|n| !n.is_empty())
                    .cloned()
                    .unwrap_or_else(|| "No area".to_owned());
                *by_area.entry(area).or_default() += 1;
            }
            continue;
        }
        out.open += 1;
        let due = t.date_value(r, due_p);
        let due_day = due.and_then(|v| day_in(v, tz));
        let sched = t.date_value(r, sched_p);
        let sched_day = sched.and_then(|v| day_in(v, tz));
        let late = due_day.is_some_and(|x| x < today);
        if late {
            out.overdue += 1;
        } else if for_today(false, due_day, sched_day, today) {
            out.due_today += 1;
        }
        if st == Some("inbox") {
            out.inbox += 1;
        }
        let top3 = t.check(r, top_p);
        let sched_today = sched_day == Some(today);
        if !for_today(top3, due_day, sched_day, today) {
            continue;
        }
        let at = match (sched, due) {
            (Some(s), _) if s.time && sched_today => Some(s),
            (_, Some(v)) if v.time => Some(v),
            _ => None,
        };
        let at_ms = at.and_then(|v| ms_of(v, tz)).unwrap_or(i64::MAX);
        let at = at.map(|v| v.start.clone());
        let rank = if top3 {
            0
        } else if late {
            1
        } else {
            2
        };
        let days_late = due_day
            .filter(|_| late)
            .map_or(0, |x| u32::try_from((today - x).num_days()).unwrap_or(0));
        let due_s = due_day.map(|x| x.format("%Y-%m-%d").to_string());
        picked.push((
            rank,
            at_ms,
            due_s.clone().unwrap_or_else(|| "9999".to_owned()),
            LifeOsTodo {
                id: r.id.clone(),
                title: t.text(r, title_p),
                status: st.map(str::to_owned),
                due: due_s,
                at,
                late,
                days_late,
                top3,
                list_name: t
                    .rel_ids(r, project_p)
                    .first()
                    .and_then(|p| lists.get(p))
                    .filter(|n| !n.is_empty())
                    .cloned(),
                repeats: t.has(r, recur_p),
            },
        ));
    }
    picked.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.cmp(&b.1)).then(a.2.cmp(&b.2)));
    out.todos_total = u32::try_from(picked.len()).unwrap_or(u32::MAX);
    out.todos = picked
        .into_iter()
        .take(MAX_TODOS)
        .map(|(_, _, _, x)| x)
        .collect();
    let mut areas: Vec<AreaCount> = by_area
        .into_iter()
        .map(|(area, done)| AreaCount { area, done })
        .collect();
    areas.sort_by(|a, b| b.done.cmp(&a.done).then_with(|| a.area.cmp(&b.area)));
    out.done_by_area = areas;
    out.daily_note_id = d.dbs.get("daily").and_then(|n| {
        let p = pick(n, "daily.date", "date");
        n.rows
            .iter()
            .find(|r| n.date(r, p) == Some(today))
            .map(|r| r.id.clone())
    });
    out
}

fn lists(d: &MetricData) -> Vec<LifeOsList> {
    let Some(p) = d.dbs.get("projects") else {
        return Vec::new();
    };
    // One pass over the tasks: per list, (done, total, first Next / Scheduled task).
    let mut per: HashMap<&str, (u32, u32, Option<TaskRef>)> = HashMap::new();
    if let Some(t) = d.dbs.get("tasks") {
        let status = pick(t, "task.status", "status");
        let (title_p, project_p) = (
            pick(t, "task.title", "title"),
            pick(t, "task.project", "project"),
        );
        let keys = key_map(&t.options_by_id(status), TASK_STATUSES);
        for r in &t.rows {
            let lists = t.rel_ids(r, project_p);
            if lists.is_empty() {
                continue;
            }
            let st = opt_key(t, r, status, &keys);
            for l in lists {
                let e = per.entry(l.as_str()).or_default();
                e.1 += 1;
                if st == Some("done") {
                    e.0 += 1;
                } else if e.2.is_none() && matches!(st, Some("next" | "scheduled")) {
                    e.2 = Some(TaskRef {
                        id: r.id.clone(),
                        title: t.text(r, title_p),
                    });
                }
            }
        }
    }
    let areas = names(d.dbs.get("areas"), "area.name", "name");
    let status_p = pick(p, "project.status", "status");
    let opts = p.options_by_id(status_p);
    let (name_p, outcome_p, deadline_p, area_p) = (
        pick(p, "project.name", "name"),
        pick(p, "project.outcome", "outcome"),
        pick(p, "project.deadline", "deadline"),
        pick(p, "project.area", "area"),
    );
    p.rows
        .iter()
        .map(|r| {
            let (done, total, next) = per.remove(r.id.as_str()).unwrap_or_default();
            LifeOsList {
                id: r.id.clone(),
                name: p.text(r, name_p),
                icon: r.payload.icon.clone(),
                status: p
                    .opt_id(r, status_p)
                    .and_then(|id| opts.get(id))
                    .map(|o| OptionRef {
                        id: o.id.clone(),
                        name: o.name.clone(),
                        color: serde_json::to_value(o.color)
                            .ok()
                            .and_then(|v| v.as_str().map(str::to_owned))
                            .unwrap_or_else(|| "gray".to_owned()),
                    }),
                outcome: p.text(r, outcome_p),
                deadline: p
                    .date_value(r, deadline_p)
                    .and_then(|v| day_in(v, d.tz))
                    .map(|x| x.format("%Y-%m-%d").to_string()),
                area_name: p
                    .rel_ids(r, area_p)
                    .first()
                    .and_then(|a| areas.get(a))
                    .filter(|n| !n.is_empty())
                    .cloned(),
                done,
                total,
                next,
            }
        })
        .collect()
}

// ───────────────────────────────────────────────────────────────────────────── Habits

/// A task belongs to today when it is in the Top 3, due by today or planned for today or before (a time block that
/// passed without the task being done is still to do). Tasks' Today list filters by the same rule.
fn for_today(
    top3: bool,
    due: Option<NaiveDate>,
    sched: Option<NaiveDate>,
    today: NaiveDate,
) -> bool {
    top3 || due.is_some_and(|x| x <= today) || sched.is_some_and(|x| x <= today)
}

/// Rank of a log status when a day holds several check-ins (the best one counts).
fn rank(status: &str) -> u8 {
    match status {
        "done" => 5,
        "partial" => 4,
        "frozen" => 3,
        "skipped" => 2,
        _ => 1,
    }
}

struct HabitDef<'a> {
    row: &'a RowData,
    schedule_key: &'static str,
    schedule: Schedule,
    started: NaiveDate,
    per_week: u32,
}

impl HabitDef<'_> {
    /// Whether the schedule expects a check-in on `d` (weekly targets: every day is a candidate).
    fn expected(&self, d: NaiveDate) -> bool {
        d >= self.started && habits::is_due(&self.schedule, d)
    }
}

fn habits_view(d: &MetricData, today: NaiveDate, heat_days: u32) -> HabitsView {
    let mut out = HabitsView::default();
    let (Some(h), log) = (d.dbs.get("habits"), d.dbs.get("log")) else {
        return out;
    };
    out.habits_database_id = Some(h.id.clone());
    out.log_database_id = log.map(|l| l.id.clone());
    let logs = metrics::habit_logs(d);
    // Status keys and amounts of the log, by habit and day (the best check-in of a day).
    let (status_keys, value_p) = match log {
        Some(l) => (
            key_map(
                &l.options_by_id(pick(l, "log.status", "status")),
                LOG_STATUSES,
            ),
            pick(l, "log.value", "value"),
        ),
        None => (HashMap::new(), "value"),
    };
    let status_p = log.map_or("status", |l| pick(l, "log.status", "status"));
    let month = (today.year(), today.month());
    let mut by_day: HashMap<&str, HashMap<NaiveDate, (&'static str, &RowData)>> = HashMap::new();
    for (hid, entries) in &logs {
        let days = by_day.entry(hid).or_default();
        for (date, _, row) in entries {
            // Without a status a check-in counts as done (as the streak columns count it).
            let st = log
                .and_then(|l| opt_key(l, row, status_p, &status_keys))
                .unwrap_or("done");
            if matches!(st, "done" | "partial") && (date.year(), date.month()) == month {
                out.month_checkins += 1;
            }
            let e = days.entry(*date).or_insert((st, row));
            if rank(st) > rank(e.0) {
                *e = (st, row);
            }
        }
    }
    let (type_p, sched_p, time_p) = (
        pick(h, "habit.type", "type"),
        pick(h, "habit.schedule", "schedule"),
        pick(h, "habit.time", "time_of_day"),
    );
    let types = key_map(&h.options_by_id(type_p), HABIT_TYPES);
    let scheds = key_map(&h.options_by_id(sched_p), HABIT_SCHEDULES);
    let times = key_map(&h.options_by_id(time_p), HABIT_TIMES);
    let (active_p, per_week_p, every_p) = (
        pick(h, "habit.active", "active"),
        pick(h, "habit.per_week", "per_week"),
        pick(h, "habit.every_n", "every_n"),
    );
    let empty = HashMap::new();
    let no_log: Vec<metrics::HabitLogEntry<'_>> = Vec::new();
    let log_of = |id: &str| logs.get(id).unwrap_or(&no_log).as_slice();
    let defs: Vec<HabitDef<'_>> = h
        .rows
        .iter()
        .filter(|r| h.check(r, active_p))
        .map(|r| HabitDef {
            row: r,
            schedule_key: opt_key(h, r, sched_p, &scheds).unwrap_or("daily"),
            schedule: metrics::habit_schedule(h, r, today),
            // Its start date (moved back to its first check-in when the log goes back further), else the day
            // it was made.
            started: metrics::habit_started(h, r, log_of(&r.id)).unwrap_or_else(|| {
                log_of(&r.id)
                    .iter()
                    .map(|(d, _, _)| *d)
                    .fold(utc_day(r.created_at), NaiveDate::min)
            }),
            per_week: h.num(r, per_week_p).map_or(3, |n| n.clamp(1.0, 7.0) as u32),
        })
        .collect();
    let days_of = |id: &str| by_day.get(id).unwrap_or(&empty);
    let checked = |id: &str, d: NaiveDate| {
        days_of(id).get(&d).map_or(0.0, |(st, _)| match *st {
            "done" => 1.0,
            "partial" => 0.5,
            _ => 0.0,
        })
    };
    let grace = metrics::grace_key(d);
    out.grace = grace.to_owned();
    let rests = |id: &str, d: NaiveDate| {
        days_of(id)
            .get(&d)
            .is_some_and(|(st, _)| matches!(*st, "skipped" | "frozen"))
    };
    let monday = monday_of(today);
    // Days checked in from Monday to `d`.
    let week_done = |id: &str| {
        let n = (0..7)
            .map(|i| monday + Duration::days(i))
            .filter(|x| *x <= today && checked(id, *x) > 0.0)
            .count();
        u32::try_from(n).unwrap_or(0)
    };
    let due_today = |def: &HabitDef<'_>| {
        let id = &def.row.id;
        if !def.expected(today) || rests(id, today) {
            return false;
        }
        def.schedule_key != "x_per_week" || checked(id, today) > 0.0 || week_done(id) < def.per_week
    };
    for def in defs.iter().filter(|x| due_today(x)) {
        out.due += 1;
        if checked(&def.row.id, today) >= 1.0 {
            out.done += 1;
        }
    }
    // (done, expected) of one habit in the week that starts on `mon`, up to today. What can still be done (the rest
    // of today, a weekly target with days left) is not expected yet, so it is never counted as missed.
    let week_of = |def: &HabitDef<'_>, mon: NaiveDate| -> (f64, f64) {
        let id = &def.row.id;
        let from = mon.max(def.started);
        let sunday = mon + Duration::days(6);
        let to = sunday.min(today);
        if from > to {
            return (0.0, 0.0);
        }
        let days = || (0..=(to - from).num_days()).map(|i| from + Duration::days(i));
        if def.schedule_key == "x_per_week" {
            let open = (sunday - from).num_days() + 1;
            let target = f64::from(def.per_week).min(open as f64);
            let got = days().map(|x| checked(id, x)).sum::<f64>().min(target);
            let next = if checked(id, today) > 0.0 || rests(id, today) {
                today + Duration::days(1)
            } else {
                today
            };
            let left = ((sunday - next).num_days() + 1).max(0) as f64;
            return (got, got + (target - got - left).max(0.0));
        }
        let (mut got, mut expected) = (0.0, 0.0);
        for x in days().filter(|x| def.expected(*x)) {
            let c = checked(id, x);
            got += c;
            expected += if x == today {
                c
            } else if grace == "skip_days" && rests(id, x) {
                0.0
            } else {
                1.0
            };
        }
        (got, expected)
    };
    let share = |mon: NaiveDate| {
        let (got, expected) = defs.iter().fold((0.0, 0.0), |(g, e), def| {
            let (a, b) = week_of(def, mon);
            (g + a, e + b)
        });
        (expected > 0.0).then(|| got / expected)
    };
    out.week = share(monday);
    if heat_days > 0 {
        out.weekly = (0..WEEKS)
            .rev()
            .map(|w| monday - Duration::days(w * 7))
            .filter_map(|mon| {
                share(mon).map(|p| WeekPct {
                    week: mon.format("%Y-%m-%d").to_string(),
                    pct: (p * 1000.0).round() / 10.0,
                })
            })
            .collect();
    }
    let (name_p, target_p, unit_p, cue_p) = (
        pick(h, "habit.name", "name"),
        pick(h, "habit.target", "target"),
        pick(h, "habit.unit", "unit"),
        pick(h, "habit.cue", "cue"),
    );
    for def in &defs {
        let r = def.row;
        // Streaks as of the request's day, like everything else in this payload.
        let cols = metrics::habit_column_at(d, h, r, log_of(&r.id), today);
        let days = days_of(&r.id);
        let weekly = def.schedule_key == "x_per_week";
        // Weekly targets: check-ins per week (Monday), so an unchecked day counts as missed only in a finished
        // week that fell short of the target.
        let mut per_week: HashMap<NaiveDate, u32> = HashMap::new();
        if weekly {
            for (x, (st, _)) in days {
                if matches!(*st, "done" | "partial") {
                    *per_week.entry(monday_of(*x)).or_default() += 1;
                }
            }
        }
        let heat = (0..i64::from(heat_days))
            .rev()
            .map(|i| {
                let x = today - Duration::days(i);
                match days.get(&x) {
                    Some((st, _)) => match *st {
                        "done" => 5,
                        "partial" => 4,
                        "frozen" => 3,
                        "skipped" => 2,
                        _ => 1,
                    },
                    // Days before the habit started are their own state ("Before you started"), not "not scheduled".
                    None if x < def.started => 6,
                    None if !def.expected(x) => 0,
                    None if weekly => {
                        let m = monday_of(x);
                        let over = m + Duration::days(6) < today;
                        u8::from(over && per_week.get(&m).copied().unwrap_or(0) < def.per_week)
                    }
                    None => 1,
                }
            })
            .collect();
        out.habits.push(HabitView {
            id: r.id.clone(),
            name: h.text(r, name_p),
            icon: r.payload.icon.clone(),
            kind: opt_key(h, r, type_p, &types).unwrap_or("yes_no").to_owned(),
            schedule: def.schedule_key.to_owned(),
            per_week: def.per_week,
            every_n: h
                .num(r, every_p)
                .filter(|n| *n >= 1.0)
                .map(|n| n.min(365.0) as u32),
            time: opt_key(h, r, time_p, &times)
                .unwrap_or("anytime")
                .to_owned(),
            target: h.num(r, target_p),
            unit: h.text(r, unit_p),
            cue: h.text(r, cue_p),
            due: due_today(def),
            week_done: week_done(&r.id),
            today: days.get(&today).map(|(st, row)| HabitEntry {
                row_id: row.id.clone(),
                status: (*st).to_owned(),
                value: log.and_then(|l| l.num(row, value_p)),
            }),
            streak: cols.current,
            best: cols.best,
            rate30: (cols.rate_30d * 1000.0).round() / 1000.0,
            heat,
        });
    }
    out
}

// ───────────────────────────────────────────────────────────────────────────── Store API

/// The session, the instance's metric data and its cache signature.
type ViewData = (Arc<Session>, Arc<MetricData>, String);

impl Store {
    /// Loads the instance of `app` and its metric data (`None` for a detached instance: it has no app screens).
    fn view_data(&self, instance_id: &str, app: &str) -> Result<Option<ViewData>> {
        let s = self.session()?;
        let inst = self.instance(&s, instance_id)?;
        if inst.app_id != app {
            return Err(StoreError::invalid_field(
                "instanceId",
                format!("not a {app} instance"),
            ));
        }
        if inst.payload.detached {
            return Ok(None);
        }
        let m = manifest_of(&inst.app_id)?;
        let (data, sig) = self.metric_data(&s, &inst, m)?;
        Ok(Some((s, data, sig)))
    }

    /// `lifeos_today({ instanceId, today })`: the Tasks counts, Home's to-do list and the Review figures.
    pub fn lifeos_today(&self, instance_id: &str, today: NaiveDate) -> Result<LifeOsToday> {
        let Some((s, data, sig)) = self.view_data(instance_id, "life-os")? else {
            return Ok(LifeOsToday::default());
        };
        let slot = format!("today:{instance_id}|");
        let key = format!("{slot}{today}|{sig}");
        if let Some(View::Today(v)) = cached(&s, &key) {
            return Ok(v);
        }
        let v = tasks_today(&data, today);
        remember(&s, &slot, key, View::Today(v.clone()));
        Ok(v)
    }

    /// `lifeos_lists({ instanceId })`: one summary per list with its progress and next task.
    pub fn lifeos_lists(&self, instance_id: &str) -> Result<Vec<LifeOsList>> {
        let Some((s, data, sig)) = self.view_data(instance_id, "life-os")? else {
            return Ok(Vec::new());
        };
        let slot = format!("lists:{instance_id}|");
        let key = format!("{slot}{sig}");
        if let Some(View::Lists(v)) = cached(&s, &key) {
            return Ok(v);
        }
        let v = lists(&data);
        remember(&s, &slot, key, View::Lists(v.clone()));
        Ok(v)
    }

    /// `habits_view({ instanceId, today, heatDays })`: today's check-ins, streaks and a `heatDays` heatmap per
    /// habit (Home asks for 0 days).
    pub fn habits_view(
        &self,
        instance_id: &str,
        today: NaiveDate,
        heat_days: u32,
    ) -> Result<HabitsView> {
        let heat_days = heat_days.min(MAX_HEAT_DAYS);
        let Some((s, data, sig)) = self.view_data(instance_id, "habits")? else {
            return Ok(HabitsView::default());
        };
        let slot = format!("habits:{instance_id}:{heat_days}|");
        let key = format!("{slot}{today}|{sig}");
        if let Some(View::Habits(v)) = cached(&s, &key) {
            return Ok(v);
        }
        let v = habits_view(&data, today, heat_days);
        remember(&s, &slot, key, View::Habits(v.clone()));
        Ok(v)
    }
}
