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
        assert_eq!(row_titles(&e, docs), vec!["Last year’s tax return"]);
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

fn live(e: &common::Env, id: &str) -> bool {
    e.store
        .page_get(id)
        .is_ok_and(|p| p.meta.deleted_at.is_none())
}

/// fix2c-apps r2 #3: a tune-up from the United States to Canada takes away what only the US organizer makes (US
/// deadline reminders and rows, the W-2, the US pages and the estimated payments database), says so in its review,
/// leaves what the user changed, and a tune-up back brings it all back.
#[test]
fn a_tune_up_to_another_country_takes_away_the_us_records() {
    let e = common::env(false);
    register_packs(&e.store);
    let us = json!({"jurisdiction": {"country": "US", "year": 2026}, "income": ["employment"]});
    let ca = json!({"jurisdiction": {"country": "CA", "year": 2026}, "income": ["employment"]});
    let res = install_tax(&e, us.clone(), Mode::Quick);
    let ids: std::collections::BTreeMap<String, String> =
        made(&e, &res.created).into_iter().collect();
    let reminders_us = e.store.reminder_list(0, i64::MAX).unwrap().len();
    assert!(reminders_us > 0, "the US organizer sets deadline reminders");
    let deadlines = ids.get("Deadlines").unwrap().clone();
    let docs = ids.get("Document checklist").unwrap().clone();
    let deadline_rows = row_titles(&e, &deadlines);
    assert!(!deadline_rows.is_empty(), "US deadlines are filled in");
    // The user renames one US page: a tune-up must not throw their work away.
    let checklist = ids.get("Year-end planning checklist").unwrap().clone();
    e.store
        .page_update_meta(
            &checklist,
            emp_store::model::PageMetaPatch {
                title: Some("My year-end list".into()),
                ..Default::default()
            },
        )
        .unwrap();

    // Search finds the US deadline rows while they are there (r3 #1).
    e.store.search_reindex(&NoProgress).unwrap();
    assert!(
        e.store
            .wait_index_ready(std::time::Duration::from_secs(10))
            .unwrap()
    );
    let row_hits = |e: &common::Env, q: &str| -> Vec<String> {
        e.store
            .search_query(q, None, 10, 1)
            .unwrap()
            .hits
            .into_iter()
            .filter(|h| h.kind == emp_store::model::SearchHitKind::Row)
            .map(|h| h.title)
            .collect()
    };
    assert_eq!(
        row_hits(&e, "wage statement"),
        vec!["Your wage statement (W-2) from your employer is due"]
    );

    let diff = e
        .store
        .lifeapp_tuneup_preview(&res.instance_id, &obj(ca.clone()))
        .unwrap();
    let removed: Vec<(&str, &str)> = diff
        .remove
        .iter()
        .map(|i| (i.kind.as_str(), i.title.as_str()))
        .collect();
    for (kind, title) in [
        ("page", "Estimator"),
        ("page", "Quarterly payments"),
        ("page", "Record retention guide"),
        ("database", "Estimated payments"),
        ("row", "W-2"),
    ] {
        assert!(
            removed.contains(&(kind, title)),
            "{kind} {title} not in the review's removals: {removed:?}"
        );
    }
    assert!(
        removed.iter().any(|(k, _)| *k == "reminder"),
        "the US reminders are listed: {removed:?}"
    );
    assert!(
        removed.iter().filter(|(k, _)| *k == "row").count() > deadline_rows.len(),
        "the US deadline rows are listed: {removed:?}"
    );
    let stays: Vec<&str> = diff.stay.iter().map(|i| i.key.as_str()).collect();
    assert_eq!(diff.stay.len(), 1, "only the renamed page stays: {stays:?}");
    assert!(
        !removed
            .iter()
            .any(|(_, t)| *t == "Year-end planning checklist"),
        "the renamed page is not removed"
    );

    e.store
        .lifeapp_tuneup_apply(&res.instance_id, &obj(ca), &[], &NoProgress)
        .unwrap();
    assert!(
        e.store.reminder_list(0, i64::MAX).unwrap().is_empty(),
        "no US reminders after moving to Canada"
    );
    assert!(row_titles(&e, &deadlines).is_empty(), "no US deadline rows");
    // fix2c-apps r3 #1: the rows it took away leave search at once (a hit opened "This row doesn't exist").
    assert!(
        row_hits(&e, "wage statement").is_empty(),
        "search still finds a deleted row: {:?}",
        row_hits(&e, "wage statement")
    );
    assert_eq!(row_titles(&e, &docs), vec!["Last year’s tax return"]);
    for gone in [
        "Estimator",
        "Quarterly payments",
        "Record retention guide",
        "Estimated payments",
    ] {
        assert!(
            !live(&e, &ids[gone]),
            "{gone} is still live after the tune-up"
        );
    }
    assert!(live(&e, &checklist), "the renamed page stays");
    for kept in ["Deadlines", "Document checklist", "Deductions & credits"] {
        assert!(live(&e, &ids[kept]), "{kept} was removed");
    }
    // Nothing left to take away: a second review is empty.
    let again = e
        .store
        .lifeapp_tuneup_preview(
            &res.instance_id,
            &obj(
                json!({"jurisdiction": {"country": "CA", "year": 2026}, "income": ["employment"]}),
            ),
        )
        .unwrap();
    assert!(again.remove.is_empty(), "{:?}", again.remove);

    // fix2c-apps r3 #2: the review of the way back names the reminders it sets again, one item each (as `remove`
    // lists them), titled by their template and grouped under its key.
    let back = e
        .store
        .lifeapp_tuneup_preview(&res.instance_id, &obj(us.clone()))
        .unwrap();
    let rem: Vec<&emp_store::lifeapps::plan::PlanItem> =
        back.add.iter().filter(|i| i.kind == "reminder").collect();
    assert_eq!(rem.len(), reminders_us, "{:?}", back.add);
    let mut groups: Vec<(&str, &str)> = rem
        .iter()
        .map(|i| (i.parent_key.as_deref().unwrap_or(""), i.title.as_str()))
        .collect();
    groups.dedup();
    assert_eq!(
        groups,
        vec![
            ("deadline_first", "Deadline reminders"),
            ("deadline_second", "Final deadline reminders")
        ]
    );
    assert!(rem.iter().all(|i| i.key.starts_with("reminder:")));

    // Back to the United States: the pages come back from the Trash, and the rows and reminders are made again.
    e.store
        .lifeapp_tuneup_apply(&res.instance_id, &obj(us), &[], &NoProgress)
        .unwrap();
    assert_eq!(
        row_hits(&e, "wage statement"),
        vec!["Your wage statement (W-2) from your employer is due"],
        "a row made again is found again"
    );
    for back in ["Estimator", "Quarterly payments", "Estimated payments"] {
        assert!(live(&e, &ids[back]), "{back} did not come back");
    }
    assert_eq!(row_titles(&e, &deadlines).len(), deadline_rows.len());
    assert!(row_titles(&e, &docs).iter().any(|d| d == "W-2"));
    assert_eq!(
        e.store.reminder_list(0, i64::MAX).unwrap().len(),
        reminders_us
    );
}

/// fix2c-apps r3 #1, the same root cause on the other path that deletes rows for good: "Remove sample data" takes the
/// sample rows out of search at once (a hit for one opened "This row doesn't exist" until the next launch), and
/// adding sample data again makes them findable again. Plain and encrypted.
#[test]
fn removed_sample_rows_leave_search() {
    for encrypted in [false, true] {
        removed_sample_rows_leave_search_in(encrypted);
    }
}

fn removed_sample_rows_leave_search_in(encrypted: bool) {
    let e = common::env(encrypted);
    let res = e
        .store
        .lifeapp_install_in(
            &LifeappInstall {
                app_id: "life-os".into(),
                answers: obj(json!({"style": "gtd", "areas": ["work", "home"]})),
                mode: Mode::Quick,
                disabled_keys: vec![],
                workspace_id: e.workspace(),
                sample_data: true,
            },
            None,
            &NoProgress,
        )
        .unwrap();
    let row_hits = |q: &str| -> Vec<String> {
        e.store
            .search_query(q, None, 10, 1)
            .unwrap()
            .hits
            .into_iter()
            .filter(|h| h.kind == emp_store::model::SearchHitKind::Row)
            .map(|h| h.title)
            .collect()
    };
    assert_eq!(row_hits("summer vacation"), vec!["Plan summer vacation"]);
    let off = e
        .store
        .lifeapp_sample_data(&res.instance_id, false)
        .unwrap();
    assert!(off.rows > 0, "sample rows were removed");
    assert!(
        row_hits("summer vacation").is_empty(),
        "search still finds a removed sample row: {:?}",
        row_hits("summer vacation")
    );
    let on = e.store.lifeapp_sample_data(&res.instance_id, true).unwrap();
    assert_eq!(on.rows, off.rows, "the same sample rows come back");
    assert_eq!(row_hits("summer vacation"), vec!["Plan summer vacation"]);
}
