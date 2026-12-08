//! Apps round 3: Taxes outside the United States gets no US-only Deductions categories, and a tune-up between
//! countries adds and takes away those choices (a choice a row uses stays). The Habits and Money tune-up reviews the
//! browser preview mirrors are held here too.

mod common;

use emp_store::NoProgress;
use emp_store::Store;
use emp_store::lifeapps::answers::Mode;
use emp_store::lifeapps::plan::{PlanDiff, PlanItem};
use emp_store::query::model::{CellValue, PropType, RowCreate};
use emp_store::repo::lifeapps::{InstallResult, LifeappInstall};
use serde_json::{Map, Value, json};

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

fn id_of(e: &common::Env, created: &[String], title: &str) -> String {
    created
        .iter()
        .find(|id| e.store.page_get(id).is_ok_and(|p| p.meta.title == title))
        .cloned()
        .unwrap_or_else(|| panic!("{title} was not made"))
}

/// The names of the Category choices of Deductions & credits, in order.
fn categories(e: &common::Env, db: &str) -> Vec<String> {
    let schema = e.store.db_get_schema(db).unwrap();
    let p = schema
        .properties
        .iter()
        .find(|p| p.role.as_deref() == Some("taxded.category"))
        .unwrap();
    emp_store::query::config::options(&p.config)
        .into_iter()
        .map(|o| o.name)
        .collect()
}

fn items<'a>(list: &'a [PlanItem], kind: &str) -> Vec<&'a str> {
    list.iter()
        .filter(|i| i.kind == kind)
        .map(|i| i.title.as_str())
        .collect()
}

const US_ONLY: [&str; 3] = [
    "State & local taxes",
    "HSA contribution",
    "Traditional IRA contribution",
];

#[test]
fn taxes_outside_the_us_get_only_generic_deduction_categories() {
    let e = common::env(false);
    register_packs(&e.store);
    let ca = install(
        &e,
        "tax-organizer",
        json!({"jurisdiction": {"country": "CA", "year": 2026}}),
    );
    let db = id_of(&e, &ca.created, "Deductions & credits");
    let got = categories(&e, &db);
    assert_eq!(
        got,
        vec![
            "Charitable gifts",
            "Medical & dental",
            "Mortgage interest",
            "Home office",
            "Business expense",
            "Education",
            "Childcare",
            "Other"
        ]
    );
    // "Another country" (no country code) is the same Generic organizer.
    let e3 = common::env(false);
    register_packs(&e3.store);
    let other = install(
        &e3,
        "tax-organizer",
        json!({"jurisdiction": {"country": "OTHER", "year": 2026}}),
    );
    let db3 = id_of(&e3, &other.created, "Deductions & credits");
    assert_eq!(categories(&e3, &db3), got);
    let e2 = common::env(false);
    register_packs(&e2.store);
    let us = install(
        &e2,
        "tax-organizer",
        json!({"jurisdiction": {"country": "US", "year": 2026}}),
    );
    let db2 = id_of(&e2, &us.created, "Deductions & credits");
    let all = categories(&e2, &db2);
    assert_eq!(all.len(), 11);
    for c in US_ONLY {
        assert!(all.iter().any(|x| x == c), "{c} missing in the US");
    }
}

/// A tune-up from the United States to Canada takes the US-only choices away (and says so), keeps one a row uses
/// (and says it stays), and the way back adds the others again in the app's order.
#[test]
fn a_country_tune_up_adds_and_takes_away_deduction_categories() {
    let e = common::env(false);
    register_packs(&e.store);
    let us = json!({"jurisdiction": {"country": "US", "year": 2026}});
    let ca = json!({"jurisdiction": {"country": "CA", "year": 2026}});
    let res = install(&e, "tax-organizer", us.clone());
    let db = id_of(&e, &res.created, "Deductions & credits");
    // One deduction logged as an HSA contribution.
    let schema = e.store.db_get_schema(&db).unwrap();
    let cat = schema
        .properties
        .iter()
        .find(|p| p.role.as_deref() == Some("taxded.category"))
        .unwrap();
    let title = schema
        .properties
        .iter()
        .find(|p| p.kind == PropType::Title)
        .unwrap();
    let mut values = std::collections::BTreeMap::new();
    values.insert(title.id.clone(), CellValue::text("HSA top-up"));
    values.insert(
        cat.id.clone(),
        CellValue::Select {
            v: Some("hsa".into()),
        },
    );
    e.store
        .db_row_create(RowCreate {
            database_id: db.clone(),
            values: Some(values),
            after_id: None,
            view_id: None,
            template_id: None,
        })
        .unwrap();

    let diff: PlanDiff = e
        .store
        .lifeapp_tuneup_preview(&res.instance_id, &obj(ca.clone()))
        .unwrap();
    assert_eq!(
        items(&diff.remove, "option"),
        vec!["State & local taxes", "Traditional IRA contribution"]
    );
    assert_eq!(items(&diff.stay, "option"), vec!["HSA contribution"]);
    // The hub and the database whose choices change are brought up to date (the browser preview says the same).
    let mut updated: Vec<&str> = diff.update.iter().map(|u| u.key.as_str()).collect();
    updated.sort_unstable();
    assert_eq!(updated, vec!["deductions", "hub"]);
    assert!(
        diff.remove
            .iter()
            .chain(&diff.stay)
            .filter(|i| i.kind == "option")
            .all(|i| i.parent_key.as_deref() == Some("deductions")
                && i.key.starts_with("deductions.prop:category.opt:"))
    );
    e.store
        .lifeapp_tuneup_apply(&res.instance_id, &obj(ca.clone()), &[], &NoProgress)
        .unwrap();
    let after = categories(&e, &db);
    assert!(
        after.iter().any(|c| c == "HSA contribution"),
        "a choice in use stays"
    );
    assert!(!after.iter().any(|c| c == "State & local taxes"));
    assert!(!after.iter().any(|c| c == "Traditional IRA contribution"));
    // Nothing left to change on a second look.
    let again = e
        .store
        .lifeapp_tuneup_preview(&res.instance_id, &obj(ca))
        .unwrap();
    assert!(
        items(&again.remove, "option").is_empty(),
        "{:?}",
        again.remove
    );
    assert!(items(&again.add, "option").is_empty(), "{:?}", again.add);

    // Back to the United States: the two taken away come back, in the manifest's order.
    let back = e
        .store
        .lifeapp_tuneup_preview(&res.instance_id, &obj(us.clone()))
        .unwrap();
    assert_eq!(
        items(&back.add, "option"),
        vec!["State & local taxes", "Traditional IRA contribution"]
    );
    e.store
        .lifeapp_tuneup_apply(&res.instance_id, &obj(us), &[], &NoProgress)
        .unwrap();
    assert_eq!(
        categories(&e, &db),
        vec![
            "Charitable gifts",
            "Medical & dental",
            "State & local taxes",
            "Mortgage interest",
            "Home office",
            "Business expense",
            "Education",
            "Childcare",
            "HSA contribution",
            "Traditional IRA contribution",
            "Other"
        ]
    );
}

fn print(label: &str, d: &PlanDiff) {
    let row = |i: &PlanItem| format!("{}|{}|{}|{:?}", i.kind, i.key, i.title, i.parent_key);
    eprintln!("== {label}");
    eprintln!("  add: {:?}", d.add.iter().map(row).collect::<Vec<_>>());
    eprintln!(
        "  update: {:?}",
        d.update
            .iter()
            .map(|u| format!("{}:{:?}:{}", u.key, u.fields, u.conflict))
            .collect::<Vec<_>>()
    );
    eprintln!(
        "  remove: {:?}",
        d.remove.iter().map(row).collect::<Vec<_>>()
    );
    eprintln!("  stay: {:?}", d.stay.iter().map(row).collect::<Vec<_>>());
}

/// The reviews the browser preview mirrors (r3-apps#2): Habits with the weekly reflection turned off and back on (the
/// page and its repeating reminder), and Money moved to another budget method (the hub, the guide and the categories).
#[test]
fn habits_and_money_tune_up_reviews() {
    let e = common::env(false);
    let h = install(&e, "habits", json!({"review": true}));
    let off = e
        .store
        .lifeapp_tuneup_preview(&h.instance_id, &obj(json!({"review": false})))
        .unwrap();
    print("habits off", &off);
    let gone: Vec<(&str, &str, Option<&str>)> = off
        .remove
        .iter()
        .map(|i| (i.kind.as_str(), i.title.as_str(), i.parent_key.as_deref()))
        .collect();
    assert_eq!(
        gone,
        vec![
            ("page", "Weekly habit review", None),
            ("reminder", "Weekly habit review", Some("weekly_ritual"))
        ]
    );
    assert!(off.add.is_empty(), "{:?}", off.add);
    // The hub's text names the weekly review, so it is brought up to date too.
    assert_eq!(
        off.update
            .iter()
            .map(|u| u.key.as_str())
            .collect::<Vec<_>>(),
        vec!["dashboard"]
    );
    e.store
        .lifeapp_tuneup_apply(
            &h.instance_id,
            &obj(json!({"review": false})),
            &[],
            &NoProgress,
        )
        .unwrap();
    let on = e
        .store
        .lifeapp_tuneup_preview(&h.instance_id, &obj(json!({"review": true})))
        .unwrap();
    print("habits on", &on);
    let added: Vec<(&str, &str)> = on
        .add
        .iter()
        .map(|i| (i.kind.as_str(), i.title.as_str()))
        .collect();
    assert_eq!(
        added,
        vec![
            ("page", "Weekly habit review"),
            ("reminder", "Weekly habit review")
        ]
    );

    let m = install(&e, "money-hq", json!({}));
    let zb = e
        .store
        .lifeapp_tuneup_preview(&m.instance_id, &obj(json!({"method": "zero_based"})))
        .unwrap();
    print("money zero_based", &zb);
    assert!(zb.update.iter().any(|u| u.key == "hq"), "{:?}", zb.update);
    let rows = zb
        .update
        .iter()
        .filter(|u| u.key.starts_with("categories.row:"))
        .count();
    assert_eq!(rows, 16, "{:?}", zb.update);
    assert_eq!(items(&zb.add, "page"), vec!["How your budget works"]);
    assert_eq!(items(&zb.remove, "page"), vec!["How your budget works"]);
}

/// `(kind, title, parent)` of a review list.
fn shape(list: &[PlanItem]) -> Vec<(&str, &str, Option<&str>)> {
    list.iter()
        .map(|i| (i.kind.as_str(), i.title.as_str(), i.parent_key.as_deref()))
        .collect()
}

/// Rows the answers make, as the browser preview mirrors them (r3-apps#2): a habit, an area or a tax form or payment
/// period the new answers add is one row to add under its database (the database itself is not "updated"), and one
/// they take away stays when a database the app keeps relates to its database (the habit log, the task lists).
#[test]
fn tune_up_rows_the_answers_make() {
    let e = common::env(false);
    register_packs(&e.store);
    let pick = json!([{"name": "Walk 8k steps", "type": "count", "schedule": "daily", "target": 8000, "unit": "steps"}]);
    let h = install(&e, "habits", json!({ "pick": pick }));
    let more = e
        .store
        .lifeapp_tuneup_preview(
            &h.instance_id,
            &obj(json!({"pick": [pick[0], {"name": "Read 20 pages", "type": "check", "schedule": "daily"}]})),
        )
        .unwrap();
    assert_eq!(
        shape(&more.add),
        vec![("row", "Read 20 pages", Some("habits"))]
    );
    assert!(more.update.is_empty(), "{:?}", more.update);
    let none = e
        .store
        .lifeapp_tuneup_preview(&h.instance_id, &obj(json!({"pick": []})))
        .unwrap();
    assert!(none.update.is_empty() && none.remove.is_empty(), "{none:?}");
    assert_eq!(
        shape(&none.stay),
        vec![("row", "Walk 8k steps", Some("habits"))]
    );

    let l = install(&e, "life-os", json!({}));
    let areas = e
        .store
        .lifeapp_tuneup_preview(
            &l.instance_id,
            &obj(json!({"areas": ["work", "health", "learning"]})),
        )
        .unwrap();
    print("life-os areas", &areas);
    assert_eq!(shape(&areas.add), vec![("row", "Learning", Some("areas"))]);
    assert!(areas.update.is_empty(), "{:?}", areas.update);
    assert_eq!(shape(&areas.stay), vec![("row", "Home", Some("areas"))]);

    let t = install(
        &e,
        "tax-organizer",
        json!({"jurisdiction": {"country": "US", "year": 2026}, "income": ["employment"]}),
    );
    let se = e
        .store
        .lifeapp_tuneup_preview(
            &t.instance_id,
            &obj(json!({"income": ["employment", "self_employment"]})),
        )
        .unwrap();
    print("tax income +se", &se);
    assert!(se.update.is_empty(), "{:?}", se.update);
    let rows: Vec<_> = shape(&se.add)
        .into_iter()
        .filter(|r| r.0 == "row")
        .collect();
    assert_eq!(
        rows,
        vec![
            ("row", "1099-NEC", Some("documents")),
            ("row", "1099-K", Some("documents")),
            ("row", "Q1", Some("estimates")),
            ("row", "Q2", Some("estimates")),
            ("row", "Q3", Some("estimates")),
            ("row", "Q4", Some("estimates"))
        ]
    );
    assert_eq!(items(&se.add, "database"), vec!["Mileage log"]);
}

/// The id of the row titled `title` in database `db`.
fn row_titled(e: &common::Env, db: &str, title: &str) -> String {
    let prop = e.store.db_get_schema(db).unwrap().database.primary_prop_id;
    e.store
        .db_query_all(db, None)
        .unwrap()
        .into_iter()
        .find(|r| {
            r.values
                .get(&prop)
                .is_some_and(|v| emp_store::query::cells::plain_text(v) == title)
        })
        .map(|r| r.id)
        .unwrap_or_else(|| panic!("no row {title}"))
}

/// The rows Money's answers make (an account, a bill, a goal) are listed one by one like the others, and a row you
/// renamed is listed under its new name when a tune-up no longer makes it, as the browser preview mirrors them
/// (r3-apps#2/#3 round 3 review): the account stays (Transactions relate to Accounts), the renamed habit stays.
#[test]
fn tune_up_money_rows_and_renamed_rows() {
    let e = common::env(false);
    register_packs(&e.store);
    let m = install(&e, "money-hq", json!({}));
    let accounts = json!([
        {"name": "Checking", "type": "checking", "balance": 0, "onBudget": true},
        {"name": "Savings", "type": "savings", "balance": 500, "onBudget": true}
    ]);
    let more = e
        .store
        .lifeapp_tuneup_preview(&m.instance_id, &obj(json!({ "accounts": accounts })))
        .unwrap();
    print("money +savings", &more);
    assert_eq!(shape(&more.add), vec![("row", "Savings", Some("accounts"))]);
    assert!(more.update.is_empty(), "{:?}", more.update);
    let fewer = e
        .store
        .lifeapp_tuneup_preview(
            &m.instance_id,
            &obj(json!({"accounts": [{"name": "Savings", "type": "savings", "balance": 500}]})),
        )
        .unwrap();
    print("money -checking", &fewer);
    assert_eq!(
        shape(&fewer.stay),
        vec![("row", "Checking", Some("accounts"))]
    );
    assert!(fewer.remove.is_empty(), "{:?}", fewer.remove);
    let bill = e
        .store
        .lifeapp_tuneup_preview(
            &m.instance_id,
            &obj(json!({"bills": [{"name": "Internet", "amount": 60}], "goals": [{"name": "Vacation", "target": 2000}]})),
        )
        .unwrap();
    print("money +bill +goal", &bill);
    assert_eq!(
        shape(&bill.add),
        vec![
            ("row", "Internet", Some("recurring")),
            ("row", "Vacation", Some("goals"))
        ]
    );

    let pick = json!([{"name": "Walk 8k steps", "type": "count", "schedule": "daily", "target": 8000, "unit": "steps"}]);
    let h = install(&e, "habits", json!({ "pick": pick }));
    // The Habits database (the hub dashboard shares its title).
    let habits = h
        .created
        .iter()
        .find(|id| {
            e.store.page_get(id).is_ok_and(|p| p.meta.title == "Habits")
                && e.store.db_get_schema(id).is_ok()
        })
        .cloned()
        .expect("the Habits database");
    let walk = row_titled(&e, &habits, "Walk 8k steps");
    let prop = e
        .store
        .db_get_schema(&habits)
        .unwrap()
        .database
        .primary_prop_id;
    e.store
        .db_rows_update(vec![emp_store::query::model::RowUpdate::one(
            &walk,
            &prop,
            Some(CellValue::text("Walk 10k steps")),
        )])
        .unwrap();
    let none = e
        .store
        .lifeapp_tuneup_preview(&h.instance_id, &obj(json!({"pick": []})))
        .unwrap();
    print("habits renamed, none", &none);
    assert_eq!(
        shape(&none.stay),
        vec![("row", "Walk 10k steps", Some("habits"))]
    );
}

/// A bill with a schedule that nobody touched is still as Money made it once upkeep has filled its calculated
/// "Next date", so a tune-up that drops it takes it away with its reminders (apps round 3 review #2: the stored
/// computed cell made it "Stays … because you changed them"). A bill you edited stays.
#[test]
fn a_scheduled_bill_upkeep_filled_goes_when_the_answers_drop_it() {
    let e = common::env(false);
    register_packs(&e.store);
    let bills = json!([
        {"name": "Phone", "amount": 40, "schedule": "FREQ=MONTHLY;BYMONTHDAY=1"},
        {"name": "Rent", "amount": 1500, "schedule": "FREQ=MONTHLY;BYMONTHDAY=1"}
    ]);
    let m = install(&e, "money-hq", json!({ "bills": bills }));
    let recurring = m
        .created
        .iter()
        .find(|id| {
            e.store
                .page_get(id)
                .is_ok_and(|p| p.meta.title == "Recurring")
                && e.store.db_get_schema(id).is_ok()
        })
        .cloned()
        .expect("the Recurring database");
    let schema = e.store.db_get_schema(&recurring).unwrap();
    let prop = |role: &str| {
        schema
            .properties
            .iter()
            .find(|p| p.role.as_deref() == Some(role))
            .map(|p| p.id.clone())
            .unwrap_or_else(|| panic!("no {role}"))
    };
    let (next, amount) = (prop("rec.next"), prop("rec.amount"));
    let phone = row_titled(&e, &recurring, "Phone");
    let rent = row_titled(&e, &recurring, "Rent");
    // What the desktop app's upkeep writes (src-tauri `recurring_next`): each bill's next date.
    let day = |d: &str| CellValue::Computed {
        v: emp_store::query::model::ComputedValue {
            kind: emp_store::query::model::ComputedKind::Date,
            value: json!(d),
            display: d.to_owned(),
        },
    };
    let n = e
        .store
        .lifeapp_set_computed(
            &recurring,
            vec![
                (phone.clone(), next.clone(), day("2027-01-01")),
                (rent.clone(), next.clone(), day("2027-01-01")),
            ],
            None,
        )
        .unwrap();
    assert_eq!(n, 2, "upkeep wrote both next dates");
    // You change the rent; the phone bill is as Money made it.
    e.store
        .db_rows_update(vec![emp_store::query::model::RowUpdate::one(
            &rent,
            &amount,
            Some(CellValue::Money {
                v: Some("1550.00".into()),
                cur: "USD".into(),
            }),
        )])
        .unwrap();
    let none = obj(json!({ "bills": [] }));
    let d = e
        .store
        .lifeapp_tuneup_preview(&m.instance_id, &none)
        .unwrap();
    print("money bills dropped", &d);
    let rows = |l: &[PlanItem]| -> Vec<String> {
        l.iter()
            .filter(|i| i.kind == "row")
            .map(|i| i.title.clone())
            .collect()
    };
    assert_eq!(rows(&d.remove), vec!["Phone"]);
    assert_eq!(rows(&d.stay), vec!["Rent"]);
    assert!(
        d.remove.iter().any(|i| i.kind == "reminder"),
        "the bill reminders go: {:?}",
        d.remove
    );
    e.store
        .lifeapp_tuneup_apply(&m.instance_id, &none, &[], &NoProgress)
        .unwrap();
    let left: Vec<String> = e
        .store
        .db_query_all(&recurring, None)
        .unwrap()
        .into_iter()
        .map(|r| {
            r.values
                .get(&schema.database.primary_prop_id)
                .map(emp_store::query::cells::plain_text)
                .unwrap_or_default()
        })
        .collect();
    assert_eq!(left, vec!["Rent"]);
}

/// Habits set up with sample data and the default pick ("Walk 8k steps") has one walking habit, not the answers' row and
/// a sample row of the same name; the sample log entries are on the habit you picked, and removing the sample data
/// leaves it (the browser preview logs sample entries against the habits you picked).
#[test]
fn habits_with_sample_data_has_each_habit_once() {
    let e = common::env(false);
    let h = e
        .store
        .lifeapp_install_in(
            &LifeappInstall {
                app_id: "habits".into(),
                answers: Map::new(),
                mode: Mode::Quick,
                disabled_keys: vec![],
                workspace_id: e.workspace(),
                sample_data: true,
            },
            None,
            &NoProgress,
        )
        .unwrap();
    let db = |title: &str| {
        h.created
            .iter()
            .find(|id| {
                e.store.page_get(id).is_ok_and(|p| p.meta.title == title)
                    && e.store.db_get_schema(id).is_ok()
            })
            .cloned()
            .unwrap_or_else(|| panic!("no {title} database"))
    };
    let (habits, log) = (db("Habits"), db("Habit log"));
    let titles = |id: &str| -> Vec<String> {
        let prop = e.store.db_get_schema(id).unwrap().database.primary_prop_id;
        e.store
            .db_query_all(id, None)
            .unwrap()
            .into_iter()
            .map(|r| {
                r.values
                    .get(&prop)
                    .map(emp_store::query::cells::plain_text)
                    .unwrap_or_default()
            })
            .collect()
    };
    let names = titles(&habits);
    assert_eq!(
        names.iter().filter(|n| *n == "Walk 8k steps").count(),
        1,
        "{names:?}"
    );
    let walk = row_titled(&e, &habits, "Walk 8k steps");
    let rel = e
        .store
        .db_get_schema(&log)
        .unwrap()
        .properties
        .into_iter()
        .find(|p| p.kind == PropType::Relation)
        .map(|p| p.id)
        .expect("the log's habit relation");
    let on_walk = e
        .store
        .db_query_all(&log, None)
        .unwrap()
        .into_iter()
        .filter(
            |r| matches!(r.values.get(&rel), Some(CellValue::Relation { v }) if v.contains(&walk)),
        )
        .count();
    assert!(on_walk > 10, "sample walks on the picked habit: {on_walk}");
    e.store.lifeapp_sample_data(&h.instance_id, false).unwrap();
    assert_eq!(titles(&habits), vec!["Walk 8k steps"]);
}
