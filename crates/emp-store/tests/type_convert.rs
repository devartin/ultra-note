//! Fix round 5 (docs-5 r2): "Change type" offers exactly the conversions the store makes, and the browser preview
//! converts the same way. tests/fixtures/type_convert.json holds hand-written inputs and the outputs this code gives
//! (`UPDATE_TYPE_CONVERT=1 cargo test -p emp-store --test type_convert` rewrites them): the table of targets and
//! "keeps values" for every type (src/features/databases/engine/convert.ts must hold the same), and whole
//! conversions (the new options, the currency, every row's value, or the refusal). src/backend/mock/typeConvert.test.ts
//! runs the browser mock over the same file and must give the same.

mod common;

use common::{Env, env};
use emp_store::NoProgress;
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
        .settings_set_vault(&json!({ "dateFormat": format }))
        .unwrap();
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
