//! Shell round 4 (r4-sh-csvwarn): a table import into an existing database leaves every value its property can't
//! hold empty and counts it in one warning. The browser mock reads the same fixture
//! (src/backend/mock/csvImportWarnings.test.ts) and must give the same count and the same stored values, so the
//! desktop app and the browser preview say the same thing about the same file.

mod common;

use std::collections::BTreeMap;

use common::env;
use emp_store::NoProgress;
use emp_store::import::table::TableTarget;
use emp_store::query::model::*;
use serde_json::{Value, json};

const MIXED: &str = include_str!("fixtures/import_mixed.csv");

fn option_names(s: &DbSchema, name: &str) -> Vec<String> {
    s.property_named(name).unwrap().config["options"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|o| o["name"].as_str().map(str::to_owned))
                .collect()
        })
        .unwrap_or_default()
}

fn option_id(s: &DbSchema, prop: &str, name: &str) -> String {
    s.property_named(prop).unwrap().config["options"]
        .as_array()
        .and_then(|a| a.iter().find(|o| o["name"] == name))
        .and_then(|o| o["id"].as_str())
        .unwrap()
        .to_owned()
}

#[test]
fn every_value_a_property_cannot_hold_is_left_empty_and_counted() {
    let e = env(false);
    let ws = e.workspace();
    let opts = |names: &[&str]| json!({ "options": names.iter().map(|n| json!({ "name": n })).collect::<Vec<_>>() });
    let db = e
        .store
        .db_create(DbCreate::new(&ws, None, "Books").with_properties(vec![
                PropertySpec::new("Name", PropType::Title),
                PropertySpec::new("Pages", PropType::Number),
                PropertySpec::new("Done", PropType::Checkbox),
                PropertySpec::new("Kind", PropType::Select).with_config(opts(&["Novel"])),
                PropertySpec::new("Tags", PropType::MultiSelect)
                    .with_config(opts(&["Fiction", "Classic"])),
                PropertySpec::new("Site", PropType::Url),
                PropertySpec::new("When", PropType::Date),
                PropertySpec::new("Price", PropType::Money).with_config(json!({"currency":"USD"})),
                PropertySpec::new("Stars", PropType::Rating),
                PropertySpec::new("Read", PropType::Progress),
                PropertySpec::new("Symbol", PropType::Ticker),
                PropertySpec::new("Repeat", PropType::Recurrence),
                PropertySpec::new("Mail", PropType::Email),
            ]))
        .unwrap();
    let schema = db.schema.clone();
    let mapping: BTreeMap<String, String> = schema
        .properties
        .iter()
        .map(|p| (p.name.clone(), p.id.clone()))
        .collect();
    let r = e
        .store
        .db_import_table(
            "Mixed.csv",
            MIXED.as_bytes(),
            TableTarget::Existing {
                database_id: db.page.id.clone(),
                mapping,
            },
            None,
            &NoProgress,
        )
        .unwrap();
    assert_eq!(r.inserted, 4);
    // Emma's row: abc, maybe, Poem, Poetry, not a url, someday, cheap, 9 stars (of 5), lots, "BRK B", weekly (11);
    // Ulysses's row: example.com (no scheme) and a price with 9 decimals (2).
    assert_eq!(
        r.warnings,
        vec!["13 values couldn’t be converted and were left empty.".to_owned()]
    );

    let after = e.store.db_get_schema(&db.page.id).unwrap();
    assert_eq!(option_names(&after, "Kind"), ["Novel"]);
    assert_eq!(option_names(&after, "Tags"), ["Fiction", "Classic"]);

    let rows = match e
        .store
        .db_query(QueryRequest::new(&db.page.id, None, 50))
        .unwrap()
    {
        QueryResponse::Rows(q) => q.rows,
        QueryResponse::NotModified { .. } => panic!("unexpected notModified"),
    };
    assert_eq!(rows.len(), 4);
    let cell = |row: usize, prop: &str| -> Option<Value> {
        let id = &after.property_named(prop).unwrap().id;
        rows[row]
            .values
            .get(id)
            .map(|v| serde_json::to_value(v).unwrap()["v"].clone())
    };

    // Dune: every value reads.
    assert_eq!(cell(0, "Pages"), Some(json!(412.0)));
    assert_eq!(cell(0, "Done"), Some(json!(true)));
    assert_eq!(cell(0, "Price"), Some(json!("12.50")));
    assert_eq!(cell(0, "Read"), Some(json!(0.5)));
    assert_eq!(cell(0, "Symbol"), Some(json!("AAPL")));
    assert_eq!(
        cell(0, "Tags"),
        Some(json!([
            option_id(&after, "Tags", "Fiction"),
            option_id(&after, "Tags", "Classic")
        ]))
    );

    // Emma: only the title and the email (any text is an email) are kept.
    for p in [
        "Pages", "Done", "Kind", "Tags", "Site", "When", "Price", "Stars", "Read", "Symbol",
        "Repeat",
    ] {
        assert_eq!(cell(1, p), None, "Emma's {p} should be empty");
    }
    assert_eq!(cell(1, "Mail"), Some(json!("anything")));

    // Hamlet: (3) is minus three, "novel" matches Novel, the unknown tag is dropped, 0 stars is one star.
    assert_eq!(cell(2, "Pages"), Some(json!(-3.0)));
    assert_eq!(cell(2, "Done"), Some(json!(false)));
    assert_eq!(
        cell(2, "Kind"),
        Some(json!(option_id(&after, "Kind", "Novel")))
    );
    assert_eq!(
        cell(2, "Tags"),
        Some(json!([option_id(&after, "Tags", "Fiction")]))
    );
    assert_eq!(cell(2, "Site"), Some(json!("mailto:x@example.com")));
    assert_eq!(
        cell(2, "When"),
        Some(json!({"start": "2026-11-26T15:00:00Z", "time": true}))
    );
    assert_eq!(cell(2, "Stars"), Some(json!(1.0)));
    assert_eq!(cell(2, "Symbol"), Some(json!("MSFT:XNAS")));

    // Ulysses: 1e3 pages, ✔ is ticked, a date range.
    assert_eq!(cell(3, "Pages"), Some(json!(1000.0)));
    assert_eq!(cell(3, "Done"), Some(json!(true)));
    assert_eq!(
        cell(3, "When"),
        Some(json!({"start": "2026-11-26", "end": "2026-11-28", "time": false}))
    );
    assert_eq!(cell(3, "Site"), None);
    assert_eq!(cell(3, "Price"), None);
}
