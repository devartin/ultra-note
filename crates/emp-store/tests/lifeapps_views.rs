//! The Tasks and Habits read models (`lifeos_today`, `lifeos_lists`, `habits_view`) and the metric-data cache:
//! counts and to-dos computed in Rust, list progress from one pass over the tasks, habit streaks from the same
//! implementation that writes the habit's streak columns, results that follow every write, and payloads that do not
//! grow with the habit log.

mod common;

use std::collections::BTreeMap;

use common::env;
use emp_store::NoProgress;
use emp_store::dbmodel::{CellValue, DateValue, RowCreate, RowUpdate};
use emp_store::lifeapps::answers::Mode;
use emp_store::repo::lifeapps::LifeappInstall;
use serde_json::{Map, Value, json};

fn obj(v: Value) -> Map<String, Value> {
    v.as_object().cloned().unwrap_or_default()
}

fn install(e: &common::Env, app: &str, answers: Value) -> String {
    e.store
        .lifeapp_install_in(
            &LifeappInstall {
                app_id: app.into(),
                answers: obj(answers),
                mode: Mode::Quick,
                disabled_keys: vec![],
                workspace_id: e.workspace(),
                sample_data: false,
            },
            None,
            &NoProgress,
        )
        .unwrap_or_else(|err| panic!("{app}: {err}"))
        .instance_id
}

fn day(s: &str) -> CellValue {
    CellValue::Date {
        v: Some(DateValue {
            start: s.into(),
            end: None,
            time: false,
            tz: None,
        }),
    }
}

fn at(s: &str) -> CellValue {
    CellValue::Date {
        v: Some(DateValue {
            start: s.into(),
            end: None,
            time: true,
            tz: None,
        }),
    }
}

fn today() -> chrono::NaiveDate {
    chrono::DateTime::from_timestamp_millis(common::T0)
        .unwrap()
        .date_naive()
}

fn ymd(d: chrono::NaiveDate) -> String {
    d.format("%Y-%m-%d").to_string()
}

fn create(e: &common::Env, db: &str, values: Vec<(String, CellValue)>) -> String {
    e.store
        .db_row_create(RowCreate {
            database_id: db.into(),
            values: Some(values.into_iter().collect()),
            ..RowCreate::default()
        })
        .unwrap()
        .id
}

fn status(id: &str) -> CellValue {
    CellValue::Status { v: Some(id.into()) }
}

#[test]
fn tasks_today_counts_todos_and_review() {
    let e = env(false);
    let inst = install(&e, "life-os", json!({}));
    let k = e.store.lifeapp_key_map(&inst).unwrap();
    let p = |key: &str| k[&format!("tasks.prop:{key}")].clone();
    let t = today();
    let tasks = k["tasks"].clone();
    // A list in an area, so to-dos and the review know their names.
    let area = create(
        &e,
        &k["areas"],
        vec![(k["areas.prop:name"].clone(), CellValue::text("Health"))],
    );
    let list = create(
        &e,
        &k["projects"],
        vec![
            (
                k["projects.prop:name"].clone(),
                CellValue::text("Run a 10k"),
            ),
            (
                k["projects.prop:area"].clone(),
                CellValue::Relation {
                    v: vec![area.clone()],
                },
            ),
        ],
    );
    let late = create(
        &e,
        &tasks,
        vec![
            (p("title"), CellValue::text("Pay the rent")),
            (p("status"), status("next")),
            (p("due"), day(&ymd(t - chrono::Duration::days(2)))),
        ],
    );
    let due = create(
        &e,
        &tasks,
        vec![
            (p("title"), CellValue::text("Call the bank")),
            (p("status"), status("inbox")),
            (p("due"), at(&format!("{}T15:00:00Z", ymd(t)))),
            (
                p("project"),
                CellValue::Relation {
                    v: vec![list.clone()],
                },
            ),
        ],
    );
    let star = create(
        &e,
        &tasks,
        vec![
            (p("title"), CellValue::text("Write the plan")),
            (p("status"), status("someday")),
            (p("top3"), CellValue::Check { v: true }),
        ],
    );
    create(
        &e,
        &tasks,
        vec![
            (p("title"), CellValue::text("Later")),
            (p("status"), status("inbox")),
            (p("due"), day(&ymd(t + chrono::Duration::days(5)))),
        ],
    );
    let done = create(
        &e,
        &tasks,
        vec![
            (p("title"), CellValue::text("Easy run")),
            (p("status"), status("done")),
            (p("completed_at"), day(&ymd(t))),
            (
                p("area"),
                CellValue::Relation {
                    v: vec![area.clone()],
                },
            ),
            (
                p("project"),
                CellValue::Relation {
                    v: vec![list.clone()],
                },
            ),
        ],
    );
    let v = e.store.lifeos_today(&inst, t).unwrap();
    assert_eq!(v.tasks_database_id.as_deref(), Some(tasks.as_str()));
    assert_eq!((v.open, v.due_today, v.overdue, v.inbox), (4, 1, 1, 2));
    assert_eq!(v.by_status.get("done"), Some(&1));
    assert_eq!(v.by_status.get("inbox"), Some(&2));
    // Top 3 first, then overdue, then due today; the task due next week is not a to-do.
    let ids: Vec<&str> = v.todos.iter().map(|x| x.id.as_str()).collect();
    assert_eq!(ids, vec![star.as_str(), late.as_str(), due.as_str()]);
    assert_eq!(v.todos_total, 3);
    assert!(v.todos[1].late && v.todos[1].days_late == 2);
    assert_eq!(v.todos[2].list_name.as_deref(), Some("Run a 10k"));
    assert_eq!(
        v.todos[2].at.as_deref(),
        Some(&*format!("{}T15:00:00Z", ymd(t)))
    );
    assert_eq!(v.done_by_area.len(), 1);
    assert_eq!(
        (v.done_by_area[0].area.as_str(), v.done_by_area[0].done),
        ("Health", 1)
    );
    assert_eq!(v.daily_note_id, None);

    // The view follows writes (the cache is keyed by the databases' revisions).
    e.store
        .db_rows_update(vec![RowUpdate {
            id: late.clone(),
            values: BTreeMap::from([(p("status"), Some(status("done")))]),
            base_rev: None,
        }])
        .unwrap();
    let v2 = e.store.lifeos_today(&inst, t).unwrap();
    assert_eq!((v2.open, v2.overdue), (3, 0));
    assert_eq!(v2.todos.len(), 2);
    // Repeated calls between writes are served from the cache and equal.
    assert_eq!(e.store.lifeos_today(&inst, t).unwrap(), v2);

    // Lists: progress and next task from one pass over the tasks.
    let lists = e.store.lifeos_lists(&inst).unwrap();
    let l = lists.iter().find(|x| x.id == list).unwrap();
    assert_eq!(l.name, "Run a 10k");
    assert_eq!(l.area_name.as_deref(), Some("Health"));
    assert_eq!((l.done, l.total), (1, 2));
    assert_eq!(l.next, None, "an Inbox task is not a next task");
    e.store
        .db_rows_update(vec![RowUpdate {
            id: due.clone(),
            values: BTreeMap::from([(p("status"), Some(status("next")))]),
            base_rev: None,
        }])
        .unwrap();
    let l = e
        .store
        .lifeos_lists(&inst)
        .unwrap()
        .into_iter()
        .find(|x| x.id == list)
        .unwrap();
    assert_eq!(l.next.map(|n| n.title), Some("Call the bank".to_owned()));
    let _ = done;

    // The review finds today's daily note.
    let note = create(
        &e,
        &k["daily"],
        vec![(k["daily.prop:date"].clone(), day(&ymd(t)))],
    );
    assert_eq!(
        e.store.lifeos_today(&inst, t).unwrap().daily_note_id,
        Some(note)
    );

    // Not a Tasks instance.
    let habits = install(&e, "habits", json!({}));
    assert!(e.store.lifeos_today(&habits, t).is_err());
}

fn check_in(
    e: &common::Env,
    k: &BTreeMap<String, String>,
    habit: &str,
    d: &str,
    st: &str,
) -> String {
    create(
        e,
        &k["log"],
        vec![
            (k["log.prop:date"].clone(), day(d)),
            (
                k["log.prop:habit"].clone(),
                CellValue::Relation {
                    v: vec![habit.to_owned()],
                },
            ),
            (
                k["log.prop:status"].clone(),
                CellValue::Select { v: Some(st.into()) },
            ),
        ],
    )
}

#[test]
fn habits_view_uses_the_streak_columns_definition_and_stays_small() {
    let e = env(false);
    let inst = install(
        &e,
        "habits",
        json!({"pick": [{"name": "Meditate", "type": "duration", "schedule": "daily", "target": 10, "unit": "min"}]}),
    );
    let k = e.store.lifeapp_key_map(&inst).unwrap();
    let t = today();
    let first = e.store.habits_view(&inst, t, 30).unwrap();
    let habit = first
        .habits
        .iter()
        .find(|h| h.name == "Meditate")
        .expect("the picked habit")
        .id
        .clone();
    // Started today (the install), so only today is expected: due, not done, streak 0.
    let h0 = first.habits.iter().find(|h| h.id == habit).unwrap();
    assert!(h0.due && h0.today.is_none());
    assert_eq!(h0.kind, "duration");
    assert_eq!(h0.target, Some(10.0));
    assert_eq!(h0.heat.len(), 30);
    assert_eq!(*h0.heat.last().unwrap(), 1, "today: not checked in yet");
    // An every-day habit started today: the days before it read "before you started", not "not scheduled".
    assert!(
        h0.heat[..29].iter().all(|c| *c == 6),
        "days before the start: {:?}",
        &h0.heat[..29]
    );
    // Weeks before the habit started are left out of the consistency chart (no 0% → 100% jump), and so is this one:
    // on its first day, not checked yet, nothing could have been missed.
    assert_eq!((first.weekly.len(), first.week), (0, None));

    // Backdate the start and check in three days in a row, today included.
    e.store
        .db_rows_update(vec![RowUpdate {
            id: habit.clone(),
            values: BTreeMap::from([(
                k["habits.prop:started"].clone(),
                Some(day(&ymd(t - chrono::Duration::days(10)))),
            )]),
            base_rev: None,
        }])
        .unwrap();
    for back in [2, 1, 0] {
        check_in(
            &e,
            &k,
            &habit,
            &ymd(t - chrono::Duration::days(back)),
            "done",
        );
    }
    let v = e.store.habits_view(&inst, t, 30).unwrap();
    let h = v.habits.iter().find(|h| h.id == habit).unwrap();
    assert_eq!((h.streak, h.best), (3, 3));
    assert_eq!(h.today.as_ref().map(|x| x.status.as_str()), Some("done"));
    assert_eq!(&h.heat[27..], &[5, 5, 5]);
    assert_eq!(h.heat[26], 1, "expected and missed");
    assert_eq!(h.heat[0], 6, "before the start");
    assert_eq!(
        h.heat[19], 1,
        "the start day (10 days ago), expected and missed"
    );
    assert_eq!(h.heat[18], 6, "the day before the start");
    assert!(v.done >= 1 && v.due >= v.done);
    assert!(v.month_checkins >= 1);
    // Asked for yesterday (a client whose midnight has not come yet), every figure is yesterday's, streaks too.
    let y = e
        .store
        .habits_view(&inst, t - chrono::Duration::days(1), 30)
        .unwrap();
    let hy = y.habits.iter().find(|h| h.id == habit).unwrap();
    assert_eq!((hy.streak, hy.best), (2, 2));
    assert_eq!(&hy.heat[28..], &[5, 5]);

    // The same numbers as the columns upkeep writes on the habit row.
    e.store.lifeapp_react(&[(k["log"].clone(), None)]).unwrap();
    let row = e.store.db_row_get(&habit).unwrap().row;
    let num = |key: &str| match row.values.get(&k[key]) {
        Some(CellValue::Computed { v }) => v.value.as_f64(),
        _ => None,
    };
    assert_eq!(num("habits.prop:current_streak"), Some(f64::from(h.streak)));
    assert_eq!(num("habits.prop:best_streak"), Some(f64::from(h.best)));
    assert_eq!(num("habits.prop:rate_30d"), Some(h.rate30));

    // Home's line asks for no heatmap; the payload does not grow with the log.
    let home = e.store.habits_view(&inst, t, 0).unwrap();
    assert!(home.habits.iter().all(|h| h.heat.is_empty()) && home.weekly.is_empty());
    let size = |v: &emp_store::lifeapps::views::HabitsView| serde_json::to_vec(v).unwrap().len();
    // Started long enough ago that the chart holds all of its 12 weeks.
    e.store
        .db_rows_update(vec![RowUpdate {
            id: habit.clone(),
            values: BTreeMap::from([(
                k["habits.prop:started"].clone(),
                Some(day(&ymd(t - chrono::Duration::days(120)))),
            )]),
            base_rev: None,
        }])
        .unwrap();
    let before = size(&e.store.habits_view(&inst, t, 144).unwrap());
    for back in 3..400 {
        check_in(
            &e,
            &k,
            &habit,
            &ymd(t - chrono::Duration::days(back)),
            "done",
        );
    }
    let after = e.store.habits_view(&inst, t, 144).unwrap();
    let h = after.habits.iter().find(|h| h.id == habit).unwrap();
    assert!(
        h.best >= 10,
        "older check-ins count once started moves back: {}",
        h.best
    );
    assert!(size(&after) <= before + 64, "{} → {}", before, size(&after));

    // Not a Habits instance.
    let tasks = install(&e, "life-os", json!({}));
    assert!(e.store.habits_view(&tasks, t, 10).is_err());
}

#[test]
fn metrics_follow_writes_through_the_cache() {
    let e = env(false);
    let inst = install(
        &e,
        "habits",
        json!({"pick": [{"name": "Walk", "type": "yes_no", "schedule": "daily"}]}),
    );
    let k = e.store.lifeapp_key_map(&inst).unwrap();
    let t = today();
    let m1 = e.store.lifeapp_metrics(&inst, &[]).unwrap();
    // Served again without a write: identical.
    assert_eq!(e.store.lifeapp_metrics(&inst, &[]).unwrap(), m1);
    let habit = e.store.habits_view(&inst, t, 0).unwrap().habits[0]
        .id
        .clone();
    check_in(&e, &k, &habit, &ymd(t), "done");
    let m2 = e.store.lifeapp_metrics(&inst, &[]).unwrap();
    assert_ne!(m1, m2, "a check-in changes the metrics");
    // Insights read the same cached data.
    e.store.lifeapp_insights(Some(&inst)).unwrap();
    e.store.lifeapp_insights(None).unwrap();
}

#[test]
fn upkeeps_own_streak_write_does_not_start_another_habits_pass() {
    let e = env(false);
    let inst = install(
        &e,
        "habits",
        json!({"pick": [{"name": "Stretch", "type": "yes_no", "schedule": "daily"}]}),
    );
    let k = e.store.lifeapp_key_map(&inst).unwrap();
    let t = today();
    let habits_db = k["habits"].clone();
    let habit = e.store.habits_view(&inst, t, 0).unwrap().habits[0]
        .id
        .clone();
    let passes = |e: &common::Env| e.store.lifeapp_habits_passes(&habits_db);
    // A check-in changes the log and (two-way relation) the habit row: one batch, one pass, which writes the
    // streak columns.
    check_in(&e, &k, &habit, &ymd(t), "done");
    let before = passes(&e);
    e.store
        .lifeapp_react(&[(k["log"].clone(), None), (habits_db.clone(), None)])
        .unwrap();
    assert_eq!(passes(&e), before + 1);
    let row = e.store.db_row_get(&habit).unwrap().row;
    assert!(matches!(
        row.values.get(&k["habits.prop:current_streak"]),
        Some(CellValue::Computed { .. })
    ));
    // The event of that write reaches upkeep next: no second pass.
    e.store
        .lifeapp_react(&[(habits_db.clone(), Some(vec![habit.clone()]))])
        .unwrap();
    assert_eq!(passes(&e), before + 1, "upkeep's own write started a pass");
    // A user edit of the habits database does start one.
    e.store
        .db_rows_update(vec![RowUpdate {
            id: habit.clone(),
            values: BTreeMap::from([(
                k["habits.prop:cue"].clone(),
                Some(CellValue::text("After coffee")),
            )]),
            base_rev: None,
        }])
        .unwrap();
    e.store
        .lifeapp_react(&[(habits_db.clone(), Some(vec![habit.clone()]))])
        .unwrap();
    assert_eq!(passes(&e), before + 2);
}

/// The local day of `local` (e.g. `23:00`) on `d` in `tz`, as the RFC 3339 instant the quick add stores.
fn instant_in(tz: chrono_tz::Tz, d: chrono::NaiveDate, h: u32) -> String {
    use chrono::TimeZone;
    tz.from_local_datetime(&d.and_hms_opt(h, 0, 0).unwrap())
        .earliest()
        .unwrap()
        .with_timezone(&chrono::Utc)
        .to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

#[test]
fn timed_due_dates_count_on_their_day_in_the_settings_time_zone() {
    let e = env(false);
    let inst = install(&e, "life-os", json!({}));
    let k = e.store.lifeapp_key_map(&inst).unwrap();
    let p = |key: &str| k[&format!("tasks.prop:{key}")].clone();
    let la = chrono_tz::America::Los_Angeles;
    let tokyo = chrono_tz::Asia::Tokyo;
    let t = today();
    // 11 PM in Los Angeles is the next day in UTC ("Pay rent today 11pm").
    let late_evening = create(
        &e,
        &k["tasks"],
        vec![
            (p("title"), CellValue::text("Pay rent")),
            (p("status"), status("next")),
            (p("due"), at(&instant_in(la, t, 23))),
        ],
    );
    e.store
        .settings_set_vault(&json!({ "timezone": "America/Los_Angeles" }))
        .unwrap();
    let v = e.store.lifeos_today(&inst, t).unwrap();
    assert_eq!((v.due_today, v.overdue), (1, 0), "{v:?}");
    let todo = v.todos.iter().find(|x| x.id == late_evening).unwrap();
    assert_eq!(todo.due.as_deref(), Some(ymd(t).as_str()));
    assert!(!todo.late);

    // 8 AM in Tokyo is the day before in UTC: due today there, not overdue.
    let morning = create(
        &e,
        &k["tasks"],
        vec![
            (p("title"), CellValue::text("Morning call")),
            (p("status"), status("inbox")),
            (p("due"), at(&instant_in(tokyo, t, 8))),
        ],
    );
    e.store
        .settings_set_vault(&json!({ "timezone": "Asia/Tokyo" }))
        .unwrap();
    let v = e.store.lifeos_today(&inst, t).unwrap();
    let todo = v.todos.iter().find(|x| x.id == morning).unwrap();
    assert!(!todo.late && todo.days_late == 0, "{todo:?}");
    assert_eq!(todo.due.as_deref(), Some(ymd(t).as_str()));
    // In Tokyo the Los Angeles evening is the day after: not due today.
    assert!(v.todos.iter().all(|x| x.id != late_evening));
    assert_eq!((v.due_today, v.overdue), (1, 0), "{v:?}");
}

#[test]
fn weekly_targets_mark_misses_only_in_weeks_that_fell_short() {
    use chrono::Datelike;
    let e = env(false);
    let inst = install(
        &e,
        "habits",
        json!({"pick": [{"name": "Gym", "type": "yes_no", "schedule": "x_per_week", "perWeek": 2}]}),
    );
    let k = e.store.lifeapp_key_map(&inst).unwrap();
    let t = today();
    let habit = e.store.habits_view(&inst, t, 0).unwrap().habits[0]
        .id
        .clone();
    let monday = t - chrono::Duration::days(i64::from(t.weekday().num_days_from_monday()));
    let (w1, w2) = (
        monday - chrono::Duration::days(14),
        monday - chrono::Duration::days(7),
    );
    e.store
        .db_rows_update(vec![RowUpdate {
            id: habit.clone(),
            values: BTreeMap::from([(k["habits.prop:started"].clone(), Some(day(&ymd(w1))))]),
            base_rev: None,
        }])
        .unwrap();
    // Two check-ins in the first week (target met), one in the second (short).
    for d in [
        w1,
        w1 + chrono::Duration::days(2),
        w2 + chrono::Duration::days(1),
    ] {
        check_in(&e, &k, &habit, &ymd(d), "done");
    }
    let days = (t - w1).num_days() + 1;
    let v = e
        .store
        .habits_view(&inst, t, u32::try_from(days).unwrap())
        .unwrap();
    let h = v.habits.iter().find(|h| h.id == habit).unwrap();
    assert_eq!(h.schedule, "x_per_week");
    let at = |d: chrono::NaiveDate| h.heat[usize::try_from((d - w1).num_days()).unwrap()];
    assert_eq!(at(w1), 5);
    assert_eq!(at(w1 + chrono::Duration::days(1)), 0, "target met: no miss");
    assert_eq!(at(w2), 1, "week fell short: a miss");
    assert_eq!(at(w2 + chrono::Duration::days(1)), 5);
    assert_eq!(at(t), 0, "this week is not over");
}

#[test]
fn a_user_edit_during_a_streak_write_still_starts_a_pass() {
    let e = env(false);
    let inst = install(
        &e,
        "habits",
        json!({"pick": [{"name": "Read", "type": "yes_no", "schedule": "daily"}]}),
    );
    let k = e.store.lifeapp_key_map(&inst).unwrap();
    let t = today();
    let habits_db = k["habits"].clone();
    let habit = e.store.habits_view(&inst, t, 0).unwrap().habits[0]
        .id
        .clone();
    check_in(&e, &k, &habit, &ymd(t), "done");
    e.store
        .lifeapp_react(&[(k["log"].clone(), None), (habits_db.clone(), None)])
        .unwrap();
    let passes = |e: &common::Env| e.store.lifeapp_habits_passes(&habits_db);
    let before = passes(&e);
    // A pass read the habits at this revision …
    let read_at = e.store.db_get_schema(&habits_db).unwrap().database.data_rev;
    // … the user changes the habit meanwhile …
    e.store
        .db_rows_update(vec![RowUpdate {
            id: habit.clone(),
            values: BTreeMap::from([(
                k["habits.prop:cue"].clone(),
                Some(CellValue::text("Before bed")),
            )]),
            base_rev: None,
        }])
        .unwrap();
    // … and the pass writes the streak it computed from the older data.
    let stale = CellValue::Computed {
        v: emp_store::dbmodel::ComputedValue {
            kind: emp_store::dbmodel::ComputedKind::Number,
            value: json!(42),
            display: "42".into(),
        },
    };
    let n = e
        .store
        .lifeapp_set_computed(
            &habits_db,
            vec![(
                habit.clone(),
                k["habits.prop:current_streak"].clone(),
                stale,
            )],
            Some(read_at),
        )
        .unwrap();
    assert_eq!(n, 1);
    // The batched events reach upkeep: the user's edit is not mistaken for upkeep's write.
    e.store
        .lifeapp_react(&[(habits_db.clone(), Some(vec![habit.clone()]))])
        .unwrap();
    assert_eq!(passes(&e), before + 1, "the user's edit was swallowed");
    let row = e.store.db_row_get(&habit).unwrap().row;
    assert!(matches!(
        row.values.get(&k["habits.prop:current_streak"]),
        Some(CellValue::Computed { v }) if v.value != json!(42)
    ));
}

#[test]
fn lifeapps_caches_are_dropped_on_demand_for_lock() {
    let e = env(false);
    let tasks = install(&e, "life-os", json!({}));
    let habits = install(&e, "habits", json!({}));
    let t = today();
    e.store.lifeos_today(&tasks, t).unwrap();
    e.store.lifeos_lists(&tasks).unwrap();
    e.store.habits_view(&habits, t, 30).unwrap();
    e.store.lifeapp_metrics(&habits, &[]).unwrap();
    assert!(e.store.lifeapps_cached_entries() >= 4);
    // What the app calls on lock: nothing decoded stays reachable from the process-wide caches.
    e.store.lifeapps_drop_cache();
    assert_eq!(e.store.lifeapps_cached_entries(), 0);
    // They refill on the next call.
    e.store.lifeos_today(&tasks, t).unwrap();
    assert!(e.store.lifeapps_cached_entries() >= 2);
}

/// Sets a habit's `Started` date.
fn start_on(e: &common::Env, k: &BTreeMap<String, String>, habit: &str, d: chrono::NaiveDate) {
    e.store
        .db_rows_update(vec![RowUpdate {
            id: habit.to_owned(),
            values: BTreeMap::from([(k["habits.prop:started"].clone(), Some(day(&ymd(d))))]),
            base_rev: None,
        }])
        .unwrap();
}

/// A Habits install with these habits, its key map, and each habit's id by name.
fn habits_with(
    e: &common::Env,
    pick: Value,
    grace: &str,
) -> (String, BTreeMap<String, String>, BTreeMap<String, String>) {
    let inst = install(e, "habits", json!({"pick": pick, "grace": grace}));
    let k = e.store.lifeapp_key_map(&inst).unwrap();
    let ids = e
        .store
        .habits_view(&inst, today(), 0)
        .unwrap()
        .habits
        .into_iter()
        .map(|h| (h.name, h.id))
        .collect();
    (inst, k, ids)
}

/// Monday of the week `today()` is in, plus `n` days.
fn weekday(n: i64) -> chrono::NaiveDate {
    use chrono::Datelike;
    let t = today();
    t - chrono::Duration::days(i64::from(t.weekday().num_days_from_monday()))
        + chrono::Duration::days(n)
}

#[test]
fn a_new_habit_is_not_blamed_for_the_days_before_it() {
    let e = env(false);
    let (inst, k, ids) = habits_with(
        &e,
        json!([
            {"name": "Read", "type": "yes_no", "schedule": "daily"},
            {"name": "Gym", "type": "yes_no", "schedule": "x_per_week", "perWeek": 3},
        ]),
        "never_miss_twice",
    );
    let thursday = weekday(3);
    for id in ids.values() {
        start_on(&e, &k, id, thursday);
    }
    // Nothing could have been missed yet, so there is no percentage to show.
    let v = e.store.habits_view(&inst, thursday, 7).unwrap();
    assert_eq!((v.due, v.done, v.week), (2, 0, None));
    for id in ids.values() {
        check_in(&e, &k, id, &ymd(thursday), "done");
    }
    let v = e.store.habits_view(&inst, thursday, 7).unwrap();
    assert_eq!((v.due, v.done, v.week), (2, 2, Some(1.0)));
    assert_eq!(v.weekly.last().map(|w| w.pct), Some(100.0));

    // The next morning, nothing checked yet: still no miss, in the week and in the 30-day rate.
    let v = e.store.habits_view(&inst, weekday(4), 7).unwrap();
    assert_eq!((v.done, v.week), (0, Some(1.0)));
    let read = v.habits.iter().find(|h| h.id == ids["Read"]).unwrap();
    assert!((read.rate30 - 1.0).abs() < 1e-9, "{}", read.rate30);
}

#[test]
fn a_weekly_habit_has_a_trend_of_its_own_and_never_hides_another_habits_misses() {
    let e = env(false);
    let (inst, k, ids) = habits_with(
        &e,
        json!([{"name": "Gym", "type": "yes_no", "schedule": "x_per_week", "perWeek": 3}]),
        "never_miss_twice",
    );
    let gym = &ids["Gym"];
    start_on(&e, &k, gym, weekday(-35));
    for w in 1..=5 {
        for d in [0, 2, 4] {
            check_in(&e, &k, gym, &ymd(weekday(d - 7 * w)), "done");
        }
    }
    let v = e.store.habits_view(&inst, weekday(0), 7).unwrap();
    assert_eq!(v.weekly.len(), 5, "five full weeks: {:?}", v.weekly);
    assert!(v.weekly.iter().all(|w| (w.pct - 100.0).abs() < 1e-9));

    // Five check-ins on a 3x habit do not cover three missed days of a daily one.
    let e = env(false);
    let (inst, k, ids) = habits_with(
        &e,
        json!([
            {"name": "Gym", "type": "yes_no", "schedule": "x_per_week", "perWeek": 3},
            {"name": "Read", "type": "yes_no", "schedule": "daily"},
        ]),
        "never_miss_twice",
    );
    start_on(&e, &k, &ids["Gym"], weekday(0));
    start_on(&e, &k, &ids["Read"], weekday(1));
    for d in 0..5 {
        check_in(&e, &k, &ids["Gym"], &ymd(weekday(d)), "done");
    }
    let v = e.store.habits_view(&inst, weekday(4), 7).unwrap();
    assert_eq!(v.week, Some(0.5));
}

#[test]
fn a_weekly_habit_is_not_due_again_once_its_target_is_met() {
    let e = env(false);
    let (inst, k, ids) = habits_with(
        &e,
        json!([{"name": "Gym", "type": "yes_no", "schedule": "x_per_week", "perWeek": 3}]),
        "never_miss_twice",
    );
    let gym = &ids["Gym"];
    start_on(&e, &k, gym, weekday(-7));
    for d in [0, 1] {
        check_in(&e, &k, gym, &ymd(weekday(d)), "done");
    }
    let v = e.store.habits_view(&inst, weekday(2), 0).unwrap();
    assert_eq!((v.due, v.done, v.habits[0].week_done), (1, 0, 2));
    check_in(&e, &k, gym, &ymd(weekday(2)), "done");
    // The day it was met, it counts as today's; from the next day it asks for nothing until Monday.
    let v = e.store.habits_view(&inst, weekday(2), 0).unwrap();
    assert_eq!((v.due, v.done, v.habits[0].week_done), (1, 1, 3));
    let v = e.store.habits_view(&inst, weekday(3), 0).unwrap();
    assert_eq!((v.due, v.done, v.habits[0].week_done), (0, 0, 3));
    assert!(!v.habits[0].due);
    let v = e.store.habits_view(&inst, weekday(7), 0).unwrap();
    assert_eq!((v.due, v.habits[0].week_done), (1, 0));
}

#[test]
fn a_partial_day_keeps_the_streak_but_is_not_done_and_a_skipped_day_asks_for_nothing() {
    let e = env(false);
    let (inst, k, ids) = habits_with(
        &e,
        json!([{"name": "Water", "type": "quantity", "schedule": "daily", "target": 8, "unit": "glasses"}]),
        "skip_days",
    );
    let water = &ids["Water"];
    start_on(&e, &k, water, weekday(0));
    check_in(&e, &k, water, &ymd(weekday(0)), "done");
    check_in(&e, &k, water, &ymd(weekday(1)), "partial");
    let v = e.store.habits_view(&inst, weekday(1), 7).unwrap();
    let h = &v.habits[0];
    assert_eq!((v.due, v.done), (1, 0), "partly done is not done");
    assert_eq!(h.streak, 2, "the smallest step still counts for the streak");
    // The rest of today can still be done, so today is not held against you …
    assert_eq!(v.week, Some(1.0));
    // … but from tomorrow the day is worth half, everywhere.
    let v = e.store.habits_view(&inst, weekday(2), 7).unwrap();
    assert_eq!(v.week, Some(0.75));
    assert!((v.habits[0].rate30 - 0.75).abs() < 1e-9);
    assert_eq!(v.weekly.last().map(|w| w.pct), Some(75.0));

    // A rest day: nothing due, nothing missed, the streak stands.
    check_in(&e, &k, water, &ymd(weekday(2)), "skipped");
    let v = e.store.habits_view(&inst, weekday(2), 7).unwrap();
    assert_eq!((v.due, v.done, v.week), (0, 0, Some(0.75)));
    assert_eq!(
        v.habits[0].today.as_ref().map(|t| t.status.as_str()),
        Some("skipped")
    );
    assert_eq!((v.grace.as_str(), v.habits[0].streak), ("skip_days", 2));
    let v = e.store.habits_view(&inst, weekday(3), 7).unwrap();
    assert_eq!((v.habits[0].streak, v.week), (2, Some(0.75)));
}

#[test]
fn a_task_planned_for_today_or_earlier_belongs_to_today() {
    let e = env(false);
    let inst = install(&e, "life-os", json!({}));
    let k = e.store.lifeapp_key_map(&inst).unwrap();
    let t = today();
    let mk = |title: &str, due: Option<i64>, sched: Option<i64>| {
        let mut values = vec![
            (k["tasks.prop:title"].clone(), CellValue::text(title)),
            (k["tasks.prop:status"].clone(), status("next")),
        ];
        let on = |n: i64| day(&ymd(t + chrono::Duration::days(n)));
        if let Some(n) = due {
            values.push((k["tasks.prop:due"].clone(), on(n)));
        }
        if let Some(n) = sched {
            values.push((k["tasks.prop:scheduled"].clone(), on(n)));
        }
        create(&e, &k["tasks"], values)
    };
    mk("due today", Some(0), None);
    mk("planned for today", None, Some(0));
    mk("planned for yesterday, due next week", Some(7), Some(-1));
    mk("late, planned for today", Some(-2), Some(0));
    mk("planned for tomorrow", None, Some(1));
    let v = e.store.lifeos_today(&inst, t).unwrap();
    // Late and today never count the same task twice, and together they are the list.
    assert_eq!((v.due_today, v.overdue, v.todos_total), (3, 1, 4));
}

/// Texts of the reminders due in the next 400 days.
fn reminders(e: &common::Env) -> Vec<String> {
    const DAY: i64 = 86_400_000;
    e.store
        .reminder_list(common::T0, common::T0 + 400 * DAY)
        .unwrap()
        .into_iter()
        .map(|r| r.text)
        .collect()
}

#[test]
fn a_ritual_with_an_empty_rule_is_off_and_a_tune_up_turns_it_on() {
    let e = env(false);
    let off = |time: &str| json!({"rrule": "", "time": time});
    let quiet = json!({"areas": ["work"], "rituals": {
        "daily": off("08:30"), "shutdown": off("17:30"), "weekly": off("16:00"), "monthly": off("09:00")
    }});
    let inst = install(&e, "life-os", quiet.clone());
    assert_eq!(reminders(&e), Vec::<String>::new());
    let mut weekly = quiet.clone();
    weekly["rituals"]["weekly"] = json!({"rrule": "FREQ=WEEKLY;BYDAY=FR", "time": "16:00"});
    let d = e
        .store
        .lifeapp_tuneup_preview(&inst, &obj(weekly.clone()))
        .unwrap();
    assert_eq!(d.add.len(), 1, "one reminder to add");
    e.store
        .lifeapp_tuneup_apply(&inst, &obj(weekly), &[], &NoProgress)
        .unwrap();
    assert_eq!(reminders(&e), ["Time for your weekly review"]);
    e.store
        .lifeapp_tuneup_apply(&inst, &obj(quiet), &[], &NoProgress)
        .unwrap();
    assert_eq!(reminders(&e), Vec::<String>::new());
}

#[test]
fn detaching_an_app_takes_its_reminders_with_it() {
    let e = env(false);
    let inst = install(&e, "life-os", json!({}));
    assert_eq!(reminders(&e).len(), 4, "the four rituals");
    e.store.lifeapp_detach(&inst).unwrap();
    assert_eq!(reminders(&e), Vec::<String>::new());
    assert_eq!(e.store.lifeapp_rearm_reminders().unwrap(), 0);
}
