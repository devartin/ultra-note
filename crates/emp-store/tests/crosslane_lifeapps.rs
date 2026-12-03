//! Wave 3c cross-lane leftovers in the apps: unpriced holdings count at average cost in Investments' metrics (so the
//! cash-drag, drift and concentration insights don't fire offline), the instance says whether its sample rows are
//! there (the app menu offers Add or Remove), and uninstalling with "keep" leaves the hub where it was.

mod common;

use common::env;
use emp_store::NoProgress;
use emp_store::lifeapps::answers::Mode;
use emp_store::query::config::HasConfig;
use emp_store::query::model::{CellValue, DateValue, RowCreate};
use emp_store::repo::lifeapps::LifeappInstall;
use serde_json::{Map, Value, json};

fn obj(v: Value) -> Map<String, Value> {
    v.as_object().cloned().unwrap_or_default()
}

fn install(e: &common::Env, app: &str, answers: Value, sample: bool) -> String {
    e.store
        .lifeapp_install_in(
            &LifeappInstall {
                app_id: app.into(),
                answers: obj(answers),
                mode: Mode::Quick,
                disabled_keys: vec![],
                workspace_id: e.workspace(),
                sample_data: sample,
            },
            None,
            &NoProgress,
        )
        .unwrap_or_else(|err| panic!("{app}: {err}"))
        .instance_id
}

fn create(e: &common::Env, db: &str, values: Vec<(String, CellValue)>) -> String {
    e.store
        .db_row_create(RowCreate {
            database_id: db.into(),
            values: Some(values.into_iter().collect()),
            ..RowCreate::default()
        })
        .unwrap()
        .id
}

/// The id of the option of `prop` whose name is `name` (case-insensitive).
fn option(e: &common::Env, db: &str, prop: &str, name: &str) -> String {
    let schema = e.store.db_get_schema(db).unwrap();
    let p = schema.properties.iter().find(|p| p.id == prop).unwrap();
    p.select_options()
        .into_iter()
        .find(|o| o.name.eq_ignore_ascii_case(name) || o.id == name)
        .unwrap_or_else(|| panic!("no option {name} on {}", p.name))
        .id
}

#[test]
fn unpriced_holdings_count_at_average_cost() {
    for encrypted in [false, true] {
        let e = env(encrypted);
        let inst = install(
            &e,
            "portfolio",
            json!({
                "accounts": [{"name": "Brokerage", "broker": "Sample", "currency": "USD", "type": "taxable", "taxTreatment": "taxable"}]
            }),
            false,
        );
        let k = e.store.lifeapp_key_map(&inst).unwrap();
        let p = |db: &str, key: &str| k[&format!("{db}.prop:{key}")].clone();
        let acct = e
            .store
            .db_row_titles(&k["inv_accounts"])
            .unwrap()
            .into_iter()
            .next()
            .map(|(id, _)| id)
            .unwrap();
        // Two funds bought, never quoted (no network here): no last price.
        let mut secs = Vec::new();
        for (name, ticker, class) in [
            ("Total market", "VTI:ARCX", "us_equity"),
            ("Bonds", "BND:XNAS", "bonds"),
        ] {
            let class = option(&e, &k["securities"], &p("securities", "class"), class);
            secs.push(create(
                &e,
                &k["securities"],
                vec![
                    (p("securities", "name"), CellValue::text(name)),
                    (
                        p("securities", "ticker"),
                        CellValue::Ticker {
                            v: Some(ticker.into()),
                        },
                    ),
                    (
                        p("securities", "class"),
                        CellValue::Select { v: Some(class) },
                    ),
                ],
            ));
        }
        let buy = option(&e, &k["inv_txns"], &p("inv_txns", "type"), "buy");
        for (sec, qty, price) in [(&secs[0], 10.0, 200.0), (&secs[1], 30.0, 50.0)] {
            create(
                &e,
                &k["inv_txns"],
                vec![
                    (p("inv_txns", "name"), CellValue::text("Buy")),
                    (
                        p("inv_txns", "date"),
                        CellValue::Date {
                            v: Some(DateValue {
                                start: "2026-06-01".into(),
                                end: None,
                                time: false,
                                tz: None,
                            }),
                        },
                    ),
                    (
                        p("inv_txns", "type"),
                        CellValue::Select {
                            v: Some(buy.clone()),
                        },
                    ),
                    (
                        p("inv_txns", "security"),
                        CellValue::Relation {
                            v: vec![sec.clone()],
                        },
                    ),
                    (
                        p("inv_txns", "account"),
                        CellValue::Relation {
                            v: vec![acct.clone()],
                        },
                    ),
                    (p("inv_txns", "qty"), CellValue::Number { v: Some(qty) }),
                    (
                        p("inv_txns", "price"),
                        CellValue::Money {
                            v: Some(format!("{price:.2}")),
                            cur: "USD".into(),
                        },
                    ),
                    (
                        p("inv_txns", "amount"),
                        CellValue::Money {
                            v: Some(format!("{:.2}", -(qty * price))),
                            cur: "USD".into(),
                        },
                    ),
                ],
            );
        }
        let names: Vec<String> = [
            "total_value",
            "taxable_losses",
            "unrealized",
            "max_position_pct",
        ]
        .iter()
        .map(|s| (*s).to_owned())
        .collect();
        let m = e.store.lifeapp_metrics(&inst, &names).unwrap();
        let num = |n: &str| {
            m[n].value
                .as_f64()
                .unwrap_or_else(|| panic!("{n}: {:?}", m[n]))
        };
        // Valued at what they cost (2,000 + 1,500), not at zero.
        assert!(
            (num("total_value") - 3500.0).abs() < 1e-6,
            "{:?}",
            m["total_value"]
        );
        assert!(
            m["total_value"]
                .math
                .iter()
                .any(|l| l.source.as_deref() == Some("qty × average cost (no price yet)")),
            "{:?}",
            m["total_value"].math
        );
        // No price is no loss: nothing to harvest, and no gain or loss either.
        assert!(
            num("taxable_losses").abs() < 1e-6,
            "{:?}",
            m["taxable_losses"]
        );
        assert!(num("unrealized").abs() < 1e-6, "{:?}", m["unrealized"]);
        // The largest position is its real share of the portfolio (2,000 of 3,500), not 100% or a division by zero.
        let max = num("max_position_pct");
        assert!((max - 2000.0 / 3500.0).abs() < 1e-3, "{max}");
        // And no concentration or cash insight fires on unpriced positions alone.
        let fired: Vec<String> = e
            .store
            .lifeapp_insights(Some(&inst))
            .unwrap()
            .into_iter()
            .map(|i| i.rule_id)
            .collect();
        assert!(
            !fired
                .iter()
                .any(|r| r.contains("cash") || r.contains("harvest")),
            "{fired:?}"
        );
    }
}

#[test]
fn sample_data_flag_and_keep_on_uninstall() {
    let e = env(false);
    let ws = e.workspace();
    let inst = install(
        &e,
        "habits",
        json!({"pick": [{"name": "Read", "type": "yes_no", "schedule": "daily"}]}),
        false,
    );
    let one = |e: &common::Env| {
        e.store
            .lifeapp_instances(&ws)
            .unwrap()
            .into_iter()
            .find(|i| i.id == inst)
            .unwrap()
    };
    // A fresh install without sample rows: the menu offers "Add sample data" only.
    assert!(!one(&e).has_sample_data);
    let on = e.store.lifeapp_sample_data(&inst, true).unwrap();
    assert!(on.rows > 0);
    assert!(one(&e).has_sample_data);
    // Adding again does not double them.
    assert_eq!(e.store.lifeapp_sample_data(&inst, true).unwrap().rows, 0);
    let off = e.store.lifeapp_sample_data(&inst, false).unwrap();
    assert_eq!(off.rows, on.rows);
    assert!(!one(&e).has_sample_data);

    // Sample rows deleted by hand: the flag follows the rows that are still there, so the menu offers "Add sample
    // data" again (not "Remove sample data" that removes nothing), and adding works.
    let all_rows = |e: &common::Env| -> Vec<String> {
        let mut out = Vec::new();
        for id in e.store.lifeapp_key_map(&inst).unwrap().values() {
            if let Ok(rows) = e.store.db_row_titles(id) {
                out.extend(rows.into_iter().map(|(id, _)| id));
            }
        }
        out.sort();
        out.dedup();
        out
    };
    let before = all_rows(&e);
    let on = e.store.lifeapp_sample_data(&inst, true).unwrap();
    let sample: Vec<String> = all_rows(&e)
        .into_iter()
        .filter(|id| !before.contains(id))
        .collect();
    assert_eq!(sample.len(), on.rows);
    // One deleted by hand: removing counts only the rows still there.
    e.store.db_rows_delete(&sample[..1]).unwrap();
    assert!(one(&e).has_sample_data);
    assert_eq!(
        e.store.lifeapp_sample_data(&inst, false).unwrap().rows,
        on.rows - 1
    );
    // All of them deleted by hand: no sample data any more, and adding brings them back.
    let on = e.store.lifeapp_sample_data(&inst, true).unwrap();
    assert!(on.rows > 0);
    let sample: Vec<String> = all_rows(&e)
        .into_iter()
        .filter(|id| !before.contains(id))
        .collect();
    e.store.db_rows_delete(&sample).unwrap();
    assert!(!one(&e).has_sample_data);
    let again = e.store.lifeapp_sample_data(&inst, true).unwrap();
    assert_eq!(again.rows, on.rows);
    assert!(one(&e).has_sample_data);
    assert_eq!(
        e.store.lifeapp_sample_data(&inst, false).unwrap().rows,
        again.rows
    );
    assert!(!one(&e).has_sample_data);

    // Uninstall keeping content: the hub stays where it was (not in Trash), an ordinary page with its pages.
    let root = one(&e).root_page_id;
    e.store.lifeapp_uninstall(&inst, true).unwrap();
    let hub = e.store.page_get(&root).unwrap().meta;
    assert!(hub.deleted_at.is_none());
    assert!(hub.app_instance_id.is_none());
    assert!(e.store.trash_list(&ws, None).unwrap().is_empty());
}
