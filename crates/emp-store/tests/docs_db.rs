//! Documents and databases (Ultranote 1.0 docs-db lane): page defaults, Markdown export of links and embeds,
//! backlink snippets that name the pages they mention.

mod common;

use common::{env, mention};
use emp_store::NoProgress;
use emp_store::backup::export::{ExportFormat, ExportOptions};
use emp_store::model::{
    DocOwnerKind, PageCreate, PageFont, PageKind, TipTapDoc, TipTapNode, WorkspaceDefaults,
    WorkspacePatch,
};
use emp_store::query::model::DbCreate;
use serde_json::json;

fn doc(blocks: Vec<TipTapNode>) -> TipTapDoc {
    TipTapDoc::from_blocks(
        blocks
            .into_iter()
            .map(|n| emp_store::doc::schema::container(n, None).unwrap())
            .collect(),
    )
}

#[test]
fn new_documents_start_with_the_workspace_page_defaults() {
    // EE-14: Settings → Appearance → page defaults apply to a new document (not to databases, not to templates).
    let e = env(false);
    let ws = e.workspace();
    let plain = e
        .store
        .page_create(PageCreate::new(&ws, None, PageKind::Doc, "Before"))
        .unwrap()
        .meta;
    assert_eq!(plain.flags.font, None);
    assert_eq!(plain.flags.full_width, None);
    e.store
        .workspace_update(
            &ws,
            WorkspacePatch {
                defaults: Some(WorkspaceDefaults {
                    font: PageFont::Serif,
                    full_width: true,
                    small_text: true,
                }),
                ..Default::default()
            },
        )
        .unwrap();
    let page = e
        .store
        .page_create(PageCreate::new(&ws, None, PageKind::Doc, "After"))
        .unwrap()
        .meta;
    assert_eq!(page.flags.font, Some(PageFont::Serif));
    assert_eq!(page.flags.full_width, Some(true));
    assert_eq!(page.flags.small_text, Some(true));
    // Flags in the request still win.
    let mut req = PageCreate::new(&ws, None, PageKind::Doc, "Narrow");
    req.flags = Some(emp_store::model::PageFlags {
        full_width: Some(false),
        ..Default::default()
    });
    assert_eq!(
        e.store.page_create(req).unwrap().meta.flags.full_width,
        Some(false)
    );
}

#[test]
fn markdown_export_names_linked_pages_and_embedded_databases() {
    // ED-14: a mention of a page outside the export reads as its title, an inline database as a link (not JSON).
    let e = env(false);
    let ws = e.workspace();
    let plan = e.page(None, "Trip plan");
    let page = e.page(None, "Notes");
    let db = e
        .store
        .db_create(DbCreate {
            inline: true,
            ..DbCreate::new(&ws, Some(&page), "Reading list")
        })
        .unwrap();
    let body = doc(vec![
        TipTapNode::new("paragraph").with_content(vec![
            TipTapNode::text("See "),
            mention(&plan),
            TipTapNode::text(" first."),
        ]),
        TipTapNode::new("table").with_content(vec![TipTapNode::new("tableRow").with_content(
            vec![
                TipTapNode::new("tableCell").with_content(vec![TipTapNode::text("c1")]),
                TipTapNode::new("tableCell").with_content(vec![TipTapNode::text("c2|pipe")]),
            ],
        )]),
        TipTapNode::new("databaseView")
            .with_attr("databaseId", json!(db.page.id))
            .with_attr("linked", json!(false)),
    ]);
    e.store
        .page_save_doc(&page, DocOwnerKind::Page, body, 0)
        .unwrap();
    let out = tempfile::tempdir().unwrap();
    e.store
        .export_pages(
            std::slice::from_ref(&page),
            out.path(),
            ExportOptions {
                format: ExportFormat::Markdown,
                include_children: false,
                include_assets: false,
            },
            &NoProgress,
        )
        .unwrap();
    let md = std::fs::read_to_string(out.path().join("Notes.md")).unwrap();
    assert!(
        md.contains(&format!("See [Trip plan](emp://page/{plan}) first.")),
        "{md}"
    );
    assert!(md.contains("| c1 | c2\\|pipe |"), "{md}");
    assert!(
        md.contains(&format!("[Reading list](emp://page/{})", db.page.id)),
        "{md}"
    );
    assert!(!md.contains("emp-block"), "{md}");
}

#[test]
fn backlinks_name_the_pages_a_snippet_mentions() {
    // ED-29: "See @Plan and also @Budget", not "See and also".
    let e = env(false);
    let plan = e.page(None, "Plan");
    let budget = e.page(None, "Budget");
    let src = e.page(None, "Source");
    let body = doc(vec![TipTapNode::new("paragraph").with_content(vec![
        TipTapNode::text("See "),
        mention(&plan),
        TipTapNode::text(" and also "),
        mention(&budget),
    ])]);
    e.store
        .page_save_doc(&src, DocOwnerKind::Page, body, 0)
        .unwrap();
    let links = e.store.page_backlinks(&plan).unwrap();
    assert_eq!(links.len(), 1);
    assert_eq!(links[0].snippet, "See @Plan and also @Budget");
}
