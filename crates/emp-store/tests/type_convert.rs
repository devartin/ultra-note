//! Fix round 5 (docs-5 r2): "Change type" offers exactly the conversions the store makes, and the browser preview
//! converts the same way. tests/fixtures/type_convert.json holds hand-written inputs and the outputs this code gives
//! (`UPDATE_TYPE_CONVERT=1 cargo test -p emp-store --test type_convert` rewrites them): the table of targets and
//! "keeps values" for every type (src/features/databases/engine/convert.ts must hold the same), and whole
//! conversions (the new options, the currency, every row's value, or the refusal). src/backend/mock/typeConvert.test.ts
//! runs the browser mock over the same file and must give the same.

mod common;

use common::{Env, env};
use emp_store::NoProgress;
use emp_store::model::VersionTargetKind;
use emp_store::query::cells;
use emp_store::query::config::HasConfig;
use emp_store::query::model::*;
use emp_store::repo::databases::{conversion_keeps_values, conversion_targets};
use serde_json::{Map, Value, json};

const FIXTURE: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/tests/fixtures/type_convert.json"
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

fn kind(v: &Value) -> PropType {
    serde_json::from_value(v.clone()).unwrap()
}

/// Makes a database with one property of the case's `from` type, a row per value, converts it and describes the
/// result.
fn run_case(e: &Env, ws: &str, i: usize, c: &Value) -> Value {
    let from = kind(&c["from"]);
    let db = e
        .store
        .db_create(
            DbCreate::new(ws, None, &format!("Convert {i}")).with_properties(vec![
                PropertySpec::new("Name", PropType::Title),
                PropertySpec::new("P", from).with_config(c["fromConfig"].clone()),
            ]),
        )
        .unwrap();
    let p = db.schema.property_named("P").unwrap().clone();
    for v in c["values"].as_array().unwrap() {
        let value = match v {
            Value::String(s) => cells::from_text_order(&p, s, false)
                .and_then(|x| cells::validate(&p, x).ok().flatten()),
            Value::Null => None,
            other => Some(serde_json::from_value::<CellValue>(other.clone()).unwrap()),
        };
        let mut req = RowCreate::new(&db.page.id);
        if let Some(value) = value {
            req = req.with(&p.id, value);
        }
        e.store.db_row_create(req).unwrap();
    }
    let format = if c["dayFirst"].as_bool().unwrap() {
        "dmy"
    } else {
        "mdy"
    };
    e.store
        .settings_set_vault(
            &json!({ "dateFormat": format, "locale": "en-US", "baseCurrency": "USD" }),
        )
        .unwrap();
    if c["settings"].is_object() {
        e.store.settings_set_vault(&c["settings"]).unwrap();
    }
    let config: Option<Map<String, Value>> =
        c.get("toConfig").map(|x| x.as_object().unwrap().clone());
    let to = match e
        .store
        .db_property_convert(&p.id, kind(&c["to"]), config, &NoProgress)
    {
        Ok(to) => to,
        Err(err) => return json!(err.code()),
    };
    let QueryResponse::Rows(page) = e
        .store
        .db_query(QueryRequest::new(&db.page.id, None, 100))
        .unwrap()
    else {
        panic!("unexpected notModified");
    };
    let mut out = json!({
        "type": to.kind.as_str(),
        "values": page
            .rows
            .iter()
            .map(|r| r.values.get(&to.id).filter(|v| !cells::is_empty(Some(v))).map_or(Value::Null, |v| norm_cell(&to, v)))
            .collect::<Vec<_>>(),
    });
    if matches!(
        to.kind,
        PropType::Select | PropType::MultiSelect | PropType::Status
    ) {
        out["options"] = to
            .select_options()
            .iter()
            .map(|o| json!({ "name": o.name, "color": o.color, "group": o.group }))
            .collect();
    }
    if to.kind == PropType::Money {
        out["currency"] = to.config["currency"].clone();
    }
    out
}

fn settle(diffs: &mut Vec<String>, update: bool, slot: &mut Value, got: Value, label: &str) {
    if update {
        *slot = got;
    } else if *slot != got {
        diffs.push(format!("{label}: fixture {slot} but Rust gives {got}"));
    }
}

#[test]
fn type_convert_fixture_matches_rust() {
    let update = std::env::var_os("UPDATE_TYPE_CONVERT").is_some();
    let text = std::fs::read_to_string(FIXTURE).unwrap();
    let mut doc: Value = serde_json::from_str(&text).unwrap();
    let mut diffs = Vec::new();

    for m in doc["matrix"].as_array_mut().unwrap() {
        let from = kind(&m["from"]);
        let targets = conversion_targets(from);
        let names: Vec<&str> = targets.iter().map(|t| t.as_str()).collect();
        let keeps: Vec<&str> = targets
            .iter()
            .filter(|t| conversion_keeps_values(from, **t))
            .map(|t| t.as_str())
            .collect();
        let label = format!("matrix {}", from.as_str());
        settle(&mut diffs, update, &mut m["targets"], json!(names), &label);
        settle(&mut diffs, update, &mut m["keeps"], json!(keeps), &label);
    }

    let e = env(false);
    let ws = e.workspace();
    for (i, c) in doc["cases"].as_array_mut().unwrap().iter_mut().enumerate() {
        let label = format!(
            "cases[{i}] {} → {}{}",
            c["from"],
            c["to"],
            if c["dayFirst"] == true {
                " (day first)"
            } else {
                ""
            }
        );
        let got = run_case(&e, &ws, i, c);
        settle(&mut diffs, update, &mut c["out"], got, &label);
    }

    if update {
        let mut out = Vec::new();
        let fmt = serde_json::ser::PrettyFormatter::with_indent(b" ");
        let mut ser = serde_json::Serializer::with_formatter(&mut out, fmt);
        serde::Serialize::serialize(&doc, &mut ser).unwrap();
        out.push(b'\n');
        std::fs::write(FIXTURE, out).unwrap();
    }
    assert!(diffs.is_empty(), "{}", diffs.join("\n"));
}

/// The menu never offers a pair the store refuses, and the store converts every pair it offers without error.
#[test]
fn every_offered_conversion_is_made() {
    let e = env(false);
    let ws = e.workspace();
    let all: Vec<PropType> = serde_json::from_value(json!([
        "text",
        "number",
        "money",
        "select",
        "multi_select",
        "status",
        "date",
        "checkbox",
        "url",
        "email",
        "phone",
        "rating",
        "progress",
        "ticker"
    ]))
    .unwrap();
    for from in &all {
        for to in conversion_targets(*from) {
            let db = e
                .store
                .db_create(DbCreate::new(&ws, None, "Pairs").with_properties(vec![
                    PropertySpec::new("Name", PropType::Title),
                    PropertySpec::new("P", *from),
                ]))
                .unwrap();
            let p = db.schema.property_named("P").unwrap().clone();
            e.store.db_row_create(RowCreate::new(&db.page.id)).unwrap();
            let got = e
                .store
                .db_property_convert(&p.id, *to, None, &NoProgress)
                .unwrap_or_else(|err| panic!("{} → {}: {err}", from.as_str(), to.as_str()));
            assert_eq!(got.kind, *to);
        }
    }
}

/// Fix round 5 (r3): a column with more different values than a choice property holds (1,000) is refused in plain
/// words and nothing changes (the type, every value, and no version left behind), so "Every value is kept" stays
/// true. Exactly 1,000 (case-only repeats count once) converts, and every value finds its option.
#[test]
fn conversion_past_the_option_cap_is_refused() {
    let e = env(false);
    let ws = e.workspace();
    for (distinct, to) in [
        (1_000usize, PropType::Select),
        (1_001, PropType::Select),
        (1_001, PropType::MultiSelect),
    ] {
        let db = e
            .store
            .db_create(DbCreate::new(&ws, None, "Many").with_properties(vec![
                PropertySpec::new("Name", PropType::Title),
                PropertySpec::new("Code", PropType::Text),
            ]))
            .unwrap();
        let p = db.schema.property_named("Code").unwrap().clone();
        let mut rows: Vec<std::collections::BTreeMap<String, CellValue>> = (0..distinct)
            .map(|i| [(p.id.clone(), CellValue::text(&format!("code {i}")))].into())
            .collect();
        // A case-only repeat is the same option.
        rows.push([(p.id.clone(), CellValue::text("CODE 0"))].into());
        e.store
            .db_rows_insert_bulk(&db.page.id, rows, None)
            .unwrap();
        let got = e.store.db_property_convert(&p.id, to, None, &NoProgress);
        let schema = e.store.db_get_schema(&db.page.id).unwrap();
        let after = schema.property(&p.id).unwrap();
        let pre_bulk = e
            .store
            .version_list(&db.page.id, VersionTargetKind::DbSchema)
            .unwrap()
            .into_iter()
            .filter(|v| v.reason == "pre_bulk")
            .count();
        // Every row, a window (at most 500) at a time.
        let mut rows = Vec::new();
        while rows.len() < distinct + 1 {
            let mut req = QueryRequest::new(&db.page.id, None, 500);
            req.window.offset = rows.len();
            let QueryResponse::Rows(page) = e.store.db_query(req).unwrap() else {
                panic!("unexpected notModified");
            };
            assert!(!page.rows.is_empty());
            rows.extend(page.rows);
        }
        if distinct <= 1_000 {
            let to = got.unwrap();
            assert_eq!(to.select_options().len(), 1_000);
            assert_eq!(after.kind, PropType::Select);
            assert_eq!(pre_bulk, 1);
            assert!(
                rows.iter()
                    .all(|r| matches!(r.values.get(&p.id), Some(CellValue::Select { v: Some(_) })))
            );
        } else {
            let err = got.unwrap_err();
            assert_eq!(err.code(), "INVALID");
            let kind = if to == PropType::MultiSelect {
                "multi-select"
            } else {
                "select"
            };
            let emp_store::StoreError::Invalid { message, .. } = err else {
                panic!("expected Invalid, got {err:?}");
            };
            assert_eq!(
                message,
                format!(
                    "“Code” has more than 1,000 different values, more than a {kind} can hold. Nothing was changed."
                )
            );
            assert_eq!(after.kind, PropType::Text);
            assert_eq!(pre_bulk, 0, "the refused change leaves no version");
            assert_eq!(rows.len(), distinct + 1);
            assert!(
                rows.iter()
                    .all(|r| matches!(r.values.get(&p.id), Some(CellValue::Text { .. })))
            );
        }
    }
}

/// Fix round 5 (r3): ratings and progress outside their range are cleared, not clamped, and the "Undo" on the
/// change's message (restoring the newest pre_bulk version) brings every cleared value back with the old type.
#[test]
fn cleared_values_come_back_on_undo() {
    let e = env(false);
    let ws = e.workspace();
    let db = e
        .store
        .db_create(DbCreate::new(&ws, None, "Scores").with_properties(vec![
            PropertySpec::new("Name", PropType::Title),
            PropertySpec::new("Score", PropType::Number),
        ]))
        .unwrap();
    let p = db.schema.property_named("Score").unwrap().clone();
    let inputs = [3.0, 0.0, -1.0, 7.0, 2.5];
    for n in inputs {
        e.store
            .db_row_create(RowCreate::new(&db.page.id).with(&p.id, CellValue::number(n)))
            .unwrap();
    }
    let values = |e: &Env| -> Vec<Value> {
        let QueryResponse::Rows(page) = e
            .store
            .db_query(QueryRequest::new(&db.page.id, None, 10))
            .unwrap()
        else {
            panic!("unexpected notModified");
        };
        page.rows
            .iter()
            .map(|r| {
                r.values.get(&p.id).map_or(Value::Null, |v| {
                    serde_json::to_value(v).unwrap()["v"].clone()
                })
            })
            .collect()
    };
    let config = json!({ "max": 5, "icon": "star" }).as_object().cloned();
    e.store
        .db_property_convert(&p.id, PropType::Rating, config, &NoProgress)
        .unwrap();
    assert_eq!(
        values(&e),
        [
            json!(3.0),
            Value::Null,
            Value::Null,
            Value::Null,
            json!(3.0)
        ]
    );

    let pre = e
        .store
        .version_list(&db.page.id, VersionTargetKind::DbSchema)
        .unwrap()
        .into_iter()
        .find(|v| v.reason == "pre_bulk")
        .unwrap();
    e.store.version_restore(&pre.id).unwrap();
    let schema = e.store.db_get_schema(&db.page.id).unwrap();
    assert_eq!(schema.property(&p.id).unwrap().kind, PropType::Number);
    assert_eq!(
        values(&e),
        inputs.iter().map(|n| json!(n)).collect::<Vec<_>>()
    );
}
