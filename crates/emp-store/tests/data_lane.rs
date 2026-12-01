//! Ultranote 1.0 data lane: the world / query caches, group-only queries, duplicate and deep duplicate of databases
//! and spreadsheets, favourites on delete, built-in templates, and database cell / footer / filter fixes.

mod common;

use std::collections::BTreeMap;

use common::env;
use emp_sheets::{CellEdit, Rect};
use emp_store::model::{DocOwnerKind, PageCreate, PageKind, TipTapDoc, TipTapNode, WorkspacePatch};
use emp_store::query::model::*;
use serde_json::json;

fn rows_of(r: QueryResponse) -> QueryResult {
    match r {
        QueryResponse::Rows(r) => r,
        QueryResponse::NotModified { .. } => panic!("unexpected notModified"),
    }
}

fn tasks(e: &common::Env) -> DbCreated {
    let ws = e.workspace();
    e.store
        .db_create(DbCreate::new(&ws, None, "Tasks").with_properties(vec![
            PropertySpec::new("Task", PropType::Title),
            PropertySpec::new("Points", PropType::Number),
            PropertySpec::new("Done", PropType::Checkbox),
            PropertySpec::new("Due", PropType::Date),
            PropertySpec::new("Link", PropType::Url),
            PropertySpec::new("Key", PropType::UniqueId).with_config(json!({"prefix":"T"})),
            PropertySpec::new("Pin", PropType::Secret),
        ]))
        .unwrap()
}

fn pid(s: &DbSchema, name: &str) -> String {
    s.property_named(name).unwrap().id.clone()
}

fn query(e: &common::Env, db: &str, limit: usize, offset: usize) -> QueryResult {
    let mut q = QueryRequest::new(db, None, limit);
    q.window.offset = offset;
    rows_of(e.store.db_query(q).unwrap())
}

fn titles(r: &QueryResult, title: &str) -> Vec<String> {
    r.rows
        .iter()
        .map(|row| match row.values.get(title) {
            Some(CellValue::Text { v }) => v.iter().map(|t| t.text.as_str()).collect(),
            _ => String::new(),
        })
        .collect()
}

#[test]
fn cached_queries_follow_every_row_write() {
    let e = env(true);
    let c = tasks(&e);
    let (db, s) = (c.page.id.clone(), &c.schema);
    let (title, points) = (pid(s, "Task"), pid(s, "Points"));
    let mut ids = Vec::new();
    for (i, n) in ["Alpha", "Bravo", "Charlie"].iter().enumerate() {
        let r = e
            .store
            .db_row_create(
                RowCreate::new(&db)
                    .with(&title, CellValue::text(n))
                    .with(&points, CellValue::number(i as f64)),
            )
            .unwrap();
        ids.push(r.id);
    }
    // Warm the cache, then change a cell: the next query sees it.
    assert_eq!(
        titles(&query(&e, &db, 50, 0), &title),
        ["Alpha", "Bravo", "Charlie"]
    );
    e.store
        .db_rows_update(vec![RowUpdate::one(
            &ids[1],
            &title,
            Some(CellValue::text("Beta")),
        )])
        .unwrap();
    assert_eq!(
        titles(&query(&e, &db, 50, 0), &title),
        ["Alpha", "Beta", "Charlie"]
    );
    // Move, delete, restore and create are all reflected.
    e.store
        .db_rows_move(&[ids[2].clone()], Some(&ids[0]), None, None)
        .unwrap();
    assert_eq!(
        titles(&query(&e, &db, 50, 0), &title),
        ["Charlie", "Alpha", "Beta"]
    );
    e.store.db_rows_delete(&[ids[0].clone()]).unwrap();
    assert_eq!(titles(&query(&e, &db, 50, 0), &title), ["Charlie", "Beta"]);
    e.store.db_rows_restore(&[ids[0].clone()]).unwrap();
    assert_eq!(query(&e, &db, 50, 0).total, 3);
    e.store
        .db_row_create(RowCreate::new(&db).with(&title, CellValue::text("Delta")))
        .unwrap();
    let all = query(&e, &db, 50, 0);
    assert_eq!(all.total, 4);
    assert_eq!(
        titles(&all, &title).last().map(String::as_str),
        Some("Delta")
    );
    // Paging and the one-pass read agree.
    let p1 = query(&e, &db, 2, 0);
    let p2 = query(&e, &db, 2, 2);
    let paged: Vec<String> = [titles(&p1, &title), titles(&p2, &title)].concat();
    let whole: Vec<String> = e
        .store
        .db_query_all(&db, None)
        .unwrap()
        .iter()
        .map(|r| match r.values.get(&title) {
            Some(CellValue::Text { v }) => v.iter().map(|t| t.text.as_str()).collect(),
            _ => String::new(),
        })
        .collect();
    assert_eq!(paged, whole);
    // Neighbours in manual order come from the index.
    let got = e.store.db_row_get(&ids[0]).unwrap();
    assert_eq!(got.prev_id.as_deref(), Some(ids[2].as_str()));
    assert_eq!(got.next_id.as_deref(), Some(ids[1].as_str()));
}

#[test]
fn group_only_queries_and_footers() {
    let e = env(false);
    let c = tasks(&e);
    let (db, s) = (c.page.id.clone(), &c.schema);
    let (title, done, points, due) = (
        pid(s, "Task"),
        pid(s, "Done"),
        pid(s, "Points"),
        pid(s, "Due"),
    );
    let date = |d: &str| CellValue::Date {
        v: Some(DateValue {
            start: d.into(),
            end: None,
            time: false,
            tz: None,
        }),
    };
    for (n, d, p, day) in [
        ("A", true, 0.1, "2026-12-01"),
        ("B", false, 0.2, "2026-12-04"),
        ("C", false, 2526109.68, "2026-12-11"),
    ] {
        e.store
            .db_row_create(
                RowCreate::new(&db)
                    .with(&title, CellValue::text(n))
                    .with(&done, CellValue::Check { v: d })
                    .with(&points, CellValue::number(p))
                    .with(&due, date(day)),
            )
            .unwrap();
    }
    let req: QueryRequest = serde_json::from_value(json!({
        "databaseId": db, "window": {"offset": 0, "limit": 0}, "reqId": 1,
        "override": {"groupBy": {"prop": done}}
    }))
    .unwrap();
    let r = rows_of(e.store.db_query(req).unwrap());
    assert!(r.rows.is_empty());
    let groups = r.groups.unwrap();
    assert_eq!(groups.iter().map(|g| g.count).sum::<usize>(), 3);
    // A board column window.
    let key = groups.iter().find(|g| g.count == 2).unwrap().key.clone();
    let req: QueryRequest = serde_json::from_value(json!({
        "databaseId": db, "window": {"offset": 0, "limit": 50}, "reqId": 2, "group": key,
        "override": {"groupBy": {"prop": done}}
    }))
    .unwrap();
    assert_eq!(rows_of(e.store.db_query(req).unwrap()).rows.len(), 2);
    // Footers: no float noise, a date range in days.
    let view = c.schema.views[0].id.clone();
    e.store
        .db_view_update(
            &view,
            serde_json::from_value(
                json!({"footerAggs": {points.clone(): "sum", due.clone(): "range"}}),
            )
            .unwrap(),
        )
        .unwrap();
    let r = rows_of(
        e.store
            .db_query(QueryRequest::new(&db, Some(&view), 10))
            .unwrap(),
    );
    assert_eq!(r.aggs[&points], "2526109.98");
    assert_eq!(r.aggs[&due], "10 days");
    // An incomplete filter rule (no value yet) hides nothing.
    let req: QueryRequest = serde_json::from_value(json!({
        "databaseId": db, "window": {"offset": 0, "limit": 50}, "reqId": 3,
        "override": {"filter": {"prop": title, "op": "contains"}}
    }))
    .unwrap();
    assert_eq!(rows_of(e.store.db_query(req).unwrap()).total, 3);
}

#[test]
fn cells_templates_prefixes_and_secrets() {
    let e = env(true);
    let c = tasks(&e);
    let (db, s) = (c.page.id.clone(), &c.schema);
    let (title, link, key, pin) = (pid(s, "Task"), pid(s, "Link"), pid(s, "Key"), pid(s, "Pin"));
    // Scheme-less links mean https.
    let r = e
        .store
        .db_row_create(RowCreate::new(&db).with(
            &link,
            CellValue::Url {
                v: Some("example.com/a".into()),
            },
        ))
        .unwrap();
    assert_eq!(
        r.values[&link],
        CellValue::Url {
            v: Some("https://example.com/a".into())
        }
    );
    assert_eq!(r.values[&key], CellValue::Uid { v: "T-1".into() });
    // A new prefix renames existing ids.
    let mut cfg = serde_json::Map::new();
    cfg.insert("prefix".into(), json!("BK"));
    e.store
        .db_property_update(
            &key,
            PropertyPatch {
                config: Some(cfg),
                ..Default::default()
            },
        )
        .unwrap();
    let got = e.store.db_row_get(&r.id).unwrap();
    assert_eq!(got.row.values[&key], CellValue::Uid { v: "BK-1".into() });
    // Secrets go through db_rows_update and are stored write-only.
    let out = e
        .store
        .db_rows_update(vec![RowUpdate::one(
            &r.id,
            &pin,
            Some(CellValue::Secret {
                v: Some(SecretMask {
                    masked: "hunter22".into(),
                }),
            }),
        )])
        .unwrap();
    assert_eq!(
        out[0].values[&pin],
        CellValue::Secret {
            v: Some(SecretMask {
                masked: "••••er22".into()
            })
        }
    );
    e.store.reauth(&common::pw(common::PASSWORD)).unwrap();
    assert_eq!(
        emp_crypto::ExposeSecret::expose_secret(&e.store.row_secret_reveal(&r.id, &pin).unwrap()),
        "hunter22"
    );
    // Template tokens inside text.
    let schema = e.store.db_get_schema(&db).unwrap();
    let mut tv = BTreeMap::new();
    tv.insert(title.clone(), TemplateValue::Token("Review @today".into()));
    let tpl = RowTemplate {
        id: "t1".into(),
        name: "Weekly".into(),
        icon: None,
        values: tv,
        doc: None,
    };
    let mut info = schema.database.templates.clone();
    info.push(tpl);
    e.store
        .db_update(
            &db,
            DbPatch {
                templates: Some(info),
                ..Default::default()
            },
        )
        .unwrap();
    let row = e
        .store
        .db_row_create(RowCreate {
            template_id: Some("t1".into()),
            ..RowCreate::new(&db)
        })
        .unwrap();
    let text = match &row.values[&title] {
        CellValue::Text { v } => v.iter().map(|t| t.text.as_str()).collect::<String>(),
        other => panic!("{other:?}"),
    };
    assert!(
        text.starts_with("Review 20") && !text.contains('@'),
        "{text}"
    );
    // CSV export keeps negative numbers as numbers, guards formulas.
    let points = pid(s, "Points");
    e.store
        .db_rows_update(vec![
            RowUpdate::one(&r.id, &points, Some(CellValue::number(-3.5))),
            RowUpdate::one(&r.id, &title, Some(CellValue::text("=cmd()"))),
        ])
        .unwrap();
    let (csv, _) = e
        .store
        .db_export(&db, None, "csv", &emp_store::NoProgress)
        .unwrap();
    let csv = String::from_utf8_lossy(&csv);
    assert!(
        csv.contains(",-3.5,") || csv.contains(",-3.5\r") || csv.contains(",-3.5\n"),
        "{csv}"
    );
    assert!(csv.contains("'=cmd()"), "{csv}");
}

fn doc_with(blocks: Vec<TipTapNode>) -> TipTapDoc {
    TipTapDoc::from_blocks(
        blocks
            .into_iter()
            .map(|b| emp_store::doc::schema::container(b, None).unwrap())
            .collect(),
    )
}

#[test]
fn duplicate_copies_databases_and_spreadsheets_deeply() {
    let e = env(true);
    let ws = e.workspace();
    let project = e.page(None, "Project");
    // A database and a spreadsheet inside the project, embedded in its document.
    let db = e
        .store
        .db_create(DbCreate::new(&ws, Some(&project), "Reading list"))
        .unwrap();
    let title = db.schema.database.primary_prop_id.clone();
    let row = e
        .store
        .db_row_create(RowCreate::new(&db.page.id).with(&title, CellValue::text("Dune")))
        .unwrap();
    e.store
        .page_save_doc(
            &row.id,
            DocOwnerKind::Row,
            common::doc_of(&["Great book"]),
            0,
        )
        .unwrap();
    let wb = e
        .store
        .sheet_workbook_create(&ws, Some(&project), "Budget", None)
        .unwrap();
    e.store
        .sheet_set_cells(
            &wb.sheets[0].id,
            vec![
                CellEdit {
                    row: 0,
                    col: 0,
                    input: Some("2".into()),
                },
                CellEdit {
                    row: 1,
                    col: 0,
                    input: Some("=A1*21".into()),
                },
            ],
            Rect {
                r0: 0,
                c0: 0,
                r1: 10,
                c1: 10,
            },
            None,
        )
        .unwrap();
    let view = TipTapNode::new("databaseView")
        .with_attr("databaseId", json!(db.page.id))
        .with_attr("viewId", json!(db.schema.views[0].id))
        .with_attr("linked", json!(false));
    let embed = TipTapNode::new("sheetEmbed")
        .with_attr("workbookId", json!(wb.page.id))
        .with_attr("sheetId", json!(wb.sheets[0].id));
    let rev = e.store.page_get(&project).unwrap().doc_rev;
    e.store
        .page_save_doc(
            &project,
            DocOwnerKind::Page,
            doc_with(vec![view, embed]),
            rev,
        )
        .unwrap();

    // Duplicate a database page on its own.
    let copy = e.store.page_duplicate(&db.page.id, true).unwrap();
    assert_eq!(copy.kind, PageKind::Database);
    assert_eq!(copy.title, "Reading list (copy)");
    assert_eq!(
        rows_of(
            e.store
                .db_query(QueryRequest::new(&copy.id, None, 10))
                .unwrap()
        )
        .total,
        1
    );
    // A spreadsheet page.
    let sheet_copy = e.store.page_duplicate(&wb.page.id, true).unwrap();
    assert_eq!(sheet_copy.kind, PageKind::Sheet);
    let info = e.store.sheet_workbook_get(&sheet_copy.id).unwrap();
    let range = e
        .store
        .sheet_get_range(
            &info.sheets[0].id,
            Rect {
                r0: 0,
                c0: 0,
                r1: 5,
                c1: 5,
            },
        )
        .unwrap();
    assert!(
        range.data.cells.d.iter().any(|d| d == "42"),
        "{:?}",
        range.data.cells.d
    );

    // Deep duplicate of the project keeps both, and its document points at the copies.
    let pcopy = e.store.page_duplicate(&project, true).unwrap();
    let kids = e.store.page_children(&ws, Some(&pcopy.id)).unwrap();
    let kinds: Vec<PageKind> = kids.iter().map(|k| k.kind).collect();
    assert!(
        kinds.contains(&PageKind::Database) && kinds.contains(&PageKind::Sheet),
        "{kinds:?}"
    );
    let new_db = kids.iter().find(|k| k.kind == PageKind::Database).unwrap();
    let new_wb = kids.iter().find(|k| k.kind == PageKind::Sheet).unwrap();
    assert_ne!(new_db.id, db.page.id);
    let rows = e.store.db_query_all(&new_db.id, None).unwrap();
    assert_eq!(rows.len(), 1);
    assert!(rows[0].has_body, "row bodies are copied");
    let doc = e.store.page_get(&pcopy.id).unwrap().doc.unwrap();
    let text = serde_json::to_string(&doc).unwrap();
    assert!(
        text.contains(&new_db.id) && text.contains(&new_wb.id),
        "{text}"
    );
    assert!(!text.contains(&db.page.id) && !text.contains(&wb.page.id));
}

#[test]
fn deleting_pages_prunes_favourites_and_templates_are_built_in() {
    let e = env(false);
    let ws = e.workspace();
    let a = e.page(None, "A");
    let b = e.page(Some(&a), "B");
    let keep = e.page(None, "Keep");
    e.store
        .workspace_update(
            &ws,
            WorkspacePatch {
                favorites: Some(vec![a.clone(), b.clone(), keep.clone()]),
                ..Default::default()
            },
        )
        .unwrap();
    e.store.page_delete(std::slice::from_ref(&a)).unwrap();
    let w = e.store.workspace_open(&ws).unwrap();
    assert_eq!(w.workspace.favorites, vec![keep]);

    let list = e.store.template_list(&ws).unwrap();
    let builtin: Vec<&str> = list
        .iter()
        .filter(|t| t.builtin)
        .map(|t| t.title.as_str())
        .collect();
    assert_eq!(builtin.len(), 8, "{builtin:?}");
    assert!(builtin.contains(&"Meeting notes") && builtin.contains(&"Trip planner"));
    let page = e
        .store
        .template_apply("builtin:meeting-notes", &ws, None)
        .unwrap();
    assert_eq!(page.title, "Meeting notes");
    let doc = e.store.page_get(&page.id).unwrap().doc.unwrap();
    assert!(
        serde_json::to_string(&doc)
            .unwrap()
            .contains("Action items")
    );
    // A user template lists and applies too.
    let mine = e
        .store
        .page_create(PageCreate::new(&ws, None, PageKind::Doc, "Standup"))
        .unwrap()
        .meta;
    e.store.page_set_template(&mine.id, true).unwrap();
    let list = e.store.template_list(&ws).unwrap();
    assert!(list.iter().any(|t| t.id == mine.id && !t.builtin));
    assert!(e.store.template_apply(&mine.id, &ws, None).is_ok());
}

#[test]
fn previews_and_selection_stats() {
    let e = env(false);
    let ws = e.workspace();
    let db = e
        .store
        .db_create(DbCreate::new(&ws, None, "Notes"))
        .unwrap();
    let row = e.store.db_row_create(RowCreate::new(&db.page.id)).unwrap();
    e.store
        .page_save_doc(
            &row.id,
            DocOwnerKind::Row,
            common::doc_of(&["First line", "Second"]),
            0,
        )
        .unwrap();
    let other = e.store.db_row_create(RowCreate::new(&db.page.id)).unwrap();
    let p = e
        .store
        .db_rows_preview(&[row.id.clone(), other.id.clone()])
        .unwrap();
    assert_eq!(p.len(), 1);
    assert_eq!(p[&row.id].lines.len(), 2);
    assert_eq!(p[&row.id].lines[0].text, "First line");

    let wb = e.store.sheet_workbook_create(&ws, None, "S", None).unwrap();
    let sh = wb.sheets[0].id.clone();
    e.store
        .sheet_set_cells(
            &sh,
            ["10", "20", "x", "=SEQUENCE(2)"]
                .iter()
                .enumerate()
                .map(|(i, v)| CellEdit {
                    row: i as u32,
                    col: 0,
                    input: Some((*v).into()),
                })
                .collect(),
            Rect {
                r0: 0,
                c0: 0,
                r1: 10,
                c1: 5,
            },
            None,
        )
        .unwrap();
    // A1:A5 holds 10, 20, "x", 1, 2 (the spill); A1:A2 overlaps and is counted once.
    let st = e
        .store
        .sheet_selection_stats(
            &sh,
            &[
                Rect {
                    r0: 0,
                    c0: 0,
                    r1: 4,
                    c1: 0,
                },
                Rect {
                    r0: 0,
                    c0: 0,
                    r1: 1,
                    c1: 0,
                },
            ],
        )
        .unwrap();
    assert_eq!((st.count, st.count_a), (4, 5));
    assert_eq!(st.sum, 33.0);
    assert_eq!((st.min, st.max), (Some(1.0), Some(20.0)));
    // A whole-column strip reads the sheet's sizes without tripping the range limit.
    assert!(
        e.store
            .sheet_get_range(
                &sh,
                Rect {
                    r0: 0,
                    c0: 16_383,
                    r1: 1_048_575,
                    c1: 16_383
                }
            )
            .is_ok()
    );
}

#[test]
fn deep_duplicate_relinks_relations_between_copied_databases() {
    let e = env(true);
    let ws = e.workspace();
    let agency = e.page(None, "Agency");
    let clients = e
        .store
        .db_create(DbCreate::new(&ws, Some(&agency), "Clients"))
        .unwrap();
    let jobs = e
        .store
        .db_create(
            DbCreate::new(&ws, Some(&agency), "Jobs")
                .with_properties(vec![PropertySpec::new("Hours", PropType::Number)]),
        )
        .unwrap();
    let (cdb, jdb) = (clients.page.id.clone(), jobs.page.id.clone());
    let rel = e
        .store
        .db_property_create(
            &jdb,
            "Client",
            PropType::Relation,
            json!({"targetDatabaseId": cdb, "dual": {}})
                .as_object()
                .cloned(),
            None,
        )
        .unwrap();
    let dual = rel.config["dual"]["propertyId"]
        .as_str()
        .unwrap()
        .to_owned();
    let hours = pid(&jobs.schema, "Hours");
    e.store
        .db_property_create(
            &cdb,
            "Total hours",
            PropType::Rollup,
            json!({"relationPropId": dual, "targetPropId": hours, "fn": "sum"})
                .as_object()
                .cloned(),
            None,
        )
        .unwrap();
    let ctitle = clients.schema.database.primary_prop_id.clone();
    let acme = e
        .store
        .db_row_create(RowCreate::new(&cdb).with(&ctitle, CellValue::text("Acme")))
        .unwrap();
    let jtitle = jobs.schema.database.primary_prop_id.clone();
    e.store
        .db_row_create(
            RowCreate::new(&jdb)
                .with(&jtitle, CellValue::text("Logo"))
                .with(&hours, CellValue::number(5.0))
                .with(
                    &rel.id,
                    CellValue::Relation {
                        v: vec![acme.id.clone()],
                    },
                ),
        )
        .unwrap();

    let copy = e.store.page_duplicate(&agency, true).unwrap();
    let kids = e.store.page_children(&ws, Some(&copy.id)).unwrap();
    let c2 = kids
        .iter()
        .find(|k| k.title == "Clients")
        .unwrap()
        .id
        .clone();
    let j2 = kids.iter().find(|k| k.title == "Jobs").unwrap().id.clone();
    assert!(c2 != cdb && j2 != jdb);
    let js = e.store.db_get_schema(&j2).unwrap();
    let cs = e.store.db_get_schema(&c2).unwrap();
    let rel2 = js.property_named("Client").unwrap();
    assert_eq!(
        rel2.config["targetDatabaseId"],
        json!(c2),
        "points at the copied Clients"
    );
    let dual2 = rel2.config["dual"]["propertyId"]
        .as_str()
        .unwrap()
        .to_owned();
    let back = cs
        .property(&dual2)
        .expect("the dual is the copied Clients column");
    assert_eq!(back.config["targetDatabaseId"], json!(j2));
    assert_eq!(back.config["dual"]["propertyId"], json!(rel2.id));
    // Rows link to the copied rows, and the rollup through the relation reads the copied Jobs.
    let crow = &e.store.db_query_all(&c2, None).unwrap()[0];
    let jrow = &e.store.db_query_all(&j2, None).unwrap()[0];
    assert_eq!(
        jrow.values.get(&rel2.id),
        Some(&CellValue::Relation {
            v: vec![crow.id.clone()]
        })
    );
    assert_ne!(crow.id, acme.id);
    let total = cs.property_named("Total hours").unwrap();
    assert_eq!(total.config["targetPropId"], json!(pid(&js, "Hours")));
    let q = rows_of(e.store.db_query(QueryRequest::new(&c2, None, 10)).unwrap());
    match q.rows[0].values.get(&total.id) {
        Some(CellValue::Computed { v }) => assert_eq!(v.display, "5"),
        other => panic!("rollup: {other:?}"),
    }
    // The originals are untouched.
    let orig = e.store.db_get_schema(&jdb).unwrap();
    assert_eq!(
        orig.property_named("Client").unwrap().config["targetDatabaseId"],
        json!(cdb)
    );
}
