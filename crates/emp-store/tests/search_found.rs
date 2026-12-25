//! What people look for is found: imported rows at once, amounts, dates and linked rows of a row, and links that come
//! from rows (power-docs-data#2, #4 and #5).

mod common;

use std::collections::BTreeMap;
use std::time::{Duration, Instant};

use common::{Env, env};
use emp_store::doc::schema::container;
use emp_store::model::{DocOwnerKind, TipTapDoc, TipTapNode};
use emp_store::query::model::*;
use serde_json::json;

fn ready(e: &Env) {
    e.store.search_status().unwrap();
    assert!(e.store.wait_index_ready(Duration::from_secs(20)).unwrap());
}

fn found(e: &Env, q: &str) -> Vec<String> {
    let r = e.store.search_query(q, None, 24, 0).unwrap();
    assert!(r.index_ready);
    r.hits.into_iter().map(|h| h.title).collect()
}

fn date(day: &str) -> CellValue {
    serde_json::from_value(json!({"t":"date","v":{"start":day,"time":false}})).unwrap()
}

/// A database "Bills" with one property of each kind a bill has; returns its id and the property ids by name.
fn bills(e: &Env) -> (String, BTreeMap<String, String>) {
    let ws = e.workspace();
    let c = e
        .store
        .db_create(DbCreate::new(&ws, None, "Bills").with_properties(vec![
            PropertySpec::new("Name", PropType::Title),
            PropertySpec::new("City", PropType::Text),
            PropertySpec::new("Amount", PropType::Number),
            PropertySpec::new("Due", PropType::Date),
        ]))
        .unwrap();
    let ids = c
        .schema
        .properties
        .iter()
        .map(|p| (p.name.clone(), p.id.clone()))
        .collect();
    (c.page.id, ids)
}

fn row(ids: &BTreeMap<String, String>, name: &str, city: &str) -> BTreeMap<String, CellValue> {
    BTreeMap::from([
        (ids["Name"].clone(), CellValue::text(name)),
        (ids["City"].clone(), CellValue::text(city)),
    ])
}

/// "Belongs to @page" as a document.
fn mentions(page: &str) -> TipTapDoc {
    let p = TipTapNode::new("paragraph").with_content(vec![
        TipTapNode::text("Belongs to "),
        TipTapNode::new("mention")
            .with_attr("kind", json!("page"))
            .with_attr("pageId", json!(page)),
    ]);
    TipTapDoc::from_blocks(vec![container(p, None).unwrap()])
}

#[test]
fn imported_rows_are_found_at_once() {
    let e = env(false);
    ready(&e);
    let (db, ids) = bills(&e);
    let rows = vec![
        row(&ids, "Annika", "Rome"),
        row(&ids, "Bruno", "Porto"),
        row(&ids, "Carla", "Ghent"),
    ];
    let made = e.store.db_rows_insert_bulk(&db, rows, None).unwrap();
    assert_eq!(found(&e, "annika"), ["Annika"]);
    assert_eq!(found(&e, "ghent"), ["Carla"]);
    // Taken back, they are gone from search too.
    e.store.db_rows_delete(&made).unwrap();
    assert!(found(&e, "annika").is_empty());
    e.store.db_rows_restore(&made[..1]).unwrap();
    assert_eq!(found(&e, "rome"), ["Annika"]);
}

#[test]
fn rows_are_found_by_amount_date_and_linked_row() {
    let e = env(false);
    ready(&e);
    let (db, ids) = bills(&e);
    let ws = e.workspace();
    let people = e
        .store
        .db_create(
            DbCreate::new(&ws, None, "Suppliers")
                .with_properties(vec![PropertySpec::new("Name", PropType::Title)]),
        )
        .unwrap();
    let person = people.schema.properties[0].id.clone();
    let harbor = e
        .store
        .db_row_create(
            RowCreate::new(&people.page.id).with(&person, CellValue::text("Harborline Utilities")),
        )
        .unwrap()
        .id;
    let config = serde_json::from_value(json!({"targetDatabaseId": people.page.id})).unwrap();
    let link = e
        .store
        .db_property_create(&db, "Supplier", PropType::Relation, Some(config), None)
        .unwrap()
        .id;
    e.store
        .db_row_create(
            RowCreate::new(&db)
                .with(&ids["Name"], CellValue::text("Water company"))
                .with(&ids["Amount"], CellValue::Number { v: Some(482.15) })
                .with(&ids["Due"], date("2026-12-30"))
                .with(&link, CellValue::Relation { v: vec![harbor] }),
        )
        .unwrap();
    for q in [
        "482.15",
        "482,15",
        "482",
        "30 dec",
        "december 30",
        "30.12.2026",
        "2026-12-30",
        "harborline water",
    ] {
        assert_eq!(
            found(&e, q).first().map(String::as_str),
            Some("Water company"),
            "{q}"
        );
    }
    let hit = e
        .store
        .search_query("482.15", None, 5, 0)
        .unwrap()
        .hits
        .remove(0);
    let text = hit.snippet.unwrap().text;
    assert_eq!(text, "482.15 · 30 December 2026 · Harborline Utilities");
    assert!(found(&e, "483").is_empty());
}

#[test]
fn a_link_in_a_row_is_listed_where_it_leads() {
    let mut e = env(false);
    ready(&e);
    let plan = e.page(None, "Kitchen plan");
    let (db, ids) = bills(&e);
    let made = e
        .store
        .db_rows_insert_bulk(&db, vec![row(&ids, "Tiles", "Delft")], None)
        .unwrap();
    e.store
        .page_save_doc(&made[0], DocOwnerKind::Row, mentions(&plan), 0)
        .unwrap();
    let check = |e: &Env| {
        let links = e.store.page_backlinks(&plan).unwrap();
        assert_eq!(links.len(), 1);
        let l = &links[0];
        assert_eq!(
            (l.source_id.as_str(), l.source_title.as_str()),
            (made[0].as_str(), "Tiles")
        );
        assert_eq!(l.source_kind.as_deref(), Some("row"));
        assert_eq!(l.source_path, ["Bills"]);
        assert_eq!(l.snippet, "Belongs to @Kitchen plan");
    };
    check(&e);
    // Gone with the row, back with undo; gone with its database, back with that too.
    e.store.db_rows_delete(&made).unwrap();
    assert!(e.store.page_backlinks(&plan).unwrap().is_empty());
    e.store.db_rows_restore(&made).unwrap();
    check(&e);
    e.store.page_delete(std::slice::from_ref(&db)).unwrap();
    assert!(e.store.page_backlinks(&plan).unwrap().is_empty());
    e.store.page_restore(&[db]).unwrap();
    check(&e);
    // The next session starts from the saved index.
    e.reopen();
    e.store.unlock_device().unwrap();
    ready(&e);
    assert!(e.store.search_index_resumed().unwrap());
    check(&e);
    // And the full rebuild finds it as well.
    e.store.search_reindex(&emp_store::NoProgress).unwrap();
    check(&e);
}

/// power-docs-data#13: the title in plain words, found and then linked.
#[test]
fn places_that_say_a_title_without_linking() {
    let e = env(false);
    ready(&e);
    let plan = e.page(None, "Kitchen renovation");
    let talk = e.page(None, "Call with Sam");
    e.save_text(
        &talk,
        &[
            "Nothing here",
            "Talked about the KITCHEN renovation with Sam, no link here",
        ],
    );
    let near = e.page(None, "Near misses");
    e.save_text(
        &near,
        &[
            "Kitchen renovations elsewhere",
            "renovation kitchen",
            "kitchen and renovation",
        ],
    );
    let gone = e.page(None, "In Trash");
    e.save_text(&gone, &["kitchen renovation"]);
    e.store.page_delete(&[gone]).unwrap();
    let (db, ids) = bills(&e);
    let made = e
        .store
        .db_rows_insert_bulk(
            &db,
            vec![row(&ids, "Tiles", "for the kitchen renovation")],
            None,
        )
        .unwrap();
    e.advance(60_000);
    e.store
        .page_save_doc(
            &made[0],
            DocOwnerKind::Row,
            common::doc_of(&["For the kitchen renovation"]),
            0,
        )
        .unwrap();
    let places = |id: &str| -> Vec<(String, String)> {
        e.store
            .page_unlinked_mentions(id, 50)
            .unwrap()
            .into_iter()
            .map(|b| {
                assert!(b.block_id.is_some());
                (b.source_title, b.snippet)
            })
            .collect()
    };
    assert_eq!(
        places(&plan),
        [
            ("Tiles".to_owned(), "For the kitchen renovation".to_owned()),
            (
                "Call with Sam".to_owned(),
                "Talked about the KITCHEN renovation with Sam, no link here".to_owned()
            ),
        ]
    );
    // Once it links here it is listed as a link, not as a place that forgot one.
    e.store
        .page_save_doc(&talk, DocOwnerKind::Page, mentions(&plan), 1)
        .unwrap();
    assert_eq!(places(&plan).len(), 1);
    // Three letters are in everything.
    let short = e.page(None, "Sam");
    assert!(places(&short).is_empty());
}

/// everything-else#14: a whole day of mistakes comes back in one go, everything where it was.
#[test]
fn pages_restored_together_keep_their_places() {
    let e = env(false);
    let outer = e.page(None, "Outer");
    let inner = e.page(Some(&outer), "Inner");
    let deep = e.page(Some(&inner), "Deep");
    // Deleted one after the other, from the inside out: three entries in Trash.
    for id in [&deep, &inner, &outer] {
        e.advance(1_000);
        e.store.page_delete(std::slice::from_ref(id)).unwrap();
    }
    let ws = e.workspace();
    assert_eq!(e.store.trash_list(&ws, None).unwrap().len(), 3);
    let back = e
        .store
        .page_restore(&[deep.clone(), inner.clone(), outer.clone()])
        .unwrap();
    assert_eq!(back.len(), 3);
    let parent = |id: &str| e.store.page_get(id).unwrap().meta.parent_id;
    assert_eq!(parent(&deep), Some(inner.clone()));
    assert_eq!(parent(&inner), Some(outer.clone()));
    assert_eq!(parent(&outer), None);
}

/// What indexing adds to an import. Run with `--ignored --nocapture`.
#[test]
#[ignore = "a measurement"]
fn time_of_a_large_import() {
    let e = env(false);
    ready(&e);
    let (db, ids) = bills(&e);
    let rows: Vec<_> = (0..20_000)
        .map(|n| {
            let mut r = row(
                &ids,
                &format!("Payment {n}"),
                ["Rome", "Porto", "Ghent"][n % 3],
            );
            r.insert(
                ids["Amount"].clone(),
                CellValue::Number {
                    v: Some(n as f64 / 7.0),
                },
            );
            r.insert(ids["Due"].clone(), date("2026-12-30"));
            r
        })
        .collect();
    let t = Instant::now();
    e.store.db_rows_insert_bulk(&db, rows, None).unwrap();
    println!("20,000 rows in {:?}", t.elapsed());
    let t = Instant::now();
    e.store.db_index_rows().unwrap();
    println!("indexing them again in {:?}", t.elapsed());
    let t = Instant::now();
    e.store.search_reindex(&emp_store::NoProgress).unwrap();
    println!("the whole index from nothing in {:?}", t.elapsed());
    let t = Instant::now();
    assert_eq!(
        found(&e, "payment 19999").first().map(String::as_str),
        Some("Payment 19999")
    );
    println!("found in {:?}", t.elapsed());
}
