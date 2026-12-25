//! Money and Investments as the setup makes them and as an older install becomes: currencies, everyday accounts in the
//! budget, and rows a tune-up may still change.

mod common;

use std::collections::BTreeMap;

use emp_store::NoProgress;
use emp_store::lifeapps::answers::Mode;
use emp_store::lifeapps::build::fp;
use emp_store::query::PropType;
use emp_store::query::model::{CellValue, RowDto};
use emp_store::repo::lifeapps::{InstallResult, LifeappInstall};
use serde_json::{Map, Value, json};

fn obj(v: Value) -> Map<String, Value> {
    v.as_object().cloned().unwrap_or_default()
}

fn install(e: &common::Env, app: &str, answers: Value) -> InstallResult {
    for id in ["us-federal-2026", "generic"] {
        let path = format!(
            "{}/../emp-finance/packs/tax/{id}.json",
            env!("CARGO_MANIFEST_DIR")
        );
        let src = std::fs::read_to_string(&path).unwrap();
        e.store
            .lifeapps_register_pack(id, serde_json::from_str(&src).unwrap());
    }
    e.store
        .lifeapp_install_in(
            &LifeappInstall {
                app_id: app.into(),
                answers: obj(answers),
                mode: Mode::Quick,
                disabled_keys: vec![],
                workspace_id: e.workspace(),
                sample_data: false,
            },
            None,
            &NoProgress,
        )
        .unwrap()
}

/// Rewrites a stored (unencrypted) JSON payload in place.
fn patch(conn: &rusqlite::Connection, table: &str, id: &str, f: impl FnOnce(&mut Value)) {
    let raw: Vec<u8> = conn
        .query_row(
            &format!("SELECT payload FROM {table} WHERE id = ?1"),
            [id],
            |r| r.get(0),
        )
        .unwrap();
    let mut v: Value = serde_json::from_slice(&raw).unwrap();
    f(&mut v);
    conn.execute(
        &format!("UPDATE {table} SET payload = ?2 WHERE id = ?1"),
        rusqlite::params![id, serde_json::to_vec(&v).unwrap()],
    )
    .unwrap();
}

#[test]
fn every_amount_of_investments_and_taxes_is_in_the_workspace_currency() {
    for base in ["EUR", "USD"] {
        let e = common::env(false);
        e.store
            .settings_set_vault(&json!({ "baseCurrency": base }))
            .unwrap();
        let mut seen = 0;
        for (app, answers) in [
            ("portfolio", json!({})),
            ("tax-organizer", json!({})),
            (
                "money-hq",
                json!({"currency": {"code": base, "numberFormat": "en-US", "monthStartDay": 1}}),
            ),
        ] {
            let r = install(&e, app, answers);
            for id in e.store.lifeapp_key_map(&r.instance_id).unwrap().values() {
                let Ok(schema) = e.store.db_get_schema(id) else {
                    continue;
                };
                for p in schema
                    .properties
                    .iter()
                    .filter(|p| p.kind == PropType::Money)
                {
                    seen += 1;
                    assert_eq!(
                        p.config.get("currency").and_then(Value::as_str),
                        Some(base),
                        "{app}: {} · {}",
                        schema.database.title,
                        p.name
                    );
                }
            }
        }
        assert!(seen > 15, "only {seen} money columns");
    }
}

struct Money {
    e: common::Env,
    r: InstallResult,
    keys: BTreeMap<String, String>,
    answers: Map<String, Value>,
}

impl Money {
    fn new(accounts: Value) -> Self {
        let e = common::env(false);
        let answers = json!({ "accounts": accounts });
        let r = install(&e, "money-hq", answers.clone());
        let keys = e.store.lifeapp_key_map(&r.instance_id).unwrap();
        Self {
            e,
            r,
            keys,
            answers: obj(answers),
        }
    }

    fn prop(&self, db: &str, key: &str) -> String {
        self.keys[&format!("{db}.prop:{key}")].clone()
    }

    fn accounts(&self) -> BTreeMap<String, RowDto> {
        let db = &self.keys["accounts"];
        let titles: BTreeMap<String, String> = self
            .e
            .store
            .db_row_titles(db)
            .unwrap()
            .into_iter()
            .collect();
        self.e
            .store
            .db_query_all(db, None)
            .unwrap()
            .into_iter()
            .map(|r| (titles[&r.id].clone(), r))
            .collect()
    }

    fn on_budget(&self) -> Vec<(String, bool)> {
        let p = self.prop("accounts", "on_budget");
        self.accounts()
            .into_iter()
            .map(|(n, r)| {
                let on = matches!(r.values.get(&p), Some(CellValue::Check { v: true }));
                (n, on)
            })
            .collect()
    }

    /// Makes the install look like 0.3.0's: row hashes with the currency of their amounts, no "To account" column, no
    /// upgrade level, and every account but the first off budget, as its wizard left them.
    fn age(&mut self) {
        let conn = self.e.db();
        let on = self.prop("accounts", "on_budget");
        let mut hashes = BTreeMap::new();
        for (name, mut r) in self.accounts() {
            r.values.insert(
                on.clone(),
                CellValue::Check {
                    v: name == "Checking",
                },
            );
            patch(&conn, "db_rows", &r.id, |v| {
                v["values"] = serde_json::to_value(&r.values).unwrap();
            });
            hashes.insert(r.id, fp::legacy_row(&r.values));
        }
        conn.execute(
            "DELETE FROM db_properties WHERE id = ?1",
            [&self.prop("recurring", "to_account")],
        )
        .unwrap();
        patch(&conn, "lifeapp_instances", &self.r.instance_id, |v| {
            v.as_object_mut().unwrap().remove("upgraded");
            for (id, h) in &hashes {
                v["fingerprints"][id]["values"] = json!(h);
            }
        });
        drop(conn);
        // Written behind the store's back: it reads its files again.
        self.e.reopen();
        self.e.store.unlock_device().unwrap();
    }
}

fn accounts() -> Value {
    json!([
        {"name": "Checking", "type": "checking", "balance": 1000, "onBudget": true},
        {"name": "Card", "type": "credit_card", "balance": 250, "onBudget": false},
        {"name": "Savings", "type": "savings", "balance": 5000},
        {"name": "House", "type": "mortgage", "balance": 200000, "onBudget": false}
    ])
}

#[test]
fn everyday_accounts_start_in_the_budget() {
    let mut m = Money::new(accounts());
    let want = |v: [(&str, bool); 4]| v.map(|(n, on)| (n.to_owned(), on)).to_vec();
    let expect = want([
        ("Card", true),
        ("Checking", true),
        ("House", false),
        ("Savings", true),
    ]);
    assert_eq!(m.on_budget(), expect);

    // An older install is brought to the same.
    m.age();
    assert_eq!(
        m.on_budget(),
        want([
            ("Card", false),
            ("Checking", true),
            ("House", false),
            ("Savings", false),
        ])
    );
    assert_eq!(m.e.store.lifeapp_upgrade_all().unwrap(), 1);
    assert_eq!(m.on_budget(), expect);
    let schema = m.e.store.db_get_schema(&m.keys["recurring"]).unwrap();
    assert_eq!(
        schema.database.roles.get("rec.to_account"),
        Some(&m.prop("recurring", "to_account"))
    );
}

#[test]
fn an_older_installs_untouched_rows_still_follow_a_tune_up() {
    let mut m = Money::new(accounts());
    m.age();
    m.e.store.lifeapp_upgrade_all().unwrap();
    let same =
        m.e.store
            .lifeapp_tuneup_preview(&m.r.instance_id, &m.answers)
            .unwrap();
    assert!(
        same.update.is_empty() && same.remove.is_empty(),
        "{:?} {:?}",
        same.update,
        same.remove
    );
    // A corrected balance is an update of the app's own row, not a clash with an edit nobody made.
    let mut a = m.answers.clone();
    a["accounts"][2]["balance"] = json!(5400);
    let d =
        m.e.store
            .lifeapp_tuneup_preview(&m.r.instance_id, &a)
            .unwrap();
    let u = d
        .update
        .iter()
        .find(|u| u.key == "accounts.row:Savings")
        .unwrap_or_else(|| panic!("Savings is not listed: {:?}", d.update));
    assert!(!u.conflict, "{u:?}");
}

/// An account you edited stays yours in a tune-up, but not in another currency: it would drop out of net worth.
#[test]
fn a_currency_tune_up_leaves_no_account_behind() {
    use emp_store::query::model::{RowCreate, RowUpdate};
    let m = Money::new(accounts());
    let store = &m.e.store;
    let cur = m.prop("accounts", "currency");
    let title = store
        .db_get_schema(&m.keys["accounts"])
        .unwrap()
        .database
        .primary_prop_id;
    let row = |name: &str, code: &str| {
        store
            .db_row_create(RowCreate {
                database_id: m.keys["accounts"].clone(),
                values: Some(BTreeMap::from([
                    (title.clone(), CellValue::text(name)),
                    (cur.clone(), CellValue::text(code)),
                ])),
                ..RowCreate::default()
            })
            .unwrap()
    };
    row("Mine", "usd");
    row("Holiday", "CHF");
    let edited = m.accounts()["Savings"].id.clone();
    store
        .db_rows_update(vec![RowUpdate::one(
            &edited,
            &m.prop("accounts", "institution"),
            Some(CellValue::text("My bank")),
        )])
        .unwrap();
    let mut a = m.answers.clone();
    a.insert(
        "currency".into(),
        json!({"code": "EUR", "numberFormat": "de-DE", "monthStartDay": 1}),
    );
    store
        .lifeapp_tuneup_apply(&m.r.instance_id, &a, &[], &NoProgress)
        .unwrap();
    let codes: BTreeMap<String, String> = m
        .accounts()
        .into_iter()
        .map(|(n, r)| {
            let c = r.values.get(&cur).map(emp_store::query::cells::plain_text);
            (n, c.unwrap_or_default())
        })
        .collect();
    for (name, code) in &codes {
        let want = if name == "Holiday" { "CHF" } else { "EUR" };
        assert_eq!(code, want, "{name}: {codes:?}");
    }
}
