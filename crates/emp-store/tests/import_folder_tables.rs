//! A folder or zip with tables, spreadsheets and Word documents among its notes, and our own export coming back.

mod common;

use common::env;
use emp_store::NoProgress;
use emp_store::import::files::ImportFile;
use emp_store::model::PageKind;

fn file(path: &str, bytes: impl Into<Vec<u8>>) -> ImportFile {
    ImportFile {
        path: path.into(),
        bytes: bytes.into(),
    }
}

fn xlsx() -> Vec<u8> {
    let mut wb = emp_sheets::Workbook::new();
    let s = wb.sheets()[0].id;
    wb.set_input(s, 0, 0, "2").unwrap();
    wb.set_input(s, 0, 1, "=A1*3").unwrap();
    emp_sheets::io::xlsx_export::export_xlsx(&wb).unwrap()
}

#[test]
fn tables_become_databases_with_their_notes_and_workbooks_spreadsheets() {
    let e = env(false);
    let ws = e.workspace();
    let before = e.store.page_tree(&ws).unwrap().len();
    let files = vec![
        file(
            "Life/Plan.md",
            "# Plan\nSee [[Dune]] and [books](Books.csv), [[Costs]].\n",
        ),
        file("Life/Books.csv", "Title,Rating\nDune,5\nEmma,4\nDune,3\n"),
        file(
            "Life/Books/Dune.md",
            "---\nTitle: Dune\nRating: 5\nid: abc\n---\n\n# Dune\n\nFirst copy\n",
        ),
        file("Life/Books/Dune (2).md", "# Dune\n\nSecond copy\n"),
        file("Life/Books/Other.md", "Not a row\n"),
        file("Life/Costs.xlsx", xlsx()),
        file("Life/broken.xlsx", "no zip"),
        file("Life/scan.pdf", "%PDF"),
        file("Life/clip.mp4", "x"),
        file("Life/b.pdf", "%PDF"),
    ];
    let r = e
        .store
        .import_markdown(&ws, None, files, &NoProgress)
        .unwrap();
    assert_eq!(
        (r.databases, r.rows, r.sheets),
        (1, 3, 1),
        "{:?}",
        r.warnings
    );
    // Life, Plan, and the folder page that holds the note without a row.
    assert_eq!(r.pages, 4);
    let tree = e.store.page_tree(&ws).unwrap();
    let life = tree.iter().find(|m| m.title == "Life").unwrap();
    let kind = |t: &str, k: PageKind| {
        tree.iter()
            .find(|m| m.title == t && m.kind == k)
            .unwrap_or_else(|| panic!("{t}"))
    };
    let (books, costs) = (
        kind("Books", PageKind::Database),
        kind("Costs", PageKind::Sheet),
    );
    assert_eq!(books.parent_id.as_ref(), Some(&life.id));
    assert_eq!(costs.parent_id.as_ref(), Some(&life.id));
    let rows = e.store.db_row_titles(&books.id).unwrap();
    let text =
        |i: usize| serde_json::to_string(&e.store.db_row_get(&rows[i].0).unwrap().doc).unwrap();
    assert!(
        text(0).contains("First copy") && !text(0).contains("Rating"),
        "{}",
        text(0)
    );
    assert!(text(2).contains("Second copy"));
    assert!(!text(1).contains("copy"));
    // Links reach the row, the database and the spreadsheet.
    let plan = tree.iter().find(|m| m.title == "Plan").unwrap();
    let doc = serde_json::to_string(&e.store.page_get(&plan.id).unwrap().doc).unwrap();
    for id in [&rows[0].0, &books.id, &costs.id] {
        assert!(doc.contains(id.as_str()), "{doc}");
    }
    // What could not come along is said, by kind.
    let said = r.warnings.join("\n");
    assert!(said.contains("broken.xlsx: "), "{said}");
    assert!(
        said.contains("Left out 3 files that no note uses: 2 PDF, 1 MP4."),
        "{said}"
    );
    // One undo takes all of it away.
    e.store.import_undo(&r.import_id).unwrap();
    assert_eq!(e.store.page_tree(&ws).unwrap().len(), before);
}

#[test]
fn our_own_export_comes_back_as_it_was() {
    let e = env(false);
    let ws = e.workspace();
    let csv = "Name,Amount\nRent,\"1200.5\"\nFood,30\n";
    let manifest = r#"{"app":"Ultranote","workspaces":[]}"#;
    let files = vec![
        file("all/manifest.json", manifest),
        file(
            "all/Home/pages/Trip.md",
            "---\ntitle: \"Trip\"\nid: x\n---\n\n# Trip\n\nPack\n",
        ),
        file(
            "all/Home/pages/Trip/Budget.md",
            "---\ntitle: \"Budget\"\n---\n\n# Budget\n\n*This sheet page is exported separately.*\n",
        ),
        file("all/Home/pages/Bills.csv", csv),
        file(
            "all/Home/pages/Bills.md",
            "---\ntitle: \"Bills\"\n---\n\n# Bills\n\nWhat we pay\n\nRows: [Bills.csv](<Bills.csv>)\n",
        ),
        file(
            "all/Home/pages/Bills/Rent.md",
            "---\n\"Name\": \"Rent\"\n\"Amount\": \"1200.5\"\nid: r1\n---\n\n# Rent\n\nBy bank\n",
        ),
        // A row that came between the two copies does not make a second database.
        file("all/Home/databases/Bills.csv", format!("{csv}Gas,4\n")),
        file("all/Home/sheets/Budget.xlsx", xlsx()),
        file("all/calendars/Work.ics", "BEGIN:VCALENDAR"),
    ];
    let r = e
        .store
        .import_markdown(&ws, None, files, &NoProgress)
        .unwrap();
    assert_eq!(
        (r.databases, r.rows, r.sheets),
        (1, 2, 1),
        "{:?}",
        r.warnings
    );
    let tree = e.store.page_tree(&ws).unwrap();
    let one = |t: &str| {
        let hits: Vec<_> = tree.iter().filter(|m| m.title == t).collect();
        assert_eq!(hits.len(), 1, "{t}");
        hits[0]
    };
    assert_eq!(one("Budget").kind, PageKind::Sheet);
    assert_eq!(one("Budget").parent_id.as_ref(), Some(&one("Trip").id));
    assert_eq!(one("Bills").kind, PageKind::Database);
    assert!(
        !tree
            .iter()
            .any(|m| m.title == "pages" || m.title == "sheets")
    );
    let about = serde_json::to_string(&e.store.page_get(&one("Bills").id).unwrap().doc).unwrap();
    assert!(
        about.contains("What we pay") && !about.contains("Rows:"),
        "{about}"
    );
    let rows = e.store.db_row_titles(&one("Bills").id).unwrap();
    let row = serde_json::to_string(&e.store.db_row_get(&rows[0].0).unwrap()).unwrap();
    assert!(row.contains("By bank") && row.contains("1200.5"), "{row}");
    assert_eq!(
        r.warnings,
        ["Left out 1 file that no note uses: 1 calendar."]
    );
}

#[test]
fn a_real_export_of_a_database_round_trips() {
    use emp_store::backup::export::{ExportFormat, ExportOptions};
    let e = env(false);
    let ws = e.workspace();
    let made = e
        .store
        .import_markdown(
            &ws,
            None,
            vec![
                file(
                    "Games.csv",
                    "Name,Score,Played\nChess,1.5,2026-03-04\nGo,2,2026-03-05\n",
                ),
                file("Games/Chess.md", "# Chess\n\nOpenings\n"),
            ],
            &NoProgress,
        )
        .unwrap();
    let dir = tempfile::tempdir().unwrap();
    let opts = ExportOptions {
        format: ExportFormat::Markdown,
        include_children: true,
        include_assets: true,
    };
    e.store
        .export_pages(&made.root_ids, dir.path(), opts, &NoProgress)
        .unwrap();
    let mut files = Vec::new();
    for sub in ["", "Games"] {
        for f in std::fs::read_dir(dir.path().join(sub)).unwrap().flatten() {
            if f.path().is_file() {
                let rel = f
                    .path()
                    .strip_prefix(dir.path())
                    .unwrap()
                    .to_string_lossy()
                    .replace('\\', "/");
                files.push(file(&rel, std::fs::read(f.path()).unwrap()));
            }
        }
    }
    let r = e
        .store
        .import_markdown(&ws, None, files, &NoProgress)
        .unwrap();
    assert_eq!(
        (r.pages, r.databases, r.rows),
        (0, 1, 2),
        "{:?}",
        r.warnings
    );
    let rows = e.store.db_row_titles(&r.root_ids[0]).unwrap();
    let chess = rows.iter().find(|r| r.1 == "Chess").unwrap();
    let doc = serde_json::to_string(&e.store.db_row_get(&chess.0).unwrap().doc).unwrap();
    assert!(doc.contains("Openings") && !doc.contains("Score"), "{doc}");
}

#[test]
fn a_web_page_and_a_text_file_become_pages() {
    let e = env(false);
    let ws = e.workspace();
    let html = "<html><head><title>Bread</title></head><body><h2>Dough</h2><ul><li>Flour<ul><li>Rye</li></ul></li></ul><p>See <a href=\"https://a.io\">this</a></p></body></html>";
    let r = e
        .store
        .import_markdown(&ws, None, vec![file("recipe.html", html)], &NoProgress)
        .unwrap();
    assert_eq!((r.pages, r.root_ids.len()), (1, 1));
    let page = e.store.page_get(&r.root_ids[0]).unwrap();
    assert_eq!(page.meta.title, "Bread");
    let doc = serde_json::to_string(&page.doc).unwrap();
    assert!(doc.contains("heading") && doc.contains("Rye") && doc.contains("https://a.io"));
    let r = e
        .store
        .import_markdown(
            &ws,
            None,
            vec![file("todo.txt", "Milk\n\nEggs\n")],
            &NoProgress,
        )
        .unwrap();
    assert_eq!(r.pages, 1);
    assert!(
        e.store
            .import_markdown(&ws, None, vec![file("a/photo.png", "x")], &NoProgress)
            .is_err()
    );
}

/// A Word document through the whole importer: its title names the page, its picture becomes a file of the workspace.
#[test]
fn a_word_document_becomes_a_page() {
    use std::io::Write;
    let body = r#"<w:document xmlns:w="w" xmlns:a="a" xmlns:r="r"><w:body><w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t>Minutes</w:t></w:r></w:p><w:p><w:r><w:t>Hello</w:t></w:r></w:p><w:p><w:r><w:drawing><a:blip r:embed="rId2"/></w:drawing></w:r></w:p></w:body></w:document>"#;
    let rels =
        r#"<Relationships><Relationship Id="rId2" Target="media/image1.png"/></Relationships>"#;
    let png: &[u8] =
        b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\0\x01\0\0\0\x01\x08\x06\0\0\0\x1f\x15\xc4\x89";
    let mut z = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let o = zip::write::SimpleFileOptions::default();
    for (name, bytes) in [
        ("word/document.xml", body.as_bytes()),
        ("word/_rels/document.xml.rels", rels.as_bytes()),
        ("word/media/image1.png", png),
    ] {
        z.start_file(name, o).unwrap();
        z.write_all(bytes).unwrap();
    }
    let bytes = z.finish().unwrap().into_inner();
    let e = env(false);
    let ws = e.workspace();
    let r = e
        .store
        .import_markdown(&ws, None, vec![file("a & b 100%.docx", bytes)], &NoProgress)
        .unwrap();
    let page = e.store.page_get(&r.root_ids[0]).unwrap();
    assert_eq!(page.meta.title, "Minutes");
    let doc = serde_json::to_string(&page.doc).unwrap();
    assert!(
        doc.contains("Hello") && doc.contains("\"assetId\""),
        "{doc} {:?}",
        r.warnings
    );
    assert!(r.warnings.is_empty(), "{:?}", r.warnings);
    let bad = vec![file("bad.docx", "PK nothing")];
    assert!(
        e.store
            .import_markdown(&ws, None, bad, &NoProgress)
            .is_err()
    );
}

/// All files under a folder, as an import takes them.
fn files_in(root: &std::path::Path) -> Vec<ImportFile> {
    let mut out = Vec::new();
    let mut dirs = vec![root.to_owned()];
    while let Some(d) = dirs.pop() {
        for f in std::fs::read_dir(d).unwrap().flatten() {
            if f.path().is_dir() {
                dirs.push(f.path());
            } else {
                let rel = f.path().strip_prefix(root).unwrap().to_owned();
                out.push(file(
                    &rel.to_string_lossy().replace('\\', "/"),
                    std::fs::read(f.path()).unwrap(),
                ));
            }
        }
    }
    out
}

/// What a person made comes back from our own export: attached files, captions, icon, cover, project, column types.
#[test]
fn an_export_keeps_files_looks_and_column_types() {
    use emp_store::backup::export::{ExportFormat, ExportOptions};
    use emp_store::model::{
        AssetImport, Cover, DocOwnerKind, Icon, PageFlags, PageMetaPatch, TipTapDoc, TipTapNode,
    };
    use emp_store::query::model::{CellValue, PropType};
    use serde_json::json;
    let a = env(false);
    let ws = a.workspace();
    let asset = |name: &str, mime: &str, bytes: &[u8]| {
        a.store
            .asset_import(
                AssetImport {
                    workspace_id: ws.clone(),
                    name: name.into(),
                    mime: mime.into(),
                    len: bytes.len() as u64,
                    source: "upload".into(),
                    origin_url: None,
                },
                bytes,
            )
            .unwrap()
            .id
    };
    let png = b"\x89PNG\r\n\x1a\n0000000000";
    let photo = asset("Harbour view.png", "image/png", png);
    let cover = asset("Cover.png", "image/png", b"\x89PNG\r\n\x1a\n1111111111");
    let ticket = asset(
        "Ticket (return).pdf",
        "application/pdf",
        b"%PDF-1.4\n%%EOF\n",
    );
    let trip = a.page(None, "Trip");
    let block = |n: TipTapNode| emp_store::doc::schema::container(n, None).unwrap();
    let text = |t: &str| TipTapNode::new("paragraph").with_content(vec![TipTapNode::text(t)]);
    let doc = TipTapDoc::from_blocks(vec![
        block(text("Pack")),
        block(
            TipTapNode::new("image")
                .with_attr("assetId", json!(photo))
                .with_attr("caption", json!("At dusk")),
        ),
        block(TipTapNode::new("file").with_attr("assetId", json!(ticket))),
    ]);
    a.store
        .page_save_doc(&trip, DocOwnerKind::Page, doc, 0)
        .unwrap();
    a.store
        .page_update_meta(
            &trip,
            PageMetaPatch {
                title: None,
                icon: Some(Some(Icon::Emoji { v: "🧳".into() })),
                cover: Some(Some(Cover::Asset {
                    asset_id: cover,
                    pos_y: 0.25,
                })),
                flags: Some(PageFlags {
                    project: Some(true),
                    ..PageFlags::default()
                }),
            },
        )
        .unwrap();
    let made = a
        .store
        .import_markdown(
            &ws,
            Some(&trip),
            vec![file(
                "Places.csv",
                "Name,Cost,Kind,Tags,Score\nTram,3.5,Ride,\"fun, cheap\",4\n",
            )],
            &NoProgress,
        )
        .unwrap();
    assert_eq!(made.databases, 1);
    let places = a
        .store
        .page_tree(&ws)
        .unwrap()
        .into_iter()
        .find(|m| m.title == "Places")
        .unwrap()
        .id;
    let prop = |s: &emp_store::Store, db: &str, n: &str| {
        s.db_get_schema(db)
            .unwrap()
            .property_named(n)
            .unwrap()
            .clone()
    };
    for (name, kind, config) in [
        ("Cost", PropType::Money, json!({ "currency": "EUR" })),
        (
            "Kind",
            PropType::Select,
            json!({ "options": [{ "name": "Ride", "color": "teal" }, { "name": "Food", "color": "red" }] }),
        ),
        (
            "Tags",
            PropType::MultiSelect,
            json!({ "options": [{ "name": "cheap", "color": "blue" }, { "name": "fun", "color": "green" }] }),
        ),
        ("Score", PropType::Rating, json!({})),
    ] {
        let id = prop(&a.store, &places, name).id;
        a.store
            .db_property_convert(&id, kind, config.as_object().cloned(), &NoProgress)
            .unwrap();
    }
    let was = places;
    let dir = tempfile::tempdir().unwrap();
    a.store
        .export_pages(
            &[trip],
            dir.path(),
            ExportOptions {
                format: ExportFormat::Markdown,
                include_children: true,
                include_assets: true,
            },
            &NoProgress,
        )
        .unwrap();

    let b = env(false);
    let to = b.workspace();
    let r = b
        .store
        .import_markdown(&to, None, files_in(dir.path()), &NoProgress)
        .unwrap();
    assert_eq!(r.warnings, Vec::<String>::new());
    let tree = b.store.page_tree(&to).unwrap();
    let back = |t: &str| tree.iter().find(|m| m.title == t).unwrap();
    let trip = back("Trip");
    assert_eq!(trip.icon, Some(Icon::Emoji { v: "🧳".into() }));
    assert_eq!(trip.flags.project, Some(true));
    let Some(Cover::Asset { asset_id, pos_y }) = &trip.cover else {
        panic!("{:?}", trip.cover);
    };
    assert!((pos_y - 0.25).abs() < 1e-9);
    let name = |id: &str| b.store.asset_get(&[id.to_owned()]).unwrap()[0].name.clone();
    assert_eq!(name(asset_id), "Cover.png");
    let doc = b.store.page_get(&trip.id).unwrap().doc.unwrap();
    let mut seen = Vec::new();
    emp_store::doc::walk::for_each_block(&doc, &mut |x| {
        let id = x.content.attr_str("assetId").map(name).unwrap_or_default();
        let caption = x.content.attr_str("caption").unwrap_or("").to_owned();
        seen.push((x.content.kind.clone(), id, caption));
    });
    let want = [
        ("paragraph", "", ""),
        ("image", "Harbour view.png", "At dusk"),
        ("file", "Ticket (return).pdf", ""),
    ];
    assert_eq!(
        seen,
        want.map(|(k, n, c)| (k.to_owned(), n.to_owned(), c.to_owned()))
    );
    let places = &back("Places").id;
    for (n, kind) in [
        ("Cost", PropType::Money),
        ("Kind", PropType::Select),
        ("Tags", PropType::MultiSelect),
        ("Score", PropType::Rating),
    ] {
        assert_eq!(prop(&b.store, places, n).kind, kind, "{n}");
    }
    let options = |s: &emp_store::Store, db: &str, n: &str| -> Vec<(String, String)> {
        let p = prop(s, db, n);
        let list = p.config["options"].as_array().unwrap().clone();
        list.iter()
            .map(|o| (o["name"].to_string(), o["color"].to_string()))
            .collect()
    };
    for n in ["Kind", "Tags"] {
        assert_eq!(options(&b.store, places, n), options(&a.store, &was, n));
    }
    let row = &b.store.db_query_all(places, None).unwrap()[0];
    let tags = &row.values[&prop(&b.store, places, "Tags").id];
    assert!(
        matches!(tags, CellValue::Multi { v } if v.len() == 2),
        "{tags:?}"
    );
    let cost = &row.values[&prop(&b.store, places, "Cost").id];
    assert!(
        serde_json::to_string(cost).unwrap().contains("EUR"),
        "{cost:?}"
    );
}

/// A tag with a comma in its name comes back as that tag, not as two words that are none.
#[test]
fn a_tag_may_have_a_comma_of_its_own() {
    use emp_store::query::cells::tags_in;
    use emp_store::query::config::HasConfig;
    use emp_store::query::model::PropType;
    use serde_json::json;
    let e = env(false);
    let ws = e.workspace();
    let made = e
        .store
        .import_markdown(&ws, None, vec![file("P.csv", "Name\nTram\n")], &NoProgress)
        .unwrap();
    let options = json!({ "options": [{ "name": "must, see", "color": "blue" }, { "name": "cheap", "color": "green" }, { "name": "must", "color": "red" }] });
    let p = e
        .store
        .db_property_create(
            &made.root_ids[0],
            "Tags",
            PropType::MultiSelect,
            options.as_object().cloned(),
            None,
        )
        .unwrap();
    let id = |n: &str| {
        let o = p.select_options();
        o.iter().find(|o| o.name == n).unwrap().id.clone()
    };
    assert_eq!(
        tags_in("Must, See, cheap", &p),
        (vec![id("must, see"), id("cheap")], 0)
    );
    assert_eq!(
        tags_in("must, cheap, odd", &p),
        (vec![id("must"), id("cheap")], 1)
    );
}
