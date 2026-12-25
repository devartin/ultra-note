//! Templates put into a page and chosen for the daily note (`template_get`, `workspace_update.dailyTemplateId`).

mod common;

use common::{doc_of, env};
use emp_store::doc::NoResolver;
use emp_store::doc::markdown::to_markdown;
use emp_store::model::{DocOwnerKind, PageGet, TipTapNode, WorkspacePatch};

fn md(p: &PageGet) -> String {
    to_markdown(p.doc.as_ref().unwrap(), &NoResolver)
}

fn template(e: &common::Env) -> String {
    let id = e.page(None, "My morning");
    e.store
        .page_save_doc(
            &id,
            DocOwnerKind::Page,
            doc_of(&[
                "Grateful for @today",
                "Mail me@today.com",
                "Plan for @tomorrow at @time.",
            ]),
            0,
        )
        .unwrap();
    e.store.page_set_template(&id, true).unwrap();
    id
}

fn choose(e: &common::Env, id: Option<String>) {
    let patch = WorkspacePatch {
        daily_template_id: Some(id),
        ..WorkspacePatch::default()
    };
    e.store.workspace_update(&e.workspace(), patch).unwrap();
}

#[test]
fn a_daily_note_starts_from_the_chosen_template_with_its_own_dates() {
    let e = env(true);
    let id = template(&e);
    choose(&e, Some(id.clone()));
    assert_eq!(
        e.store.workspace_list().unwrap()[0]
            .daily_template_id
            .as_deref(),
        Some(id.as_str())
    );
    let note = e.store.daily_note_open("2027-03-08").unwrap();
    let text = md(&e.store.page_get(&note.id).unwrap());
    assert!(text.contains("Grateful for @2027-03-08"), "{text}");
    assert!(text.contains("Plan for @2027-03-09 at "), "{text}");
    assert!(text.contains("me@today.com"), "{text}");
    assert!(!text.contains("Focus"), "{text}");
    // Opened again it is the same note, and the template keeps its words.
    assert_eq!(e.store.daily_note_open("2027-03-08").unwrap().id, note.id);
    assert!(md(&e.store.page_get(&id).unwrap()).contains("Grateful for @today"));

    // The template in Trash, or taken back: the built-in layout.
    e.store.page_delete(std::slice::from_ref(&id)).unwrap();
    let note = e.store.daily_note_open("2027-03-09").unwrap();
    assert!(md(&e.store.page_get(&note.id).unwrap()).contains("Focus"));
    e.store.page_restore(std::slice::from_ref(&id)).unwrap();
    choose(&e, None);
    let note = e.store.daily_note_open("2027-03-10").unwrap();
    assert!(md(&e.store.page_get(&note.id).unwrap()).contains("Focus"));
}

#[test]
fn a_template_is_read_with_fresh_blocks_and_applied_with_its_dates() {
    let e = env(false);
    let id = template(&e);
    let block_ids = |nodes: &[TipTapNode]| -> Vec<String> {
        nodes
            .iter()
            .flat_map(|g| g.children())
            .filter_map(|b| b.attr_str("id").map(str::to_owned))
            .collect()
    };
    let stored = e.store.page_get(&id).unwrap().doc.unwrap();
    let (title, doc) = e.store.template_get(&id).unwrap();
    assert_eq!(title, "My morning");
    let fresh = block_ids(&doc.content);
    assert_eq!(fresh.len(), 3);
    assert!(
        fresh
            .iter()
            .all(|b| !block_ids(&stored.content).contains(b))
    );
    assert!(!to_markdown(&doc, &NoResolver).contains("@today\n"));

    let made = e.store.template_apply(&id, &e.workspace(), None).unwrap();
    assert!(!md(&e.store.page_get(&made.id).unwrap()).contains("for @today"));

    let builtin = e.store.template_list(&e.workspace()).unwrap();
    let b = builtin.iter().find(|t| t.builtin).unwrap();
    assert_eq!(e.store.template_get(&b.id).unwrap().0, b.title);
    let page = e.page(None, "Not a template");
    assert_eq!(e.store.template_get(&page).unwrap_err().code(), "NOT_FOUND");
}
