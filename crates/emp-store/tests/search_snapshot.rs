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

/// A smaller snapshot replaces every chunk of a larger one, and a permanent delete drops the snapshot at once (it
/// must not keep the purged text in the vault until the next lock).
fn stale_chunks_and_purges(encrypted: bool) {
    let mut e = env(encrypted);
    let mut pages = Vec::new();
    for i in 0..12 {
        let p = e.page(None, &format!("Notes {i}"));
        e.save_text(
            &p,
            &[&format!(
                "Quarterly planning note number {i} about the zeppelin{i} hangar"
            )],
        );
        pages.push(p);
    }
    assert!(
        e.store
            .wait_index_ready(std::time::Duration::from_secs(10))
            .unwrap()
    );
    // Tiny chunks: many entries.
    emp_store::search::service::set_snapshot_chunk_size_for_tests(64);
    e.store.lock().unwrap();
    let many = snapshot_rows(&e);
    assert!(many > 4, "{many} entries");
    unlock(&e, encrypted);
    assert!(e.store.search_index_resumed().unwrap());
    // Big chunks: one entry and the meta; the old chunks are gone.
    emp_store::search::service::set_snapshot_chunk_size_for_tests(usize::MAX);
    e.save_text(&pages[0], &["Zeppelin0 hangar moved"]);
    e.store.lock().unwrap();
    assert_eq!(snapshot_rows(&e), 2, "meta and one chunk");

    // A purge drops the saved snapshot right away; the next lock saves one without the purged page.
    unlock(&e, encrypted);
    assert_eq!(hits(&e.store, "zeppelin5"), vec![pages[5].clone()]);
    e.store
        .page_delete(std::slice::from_ref(&pages[5]))
        .unwrap();
    e.store.page_purge(std::slice::from_ref(&pages[5])).unwrap();
    assert_eq!(snapshot_rows(&e), 0);
    assert!(hits(&e.store, "zeppelin5").is_empty());
    e.store.lock().unwrap();
    assert_eq!(snapshot_rows(&e), 2);
    e.reopen();
    unlock(&e, encrypted);
    assert!(e.store.search_index_resumed().unwrap());
    assert!(hits(&e.store, "zeppelin5").is_empty());
    assert_eq!(hits(&e.store, "zeppelin6"), vec![pages[6].clone()]);
}

/// A session that ends in a crash or a kill never reaches the save at lock or close: after a full build the index
/// is saved at once, so the next start resumes from it (3c perf P1-5).
#[test]
fn a_full_build_saves_the_index_without_waiting_for_a_lock() {
    for encrypted in [false, true] {
        let e = env(encrypted);
        let a = e.page(None, "Kitchen remodel");
        e.save_text(&a, &["Order the walnut countertop"]);
        e.store.lock().unwrap();
        // No snapshot: the next unlock builds from scratch.
        e.db()
            .execute("DELETE FROM kv WHERE ns = 'search.snapshot'", [])
            .unwrap();
        unlock(&e, encrypted);
        assert!(!e.store.search_index_resumed().unwrap());
        assert!(
            snapshot_rows(&e) >= 2,
            "saved right after the build, before any lock or close"
        );
        assert_eq!(hits(&e.store, "walnut"), vec![a]);
    }
}

/// Reopens `e`'s vault with the post-unlock jobs deferred for two minutes (as the app does until its first screen
/// settles) and unlocks it.
fn reopen_deferred(e: &mut common::Env) {
    let dir = e.vault_dir();
    e.store.close().unwrap();
    let mut o = e.opts();
    o.background_indexing = true;
    o.defer_background = Some(std::time::Duration::from_secs(120));
    e.store = emp_store::Store::open(&dir, o).unwrap();
    e.store.unlock_device().unwrap();
}

/// The post-unlock jobs wait for the first screen to settle; a search starts them at once instead of postponing
/// them (3c perf P1-5).
#[test]
fn a_search_starts_the_deferred_index_build() {
    let mut e = env(false);
    let a = e.page(None, "Kitchen remodel");
    e.save_text(&a, &["Order the walnut countertop"]);
    reopen_deferred(&mut e);
    // Nothing started yet: the jobs wait for `background_go` (two minutes at most). Watched for 200 ms without
    // asking `search_status`, which would itself start them (see the palette test below); a one-page build that had
    // started would be done long before.
    assert!(
        !e.store
            .wait_index_ready(std::time::Duration::from_millis(200))
            .unwrap(),
        "the deferred build must not start on its own"
    );
    // The first query (the index is not ready: it answers with what it has) starts them. It reads readiness before it
    // starts the build, and nothing else has started it, so this holds however the threads are scheduled.
    let first = e.store.search_query("walnut", None, 20, 1).unwrap();
    assert!(!first.index_ready);
    assert!(
        e.store
            .wait_index_ready(std::time::Duration::from_secs(20))
            .unwrap(),
        "the build started on the search, long before the two-minute fallback"
    );
    assert_eq!(hits(&e.store, "walnut"), vec![a]);
    e.store.lock().unwrap();
    e.store.wait_background();
}

/// The palette asks whether the index is ready when it opens; that question starts the deferred build too.
#[test]
fn the_palette_status_check_starts_the_deferred_index_build() {
    let mut e = env(false);
    let a = e.page(None, "Kitchen remodel");
    e.save_text(&a, &["Order the walnut countertop"]);
    reopen_deferred(&mut e);
    assert!(
        !e.store
            .wait_index_ready(std::time::Duration::from_millis(200))
            .unwrap(),
        "the deferred build must not start on its own"
    );
    // Its answer may already say ready (a one-page build can finish between the start and the answer), so only what
    // follows is asserted: the build runs now, not after the two-minute fallback.
    e.store.search_status().unwrap();
    assert!(
        e.store
            .wait_index_ready(std::time::Duration::from_secs(20))
            .unwrap(),
        "the build started on the status check, long before the two-minute fallback"
    );
    assert_eq!(hits(&e.store, "walnut"), vec![a]);
    e.store.lock().unwrap();
    e.store.wait_background();
}

#[test]
fn snapshots_leave_no_stale_chunks_and_purges_drop_them() {
    stale_chunks_and_purges(false);
    stale_chunks_and_purges(true);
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
