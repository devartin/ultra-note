//! A cold rows snapshot marks exactly the rows that have a body (fix 2C: `has_body` is read with each row, from a
//! probe of `page_docs`, instead of a pass of its own before the read), on the parallel decode path (a database over
//! 2,000 rows) and the single-threaded one, in a plain and an encrypted vault.

mod common;

use std::collections::{BTreeMap, BTreeSet};

use common::{PASSWORD, doc_of, env, pw};
use emp_store::model::DocOwnerKind;
use emp_store::query::model::*;

fn rows_db(e: &common::Env, name: &str, n: usize) -> (String, Vec<String>) {
    let ws = e.workspace();
    let c = e
        .store
        .db_create(DbCreate::new(&ws, None, name).with_properties(vec![
            PropertySpec::new("Name", PropType::Title),
            PropertySpec::new("Points", PropType::Number),
        ]))
        .unwrap();
    let title = c.schema.property_named("Name").unwrap().id.clone();
    let points = c.schema.property_named("Points").unwrap().id.clone();
    let rows: Vec<BTreeMap<String, CellValue>> = (0..n)
        .map(|k| {
            BTreeMap::from([
                (title.clone(), CellValue::text(&format!("Row {k}"))),
                (points.clone(), CellValue::Number { v: Some(k as f64) }),
            ])
        })
        .collect();
    let ids = e.store.db_rows_insert_bulk(&c.page.id, rows, None).unwrap();
    (c.page.id, ids)
}

fn with_body(snapshot: &[RowDto]) -> BTreeSet<String> {
    snapshot
        .iter()
        .filter(|r| r.has_body)
        .map(|r| r.id.clone())
        .collect()
}

fn check(encrypted: bool) {
    let e = env(encrypted);
    let (big, big_ids) = rows_db(&e, "Big", 2_300);
    let (small, small_ids) = rows_db(&e, "Small", 6);
    // Bodies on a few rows of each, spread over the read (first, middle, last batch of the big one).
    let mut want_big = BTreeSet::new();
    for &k in &[0usize, 777, 1_999, 2_299] {
        e.store
            .page_save_doc(&big_ids[k], DocOwnerKind::Row, doc_of(&["Notes"]), 0)
            .unwrap();
        want_big.insert(big_ids[k].clone());
    }
    e.store
        .page_save_doc(&small_ids[3], DocOwnerKind::Row, doc_of(&["Notes"]), 0)
        .unwrap();
    let want_small = BTreeSet::from([small_ids[3].clone()]);
    // A page with a body of its own changes nothing for either database.
    let page = e.page(None, "Plain page");
    e.save_text(&page, &["Hello"]);

    // A cold session: nothing cached from the writes above.
    e.store.lock().unwrap();
    if encrypted {
        e.store.unlock(&pw(PASSWORD)).unwrap();
    } else {
        e.store.unlock_device().unwrap();
    }
    let (rows, _) = e.store.db_rows_snapshot(&big).unwrap();
    assert_eq!(rows.len(), 2_300);
    assert_eq!(
        rows.iter().map(|r| r.id.clone()).collect::<Vec<_>>(),
        big_ids,
        "rows keep their order"
    );
    assert_eq!(with_body(&rows), want_big);
    let (rows, _) = e.store.db_rows_snapshot(&small).unwrap();
    assert_eq!(rows.len(), 6);
    assert_eq!(with_body(&rows), want_small);
}

#[test]
fn cold_snapshot_marks_rows_with_a_body_plain() {
    check(false);
}

#[test]
fn cold_snapshot_marks_rows_with_a_body_encrypted() {
    check(true);
}
