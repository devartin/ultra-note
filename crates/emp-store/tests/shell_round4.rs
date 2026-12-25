//! Shell round 4 (r4-sh-csvwarn): a table import into an existing database leaves every value its property can't
//! hold empty and counts it in one warning. The browser mock reads the same fixture
//! (src/backend/mock/csvImportWarnings.test.ts) and must give the same count and the same stored values, so the
//! desktop app and the browser preview say the same thing about the same file.

mod common;

use std::collections::BTreeMap;

use common::{Env, env};
use emp_store::NoProgress;
use emp_store::import::table::{TableRules, TableTarget, infer_column, infer_type};
use emp_store::query::amount::{TextRules, region_decimal_comma};
use emp_store::query::cells;
use emp_store::query::config::HasConfig;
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
                match_by: None,
            },
            None,
            &NoProgress,
        )
        .unwrap();
    assert_eq!(r.inserted, 4);
    // A new kind and a new tag become choices (Poem, Poetry), as in a new database: nothing is dropped.
    // Emma's row: abc, maybe, not a url, someday, cheap, 9 stars (of 5), lots, "BRK B", weekly (9);
    // Hamlet's 0 stars (below one star, so not a rating: fix round 5); Ulysses's row: example.com (no scheme) and a
    // price with 9 decimals (2).
    assert_eq!(
        r.warnings,
        vec!["12 values couldn’t be converted and were left empty.".to_owned()]
    );

    let after = e.store.db_get_schema(&db.page.id).unwrap();
    assert_eq!(option_names(&after, "Kind"), ["Novel", "Poem"]);
    assert_eq!(
        option_names(&after, "Tags"),
        ["Fiction", "Classic", "Poetry"]
    );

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

    // Emma: the title, the new choices and the email (any text is an email) are kept.
    for p in [
        "Pages", "Done", "Site", "When", "Price", "Stars", "Read", "Symbol", "Repeat",
    ] {
        assert_eq!(cell(1, p), None, "Emma's {p} should be empty");
    }
    assert_eq!(cell(1, "Mail"), Some(json!("anything")));

    // Hamlet: (3) is minus three, "novel" matches Novel, 0 stars is left empty.
    assert_eq!(cell(2, "Pages"), Some(json!(-3.0)));
    assert_eq!(cell(2, "Done"), Some(json!(false)));
    assert_eq!(
        cell(2, "Kind"),
        Some(json!(option_id(&after, "Kind", "Novel")))
    );
    assert_eq!(
        cell(2, "Tags"),
        Some(json!([
            option_id(&after, "Tags", "Fiction"),
            option_id(&after, "Tags", "Poetry")
        ]))
    );
    assert_eq!(cell(2, "Site"), Some(json!("mailto:x@example.com")));
    assert_eq!(
        cell(2, "When"),
        Some(json!({"start": "2026-11-26T15:00:00Z", "time": true}))
    );
    assert_eq!(cell(2, "Stars"), None);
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

// ───────────────────────────────────────────────────────────────────────────── golden parity fixture

/// Inputs written by hand, outputs from this code (`UPDATE_IMPORT_PARITY=1 cargo test -p emp-store --test
/// shell_round4` rewrites them). src/backend/mock/importParity.test.ts runs the browser mock over the same file and
/// must give the same outputs: cell by cell (`from_text_order` + `validate` as `import_rows` applies them), column
/// types (`infer_type`), and whole files imported into new and existing databases (names, types, options, the
/// warning, the stored values).
const PARITY: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/tests/fixtures/import_parity.json"
);

/// A stored value with option ids replaced by option names and rich text by its plain text.
fn norm_cell(p: &Property, v: &CellValue) -> Value {
    let opts = p.select_options();
    let name = |id: &str| {
        opts.iter()
            .find(|o| o.id == id)
            .map_or_else(|| format!("?{id}"), |o| o.name.clone())
    };
    match v {
        CellValue::Text { .. } => json!({ "t": "text", "v": cells::plain_text(v) }),
        CellValue::Select { v: Some(id) } => json!({ "t": "select", "v": name(id) }),
        CellValue::Status { v: Some(id) } => json!({ "t": "status", "v": name(id) }),
        CellValue::Multi { v: ids } => {
            json!({ "t": "multi", "v": ids.iter().map(|i| name(i)).collect::<Vec<_>>() })
        }
        other => serde_json::to_value(other).unwrap(),
    }
}

/// One cell as `import_rows` treats it: skipped (read-only, secret, blank), stored, or left empty and counted.
fn import_cell(p: &Property, text: &str, rules: &TextRules) -> Value {
    if p.kind.is_read_only() || p.kind == PropType::Secret || text.trim().is_empty() {
        return json!("skip");
    }
    match cells::from_text_rules(p, text, rules).map(|v| cells::validate(p, v)) {
        Some(Ok(Some(v))) => norm_cell(p, &v),
        Some(Ok(None)) => json!("none"),
        _ => json!("bad"),
    }
}

/// Imports one fixture file and describes the result: columns, warning, and the first 10 and last 5 rows.
fn run_import(e: &Env, ws: &str, name: &str, csv: &str, target: &Value) -> Value {
    let target = if target == "new" {
        TableTarget::New {
            workspace_id: ws.to_owned(),
            parent_id: None,
            title: name.trim_end_matches(".csv").to_owned(),
        }
    } else {
        let mut specs = vec![PropertySpec::new("Name", PropType::Title)];
        for p in target["properties"].as_array().unwrap() {
            let kind: PropType = serde_json::from_value(p[1].clone()).unwrap();
            let mut s = PropertySpec::new(p[0].as_str().unwrap(), kind);
            if let Some(c) = p.get(2) {
                s = s.with_config(c.clone());
            }
            specs.push(s);
        }
        let db = e
            .store
            .db_create(DbCreate::new(ws, None, name).with_properties(specs))
            .unwrap();
        let mapping = target["mapping"]
            .as_object()
            .unwrap()
            .iter()
            .map(|(h, to)| {
                let to = to.as_str().unwrap();
                let id = match to {
                    "new" | "skip" => to.to_owned(),
                    "title" => db
                        .schema
                        .properties
                        .iter()
                        .find(|p| p.kind == PropType::Title)
                        .unwrap()
                        .id
                        .clone(),
                    n => db.schema.property_named(n).unwrap().id.clone(),
                };
                (h.clone(), id)
            })
            .collect();
        TableTarget::Existing {
            database_id: db.page.id.clone(),
            mapping,
            match_by: None,
        }
    };
    let r = e
        .store
        .db_import_table(name, csv.as_bytes(), target, None, &NoProgress)
        .unwrap();
    let schema = e.store.db_get_schema(&r.database_id).unwrap();
    let columns: Vec<Value> = schema
        .properties
        .iter()
        .map(|p| {
            let mut c = json!({ "name": p.name, "type": p.kind.as_str() });
            if p.kind == PropType::Money {
                c["currency"] = p.config["currency"].clone();
                c["perRowCurrency"] = json!(p.money().per_row_currency);
            }
            if matches!(
                p.kind,
                PropType::Select | PropType::MultiSelect | PropType::Status
            ) {
                c["options"] = p
                    .select_options()
                    .iter()
                    .map(|o| json!({ "name": o.name, "color": o.color }))
                    .collect();
            }
            c
        })
        .collect();
    let mut rows = Vec::new();
    loop {
        let mut q = QueryRequest::new(&r.database_id, None, 500);
        q.window.offset = rows.len();
        let QueryResponse::Rows(page) = e.store.db_query(q).unwrap() else {
            panic!("unexpected notModified");
        };
        let n = page.rows.len();
        rows.extend(page.rows);
        if n < 500 {
            break;
        }
    }
    let total = rows.len();
    let sample: Vec<Value> = rows
        .iter()
        .enumerate()
        .filter(|(i, _)| *i < 10 || *i + 5 >= total)
        .map(|(i, row)| {
            let mut o = serde_json::Map::new();
            o.insert("#".into(), json!(i));
            for p in &schema.properties {
                if p.kind.is_read_only() {
                    continue;
                }
                if let Some(v) = row.values.get(&p.id)
                    && !cells::is_empty(Some(v))
                {
                    o.insert(p.name.clone(), norm_cell(p, v));
                }
            }
            Value::Object(o)
        })
        .collect();
    json!({
        "inserted": r.inserted,
        "warnings": r.warnings,
        "rows": total,
        "columns": columns,
        "sample": sample,
    })
}

fn settle(diffs: &mut Vec<String>, update: bool, slot: &mut Value, got: Value, label: &str) {
    if update {
        *slot = got;
    } else if *slot != got {
        diffs.push(format!("{label}: fixture {slot} but Rust gives {got}"));
    }
}

#[test]
fn import_parity_fixture_matches_rust() {
    let update = std::env::var_os("UPDATE_IMPORT_PARITY").is_some();
    let text = std::fs::read_to_string(PARITY).unwrap();
    let mut doc: Value = serde_json::from_str(&text).unwrap();
    let mut diffs = Vec::new();

    for (gi, g) in doc["cells"].as_array_mut().unwrap().iter_mut().enumerate() {
        let label = format!("cells[{gi}] {}", g["type"]);
        let p: Property = serde_json::from_value(json!({
            "id": "p1", "name": "P", "type": g["type"], "config": g["config"], "hidden": false, "sortKey": "a",
        }))
        .unwrap();
        let rules = TextRules {
            day_first: g["dayFirst"].as_bool().unwrap(),
            decimal_comma: g["decimalComma"].as_bool().unwrap_or(false),
            tz: g["tz"].as_str().map(|t| t.parse().unwrap()),
        };
        for c in g["cases"].as_array_mut().unwrap() {
            let input = c[0].as_str().unwrap().to_owned();
            let got = import_cell(&p, &input, &rules);
            settle(
                &mut diffs,
                update,
                &mut c[1],
                got,
                &format!("{label} {input:?}"),
            );
        }
    }

    for (i, case) in doc["infer"].as_array_mut().unwrap().iter_mut().enumerate() {
        let values: Vec<String> = serde_json::from_value(case["values"].clone()).unwrap();
        let refs: Vec<&str> = values.iter().map(String::as_str).collect();
        // "region": "de-DE EUR" reads the column in that workspace instead of an American one.
        let got = match case["region"].as_str().and_then(|r| r.split_once(' ')) {
            Some((locale, currency)) => infer_column(
                &refs,
                &TableRules {
                    text: TextRules {
                        decimal_comma: region_decimal_comma(locale),
                        ..TextRules::default()
                    },
                    currency: currency.to_owned(),
                },
            ),
            None => infer_type(&refs),
        };
        let got = json!(got.as_str());
        settle(
            &mut diffs,
            update,
            &mut case["type"],
            got,
            &format!("infer[{i}]"),
        );
    }

    let e = env(false);
    let ws = e.workspace();
    for imp in doc["imports"].as_array_mut().unwrap() {
        let name = imp["name"].as_str().unwrap().to_owned();
        let csv = imp["csv"].as_str().unwrap().to_owned();
        // Settings of the workspace for this file (the default ones again afterwards).
        let settings = imp["settings"].as_object().cloned().unwrap_or_default();
        let mut patch = json!({ "locale": "en-US", "baseCurrency": "USD", "dateFormat": "full", "timezone": "UTC" });
        for (k, v) in settings {
            patch[&k] = v;
        }
        e.store.settings_set_vault(&patch).unwrap();
        let got = run_import(&e, &ws, &name, &csv, &imp["target"]);
        settle(&mut diffs, update, &mut imp["out"], got, &name);
    }

    if update {
        let mut out = Vec::new();
        let fmt = serde_json::ser::PrettyFormatter::with_indent(b" ");
        let mut ser = serde_json::Serializer::with_formatter(&mut out, fmt);
        serde::Serialize::serialize(&doc, &mut ser).unwrap();
        out.push(b'\n');
        std::fs::write(PARITY, out).unwrap();
    }
    assert!(diffs.is_empty(), "{}", diffs.join("\n"));
}
