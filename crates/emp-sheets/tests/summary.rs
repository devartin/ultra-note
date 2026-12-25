//! A summary of a table is ordinary formulas on a sheet of its own (`src/features/sheets/engine/summary.ts` writes them):
//! its figures against the source on a table of 100,000 rows, and an Excel file both ways.

use emp_sheets::io::ImportOptions;
use emp_sheets::io::xlsx_export::export_xlsx;
use emp_sheets::io::xlsx_import::import_xlsx;
use emp_sheets::workbook::ops::{ContentCell, SheetContent};
use emp_sheets::workbook::table::ColumnKind;
use emp_sheets::{CacheHost, PasteMode, Rect, SheetId, Value, Workbook};
use std::collections::BTreeMap;
use std::sync::Arc;
use std::time::Instant;

const CATS: [&str; 5] = ["Food", "Fun", "Gifts", "Rent", "Travel"];

/// Date, category, amount: `rows` of them, and what they add up to by category and month.
fn table(rows: u32) -> (Workbook, SheetId, BTreeMap<(String, u32), f64>) {
    let mut wb = Workbook::new();
    let s = wb.sheets()[0].id;
    let mut sums = BTreeMap::new();
    let mut tsv = String::from("Date\tCategory\tAmount\n");
    for i in 0..rows {
        let (cat, month) = (CATS[(i * 7 % 5) as usize], i % 12 + 1);
        let amount = f64::from(i * 37 % 1_000) + 0.25;
        *sums.entry((cat.to_owned(), month)).or_insert(0.0) += amount;
        tsv.push_str(&format!(
            "2026-{month:02}-{:02}\t{cat}\t{amount}\n",
            i % 28 + 1
        ));
    }
    wb.paste(s, (0, 0), None, Some(&tsv), PasteMode::All, None)
        .unwrap();
    (wb, s, sums)
}

/// What the dialog adds for "Amount by Category and Date, by month".
fn content(last: u32) -> SheetContent {
    let (d, c, v) = (
        format!("Sheet1!$A$2:$A${last}"),
        format!("Sheet1!$B$2:$B${last}"),
        format!("Sheet1!$C$2:$C${last}"),
    );
    let month = |at: &str| format!("{d},\">=\"&{at},{d},\"<\"&EDATE({at},1)");
    let cell = |row, col, input: String| ContentCell {
        row,
        col,
        input,
        style: None,
    };
    SheetContent {
        cells: vec![
            cell(4, 1, format!("=SUM({v})")),
            cell(5, 0, format!("=SORT(UNIQUE(FILTER({c},{c}<>\"\",\"\")))")),
            cell(5, 1, format!("=SUMIFS({v},{c},A6#)")),
            cell(
                3,
                2,
                format!(
                    "=TRANSPOSE(LET(d,INT(FILTER({d},ISNUMBER({d}),0)),SORT(UNIQUE(d-DAY(d)+1))))"
                ),
            ),
            cell(4, 2, format!("=SUMIFS({v},{})", month("C4#"))),
            cell(5, 2, format!("=SUMIFS({v},{c},A6#,{})", month("C4#"))),
        ],
        ..SheetContent::default()
    }
}

fn number(wb: &Workbook, s: SheetId, r: u32, c: u32) -> f64 {
    match wb.value(s, r, c) {
        Value::Number(n) => n,
        v => panic!("({r},{c}) {v:?}"),
    }
}

#[test]
fn the_figures_are_the_sources_on_100_000_rows() {
    let rows = 100_000;
    let (mut wb, s, sums) = table(rows);
    let t = wb.table_at(s, Rect::cell(50, 1)).unwrap();
    assert_eq!(t.body, Rect::new(1, 0, rows, 2));
    assert_eq!(t.room, 1_000);
    assert_eq!(
        t.columns.iter().map(|c| c.kind).collect::<Vec<_>>(),
        [ColumnKind::Date, ColumnKind::Text, ColumnKind::Number]
    );
    let start = Instant::now();
    let sm = wb
        .add_filled_sheet(Some("Summary"), Some(s), &content(rows + 1 + t.room))
        .unwrap();
    eprintln!("summary of 100,000 rows: {:?}", start.elapsed());
    let total: f64 = sums.values().sum();
    assert!((number(&wb, sm, 4, 1) - total).abs() < 1e-6);
    for (i, cat) in CATS.iter().enumerate() {
        assert_eq!(wb.display(sm, 5 + i as u32, 0), *cat);
        for m in 1..=12 {
            let want = sums.get(&((*cat).to_owned(), m)).copied().unwrap_or(0.0);
            let got = number(&wb, sm, 5 + i as u32, 1 + m);
            assert!((got - want).abs() < 1e-6, "{cat} {m}: {got} {want}");
        }
    }
    let start = Instant::now();
    wb.set_input(s, 5, 2, "1").unwrap();
    eprintln!("one edit under a summary: {:?}", start.elapsed());
    wb.undo();
    // One undo step.
    wb.undo();
    assert_eq!(wb.sheets().len(), 1);
}

#[test]
fn a_row_of_totals_and_a_title_are_not_part_of_the_table() {
    let mut wb = Workbook::new();
    let s = wb.sheets()[0].id;
    let tsv = "Spending\t\nWhat\tHow much\nRent\t5\nFood\t7\nTotal\t";
    wb.paste(s, (0, 0), None, Some(tsv), PasteMode::All, None)
        .unwrap();
    wb.set_input(s, 4, 1, "=SUM(B3:B4)").unwrap();
    let t = wb.table_at(s, Rect::cell(2, 0)).unwrap();
    assert_eq!((t.body, t.room), (Rect::new(2, 0, 3, 1), 0));
    assert_eq!(t.columns[1].name, "How much");
    // Another table two rows further down is not run into.
    wb.set_input(s, 4, 1, "").unwrap();
    wb.set_input(s, 4, 0, "").unwrap();
    wb.set_input(s, 9, 0, "Other").unwrap();
    assert_eq!(wb.table_at(s, Rect::cell(2, 0)).unwrap().room, 4);
    assert!(wb.table_at(s, Rect::cell(30, 9)).is_err());
}

#[test]
fn it_opens_in_excel_and_comes_back() {
    let (mut wb, s, _) = table(60);
    let sm = wb
        .add_filled_sheet(Some("Summary"), Some(s), &content(61))
        .unwrap();
    let bytes = export_xlsx(&wb).unwrap();
    let back = import_xlsx(
        &bytes,
        Arc::new(CacheHost::default()),
        &ImportOptions::default(),
    )
    .unwrap();
    assert!(back.warnings.is_empty(), "{:?}", back.warnings);
    let b = &back.workbook;
    let there = b.sheets()[1].id;
    for r in 3..10 {
        for c in 0..14 {
            assert_eq!(b.display(there, r, c), wb.display(sm, r, c), "({r},{c})");
        }
    }
}

/// Lists of conditions give what one formula for each of them gives, whatever the conditions are.
#[test]
fn lists_of_conditions_agree_with_one_at_a_time() {
    let mut wb = Workbook::new();
    let s = wb.sheets()[0].id;
    let tsv = "a\t1\t10\nb\t2\t20\nA\t3\tx\n\t1\t40\nab\t2\t50\na\t1\t60";
    wb.paste(s, (0, 0), None, Some(tsv), PasteMode::All, None)
        .unwrap();
    wb.set_input(s, 6, 0, "zz").unwrap();
    wb.set_input(s, 6, 2, "=1/0").unwrap();
    let texts = ["a", "a*", "<>a", "", "zz", "*"];
    let nums = ["1", ">1", "<=2"];
    for f in ["SUMIFS(C1:C7,", "AVERAGEIFS(C1:C7,", "COUNTIFS("] {
        let col = texts.map(|t| format!("\"{t}\"")).join(";");
        let row = nums.map(|t| format!("\"{t}\"")).join(",");
        let all = wb
            .eval_formula(Some(s), &format!("={f}A1:A7,{{{col}}},B1:B7,{{{row}}})"))
            .unwrap();
        let Value::Array(all) = all else {
            panic!("{all:?}")
        };
        for (r, t) in texts.iter().enumerate() {
            for (c, n) in nums.iter().enumerate() {
                let one = wb
                    .eval_formula(Some(s), &format!("={f}A1:A7,\"{t}\",B1:B7,\"{n}\")"))
                    .unwrap();
                assert_eq!(all.get(r, c), &one, "{f} {t} {n}");
            }
        }
    }
    let v = wb
        .eval_formula(Some(s), "=SUMIFS(C1:C7,A1:A7,{\"a\";\"b\"},B1:B6,1)")
        .unwrap();
    assert_eq!(v.display(), "#VALUE!");
}

/// How long a sheet of 100,000 cells takes (`cargo test --release -- --ignored --nocapture speed`).
#[test]
#[ignore = "a measurement, not a check"]
fn speed_of_100_000_cells() {
    let time = |what: &str, start: Instant| eprintln!("{what}: {:?}", start.elapsed());
    let mut wb = Workbook::new();
    let s = wb.sheets()[0].id;
    let mut tsv = String::new();
    for r in 1..=20_000 {
        tsv.push_str(&format!(
            "{r}\t{}\t=A{r}*2\t=B{r}+C{r}\t=SUM(A{r}:D{r})\n",
            r % 97
        ));
    }
    let t = Instant::now();
    wb.paste(s, (0, 0), None, Some(&tsv), PasteMode::All, None)
        .unwrap();
    time("paste 100,000 cells, 60,000 formulas", t);
    wb.set_input(s, 0, 6, "=SUM(E1:E20000)").unwrap();
    let t = Instant::now();
    for i in 0..20 {
        wb.set_input(s, i, 0, "7").unwrap();
    }
    time("20 single edits", t);
    let t = Instant::now();
    wb.insert_span(s, emp_sheets::Axis::Rows, 10, 1).unwrap();
    time("insert a row", t);
    let t = Instant::now();
    let bytes = wb.to_json().unwrap();
    time("save", t);
    let t = Instant::now();
    Workbook::from_json(&bytes, Arc::new(CacheHost::default())).unwrap();
    time("open", t);
}
