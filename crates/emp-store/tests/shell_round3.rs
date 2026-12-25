//! Shell round 3 (r3-sh-copy): import warnings read in plain words, with a typographic apostrophe and the right
//! number ("1 value couldn’t be converted and was left empty."), like the rest of the import dialog.

mod common;

use std::collections::BTreeMap;

use common::env;
use emp_store::NoProgress;
use emp_store::import::table::TableTarget;

#[test]
fn values_that_cannot_be_converted_are_counted_in_plain_words() {
    let e = env(false);
    let ws = e.workspace();
    let base = e
        .store
        .db_import_table(
            "bills.csv",
            b"Name,Amount\nRent,1200\nPhone,45\n",
            TableTarget::New {
                workspace_id: ws,
                parent_id: None,
                title: "Bills".into(),
            },
            None,
            &NoProgress,
        )
        .unwrap();
    assert!(base.warnings.is_empty(), "{:?}", base.warnings);
    let schema = e.store.db_get_schema(&base.database_id).unwrap();
    let mapping = || {
        let mut m = BTreeMap::new();
        m.insert("Item".to_owned(), schema.database.primary_prop_id.clone());
        m.insert(
            "Cost".to_owned(),
            schema.property_named("Amount").unwrap().id.clone(),
        );
        m
    };
    let append = |csv: &str| {
        e.store
            .db_import_table(
                "more.csv",
                csv.as_bytes(),
                TableTarget::Existing {
                    database_id: base.database_id.clone(),
                    mapping: mapping(),
                    match_by: None,
                },
                None,
                &NoProgress,
            )
            .unwrap()
    };

    let one = append("Item,Cost\nTV,a lot\nRadio,30\n");
    assert_eq!(one.inserted, 2);
    assert_eq!(
        one.warnings,
        vec!["1 value couldn’t be converted and was left empty.".to_owned()]
    );

    let two = append("Item,Cost\nLamp,cheap\nDesk,free\n");
    assert_eq!(two.inserted, 2);
    assert_eq!(
        two.warnings,
        vec!["2 values couldn’t be converted and were left empty.".to_owned()]
    );
}
