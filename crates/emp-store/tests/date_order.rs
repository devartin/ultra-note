//! Typed dates follow the date format setting's day/month order everywhere (brief: "everywhere"): CSV values imported
//! into a date column read "3/12/2026" as 3 December with Day / month / year and as 12 March with Month / day / year.
//! Unambiguous dates read the same either way. (Changing a text property to a date reads its values the same way:
//! tests/type_convert.rs.)

mod common;

use common::env;
use emp_store::NoProgress;
use emp_store::query::model::*;
use serde_json::json;

fn rows_of(r: QueryResponse) -> QueryResult {
    match r {
        QueryResponse::Rows(r) => r,
        QueryResponse::NotModified { .. } => panic!("unexpected notModified"),
    }
}

fn starts(e: &common::Env, db: &str, prop: &str) -> Vec<Option<String>> {
    rows_of(e.store.db_query(QueryRequest::new(db, None, 10)).unwrap())
        .rows
        .iter()
        .map(|r| match r.values.get(prop) {
            Some(CellValue::Date { v: Some(d) }) => Some(d.start.clone()),
            _ => None,
        })
        .collect()
}

#[test]
fn csv_dates_follow_the_setting() {
    // A column has one order: 25/12 can only be a day first, so the 3/12 beside it is 3 December too, whatever the
    // setting. Where no value says, the setting decides.
    for (format, other, want) in [
        ("dmy", "1/2/2026", "2026-12-03"),
        ("mdy", "1/2/2026", "2026-03-12"),
        ("mdy", "25/12/2026", "2026-12-03"),
        ("dmy", "12/25/2026", "2026-03-12"),
    ] {
        let e = env(false);
        let ws = e.workspace();
        e.store
            .settings_set_vault(&json!({ "dateFormat": format }))
            .unwrap();
        let csv = format!("Name,When\nDentist,3/12/2026\nPlumber,{other}\n");
        let r = e
            .store
            .db_import_table(
                "visits.csv",
                csv.as_bytes(),
                emp_store::import::table::TableTarget::New {
                    workspace_id: ws.clone(),
                    parent_id: None,
                    title: "Visits".into(),
                },
                None,
                &NoProgress,
            )
            .unwrap();
        let schema = e.store.db_get_schema(&r.database_id).unwrap();
        let when = schema.property_named("When").unwrap();
        assert_eq!(when.kind, PropType::Date, "{format}");
        let got = starts(&e, &r.database_id, &when.id);
        assert!(
            got.contains(&Some(want.to_owned())),
            "{format}, {other}: {got:?}"
        );
        assert!(
            got.iter().all(Option::is_some),
            "{format}, {other}: {got:?}"
        );
    }
}
