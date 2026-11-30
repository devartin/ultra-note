//! Display details of the 1.0 sheets pass: implicit date formats, time inputs, colour scales, boolean rules.

use emp_sheets::host::CacheHost;
use emp_sheets::workbook::sheet::CondFormatRule;
use emp_sheets::{Rect, Workbook};
use std::sync::Arc;

fn wb() -> (Workbook, u16) {
    let mut w = Workbook::empty(Arc::new(CacheHost::new()));
    let s = w.add_sheet(Some("S"), None).unwrap_or(0);
    (w, s)
}

#[test]
fn date_functions_show_dates_and_times_edit_as_times() {
    let (mut w, s) = wb();
    w.set_input(s, 0, 0, "=DATE(2026,11,27)").unwrap();
    w.set_input(s, 1, 0, "=EDATE(A1,1)").unwrap();
    w.set_input(s, 2, 0, "=A1+1").unwrap();
    w.set_input(s, 3, 0, "3:30 PM").unwrap();
    assert_eq!(w.display(s, 0, 0), "2026-11-27");
    assert_eq!(w.display(s, 1, 0), "2026-12-27");
    // Arithmetic on a date stays a number unless formatted (as in Excel).
    assert_ne!(w.display(s, 2, 0), "2026-11-28");
    let cell = w.sheet(s).and_then(|sh| sh.cell(3, 0)).cloned().unwrap();
    assert_eq!(w.input_text(&cell), "15:30");
}

#[test]
fn colour_scales_and_boolean_rules_apply() {
    let (mut w, s) = wb();
    for (i, v) in ["1", "5", "9", "TRUE", "FALSE"].iter().enumerate() {
        w.set_input(s, i as u32, 0, v).unwrap();
    }
    let scale = CondFormatRule {
        id: None,
        rect: Rect {
            r0: 0,
            c0: 0,
            r1: 2,
            c1: 0,
        },
        kind: "color_scale".into(),
        op: None,
        values: None,
        formula: None,
        style_id: None,
        colors: None,
    };
    let checks = CondFormatRule {
        id: None,
        rect: Rect {
            r0: 3,
            c0: 0,
            r1: 4,
            c1: 0,
        },
        kind: "cell".into(),
        op: Some("eq".into()),
        values: Some(vec!["FALSE".into()]),
        formula: None,
        style_id: None,
        colors: Some(vec!["#FDE2E2".into(), "#B42318".into()]),
    };
    w.set_cond_formats(s, vec![scale, checks]).unwrap();
    let data = w.range_data(
        s,
        &Rect {
            r0: 0,
            c0: 0,
            r1: 9,
            c1: 3,
        },
    );
    let at = |r: u32| data.cf.iter().filter(|h| h.r == r).count();
    assert_eq!(
        (at(0), at(1), at(2)),
        (1, 1, 1),
        "every number gets a scale colour"
    );
    let lo = data.cf.iter().find(|h| h.r == 0).unwrap().style_id;
    let hi = data.cf.iter().find(|h| h.r == 2).unwrap().style_id;
    assert_ne!(lo, hi);
    assert_eq!(at(3), 0, "TRUE is not FALSE");
    assert_eq!(at(4), 1, "FALSE matches its rule");
}

#[test]
fn xlsx_export_keeps_spilled_values() {
    use emp_sheets::io::ImportOptions;
    use emp_sheets::io::xlsx_export::export_xlsx;
    use emp_sheets::io::xlsx_import::import_xlsx;
    let (mut w, s) = wb();
    w.set_input(s, 0, 0, "=SEQUENCE(3)").unwrap();
    let bytes = export_xlsx(&w).unwrap();
    // The cached values of the spill are in the file (not 0).
    let mut z = zip::ZipArchive::new(std::io::Cursor::new(bytes.clone())).unwrap();
    let mut xml = String::new();
    std::io::Read::read_to_string(
        &mut z.by_name("xl/worksheets/sheet1.xml").unwrap(),
        &mut xml,
    )
    .unwrap();
    assert!(
        xml.contains("<v>2</v>") && xml.contains("<v>3</v>"),
        "{xml}"
    );
    // And the formula still spills after a round trip.
    let back = import_xlsx(
        &bytes,
        Arc::new(CacheHost::new()),
        &ImportOptions::default(),
    )
    .unwrap()
    .workbook;
    let sid = back.sheets()[0].id;
    assert_eq!(back.display(sid, 2, 0), "3");
    let cell = back
        .sheet(sid)
        .and_then(|sh| sh.cell(0, 0))
        .cloned()
        .unwrap();
    assert!(back.input_text(&cell).starts_with("=SEQUENCE"));
}
