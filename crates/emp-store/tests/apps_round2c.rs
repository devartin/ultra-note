//! Apps round 2C: Taxes outside the United States builds the Generic organizer (no US pages, forms or deadlines),
//! and Getting Started's "Write a document" ticks for a document only (not a project or a dashboard).

mod common;

use std::sync::Arc;
use std::sync::atomic::AtomicI64;

use common::{ManualClock, T0, options};
use emp_crypto::KdfParams;
use emp_store::NoProgress;
use emp_store::lifeapps::answers::Mode;
use emp_store::model::{AutoLock, PageCreate, PageFlags, PageKind};
use emp_store::query::model::{CellValue, PropType};
use emp_store::repo::lifeapps::{InstallResult, LifeappInstall};
use emp_store::{CreateOptions, Store};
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

/// The titles of everything the install made, and the title → id map.
fn made(e: &common::Env, created: &[String]) -> Vec<(String, String)> {
    created
        .iter()
        .filter_map(|id| {
            e.store
                .page_get(id)
                .ok()
                .map(|p| (p.meta.title.clone(), id.clone()))
        })
        .collect()
}

fn row_titles(e: &common::Env, db: &str) -> Vec<String> {
    let schema = e.store.db_get_schema(db).unwrap();
    let title = schema
        .properties
        .iter()
        .find(|p| p.kind == PropType::Title)
        .map(|p| p.id.clone())
        .unwrap();
    e.store
        .db_query_all(db, None)
        .unwrap()
        .iter()
        .map(|r| match r.values.get(&title) {
            Some(CellValue::Text { v }) => v.iter().map(|t| t.text.as_str()).collect(),
            _ => String::new(),
        })
        .collect()
}

fn install_tax(e: &common::Env, answers: Value, mode: Mode) -> InstallResult {
    e.store
        .lifeapp_install_in(
            &LifeappInstall {
                app_id: "tax-organizer".into(),
                answers: obj(answers),
                mode,
                disabled_keys: vec![],
                workspace_id: e.workspace(),
                sample_data: false,
            },
            None,
            &NoProgress,
        )
        .unwrap()
}

#[test]
fn taxes_outside_the_us_build_the_generic_organizer() {
    for mode in [Mode::Quick, Mode::Guided] {
        let e = common::env(false);
        register_packs(&e.store);
        let res = install_tax(
            &e,
            json!({"jurisdiction": {"country": "CA", "year": 2026}}),
            mode,
        );
        let titles: Vec<String> = made(&e, &res.created).into_iter().map(|(t, _)| t).collect();
        for us in [
            "Estimator",
            "Quarterly payments",
            "Preparer packet",
            "Year-end planning checklist",
            "Record retention guide",
            "Estimated payments",
            "Mileage log",
        ] {
            assert!(
                !titles.iter().any(|t| t == us),
                "{mode:?}: {us} made for Canada: {titles:?}"
            );
        }
        let ids: std::collections::BTreeMap<String, String> =
            made(&e, &res.created).into_iter().collect();
        let docs = ids.get("Document checklist").expect("documents");
        assert_eq!(row_titles(&e, docs), vec!["Last year's tax return"]);
        let deadlines = ids.get("Deadlines").expect("deadlines");
        assert!(
            row_titles(&e, deadlines).is_empty(),
            "no US deadlines for Canada"
        );
        assert!(ids.contains_key("Deductions & credits"));
        // No US deadline or estimated-payment reminders either.
        let reminders = e.store.reminder_list(0, i64::MAX).unwrap();
        assert!(reminders.is_empty(), "{mode:?}: {reminders:?}");
    }
}

#[test]
fn taxes_in_the_us_keep_the_federal_pages_and_forms() {
    let e = common::env(false);
    register_packs(&e.store);
    let res = install_tax(
        &e,
        json!({"jurisdiction": {"country": "US", "year": 2026}, "income": ["employment"]}),
        Mode::Quick,
    );
    let ids: std::collections::BTreeMap<String, String> =
        made(&e, &res.created).into_iter().collect();
    for us in [
        "Estimator",
        "Quarterly payments",
        "Year-end planning checklist",
        "Record retention guide",
        "Estimated payments",
    ] {
        assert!(ids.contains_key(us), "{us} missing: {:?}", ids.keys());
    }
    let docs = row_titles(&e, ids.get("Document checklist").unwrap());
    assert!(
        docs.iter().any(|d| d == "W-2"),
        "W-2 expected for employment: {docs:?}"
    );
}

fn env_with_tour() -> common::Env {
    let dir = tempfile::tempdir().unwrap();
    let clock = Arc::new(ManualClock(AtomicI64::new(T0)));
    let mut opts = options(dir.path(), &clock);
    opts.starter_tour = true;
    let created = Store::create(
        dir.path(),
        CreateOptions {
            password: None,
            kdf: KdfParams::INSECURE_TEST,
            auto_lock: AutoLock::default(),
            workspace_name: Some("Personal".into()),
        },
        opts,
    )
    .unwrap();
    common::Env {
        dir,
        clock,
        store: created.store,
    }
}

fn ticked(e: &common::Env) -> bool {
    e.store
        .getting_started_state()
        .unwrap()
        .is_some_and(|st| st.done.iter().any(|d| d == "create_page"))
}

#[test]
fn write_a_document_ticks_for_a_document_only() {
    let e = env_with_tour();
    let w = e.workspace();
    let mut project = PageCreate::new(&w, None, PageKind::Doc, "Kitchen");
    project.flags = Some(PageFlags {
        project: Some(true),
        ..PageFlags::default()
    });
    e.store.page_create(project).unwrap();
    assert!(!ticked(&e), "a new project ticked \"Write a document\"");
    e.store
        .page_create(PageCreate::new(&w, None, PageKind::Dashboard, "Board"))
        .unwrap();
    assert!(!ticked(&e), "a dashboard ticked \"Write a document\"");
    e.store
        .page_create(PageCreate::new(&w, None, PageKind::Doc, "Notes"))
        .unwrap();
    assert!(ticked(&e), "a document did not tick \"Write a document\"");
}
