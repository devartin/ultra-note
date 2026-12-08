//! `db_rows_warm` decodes databases into the session cache ahead of their snapshots, and snapshots taken after it,
//! or while another thread decodes a database they link to, are exactly the cold ones: same rows, same order, same
//! relation and rollup values (fix round 2C: Money's cold ledger build decodes the databases the transactions link
//! to on one thread while the transactions are decoded on another). A database over 2,000 rows takes the parallel
//! decode and materialise paths, whose work is now handed out in chunks as threads come free.

mod common;

use std::collections::BTreeMap;

use common::{PASSWORD, env, pw};
use emp_store::query::model::*;
use serde_json::json;

struct Dbs {
    txns: String,
    txn_ids: Vec<String>,
    payees: String,
}

fn setup(e: &common::Env, n: usize) -> Dbs {
    let ws = e.workspace();
    let payees = e
        .store
        .db_create(
            DbCreate::new(&ws, None, "Payees")
                .with_properties(vec![PropertySpec::new("Name", PropType::Title)]),
        )
        .unwrap();
    let txns = e
        .store
        .db_create(
            DbCreate::new(&ws, None, "Transactions").with_properties(vec![
                PropertySpec::new("Name", PropType::Title),
                PropertySpec::new("Amount", PropType::Number),
            ]),
        )
        .unwrap();
    let (pdb, tdb) = (payees.page.id.clone(), txns.page.id.clone());
    let rel = e
        .store
        .db_property_create(
            &tdb,
            "Payee",
            PropType::Relation,
            json!({"targetDatabaseId": pdb, "dual": {}})
                .as_object()
                .cloned(),
            None,
        )
        .unwrap();
    let dual = rel.config["dual"]["propertyId"]
        .as_str()
        .unwrap()
        .to_owned();
    let amount = txns.schema.property_named("Amount").unwrap().id.clone();
    // A derived column on the linked database: its values come from the transactions' world.
    e.store
        .db_property_create(
            &pdb,
            "Spent",
            PropType::Rollup,
            json!({"relationPropId": dual, "targetPropId": amount, "fn": "sum"})
                .as_object()
                .cloned(),
            None,
        )
        .unwrap();
    let ptitle = payees.schema.property_named("Name").unwrap().id.clone();
    let payee_ids = e
        .store
        .db_rows_insert_bulk(
            &pdb,
            (0..6)
                .map(|k| BTreeMap::from([(ptitle.clone(), CellValue::text(&format!("Payee {k}")))]))
                .collect(),
            None,
        )
        .unwrap();
    let ttitle = txns.schema.property_named("Name").unwrap().id.clone();
    let rows: Vec<BTreeMap<String, CellValue>> = (0..n)
        .map(|k| {
            BTreeMap::from([
                (ttitle.clone(), CellValue::text(&format!("Txn {k}"))),
                (amount.clone(), CellValue::Number { v: Some(k as f64) }),
                (
                    rel.id.clone(),
                    CellValue::Relation {
                        v: vec![payee_ids[k % payee_ids.len()].clone()],
                    },
                ),
            ])
        })
        .collect();
    let txn_ids = e.store.db_rows_insert_bulk(&tdb, rows, None).unwrap();
    Dbs {
        txns: tdb,
        txn_ids,
        payees: pdb,
    }
}

/// A session with nothing decoded.
fn cold(e: &common::Env, encrypted: bool) {
    e.store.lock().unwrap();
    if encrypted {
        e.store.unlock(&pw(PASSWORD)).unwrap();
    } else {
        e.store.unlock_device().unwrap();
    }
}

fn check(encrypted: bool) {
    let e = env(encrypted);
    let d = setup(&e, 2_300);

    cold(&e, encrypted);
    let (want_txns, _) = e.store.db_rows_snapshot(&d.txns).unwrap();
    let (want_payees, _) = e.store.db_rows_snapshot(&d.payees).unwrap();
    assert_eq!(
        want_txns.iter().map(|r| r.id.clone()).collect::<Vec<_>>(),
        d.txn_ids,
        "rows keep their order"
    );
    assert_eq!(want_payees.len(), 6);

    // Warmed first (an id that names no database is skipped), then read: the same rows.
    cold(&e, encrypted);
    e.store
        .db_rows_warm(&[d.payees.as_str(), "no-such-database", d.txns.as_str()])
        .unwrap();
    assert_eq!(e.store.db_rows_snapshot(&d.payees).unwrap().0, want_payees);
    assert_eq!(e.store.db_rows_snapshot(&d.txns).unwrap().0, want_txns);

    // As a cold ledger build reads them: the transactions on one thread, the linked database warmed and read on
    // another while they are decoded.
    for _ in 0..3 {
        cold(&e, encrypted);
        let (txns, payees) = std::thread::scope(|sc| {
            let txns = sc.spawn(|| e.store.db_rows_snapshot(&d.txns).unwrap().0);
            e.store.db_rows_warm(&[d.payees.as_str()]).unwrap();
            let payees = e.store.db_rows_snapshot(&d.payees).unwrap().0;
            (txns.join().unwrap(), payees)
        });
        assert_eq!(txns, want_txns);
        assert_eq!(payees, want_payees);
    }

    // A locked vault has nothing to decode into.
    e.store.lock().unwrap();
    assert!(e.store.db_rows_warm(&[d.payees.as_str()]).is_err());
}

#[test]
fn warmed_and_concurrent_snapshots_match_cold_ones_plain() {
    check(false);
}

#[test]
fn warmed_and_concurrent_snapshots_match_cold_ones_encrypted() {
    check(true);
}
