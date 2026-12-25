//! Timing for the database read paths apps lean on (1.0 brief §5). Ignored by default; run in release:
//! `cargo test -p emp-store --release --test docs_db_perf -- --ignored --nocapture`.
//!
//! `db_query_all` cold is what Money's Overview pays after unlock or after any write to the transactions
//! (`db::all_rows` → `Ledger::load`): decode every row, run the view, build one `RowDto` per row. "First after
//! unlock" reopens the vault (fresh session, empty caches; the tests run the post-unlock jobs inline). The whole
//! Overview on an encrypted vault, with those jobs running alongside as in the app, is measured by emp-app's
//! `money_overview_encrypted_bench`.

mod common;

use std::collections::BTreeMap;
use std::time::Instant;

use common::{PASSWORD, env, pw};
use emp_store::query::model::*;
use serde_json::json;

fn ms(t: Instant) -> f64 {
    t.elapsed().as_secs_f64() * 1000.0
}

fn run(encrypted: bool, n: usize) {
    let mut e = env(encrypted);
    let ws = e.workspace();
    let c = e
        .store
        .db_create(
            DbCreate::new(&ws, None, "Transactions").with_properties(vec![
                PropertySpec::new("Date", PropType::Date),
                PropertySpec::new("Amount", PropType::Money)
                    .with_config(json!({ "currency": "USD" })),
                PropertySpec::new("Account", PropType::Text),
                PropertySpec::new("Category", PropType::Text),
                PropertySpec::new("Cleared", PropType::Checkbox),
                PropertySpec::new("Notes", PropType::Text),
            ]),
        )
        .unwrap();
    let s = &c.schema;
    let db = c.page.id.clone();
    let p = |name: &str| s.property_named(name).unwrap().id.clone();
    let title = s.database.primary_prop_id.clone();
    let (date, amount, account, category, cleared) = (
        p("Date"),
        p("Amount"),
        p("Account"),
        p("Category"),
        p("Cleared"),
    );
    for chunk in 0..n.div_ceil(1_000) {
        let rows: Vec<BTreeMap<String, CellValue>> = (0..1_000)
            .map(|i| {
                let k = chunk * 1_000 + i;
                BTreeMap::from([
                    (
                        title.clone(),
                        CellValue::text(&format!("Payee {}", k % 300)),
                    ),
                    (
                        date.clone(),
                        CellValue::Date {
                            v: Some(DateValue {
                                start: format!("2025-{:02}-{:02}", k % 12 + 1, k % 28 + 1),
                                end: None,
                                time: false,
                                tz: None,
                            }),
                        },
                    ),
                    (
                        amount.clone(),
                        CellValue::Money {
                            v: Some(format!("-{}.{:02}", k % 900, k % 100)),
                            cur: "USD".into(),
                        },
                    ),
                    (account.clone(), CellValue::text("Checking")),
                    (
                        category.clone(),
                        CellValue::text(&format!("Category {}", k % 40)),
                    ),
                    (cleared.clone(), CellValue::Check { v: k % 2 == 0 }),
                ])
            })
            .collect();
        e.store.db_rows_insert_bulk(&db, rows, None).unwrap();
    }
    // Cold: the first read after a write (the world cache is keyed by data_rev).
    let t = Instant::now();
    let rows = e.store.db_query_all(&db, None).unwrap();
    let first = ms(t);
    assert_eq!(rows.len(), n.div_ceil(1_000) * 1_000);
    // More cold reads: a property rename moves schema_rev, so every row is decoded again. Best and median of 7.
    let mut colds = Vec::new();
    for i in 0..7 {
        e.store
            .db_property_update(
                &cleared,
                PropertyPatch {
                    name: Some(format!("Cleared {i}")),
                    ..Default::default()
                },
            )
            .unwrap();
        let t = Instant::now();
        let _ = e.store.db_query_all(&db, None).unwrap();
        colds.push(ms(t));
    }
    colds.sort_by(f64::total_cmp);
    let cold = colds[3];
    let best = colds[0];
    let t = Instant::now();
    let _ = e.store.db_query_all(&db, None).unwrap();
    let warm = ms(t);
    // A one-row edit, then the next full read (Money after categorising one transaction).
    e.store
        .db_rows_update(vec![RowUpdate::one(
            &rows[0].id,
            &category,
            Some(CellValue::text("Groceries")),
        )])
        .unwrap();
    let t = Instant::now();
    let _ = e.store.db_query_all(&db, None).unwrap();
    let after_edit = ms(t);
    // After unlock: a fresh session (empty caches), the vault file read back from disk.
    let mut unlocked = Vec::new();
    for _ in 0..3 {
        e.reopen();
        if encrypted {
            e.store.unlock(&pw(PASSWORD)).unwrap();
        } else {
            e.store.unlock_device().unwrap();
        }
        let t = Instant::now();
        let _ = e.store.db_query_all(&db, None).unwrap();
        unlocked.push(ms(t));
    }
    println!(
        "db_query_all {} rows, encrypted={encrypted}: first {first:.1} ms, cold median {cold:.1} ms (best {best:.1}), warm {warm:.1} ms, after a one-row edit {after_edit:.1} ms, first after unlock {unlocked:.1?} ms",
        rows.len()
    );
}

#[test]
#[ignore = "benchmark"]
fn query_all_twenty_thousand_rows() {
    run(false, 20_000);
    run(true, 20_000);
}
