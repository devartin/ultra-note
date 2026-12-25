//! Fired anchored reminders are armed again when their row's date moves into the future (wave 3c cross-lane item:
//! a reminder "1 hour before" an event fires, the event is dragged to next week, and it must remind again).

mod common;

use std::collections::BTreeMap;

use common::{T0, env};
use emp_store::life::scheduler::Scheduler;
use emp_store::query::model::{
    CellValue, DateValue, DbCreate, PropType, PropertySpec, RowCreate, RowUpdate,
};
use emp_store::repo::reminders::{ReminderTarget, ReminderUpsert};

const MINUTE: i64 = 60_000;
const HOUR: i64 = 60 * MINUTE;
const DAY: i64 = 24 * HOUR;

fn iso(ms: i64) -> String {
    chrono::DateTime::from_timestamp_millis(ms)
        .unwrap()
        .to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

fn timed(ms: i64) -> CellValue {
    CellValue::Date {
        v: Some(DateValue {
            start: iso(ms),
            end: None,
            time: true,
            tz: None,
        }),
    }
}

#[test]
fn fired_anchored_reminders_rearm_when_their_event_moves_ahead() {
    for encrypted in [true, false] {
        let e = env(encrypted);
        let ws = e.workspace();
        let db = e
            .store
            .db_create(DbCreate::new(&ws, None, "Events").with_properties(vec![
                PropertySpec::new("Name", PropType::Title),
                PropertySpec::new("When", PropType::Date),
            ]))
            .unwrap();
        let schema = e.store.db_get_schema(&db.page.id).unwrap();
        let title = schema.database.primary_prop_id.clone();
        let when = schema.property_named("When").unwrap().id.clone();
        let move_to = |row: &str, at: i64| {
            e.store
                .db_rows_update(vec![RowUpdate {
                    id: row.to_owned(),
                    values: BTreeMap::from([(when.clone(), Some(timed(at)))]),
                    base_rev: None,
                }])
                .unwrap();
        };

        // An event in 90 minutes with a reminder an hour before it.
        let start = T0 + 90 * MINUTE;
        let row = e
            .store
            .db_row_create(
                RowCreate::new(&db.page.id)
                    .with(&title, CellValue::text("Dentist"))
                    .with(&when, timed(start)),
            )
            .unwrap();
        let rem = e
            .store
            .reminder_upsert(ReminderUpsert {
                id: None,
                fire_at: start - HOUR,
                target_kind: ReminderTarget::Row,
                target_id: row.id.clone(),
                block_id: None,
                text: "Dentist".into(),
                anchor: Some(iso(start)),
                repeat: None,
            })
            .unwrap();
        let sched = Scheduler::new(e.store.clone());

        // It fires 30 minutes from now.
        e.advance(31 * MINUTE);
        let fired = sched.tick().unwrap();
        assert_eq!(fired.len(), 1);
        assert_eq!(fired[0].reminder.id, rem);
        assert!(sched.tick().unwrap().is_empty(), "fires once");
        let listed = e.store.reminder_list(T0, T0 + 30 * DAY).unwrap();
        assert!(listed[0].fired);

        // The event is dragged to the same time next week: the reminder is armed again, an hour before it.
        move_to(&row.id, start + 7 * DAY);
        let listed = e.store.reminder_list(T0, T0 + 30 * DAY).unwrap();
        assert_eq!(listed.len(), 1, "{listed:?}");
        assert_eq!(listed[0].id, rem);
        assert!(!listed[0].fired, "armed again");
        assert_eq!(listed[0].fire_at, start + 7 * DAY - HOUR);
        assert_eq!(
            listed[0].anchor.as_deref(),
            Some(iso(start + 7 * DAY).as_str())
        );
        assert!(e.store.reminder_next_at().unwrap() == Some(start + 7 * DAY - HOUR));
        assert!(sched.tick().unwrap().is_empty(), "not due yet");

        // And it fires again at its new time, once.
        e.advance(7 * DAY);
        let fired = sched.tick().unwrap();
        assert_eq!(fired.len(), 1);
        assert_eq!(fired[0].reminder.id, rem);
        assert_eq!(fired[0].reminder.fire_at, start + 7 * DAY - HOUR);
        assert!(!fired[0].missed);
        assert!(sched.tick().unwrap().is_empty());

        // Moved 10 minutes earlier, so its new time has already passed: it moves but stays fired (no second ping
        // for the same event), and the next tick does not fire it.
        let now = T0 + 31 * MINUTE + 7 * DAY;
        move_to(&row.id, start + 7 * DAY - 10 * MINUTE);
        let listed = e.store.reminder_list(now - DAY, now + DAY).unwrap();
        assert_eq!(listed.len(), 1);
        assert!(listed[0].fired, "a new time in the past stays fired");
        assert_eq!(listed[0].fire_at, start + 7 * DAY - 10 * MINUTE - HOUR);
        assert!(sched.tick().unwrap().is_empty());

        // Moved ahead and then put in Trash: a fired reminder of a row in Trash is left alone (nothing fires, nothing
        // lists); once the row is restored, it is armed again.
        move_to(&row.id, start + 14 * DAY);
        e.store
            .db_rows_delete(std::slice::from_ref(&row.id))
            .unwrap();
        assert!(sched.tick().unwrap().is_empty());
        assert!(
            e.store
                .reminder_list(now, now + 30 * DAY)
                .unwrap()
                .is_empty()
        );
        e.store
            .db_rows_restore(std::slice::from_ref(&row.id))
            .unwrap();
        let listed = e.store.reminder_list(now, now + 30 * DAY).unwrap();
        assert_eq!(listed.len(), 1, "{listed:?}");
        assert!(!listed[0].fired);
        assert_eq!(listed[0].fire_at, start + 14 * DAY - HOUR);

        // A plain (not anchored) fired reminder is never re-armed by a row change.
        let plain = e
            .store
            .reminder_upsert(ReminderUpsert {
                id: None,
                fire_at: now + MINUTE,
                target_kind: ReminderTarget::Row,
                target_id: row.id.clone(),
                block_id: None,
                text: "Call back".into(),
                anchor: None,
                repeat: None,
            })
            .unwrap();
        e.advance(2 * MINUTE);
        let fired = sched.tick().unwrap();
        assert_eq!(
            fired
                .iter()
                .map(|f| f.reminder.id.clone())
                .collect::<Vec<_>>(),
            vec![plain.clone()]
        );
        move_to(&row.id, start + 21 * DAY);
        let listed = e.store.reminder_list(now - DAY, now + 30 * DAY).unwrap();
        let p = listed.iter().find(|r| r.id == plain).unwrap();
        assert!(p.fired);
        assert_eq!(p.fire_at, now + MINUTE);
    }
}
