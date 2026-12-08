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
