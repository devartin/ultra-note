//! Reminders + scheduler, outbox and sync links.

mod common;

use common::{T0, contains, env};
use emp_store::life::scheduler::Scheduler;
use emp_store::query::model::{
    CellValue, DateValue, DbCreate, PropType, PropertySpec, RowCreate, RowUpdate,
};
use emp_store::repo::reminders::{ReminderTarget, ReminderUpsert};
use emp_store::repo::sync_links::SyncLink;
use serde_json::json;

const HOUR: i64 = 3_600_000;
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

/// 1.0: an anchored reminder follows its row's date and title; reminders of trashed targets wait, and those of
/// deleted targets go.
#[test]
fn reminders_follow_their_row_and_respect_trash() {
    let e = env(true);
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
    let start = T0 + 2 * DAY;
    let row = e
        .store
        .db_row_create(
            RowCreate::new(&db.page.id)
                .with(&title, CellValue::text("Alpha"))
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
            text: "Alpha".into(),
            anchor: Some(iso(start)),
            repeat: None,
        })
        .unwrap();
    let list = e.store.reminder_list(T0, T0 + 30 * DAY).unwrap();
    assert_eq!(list.len(), 1);
    assert!(list[0].anchor.is_some());
    assert!(list[0].text.starts_with("Alpha · "), "{}", list[0].text);

    // The event moves two days later and is renamed: the reminder moves with it and says so.
    e.store
        .db_rows_update(vec![RowUpdate {
            id: row.id.clone(),
            values: std::collections::BTreeMap::from([
                (when.clone(), Some(timed(start + 2 * DAY))),
                (title.clone(), Some(CellValue::text("Alpha moved"))),
            ]),
            base_rev: None,
        }])
        .unwrap();
    let list = e.store.reminder_list(T0, T0 + 30 * DAY).unwrap();
    assert_eq!(list[0].fire_at, start + 2 * DAY - HOUR);
    assert!(
        list[0].text.starts_with("Alpha moved · "),
        "{}",
        list[0].text
    );
    // Moving it earlier makes it due sooner (the scheduler sees the new time).
    e.store
        .db_rows_update(vec![RowUpdate {
            id: row.id.clone(),
            values: std::collections::BTreeMap::from([(when.clone(), Some(timed(T0 + HOUR / 2)))]),
            base_rev: None,
        }])
        .unwrap();
    let sched = Scheduler::new(e.store.clone());
    let fired = sched.tick().unwrap();
    assert_eq!(fired.len(), 1);
    assert_eq!(fired[0].reminder.id, rem);
    assert_eq!(fired[0].reminder.fire_at, T0 - HOUR / 2);

    // A plain (not anchored) reminder on the row: hidden and silent while the row is in Trash, back on restore.
    let plain = e
        .store
        .reminder_upsert(ReminderUpsert {
            id: None,
            fire_at: T0 + 60_000,
            target_kind: ReminderTarget::Row,
            target_id: row.id.clone(),
            block_id: None,
            text: "Alpha".into(),
            anchor: None,
            repeat: None,
        })
        .unwrap();
    e.store
        .db_rows_delete(std::slice::from_ref(&row.id))
        .unwrap();
    assert!(
        e.store
            .reminder_list(T0 - DAY, T0 + DAY)
            .unwrap()
            .is_empty()
    );
    e.advance(120_000);
    assert!(sched.tick().unwrap().is_empty());
    e.store
        .db_rows_restore(std::slice::from_ref(&row.id))
        .unwrap();
    let fired = sched.tick().unwrap();
    assert_eq!(fired.len(), 1);
    assert_eq!(fired[0].reminder.id, plain);
    // Deleted for good: its reminders go.
    e.store
        .db_rows_delete(std::slice::from_ref(&row.id))
        .unwrap();
    e.store
        .db_rows_purge(std::slice::from_ref(&row.id))
        .unwrap();
    assert!(
        e.store
            .reminder_list(T0 - DAY, T0 + DAY)
            .unwrap()
            .is_empty()
    );
    assert!(e.store.reminder_delete(&plain).is_err());

    // A page in Trash: its reminder neither lists nor fires.
    let page = e.page(None, "Quarterly plan");
    e.store
        .reminder_upsert(ReminderUpsert {
            id: None,
            fire_at: e.store.now() + 1_000,
            target_kind: ReminderTarget::Page,
            target_id: page.clone(),
            block_id: None,
            text: "Quarterly plan".into(),
            anchor: None,
            repeat: None,
        })
        .unwrap();
    e.store.page_delete(std::slice::from_ref(&page)).unwrap();
    e.advance(5_000);
    assert!(sched.tick().unwrap().is_empty());
    assert!(
        e.store
            .reminder_list(T0 - DAY, T0 + DAY)
            .unwrap()
            .is_empty()
    );

    // An event reminder (imported calendar) takes the event id; removing the calendar's UIDs deletes it.
    let ev = e
        .store
        .reminder_upsert(ReminderUpsert {
            id: None,
            fire_at: e.store.now() + DAY,
            target_kind: ReminderTarget::Event,
            target_id: "standup@example.com#1790000000".into(),
            block_id: None,
            text: "Standup · Tue".into(),
            anchor: None,
            repeat: None,
        })
        .unwrap();
    assert_eq!(e.store.reminder_list(T0, T0 + 3 * DAY).unwrap().len(), 1);
    let n = e
        .store
        .reminders_delete_for_events(&std::collections::BTreeSet::from([
            "standup@example.com".to_owned()
        ]))
        .unwrap();
    assert_eq!(n, 1);
    // Undo of a removal brings it back under the same id.
    let back = e
        .store
        .reminder_upsert(ReminderUpsert {
            id: Some(ev.clone()),
            fire_at: e.store.now() + DAY,
            target_kind: ReminderTarget::Event,
            target_id: "standup@example.com#1790000000".into(),
            block_id: None,
            text: "Standup · Tue".into(),
            anchor: None,
            repeat: None,
        })
        .unwrap();
    assert_eq!(back, ev);
}

#[test]
fn next_wake_after_a_tick_skips_reminders_of_trashed_pages() {
    let e = env(true);
    let trashed = e.page(None, "Old plans");
    let live = e.page(None, "Taxes");
    let upsert = |target: &str, at: i64| {
        e.store
            .reminder_upsert(ReminderUpsert {
                id: None,
                fire_at: at,
                target_kind: ReminderTarget::Page,
                target_id: target.to_owned(),
                block_id: None,
                text: "Check".into(),
                anchor: None,
                repeat: None,
            })
            .unwrap()
    };
    upsert(&trashed, T0 + 10_000);
    upsert(&live, T0 + 40_000);
    e.store.page_delete(std::slice::from_ref(&trashed)).unwrap();
    let sched = Scheduler::new(e.store.clone());
    e.advance(20_000);
    let ticked_at = e.store.now();
    // The trashed page's reminder is past due but does not fire...
    assert!(sched.tick().unwrap().is_empty());
    // ...so "now" is the wrong next wake (the ticker would spin); the live reminder's time is the right one.
    assert_eq!(sched.next_wake().unwrap(), e.store.now());
    assert_eq!(sched.next_wake_after(ticked_at).unwrap(), T0 + 40_000);
    // With nothing else pending, the cap.
    e.advance(25_000);
    let ticked_at = e.store.now();
    assert_eq!(sched.tick().unwrap().len(), 1);
    assert_eq!(
        sched.next_wake_after(ticked_at).unwrap(),
        e.store.now() + emp_store::life::scheduler::MAX_SLEEP_MS
    );
    // Restored, it fires on the next tick.
    e.store
        .page_restore(std::slice::from_ref(&trashed))
        .unwrap();
    assert_eq!(sched.tick().unwrap().len(), 1);
}

#[test]
fn reminders_fire_snooze_and_list() {
    let e = env(true);
    let page = e.page(None, "Taxes");
    let id = e
        .store
        .reminder_upsert(ReminderUpsert {
            id: None,
            fire_at: T0 + 60_000,
            target_kind: ReminderTarget::Page,
            target_id: page.clone(),
            block_id: None,
            text: "File the return".into(),
            anchor: None,
            repeat: None,
        })
        .unwrap();
    let sched = Scheduler::new(e.store.clone());
    assert_eq!(sched.next_wake().unwrap(), T0 + 60_000);
    assert!(sched.tick().unwrap().is_empty());
    e.advance(61_000);
    let fired = sched.tick().unwrap();
    assert_eq!(fired.len(), 1);
    assert_eq!(fired[0].reminder.text, "File the return");
    assert!(!fired[0].missed);
    assert!(sched.tick().unwrap().is_empty());
    let list = e.store.reminder_list(T0, T0 + 120_000).unwrap();
    assert!(list[0].fired);
    // Snooze re-arms it.
    e.store.reminder_snooze(&id, 15).unwrap();
    assert!(e.store.reminder_snooze(&id, 7).is_err());
    assert_eq!(e.store.reminder_for_target(&page).unwrap().len(), 1);
    e.advance(16 * 60_000);
    assert_eq!(sched.tick().unwrap().len(), 1);
    // Text is encrypted on disk; timing is plaintext.
    let conn = e.db();
    let raw: Vec<u8> = conn
        .query_row("SELECT payload FROM reminders WHERE id = ?1", [&id], |r| {
            r.get(0)
        })
        .unwrap();
    assert!(!contains(&raw, b"File the return"));
    e.store.reminder_delete(&id).unwrap();
    assert!(e.store.reminder_delete(&id).is_err());
    // Validation.
    assert!(
        e.store
            .reminder_upsert(ReminderUpsert {
                id: None,
                fire_at: T0,
                target_kind: ReminderTarget::Block,
                target_id: page,
                block_id: None,
                text: "x".into(),
                anchor: None,
                repeat: None,
            })
            .is_err()
    );
    // Locked: the scheduler does nothing.
    e.store.lock().unwrap();
    assert!(sched.tick().unwrap().is_empty());
}

#[test]
fn outbox_backoff_and_sync_links() {
    let e = env(true);
    let id = e
        .store
        .outbox_enqueue("gcal", json!({"op":"insert","event":{"summary":"Dentist"}}))
        .unwrap();
    let due = e.store.outbox_due(Some("gcal"), 10).unwrap();
    assert_eq!(due.len(), 1);
    assert_eq!(due[0].op["event"]["summary"], "Dentist");
    let next = e.store.outbox_fail(&id, "503", None).unwrap();
    assert_eq!(next, T0 + 30_000);
    assert!(e.store.outbox_due(None, 10).unwrap().is_empty());
    e.advance(30_000);
    let due = e.store.outbox_due(None, 10).unwrap();
    assert_eq!(due[0].attempts, 1);
    assert_eq!(due[0].last_error.as_deref(), Some("503"));
    assert_eq!(
        e.store.outbox_fail(&id, "429", Some(5_000)).unwrap(),
        T0 + 35_000
    );
    assert_eq!(e.store.outbox_count("gcal").unwrap(), 1);
    e.store.outbox_complete(&id).unwrap();
    assert_eq!(e.store.outbox_count("gcal").unwrap(), 0);
    assert!(e.store.outbox_enqueue("Bad Provider", json!({})).is_err());

    let page = e.page(None, "Event");
    let link = SyncLink {
        id: String::new(),
        provider: String::new(),
        local_id: String::new(),
        remote_id: "evt_123@google.com".into(),
        etag: Some("e1".into()),
        account_id: Some("me".into()),
        last_synced_rev: 3,
        updated_at: 0,
    };
    let l = e
        .store
        .sync_link_upsert("gcal", &page, link.clone())
        .unwrap();
    let again = e
        .store
        .sync_link_upsert(
            "gcal",
            &page,
            SyncLink {
                etag: Some("e2".into()),
                ..link
            },
        )
        .unwrap();
    assert_eq!(l.id, again.id);
    let found = e
        .store
        .sync_link_by_remote("gcal", "evt_123@google.com")
        .unwrap()
        .unwrap();
    assert_eq!(found.etag.as_deref(), Some("e2"));
    assert_eq!(found.local_id, page);
    assert_eq!(e.store.sync_links_for_local(&page).unwrap().len(), 1);
    assert!(
        e.store
            .sync_link_by_remote("gcal", "other")
            .unwrap()
            .is_none()
    );
    // The remote id never appears on disk.
    let conn = e.db();
    let (key, raw): (String, Vec<u8>) = conn
        .query_row(
            "SELECT remote_key, payload FROM sync_links WHERE id = ?1",
            [&l.id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert!(!key.contains("evt_123"));
    assert!(!contains(&raw, b"evt_123"));
    assert_eq!(e.store.sync_links_clear("gcal").unwrap(), 1);
}
