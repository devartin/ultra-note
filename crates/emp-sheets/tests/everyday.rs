//! What people do in a sheet every day, and what they expect to happen (audit of 1.0): filtered lists, sorting,
//! percent cells, dates in formulas, fills, cut and paste, totals, merges, ZIP codes, currencies.

use emp_sheets::*;
use std::sync::Arc;

fn book(rows: &[&[&str]]) -> (Workbook, SheetId) {
    let mut w = Workbook::new();
    let s = w.sheets()[0].id;
    put(&mut w, s, 0, 0, rows);
    (w, s)
}

fn put(w: &mut Workbook, s: SheetId, r0: u32, c0: u32, rows: &[&[&str]]) {
    let mut edits = Vec::new();
    for (r, row) in rows.iter().enumerate() {
        for (c, v) in row.iter().enumerate() {
            if !v.is_empty() {
                edits.push(CellEdit {
                    row: r0 + r as u32,
                    col: c0 + c as u32,
                    input: Some((*v).to_string()),
                });
            }
        }
    }
    let out = w.set_cells(s, &edits, None).expect("edit");
    assert!(out.errors.is_empty(), "{:?}", out.errors);
}

fn at(a1: &str) -> (u32, u32) {
    parse_a1(a1).expect("address")
}

fn show(w: &Workbook, s: SheetId, a1: &str) -> String {
    let (r, c) = at(a1);
    w.display(s, r, c)
}

fn input(w: &Workbook, s: SheetId, a1: &str) -> String {
    let (r, c) = at(a1);
    w.cell_info(s, r, c).input
}

fn column(w: &Workbook, s: SheetId, col: u32, rows: std::ops::Range<u32>) -> Vec<String> {
    rows.map(|r| w.display(s, r, col)).collect()
}

fn typed(w: &mut Workbook, s: SheetId, a1: &str, text: &str) -> String {
    let (r, c) = at(a1);
    w.set_input(s, r, c, text).expect("typed");
    w.display(s, r, c)
}

// ───────────────────────────────────────────────────────────── a filtered list

/// Oslo is filtered out: rows 3 and 5 (0-based 2 and 4) are hidden.
fn filtered() -> (Workbook, SheetId) {
    let (mut w, s) = book(&[
        &["Name", "City", "Amt"],
        &["a", "Rome", "1"],
        &["b", "Oslo", "2"],
        &["c", "Rome", "4"],
        &["d", "Oslo", "8"],
        &["e", "Rome", "16"],
    ]);
    let filter = AutoFilter {
        rect: Rect::new(0, 0, 5, 2),
        cols: vec![FilterColumn {
            col: 1,
            hidden: vec!["Oslo".into()],
        }],
    };
    w.set_filter(s, Some(filter)).expect("filter");
    assert_eq!(w.filter_hidden_rows(s), vec![(2, 2), (4, 4)]);
    (w, s)
}

#[test]
fn clearing_a_filtered_selection_keeps_the_hidden_rows() {
    let (mut w, s) = filtered();
    w.clear(s, &[Rect::new(1, 2, 5, 2)], ClearWhat::Contents)
        .expect("clear");
    assert_eq!(column(&w, s, 2, 1..6), ["", "2", "", "8", ""]);
    w.undo();
    assert_eq!(column(&w, s, 2, 1..6), ["1", "2", "4", "8", "16"]);
}

#[test]
fn styling_a_filtered_selection_leaves_the_hidden_rows_alone() {
    let (mut w, s) = filtered();
    let bold: StylePatch = serde_json::from_str(r#"{"font":{"b":true}}"#).expect("patch");
    w.set_style(s, &[Rect::new(1, 2, 5, 2)], &bold)
        .expect("style");
    let style = |r: u32| w.cell_info(s, r, 2).style_id;
    assert_ne!(style(1), 0);
    assert_eq!(style(2), 0, "a hidden row was restyled");
    assert_ne!(style(3), 0);
    assert_eq!(style(4), 0, "a hidden row was restyled");
}

#[test]
fn deleting_filtered_rows_keeps_the_hidden_ones_in_one_undo_step() {
    let (mut w, s) = filtered();
    // Rows 2 to 4 as the grid selects them: row 3 (b, Oslo) is hidden.
    w.delete_span(s, Axis::Rows, 1, 3).expect("delete");
    assert_eq!(column(&w, s, 0, 0..5), ["Name", "b", "d", "e", ""]);
    w.undo();
    assert_eq!(column(&w, s, 0, 0..6), ["Name", "a", "b", "c", "d", "e"]);
}

#[test]
fn copying_a_filtered_selection_takes_only_what_shows() {
    let (mut w, s) = filtered();
    let c = w.copy_range(s, Rect::new(1, 2, 5, 2)).expect("copy");
    assert_eq!(c.tsv.replace('\r', ""), "1\n4\n16");
    w.paste(s, (0, 6), Some(&c.clip), None, PasteMode::All, None)
        .expect("paste");
    assert_eq!(column(&w, s, 6, 0..5), ["1", "4", "16", "", ""]);
}

#[test]
fn a_formula_copied_from_a_filtered_list_still_points_at_its_own_row() {
    let (mut w, s) = filtered();
    put(
        &mut w,
        s,
        1,
        3,
        &[
            &["=C2*10"],
            &["=C3*10"],
            &["=C4*10"],
            &["=C5*10"],
            &["=C6*10"],
        ],
    );
    let c = w.copy_range(s, Rect::new(1, 3, 5, 3)).expect("copy");
    // One column to the right on the same rows: the first and third visible rows.
    w.paste(s, (10, 3), Some(&c.clip), None, PasteMode::All, None)
        .expect("paste");
    // D2 → D11 is 9 rows down; D4 → D12 is 8 rows down; D6 → D13 is 7 rows down.
    assert_eq!(input(&w, s, "D11"), "=C11*10");
    assert_eq!(input(&w, s, "D12"), "=C12*10");
    assert_eq!(input(&w, s, "D13"), "=C13*10");
}

#[test]
fn filling_a_filtered_list_skips_the_hidden_rows() {
    let (mut w, s) = filtered();
    w.fill(
        s,
        Rect::new(1, 2, 1, 2),
        Rect::new(1, 2, 5, 2),
        FillMode::Copy,
    )
    .expect("fill");
    assert_eq!(column(&w, s, 2, 1..6), ["1", "2", "1", "8", "1"]);
    // A series counts the rows that show.
    let (mut w, s) = filtered();
    put(&mut w, s, 1, 3, &[&["10"]]);
    put(&mut w, s, 3, 3, &[&["20"]]);
    w.fill(
        s,
        Rect::new(1, 3, 3, 3),
        Rect::new(1, 3, 5, 3),
        FillMode::Series,
    )
    .expect("fill");
    assert_eq!(column(&w, s, 3, 1..6), ["10", "", "20", "", "30"]);
}

// ───────────────────────────────────────────────────────────── sorting

const WHOLE_B: Rect = Rect {
    r0: 0,
    c0: 1,
    r1: 1_048_575,
    c1: 1,
};

fn names_and_quantities() -> (Workbook, SheetId) {
    book(&[&["Name", "Qty"], &["b", "2"], &["a", "5"], &["c", "1"]])
}

fn by(col: u32) -> [SortKey; 1] {
    [SortKey { col, desc: false }]
}

#[test]
fn sorting_by_a_column_header_keeps_every_row_together() {
    let (mut w, s) = names_and_quantities();
    w.sort_range(s, WHOLE_B, &by(1), false, false)
        .expect("sort");
    assert_eq!(column(&w, s, 1, 0..4), ["Qty", "1", "2", "5"]);
    assert_eq!(column(&w, s, 0, 0..4), ["Name", "c", "b", "a"]);
}

#[test]
fn sorting_with_part_of_a_table_selected_keeps_every_row_together() {
    let (mut w, s) = names_and_quantities();
    w.sort_range(s, Rect::new(0, 1, 3, 1), &by(1), false, false)
        .expect("sort");
    assert_eq!(column(&w, s, 1, 0..4), ["Qty", "1", "2", "5"]);
    assert_eq!(column(&w, s, 0, 0..4), ["Name", "c", "b", "a"]);
    // Only the selected rows move, and the heading above them is not touched.
    let (mut w, s) = names_and_quantities();
    w.sort_range(
        s,
        Rect::new(1, 1, 2, 1),
        &[SortKey { col: 1, desc: true }],
        false,
        false,
    )
    .expect("sort");
    assert_eq!(column(&w, s, 0, 0..4), ["Name", "a", "b", "c"]);
    assert_eq!(column(&w, s, 1, 0..4), ["Qty", "5", "2", "1"]);
}

#[test]
fn sorting_the_whole_table_keeps_plain_and_bold_headings_on_top() {
    for bold in [false, true] {
        let (mut w, s) = names_and_quantities();
        if bold {
            let p: StylePatch = serde_json::from_str(r#"{"font":{"b":true}}"#).expect("patch");
            w.set_style(s, &[Rect::new(0, 0, 0, 1)], &p).expect("bold");
        }
        w.sort_range(s, Rect::new(0, 0, 3, 1), &by(1), bold, false)
            .expect("sort");
        assert_eq!(
            column(&w, s, 1, 0..4),
            ["Qty", "1", "2", "5"],
            "bold: {bold}"
        );
        assert_eq!(
            column(&w, s, 0, 0..4),
            ["Name", "c", "b", "a"],
            "bold: {bold}"
        );
    }
}

#[test]
fn a_column_header_sort_finds_the_table_below_a_title() {
    let (mut w, s) = book(&[
        &["My list", ""],
        &["", ""],
        &["Name", "Qty"],
        &["b", "2"],
        &["a", "5"],
        &["c", "1"],
    ]);
    let whole_a = Rect {
        c0: 0,
        c1: 0,
        ..WHOLE_B
    };
    w.sort_range(s, whole_a, &by(0), false, false)
        .expect("sort");
    assert_eq!(
        column(&w, s, 0, 0..6),
        ["My list", "", "Name", "a", "b", "c"]
    );
    assert_eq!(column(&w, s, 1, 2..6), ["Qty", "5", "2", "1"]);
}

// ───────────────────────────────────────────────────────────── percent cells

#[test]
fn a_percent_cell_edits_as_a_percentage() {
    let (mut w, s) = book(&[&["6.25%", "5.5%", "7%"]]);
    assert_eq!(input(&w, s, "A1"), "6.25%");
    assert_eq!(input(&w, s, "B1"), "5.5%");
    assert_eq!(input(&w, s, "C1"), "7%");
    // F2 then Enter changes nothing.
    for a1 in ["A1", "B1", "C1"] {
        let (r, c) = at(a1);
        let before = w.value(s, r, c);
        let text = input(&w, s, a1);
        w.set_input(s, r, c, &text).expect("typed");
        assert_eq!(w.value(s, r, c), before, "{a1}");
    }
    // Copy and paste keep the exact value.
    let c = w.copy_range(s, Rect::new(0, 0, 0, 2)).expect("copy");
    w.paste(s, (4, 0), Some(&c.clip), None, PasteMode::All, None)
        .expect("paste");
    assert_eq!(w.value(s, 4, 0), Value::Number(0.0625));
    assert_eq!(show(&w, s, "B5"), show(&w, s, "B1"));
    // Pasted data is a number as it stands: 0.055 in a percent cell is 5.5%.
    w.paste(s, (0, 1), None, Some("0.055"), PasteMode::All, None)
        .expect("paste");
    assert_eq!(w.value(s, 0, 1), Value::Number(0.055));
}

#[test]
fn replacing_text_in_a_percent_cell_replaces_the_percentage() {
    let (mut w, s) = book(&[&["5%", "15"]]);
    let (n, _) = w.replace("5", "7", false, false).expect("replace");
    assert_eq!(n, 2);
    assert_eq!(show(&w, s, "A1"), "7%");
    assert_eq!(show(&w, s, "B1"), "17");
    let (n, _) = w.replace("7%", "9", false, true).expect("replace");
    assert_eq!(n, 1);
    assert_eq!(show(&w, s, "A1"), "9%");
}

// ───────────────────────────────────────────────────────────── formats that follow a formula

#[test]
fn dates_in_formulas_show_as_dates() {
    let (mut w, s) = book(&[&["1/15/2026", "2/15/2026", "7"]]);
    let jan = show(&w, s, "A1");
    assert_eq!(typed(&mut w, s, "D1", "=A1"), jan);
    assert_eq!(typed(&mut w, s, "D2", "=A1+30"), "2/14/2026");
    assert_eq!(typed(&mut w, s, "D3", "=A1-C1"), "1/8/2026");
    assert_eq!(typed(&mut w, s, "D4", "=MAX(A1:B1)"), "2/15/2026");
    assert_eq!(typed(&mut w, s, "D5", "=IF(1,A1,B1)"), jan);
    // The days between two dates are a number.
    assert_eq!(typed(&mut w, s, "D6", "=B1-A1"), "31");
    assert_eq!(typed(&mut w, s, "D7", "=(A1+7)"), "1/22/2026");
}

#[test]
fn money_and_percentages_in_formulas_keep_their_look() {
    let (mut w, s) = book(&[
        &["Rent", "$100.00", "50%", "3"],
        &["Food", "$25.00", "", "4"],
    ]);
    assert_eq!(typed(&mut w, s, "F1", "=B1*2"), "$200.00");
    assert_eq!(typed(&mut w, s, "F2", "=SUM(B1:B2)"), "$125.00");
    assert_eq!(typed(&mut w, s, "F3", "=B1*C1"), "$50.00");
    assert_eq!(typed(&mut w, s, "F4", "=B1+B2"), "$125.00");
    assert_eq!(typed(&mut w, s, "F5", "=C1/2"), "25%");
    assert_eq!(typed(&mut w, s, "F6", "=ROUND(B2,0)"), "$25.00");
    assert_eq!(
        typed(&mut w, s, "F7", "=VLOOKUP(\"Food\",A1:B2,2,FALSE)"),
        "$25.00"
    );
    // How many times the food the rent is: a plain number. So is half of three.
    assert_eq!(typed(&mut w, s, "F8", "=B1/B2"), "4");
    assert_eq!(typed(&mut w, s, "F9", "=D1*C1"), "1.5");
    // A count is never money.
    assert_eq!(typed(&mut w, s, "F10", "=COUNT(B1:B2)"), "2");
}

#[test]
fn a_formula_keeps_the_format_someone_chose() {
    let (mut w, s) = book(&[&["1/15/2026"]]);
    let p: StylePatch = serde_json::from_str(r#"{"numFmt":"0"}"#).expect("patch");
    w.set_style(s, &[Rect::new(0, 1, 0, 1)], &p).expect("style");
    assert_eq!(typed(&mut w, s, "B1", "=A1"), "46037");
}

// ───────────────────────────────────────────────────────────── filling dates

fn fill_down(rows: &[&str], n: u32) -> Vec<String> {
    let grid: Vec<&[&str]> = rows.iter().map(std::slice::from_ref).collect();
    let (mut w, s) = book(&grid);
    let last = rows.len() as u32 - 1;
    w.fill(
        s,
        Rect::new(0, 0, last, 0),
        Rect::new(0, 0, last + n, 0),
        FillMode::Series,
    )
    .expect("fill");
    (last + 1..=last + n)
        .map(|r| match w.value(s, r, 0) {
            Value::Number(v) if v > 366.0 => {
                emp_sheets::datetime::serial_to_iso(v, false).unwrap_or_default()
            }
            v => v.display(),
        })
        .collect()
}

#[test]
fn filling_monthly_dates_stays_on_the_same_day_of_the_month() {
    assert_eq!(
        fill_down(&["1/1/2026", "2/1/2026"], 4),
        ["2026-03-01", "2026-04-01", "2026-05-01", "2026-06-01"]
    );
    // Month ends stay month ends.
    assert_eq!(
        fill_down(&["1/31/2026", "2/28/2026"], 3),
        ["2026-03-31", "2026-04-30", "2026-05-31"]
    );
    // The 30th is cut short in February only.
    assert_eq!(
        fill_down(&["11/30/2026", "12/30/2026"], 3),
        ["2027-01-30", "2027-02-28", "2027-03-30"]
    );
    // Yearly.
    assert_eq!(
        fill_down(&["1/1/2026", "1/1/2027"], 3),
        ["2028-01-01", "2029-01-01", "2030-01-01"]
    );
    // Every two weeks is still 14 days.
    assert_eq!(
        fill_down(&["1/2/2026", "1/16/2026"], 3),
        ["2026-01-30", "2026-02-13", "2026-02-27"]
    );
    // One date steps by a day.
    assert_eq!(fill_down(&["1/31/2026"], 1), ["2026-02-01"]);
}

#[test]
fn quarters_go_round() {
    assert_eq!(fill_down(&["Q3"], 3), ["Q4", "Q1", "Q2"]);
    assert_eq!(fill_down(&["Quarter 4"], 2), ["Quarter 1", "Quarter 2"]);
    assert_eq!(fill_down(&["Q1", "Q2"], 3), ["Q3", "Q4", "Q1"]);
    // Anything past four isn't a quarter.
    assert_eq!(fill_down(&["Q7"], 2), ["Q8", "Q9"]);
}

// ───────────────────────────────────────────────────────────── currencies

#[test]
fn a_typed_currency_keeps_its_symbol() {
    let (mut w, s) = book(&[]);
    assert_eq!(typed(&mut w, s, "A1", "€20"), "€20.00");
    assert_eq!(typed(&mut w, s, "A2", "£5"), "£5.00");
    assert_eq!(typed(&mut w, s, "A3", "¥1,500"), "¥1,500");
    assert_eq!(typed(&mut w, s, "A4", "$1,234.50"), "$1,234.50");
    assert_eq!(typed(&mut w, s, "A5", "€1,234.5"), "€1,234.50");
    assert_eq!(typed(&mut w, s, "A6", "1,234"), "1,234");
}

// ───────────────────────────────────────────────────────────── totals

#[test]
fn a_number_added_above_a_total_is_in_the_total() {
    let (mut w, s) = book(&[&["1"], &["2"], &["3"], &["=SUM(A1:A3)"]]);
    w.insert_span(s, Axis::Rows, 3, 1).expect("insert");
    assert_eq!(typed(&mut w, s, "A4", "10"), "10");
    assert_eq!(input(&w, s, "A5"), "=SUM(A1:A4)");
    assert_eq!(show(&w, s, "A5"), "16");
    w.undo();
    assert_eq!(input(&w, s, "A5"), "=SUM(A1:A3)");
    assert_eq!(show(&w, s, "A4"), "");
    // To the right as well.
    let (mut w, s) = book(&[&["1", "2", "", "=AVERAGE(A1:B1)"]]);
    typed(&mut w, s, "C1", "6");
    assert_eq!(input(&w, s, "D1"), "=AVERAGE(A1:C1)");
}

#[test]
fn a_total_is_left_alone_when_the_number_is_not_next_to_it() {
    // A gap between the range and the number.
    let (mut w, s) = book(&[&["1"], &["2"], &[""], &[""], &["=SUM(A1:A2)"]]);
    typed(&mut w, s, "A4", "10");
    assert_eq!(input(&w, s, "A5"), "=SUM(A1:A2)");
    // Already in the range; text; a fixed range; more than one number at once.
    let (mut w, s) = book(&[&["1"], &["2"], &[""], &["=SUM(A1:A3)"]]);
    typed(&mut w, s, "A3", "10");
    assert_eq!(input(&w, s, "A4"), "=SUM(A1:A3)");
    let (mut w, s) = book(&[&["1"], &["2"], &[""], &["=SUM(A1:A2)"]]);
    typed(&mut w, s, "A3", "note");
    assert_eq!(input(&w, s, "A4"), "=SUM(A1:A2)");
    let (mut w, s) = book(&[&["1"], &["2"], &[""], &["=SUM(A$1:A$2)"]]);
    typed(&mut w, s, "A3", "10");
    assert_eq!(input(&w, s, "A4"), "=SUM(A$1:A$2)");
}

// ───────────────────────────────────────────────────────────── merging

#[test]
fn merged_cells_keep_only_the_first_value() {
    let (mut w, s) = book(&[&["10", "20", "30", "", "=SUM(A1:C1)"]]);
    w.merge(s, Rect::new(0, 0, 0, 2), true).expect("merge");
    assert_eq!(show(&w, s, "E1"), "10");
    assert_eq!(input(&w, s, "B1"), "");
    w.undo();
    assert_eq!(show(&w, s, "E1"), "60");
    assert!(w.sheet(s).expect("sheet").merges.is_empty());
}

// ───────────────────────────────────────────────────────────── ZIP codes and long numbers

#[test]
fn codes_keep_their_leading_zeros_and_all_their_digits() {
    let csv =
        b"Name,Zip,Card,Amount\nAda,02134,4111111111111111,0.5\nBob,10001,12345678901234567890,0\n";
    let out = emp_sheets::io::csv::import_csv(
        csv,
        "S",
        Arc::new(CacheHost::new()),
        &emp_sheets::io::ImportOptions::default(),
    )
    .expect("import");
    let (w, s) = (&out.workbook, out.workbook.sheets()[0].id);
    assert_eq!(column(w, s, 1, 1..3), ["02134", "10001"]);
    assert_eq!(
        column(w, s, 2, 1..3),
        ["4111111111111111", "12345678901234567890"]
    );
    assert_eq!(w.value(s, 1, 3), Value::Number(0.5));
    assert_eq!(w.value(s, 2, 3), Value::Number(0.0));
    // ZIP codes sort together: the one without a leading zero is text too.
    assert_eq!(w.value(s, 2, 1), Value::text("10001"));

    let (mut w, s) = book(&[]);
    w.paste(
        s,
        (0, 0),
        None,
        Some("02134\t0.5\t0\t0044123"),
        PasteMode::All,
        None,
    )
    .expect("paste");
    assert_eq!(show(&w, s, "A1"), "02134");
    assert_eq!(w.value(s, 0, 1), Value::Number(0.5));
    assert_eq!(w.value(s, 0, 2), Value::Number(0.0));
    assert_eq!(show(&w, s, "D1"), "0044123");
    // A person who types 007 means the number seven.
    assert_eq!(typed(&mut w, s, "A5", "007"), "7");
}

// ───────────────────────────────────────────────────────────── charts

#[test]
fn a_chart_leaves_out_a_column_of_words() {
    for rows in [2, 3] {
        let all: [&[&str]; 4] = [
            &["Category", "Group", "Planned", "Actual"],
            &["Rent", "Needs", "1500", "1500"],
            &["Food", "Needs", "450", "480"],
            &["Fun", "Wants", "150", "110"],
        ];
        let (w, s) = book(&all[..=rows]);
        let spec = w
            .suggest_chart(s, Rect::new(0, 0, rows as u32, 3))
            .expect("suggest");
        let data = w.chart_data(s, &spec).expect("data");
        let names: Vec<&str> = data.series.iter().map(|x| x.name.as_str()).collect();
        assert_eq!(names, ["Planned", "Actual"], "{rows} rows");
        assert_eq!(data.categories[0], "Rent");
        assert_eq!(data.categories.len(), rows);
    }
}

// ───────────────────────────────────────────────────────────── cut and paste

#[test]
fn a_cut_formula_moves_and_what_reads_it_follows() {
    let (mut w, s) = book(&[&["1", "2", "=A1+B1", "=C1*2"]]);
    w.set_named_range("Total", Some("Sheet1!$C$1"))
        .expect("name");
    put(&mut w, s, 1, 0, &[&["=Total+1", "=SUM(A1:C1)"]]);
    w.move_range(s, Rect::cell(0, 2), s, (4, 4)).expect("move");
    assert_eq!(input(&w, s, "E5"), "=A1+B1");
    assert_eq!(show(&w, s, "E5"), "3");
    assert_eq!(input(&w, s, "D1"), "=E5*2");
    assert_eq!(show(&w, s, "D1"), "6");
    assert_eq!(show(&w, s, "A2"), "4");
    assert_eq!(input(&w, s, "C1"), "");
    // A range that only partly moved keeps its place.
    assert_eq!(input(&w, s, "B2"), "=SUM(A1:C1)");
    // One undo brings all of it back.
    w.undo();
    assert_eq!(input(&w, s, "C1"), "=A1+B1");
    assert_eq!(input(&w, s, "D1"), "=C1*2");
    assert_eq!(input(&w, s, "E5"), "");
    assert_eq!(show(&w, s, "A2"), "4");
    w.redo();
    assert_eq!(input(&w, s, "D1"), "=E5*2");
}

#[test]
fn a_cut_moves_to_another_sheet() {
    let (mut w, s) = book(&[&["1", "2", "=A1+B1", "=C1*2"], &["10", "", "=SUM(A1:A2)"]]);
    let t = w.add_sheet(Some("Other sheet"), None).expect("sheet");
    w.move_range(s, Rect::cell(0, 2), t, (0, 0)).expect("move");
    assert_eq!(input(&w, t, "A1"), "=Sheet1!A1+Sheet1!B1");
    assert_eq!(show(&w, t, "A1"), "3");
    assert_eq!(input(&w, s, "D1"), "='Other sheet'!A1*2");
    // The cells it reads follow: those now sit on its own sheet.
    w.move_range(s, Rect::new(0, 0, 1, 0), t, (5, 1))
        .expect("move");
    assert_eq!(input(&w, t, "A1"), "=B6+Sheet1!B1");
    assert_eq!(input(&w, s, "C2"), "=SUM('Other sheet'!B6:B7)");
    assert_eq!(show(&w, s, "C2"), "11");
}

#[test]
fn a_cut_can_overlap_where_it_lands() {
    let (mut w, s) = book(&[&["1"], &["2"], &["=A1+A2"], &["keep"]]);
    w.move_range(s, Rect::new(0, 0, 2, 0), s, (1, 0))
        .expect("move");
    assert_eq!(column(&w, s, 0, 0..5), ["", "1", "2", "3", ""]);
    assert_eq!(input(&w, s, "A4"), "=A2+A3");
    w.undo();
    assert_eq!(column(&w, s, 0, 0..5), ["1", "2", "3", "keep", ""]);
}

#[test]
fn a_cut_from_a_filtered_list_leaves_the_hidden_rows() {
    let (mut w, s) = filtered();
    w.move_range(s, Rect::new(1, 2, 5, 2), s, (1, 6))
        .expect("move");
    assert_eq!(column(&w, s, 6, 1..6), ["1", "4", "16", "", ""]);
    assert_eq!(column(&w, s, 2, 1..6), ["", "2", "", "8", ""]);
}

#[test]
fn a_cut_takes_its_merge_and_chart_range_along() {
    let (mut w, s) = book(&[&["Title", ""], &["a", "1"], &["b", "2"]]);
    w.merge(s, Rect::new(0, 0, 0, 1), true).expect("merge");
    let spec: SheetChartSpec =
        serde_json::from_str(r#"{"type":"bar","range":"A2:B3"}"#).expect("spec");
    w.upsert_chart(s, "c1", spec, Rect::new(10, 0, 20, 4))
        .expect("chart");
    w.move_range(s, Rect::new(0, 0, 2, 1), s, (4, 3))
        .expect("move");
    assert_eq!(w.sheet(s).expect("sheet").merges, [Rect::new(4, 3, 4, 4)]);
    assert_eq!(w.charts(s)[0].spec.range, "D6:E7");
}

// ───────────────────────────────────────────────────────────── one block over several times its size

#[test]
fn a_copied_block_repeats_over_a_larger_selection() {
    let (mut w, s) = book(&[&["1", "2"], &["3", "4"], &["5", "6"], &["7", "8"]]);
    put(&mut w, s, 0, 2, &[&["=A1+B1", "=A1*B1"]]);
    let c = w.copy_range(s, Rect::new(0, 2, 0, 3)).expect("copy");
    let over = Rect::new(1, 2, 3, 3);
    let out = w
        .paste(s, (1, 2), Some(&c.clip), None, PasteMode::All, Some(over))
        .expect("paste");
    assert_eq!(out.area, Some(over));
    assert_eq!(column(&w, s, 2, 0..4), ["3", "7", "11", "15"]);
    assert_eq!(input(&w, s, "D4"), "=A4*B4");
    // One undo step.
    w.undo();
    assert_eq!(column(&w, s, 2, 0..4), ["3", "", "", ""]);
    // 2 × 2 over 6 × 2 fits three times; over 5 × 2 it doesn't, so it goes in once.
    let c = w.copy_range(s, Rect::new(0, 0, 1, 1)).expect("copy");
    let over = Rect::new(0, 6, 5, 7);
    w.paste(s, (0, 6), Some(&c.clip), None, PasteMode::All, Some(over))
        .expect("paste");
    assert_eq!(column(&w, s, 6, 0..7), ["1", "3", "1", "3", "1", "3", ""]);
    let over = Rect::new(0, 9, 4, 10);
    let out = w
        .paste(s, (0, 9), Some(&c.clip), None, PasteMode::All, Some(over))
        .expect("paste");
    assert_eq!(out.area, Some(Rect::new(0, 9, 1, 10)));
    assert_eq!(column(&w, s, 9, 0..5), ["1", "3", "", "", ""]);
    // Text from another app does the same.
    let over = Rect::new(0, 12, 3, 12);
    w.paste(s, (0, 12), None, Some("x"), PasteMode::All, Some(over))
        .expect("paste");
    assert_eq!(column(&w, s, 12, 0..5), ["x", "x", "x", "x", ""]);
}

// ───────────────────────────────────────────────────────────── the date setting

#[test]
fn typed_dates_follow_the_setting_and_stored_ones_stay() {
    let (mut w, s) = book(&[]);
    w.day_first = true;
    assert_eq!(typed(&mut w, s, "A1", "3/4/2026"), "3/4/2026");
    assert_eq!(input(&w, s, "A1"), "2026-04-03");
    assert_eq!(typed(&mut w, s, "A2", "26/11/2026"), "26/11/2026");
    assert_eq!(input(&w, s, "A2"), "2026-11-26");
    w.day_first = false;
    assert_eq!(input(&w, s, "A1"), "2026-04-03");
    assert_eq!(show(&w, s, "A1"), "3/4/2026");
    typed(&mut w, s, "A3", "3/4/2026");
    assert_eq!(input(&w, s, "A3"), "2026-03-04");
    // A pasted column is read in the order its own dates show, whatever the setting.
    w.paste(
        s,
        (0, 2),
        None,
        Some("3/4/2026\n26/11/2026"),
        PasteMode::All,
        None,
    )
    .expect("paste");
    assert_eq!(input(&w, s, "C1"), "2026-04-03");
}

#[test]
fn a_csv_column_is_read_in_the_order_it_shows() {
    let import = |csv: &str, day_first: bool| {
        let opts = emp_sheets::io::ImportOptions {
            day_first,
            ..Default::default()
        };
        let out =
            emp_sheets::io::csv::import_csv(csv.as_bytes(), "S", Arc::new(CacheHost::new()), &opts)
                .expect("import");
        let s = out.workbook.sheets()[0].id;
        out.workbook.cell_info(s, 1, 0).input
    };
    assert_eq!(import("When,N\n3/4/2026,1\n", false), "2026-03-04");
    assert_eq!(import("When,N\n3/4/2026,1\n", true), "2026-04-03");
    assert_eq!(
        import("When,N\n3/4/2026,1\n26/11/2026,2\n", false),
        "2026-04-03"
    );
    assert_eq!(
        import("When,N\n3/4/2026,1\n11/26/2026,2\n", true),
        "2026-03-04"
    );
}

// ───────────────────────────────────────────────────────────── taking a look away again

#[test]
fn one_part_of_a_look_can_be_taken_away() {
    let (mut w, s) = book(&[&["x"]]);
    let patch = |w: &mut Workbook, json: &str| {
        let p: StylePatch = serde_json::from_str(json).expect("patch");
        w.set_style(s, &[Rect::cell(0, 0)], &p).expect("style");
        w.styles().get(w.cell_info(s, 0, 0).style_id).clone()
    };
    patch(
        &mut w,
        r##"{"font":{"b":true,"color":"#FF0000","size":20},"align":{"h":"center"}}"##,
    );
    let st = patch(&mut w, r#"{"font":{"color":null,"size":null}}"#);
    let font = st.font.expect("font");
    assert_eq!((font.b, font.color, font.size), (Some(true), None, None));
    let st = patch(&mut w, r#"{"align":{"h":null}}"#);
    assert_eq!(st.align.and_then(|a| a.h), None);
}

// ───────────────────────────────────────────────────────────── hidden rows and columns

#[test]
fn hidden_rows_and_columns_survive_excel() {
    let (mut w, s) = book(&[&["a", "b", "c"], &["1", "2", "3"], &["4", "5", "6"]]);
    w.resize(s, Axis::Cols, &[1], Some(0.0)).expect("hide");
    w.resize(s, Axis::Rows, &[1], Some(0.0)).expect("hide");
    w.resize(s, Axis::Cols, &[2], Some(150.0)).expect("width");
    let bytes = emp_sheets::io::xlsx_export::export_xlsx(&w).expect("export");
    let back = emp_sheets::io::xlsx_import::import_xlsx(
        &bytes,
        Arc::new(CacheHost::new()),
        &emp_sheets::io::ImportOptions::default(),
    )
    .expect("import");
    let sheet = &back.workbook.sheets()[0];
    assert_eq!(sheet.col_widths.get(&1), Some(&0.0));
    assert_eq!(sheet.row_heights.get(&1), Some(&0.0));
    assert!(sheet.col_widths.get(&2).is_some_and(|w| *w > 100.0));
    assert_eq!(sheet.row_heights.get(&2), None);
    // Shown again: back to the usual size.
    w.resize(s, Axis::Cols, &[1], None).expect("show");
    assert_eq!(w.sheet(s).expect("sheet").col_widths.get(&1), None);
}

// ───────────────────────────────────────────────────────────── formats of whole columns and rows

const WHOLE_COL: fn(u32) -> Rect = |c| Rect {
    r0: 0,
    c0: c,
    r1: 1_048_575,
    c1: c,
};

#[test]
fn a_column_format_applies_to_cells_filled_in_later() {
    let (mut w, s) = book(&[&["1", "x"], &["2", ""]]);
    let money: StylePatch = serde_json::from_str(r#"{"numFmt":"$#,##0.00"}"#).expect("patch");
    w.set_style(s, &[WHOLE_COL(0)], &money).expect("style");
    assert_eq!(show(&w, s, "A1"), "$1.00");
    assert_eq!(typed(&mut w, s, "A6", "12"), "$12.00");
    assert_eq!(typed(&mut w, s, "B6", "12"), "12");
    // Emptying the cell leaves nothing behind, and the column still formats the next one.
    w.set_input(s, 5, 0, "").expect("clear");
    assert!(w.sheet(s).expect("sheet").cell(5, 0).is_none());
    assert_eq!(typed(&mut w, s, "A6", "3"), "$3.00");
    // Saved and loaded again.
    let json = w.to_json().expect("save");
    let mut back = Workbook::from_json(&json, Arc::new(CacheHost::new())).expect("load");
    assert_eq!(typed(&mut back, s, "A9", "4"), "$4.00");
    // A column put in before it moves the format along; taking it out again brings it back.
    w.insert_span(s, Axis::Cols, 0, 1).expect("insert");
    assert_eq!(typed(&mut w, s, "A9", "4"), "4");
    assert_eq!(typed(&mut w, s, "B9", "4"), "$4.00");
    w.undo();
    w.undo();
    w.undo();
    assert_eq!(typed(&mut w, s, "A9", "4"), "$4.00");
}

#[test]
fn a_column_format_is_undone_and_cleared() {
    let (mut w, s) = book(&[&["1"]]);
    let money: StylePatch = serde_json::from_str(r#"{"numFmt":"$#,##0.00"}"#).expect("patch");
    w.set_style(s, &[WHOLE_COL(0)], &money).expect("style");
    w.undo();
    assert_eq!(show(&w, s, "A1"), "1");
    assert_eq!(typed(&mut w, s, "A5", "2"), "2");
    w.set_style(s, &[WHOLE_COL(0)], &money).expect("style");
    w.clear(s, &[WHOLE_COL(0)], ClearWhat::Formats)
        .expect("clear");
    assert_eq!(typed(&mut w, s, "A7", "2"), "2");
}

#[test]
fn a_bold_row_crossing_a_money_column_is_bold_money() {
    let (mut w, s) = book(&[]);
    let money: StylePatch = serde_json::from_str(r#"{"numFmt":"$#,##0.00"}"#).expect("patch");
    let bold: StylePatch = serde_json::from_str(r#"{"font":{"b":true}}"#).expect("patch");
    let row = Rect {
        r0: 4,
        c0: 0,
        r1: 4,
        c1: 16_383,
    };
    w.set_style(s, &[WHOLE_COL(1)], &money).expect("style");
    w.set_style(s, &[row], &bold).expect("style");
    assert_eq!(typed(&mut w, s, "B5", "7"), "$7.00");
    let is_bold = |w: &Workbook, r: u32, c: u32| {
        let st = w.styles().get(w.cell_info(s, r, c).style_id);
        st.font.as_ref().and_then(|f| f.b) == Some(true)
    };
    assert!(is_bold(&w, 4, 1));
    typed(&mut w, s, "D5", "x");
    assert!(is_bold(&w, 4, 3));
    typed(&mut w, s, "B6", "8");
    assert!(!is_bold(&w, 5, 1));
}

#[test]
fn currency_formats() {
    use emp_sheets::numfmt::currency_format;
    assert_eq!(currency_format("USD", None), "$#,##0.00");
    assert_eq!(currency_format("eur", None), "\"€\"#,##0.00");
    assert_eq!(currency_format("JPY", None), "\"¥\"#,##0");
    assert_eq!(currency_format("CHF", Some(0)), "\"CHF \"#,##0");
}

/// Reported by a demanding reader: "January 2026" dragged down gave January 2026 six times (it went on by days, which the
/// cell does not show), and a loan payment showed eleven decimals.
#[test]
fn months_and_years_go_on_as_they_show() {
    let filled = |first: &str| {
        let (mut w, s) = book(&[&[first]]);
        w.fill(s, Rect::cell(0, 0), Rect::new(0, 0, 3, 0), FillMode::Series)
            .expect("fill");
        (1..4).map(|r| w.display(s, r, 0)).collect::<Vec<_>>()
    };
    assert_eq!(filled("January 2026"), ["Feb 2026", "Mar 2026", "Apr 2026"]);
    let (mut w, s) = book(&[&["2026-01-31"]]);
    let year = StylePatch {
        num_fmt: Some(Some("yyyy".into())),
        ..StylePatch::default()
    };
    w.set_style(s, &[Rect::cell(0, 0)], &year).expect("style");
    w.fill(s, Rect::cell(0, 0), Rect::new(0, 0, 2, 0), FillMode::Series)
        .expect("fill");
    assert_eq!(show(&w, s, "A3"), "2028");
}

#[test]
fn money_and_rate_functions_show_cents_and_percent() {
    let (mut w, s) = book(&[&["$300,000", "", "-100"], &["", "", "60"], &["", "", "70"]]);
    assert_eq!(
        typed(&mut w, s, "B1", "=PMT(0.05/12,360,-300000)"),
        "1,610.46"
    );
    assert_eq!(typed(&mut w, s, "B2", "=PMT(5%/12,360,-A1)"), "$1,610.46");
    assert_eq!(typed(&mut w, s, "B3", "=IRR(C1:C3)"), "18.88%");
}
