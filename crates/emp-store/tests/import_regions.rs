//! Table imports from people outside the US: numbers with a decimal comma, amounts with a currency sign, dates in the
//! file's own day/month order, and columns whose options the file brings along. A value is stored as the file means it or
//! left empty and counted; it is never stored as a different number, currency or day.

mod common;

use common::{Env, env};
use emp_store::NoProgress;
use emp_store::import::table::TableTarget;
use emp_store::query::cells;
use emp_store::query::config::HasConfig;
use emp_store::query::model::*;
use serde_json::{Value, json};

fn settings(e: &Env, patch: Value) {
    e.store.settings_set_vault(&patch).unwrap();
}

fn import(e: &Env, csv: &str) -> (DbSchema, Vec<RowDto>, Vec<String>) {
    let target = TableTarget::New {
        workspace_id: e.workspace(),
        parent_id: None,
        title: "Import".into(),
    };
    import_into(e, "import.csv", csv, target)
}

fn import_into(
    e: &Env,
    name: &str,
    csv: &str,
    target: TableTarget,
) -> (DbSchema, Vec<RowDto>, Vec<String>) {
    let r = e
        .store
        .db_import_table(name, csv.as_bytes(), target, None, &NoProgress)
        .unwrap();
    let schema = e.store.db_get_schema(&r.database_id).unwrap();
    (schema, rows(e, &r.database_id), r.warnings)
}

fn rows(e: &Env, db: &str) -> Vec<RowDto> {
    let QueryResponse::Rows(page) = e.store.db_query(QueryRequest::new(db, None, 500)).unwrap()
    else {
        panic!("unexpected notModified");
    };
    page.rows
}

/// The column's values as `kind value` texts, `-` for an empty cell.
fn column(schema: &DbSchema, rows: &[RowDto], name: &str) -> Vec<String> {
    let p = schema.property_named(name).unwrap();
    rows.iter()
        .map(|r| match r.values.get(&p.id) {
            Some(CellValue::Number { v: Some(n) }) => format!("{n}"),
            Some(CellValue::Money { v: Some(v), cur }) => format!("{v} {cur}"),
            Some(CellValue::Date { v: Some(d) }) => d.start.clone(),
            Some(v) if !cells::is_empty(Some(v)) => cells::display(v, p),
            _ => "-".into(),
        })
        .collect()
}

fn kind(schema: &DbSchema, name: &str) -> PropType {
    schema.property_named(name).unwrap().kind
}

#[test]
fn decimal_commas_are_read_as_decimals() {
    let e = env(false);
    settings(&e, json!({ "locale": "de-DE", "baseCurrency": "EUR" }));
    let (s, r, w) = import(
        &e,
        "Artikel;Menge;Betrag;Rabatt\nA;1.200,50;1.200,50 €;12,5 %\nB;80,00;80,00 €;5 %\nC;60,25;-60,25 €;0,5 %\n",
    );
    assert_eq!(kind(&s, "Menge"), PropType::Number);
    assert_eq!(column(&s, &r, "Menge"), ["1200.5", "80", "60.25"]);
    assert_eq!(kind(&s, "Betrag"), PropType::Money);
    assert_eq!(
        column(&s, &r, "Betrag"),
        ["1200.50 EUR", "80.00 EUR", "-60.25 EUR"]
    );
    assert_eq!(column(&s, &r, "Rabatt"), ["0.125", "0.05", "0.005"]);
    assert_eq!(w, Vec::<String>::new());
}

#[test]
fn other_regions_group_their_own_way() {
    let e = env(false);
    settings(&e, json!({ "locale": "fr-FR", "baseCurrency": "EUR" }));
    let (s, r, w) = import(
        &e,
        "Nom;Prix\nA;\"1 200,50 €\"\nB;\"12\u{202f}000,00 €\"\nC;\"0,99 €\"\n",
    );
    assert_eq!(
        column(&s, &r, "Prix"),
        ["1200.50 EUR", "12000.00 EUR", "0.99 EUR"]
    );
    assert!(w.is_empty());

    settings(&e, json!({ "locale": "pt-BR", "baseCurrency": "BRL" }));
    let (s, r, _) = import(&e, "Nome;Valor\nA;R$ 1.200,50\nB;R$ 80,00\nC;-R$ 5,00\n");
    assert_eq!(
        column(&s, &r, "Valor"),
        ["1200.50 BRL", "80.00 BRL", "-5.00 BRL"]
    );

    settings(&e, json!({ "locale": "en-IN", "baseCurrency": "INR" }));
    let (s, r, _) = import(
        &e,
        "Name,Price,Units\nA,\"₹1,20,000.50\",\"12,34,567\"\nB,₹80,\"1,200\"\n",
    );
    assert_eq!(column(&s, &r, "Price"), ["120000.50 INR", "80 INR"]);
    assert_eq!(column(&s, &r, "Units"), ["1234567", "1200"]);

    settings(&e, json!({ "locale": "de-CH", "baseCurrency": "CHF" }));
    let (s, r, _) = import(&e, "Name;Preis\nA;CHF 1'200.50\nB;CHF 80.00\n");
    assert_eq!(column(&s, &r, "Preis"), ["1200.50 CHF", "80.00 CHF"]);
}

/// "1.234" and "1,234" say nothing by themselves: the other values of the column decide, else the region does.
#[test]
fn the_column_then_the_region_settle_ambiguous_numbers() {
    let e = env(false);
    let de = "N;V\nA;1.234\nB;5.678\n";
    let en = "N;V\nA;1,234\nB;5,678\n";
    settings(&e, json!({ "locale": "de-DE" }));
    let (s, r, _) = import(&e, de);
    assert_eq!(column(&s, &r, "V"), ["1234", "5678"]);
    let (s, r, _) = import(&e, en);
    assert_eq!(column(&s, &r, "V"), ["1.234", "5.678"]);
    settings(&e, json!({ "locale": "en-US" }));
    let (s, r, _) = import(&e, de);
    assert_eq!(column(&s, &r, "V"), ["1.234", "5.678"]);
    let (s, r, _) = import(&e, en);
    assert_eq!(column(&s, &r, "V"), ["1234", "5678"]);
    // The column's own evidence beats the region: an American file on a German computer, and the other way round.
    let (s, r, _) = import(&e, "N;V\nA;1.234\nB;5,5\n");
    assert_eq!(column(&s, &r, "V"), ["1234", "5.5"]);
    settings(&e, json!({ "locale": "de-DE" }));
    let (s, r, _) = import(&e, "N;V\nA;1,234\nB;5.5\n");
    assert_eq!(column(&s, &r, "V"), ["1234", "5.5"]);
}

/// Text that only looks like a number once its separators are dropped stays as it was written.
#[test]
fn codes_and_lists_are_not_numbers() {
    let e = env(false);
    let (s, r, _) = import(
        &e,
        "N,Zip,List,Card\nA,02134,\"1,2,3\",4111111111111111\nB,90210,\"4,5\",5500000000000004\n",
    );
    assert_eq!(column(&s, &r, "Zip"), ["02134", "90210"]);
    assert_eq!(column(&s, &r, "List"), ["1,2,3", "4,5"]);
    assert_eq!(
        column(&s, &r, "Card"),
        ["4111111111111111", "5500000000000004"]
    );
}

#[test]
fn amounts_keep_their_currency() {
    let e = env(false);
    settings(&e, json!({ "baseCurrency": "EUR" }));
    let (s, r, w) = import(
        &e,
        "N,Euro,Pound,Dollar,Yen,Code\nA,\"€1,200.50\",£12.50,$3,¥500,USD 5\nB,€80.00,£1,$4.50,¥20,6 USD\n",
    );
    assert_eq!(column(&s, &r, "Euro"), ["1200.50 EUR", "80.00 EUR"]);
    assert_eq!(column(&s, &r, "Pound"), ["12.50 GBP", "1 GBP"]);
    assert_eq!(column(&s, &r, "Dollar"), ["3 USD", "4.50 USD"]);
    assert_eq!(column(&s, &r, "Yen"), ["500 JPY", "20 JPY"]);
    assert_eq!(column(&s, &r, "Code"), ["5 USD", "6 USD"]);
    assert_eq!(s.property_named("Pound").unwrap().config["currency"], "GBP");
    assert!(w.is_empty());
    // "$" is the workspace's own dollar where it has one, and ¥ is yuan in a yuan workspace.
    settings(&e, json!({ "baseCurrency": "CAD" }));
    let (s, r, _) = import(&e, "N,P\nA,$5\nB,$6\n");
    assert_eq!(column(&s, &r, "P"), ["5 CAD", "6 CAD"]);
    settings(&e, json!({ "baseCurrency": "CNY" }));
    let (s, r, _) = import(&e, "N,P\nA,¥5\nB,¥6\n");
    assert_eq!(column(&s, &r, "P"), ["5 CNY", "6 CNY"]);
}

/// A column with several currencies keeps each row's own.
#[test]
fn mixed_currencies_stay_apart() {
    let e = env(false);
    let (s, r, w) = import(&e, "N,P\nA,€5\nB,£6\nC,€7\nD,8\n");
    assert_eq!(column(&s, &r, "P"), ["5 EUR", "6 GBP", "7 EUR", "8 EUR"]);
    assert_eq!(
        s.property_named("P").unwrap().config["perRowCurrency"],
        true
    );
    assert!(w.is_empty());
}

/// Euros imported into a dollar column are not dollars: a person's own column starts to keep each row's currency.
#[test]
fn an_existing_money_column_never_relabels_an_amount() {
    let e = env(false);
    let db = e
        .store
        .db_create(
            DbCreate::new(&e.workspace(), None, "Bills").with_properties(vec![
                PropertySpec::new("Name", PropType::Title),
                PropertySpec::new("Cost", PropType::Money).with_config(json!({"currency": "USD"})),
            ]),
        )
        .unwrap();
    let cost = db.schema.property_named("Cost").unwrap().id.clone();
    let title = db.schema.database.primary_prop_id.clone();
    let target = TableTarget::Existing {
        database_id: db.page.id.clone(),
        mapping: [("Name".to_owned(), title), ("Cost".to_owned(), cost)].into(),
        match_by: None,
    };
    let (s, r, w) = import_into(&e, "b.csv", "Name,Cost\nA,€5\nB,$6\nC,7\n", target);
    assert_eq!(column(&s, &r, "Cost"), ["5 EUR", "6 USD", "7 USD"]);
    assert!(w.is_empty(), "{w:?}");
}

#[test]
fn existing_choice_columns_gain_the_files_options() {
    let e = env(false);
    let db = e
        .store
        .db_create(
            DbCreate::new(&e.workspace(), None, "Books").with_properties(vec![
                PropertySpec::new("Name", PropType::Title),
                PropertySpec::new("Tags", PropType::MultiSelect),
                PropertySpec::new("Kind", PropType::Select)
                    .with_config(json!({"options": [{"name": "Novel", "color": "gray"}]})),
                PropertySpec::new("State", PropType::Status),
            ]),
        )
        .unwrap();
    let id = |n: &str| db.schema.property_named(n).unwrap().id.clone();
    let before = db.schema.property_named("State").unwrap().select_options();
    let target = TableTarget::Existing {
        database_id: db.page.id.clone(),
        mapping: ["Name", "Tags", "Kind", "State"]
            .map(|n| (n.to_owned(), id(n)))
            .into(),
        match_by: None,
    };
    let (s, r, w) = import_into(
        &e,
        "books.csv",
        "Name,Tags,Kind,State\nA,\"classic, Sea\",novel,Lent out\nB,Classic,Essay,Lent out\nC,sea,,\n",
        target,
    );
    assert_eq!(column(&s, &r, "Tags"), ["classic, Sea", "classic", "Sea"]);
    assert_eq!(column(&s, &r, "Kind"), ["Novel", "Essay", "-"]);
    assert_eq!(column(&s, &r, "State")[..2], ["Lent out", "Lent out"]);
    assert_eq!(w, Vec::<String>::new());
    let names: Vec<String> = s
        .property_named("Kind")
        .unwrap()
        .select_options()
        .into_iter()
        .map(|o| o.name)
        .collect();
    assert_eq!(names, ["Novel", "Essay"]);
    let state = s.property_named("State").unwrap().select_options();
    assert_eq!(state.len(), before.len() + 1);
    assert_eq!(state.last().unwrap().group, Some(StatusGroup::Todo));
}

/// 25/12 can only be a day first: so is every other date of the column, whatever the date setting says.
#[test]
fn a_columns_dates_share_one_day_order() {
    let e = env(false);
    settings(&e, json!({ "locale": "en-US", "dateFormat": "mdy" }));
    let (s, r, _) = import(&e, "N,D\nA,25/12/2026\nB,03/12/2026\n");
    assert_eq!(column(&s, &r, "D"), ["2026-12-25", "2026-12-03"]);
    settings(&e, json!({ "locale": "en-GB", "dateFormat": "dmy" }));
    let (s, r, _) = import(&e, "N,D\nA,12/25/2026\nB,12/03/2026\n");
    assert_eq!(column(&s, &r, "D"), ["2026-12-25", "2026-12-03"]);
    // Nothing decides: the setting does, times included.
    let (s, r, _) = import(
        &e,
        "N,D,T\nA,03/12/2026,03/12/2026 14:30\nB,04/12/2026,04/12/2026 09:00\n",
    );
    assert_eq!(column(&s, &r, "D"), ["2026-12-03", "2026-12-04"]);
    assert_eq!(
        column(&s, &r, "T"),
        ["2026-12-03T14:30:00Z", "2026-12-04T09:00:00Z"]
    );
}

/// A time without a zone is the time on the person's clock.
#[test]
fn times_are_read_in_the_workspace_time_zone() {
    let e = env(false);
    settings(&e, json!({ "timezone": "America/New_York" }));
    let (s, r, _) = import(
        &e,
        "N,When\nWinter,2026-12-01 09:30\nSummer,2026-07-01 21:00\nExact,2026-12-01T09:30:00Z\n",
    );
    assert_eq!(kind(&s, "When"), PropType::Date);
    assert_eq!(
        column(&s, &r, "When"),
        [
            "2026-12-01T14:30:00Z",
            "2026-07-02T01:00:00Z",
            "2026-12-01T09:30:00+00:00"
        ]
    );
}

/// Changing a text column to Number or Money reads it the way an import does.
#[test]
fn text_columns_convert_with_their_own_marks_and_currency() {
    let e = env(false);
    settings(&e, json!({ "locale": "de-DE", "baseCurrency": "EUR" }));
    let make = |values: &[&str]| {
        let db = e
            .store
            .db_create(
                DbCreate::new(&e.workspace(), None, "T").with_properties(vec![
                    PropertySpec::new("Name", PropType::Title),
                    PropertySpec::new("P", PropType::Text),
                ]),
            )
            .unwrap();
        let p = db.schema.property_named("P").unwrap().id.clone();
        for v in values {
            e.store
                .db_row_create(RowCreate::new(&db.page.id).with(&p, CellValue::text(v)))
                .unwrap();
        }
        (db.page.id, p)
    };
    let after = |db: &str| {
        let s = e.store.db_get_schema(db).unwrap();
        let r = rows(&e, db);
        column(&s, &r, "P")
    };
    let (db, p) = make(&["1.200,50", "80,00", "7"]);
    e.store
        .db_property_convert(&p, PropType::Number, None, &NoProgress)
        .unwrap();
    assert_eq!(after(&db), ["1200.5", "80", "7"]);
    let (db, p) = make(&["1.200,50", "80,00", "7"]);
    e.store
        .db_property_convert(&p, PropType::Money, None, &NoProgress)
        .unwrap();
    assert_eq!(after(&db), ["1200.50 EUR", "80.00 EUR", "7 EUR"]);
    let (db, p) = make(&["£1,200.50", "£7"]);
    let got = e
        .store
        .db_property_convert(&p, PropType::Money, None, &NoProgress)
        .unwrap();
    assert_eq!(after(&db), ["1200.50 GBP", "7 GBP"]);
    assert_eq!(got.config["currency"], "GBP");
}
