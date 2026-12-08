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

#[test]
fn a_markdown_file_is_named_by_its_opening_heading() {
    use emp_store::import::files::ImportFile;
    let e = env(false);
    let ws = e.workspace();
    let file = |path: &str, text: &str| ImportFile {
        path: path.into(),
        bytes: text.as_bytes().to_vec(),
    };
    let r = e
        .store
        .import_markdown(
            &ws,
            None,
            vec![
                file("notes.md", "# Garden notes\n\nPlant tomatoes in May.\n"),
                file(
                    "export.md",
                    "---\ntitle: \"Trip plan\"\n---\n\n# Trip plan\n\nPack light.\n",
                ),
                file(
                    "other.md",
                    "---\ntitle: Kept apart\n---\n# A heading\n\nBody\n",
                ),
                file("plain.md", "Just text, no heading.\n"),
            ],
            &NoProgress,
        )
        .unwrap();
    assert_eq!(r.root_ids.len(), 4);
    let titled = |t: &str| {
        let m = e
            .store
            .page_get_meta(&r.root_ids)
            .unwrap()
            .into_iter()
            .find(|m| m.title == t)
            .unwrap_or_else(|| panic!("no page called {t}"));
        serde_json::to_string(&e.store.page_get(&m.id).unwrap().doc).unwrap()
    };
    // The heading names the page and is not repeated as its first line.
    let garden = titled("Garden notes");
    assert!(!garden.contains("\"heading\""), "{garden}");
    assert!(garden.contains("Plant tomatoes"));
    // Ultranote's own export: front matter title and the same heading → one title, no heading.
    assert!(!titled("Trip plan").contains("\"heading\""));
    // A front matter title names the page; a different heading stays in the text.
    assert!(titled("Kept apart").contains("A heading"));
    // No heading: the file name.
    assert!(titled("plain").contains("Just text"));
}

#[test]
fn markdown_export_ends_a_list_before_the_next_block() {
    let e = env(false);
    let ws = e.workspace();
    let t = |s: &str| TipTapNode::text(s);
    let page = e
        .store
        .page_create({
            let mut req = PageCreate::new(&ws, None, PageKind::Doc, "Lists");
            req.doc = Some(doc(vec![
                TipTapNode::new("numberedItem").with_content(vec![t("second")]),
                TipTapNode::new("paragraph").with_content(vec![t("Some text")]),
                TipTapNode::new("todoItem")
                    .with_attr("checked", json!(true))
                    .with_content(vec![t("order seeds")]),
                TipTapNode::new("paragraph").with_content(vec![t("After")]),
            ]));
            req
        })
        .unwrap()
        .meta;
    let md = emp_store::doc::markdown::to_markdown(
        &e.store.page_get(&page.id).unwrap().doc.unwrap(),
        &emp_store::doc::NoResolver,
    );
    assert!(md.contains("1. second\n\nSome text"), "{md}");
    assert!(md.contains("- [x] order seeds\n\nAfter"), "{md}");
}

#[test]
fn chart_key_number_watchlist_and_contents_blocks_survive_markdown_export_and_import() {
    // Review r3: exported as `emp-block` fences and imported again, each block comes back as itself (not as a code
    // block of JSON), through the same store calls the export_pages and import_markdown commands make.
    use emp_store::import::files::ImportFile;
    let e = env(false);
    let ws = e.workspace();
    let t = |s: &str| TipTapNode::text(s);
    let source = json!({
        "kind": "sheet",
        "workbookId": "01a2361b-7713-724c-b3fe-09243fb267a2",
        "range": "Data!A1:B3",
        "sheetId": "01a2361b-773e-7068-8b4e-a5776380e467"
    });
    let chart = TipTapNode::new("chart")
        .with_attr("source", source.clone())
        .with_attr(
            "spec",
            json!({"type": "bar", "x": {"prop": "$created"}, "y": [{"agg": "sum"}]}),
        );
    let kpi = TipTapNode::new("kpi")
        .with_attr("source", source)
        .with_attr("agg", json!("sum"))
        .with_attr("label", json!("Total"));
    let page = e
        .store
        .page_create({
            let mut req = PageCreate::new(&ws, None, PageKind::Doc, "Dashboard");
            req.doc = Some(doc(vec![
                TipTapNode::new("paragraph").with_content(vec![t("Before")]),
                chart.clone(),
                kpi.clone(),
                TipTapNode::new("watchlist").with_attr("watchlistId", json!("w1")),
                TipTapNode::new("toc"),
                TipTapNode::new("paragraph").with_content(vec![t("After")]),
            ]));
            req
        })
        .unwrap()
        .meta;
    let out = tempfile::tempdir().unwrap();
    e.store
        .export_pages(
            std::slice::from_ref(&page.id),
            out.path(),
            ExportOptions {
                format: ExportFormat::Markdown,
                include_children: false,
                include_assets: false,
            },
            &NoProgress,
        )
        .unwrap();
    let md = std::fs::read_to_string(out.path().join("Dashboard.md")).unwrap();
    assert_eq!(md.matches("```emp-block\n").count(), 4, "{md}");
    let r = e
        .store
        .import_markdown(
            &ws,
            None,
            vec![ImportFile {
                path: "Dashboard.md".into(),
                bytes: md.into_bytes(),
            }],
            &NoProgress,
        )
        .unwrap();
    assert_eq!(r.root_ids.len(), 1);
    let back = e.store.page_get(&r.root_ids[0]).unwrap().doc.unwrap();
    let blocks: Vec<&TipTapNode> = back.content[0]
        .children()
        .iter()
        .filter_map(|c| c.children().first())
        .collect();
    let kinds: Vec<&str> = blocks.iter().map(|n| n.kind.as_str()).collect();
    assert_eq!(
        kinds,
        vec!["paragraph", "chart", "kpi", "watchlist", "toc", "paragraph"]
    );
    assert_eq!(blocks[1].attrs, chart.attrs);
    assert_eq!(blocks[2].attrs, kpi.attrs);
    assert_eq!(blocks[3].attr_str("watchlistId"), Some("w1"));
}
