//! Databases in 1.0: taking back a deleted view, titles of linked rows past the first thousand, a money column's
//! currency, and columns an installed app reads.

mod common;

use common::env;
use emp_store::NoProgress;
use emp_store::lifeapps::answers::Mode;
use emp_store::query::model::{
    CellValue, DbCreate, Layout, PropType, PropertyPatch, PropertySpec, RowCreate, ViewPatch,
};
use emp_store::repo::lifeapps::LifeappInstall;
use serde_json::{Map, Value, json};

fn config(v: Value) -> Map<String, Value> {
    v.as_object().cloned().unwrap_or_default()
}

#[test]
fn a_deleted_view_comes_back_where_it_was() {
    let e = env(false);
    let db = e
        .store
        .db_create(DbCreate::new(&e.workspace(), None, "Deals"))
        .unwrap();
    let id = db.page.id.clone();
    let first = db.schema.views[0].id.clone();
    let board = e
        .store
        .db_view_create(&id, "Stages", Layout::Board, None)
        .unwrap();
    let last = e
        .store
        .db_view_create(&id, "List", Layout::List, None)
        .unwrap();
    e.store.db_view_delete(&board.id).unwrap();
    assert!(
        e.store
            .db_view_update(&board.id, ViewPatch::default())
            .is_err()
    );
    let back = e.store.db_view_restore(&board.id).unwrap();
    assert_eq!(
        (back.id.as_str(), back.name.as_str()),
        (board.id.as_str(), "Stages")
    );
    let order: Vec<String> = e
        .store
        .db_get_schema(&id)
        .unwrap()
        .views
        .into_iter()
        .map(|v| v.id)
        .collect();
    assert_eq!(order, [first, board.id.clone(), last.id]);
    // A view that was never deleted is simply returned, and one that never was is not found.
    assert!(e.store.db_view_restore(&board.id).is_ok());
    assert!(e.store.db_view_restore("nope").is_err());
}

#[test]
fn linked_rows_have_titles_past_the_first_thousand() {
    let e = env(false);
    let people = e
        .store
        .db_create(DbCreate::new(&e.workspace(), None, "People"))
        .unwrap();
    let name = people.schema.database.primary_prop_id.clone();
    let mut ids = Vec::new();
    for i in 0..1_005 {
        let r = e
            .store
            .db_row_create(
                RowCreate::new(&people.page.id).with(&name, CellValue::text(&format!("P{i}"))),
            )
            .unwrap();
        ids.push(r.id);
    }
    let visits = e
        .store
        .db_create(
            DbCreate::new(&e.workspace(), None, "Visits").with_properties(vec![
                PropertySpec::new("Name", PropType::Title),
                PropertySpec::new("Who", PropType::Relation)
                    .with_config(json!({ "targetDatabaseId": people.page.id })),
            ]),
        )
        .unwrap();
    let who = visits.schema.property_named("Who").unwrap().id.clone();
    let want = [ids[1_004].clone(), ids[2].clone(), "gone".to_owned()];
    let got = e.store.db_relation_titles(&who, &want).unwrap();
    let mut titles: Vec<&str> = got.iter().map(|o| o.title.as_str()).collect();
    titles.sort_unstable();
    assert_eq!(titles, ["P1004", "P2"]);
    let many: Vec<String> = (0..501).map(|i| i.to_string()).collect();
    assert!(e.store.db_relation_titles(&who, &many).is_err());
}

#[test]
fn a_money_columns_currency_is_its_amounts_currency() {
    let e = env(false);
    let db = e
        .store
        .db_create(
            DbCreate::new(&e.workspace(), None, "Costs").with_properties(vec![
                PropertySpec::new("Name", PropType::Title),
                PropertySpec::new("Cost", PropType::Money)
                    .with_config(json!({ "currency": "USD" })),
            ]),
        )
        .unwrap();
    let cost = db.schema.property_named("Cost").unwrap().id.clone();
    let row = e
        .store
        .db_row_create(RowCreate::new(&db.page.id).with(
            &cost,
            CellValue::Money {
                v: Some("12.50".into()),
                cur: "USD".into(),
            },
        ))
        .unwrap();
    let set = |v: Value| {
        let patch = PropertyPatch {
            config: Some(config(v)),
            ..PropertyPatch::default()
        };
        e.store.db_property_update(&cost, patch).unwrap();
        e.store.db_row_get(&row.id).unwrap().row.values[&cost].clone()
    };
    let money = |cur: &str| CellValue::Money {
        v: Some("12.50".into()),
        cur: cur.into(),
    };
    assert_eq!(set(json!({ "decimals": 0 })), money("USD"));
    assert_eq!(set(json!({ "currency": "EUR" })), money("EUR"));
    // Rows that keep their own currency are left alone.
    assert_eq!(set(json!({ "perRowCurrency": true })), money("EUR"));
    assert_eq!(set(json!({ "currency": "GBP" })), money("EUR"));
}

#[test]
fn a_column_an_installed_app_reads_keeps_its_type() {
    let e = env(false);
    e.store
        .lifeapp_install(
            &LifeappInstall {
                app_id: "life-os".into(),
                answers: Map::new(),
                mode: Mode::Quick,
                disabled_keys: vec![],
                workspace_id: e.workspace(),
                sample_data: false,
            },
            &NoProgress,
        )
        .unwrap();
    let schema = e
        .store
        .db_list(&e.workspace())
        .unwrap()
        .iter()
        .map(|m| e.store.db_get_schema(&m.id).unwrap())
        .find(|s| {
            s.properties
                .iter()
                .any(|p| p.role.as_deref() == Some("task.status"))
        })
        .expect("the tasks database");
    let status = schema
        .properties
        .iter()
        .find(|p| p.role.as_deref() == Some("task.status"))
        .unwrap();
    assert!(
        e.store
            .db_property_convert(&status.id, PropType::Text, None, &NoProgress)
            .is_err()
    );
    assert!(e.store.db_property_delete(&status.id, false).is_err());
}
