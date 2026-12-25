//! Reminders that come back (a rule of their own), habit reminders that keep quiet once the habit is done, and reminders
//! on tasks: silent when the task is done, handed on to the next occurrence of a repeating task.

mod common;

use std::collections::BTreeMap;

use common::{Env, T0, env};
use emp_store::NoProgress;
use emp_store::Scheduler;
use emp_store::dbmodel::{
    CellValue, DateValue, RecurrenceMode, RecurrenceValue, RowCreate, RowUpdate,
};
use emp_store::lifeapps::answers::Mode;
use emp_store::repo::lifeapps::LifeappInstall;
use emp_store::repo::reminders::{ReminderRepeat, ReminderTarget, ReminderUpsert};
use serde_json::{Value, json};

const HOUR: i64 = 3_600_000;
const DAY: i64 = 24 * HOUR;

fn install(e: &Env, app: &str, answers: Value) -> (String, BTreeMap<String, String>) {
    let id = e
        .store
        .lifeapp_install_in(
            &LifeappInstall {
                app_id: app.into(),
                answers: answers.as_object().cloned().unwrap_or_default(),
                mode: Mode::Quick,
                disabled_keys: vec![],
                workspace_id: e.workspace(),
                sample_data: false,
            },
            None,
            &NoProgress,
        )
        .unwrap()
        .instance_id;
    let k = e.store.lifeapp_key_map(&id).unwrap();
    (id, k)
}

fn create(e: &Env, db: &str, values: Vec<(String, CellValue)>) -> String {
    e.store
        .db_row_create(RowCreate {
            database_id: db.into(),
            values: Some(values.into_iter().collect()),
            ..RowCreate::default()
        })
        .unwrap()
        .id
}

fn iso(ms: i64) -> String {
    chrono::DateTime::from_timestamp_millis(ms)
        .unwrap()
        .to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

/// A local date-time in UTC (the test vault's zone).
fn stamp(ms: i64) -> String {
    chrono::DateTime::from_timestamp_millis(ms)
        .unwrap()
        .format("%Y-%m-%dT%H:%M")
        .to_string()
}

fn daily(ms: i64) -> ReminderRepeat {
    ReminderRepeat {
        rrule: "FREQ=DAILY".into(),
        dtstart: stamp(ms),
    }
}

fn upsert(target: &str, fire_at: i64) -> ReminderUpsert {
    ReminderUpsert {
        id: None,
        fire_at,
        target_kind: ReminderTarget::Row,
        target_id: target.into(),
        block_id: None,
        text: "Old words".into(),
        anchor: None,
        repeat: None,
    }
}

fn utc(e: &Env) {
    e.store
        .settings_set_vault(&json!({ "timezone": "UTC" }))
        .unwrap();
}

/// The next whole hour after the test clock's start.
fn hour() -> i64 {
    T0 - T0 % HOUR + HOUR
}

#[test]
fn a_repeating_reminder_goes_on_to_its_next_time() {
    for encrypted in [true, false] {
        let e = env(encrypted);
        utc(&e);
        let page = e.page(None, "Water the plants");
        let at = hour();
        let id = e
            .store
            .reminder_upsert(ReminderUpsert {
                target_kind: ReminderTarget::Page,
                repeat: Some(daily(at)),
                ..upsert(&page, at)
            })
            .unwrap();
        let sched = Scheduler::new(e.store.clone());
        e.advance(at - T0 + 1_000);
        let fired = sched.tick().unwrap();
        assert_eq!(fired.len(), 1);
        assert_eq!(fired[0].reminder.text, "Old words");
        assert!(sched.tick().unwrap().is_empty(), "once a day");
        let list = e.store.reminder_list(T0, T0 + 10 * DAY).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(
            (list[0].id.as_str(), list[0].fire_at, list[0].fired),
            (id.as_str(), at + DAY, false)
        );
        assert!(list[0].recurring);
        assert_eq!(list[0].repeat, Some(daily(at)));

        // Snoozed, it rings again and then keeps to its rule.
        e.store.reminder_snooze(&id, 15).unwrap();
        e.advance(16 * 60_000);
        assert_eq!(sched.tick().unwrap().len(), 1);
        let next = e.store.reminder_list(T0, T0 + 10 * DAY).unwrap();
        assert_eq!(next[0].fire_at, at + DAY);

        // Three days away: it rings once, not three times.
        e.advance(3 * DAY);
        assert_eq!(sched.tick().unwrap().len(), 1);
        assert!(sched.tick().unwrap().is_empty());
    }
}

#[test]
fn a_rule_that_has_ended_or_makes_no_sense() {
    let e = env(false);
    utc(&e);
    let page = e.page(None, "Pills");
    let at = hour();
    let last = chrono::DateTime::from_timestamp_millis(at + DAY)
        .unwrap()
        .format("%Y%m%dT235959Z");
    let ends = ReminderRepeat {
        rrule: format!("FREQ=DAILY;UNTIL={last}"),
        dtstart: stamp(at),
    };
    let req = |r: ReminderRepeat| ReminderUpsert {
        target_kind: ReminderTarget::Page,
        repeat: Some(r),
        ..upsert(&page, at)
    };
    e.store.reminder_upsert(req(ends)).unwrap();
    let sched = Scheduler::new(e.store.clone());
    e.advance(at - T0 + 1_000);
    assert_eq!(sched.tick().unwrap().len(), 1);
    e.advance(DAY);
    assert_eq!(sched.tick().unwrap().len(), 1, "the last day counts");
    e.advance(DAY);
    assert!(sched.tick().unwrap().is_empty());
    for (rrule, dtstart) in [
        ("FREQ=SOMETIMES", stamp(at)),
        ("", stamp(at)),
        ("FREQ=DAILY", "2026-12-24".to_owned()),
        ("FREQ=DAILY", "soon".to_owned()),
    ] {
        let r = ReminderRepeat {
            rrule: rrule.into(),
            dtstart,
        };
        assert!(e.store.reminder_upsert(req(r.clone())).is_err(), "{r:?}");
    }
}

#[test]
fn a_habit_reminds_only_while_it_is_open() {
    let e = env(false);
    utc(&e);
    let (_, k) = install(
        &e,
        "habits",
        json!({"pick": [{"name": "Read", "type": "yes_no", "schedule": "daily"}]}),
    );
    let habits = e.store.db_query_all(&k["habits"], None).unwrap();
    let habit = habits[0].id.clone();
    // Later the same day, whatever the hour of T0 is.
    let at = hour();
    e.store
        .reminder_upsert(ReminderUpsert {
            repeat: Some(daily(at)),
            ..upsert(&habit, at)
        })
        .unwrap();
    let sched = Scheduler::new(e.store.clone());
    e.advance(at - T0 + 1_000);
    let fired = sched.tick().unwrap();
    assert_eq!(fired.len(), 1, "still open");
    assert_eq!(fired[0].reminder.text, "Read", "it says what it is called");

    // The next day it is checked in before the reminder: not a word, and the one after that is armed.
    e.advance(DAY - HOUR);
    let today = chrono::DateTime::from_timestamp_millis(at + DAY - HOUR)
        .unwrap()
        .format("%Y-%m-%d")
        .to_string();
    create(
        &e,
        &k["log"],
        vec![
            (
                k["log.prop:date"].clone(),
                CellValue::Date {
                    v: Some(DateValue {
                        start: today,
                        end: None,
                        time: false,
                        tz: None,
                    }),
                },
            ),
            (
                k["log.prop:habit"].clone(),
                CellValue::Relation {
                    v: vec![habit.clone()],
                },
            ),
            (
                k["log.prop:status"].clone(),
                CellValue::Select {
                    v: Some("done".into()),
                },
            ),
        ],
    );
    // A phone plans the next days ahead, without the one that is done.
    let now = at + DAY - HOUR + 1_000;
    let ahead: Vec<i64> = e
        .store
        .reminders_ahead(now, now + 60 * DAY)
        .unwrap()
        .iter()
        .filter(|r| r.target_id == habit)
        .map(|r| r.fire_at)
        .collect();
    assert_eq!(ahead, (2..=7).map(|n| at + n * DAY).collect::<Vec<_>>());
    e.advance(HOUR);
    assert!(sched.tick().unwrap().is_empty());
    let list = e.store.reminder_list(T0, T0 + 10 * DAY).unwrap();
    let mine = list.iter().find(|r| r.target_id == habit).unwrap();
    assert_eq!((mine.fire_at, mine.fired), (at + 2 * DAY, false));
    // The app was closed over the time of day three: that day is over, so it waits for its next one.
    e.advance(DAY + 20 * HOUR);
    assert!(
        sched
            .tick()
            .unwrap()
            .iter()
            .all(|f| f.reminder.target_id != habit)
    );
}

#[test]
fn a_done_task_is_silent_and_its_next_occurrence_reminds() {
    let e = env(false);
    utc(&e);
    let (_, k) = install(&e, "life-os", json!({}));
    let p = |key: &str| k[&format!("tasks.prop:{key}")].clone();
    let due = hour() + HOUR;
    let timed = |ms: i64| CellValue::Date {
        v: Some(DateValue {
            start: iso(ms),
            end: None,
            time: true,
            tz: None,
        }),
    };
    let status = |s: &str| CellValue::Status { v: Some(s.into()) };
    let set = |id: &str, s: &str| {
        e.store
            .db_rows_update(vec![RowUpdate {
                id: id.into(),
                values: BTreeMap::from([(p("status"), Some(status(s)))]),
                base_rev: None,
            }])
            .unwrap();
        e.store
            .lifeapp_react(&[(k["tasks"].clone(), Some(vec![id.into()]))])
            .unwrap();
    };
    let once = create(
        &e,
        &k["tasks"],
        vec![
            (p("title"), CellValue::text("Call mum")),
            (p("status"), status("scheduled")),
            (p("due"), timed(due)),
        ],
    );
    let again = create(
        &e,
        &k["tasks"],
        vec![
            (p("title"), CellValue::text("Stand up")),
            (p("status"), status("scheduled")),
            (p("due"), timed(due)),
            (
                p("recurrence"),
                CellValue::Recurrence {
                    v: Some(RecurrenceValue {
                        rrule: "FREQ=DAILY".into(),
                        dtstart: iso(due)[..10].to_owned(),
                        tz: None,
                        mode: RecurrenceMode::Schedule,
                    }),
                },
            ),
        ],
    );
    for id in [&once, &again] {
        e.store
            .reminder_upsert(ReminderUpsert {
                anchor: Some(iso(due)),
                ..upsert(id, due)
            })
            .unwrap();
    }
    let of = |id: &str| -> Vec<i64> {
        e.store
            .reminder_list(T0, T0 + 10 * DAY)
            .unwrap()
            .iter()
            .filter(|r| r.target_id == id && !r.fired)
            .map(|r| r.fire_at)
            .collect()
    };
    assert_eq!(of(&once), [due]);
    set(&once, "done");
    assert!(of(&once).is_empty(), "nothing to remind of");
    set(&once, "next");
    assert_eq!(of(&once), [due], "reopened in time, it is back");
    set(&once, "done");

    set(&again, "done");
    let next = e
        .store
        .db_query_all(&k["tasks"], None)
        .unwrap()
        .into_iter()
        .find(|r| r.id != again && r.values.get(&p("title")) == Some(&CellValue::text("Stand up")))
        .expect("the next one")
        .id;
    assert_eq!(of(&next), [due + DAY], "at the same time the day after");

    // The app's own rituals ring too: only the tasks' reminders count here.
    let sched = Scheduler::new(e.store.clone());
    let fired = || -> Vec<String> {
        let all = sched.tick().unwrap().into_iter();
        all.map(|f| f.reminder.target_id)
            .filter(|t| [&once, &again, &next].contains(&t))
            .collect()
    };
    e.advance(due - T0 + 1_000);
    assert!(fired().is_empty(), "both are done");
    e.advance(DAY);
    assert_eq!(fired(), std::slice::from_ref(&next));
}
