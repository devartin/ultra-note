//! Charts and the filter: series detection, edits and undo, structural edits, persistence and xlsx round trips.

use emp_sheets::host::{CacheHost, test_now};
use emp_sheets::io::ImportOptions;
use emp_sheets::io::xlsx_export::export_xlsx;
use emp_sheets::io::xlsx_import::import_xlsx;
use emp_sheets::{
    AutoFilter, Axis, CellEdit, ChartKind, FilterColumn, LegendPos, Rect, SeriesIn, SheetChartSpec,
    SheetError, SortKey, StylePatch, Value, Workbook, parse_a1,
};
use std::io::Read;
use std::sync::Arc;

fn wb() -> (Workbook, u16) {
    let host = Arc::new(CacheHost::fixed(test_now(), 1));
    let mut w = Workbook::empty(host);
    let id = w.add_sheet(Some("Data"), None).unwrap_or(0);
    (w, id)
}

fn set(w: &mut Workbook, s: u16, a1: &str, input: &str) {
    let (r, c) = parse_a1(a1).unwrap_or((0, 0));
    if let Err(e) = w.set_input(s, r, c, input) {
        panic!("{a1} = {input}: {e}");
    }
}

/// Month | Sales | Costs, three rows.
fn table(w: &mut Workbook, s: u16) {
    for (a1, v) in [
        ("A1", "Month"),
        ("B1", "Sales"),
        ("C1", "Costs"),
        ("A2", "Jan"),
        ("B2", "10"),
        ("C2", "4"),
        ("A3", "Feb"),
        ("B3", "12"),
        ("C3", "5"),
        ("A4", "Mar"),
        ("B4", "9"),
        ("C4", "=B4/3"),
    ] {
        set(w, s, a1, v);
    }
}

fn spec(kind: ChartKind, range: &str) -> SheetChartSpec {
    SheetChartSpec {
        kind,
        range: range.into(),
        title: None,
        series_in: None,
        headers: None,
        labels: None,
        legend: None,
        stacked: false,
    }
}

#[test]
fn suggestion_grows_a_cell_to_its_table_and_detects_series() {
    let (mut w, s) = wb();
    table(&mut w, s);
    let sug = w.suggest_chart(s, Rect::cell(2, 1)).expect("suggest");
    assert_eq!(sug.range, "A1:C4");
    assert_eq!(sug.kind, ChartKind::Bar);
    assert_eq!(sug.series_in, Some(SeriesIn::Cols));
    assert_eq!((sug.headers, sug.labels), (Some(true), Some(true)));
    assert_eq!(sug.title, None, "two series: no title");
    // One series names the chart.
    let one = w.suggest_chart(s, Rect::new(0, 0, 3, 1)).expect("suggest");
    assert_eq!(one.title.as_deref(), Some("Sales"));
}

#[test]
fn many_points_or_dates_suggest_a_line() {
    let (mut w, s) = wb();
    set(&mut w, s, "A1", "Day");
    set(&mut w, s, "B1", "Visits");
    for i in 0..20 {
        set(&mut w, s, &format!("A{}", i + 2), &(46_000 + i).to_string());
        set(&mut w, s, &format!("B{}", i + 2), &(i * 3).to_string());
    }
    let sug = w.suggest_chart(s, Rect::cell(0, 0)).expect("suggest");
    assert_eq!(sug.kind, ChartKind::Line);
    // Dates with a date format, few points: still a line.
    let (mut w, s) = wb();
    set(&mut w, s, "A1", "Day");
    set(&mut w, s, "B1", "Visits");
    for i in 0..4 {
        set(&mut w, s, &format!("A{}", i + 2), &(46_000 + i).to_string());
        set(&mut w, s, &format!("B{}", i + 2), &(i + 1).to_string());
    }
    let patch = StylePatch {
        num_fmt: Some(Some("yyyy-mm-dd".into())),
        ..StylePatch::default()
    };
    w.set_style(s, &[Rect::new(1, 0, 4, 0)], &patch)
        .expect("style");
    let sug = w.suggest_chart(s, Rect::cell(0, 0)).expect("suggest");
    assert_eq!(sug.kind, ChartKind::Line);
    assert_eq!(sug.labels, Some(true), "a date column is the label column");
}

#[test]
fn chart_data_follows_the_cells() {
    let (mut w, s) = wb();
    table(&mut w, s);
    let d = w
        .chart_data(s, &spec(ChartKind::Bar, "A1:C4"))
        .expect("data");
    assert_eq!(d.categories, ["Jan", "Feb", "Mar"]);
    assert_eq!(d.series.len(), 2);
    assert_eq!(d.series[0].name, "Sales");
    assert_eq!(d.series[0].values, [Some(10.0), Some(12.0), Some(9.0)]);
    assert_eq!(d.series[1].values, [Some(4.0), Some(5.0), Some(3.0)]);
    // An edit changes what the chart reads.
    set(&mut w, s, "B4", "30");
    let d = w
        .chart_data(s, &spec(ChartKind::Bar, "A1:C4"))
        .expect("data");
    assert_eq!(d.series[0].values[2], Some(30.0));
    assert_eq!(d.series[1].values[2], Some(10.0), "formula recalculated");
    // Series in rows.
    let mut rows = spec(ChartKind::Line, "A1:C4");
    rows.series_in = Some(SeriesIn::Rows);
    let d = w.chart_data(s, &rows).expect("data");
    assert_eq!(d.categories, ["Sales", "Costs"]);
    assert_eq!(
        d.series.iter().map(|x| x.name.as_str()).collect::<Vec<_>>(),
        ["Jan", "Feb", "Mar"]
    );
    // Whole columns read only the used rows.
    let d = w.chart_data(s, &spec(ChartKind::Bar, "A:C")).expect("data");
    assert_eq!(d.categories.len(), 3);
    // Numbers only, no headers: "Series 1" and 1, 2, 3.
    let d = w
        .chart_data(s, &spec(ChartKind::Bar, "B2:B4"))
        .expect("data");
    assert_eq!(d.series[0].name, "Series 1");
    assert_eq!(d.categories, ["1", "2", "3"]);
    // Another sheet's cells are refused.
    assert!(
        w.chart_data(s, &spec(ChartKind::Bar, "Other!A1:B2"))
            .is_err()
    );
}

#[test]
fn scatter_uses_the_label_column_as_x() {
    let (mut w, s) = wb();
    set(&mut w, s, "A1", "Height");
    set(&mut w, s, "B1", "Weight");
    for (i, (x, y)) in [(150, 50), (160, 58), (170, 66)].iter().enumerate() {
        set(&mut w, s, &format!("A{}", i + 2), &x.to_string());
        set(&mut w, s, &format!("B{}", i + 2), &y.to_string());
    }
    let mut sp = spec(ChartKind::Scatter, "A1:B4");
    sp.labels = Some(true);
    let d = w.chart_data(s, &sp).expect("data");
    assert_eq!(d.xs, Some(vec![Some(150.0), Some(160.0), Some(170.0)]));
    assert_eq!(d.series[0].name, "Weight");
}

#[test]
fn charts_are_undoable_and_validated() {
    let (mut w, s) = wb();
    table(&mut w, s);
    let anchor = Rect::new(1, 5, 15, 10);
    w.upsert_chart(s, "c1", spec(ChartKind::Bar, "$A$1:$C$4"), anchor)
        .expect("add");
    let c = &w.charts(s)[0];
    assert_eq!(c.spec.range, "A1:C4", "range normalised");
    assert_eq!(c.spec.series_in, Some(SeriesIn::Cols), "layout stored");
    let mut edited = c.spec.clone();
    edited.kind = ChartKind::Pie;
    edited.title = Some("  Monthly sales ".into());
    w.upsert_chart(s, "c1", edited, anchor).expect("edit");
    assert_eq!(w.charts(s)[0].spec.kind, ChartKind::Pie);
    assert_eq!(w.charts(s)[0].spec.title.as_deref(), Some("Monthly sales"));
    w.delete_chart(s, "c1").expect("delete");
    assert!(w.charts(s).is_empty());
    w.undo();
    assert_eq!(
        w.charts(s)[0].spec.kind,
        ChartKind::Pie,
        "undo brings it back"
    );
    w.undo();
    assert_eq!(w.charts(s)[0].spec.kind, ChartKind::Bar);
    w.undo();
    assert!(w.charts(s).is_empty());
    w.redo();
    assert_eq!(w.charts(s).len(), 1);
    // Validation.
    assert!(
        w.upsert_chart(s, "c2", spec(ChartKind::Bar, "Other!A1:B2"), anchor)
            .is_err()
    );
    assert!(
        w.upsert_chart(s, "c2", spec(ChartKind::Bar, "nonsense"), anchor)
            .is_err()
    );
    assert!(
        w.upsert_chart(
            s,
            "c2",
            spec(ChartKind::Bar, "A1:B2"),
            Rect {
                r0: 0,
                c0: 0,
                r1: 1,
                c1: 20_000
            }
        )
        .is_err()
    );
    let mut long = spec(ChartKind::Bar, "A1:B2");
    long.title = Some("x".repeat(201));
    assert!(w.upsert_chart(s, "c2", long, anchor).is_err());
    assert!(w.delete_chart(s, "nope").is_err());
}

#[test]
fn charts_move_together_in_one_undo_step() {
    // Every move in the webview goes through `move_charts` (fix round 2B: charts move and size with cells, one chart at
    // a time); it also takes several charts in one undo step.
    let (mut w, s) = wb();
    table(&mut w, s);
    let top = Rect::new(1, 3, 12, 7);
    let under = Rect::new(14, 3, 25, 7);
    w.upsert_chart(s, "a", spec(ChartKind::Bar, "A1:C4"), top)
        .expect("add a");
    w.upsert_chart(s, "b", spec(ChartKind::Line, "A1:B4"), under)
        .expect("add b");
    let moves = vec![
        ("a".to_string(), Rect::new(11, 3, 22, 7)),
        ("b".to_string(), Rect::new(23, 3, 34, 7)),
    ];
    w.move_charts(s, &moves).expect("move");
    let anchors: Vec<Rect> = w.charts(s).iter().map(|c| c.anchor).collect();
    assert_eq!(anchors, vec![moves[0].1, moves[1].1]);
    assert_eq!(w.charts(s)[1].spec.kind, ChartKind::Line, "specs are kept");
    w.undo();
    let anchors: Vec<Rect> = w.charts(s).iter().map(|c| c.anchor).collect();
    assert_eq!(anchors, vec![top, under], "one undo puts both back");
    w.redo();
    assert_eq!(w.charts(s)[1].anchor, moves[1].1);
    // Refused as a whole: an unknown chart, a chart named twice, an anchor off the sheet, nothing to move.
    let before: Vec<Rect> = w.charts(s).iter().map(|c| c.anchor).collect();
    for bad in [
        vec![
            ("a".to_string(), Rect::new(40, 3, 51, 7)),
            ("nope".to_string(), under),
        ],
        vec![
            ("a".to_string(), Rect::new(40, 3, 51, 7)),
            ("a".to_string(), under),
        ],
        vec![(
            "b".to_string(),
            Rect {
                r0: 0,
                c0: 0,
                r1: 1,
                c1: 20_000,
            },
        )],
        vec![("b".to_string(), Rect::new(0, 0, 2_500, 3))],
        Vec::new(),
    ] {
        assert!(w.move_charts(s, &bad).is_err(), "{bad:?} was accepted");
        let now: Vec<Rect> = w.charts(s).iter().map(|c| c.anchor).collect();
        assert_eq!(now, before, "{bad:?} changed the charts");
    }
    // One chart moves alone; the others keep their cells.
    let one = Rect::new(41, 3, 52, 7);
    w.move_charts(s, &[("a".to_string(), one)])
        .expect("move one");
    assert_eq!(w.charts(s)[0].anchor, one);
    assert_eq!(w.charts(s)[1].anchor, before[1], "nothing else moves");
    // A chart deleted meanwhile (another window) is refused, never brought back as an upsert would.
    w.delete_chart(s, "b").expect("delete b");
    let err = w
        .move_charts(s, &[("b".to_string(), Rect::new(60, 3, 71, 7))])
        .expect_err("a gone chart is refused");
    assert!(err.to_string().contains("chart"), "{err}");
    assert_eq!(w.charts(s).len(), 1, "b stays deleted");
    w.undo();
    assert_eq!(
        w.charts(s).len(),
        2,
        "undo brings b back (the delete), not the move"
    );
    assert_eq!(w.charts(s)[1].anchor, before[1]);
}

/// Changing a chart's settings (the popover) only changes a chart that is there: one deleted meanwhile (in another
/// window) is refused with `NotFound`, never brought back as an upsert would (docs-sheets r3).
#[test]
fn a_chart_changed_in_place_is_never_brought_back() {
    let (mut w, s) = wb();
    table(&mut w, s);
    let anchor = Rect::new(1, 5, 15, 10);
    w.upsert_chart(s, "c1", spec(ChartKind::Bar, "A1:C4"), anchor)
        .expect("add");
    let mut edited = w.charts(s)[0].spec.clone();
    edited.kind = ChartKind::Line;
    edited.title = Some(" Sales ".into());
    w.update_chart(s, "c1", edited.clone(), anchor)
        .expect("change");
    assert_eq!(w.charts(s)[0].spec.kind, ChartKind::Line);
    assert_eq!(w.charts(s)[0].spec.title.as_deref(), Some("Sales"));
    w.undo();
    assert_eq!(w.charts(s)[0].spec.kind, ChartKind::Bar, "one undo step");
    w.redo();
    w.delete_chart(s, "c1").expect("delete");
    let err = w
        .update_chart(s, "c1", edited, anchor)
        .expect_err("a gone chart is refused");
    assert!(
        matches!(err, SheetError::NotFound(ref what) if what == "chart"),
        "{err:?}"
    );
    assert!(w.charts(s).is_empty(), "it stays deleted");
    // Its settings are still checked as an upsert's are.
    w.upsert_chart(s, "c2", spec(ChartKind::Bar, "A1:C4"), anchor)
        .expect("add c2");
    assert!(
        w.update_chart(s, "c2", spec(ChartKind::Bar, "Other!A1:B2"), anchor)
            .is_err()
    );
    assert_eq!(w.charts(s)[0].spec.range, "A1:C4");
}

#[test]
fn structural_edits_move_charts_and_filters() {
    let (mut w, s) = wb();
    table(&mut w, s);
    w.upsert_chart(
        s,
        "c1",
        spec(ChartKind::Bar, "A1:C4"),
        Rect::new(6, 1, 12, 4),
    )
    .expect("add");
    w.set_filter(
        s,
        Some(AutoFilter {
            rect: Rect::new(0, 0, 3, 2),
            cols: vec![FilterColumn {
                col: 2,
                hidden: vec!["5".into()],
            }],
        }),
    )
    .expect("filter");
    // A row inserted above everything moves both down and the range follows.
    w.insert_span(s, Axis::Rows, 0, 2).expect("insert");
    let c = &w.charts(s)[0];
    assert_eq!(c.spec.range, "A3:C6");
    assert_eq!(c.anchor, Rect::new(8, 1, 14, 4));
    assert_eq!(w.filter(s).map(|f| f.rect), Some(Rect::new(2, 0, 5, 2)));
    // Deleting column A shifts the range, the anchor and the filtered column.
    w.delete_span(s, Axis::Cols, 0, 1).expect("delete col");
    assert_eq!(w.charts(s)[0].spec.range, "A3:B6");
    assert_eq!(w.charts(s)[0].anchor, Rect::new(8, 0, 14, 3));
    assert_eq!(w.filter(s).map(|f| f.cols[0].col), Some(1));
    // Deleting every column of the range leaves #REF!; the chart stays on the sheet.
    w.delete_span(s, Axis::Cols, 0, 2).expect("delete cols");
    let c = &w.charts(s)[0];
    assert_eq!(c.spec.range, "#REF!");
    let d = w.chart_data(s, &c.spec).expect("data");
    assert!(d.error.is_some());
    assert_eq!(w.filter(s), None, "the filter's columns are gone");
    // Undo restores all of it.
    w.undo();
    w.undo();
    w.undo();
    assert_eq!(w.charts(s)[0].spec.range, "A1:C4");
    assert_eq!(w.charts(s)[0].anchor, Rect::new(6, 1, 12, 4));
    assert_eq!(w.filter(s).map(|f| f.rect), Some(Rect::new(0, 0, 3, 2)));
}

#[test]
fn filter_hides_rows_live_and_lists_values() {
    let (mut w, s) = wb();
    table(&mut w, s);
    set(&mut w, s, "A5", "Apr");
    set(&mut w, s, "B5", "12");
    w.set_filter(
        s,
        Some(AutoFilter {
            rect: Rect::new(0, 0, 4, 2),
            cols: Vec::new(),
        }),
    )
    .expect("filter on");
    assert!(w.filter_hidden_rows(s).is_empty());
    let (vals, truncated) = w.filter_values(s, 1).expect("values");
    assert!(!truncated);
    assert_eq!(
        vals.iter()
            .map(|v| (v.text.as_str(), v.count))
            .collect::<Vec<_>>(),
        [("9", 1), ("10", 1), ("12", 2)],
        "numbers in order, with counts"
    );
    w.set_filter(
        s,
        Some(AutoFilter {
            rect: Rect::new(0, 0, 4, 2),
            cols: vec![FilterColumn {
                col: 1,
                hidden: vec!["12".into(), "12".into()],
            }],
        }),
    )
    .expect("filter");
    assert_eq!(
        w.filter(s).map(|f| f.cols[0].hidden.len()),
        Some(1),
        "de-duplicated"
    );
    assert_eq!(w.filter_hidden_rows(s), [(2, 2), (4, 4)]);
    // Values of another column leave out rows this filter hides.
    let (vals, _) = w.filter_values(s, 0).expect("values");
    assert_eq!(
        vals.iter().map(|v| v.text.as_str()).collect::<Vec<_>>(),
        ["Jan", "Mar"]
    );
    // Editing a cell re-evaluates the filter.
    set(&mut w, s, "B2", "12");
    assert_eq!(w.filter_hidden_rows(s), [(1, 2), (4, 4)]);
    // Off, and undo.
    w.set_filter(s, None).expect("off");
    assert!(w.filter_hidden_rows(s).is_empty());
    w.undo();
    assert_eq!(w.filter_hidden_rows(s).len(), 2);
    assert!(w.filter_values(s, 7).is_err(), "outside the filter");
}

#[test]
fn filter_region_grows_a_cell_to_the_table() {
    let (mut w, s) = wb();
    table(&mut w, s);
    assert_eq!(
        w.filter_region(s, Rect::cell(1, 1)).ok(),
        Some(Rect::new(0, 0, 3, 2))
    );
    assert_eq!(
        w.filter_region(s, Rect::new(0, 0, 100, 1)).ok(),
        Some(Rect::new(0, 0, 3, 1))
    );
}

#[test]
fn charts_and_filter_survive_save_and_load() {
    let (mut w, s) = wb();
    table(&mut w, s);
    let mut sp = spec(ChartKind::Area, "A1:C4");
    sp.title = Some("Trend".into());
    sp.legend = Some(LegendPos::Right);
    sp.stacked = true;
    w.upsert_chart(s, "c1", sp, Rect::new(1, 5, 15, 10))
        .expect("add");
    w.set_filter(
        s,
        Some(AutoFilter {
            rect: Rect::new(0, 0, 3, 2),
            cols: vec![FilterColumn {
                col: 0,
                hidden: vec!["Feb".into()],
            }],
        }),
    )
    .expect("filter");
    let file = w.to_file();
    let json = serde_json::to_string(&file).expect("json");
    let back: emp_sheets::WorkbookFile = serde_json::from_str(&json).expect("parse");
    let host = Arc::new(CacheHost::fixed(test_now(), 1));
    let w2 = Workbook::from_file(back, host).expect("load");
    assert_eq!(w2.charts(s), w.charts(s));
    assert_eq!(w2.filter(s), w.filter(s));
    assert_eq!(w2.filter_hidden_rows(s), [(2, 2)]);
}

#[test]
fn template_charts_without_ids_get_a_place() {
    let (mut w, s) = wb();
    table(&mut w, s);
    w.set_charts(
        s,
        vec![
            serde_json::json!({"type": "bar", "title": "Planned vs actual", "range": "Data!A1:C4", "stacked": true}),
            serde_json::json!({"type": "line", "range": "'Data'!A1:B4"}),
            serde_json::json!({"not": "a chart"}),
        ],
    )
    .expect("set");
    let charts = w.charts(s);
    assert_eq!(charts.len(), 2);
    assert_eq!(charts[0].id, "c1");
    assert_eq!(charts[1].id, "c2");
    assert_eq!(charts[0].spec.range, "A1:C4");
    assert!(charts[0].anchor.c0 > 2, "right of the data");
    assert!(
        charts[1].anchor.r0 > charts[0].anchor.r1,
        "stacked below the first"
    );
}

/// Item | Amount over `n` rows (one edit, so a big table is quick to make).
fn big_table(w: &mut Workbook, s: u16, n: u32) {
    let mut edits = vec![
        CellEdit {
            row: 0,
            col: 0,
            input: Some("Item".into()),
        },
        CellEdit {
            row: 0,
            col: 1,
            input: Some("Amount".into()),
        },
    ];
    for r in 1..=n {
        edits.push(CellEdit {
            row: r,
            col: 0,
            input: Some(format!("Item {r}")),
        });
        edits.push(CellEdit {
            row: r,
            col: 1,
            input: Some(((r * 7919) % 1000).to_string()),
        });
    }
    w.set_cells(s, &edits, None).expect("table");
}

#[test]
fn a_cell_grows_to_the_whole_big_table() {
    // The grid only holds the tiles on screen (256 rows each): the backend must grow a cell over every row.
    let (mut w, s) = wb();
    big_table(&mut w, s, 10_000);
    let sug = w.suggest_chart(s, Rect::cell(2, 1)).expect("suggest");
    assert_eq!(sug.range, "A1:B10001");
    assert_eq!(sug.headers, Some(true));
    // Deep in the table, far from its header row.
    let deep = w.suggest_chart(s, Rect::cell(5_000, 1)).expect("suggest");
    assert_eq!(deep.range, "A1:B10001", "the header row stays the header");
    assert_eq!(
        w.filter_region(s, Rect::cell(5_000, 1)).ok(),
        Some(Rect::new(0, 0, 10_000, 1))
    );
    // A lone empty cell has no table to filter.
    assert!(w.filter_region(s, Rect::cell(20, 5)).is_err());
}

#[test]
fn sorting_from_one_cell_sorts_the_whole_table_under_its_heading() {
    let (mut w, s) = wb();
    big_table(&mut w, s, 1_000);
    w.sort_range(
        s,
        Rect::cell(700, 1),
        &[SortKey {
            col: 1,
            desc: false,
        }],
        false,
        false,
    )
    .expect("sort");
    let at = |w: &Workbook, r: u32, c: u32| w.sheet(s).map(|sh| sh.value_at(r, c));
    assert_eq!(
        at(&w, 0, 1),
        Some(Value::Text("Amount".into())),
        "heading kept on top"
    );
    let nums: Vec<f64> = (1..=1_000)
        .filter_map(|r| match at(&w, r, 1) {
            Some(Value::Number(n)) => Some(n),
            _ => None,
        })
        .collect();
    assert_eq!(nums.len(), 1_000);
    assert!(nums.windows(2).all(|p| p[0] <= p[1]), "every row sorted");
    // A bold first row is a heading too, even over text.
    let (mut w2, s2) = wb();
    for (a1, v) in [("A1", "Name"), ("A2", "b"), ("A3", "c"), ("A4", "a")] {
        set(&mut w2, s2, a1, v);
    }
    w2.set_style(
        s2,
        &[Rect::cell(0, 0)],
        &serde_json::from_value::<StylePatch>(serde_json::json!({"font": {"b": true}}))
            .expect("patch"),
    )
    .expect("bold");
    w2.sort_range(
        s2,
        Rect::cell(2, 0),
        &[SortKey {
            col: 0,
            desc: false,
        }],
        false,
        false,
    )
    .expect("sort");
    let col: Vec<Value> = (0..4)
        .filter_map(|r| w2.sheet(s2).map(|sh| sh.value_at(r, 0)))
        .collect();
    assert_eq!(col, ["Name", "a", "b", "c"].map(|t| Value::Text(t.into())));
}

#[test]
fn charts_leave_out_the_rows_the_filter_hides() {
    let (mut w, s) = wb();
    table(&mut w, s);
    set(&mut w, s, "A5", "Apr");
    set(&mut w, s, "B5", "7");
    set(&mut w, s, "C5", "2");
    let sp = spec(ChartKind::Bar, "A1:C5");
    let all = w.chart_data(s, &sp).expect("data");
    assert_eq!(all.categories, ["Jan", "Feb", "Mar", "Apr"]);
    w.set_filter(
        s,
        Some(AutoFilter {
            rect: Rect::new(0, 0, 4, 2),
            cols: vec![FilterColumn {
                col: 0,
                hidden: vec!["Feb".into(), "Mar".into()],
            }],
        }),
    )
    .expect("filter");
    let shown = w.chart_data(s, &sp).expect("data");
    assert_eq!(shown.categories, ["Jan", "Apr"]);
    assert_eq!(shown.series[0].name, "Sales");
    assert_eq!(shown.series[0].values, [Some(10.0), Some(7.0)]);
    assert_eq!(shown.series[1].values, [Some(4.0), Some(2.0)]);
    // A suggestion counts what is shown, and the layout written to xlsx still names every row (Excel hides them).
    let sug = w.suggest_chart(s, Rect::cell(1, 1)).expect("suggest");
    assert_eq!(sug.range, "A1:C5");
    let chart = emp_sheets::SheetChart {
        id: "c1".into(),
        spec: sp,
        anchor: Rect::new(1, 5, 15, 10),
    };
    let layout = w.chart_layout(s, &chart).expect("layout");
    assert_eq!(layout.categories, Some(Rect::new(1, 0, 4, 0)));
    assert!(!shown.all_hidden, "rows still show");
    // A filter that hides every row: nothing to draw, and the data says the filter is why (not empty cells).
    w.set_filter(
        s,
        Some(AutoFilter {
            rect: Rect::new(0, 0, 4, 2),
            cols: vec![FilterColumn {
                col: 0,
                hidden: ["Jan", "Feb", "Mar", "Apr"].map(String::from).to_vec(),
            }],
        }),
    )
    .expect("filter all");
    let none = w.chart_data(s, &chart.spec).expect("data");
    assert!(none.categories.is_empty());
    assert!(none.all_hidden, "the filter hides every row with a number");
    // Hidden rows without numbers don't count: the visible rows simply hold none.
    let text_only = spec(ChartKind::Bar, "A1:A5");
    assert!(!w.chart_data(s, &text_only).expect("data").all_hidden);
    // Filter off: every row again.
    w.set_filter(s, None).expect("off");
    let back = w.chart_data(s, &chart.spec).expect("data");
    assert_eq!(back.categories.len(), 4);
    assert!(!back.all_hidden);
}

#[test]
fn template_charts_go_below_frozen_rows() {
    let (mut w, s) = wb();
    table(&mut w, s);
    w.freeze(s, 7, 1).expect("freeze");
    w.set_charts(
        s,
        vec![serde_json::json!({"type": "area", "title": "Balance", "range": "A1:B4"})],
    )
    .expect("set");
    let a = w.charts(s)[0].anchor;
    assert_eq!(a.r0, 7, "first row under the frozen ones");
    assert_eq!(a.c0, 4, "two columns right of the data (A:C)");
    // Frozen columns wider than the data: the chart starts right of them.
    w.freeze(s, 7, 6).expect("freeze");
    w.set_charts(
        s,
        vec![serde_json::json!({"type": "bar", "range": "A1:B4"})],
    )
    .expect("set");
    let a = w.charts(s)[0].anchor;
    assert_eq!((a.r0, a.c0), (7, 6), "out of the frozen rows and columns");
    // A manifest may place a chart itself; an anchor outside the grid (or upside down) gets the default place.
    w.freeze(s, 0, 0).expect("unfreeze");
    w.set_charts(
        s,
        vec![
            serde_json::json!({"type": "area", "range": "A1:B4", "anchor": {"r0": 7, "c0": 5, "r1": 21, "c1": 8}}),
            serde_json::json!({"type": "line", "range": "A1:B4", "anchor": {"r0": 3, "c0": 9, "r1": 2, "c1": 12}}),
            serde_json::json!({"type": "line", "range": "A1:B4", "anchor": {"r0": -1, "c0": 0, "r1": 4, "c1": 4}}),
        ],
    )
    .expect("set");
    let got: Vec<_> = w
        .charts(s)
        .iter()
        .map(|c| (c.anchor.r0, c.anchor.c0, c.anchor.r1, c.anchor.c1))
        .collect();
    assert_eq!(got, vec![(7, 5, 21, 8), (18, 4, 32, 9), (35, 4, 49, 9)]);
}

fn unzip(bytes: &[u8], name: &str) -> Option<String> {
    let mut z = zip::ZipArchive::new(std::io::Cursor::new(bytes)).ok()?;
    let mut f = z.by_name(name).ok()?;
    let mut out = String::new();
    f.read_to_string(&mut out).ok()?;
    Some(out)
}

#[test]
fn xlsx_round_trip_keeps_charts_and_filter() {
    let (mut w, s) = wb();
    table(&mut w, s);
    let mut sp = spec(ChartKind::Bar, "A1:C4");
    sp.title = Some("Sales & costs".into());
    sp.stacked = true;
    w.upsert_chart(s, "c1", sp, Rect::new(1, 5, 15, 10))
        .expect("bar");
    w.upsert_chart(
        s,
        "c2",
        spec(ChartKind::Pie, "A1:B4"),
        Rect::new(17, 5, 30, 10),
    )
    .expect("pie");
    w.set_filter(
        s,
        Some(AutoFilter {
            rect: Rect::new(0, 0, 3, 2),
            cols: vec![FilterColumn {
                col: 0,
                hidden: vec!["Feb".into()],
            }],
        }),
    )
    .expect("filter");
    let bytes = export_xlsx(&w).expect("export");
    let chart1 = unzip(&bytes, "xl/charts/chart1.xml").expect("chart1.xml");
    assert!(chart1.contains("<c:barChart>"), "{chart1}");
    assert!(chart1.contains("<c:grouping val=\"stacked\"/>"));
    assert!(chart1.contains("Data!$B$2:$B$4"));
    assert!(chart1.contains("Sales &amp; costs"));
    let chart2 = unzip(&bytes, "xl/charts/chart2.xml").expect("chart2.xml");
    assert!(chart2.contains("<c:pieChart>"));
    let sheet = unzip(&bytes, "xl/worksheets/sheet1.xml").expect("sheet1.xml");
    assert!(sheet.contains("<autoFilter ref=\"A1:C4\">"), "{sheet}");
    assert!(sheet.contains("<filter val=\"Jan\"/>"));
    assert!(!sheet.contains("<filter val=\"Feb\"/>"));
    assert!(
        sheet.contains("<row r=\"3\"") && sheet.contains("hidden=\"1\""),
        "Feb's row is hidden"
    );

    let host = Arc::new(CacheHost::fixed(test_now(), 1));
    let back = import_xlsx(&bytes, host, &ImportOptions::default()).expect("import");
    let w2 = back.workbook;
    let sid = w2.sheets().first().map(|s| s.id).expect("sheet");
    let charts = w2.charts(sid);
    assert_eq!(charts.len(), 2, "warnings: {:?}", back.warnings);
    assert_eq!(charts[0].spec.kind, ChartKind::Bar);
    assert!(charts[0].spec.stacked);
    assert_eq!(charts[0].spec.title.as_deref(), Some("Sales & costs"));
    assert_eq!(charts[0].spec.range, "A1:C4");
    // Fix round 2B: a chart moves and sizes with its cells, and comes back over the same cells, rows the filter
    // hides inside it included (chart 1 covers the hidden row 3).
    assert_eq!(charts[0].anchor, Rect::new(1, 5, 15, 10));
    assert_eq!(charts[1].spec.kind, ChartKind::Pie);
    assert_eq!(charts[1].anchor, Rect::new(17, 5, 30, 10));
    let f = w2.filter(sid).expect("filter kept");
    assert_eq!(f.rect, Rect::new(0, 0, 3, 2));
    assert_eq!(
        f.cols,
        vec![FilterColumn {
            col: 0,
            hidden: vec!["Feb".into()]
        }]
    );
    assert_eq!(w2.filter_hidden_rows(sid), [(2, 2)]);
}

/// Reported in the household budget: a chart of the months had one spike, the yearly total beside them.
#[test]
fn a_suggested_chart_leaves_the_totals_out() {
    let (mut w, s) = wb();
    for (a1, v) in [
        ("A1", "Category"),
        ("B1", "Jan"),
        ("C1", "Feb"),
        ("D1", "Total"),
        ("E1", "% of budget"),
        ("A2", "Rent"),
        ("B2", "10"),
        ("C2", "11"),
        ("D2", "21"),
        ("E2", "1"),
        ("A3", "Food"),
        ("B3", "5"),
        ("C3", "6"),
        ("D3", "11"),
        ("E3", "1"),
        ("A4", "Total spent"),
        ("B4", "15"),
        ("C4", "17"),
        ("D4", "32"),
        ("E4", "1"),
    ] {
        set(&mut w, s, a1, v);
    }
    let sug = w.suggest_chart(s, Rect::cell(1, 1)).expect("suggest");
    assert_eq!(sug.range, "A1:C3");
    assert_eq!(
        sug.legend,
        Some(emp_sheets::workbook::objects::LegendPos::Bottom)
    );
    // Cells you selected are charted as you selected them.
    let own = w.suggest_chart(s, Rect::new(0, 0, 3, 3)).expect("suggest");
    assert_eq!(own.range, "A1:D4");
    let one = w.suggest_chart(s, Rect::new(0, 0, 2, 1)).expect("suggest");
    assert_eq!(
        one.legend,
        Some(emp_sheets::workbook::objects::LegendPos::None)
    );
}

/// The block under a section title: no headings of its own, a budget first, then the months and their sum.
#[test]
fn a_block_without_headings_is_charted_without_its_sums() {
    let (mut w, s) = wb();
    set(&mut w, s, "A1", "EXPENSES");
    for (i, (name, plan, a, b)) in [
        ("Rent", 100, 90, 95),
        ("Food", 50, 40, 60),
        ("Fun", 20, 5, 9),
    ]
    .iter()
    .enumerate()
    {
        let r = i + 2;
        set(&mut w, s, &format!("A{r}"), name);
        set(&mut w, s, &format!("B{r}"), &plan.to_string());
        set(&mut w, s, &format!("C{r}"), &a.to_string());
        set(&mut w, s, &format!("D{r}"), &b.to_string());
        set(&mut w, s, &format!("E{r}"), &format!("=SUM(C{r}:D{r})"));
        set(&mut w, s, &format!("F{r}"), &format!("=E{r}/2"));
    }
    let sug = w.suggest_chart(s, Rect::cell(2, 2)).expect("suggest");
    assert_eq!(sug.range, "A2:D4");
}
