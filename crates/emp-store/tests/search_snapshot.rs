//! The search index survives a lock as a sealed snapshot and resumes from it at the next unlock, re-indexing only
//! what changed (3c perf P1-5).

mod common;

use std::collections::BTreeMap;

use common::{PASSWORD, env, pw};
use emp_store::query::model::*;

fn hits(store: &emp_store::Store, q: &str) -> Vec<String> {
    let mut ids: Vec<String> = store
        .search_query(q, None, 20, 1)
        .unwrap()
        .hits
        .into_iter()
        .map(|h| h.id)
        .collect();
    ids.sort();
    ids
}

fn snapshot_rows(e: &common::Env) -> i64 {
    e.db()
        .query_row(
            "SELECT count(*) FROM kv WHERE ns = 'search.snapshot'",
            [],
            |r| r.get(0),
        )
        .unwrap()
}

fn unlock(e: &common::Env, encrypted: bool) {
    if encrypted {
        e.store.unlock(&pw(PASSWORD)).unwrap();
    } else {
        e.store.unlock_device().unwrap();
    }
    assert!(
        e.store
            .wait_index_ready(std::time::Duration::from_secs(10))
            .unwrap()
    );
}

fn run(encrypted: bool) {
    let mut e = env(encrypted);
    let a = e.page(None, "Kitchen remodel");
    e.save_text(&a, &["Order the walnut countertop", "Call the plumber"]);
    let b = e.page(None, "Trip ideas");
    e.save_text(&b, &["Lisbon in spring"]);
    let ws = e.workspace();
    let c = e
        .store
        .db_create(
            DbCreate::new(&ws, None, "Reading")
                .with_properties(vec![PropertySpec::new("Book", PropType::Title)]),
        )
        .unwrap();
    let title = c.schema.database.primary_prop_id.clone();
    e.store
        .db_rows_insert_bulk(
            &c.page.id,
            vec![BTreeMap::from([(
                title.clone(),
                CellValue::text("Middlemarch"),
            )])],
            None,
        )
        .unwrap();
    assert!(
        e.store
            .wait_index_ready(std::time::Duration::from_secs(10))
            .unwrap()
    );
    let walnut = hits(&e.store, "walnut");
    assert_eq!(walnut, vec![a.clone()]);

    // Lock: the snapshot is written (sealed in an encrypted vault).
    e.store.lock().unwrap();
    assert!(snapshot_rows(&e) >= 2, "meta and at least one chunk");
    if encrypted {
        let plain: i64 = e
            .db()
            .query_row(
                "SELECT count(*) FROM kv WHERE ns = 'search.snapshot' AND enc = 0",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(plain, 0, "the snapshot is sealed like every record");
    }

    // Unlock: the same answers from the snapshot (and the bulk-inserted row, which only a build indexes, is found
    // as after a full build).
    unlock(&e, encrypted);
    assert!(e.store.search_index_resumed().unwrap());
    assert_eq!(hits(&e.store, "walnut"), walnut);
    assert_eq!(hits(&e.store, "lisbon"), vec![b.clone()]);
    assert_eq!(hits(&e.store, "middlemarch").len(), 1);

    // An edit made in this session is in the next snapshot.
    e.save_text(&b, &["Porto in autumn"]);
    e.store.lock().unwrap();
    unlock(&e, encrypted);
    assert!(hits(&e.store, "lisbon").is_empty());
    assert_eq!(hits(&e.store, "porto"), vec![b.clone()]);

    // A change the snapshot did not see (here a page trashed behind its back while locked, in a plain vault) is
    // picked up at resume from the page's state.
    if !encrypted {
        e.store.lock().unwrap();
        e.db()
            .execute(
                "UPDATE pages SET deleted_at = 1, updated_at = updated_at + 1 WHERE id = ?1",
                [&a],
            )
            .unwrap();
        unlock(&e, encrypted);
        assert!(
            hits(&e.store, "walnut").is_empty(),
            "trashed pages are hidden"
        );
    }

    // After a close and reopen as well.
    e.reopen();
    unlock(&e, encrypted);
    assert!(e.store.search_index_resumed().unwrap());
    assert_eq!(hits(&e.store, "porto"), vec![b]);

    // A damaged snapshot is ignored: the index is built from the vault instead.
    e.store.lock().unwrap();
    e.db()
        .execute("DELETE FROM kv WHERE ns = 'search.snapshot' AND key <> (SELECT min(key) FROM kv WHERE ns = 'search.snapshot')", [])
        .unwrap();
    unlock(&e, encrypted);
    assert_eq!(hits(&e.store, "porto").len(), 1);
}

#[test]
fn the_index_resumes_from_its_snapshot_plain() {
    run(false);
}

#[test]
fn the_index_resumes_from_its_snapshot_encrypted() {
    run(true);
}

/// Unlock-to-index-ready with 5,000 pages of 12 paragraphs and 10,000 rows: resumed from the snapshot vs built from
/// scratch (3c perf P1-5). Ignored by default; run in release:
/// `cargo test -p emp-store --release --test search_snapshot -- --ignored --nocapture`.
#[test]
#[ignore = "benchmark"]
fn unlock_index_resume_vs_rebuild_bench() {
    for encrypted in [false, true] {
        let e = env(encrypted);
        let ws = e.workspace();
        for i in 0..5_000 {
            let paras: Vec<String> = (0..12)
                .map(|b| {
                    format!(
                        "Paragraph {b} of page {i}: meeting notes about the kitchen remodel, budget review, \
                         quarterly planning and travel ideas for the spring."
                    )
                })
                .collect();
            let refs: Vec<&str> = paras.iter().map(String::as_str).collect();
            let p = e.page(None, &format!("Page {i}"));
            e.save_text(&p, &refs);
        }
        let c = e
            .store
            .db_create(
                DbCreate::new(&ws, None, "Tasks")
                    .with_properties(vec![PropertySpec::new("Task", PropType::Title)]),
            )
            .unwrap();
        let title = c.schema.database.primary_prop_id.clone();
        for chunk in 0..10 {
            let rows: Vec<BTreeMap<String, CellValue>> = (0..1_000)
                .map(|k| {
                    BTreeMap::from([(
                        title.clone(),
                        CellValue::text(&format!(
                            "Task number {} with a longer title",
                            chunk * 1_000 + k
                        )),
                    )])
                })
                .collect();
            e.store.db_rows_insert_bulk(&c.page.id, rows, None).unwrap();
        }
        let t = std::time::Instant::now();
        e.store.lock().unwrap();
        let save = t.elapsed();
        let t = std::time::Instant::now();
        unlock(&e, encrypted);
        let resumed = t.elapsed();
        assert!(e.store.search_index_resumed().unwrap());
        e.store.lock().unwrap();
        e.db()
            .execute("DELETE FROM kv WHERE ns = 'search.snapshot'", [])
            .unwrap();
        let t = std::time::Instant::now();
        unlock(&e, encrypted);
        let rebuilt = t.elapsed();
        assert!(!e.store.search_index_resumed().unwrap());
        assert_eq!(hits(&e.store, "remodel").len(), 20, "search limit");
        println!(
            "encrypted={encrypted}: 5,000 pages + 10,000 rows: snapshot saved at lock in {save:?}; unlock → index \
             ready: resumed {resumed:?}, rebuilt from scratch {rebuilt:?}"
        );
    }
}
