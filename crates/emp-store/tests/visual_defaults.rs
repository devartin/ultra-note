//! Wave 3c visual lane (VIS-09, VIS-10): a new number property reads 1,250 (the grouped "comma" format unless another
//! is asked for, as the browser mock's defaultConfig does), and the Tasks boards keep a Done column and leave Source
//! off the cards.

mod common;

use common::env;
use emp_store::NoProgress;
use emp_store::lifeapps::answers::Mode;
use emp_store::query::model::*;
use emp_store::repo::lifeapps::LifeappInstall;
use serde_json::{Map, Value, json};

#[test]
fn new_numbers_default_to_the_grouped_format() {
    let e = env(false);
    let ws = e.workspace();
    let db = e
        .store
        .db_create(DbCreate::new(&ws, None, "Budget").with_properties(vec![
            PropertySpec::new("Item", PropType::Title),
            PropertySpec::new("Amount", PropType::Number),
            PropertySpec::new("Year", PropType::Number).with_config(json!({"format": "number"})),
        ]))
        .unwrap();
    let id = db.page.id.clone();
    let amount = db.schema.property_named("Amount").unwrap();
    assert_eq!(amount.config.get("format"), Some(&json!("comma")));
    // An explicit format is kept.
    let year = db.schema.property_named("Year").unwrap();
    assert_eq!(year.config.get("format"), Some(&json!("number")));
    // Added later, with no config or with a config that names no format.
    let cost = e
        .store
        .db_property_create(&id, "Cost", PropType::Number, None, None)
        .unwrap();
    assert_eq!(cost.config.get("format"), Some(&json!("comma")));
    let share = e
        .store
        .db_property_create(
            &id,
            "Share",
            PropType::Number,
            json!({"format": "percent", "decimals": 1})
                .as_object()
                .cloned(),
            None,
        )
        .unwrap();
    assert_eq!(share.config.get("format"), Some(&json!("percent")));
    let qty = e
        .store
        .db_property_create(
            &id,
            "Quantity",
            PropType::Number,
            json!({"decimals": 0}).as_object().cloned(),
            None,
        )
        .unwrap();
    assert_eq!(qty.config.get("format"), Some(&json!("comma")));
    assert_eq!(qty.config.get("decimals"), Some(&json!(0)));
}

#[test]
fn tasks_boards_keep_done_and_leave_source_off_the_cards() {
    let e = env(false);
    let inst = e
        .store
        .lifeapp_install_in(
            &LifeappInstall {
                app_id: "life-os".into(),
                answers: Map::<String, Value>::new(),
                mode: Mode::Quick,
                disabled_keys: vec![],
                workspace_id: e.workspace(),
                sample_data: false,
            },
            None,
            &NoProgress,
        )
        .unwrap()
        .instance_id;
    let k = e.store.lifeapp_key_map(&inst).unwrap();
    let schema = e.store.db_get_schema(&k["tasks"]).unwrap();
    let source = schema.property_named("Source").unwrap().id.clone();
    let boards: Vec<&View> = schema
        .views
        .iter()
        .filter(|v| v.layout == Layout::Board)
        .collect();
    assert!(!boards.is_empty());
    for b in boards {
        assert!(
            !b.visible_props.contains(&source),
            "{} shows Source on its cards",
            b.name
        );
        assert!(
            b.visible_props
                .contains(&schema.property_named("Due").unwrap().id),
            "{} lost Due",
            b.name
        );
        // A ticked card moves to Done: the board does not filter Done out.
        assert!(b.filter.is_none(), "{} filters its rows", b.name);
    }
}
