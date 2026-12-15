//! Write paths stay sub-linear in the database size (3c perf M6): duplicating a batch of rows, appending a bulk
//! insert and moving rows no longer read every sort key of the database once per row. These run in the normal test
//! suite (debug build) with generous bounds; before the fix, duplicating 500 rows of a 20,000-row database took
//! minutes in a debug build.

mod common;

use std::collections::BTreeMap;
use std::time::{Duration, Instant};

use common::env;
use emp_store::query::model::*;

fn rows(title: &str, from: usize, n: usize) -> Vec<BTreeMap<String, CellValue>> {
    (from..from + n)
        .map(|k| BTreeMap::from([(title.to_owned(), CellValue::text(&format!("Row {k}")))]))
        .collect()
}

#[test]
fn duplicating_a_batch_in_a_large_database_is_fast_and_keeps_each_copy_after_its_original() {
    let e = env(false);
    let ws = e.workspace();
    let c = e
        .store
        .db_create(
            DbCreate::new(&ws, None, "Big")
                .with_properties(vec![PropertySpec::new("Name", PropType::Title)]),
        )
        .unwrap();
    let db = c.page.id.clone();
    let title = c.schema.database.primary_prop_id.clone();
    for chunk in 0..20 {
        e.store
            .db_rows_insert_bulk(&db, rows(&title, chunk * 1_000, 1_000), None)
            .unwrap();
    }
    let all = e.store.db_query_all(&db, None).unwrap();
    assert_eq!(all.len(), 20_000);
    // Every 40th row: 500 originals spread over the whole database.
    let picked: Vec<String> = all.iter().step_by(40).map(|r| r.id.clone()).collect();
    assert_eq!(picked.len(), 500);
    let t = Instant::now();
    let copies = e.store.db_rows_duplicate(&picked).unwrap();
    let took = t.elapsed();
    assert_eq!(copies.len(), 500);
    assert!(
        took < Duration::from_secs(20),
        "duplicating 500 of 20,000 rows took {took:?}"
    );
    // Each copy sits right after its original, and the copies carry the original's title.
    let after = e.store.db_query_all(&db, None).unwrap();
    assert_eq!(after.len(), 20_500);
    let pos: BTreeMap<&str, usize> = after
        .iter()
        .enumerate()
        .map(|(i, r)| (r.id.as_str(), i))
        .collect();
    for (orig, copy) in picked.iter().zip(&copies) {
        assert_eq!(pos[copy.id.as_str()], pos[orig.as_str()] + 1);
        assert_eq!(
            copy.values.get(&title),
            after[pos[orig.as_str()]].values.get(&title)
        );
    }

    // A bulk append lands after the last row (one index seek for the last key).
    let t = Instant::now();
    let added = e
        .store
        .db_rows_insert_bulk(&db, rows(&title, 90_000, 500), None)
        .unwrap();
    assert!(t.elapsed() < Duration::from_secs(20));
    let last = e.store.db_query_all(&db, None).unwrap();
    assert_eq!(last.len(), 21_000);
    assert_eq!(last[20_500].id, added[0]);
    assert_eq!(
        last.last().map(|r| r.id.as_str()),
        added.last().map(String::as_str)
    );

    // Moving rows: the moved block goes after the anchor, in the given order.
    let moving: Vec<String> = last
        .iter()
        .skip(100)
        .take(50)
        .map(|r| r.id.clone())
        .collect();
    let anchor = last[10_000].id.clone();
    e.store
        .db_rows_move(&moving, None, Some(&anchor), None)
        .unwrap();
    let moved = e.store.db_query_all(&db, None).unwrap();
    let at = moved.iter().position(|r| r.id == anchor).unwrap();
    let block: Vec<&str> = moved[at + 1..at + 51]
        .iter()
        .map(|r| r.id.as_str())
        .collect();
    assert_eq!(block, moving.iter().map(String::as_str).collect::<Vec<_>>());
}
