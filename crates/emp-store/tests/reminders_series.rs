//! A reminder on a repeating event rings before every one of its times: it goes on when it has rung, keeps to the days
//! that were taken out, the series being moved and its end, and is quiet once there is nothing left to remind of.

mod common;

use common::{Env, T0, env};
use emp_store::Scheduler;
use emp_store::query::model::{
    CellValue, DateValue, DbCreate, PropType, PropertySpec, RecurrenceMode, RecurrenceValue,
    RowCreate, RowUpdate,
};
use emp_store::repo::reminders::{Reminder, ReminderTarget, ReminderUpsert};
use serde_json::json;

const HOUR: i64 = 3_600_000;
const DAY: i64 = 24 * HOUR;
const WEEK: i64 = 7 * DAY;

fn iso(ms: i64) -> String {
    chrono::DateTime::from_timestamp_millis(ms)
        .unwrap()
        .to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}
/// Sets the clock.
fn at(e: &Env, ms: i64) {
    e.clock.0.store(ms, std::sync::atomic::Ordering::SeqCst);
}
fn day(ms: i64) -> String {
    iso(ms)[..10].to_owned()
}
/// The next whole hour after the test clock's start.
fn hour() -> i64 {
    T0 - T0 % HOUR + HOUR
}

struct Club {
    row: String,
    when: String,
    repeat: String,
    skipped: String,
}

fn date(start: i64) -> CellValue {
    CellValue::Date {
        v: Some(DateValue {
            start: iso(start),
            end: Some(iso(start + HOUR)),
            time: true,
            tz: None,
        }),
    }
}
fn rule(rrule: &str, start: i64) -> CellValue {
    CellValue::Recurrence {
        v: Some(RecurrenceValue {
            rrule: rrule.into(),
            dtstart: day(start),
            tz: None,
            mode: RecurrenceMode::Schedule,
        }),
    }
}
/// "Club", once a week from `start` on, in a table with a date, a repeat and the days left out.
fn club(e: &Env, start: i64) -> Club {
    e.store
        .settings_set_vault(&json!({ "timezone": "UTC" }))
        .unwrap();
    let c = e
        .store
        .db_create(
            DbCreate::new(&e.workspace(), None, "Events").with_properties(vec![
                PropertySpec::new("Name", PropType::Title),
                PropertySpec::new("When", PropType::Date),
                PropertySpec::new("Repeat", PropType::Recurrence),
                PropertySpec::new("Skipped days", PropType::Text),
            ]),
        )
        .unwrap();
    let id = |name: &str| c.schema.property_named(name).unwrap().id.clone();
    let (when, repeat, skipped) = (id("When"), id("Repeat"), id("Skipped days"));
    let row = e
        .store
        .db_row_create(
            RowCreate::new(&c.page.id)
                .with(&id("Name"), CellValue::text("Club"))
                .with(&when, date(start))
                .with(&repeat, rule("FREQ=WEEKLY", start)),
        )
        .unwrap()
        .id;
    Club {
        row,
        when,
        repeat,
        skipped,
    }
}

fn set(e: &Env, c: &Club, prop: &str, v: Option<CellValue>) {
    e.store
        .db_rows_update(vec![RowUpdate::one(&c.row, prop, v)])
        .unwrap();
}

/// Ten minutes before the time that starts at `start`.
fn remind(e: &Env, c: &Club, start: i64) -> String {
    e.store
        .reminder_upsert(ReminderUpsert {
            id: None,
            fire_at: start - HOUR / 6,
            target_kind: ReminderTarget::Row,
            target_id: c.row.clone(),
            block_id: None,
            text: "Club".into(),
            anchor: Some(iso(start)),
            repeat: None,
        })
        .unwrap()
}

fn open(e: &Env, c: &Club) -> Vec<Reminder> {
    e.store.reminder_for_target(&c.row).unwrap()
}
fn next(e: &Env, c: &Club) -> Option<i64> {
    open(e, c).first().map(|r| r.fire_at + HOUR / 6)
}

#[test]
fn it_rings_before_every_time() {
    let e = env(false);
    let start = hour() + DAY;
    let c = club(&e, start);
    // Set on the third time: every time means the next one first.
    let id = remind(&e, &c, start + 2 * WEEK);
    assert_eq!(next(&e, &c), Some(start));
    let s = Scheduler::new(e.store.clone());
    for n in 0..3 {
        at(&e, start + n * WEEK - HOUR / 6 + 1_000);
        let fired = s.tick().unwrap();
        assert_eq!(fired.len(), 1, "time {n}");
        assert_eq!(fired[0].reminder.id, id);
        assert!(
            fired[0].reminder.text.starts_with("Club · "),
            "{}",
            fired[0].reminder.text
        );
        assert!(s.tick().unwrap().is_empty());
        assert_eq!(next(&e, &c), Some(start + (n + 1) * WEEK));
        assert_eq!(
            open(&e, &c)[0].anchor.as_deref(),
            Some(iso(start + (n + 1) * WEEK).as_str())
        );
    }
}

#[test]
fn it_follows_days_taken_out_moves_and_the_end() {
    let e = env(false);
    let start = hour() + DAY;
    let c = club(&e, start);
    remind(&e, &c, start);
    // The next time was deleted (or became an event of its own).
    set(&e, &c, &c.skipped, Some(CellValue::text(&day(start))));
    assert_eq!(next(&e, &c), Some(start + WEEK));
    // The whole series an hour and a day later.
    let moved = start + DAY + HOUR;
    set(&e, &c, &c.when, Some(date(moved)));
    assert_eq!(next(&e, &c), Some(moved));
    // It ends after its second time.
    let until = day(moved + WEEK).replace('-', "");
    set(
        &e,
        &c,
        &c.repeat,
        Some(rule(&format!("FREQ=WEEKLY;UNTIL={until}"), moved)),
    );
    let s = Scheduler::new(e.store.clone());
    for n in 0..2 {
        at(&e, moved + n * WEEK);
        assert_eq!(s.tick().unwrap().len(), 1, "time {n}");
    }
    assert!(open(&e, &c).is_empty());
    at(&e, moved + 2 * WEEK);
    assert!(s.tick().unwrap().is_empty());
    // The end is taken away again: it reminds again.
    set(&e, &c, &c.repeat, Some(rule("FREQ=WEEKLY", moved)));
    at(&e, moved + 2 * WEEK + HOUR);
    assert_eq!(next(&e, &c), Some(moved + 3 * WEEK));
}

#[test]
fn an_event_that_starts_to_repeat_keeps_its_reminder_and_one_that_stops_does_too() {
    let e = env(false);
    let start = hour() + DAY;
    let c = club(&e, start);
    set(&e, &c, &c.repeat, None);
    remind(&e, &c, start);
    assert_eq!(next(&e, &c), Some(start));
    set(&e, &c, &c.repeat, Some(rule("FREQ=DAILY", start)));
    let s = Scheduler::new(e.store.clone());
    at(&e, start);
    assert_eq!(s.tick().unwrap().len(), 1);
    assert_eq!(next(&e, &c), Some(start + DAY));
    // Once only again, on a day still to come.
    set(&e, &c, &c.repeat, None);
    set(&e, &c, &c.when, Some(date(start + 3 * DAY)));
    assert_eq!(next(&e, &c), Some(start + 3 * DAY));
}

#[test]
fn a_snoozed_one_comes_back_and_then_goes_on() {
    let e = env(false);
    let start = hour() + DAY;
    let c = club(&e, start);
    let id = remind(&e, &c, start);
    let s = Scheduler::new(e.store.clone());
    at(&e, start - HOUR / 6);
    assert_eq!(s.tick().unwrap().len(), 1);
    e.store.reminder_snooze(&id, 5).unwrap();
    assert_eq!(open(&e, &c)[0].fire_at, start - HOUR / 12);
    at(&e, start - HOUR / 12);
    assert_eq!(s.tick().unwrap().len(), 1);
    assert_eq!(next(&e, &c), Some(start + WEEK));
}

#[test]
fn a_phone_is_given_the_next_times_ahead() {
    let e = env(false);
    let start = hour() + DAY;
    let c = club(&e, start);
    let id = remind(&e, &c, start);
    set(
        &e,
        &c,
        &c.skipped,
        Some(CellValue::text(&day(start + WEEK))),
    );
    let ahead = e.store.reminders_ahead(T0, T0 + 4 * WEEK).unwrap();
    let times: Vec<i64> = ahead.iter().map(|r| r.fire_at + HOUR / 6).collect();
    assert_eq!(times, [start, start + 2 * WEEK, start + 3 * WEEK]);
    assert_eq!(ahead[0].id, id);
    assert_ne!(ahead[1].id, id);
    assert_ne!(ahead[0].text, ahead[1].text, "each says its own day");
}

#[test]
fn a_reminder_for_one_day_only_stays_on_it() {
    let e = env(false);
    let start = hour() + DAY;
    let c = club(&e, start);
    e.store
        .reminder_upsert(ReminderUpsert {
            id: None,
            fire_at: start + WEEK - HOUR / 6,
            target_kind: ReminderTarget::Row,
            target_id: c.row.clone(),
            block_id: None,
            text: "Club · next week".into(),
            anchor: None,
            repeat: None,
        })
        .unwrap();
    assert_eq!(next(&e, &c), Some(start + WEEK));
    let s = Scheduler::new(e.store.clone());
    at(&e, start + WEEK);
    assert_eq!(s.tick().unwrap().len(), 1);
    assert!(open(&e, &c).is_empty());
}
