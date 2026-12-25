//! xlsx/csv round trips.
#![cfg(feature = "io")]

use emp_sheets::host::CacheHost;
use emp_sheets::io::ImportOptions;
use emp_sheets::io::xlsx_export::export_xlsx;
use emp_sheets::io::xlsx_import::import_xlsx;
use emp_sheets::{Rect, StylePatch, Value, Workbook};
use std::sync::Arc;

fn sample() -> Workbook {
    let mut w = Workbook::empty(Arc::new(CacheHost::new()));
    let s = w.add_sheet(Some("Inputs"), None).unwrap_or(0);
    let d = w.add_sheet(Some("Data Sheet"), None).unwrap_or(0);
    let set = |w: &mut Workbook, sh: u16, r: u32, c: u32, t: &str| {
        if let Err(e) = w.set_input(sh, r, c, t) {
            panic!("{t}: {e}");
        }
    };
    set(&mut w, s, 0, 0, "Rate");
    set(&mut w, s, 0, 1, "0.05");
    set(&mut w, s, 1, 0, "Total");
    set(&mut w, s, 1, 1, "=SUM('Data Sheet'!A1:A3)*(1+Rate)");
    set(
        &mut w,
        s,
        2,
        1,
        "=XLOOKUP(\"b\",'Data Sheet'!B1:B3,'Data Sheet'!A1:A3)",
    );
    set(&mut w, s, 3, 1, "=SEQUENCE(3)");
    set(&mut w, s, 4, 3, "TRUE");
    set(&mut w, s, 5, 3, "#N/A");
    set(&mut w, s, 6, 3, "'=not a formula");
    for (i, (n, t)) in [(1, "a"), (2, "b"), (3, "c")].iter().enumerate() {
        set(&mut w, d, i as u32, 0, &n.to_string());
        set(&mut w, d, i as u32, 1, t);
    }
    w.set_named_range("Rate", Some("Inputs!$B$1"))
        .unwrap_or_default();
    let p: StylePatch =
        serde_json::from_str(r##"{"numFmt":"0.00%","font":{"b":true},"fill":"#FFEE00"}"##)
            .unwrap_or_default();
    w.set_style(s, &[Rect::cell(0, 1)], &p).unwrap_or_default();
    w.merge(s, Rect::new(8, 0, 8, 2), true).unwrap_or_default();
    w.freeze(s, 1, 1).unwrap_or_default();
    w.resize(s, emp_sheets::Axis::Cols, &[0], Some(120.0))
        .unwrap_or_default();
    w.update_sheet(d, None, None, Some(true))
        .unwrap_or_default();
    w
}

#[test]
fn xlsx_roundtrip() {
    let w = sample();
    let s = w.sheets()[0].id;
    assert!(
        (match w.value(s, 1, 1) {
            Value::Number(n) => n,
            _ => 0.0,
        } - 6.3)
            .abs()
            < 1e-12
    );
    let bytes = match export_xlsx(&w) {
        Ok(b) => b,
        Err(e) => panic!("export: {e}"),
    };
    assert!(bytes.starts_with(b"PK"));
    let res = match import_xlsx(
        &bytes,
        Arc::new(CacheHost::new()),
        &ImportOptions::default(),
    ) {
        Ok(r) => r,
        Err(e) => panic!("import: {e}"),
    };
    let w2 = res.workbook;
    assert_eq!(w2.sheets().len(), 2, "{:?}", res.warnings);
    let s2 = w2.sheets()[0].id;
    let d2 = w2.sheets()[1].id;
    assert_eq!(w2.sheets()[1].name, "Data Sheet");
    assert!(w2.sheets()[1].hidden);
    assert_eq!(
        w2.cell_info(s2, 1, 1).input,
        "=SUM('Data Sheet'!A1:A3)*(1+Rate)"
    );
    assert!(
        (match w2.value(s2, 1, 1) {
            Value::Number(n) => n,
            _ => 0.0,
        } - 6.3)
            .abs()
            < 1e-12
    );
    assert_eq!(w2.value(s2, 2, 1), Value::Number(2.0));
    assert_eq!(
        w2.cell_info(s2, 2, 1).input,
        "=XLOOKUP(\"b\",'Data Sheet'!B1:B3,'Data Sheet'!A1:A3)"
    );
    assert_eq!(
        w2.value(s2, 5, 1),
        Value::Number(3.0),
        "spill children re-adopted: {:?}",
        res.warnings
    );
    assert_eq!(w2.cell_info(s2, 5, 1).spill_of.as_deref(), Some("B4"));
    assert_eq!(w2.value(s2, 4, 3), Value::Bool(true));
    assert_eq!(w2.value(s2, 5, 3).display(), "#N/A");
    assert_eq!(w2.value(s2, 6, 3), Value::text("=not a formula"));
    assert_eq!(w2.display(s2, 0, 1), "5.00%");
    let st = w2.styles().get(w2.cell_info(s2, 0, 1).style_id).clone();
    assert_eq!(st.font.and_then(|f| f.b), Some(true));
    assert_eq!(st.fill.as_deref(), Some("#FFEE00"));
    let sheet = &w2.sheets()[0];
    assert_eq!(sheet.merges, vec![Rect::new(8, 0, 8, 2)]);
    assert_eq!((sheet.frozen_rows, sheet.frozen_cols), (1, 1));
    assert!(
        sheet
            .col_widths
            .get(&0)
            .is_some_and(|w| (*w - 120.0).abs() <= 2.0),
        "{:?}",
        sheet.col_widths
    );
    assert_eq!(
        w2.named_ranges(),
        vec![("Rate".to_string(), "Inputs!$B$1".to_string())]
    );
    assert_eq!(w2.value(d2, 1, 1), Value::text("b"));
}

#[test]
fn rejects_garbage_and_bombs() {
    assert!(
        import_xlsx(
            b"not a zip",
            Arc::new(CacheHost::new()),
            &ImportOptions::default()
        )
        .is_err()
    );
    // A highly compressible entry above the ratio limit.
    let mut buf = std::io::Cursor::new(Vec::new());
    {
        let mut z = zip::ZipWriter::new(&mut buf);
        let opts = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        if z.start_file("xl/workbook.xml", opts).is_ok() {
            let zeros = vec![b' '; 8 * 1024 * 1024];
            let _ = std::io::Write::write_all(&mut z, &zeros);
        }
        let _ = z.finish();
    }
    let r = import_xlsx(
        buf.get_ref(),
        Arc::new(CacheHost::new()),
        &ImportOptions::default(),
    );
    assert!(
        matches!(r, Err(emp_sheets::SheetError::TooLarge(_))),
        "{r:?}"
    );
    let small = ImportOptions {
        max_cells: 3,
        ..Default::default()
    };
    let bytes = export_xlsx(&sample()).unwrap_or_default();
    assert!(import_xlsx(&bytes, Arc::new(CacheHost::new()), &small).is_err());
}

/// Reported by a demanding reader: an ordinary Excel file with a table lost its totals (`=SUM(Sales[Amount])` came in as
/// `#REF!`, and the formula was gone).
#[test]
fn formulas_over_excel_tables_keep_calculating() {
    use rust_xlsxwriter::{Formula, Table, TableColumn, TableFunction};
    let mut book = rust_xlsxwriter::Workbook::new();
    let data = book.add_worksheet().set_name("Data").expect("name");
    let rows = [("Tea", 2.0, 3.5), ("Milk", 4.0, 1.25), ("Rice", 1.0, 6.0)];
    for (i, (item, qty, price)) in rows.iter().enumerate() {
        let r = i as u32 + 1;
        data.write(r, 0, *item).expect("cell");
        data.write(r, 1, *qty).expect("cell");
        data.write(r, 2, *price).expect("cell");
    }
    let table = Table::new()
        .set_name("Sales")
        .set_total_row(true)
        .set_columns(&[
            TableColumn::new()
                .set_header("Item")
                .set_total_label("Total"),
            TableColumn::new()
                .set_header("Qty")
                .set_total_function(TableFunction::Sum),
            TableColumn::new().set_header("Unit price"),
            TableColumn::new()
                .set_header("Amount")
                .set_formula("=[@Qty]*[@[Unit price]]")
                .set_total_function(TableFunction::Sum),
        ]);
    data.add_table(0, 0, 4, 3, &table).expect("table");
    let sums = book.add_worksheet().set_name("Sums").expect("name");
    for (r, f, saved) in [
        (0, "=SUM(Sales[Amount])", "18"),
        (
            1,
            "=SUMIFS(Sales[Amount],Sales[Item],\"Tea\",Sales[Qty],\">1\")",
            "7",
        ),
        (2, "=SUM(Sales[[Qty]:[Unit price]])", "17.75"),
        (3, "=Sales[[#Totals],[Amount]]", "18"),
        (4, "=ROWS(Sales)", "3"),
        (5, "='[Prices 2026.xlsx]List'!$A$1*2", "84"),
    ] {
        sums.write(r, 0, Formula::new(f).set_result(saved))
            .expect("formula");
    }
    let bytes = book.save_to_buffer().expect("xlsx");

    let got = import_xlsx(
        &bytes,
        Arc::new(CacheHost::new()),
        &ImportOptions::default(),
    )
    .expect("import");
    let mut w = got.workbook;
    let (d, s) = (
        w.sheet_by_name("Data").expect("Data").id,
        w.sheet_by_name("Sums").expect("Sums").id,
    );
    let shown = |w: &Workbook| (0..6).map(|r| w.display(s, r, 0)).collect::<Vec<_>>();
    assert_eq!(shown(&w), ["18", "7", "17.75", "18", "3", "84"]);
    assert_eq!(w.cell_info(s, 0, 0).input, "=SUM(Data!$D$2:$D$4)");
    assert_eq!(w.cell_info(d, 1, 3).input, "=$B2*$C2");
    // They are live: another price changes the row, the total row and the sums.
    w.set_input(d, 1, 2, "10").expect("edit");
    assert_eq!(w.display(d, 1, 3), "20");
    assert_eq!(w.display(d, 4, 3), "31");
    assert_eq!(shown(&w)[..2], ["31", "20"]);
    // Only the formula over another file is named, and it keeps its last value.
    assert_eq!(got.warnings.len(), 1, "{:?}", got.warnings);
    assert!(
        got.warnings[0].contains("another file"),
        "{:?}",
        got.warnings
    );
    // The table's filter keys come along, over its rows and not its totals.
    assert_eq!(w.filter(d).map(|f| f.rect), Some(Rect::new(0, 0, 3, 3)));
}

/// Reported by a demanding reader: our own rules did not survive our own export, and Excel's were dropped without a word.
#[test]
fn color_rules_survive_excel_both_ways() {
    use emp_sheets::workbook::sheet::CondFormatRule;
    let mut w = Workbook::empty(Arc::new(CacheHost::new()));
    let s = w.add_sheet(Some("Plan"), None).unwrap_or(0);
    for (r, v) in [120, 80, 95, 300].iter().enumerate() {
        w.set_input(s, r as u32, 0, &v.to_string()).expect("cell");
        w.set_input(s, r as u32, 1, if r == 2 { "late again" } else { "fine" })
            .expect("cell");
    }
    let rule = |kind: &str, rect: Rect| CondFormatRule {
        id: None,
        rect,
        kind: kind.into(),
        op: None,
        values: None,
        formula: None,
        style_id: None,
        colors: None,
    };
    let red = Some(vec!["#FDE2E1".to_string(), "#C9302C".to_string()]);
    let a = Rect::new(0, 0, 3, 0);
    let b = Rect::new(0, 1, 3, 1);
    let mut rules = Vec::new();
    for (op, values) in [
        ("gt", vec!["100"]),
        ("lt", vec!["90"]),
        ("eq", vec!["95"]),
        ("between", vec!["80", "120"]),
    ] {
        rules.push(CondFormatRule {
            op: Some(op.into()),
            values: Some(values.into_iter().map(String::from).collect()),
            colors: red.clone(),
            ..rule("cell", a)
        });
    }
    rules.push(CondFormatRule {
        op: Some("text_contains".into()),
        values: Some(vec!["late".into()]),
        colors: red.clone(),
        ..rule("cell", b)
    });
    rules.push(CondFormatRule {
        formula: Some("=$A1>AVERAGE($A$1:$A$4)".into()),
        colors: red,
        ..rule("formula", b)
    });
    rules.push(CondFormatRule {
        colors: Some(vec!["#5D95C4".into()]),
        ..rule("data_bar", a)
    });
    rules.push(CondFormatRule {
        colors: Some(vec!["#F8696B".into(), "#FFEB84".into(), "#63BE7B".into()]),
        ..rule("color_scale", a)
    });
    rules.push(CondFormatRule {
        colors: Some(vec!["#FFFFFF".into(), "#63BE7B".into()]),
        ..rule("color_scale", a)
    });
    w.set_cond_formats(s, rules).expect("rules");
    let bytes = export_xlsx(&w).expect("export");
    let got = import_xlsx(
        &bytes,
        Arc::new(CacheHost::new()),
        &ImportOptions::default(),
    )
    .expect("import");
    assert!(got.warnings.is_empty(), "{:?}", got.warnings);
    let back = got.workbook;
    let shape = |w: &Workbook| {
        w.sheet_by_name("Plan")
            .expect("Plan")
            .cond_formats
            .iter()
            .map(|r| {
                let look = r
                    .style_id
                    .map(|i| w.styles().get(i))
                    .map(|s| (s.fill.clone(), s.font.clone()));
                let values = r.values.clone().filter(|_| r.kind == "cell");
                let colors = r.colors.clone().filter(|_| r.kind.contains('_'));
                (
                    r.kind.clone(),
                    r.op.clone(),
                    values,
                    r.formula.clone(),
                    r.rect,
                    look,
                    colors,
                )
            })
            .collect::<Vec<_>>()
    };
    assert_eq!(shape(&back), shape(&w));
}

/// What the app has no place for is said, never dropped without a word; the rules it can show in its own way are kept.
#[test]
fn an_excel_sheet_says_what_it_left_behind() {
    use rust_xlsxwriter::{
        ConditionalFormatAverage, ConditionalFormatCell, ConditionalFormatCellRule,
        ConditionalFormatDuplicate, ConditionalFormatIconSet, ConditionalFormatIconType,
        DataValidation, Format, Note,
    };
    let mut book = rust_xlsxwriter::Workbook::new();
    let sheet = book.add_worksheet().set_name("Status").expect("name");
    for (r, n) in [5.0, 7.0, 7.0, 1.0].iter().enumerate() {
        sheet.write(r as u32, 0, *n).expect("cell");
    }
    let bold = Format::new().set_bold();
    let not7 = ConditionalFormatCell::new()
        .set_rule(ConditionalFormatCellRule::NotEqualTo(7))
        .set_format(&bold);
    sheet
        .add_conditional_format(0, 0, 3, 0, &not7)
        .expect("rule");
    sheet
        .add_conditional_format(
            0,
            0,
            3,
            0,
            &ConditionalFormatDuplicate::new().set_format(&bold),
        )
        .expect("rule");
    sheet
        .add_conditional_format(
            0,
            0,
            3,
            0,
            &ConditionalFormatAverage::new().set_format(&bold),
        )
        .expect("rule");
    let icons =
        ConditionalFormatIconSet::new().set_icon_type(ConditionalFormatIconType::ThreeArrows);
    sheet
        .add_conditional_format(0, 0, 3, 0, &icons)
        .expect("rule");
    let list = DataValidation::new()
        .allow_list_strings(&["Open", "Done"])
        .expect("list");
    sheet.add_data_validation(0, 1, 3, 1, &list).expect("list");
    sheet
        .insert_note(0, 0, &Note::new("Ask Sam"))
        .expect("note");
    sheet.write_url(5, 0, "https://example.com").expect("link");
    let bytes = book.save_to_buffer().expect("xlsx");
    let got = import_xlsx(
        &bytes,
        Arc::new(CacheHost::new()),
        &ImportOptions::default(),
    )
    .expect("import");
    let w = got.workbook;
    let s = w.sheet_by_name("Status").expect("Status");
    let formulas: Vec<_> = s
        .cond_formats
        .iter()
        .filter_map(|r| r.formula.clone())
        .collect();
    assert_eq!(
        formulas,
        [
            "=AND(NOT(ISBLANK(A1)),A1<>(7))",
            "=AND(NOT(ISBLANK(A1)),COUNTIF($A$1:$A$4,A1)>1)",
            "=AND(ISNUMBER(A1),A1>AVERAGE($A$1:$A$4))",
        ]
    );
    let marked = |i: usize| {
        let hits = w.range_data(s.id, &Rect::new(0, 0, 3, 0)).cf;
        let id = s.cond_formats[i].style_id;
        hits.iter().filter(|h| Some(h.style_id) == id).count()
    };
    assert!(marked(0) > 0);
    // The dropdown list and the link come along; the rest is said.
    assert!(s.list_at(2, 1).is_some_and(|l| l.strict));
    assert_eq!(
        w.cell_info(s.id, 5, 0).input,
        "=HYPERLINK(\"https://example.com\",\"https://example.com\")"
    );
    assert_eq!(got.warnings, ["Status: left out 1 note and 1 color rule."]);
}

/// A table keeps its lines: borders came back from Excel without any.
#[test]
fn borders_survive_excel_both_ways() {
    use emp_sheets::workbook::style::{BorderEdge, BorderStyle, Borders};
    let mut w = Workbook::empty(Arc::new(CacheHost::new()));
    let s = w.add_sheet(Some("Lines"), None).unwrap_or(0);
    w.set_input(s, 0, 0, "Total").expect("cell");
    let edge = |style, color: &str| {
        Some(BorderEdge {
            style,
            color: color.into(),
        })
    };
    let borders = Borders {
        t: edge(BorderStyle::Medium, "#71717A"),
        b: edge(BorderStyle::Thin, "#C9302C"),
        l: edge(BorderStyle::Dashed, "#000000"),
        r: None,
    };
    let patch = StylePatch {
        border: Some(Some(borders.clone())),
        ..StylePatch::default()
    };
    w.set_style(s, &[Rect::cell(0, 0)], &patch).expect("style");
    let bytes = export_xlsx(&w).expect("export");
    let got = import_xlsx(
        &bytes,
        Arc::new(CacheHost::new()),
        &ImportOptions::default(),
    )
    .expect("import")
    .workbook;
    let id = got.cell_info(0, 0, 0).style_id;
    assert_eq!(got.styles().get(id).border, Some(borders));
}
