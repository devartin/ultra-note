//! Notion database cells that link to rows (fix round 5, r5-notion-links). Links that match a row become a relation to
//! the database holding most of them; those that match nothing are counted in one warning per column ("2 links in
//! Owner couldn’t be matched."), and a column none of whose links match is kept as text with one warning. Links in
//! documents that match nothing are listed in `unresolved`. crates/emp-store/tests/fixtures/notion_links.json holds the
//! export and what Rust makes of it; the browser preview runs the same export (src/backend/mock/notionLinks.test.ts).

mod common;

use std::collections::BTreeMap;
use std::io::{Cursor, Write};

use common::env;
use emp_store::NoProgress;
use emp_store::import::zipfs::ZipLimits;
use emp_store::model::PageKind;
use emp_store::query::model::{CellValue, PropType};
use serde_json::{Map, Value, json};

const FIXTURE: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/tests/fixtures/notion_links.json"
);

fn zip_of(files: &Map<String, Value>) -> Vec<u8> {
    let mut buf = Cursor::new(Vec::new());
    {
        let mut z = zip::ZipWriter::new(&mut buf);
        let o = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        for (name, text) in files {
            z.start_file(name.as_str(), o).unwrap();
            z.write_all(text.as_str().unwrap().as_bytes()).unwrap();
        }
        z.finish().unwrap();
    }
    buf.into_inner()
}

#[test]
fn notion_relation_links_match_rows_and_count_the_rest_per_column() {
    let update = std::env::var_os("UPDATE_NOTION_LINKS").is_some();
    let mut doc: Value = serde_json::from_str(&std::fs::read_to_string(FIXTURE).unwrap()).unwrap();
    let bytes = zip_of(doc["files"].as_object().unwrap());

    let e = env(false);
    let ws = e.workspace();
    let r = e
        .store
        .import_notion(&ws, None, &bytes, ZipLimits::DEFAULT, &NoProgress)
        .unwrap();

    // Every imported database: its columns (a relation names the database it points at) and its rows by column name
    // (a relation as the titles of the rows it links to, anything else as its text).
    let dbs: Vec<_> = e
        .store
        .page_tree(&ws)
        .unwrap()
        .into_iter()
        .filter(|m| m.kind == PageKind::Database)
        .collect();
    let mut row_title = BTreeMap::new();
    let mut db_title = BTreeMap::new();
    let mut schemas = Vec::new();
    for m in &dbs {
        let s = e.store.db_get_schema(&m.id).unwrap();
        db_title.insert(s.database.id.clone(), m.title.clone());
        let rows = e.store.db_query_all(&m.id, None).unwrap();
        for row in &rows {
            row_title.insert(row.id.clone(), row.text_of(&s.database.primary_prop_id));
        }
        schemas.push((m.title.clone(), s, rows));
    }
    let mut out_dbs = Map::new();
    for (title, s, rows) in schemas {
        let columns: Vec<Value> = s
            .properties
            .iter()
            .map(|p| {
                let mut c = json!({ "name": p.name, "type": p.kind.as_str() });
                if p.kind == PropType::Relation {
                    let target = p
                        .config
                        .get("targetDatabaseId")
                        .and_then(Value::as_str)
                        .unwrap_or("");
                    c["target"] = json!(db_title.get(target).cloned().unwrap_or_default());
                }
                c
            })
            .collect();
        let rows: Vec<Value> = rows
            .iter()
            .map(|row| {
                let mut o = Map::new();
                for p in &s.properties {
                    match row.values.get(&p.id) {
                        Some(CellValue::Relation { v }) => {
                            let names: Vec<String> = v
                                .iter()
                                .map(|id| row_title.get(id).cloned().unwrap_or_default())
                                .collect();
                            o.insert(p.name.clone(), json!(names));
                        }
                        Some(_) => {
                            let t = row.text_of(&p.id);
                            if !t.is_empty() {
                                o.insert(p.name.clone(), json!(t));
                            }
                        }
                        None => {}
                    }
                }
                Value::Object(o)
            })
            .collect();
        out_dbs.insert(title, json!({ "columns": columns, "rows": rows }));
    }
    let got = json!({
        "warnings": r.warnings,
        "unresolved": r.unresolved,
        "databases": out_dbs,
    });

    if update {
        doc["out"] = got;
        let mut out = Vec::new();
        let fmt = serde_json::ser::PrettyFormatter::with_indent(b" ");
        let mut ser = serde_json::Serializer::with_formatter(&mut out, fmt);
        serde::Serialize::serialize(&doc, &mut ser).unwrap();
        out.push(b'\n');
        std::fs::write(FIXTURE, out).unwrap();
        return;
    }
    assert_eq!(
        doc["out"], got,
        "the fixture's out is not what Rust gives (UPDATE_NOTION_LINKS=1 refreshes it)"
    );
    // What the fixture pins, spelled out: one warning per column, never one per link.
    let warnings: Vec<&str> = got["warnings"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(Value::as_str)
        .collect();
    assert!(
        warnings.contains(&"2 links in Owner couldn’t be matched."),
        "{warnings:?}"
    );
    assert!(
        warnings.contains(&"The links in Refs couldn’t be matched and were kept as text."),
        "{warnings:?}"
    );
}
