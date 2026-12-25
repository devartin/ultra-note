//! Mentions of database rows (a task, a client, a payment) and of headings in documents: what links there, what a search
//! finds and what an export writes.

mod common;

use common::env;
use emp_store::doc::html::to_html;
use emp_store::doc::markdown::to_markdown;
use emp_store::doc::schema::container;
use emp_store::doc::{NoResolver, PageResolver};
use emp_store::model::{DocOwnerKind, TipTapDoc, TipTapNode};
use emp_store::query::model::*;
use serde_json::json;

struct Titles;
impl PageResolver for Titles {
    fn title(&self, id: &str) -> Option<String> {
        (id == "0190-lisbon").then(|| "Lisbon in March".to_owned())
    }
}

fn line(text: &str, mention: TipTapNode) -> TipTapDoc {
    let p = TipTapNode::new("paragraph").with_content(vec![TipTapNode::text(text), mention]);
    TipTapDoc::from_blocks(vec![container(p, None).unwrap()])
}

fn row_mention(id: &str, label: &str) -> TipTapNode {
    TipTapNode::new("mention")
        .with_attr("kind", json!("row"))
        .with_attr("rowId", json!(id))
        .with_attr("label", json!(label))
}

#[test]
fn a_mentioned_task_knows_where_it_is_mentioned() {
    let e = env(true);
    let ws = e.workspace();
    let db = e
        .store
        .db_create(
            DbCreate::new(&ws, None, "Tasks")
                .with_properties(vec![PropertySpec::new("Task", PropType::Title)]),
        )
        .unwrap();
    let title = db.schema.property_named("Task").unwrap().id.clone();
    let row = e
        .store
        .db_row_create(RowCreate::new(&db.page.id).with(&title, CellValue::text("Water plants")))
        .unwrap();
    let note = e.page(None, "Meeting note");
    e.store
        .page_save_doc(
            &note,
            DocOwnerKind::Page,
            line("see ", row_mention(&row.id, "Water plants")),
            0,
        )
        .unwrap();
    let links = e.store.page_backlinks(&row.id).unwrap();
    assert_eq!(links.len(), 1);
    assert_eq!(links[0].source_id, note);
    assert_eq!(links[0].snippet, "see @Water plants");
    // What was stored is what was mentioned.
    let doc = e.store.page_get(&note).unwrap().doc.unwrap();
    assert!(serde_json::to_string(&doc).unwrap().contains(&row.id));
}

#[test]
fn exports_write_the_title_and_the_heading() {
    let row = line("see ", row_mention("0190-ab", "Water [the] plants"));
    assert_eq!(
        to_markdown(&row, &NoResolver).trim(),
        r"see [Water \[the\] plants](emp://row/0190-ab)"
    );
    assert!(
        to_html(&row, &NoResolver).contains("<a href=\"emp://row/0190-ab\">Water [the] plants</a>")
    );
    let heading = line(
        "see ",
        TipTapNode::new("mention")
            .with_attr("kind", json!("page"))
            .with_attr("pageId", json!("0190-lisbon"))
            .with_attr("blockId", json!("b1"))
            .with_attr("heading", json!("Budget")),
    );
    assert_eq!(
        to_markdown(&heading, &Titles).trim(),
        "see [Lisbon in March](emp://page/0190-lisbon): Budget"
    );
    assert!(to_html(&heading, &Titles).contains("Lisbon in March</a>: Budget"));
}
