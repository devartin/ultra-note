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
    // Weeks before the habit started are left out of the consistency chart (no 0% → 100% jump).
    assert_eq!(first.weekly.len(), 1);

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
