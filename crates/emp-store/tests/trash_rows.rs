//! Rows in Trash: what a person deletes from a database is listed, found, brought back whole and, after the chosen
//! days or by hand, gone for good.

mod common;

use common::{PASSWORD, doc_of, env, mention, pw};
use emp_crypto::ExposeSecret;
use emp_store::model::{DocOwnerKind, TipTapDoc, TipTapNode};
use emp_store::query::model::*;
use emp_store::repo::reminders::{ReminderTarget, ReminderUpsert};
use emp_store::vault::NoProgress;
use serde_json::json;

const DAY: i64 = 86_400_000;

fn database(e: &common::Env, name: &str) -> DbCreated {
    e.store
        .db_create(
            DbCreate::new(&e.workspace(), None, name).with_properties(vec![
                PropertySpec::new("Name", PropType::Title),
                PropertySpec::new("Points", PropType::Number),
                PropertySpec::new("Pin", PropType::Secret),
            ]),
        )
        .unwrap()
}

fn pid(s: &DbSchema, name: &str) -> String {
    s.property_named(name).unwrap().id.clone()
}

fn add(e: &common::Env, db: &DbCreated, name: &str) -> RowDto {
    let title = pid(&db.schema, "Name");
    e.store
        .db_row_create(RowCreate::new(&db.page.id).with(&title, CellValue::text(name)))
        .unwrap()
}

fn titles(e: &common::Env, q: Option<&str>) -> Vec<String> {
    e.store
        .trash_rows(&e.workspace(), None, q)
        .unwrap()
        .into_iter()
        .map(|t| t.title)
        .collect()
}

#[test]
fn a_deleted_row_is_listed_and_comes_back_whole() {
    let mut e = env(true);
    let c = database(&e, "Tasks");
    let page = e.page(None, "Water works");
    let first = add(&e, &c, "Pay rent");
    let row = add(&e, &c, "Call the lawyer about the lease");
    let last = add(&e, &c, "Tidy up");
    e.store
        .db_rows_update(vec![RowUpdate::one(
            &row.id,
            &pid(&c.schema, "Points"),
            Some(CellValue::Number { v: Some(8.0) }),
        )])
        .unwrap();
    e.store
        .db_row_secret_set(&row.id, &pid(&c.schema, "Pin"), &pw("4711"))
        .unwrap();
    let mut notes: TipTapDoc = doc_of(&["Ask about the deposit"]);
    let line =
        TipTapNode::new("paragraph").with_content(vec![TipTapNode::text("see "), mention(&page)]);
    notes
        .content
        .push(emp_store::doc::schema::container(line, None).unwrap());
    e.store
        .page_save_doc(&row.id, DocOwnerKind::Row, notes, 0)
        .unwrap();
    let ring = e
        .store
        .reminder_upsert(ReminderUpsert {
            id: None,
            fire_at: e.store.now() + 5 * DAY,
            target_kind: ReminderTarget::Row,
            target_id: row.id.clone(),
            block_id: None,
            text: "Lawyer".into(),
            anchor: None,
            repeat: None,
        })
        .unwrap();
    let before = e.store.db_row_get(&row.id).unwrap().row;

    e.store
        .db_rows_delete(std::slice::from_ref(&row.id))
        .unwrap();
    let t = e.store.trash_rows(&e.workspace(), None, None).unwrap();
    assert_eq!(t.len(), 1);
    assert_eq!(t[0].title, "Call the lawyer about the lease");
    assert_eq!(t[0].ids, vec![row.id.clone()]);
    assert_eq!((t[0].count, t[0].database_title.as_str()), (1, "Tasks"));
    assert_eq!(t[0].deleted_at, e.store.now());

    // Found by its title, by a folded word and by its database; not by another word.
    assert_eq!(titles(&e, Some("LEASE")).len(), 1);
    assert_eq!(titles(&e, Some("tasks")).len(), 1);
    assert!(titles(&e, Some("dentist")).is_empty());

    // Still there after the app was closed.
    e.reopen();
    e.store.unlock(&pw(PASSWORD)).unwrap();
    assert!(
        e.store
            .wait_index_ready(std::time::Duration::from_secs(20))
            .unwrap()
    );
    assert!(
        e.store.page_backlinks(&page).unwrap().is_empty(),
        "a row in Trash links nowhere"
    );
    assert_eq!(titles(&e, None), ["Call the lawyer about the lease"]);

    e.store
        .db_rows_restore(std::slice::from_ref(&row.id))
        .unwrap();
    assert!(titles(&e, None).is_empty());
    let back = e.store.db_row_get(&row.id).unwrap().row;
    assert_eq!(back.values, before.values);
    assert_eq!(back.sort_key, before.sort_key);
    assert!(first.sort_key < back.sort_key && back.sort_key < last.sort_key);
    e.store.reauth(&pw(PASSWORD)).unwrap();
    let pin = e
        .store
        .row_secret_reveal(&row.id, &pid(&c.schema, "Pin"))
        .unwrap();
    assert_eq!(pin.expose_secret(), "4711");
    let links = e.store.page_backlinks(&page).unwrap();
    assert_eq!(links.len(), 1, "the link in its notes counts again");
    assert_eq!(links[0].source_id, row.id);
    assert!(
        e.store
            .reminder_list(e.store.now(), e.store.now() + 30 * DAY)
            .unwrap()
            .iter()
            .any(|r| r.id == ring)
    );
}

#[test]
fn many_rows_of_one_go_are_one_line_and_a_search_finds_one_of_them() {
    let e = env(false);
    let c = database(&e, "Transactions");
    let ids: Vec<String> = (0..143)
        .map(|i| add(&e, &c, &format!("Shop {i}")).id)
        .collect();
    e.store.db_rows_delete(&ids).unwrap();
    let t = e.store.trash_rows(&e.workspace(), None, None).unwrap();
    assert_eq!(t.len(), 1);
    assert_eq!((t[0].title.as_str(), t[0].count), ("Transactions", 143));
    assert_eq!(t[0].ids, ids);
    let one = e
        .store
        .trash_rows(&e.workspace(), None, Some("shop 142"))
        .unwrap();
    assert_eq!(one.len(), 1);
    assert_eq!((one[0].title.as_str(), one[0].count), ("Shop 142", 1));
    e.store.db_rows_restore(&t[0].ids).unwrap();
    assert!(titles(&e, None).is_empty());

    // Up to twenty stay lines of their own, in the order they stood in.
    e.store.db_rows_delete(&ids[..20]).unwrap();
    assert_eq!(titles(&e, None).len(), 20);
    assert_eq!(titles(&e, None)[0], "Shop 0");
}

#[test]
fn sub_rows_go_and_come_back_with_their_row() {
    let e = env(false);
    let c = database(&e, "Tasks");
    let config = json!({ "targetDatabaseId": c.page.id, "limit": "one" });
    let up = e
        .store
        .db_property_create(
            &c.page.id,
            "Parent task",
            PropType::Relation,
            config.as_object().cloned(),
            None,
        )
        .unwrap()
        .id;
    let top = add(&e, &c, "Move house");
    let sub = add(&e, &c, "Book the van");
    e.store
        .db_rows_update(vec![RowUpdate::one(
            &sub.id,
            &up,
            Some(CellValue::Relation {
                v: vec![top.id.clone()],
            }),
        )])
        .unwrap();
    e.store
        .db_rows_delete(&[top.id.clone(), sub.id.clone()])
        .unwrap();
    let t = e.store.trash_rows(&e.workspace(), None, None).unwrap();
    assert_eq!(t.len(), 1, "one line for the task and what is inside it");
    assert_eq!((t[0].title.as_str(), t[0].count), ("Move house", 1));
    assert_eq!(t[0].ids, [top.id, sub.id.clone()]);
    e.store.db_rows_restore(&t[0].ids).unwrap();
    // Deleted alone it is a line of its own.
    e.store.db_rows_delete(&[sub.id]).unwrap();
    assert_eq!(titles(&e, None), ["Book the van"]);
}

#[test]
fn rows_leave_after_the_chosen_days_and_with_empty_trash_and_live_rows_never() {
    let e = env(true);
    let c = database(&e, "Contacts");
    let (old, new, kept) = (add(&e, &c, "Old"), add(&e, &c, "New"), add(&e, &c, "Kept"));
    e.store
        .db_row_secret_set(&old.id, &pid(&c.schema, "Pin"), &pw("1234"))
        .unwrap();
    e.store
        .db_rows_delete(std::slice::from_ref(&old.id))
        .unwrap();
    e.advance(20 * DAY);
    e.store
        .db_rows_delete(std::slice::from_ref(&new.id))
        .unwrap();
    e.store.trash_purge_expired().unwrap();
    assert_eq!(titles(&e, None).len(), 2, "nothing is 30 days old yet");
    e.advance(11 * DAY);
    assert_eq!(e.store.trash_purge_expired().unwrap(), 1);
    assert_eq!(titles(&e, None), ["New"]);
    let secrets: i64 = e
        .db()
        .query_row("SELECT count(*) FROM secrets", [], |r| r.get(0))
        .unwrap();
    assert_eq!(secrets, 0, "the secret left with its row");

    let refused = e
        .store
        .trash_rows_purge(std::slice::from_ref(&kept.id))
        .unwrap_err();
    assert_eq!(refused.code(), "INVALID");
    assert_eq!(e.store.trash_empty(&e.workspace(), &NoProgress).unwrap(), 1);
    assert!(titles(&e, None).is_empty());
    assert!(e.store.db_row_get(&kept.id).is_ok());
}

#[test]
fn a_new_row_left_without_a_name_is_nothing_to_restore() {
    let e = env(false);
    let c = database(&e, "Tasks");
    let blank = e.store.db_row_create(RowCreate::new(&c.page.id)).unwrap();
    let worked_on = e.store.db_row_create(RowCreate::new(&c.page.id)).unwrap();
    e.advance(1_000);
    e.store
        .db_rows_update(vec![RowUpdate::one(
            &worked_on.id,
            &pid(&c.schema, "Points"),
            Some(CellValue::Number { v: Some(3.0) }),
        )])
        .unwrap();
    e.store
        .db_rows_delete(&[blank.id, worked_on.id.clone()])
        .unwrap();
    let t = e.store.trash_rows(&e.workspace(), None, None).unwrap();
    assert_eq!(t.len(), 1);
    assert_eq!(t[0].ids, [worked_on.id]);
    // Both leave with the rest.
    assert_eq!(e.store.trash_empty(&e.workspace(), &NoProgress).unwrap(), 2);
}

#[test]
fn rows_of_a_deleted_database_come_back_with_it() {
    let e = env(false);
    let c = database(&e, "Clients");
    let (a, _) = (add(&e, &c, "Meridian"), add(&e, &c, "Harbour"));
    e.store.db_rows_delete(std::slice::from_ref(&a.id)).unwrap();
    e.store
        .page_delete(std::slice::from_ref(&c.page.id))
        .unwrap();
    assert!(titles(&e, None).is_empty(), "the database itself is listed");
    e.store
        .page_restore(std::slice::from_ref(&c.page.id))
        .unwrap();
    assert_eq!(titles(&e, None), ["Meridian"]);
}
