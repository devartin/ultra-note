//! Apps round 5: a tune-up on a later day with the same answers lists nothing and changes nothing, and one that
//! changes something else never re-stamps a habit's Started or a schedule's first day (r5-apps-today).

mod common;

use std::collections::BTreeSet;

use emp_store::NoProgress;
use emp_store::Store;
use emp_store::lifeapps::answers::Mode;
use emp_store::lifeapps::plan::PlanDiff;
use emp_store::query::model::{CellValue, DateValue, RowUpdate};
use emp_store::repo::lifeapps::{InstallResult, LifeappInstall};
use serde_json::{Map, Value, json};

const HOUR: i64 = 3_600_000;
const DAY: i64 = 24 * HOUR;

fn obj(v: Value) -> Map<String, Value> {
    v.as_object().cloned().unwrap_or_default()
}

fn register_packs(store: &Store) {
    for id in ["us-federal-2026", "generic"] {
        let path = format!(
            "{}/../emp-finance/packs/tax/{id}.json",
            env!("CARGO_MANIFEST_DIR")
        );
        let src = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path}: {e}"));
        store.lifeapps_register_pack(id, serde_json::from_str(&src).unwrap());
    }
}

fn install(e: &common::Env, app: &str, answers: Value) -> InstallResult {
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

/// The database `title` the install made.
fn db_titled(e: &common::Env, created: &[String], title: &str) -> String {
    created
        .iter()
        .find(|id| {
            e.store
                .page_get(id)
                .is_ok_and(|p| p.meta.title == title && e.store.db_get_schema(id).is_ok())
        })
        .cloned()
        .unwrap_or_else(|| panic!("{title} was not made"))
}

/// `(title, rendered cell of property named `prop`)` per row, sorted.
fn column(e: &common::Env, db: &str, prop: &str) -> Vec<(String, String)> {
    let schema = e.store.db_get_schema(db).unwrap();
    let pid = schema.property_named(prop).unwrap().id.clone();
    let title = schema.database.primary_prop_id.clone();
    let mut out: Vec<(String, String)> = e
        .store
        .db_query_all(db, None)
        .unwrap()
        .into_iter()
        .map(|r| {
            let t = r
                .values
                .get(&title)
                .map(emp_store::query::cells::plain_text)
                .unwrap_or_default();
            let v = match r.values.get(&pid) {
                Some(CellValue::Date { v: Some(d) }) => d.start.clone(),
                Some(CellValue::Recurrence { v: Some(x) }) => format!("{}@{}", x.rrule, x.dtstart),
                Some(other) => emp_store::query::cells::plain_text(other),
                None => String::new(),
            };
            (t, v)
        })
        .collect();
    out.sort();
    out
}

fn keys(d: &PlanDiff) -> (Vec<String>, Vec<String>, Vec<String>) {
    let u = d
        .update
        .iter()
        .map(|x| format!("{}{}", x.key, if x.conflict { " (conflict)" } else { "" }))
        .collect();
    let a = d.add.iter().map(|x| x.key.clone()).collect();
    let r = d.remove.iter().map(|x| x.key.clone()).collect();
    (u, a, r)
}

fn day_of(ms: i64) -> String {
    chrono::DateTime::from_timestamp_millis(ms)
        .unwrap()
        .format("%Y-%m-%d")
        .to_string()
}

/// Fires the reminders due by now and re-arms the repeating ones, as the desktop scheduler does.
fn fire_due(e: &common::Env) {
    let now = e.store.now();
    let due: Vec<String> = e
        .store
        .reminders_due(now)
        .unwrap()
        .into_iter()
        .map(|r| r.id)
        .collect();
    if !due.is_empty() {
        e.store.reminders_mark_fired(&due, now).unwrap();
        e.store.lifeapp_rearm_reminders().unwrap();
    }
}

#[test]
fn a_later_day_tune_up_with_the_same_answers_changes_nothing() {
    for encrypted in [false, true] {
        let e = common::env(encrypted);
        register_packs(&e.store);
        let install_day = day_of(e.store.now());
        let pick = json!([
            {"name": "Walk 8k steps", "type": "count", "schedule": "daily", "target": 8000, "unit": "steps",
             "cue": "After lunch", "twoMinute": "Walk around the block", "timeOfDay": "afternoon", "reminder": "07:00"},
            {"name": "Floss", "type": "yes_no", "schedule": "daily", "cue": "After brushing", "twoMinute": "One tooth",
             "timeOfDay": "evening"}
        ]);
        let h = install(&e, "habits", json!({ "pick": pick }));
        let money = json!({
            "bills": [{"name": "Phone", "amount": 40, "schedule": "FREQ=MONTHLY;BYMONTHDAY=20", "autopay": false}],
            "income": {"items": [{"name": "Salary", "amount": 2000, "frequency": "biweekly", "net": true}]},
            "rituals": {"billDays": 3}
        });
        let m = install(&e, "money-hq", money.clone());
        let p = install(&e, "portfolio", json!({}));
        let t = install(&e, "life-os", json!({}));
        let habits = db_titled(&e, &h.created, "Habits");
        let recurring = db_titled(&e, &m.created, "Recurring");
        let started0 = column(&e, &habits, "Started");
        assert_eq!(
            started0,
            vec![
                ("Floss".to_owned(), install_day.clone()),
                ("Walk 8k steps".to_owned(), install_day.clone())
            ]
        );
        let schedule0 = column(&e, &recurring, "Schedule");

        // Ten days later, with every repeating reminder that came due fired and re-armed on the way, and the vault
        // moved to another time zone: the same answers change nothing anywhere.
        for _ in 0..10 {
            e.advance(DAY);
            fire_due(&e);
        }
        e.store
            .settings_set_vault(&json!({"timezone": "Pacific/Kiritimati"}))
            .unwrap();
        for (label, inst) in [
            ("habits", &h),
            ("money", &m),
            ("portfolio", &p),
            ("tasks", &t),
        ] {
            let answers = e.store.lifeapp_raw_answers(&inst.instance_id).unwrap();
            let d = e
                .store
                .lifeapp_tuneup_preview(&inst.instance_id, &answers)
                .unwrap();
            let (u, a, r) = keys(&d);
            assert!(
                u.is_empty() && a.is_empty() && r.is_empty(),
                "{label} (encrypted {encrypted}): a later day lists update {u:?}, add {a:?}, remove {r:?}"
            );
            let changed = e
                .store
                .lifeapp_tuneup_apply(&inst.instance_id, &answers, &[], &NoProgress)
                .unwrap()
                .changed;
            assert!(
                changed.is_empty(),
                "{label}: an unchanged tune-up wrote {changed:?}"
            );
        }
        assert_eq!(column(&e, &habits, "Started"), started0);
        assert_eq!(column(&e, &recurring, "Schedule"), schedule0);

        // A later tune-up that changes something else: only that row, and its Started stays as it was.
        let mut pick2 = pick.clone();
        pick2[0]["target"] = json!(9000);
        let answers = obj(json!({ "pick": pick2 }));
        let d = e
            .store
            .lifeapp_tuneup_preview(&h.instance_id, &answers)
            .unwrap();
        assert_eq!(keys(&d).0, vec!["habits.row:Walk 8k steps".to_owned()]);
        e.store
            .lifeapp_tuneup_apply(&h.instance_id, &answers, &[], &NoProgress)
            .unwrap();
        assert_eq!(column(&e, &habits, "Started"), started0);
        assert_eq!(
            column(&e, &habits, "Target"),
            vec![
                ("Floss".to_owned(), String::new()),
                ("Walk 8k steps".to_owned(), "9000".to_owned())
            ]
        );
        // A bill whose schedule changes keeps its first day and takes the new rule.
        let mut money2 = money.clone();
        money2["bills"][0]["schedule"] = json!("FREQ=MONTHLY;BYMONTHDAY=25");
        let d = e
            .store
            .lifeapp_tuneup_preview(&m.instance_id, &obj(money2.clone()))
            .unwrap();
        let (u, a, r) = keys(&d);
        assert!(
            u.contains(&"recurring.row:bill:Phone".to_owned())
                && u.iter().all(|k| !k.contains("conflict"))
                && a.is_empty()
                && r.is_empty(),
            "a schedule change: {u:?} {a:?} {r:?}"
        );
        e.store
            .lifeapp_tuneup_apply(&m.instance_id, &obj(money2.clone()), &[], &NoProgress)
            .unwrap();
        let phone = column(&e, &recurring, "Schedule")
            .into_iter()
            .find(|(n, _)| n == "Phone")
            .unwrap()
            .1;
        assert_eq!(phone, format!("FREQ=MONTHLY;BYMONTHDAY=25@{install_day}"));
        // And then nothing more to do.
        for inst in [&h, &m] {
            let answers = e.store.lifeapp_raw_answers(&inst.instance_id).unwrap();
            let d = e
                .store
                .lifeapp_tuneup_preview(&inst.instance_id, &answers)
                .unwrap();
            assert_eq!(keys(&d), (vec![], vec![], vec![]));
        }
    }
}

/// A habit whose Started you changed keeps your day when you accept a tune-up's change to it, and a new habit a
/// tune-up adds on a later day starts that day.
#[test]
fn a_tune_up_keeps_your_started_and_new_habits_start_the_day_they_are_added() {
    let e = common::env(false);
    let install_day = day_of(e.store.now());
    let pick = json!([{"name": "Walk 8k steps", "type": "count", "schedule": "daily", "target": 8000, "unit": "steps"}]);
    let h = install(&e, "habits", json!({ "pick": pick }));
    let habits = db_titled(&e, &h.created, "Habits");
    let schema = e.store.db_get_schema(&habits).unwrap();
    let started = schema.property_named("Started").unwrap().id.clone();
    let row = e.store.db_query_all(&habits, None).unwrap().remove(0).id;
    e.store
        .db_rows_update(vec![RowUpdate::one(
            &row,
            &started,
            Some(CellValue::Date {
                v: Some(DateValue {
                    start: "2026-01-05".into(),
                    end: None,
                    time: false,
                    tz: None,
                }),
            }),
        )])
        .unwrap();
    e.advance(3 * DAY);
    let later_day = day_of(e.store.now());
    let mut pick2 = pick.clone();
    pick2[0]["target"] = json!(9000);
    pick2
        .as_array_mut()
        .unwrap()
        .push(json!({"name": "Floss", "type": "yes_no", "schedule": "daily"}));
    let answers = obj(json!({ "pick": pick2 }));
    let d = e
        .store
        .lifeapp_tuneup_preview(&h.instance_id, &answers)
        .unwrap();
    let (u, a, _) = keys(&d);
    assert_eq!(u, vec!["habits.row:Walk 8k steps (conflict)".to_owned()]);
    assert!(a.contains(&"habits.row:Floss".to_owned()), "{a:?}");
    e.store
        .lifeapp_tuneup_apply(
            &h.instance_id,
            &answers,
            &["habits.row:Walk 8k steps".to_owned()],
            &NoProgress,
        )
        .unwrap();
    assert_ne!(install_day, later_day);
    assert_eq!(
        column(&e, &habits, "Started"),
        vec![
            ("Floss".to_owned(), later_day),
            ("Walk 8k steps".to_owned(), "2026-01-05".to_owned())
        ]
    );
    assert_eq!(
        column(&e, &habits, "Target"),
        vec![
            ("Floss".to_owned(), String::new()),
            ("Walk 8k steps".to_owned(), "9000".to_owned())
        ]
    );
    // A week on, the new habit is not listed either.
    e.advance(7 * DAY);
    let d = e
        .store
        .lifeapp_tuneup_preview(&h.instance_id, &answers)
        .unwrap();
    assert_eq!(keys(&d), (vec![], vec![], vec![]));
}

/// A repeating reminder that fired and was re-armed is still as the app made it: changing its time later is a plain
/// update, never a conflict.
#[test]
fn a_rearmed_ritual_retimed_later_is_not_a_conflict() {
    let e = common::env(false);
    let h = install(&e, "habits", json!({}));
    for _ in 0..9 {
        e.advance(DAY);
        fire_due(&e);
    }
    let mut answers = e.store.lifeapp_raw_answers(&h.instance_id).unwrap();
    // The habit reminders' time (each habit's `reminder`) moves an hour.
    let pick = json!([{"name": "Walk 8k steps", "type": "count", "schedule": "daily", "target": 8000, "unit": "steps", "reminder": "08:00"}]);
    answers.insert("pick".into(), pick.clone());
    let d = e
        .store
        .lifeapp_tuneup_preview(&h.instance_id, &answers)
        .unwrap();
    e.store
        .lifeapp_tuneup_apply(&h.instance_id, &answers, &[], &NoProgress)
        .unwrap();
    for _ in 0..3 {
        e.advance(DAY);
        fire_due(&e);
    }
    let mut a2 = answers.clone();
    a2.insert(
        "pick".into(),
        json!([{"name": "Walk 8k steps", "type": "count", "schedule": "daily", "target": 8000, "unit": "steps", "reminder": "09:30"}]),
    );
    let d2 = e.store.lifeapp_tuneup_preview(&h.instance_id, &a2).unwrap();
    let (u, _, _) = keys(&d2);
    assert!(
        u.contains(&"reminder:habit_reminders:0".to_owned()),
        "the retimed reminder is listed plainly: {u:?} (first review {:?})",
        keys(&d)
    );
}

/// The page `title` the install made, and its document as JSON text.
fn page_text(e: &common::Env, created: &[String], title: &str) -> (String, String) {
    let id = created
        .iter()
        .find(|id| e.store.page_get(id).is_ok_and(|p| p.meta.title == title))
        .cloned()
        .unwrap_or_else(|| panic!("{title} was not made"));
    let doc = e.store.page_get(&id).unwrap().doc;
    (id, serde_json::to_string(&doc).unwrap())
}

/// r5-apps-currency: a one-argument `fmt_money` in an app's pages and insights writes in the currency the person
/// chose (Money's currency answer), else the workspace's base currency; a currency-only tune-up rewrites the pages
/// that show amounts and keeps a "Before tune-up" version of each.
#[test]
fn app_pages_and_insights_use_the_currency_you_chose() {
    use emp_store::model::version::VersionTargetKind;
    for encrypted in [false, true] {
        let e = common::env(encrypted);
        register_packs(&e.store);
        let gbp = json!({"currency": {"code": "GBP", "numberFormat": "en-GB", "monthStartDay": 1}});
        let m = install(&e, "money-hq", gbp);
        let pages = ["Financial order of operations", "Your emergency fund"];
        for title in pages {
            let (_, text) = page_text(&e, &m.created, title);
            assert!(
                text.contains("£1,000") && !text.contains('$'),
                "{title} (encrypted {encrypted}) is not in pounds: {text}"
            );
        }
        let insights = e.store.lifeapp_insights(Some(&m.instance_id)).unwrap();
        let ef = insights
            .iter()
            .find(|i| i.rule_id == "ef-below-starter")
            .unwrap_or_else(|| panic!("no starter-fund insight in {insights:?}"));
        assert_eq!(ef.body, "£0 saved of a £1,000 starter fund.");
        for line in ef.math.iter().flatten() {
            assert!(
                !line.value.contains('$'),
                "insight figure in dollars: {line:?}"
            );
        }

        // A currency-only tune-up: the pages that show amounts are rewritten in euros, each keeping its old text.
        let mut eur = e.store.lifeapp_raw_answers(&m.instance_id).unwrap();
        eur.insert(
            "currency".into(),
            json!({"code": "EUR", "numberFormat": "de-DE", "monthStartDay": 1}),
        );
        let d = e
            .store
            .lifeapp_tuneup_preview(&m.instance_id, &eur)
            .unwrap();
        let (u, _, _) = keys(&d);
        for key in ["order", "ef_guide"] {
            assert!(u.iter().any(|k| k == key), "{key} not listed in {u:?}");
        }
        e.store
            .lifeapp_tuneup_apply(&m.instance_id, &eur, &[], &NoProgress)
            .unwrap();
        for title in pages {
            let (id, text) = page_text(&e, &m.created, title);
            assert!(
                text.contains("€1,000") && !text.contains('£'),
                "{title} was not rewritten in euros: {text}"
            );
            let versions = e
                .store
                .version_list(&id, VersionTargetKind::PageDoc)
                .unwrap();
            assert!(
                versions.iter().any(|v| v.reason == "pre_lifeapp"),
                "{title} kept no Before tune-up version: {versions:?}"
            );
        }
        let insights = e.store.lifeapp_insights(Some(&m.instance_id)).unwrap();
        let ef = insights
            .iter()
            .find(|i| i.rule_id == "ef-below-starter")
            .unwrap();
        assert_eq!(ef.body, "€0 saved of a €1,000 starter fund.");
        let again = e
            .store
            .lifeapp_tuneup_preview(&m.instance_id, &eur)
            .unwrap();
        assert!(
            keys(&again).0.is_empty(),
            "a second tune-up lists {:?}",
            keys(&again).0
        );

        // An app without a currency answer writes in the workspace's base currency.
        e.store
            .settings_set_vault(&json!({"baseCurrency": "EUR"}))
            .unwrap();
        let p = install(&e, "portfolio", json!({}));
        let (_, text) = page_text(&e, &p.created, "Rebalance planner");
        assert!(
            text.contains("€50") && !text.contains('$'),
            "Rebalance planner is not in the base currency: {text}"
        );
    }
}

/// The digits rule `fmt_money` follows everywhere (pages, insights, Tune up lines): no decimals for amounts that
/// are whole once rounded to cents, two otherwise, at any size; the browser preview's `fmtMoney` matches it.
#[test]
fn fmt_money_digits_rule() {
    use emp_sheets::dialect::eval::fmt_money;
    assert_eq!(fmt_money(1000.0, "GBP"), "£1,000");
    assert_eq!(fmt_money(1234.5, "EUR"), "€1,234.50");
    assert_eq!(fmt_money(12.996, "USD"), "$13");
    assert_eq!(fmt_money(12.5, "USD"), "$12.50");
    assert_eq!(fmt_money(-12.5, "EUR"), "-€12.50");
    assert_eq!(fmt_money(-0.001, "USD"), "$0");
    assert_eq!(fmt_money(1234.0, "SEK"), "1,234 SEK");
}

/// r5-apps-sample: sample data never adds a second account named like one you set up (any case), whether it comes
/// with the setup or is added later; the sample trades for that account land on yours.
#[test]
fn sample_data_adds_no_second_account_with_your_accounts_name() {
    let answers = json!({"accounts": [
        {"name": "roth IRA", "broker": "", "currency": "USD", "type": "roth_ira", "taxTreatment": "free"},
        {"name": "Brokerage", "broker": "", "currency": "USD", "type": "taxable", "taxTreatment": "taxable"}
    ]});
    for later in [false, true] {
        let e = common::env(false);
        let r = e
            .store
            .lifeapp_install_in(
                &LifeappInstall {
                    app_id: "portfolio".into(),
                    answers: obj(answers.clone()),
                    mode: Mode::Quick,
                    disabled_keys: vec![],
                    workspace_id: e.workspace(),
                    sample_data: !later,
                },
                None,
                &NoProgress,
            )
            .unwrap();
        if later {
            e.store.lifeapp_sample_data(&r.instance_id, true).unwrap();
        }
        let accounts = db_titled(&e, &r.created, "Investment accounts");
        let names: Vec<String> = column(&e, &accounts, "Name")
            .into_iter()
            .map(|(t, _)| t)
            .collect();
        let mut lower: Vec<String> = names.iter().map(|n| n.to_lowercase()).collect();
        lower.sort();
        let before = lower.len();
        lower.dedup();
        assert_eq!(before, lower.len(), "duplicate account names: {names:?}");
        assert!(
            names.iter().any(|n| n == "roth IRA") && names.iter().any(|n| n == "Sample Brokerage"),
            "accounts: {names:?}"
        );
        // The sample trades meant for the sample Roth IRA are on yours.
        let schema = e.store.db_get_schema(&accounts).unwrap();
        let title = schema.database.primary_prop_id.clone();
        let roth = e
            .store
            .db_query_all(&accounts, None)
            .unwrap()
            .into_iter()
            .find(|row| {
                row.values
                    .get(&title)
                    .map(emp_store::query::cells::plain_text)
                    .is_some_and(|t| t == "roth IRA")
            })
            .map(|row| row.id)
            .unwrap();
        let txns = db_titled(&e, &r.created, "Investment transactions");
        let acct = column(&e, &txns, "Account");
        assert!(
            acct.iter().any(|(_, a)| a.contains(&roth)),
            "no sample trade in your Roth IRA ({roth}): {acct:?}"
        );
    }
}

/// r5-apps-copy: Investments' unrealised gain works out the cost basis with each account's method (FIFO by
/// default, or the account's Basis method), and labels it plainly.
#[test]
fn unrealised_cost_basis_follows_each_accounts_method() {
    use emp_store::query::config::HasConfig;
    use emp_store::query::model::RowCreate;
    let e = common::env(false);
    let r = install(
        &e,
        "portfolio",
        json!({"accounts": [{"name": "Brokerage", "broker": "", "currency": "USD", "type": "taxable", "taxTreatment": "taxable"}]}),
    );
    let inst = r.instance_id.clone();
    let k = e.store.lifeapp_key_map(&inst).unwrap();
    let p = |db: &str, key: &str| k[&format!("{db}.prop:{key}")].clone();
    let option = |db: &str, prop: &str, name: &str| -> String {
        let schema = e.store.db_get_schema(db).unwrap();
        let pr = schema.properties.iter().find(|x| x.id == prop).unwrap();
        pr.select_options()
            .into_iter()
            .find(|o| o.name.eq_ignore_ascii_case(name) || o.id == name)
            .unwrap_or_else(|| panic!("no option {name} on {}", pr.name))
            .id
    };
    let create = |db: &str, values: Vec<(String, CellValue)>| {
        e.store
            .db_row_create(RowCreate {
                database_id: db.into(),
                values: Some(values.into_iter().collect()),
                ..RowCreate::default()
            })
            .unwrap()
            .id
    };
    let acct = e
        .store
        .db_row_titles(&k["inv_accounts"])
        .unwrap()
        .into_iter()
        .next()
        .map(|(id, _)| id)
        .unwrap();
    let sec = create(
        &k["securities"],
        vec![
            (p("securities", "name"), CellValue::text("Total market")),
            (
                p("securities", "ticker"),
                CellValue::Ticker {
                    v: Some("VTI:ARCX".into()),
                },
            ),
        ],
    );
    for (day, kind, price) in [
        ("2026-01-05", "buy", 100.0),
        ("2026-02-05", "buy", 200.0),
        ("2026-03-05", "sell", 250.0),
    ] {
        let t = option(&k["inv_txns"], &p("inv_txns", "type"), kind);
        let amount = if kind == "buy" { -price } else { price };
        create(
            &k["inv_txns"],
            vec![
                (p("inv_txns", "name"), CellValue::text(kind)),
                (
                    p("inv_txns", "date"),
                    CellValue::Date {
                        v: Some(DateValue {
                            start: day.into(),
                            end: None,
                            time: false,
                            tz: None,
                        }),
                    },
                ),
                (p("inv_txns", "type"), CellValue::Select { v: Some(t) }),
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
                (p("inv_txns", "qty"), CellValue::Number { v: Some(1.0) }),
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
                        v: Some(format!("{amount:.2}")),
                        cur: "USD".into(),
                    },
                ),
            ],
        );
    }
    let basis = || {
        let m = e
            .store
            .lifeapp_metrics(&inst, &["unrealized".to_owned()])
            .unwrap();
        let line = m["unrealized"]
            .math
            .iter()
            .find(|l| l.label.starts_with("Cost basis"))
            .cloned()
            .unwrap_or_else(|| panic!("no cost basis line: {:?}", m["unrealized"].math));
        (line.label, line.value, ())
    };
    // FIFO (the setup default): the first share (100) was sold, the one left cost 200.
    let (label, value, _) = basis();
    assert_eq!(label, "Cost basis");
    assert_eq!(value, "$200");
    // The account switched to average cost: the share left carries the average, 150.
    let avg = option(&k["inv_accounts"], &p("inv_accounts", "basis"), "average");
    e.store
        .db_rows_update(vec![RowUpdate::one(
            &acct,
            &p("inv_accounts", "basis"),
            Some(CellValue::Select { v: Some(avg) }),
        )])
        .unwrap();
    let (_, value, _) = basis();
    assert_eq!(value, "$150");
}

/// r5-apps-copy: every string the apps show (titles, help, cards, pages, rows, reminders, insights) uses the
/// typographic apostrophe; a straight one is only allowed inside an expression (`{{…}}`) or a code span.
#[test]
fn app_templates_use_curly_apostrophes() {
    fn walk(v: &Value, key: &str, file: &str, bad: &mut Vec<String>) {
        const EXPR_KEYS: [&str; 6] = ["where", "expr", "formula", "filter", "route", "rrule"];
        match v {
            Value::Object(m) => m.iter().for_each(|(k, x)| walk(x, k, file, bad)),
            Value::Array(a) => a.iter().for_each(|x| walk(x, key, file, bad)),
            Value::String(s) if !EXPR_KEYS.contains(&key) => {
                // Drop `{{…}}` expressions and `code` spans, then look for a straight apostrophe.
                let mut shown = String::new();
                let mut rest = s.as_str();
                while !rest.is_empty() {
                    if let Some(r) = rest.strip_prefix("{{") {
                        rest = r.split_once("}}").map_or("", |x| x.1);
                    } else if let Some(r) = rest.strip_prefix('`') {
                        rest = r.split_once('`').map_or("", |x| x.1);
                    } else {
                        let mut it = rest.chars();
                        if let Some(c) = it.next() {
                            shown.push(c);
                        }
                        rest = it.as_str();
                    }
                }
                if shown.contains('\'') {
                    bad.push(format!("{file} {key}: {s}"));
                }
            }
            _ => {}
        }
    }
    let dir = format!("{}/lifeapps", env!("CARGO_MANIFEST_DIR"));
    let mut bad = Vec::new();
    let mut files = 0;
    for entry in std::fs::read_dir(&dir).unwrap() {
        let path = entry.unwrap().path();
        if path.extension().and_then(|x| x.to_str()) != Some("json") {
            continue;
        }
        files += 1;
        let v: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        let name = path.file_name().unwrap().to_string_lossy().into_owned();
        walk(&v, "", &name, &mut bad);
    }
    assert!(files >= 6, "only {files} app templates in {dir}");
    assert!(
        bad.is_empty(),
        "straight apostrophes in shown copy:\n{}",
        bad.join("\n")
    );
}

/// Each money column of `db` with its currency, and the currencies its cells carry.
fn money_columns(e: &common::Env, db: &str) -> Vec<(String, String, BTreeSet<String>)> {
    use emp_store::query::PropType;
    let schema = e.store.db_get_schema(db).unwrap();
    let rows = e.store.db_query_all(db, None).unwrap();
    schema
        .properties
        .iter()
        .filter(|p| p.kind == PropType::Money)
        .map(|p| {
            let col = p
                .config
                .get("currency")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_owned();
            let cells = rows
                .iter()
                .filter_map(|r| match r.values.get(&p.id) {
                    Some(CellValue::Money { cur, .. }) => Some(cur.clone()),
                    _ => None,
                })
                .collect();
            (p.name.clone(), col, cells)
        })
        .collect()
}

fn assert_money_in(e: &common::Env, dbs: &[(&str, String)], cur: &str, when: &str) {
    for (title, db) in dbs {
        let cols = money_columns(e, db);
        assert!(!cols.is_empty(), "{title} has no money column");
        for (name, col, cells) in cols {
            assert_eq!(col, cur, "{when}: {title} · {name} is in {col}");
            assert!(
                cells.iter().all(|c| c == cur),
                "{when}: {title} · {name} cells are in {cells:?}"
            );
        }
    }
}

/// r5-apps-currency (review D2): a currency-only tune-up updates what it lists. Each money column of Money's databases
/// and every cell in it move to the new currency (sample rows and yours alike), no row is listed for it, a second
/// tune-up lists nothing, and a later one never calls the databases "Edited by you". A column you renamed still takes
/// the new currency without a conflict; one whose currency you changed yourself is a conflict, and keeps yours unless
/// you take the app's.
#[test]
fn currency_tuneup_moves_money_columns_and_cells() {
    use emp_store::query::model::PropertyPatch;
    for encrypted in [false, true] {
        let e = common::env(encrypted);
        register_packs(&e.store);
        let cur =
            |code: &str, fmt: &str| json!({"code": code, "numberFormat": fmt, "monthStartDay": 1});
        let mut a = obj(json!({"currency": cur("GBP", "en-GB")}));
        let m = e
            .store
            .lifeapp_install_in(
                &LifeappInstall {
                    app_id: "money-hq".into(),
                    answers: a.clone(),
                    mode: Mode::Quick,
                    disabled_keys: vec![],
                    workspace_id: e.workspace(),
                    sample_data: true,
                },
                None,
                &NoProgress,
            )
            .unwrap();
        let dbs: Vec<(&str, String)> = ["Accounts", "Transactions", "Budgets", "Goals"]
            .into_iter()
            .map(|t| (t, db_titled(&e, &m.created, t)))
            .collect();
        assert_money_in(&e, &dbs, "GBP", "setup");
        let txns = &dbs[1].1;
        assert!(
            !e.store.db_query_all(txns, None).unwrap().is_empty(),
            "sample data made no transactions"
        );

        // Pounds to euros: the databases are listed (their schema), without a conflict. No row is for its amounts;
        // only your accounts are, for their Currency field.
        a.insert("currency".into(), cur("EUR", "de-DE"));
        let d = e.store.lifeapp_tuneup_preview(&m.instance_id, &a).unwrap();
        let accounts = d
            .update
            .iter()
            .find(|u| u.key == "accounts")
            .unwrap_or_else(|| panic!("Accounts not listed: {:?}", keys(&d).0));
        assert_eq!(accounts.fields, vec!["schema".to_owned()]);
        assert!(
            d.update
                .iter()
                .all(|u| !u.conflict
                    && (!u.key.contains(".row:") || u.key.starts_with("accounts.row:"))),
            "a currency-only tune-up lists {:?}",
            keys(&d).0
        );
        e.store
            .lifeapp_tuneup_apply(&m.instance_id, &a, &[], &NoProgress)
            .unwrap();
        assert_money_in(&e, &dbs, "EUR", "after the tune-up to euros");
        let again = e.store.lifeapp_tuneup_preview(&m.instance_id, &a).unwrap();
        assert!(
            keys(&again).0.is_empty(),
            "a second tune-up lists {:?}",
            keys(&again).0
        );

        // You rename a money column: a tune-up back to pounds moves its currency, keeps your name, no conflict.
        let schema = e.store.db_get_schema(&dbs[0].1).unwrap();
        let opening = schema.property_named("Opening balance").unwrap().id.clone();
        e.store
            .db_property_update(
                &opening,
                PropertyPatch {
                    name: Some("Starting balance".into()),
                    config: None,
                    hidden: None,
                    description: None,
                },
            )
            .unwrap();
        a.insert("currency".into(), cur("GBP", "en-GB"));
        let d = e.store.lifeapp_tuneup_preview(&m.instance_id, &a).unwrap();
        assert!(
            d.update.iter().all(|u| !u.conflict),
            "a renamed column made a conflict: {:?}",
            keys(&d).0
        );
        e.store
            .lifeapp_tuneup_apply(&m.instance_id, &a, &[], &NoProgress)
            .unwrap();
        assert_money_in(&e, &dbs, "GBP", "after the tune-up back to pounds");
        let schema = e.store.db_get_schema(&dbs[0].1).unwrap();
        assert!(
            schema.property_named("Starting balance").is_some(),
            "the tune-up undid your column name"
        );
        assert!(
            keys(&e.store.lifeapp_tuneup_preview(&m.instance_id, &a).unwrap())
                .0
                .is_empty(),
            "a renamed column is listed again"
        );

        // You set a money column's currency yourself: that one is a conflict, kept unless you take the app's.
        let goals = &dbs[3].1;
        let gschema = e.store.db_get_schema(goals).unwrap();
        let target = gschema
            .properties
            .iter()
            .find(|p| p.kind == emp_store::query::PropType::Money)
            .unwrap()
            .clone();
        e.store
            .db_property_update(
                &target.id,
                PropertyPatch {
                    name: None,
                    config: Some(obj(json!({"currency": "JPY"}))),
                    hidden: None,
                    description: None,
                },
            )
            .unwrap();
        a.insert("currency".into(), cur("EUR", "de-DE"));
        let d = e.store.lifeapp_tuneup_preview(&m.instance_id, &a).unwrap();
        let conflicts: Vec<&str> = d
            .update
            .iter()
            .filter(|u| u.conflict)
            .map(|u| u.key.as_str())
            .collect();
        assert_eq!(conflicts, vec!["goals"], "{:?}", keys(&d).0);
        e.store
            .lifeapp_tuneup_apply(&m.instance_id, &a, &[], &NoProgress)
            .unwrap();
        assert_money_in(
            &e,
            &dbs[..3],
            "EUR",
            "after a tune-up with a declined conflict",
        );
        let kept = e.store.db_get_schema(goals).unwrap();
        let kept = kept.properties.iter().find(|p| p.id == target.id).unwrap();
        assert_eq!(kept.config.get("currency"), Some(&json!("JPY")));
        e.store
            .lifeapp_tuneup_apply(&m.instance_id, &a, &["goals".into()], &NoProgress)
            .unwrap();
        assert_money_in(&e, &dbs, "EUR", "after taking the app's version");
        assert!(
            keys(&e.store.lifeapp_tuneup_preview(&m.instance_id, &a).unwrap())
                .0
                .is_empty(),
            "an accepted conflict is listed again"
        );
    }
}

/// r5-apps-currency (desktop, capture): filing a transaction under an account the app made adds it to the account's
/// `Transactions`, which is no edit of the account. A tune-up with the same answers lists nothing, a currency tune-up
/// moves the account's Currency without calling it yours and keeps its transactions, and a real edit of the account
/// is still a conflict.
#[test]
fn a_transaction_filed_under_an_app_account_does_not_make_it_yours() {
    use emp_store::query::model::RowCreate;
    for encrypted in [false, true] {
        let e = common::env(encrypted);
        register_packs(&e.store);
        let cur =
            |code: &str, fmt: &str| json!({"code": code, "numberFormat": fmt, "monthStartDay": 1});
        let mut a = obj(json!({
            "currency": cur("GBP", "en-GB"),
            "accounts": [{"name": "Checking", "type": "checking", "balance": 1000, "onBudget": true}]
        }));
        let m = e
            .store
            .lifeapp_install_in(
                &LifeappInstall {
                    app_id: "money-hq".into(),
                    answers: a.clone(),
                    mode: Mode::Quick,
                    disabled_keys: vec![],
                    workspace_id: e.workspace(),
                    sample_data: false,
                },
                None,
                &NoProgress,
            )
            .unwrap();
        let k = e.store.lifeapp_key_map(&m.instance_id).unwrap();
        let p = |db: &str, key: &str| k[&format!("{db}.prop:{key}")].clone();
        let checking = e
            .store
            .db_row_titles(&k["accounts"])
            .unwrap()
            .into_iter()
            .find(|(_, t)| t == "Checking")
            .map(|(id, _)| id)
            .expect("no Checking account");
        let txn = e
            .store
            .db_row_create(RowCreate {
                database_id: k["transactions"].clone(),
                values: Some(
                    [
                        (
                            p("transactions", "amount"),
                            CellValue::Money {
                                v: Some("-12.50".into()),
                                cur: "GBP".into(),
                            },
                        ),
                        (
                            p("transactions", "account"),
                            CellValue::Relation {
                                v: vec![checking.clone()],
                            },
                        ),
                    ]
                    .into_iter()
                    .collect(),
                ),
                ..RowCreate::default()
            })
            .unwrap()
            .id;
        let account_cell = |prop: &str| {
            e.store
                .db_query_all(&k["accounts"], None)
                .unwrap()
                .into_iter()
                .find(|r| r.id == checking)
                .and_then(|r| r.values.get(&p("accounts", prop)).cloned())
        };
        let linked = || match account_cell("transactions") {
            Some(CellValue::Relation { v }) => v,
            other => panic!("Checking · Transactions is {other:?}"),
        };
        assert_eq!(linked(), vec![txn.clone()], "the link has no far side");

        let same = e.store.lifeapp_tuneup_preview(&m.instance_id, &a).unwrap();
        assert!(
            keys(&same).0.is_empty(),
            "same answers (encrypted {encrypted}) list {:?}",
            keys(&same).0
        );

        a.insert("currency".into(), cur("EUR", "de-DE"));
        let d = e.store.lifeapp_tuneup_preview(&m.instance_id, &a).unwrap();
        assert!(
            d.update.iter().all(|u| !u.conflict),
            "a currency tune-up (encrypted {encrypted}) lists {:?}",
            keys(&d).0
        );
        assert!(
            d.update.iter().any(|u| u.key == "accounts.row:Checking"),
            "Checking's Currency is not listed: {:?}",
            keys(&d).0
        );
        e.store
            .lifeapp_tuneup_apply(&m.instance_id, &a, &[], &NoProgress)
            .unwrap();
        assert_eq!(
            account_cell("currency").map(|c| emp_store::query::cells::plain_text(&c)),
            Some("EUR".to_owned())
        );
        assert_eq!(linked(), vec![txn.clone()], "the tune-up dropped the link");
        let again = e.store.lifeapp_tuneup_preview(&m.instance_id, &a).unwrap();
        assert!(
            keys(&again).0.is_empty(),
            "a second tune-up lists {:?}",
            keys(&again).0
        );

        // Your own edit of the account is still yours.
        e.store
            .db_rows_update(vec![RowUpdate::one(
                &checking,
                &p("accounts", "low_threshold"),
                Some(CellValue::Money {
                    v: Some("250".into()),
                    cur: "EUR".into(),
                }),
            )])
            .unwrap();
        a.insert("currency".into(), cur("GBP", "en-GB"));
        let d = e.store.lifeapp_tuneup_preview(&m.instance_id, &a).unwrap();
        assert!(
            d.update
                .iter()
                .any(|u| u.key == "accounts.row:Checking" && u.conflict),
            "your edit of Checking is not a conflict: {:?}",
            keys(&d).0
        );
    }
}
