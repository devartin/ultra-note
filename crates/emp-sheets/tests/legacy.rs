//! `.xls` and `.ods` import (fixtures written by LibreOffice from the same CSV with formulas).
#![cfg(feature = "io")]

use emp_sheets::Value;
use emp_sheets::host::CacheHost;
use emp_sheets::io::ImportOptions;
use emp_sheets::io::legacy_import::{LegacyFormat, detect_legacy, import_legacy};
use std::sync::Arc;

fn load(name: &str) -> Vec<u8> {
    std::fs::read(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/").to_owned() + name)
        .unwrap_or_else(|e| panic!("{name}: {e}"))
}

fn check(bytes: &[u8], format: LegacyFormat, formulas: bool) {
    let r = import_legacy(
        bytes,
        format,
        Arc::new(CacheHost::new()),
        &ImportOptions::default(),
    )
    .unwrap_or_else(|e| panic!("{format:?}: {e}"));
    let wb = r.workbook;
    let s = wb.sheets()[0].id;
    assert_eq!(wb.display(s, 0, 0), "Item");
    assert_eq!(wb.display(s, 1, 0), "Apples");
    assert_eq!(wb.value(s, 1, 1), Value::number(3.0));
    assert_eq!(wb.value(s, 1, 3), Value::number(4.5));
    assert_eq!(wb.value(s, 2, 3), Value::number(9.0));
    assert_eq!(wb.value(s, 3, 3), Value::number(13.5));
    let info = wb.cell_info(s, 3, 3);
    assert_eq!(
        info.input.starts_with('='),
        formulas,
        "{format:?}: {}",
        info.input
    );
}

#[test]
fn xls_imports_values_and_formulas() {
    let b = load("legacy.xls");
    assert_eq!(detect_legacy("legacy.xls", &b), Some(LegacyFormat::Xls));
    check(&b, LegacyFormat::Xls, true);
}

#[test]
fn ods_imports_values() {
    let b = load("legacy.ods");
    assert_eq!(detect_legacy("legacy.ods", &b), Some(LegacyFormat::Ods));
    check(&b, LegacyFormat::Ods, false);
}

#[test]
fn garbage_is_an_error_not_a_panic() {
    let mut b = vec![0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];
    b.extend(std::iter::repeat_n(0x41, 600));
    assert!(
        import_legacy(
            &b,
            LegacyFormat::Xls,
            Arc::new(CacheHost::new()),
            &ImportOptions::default()
        )
        .is_err()
    );
}

fn import(name: &str, format: LegacyFormat) -> emp_sheets::Workbook {
    import_legacy(
        &load(name),
        format,
        Arc::new(CacheHost::new()),
        &ImportOptions::default(),
    )
    .unwrap_or_else(|e| panic!("{name}: {e}"))
    .workbook
}

#[test]
fn xls_cross_sheet_references_point_at_the_right_cells() {
    // legacy3d.xls was written by LibreOffice from openpyxl: "My Notes"!B1 = Budget!B4+1 and friends.
    let mut wb = import("legacy3d.xls", LegacyFormat::Xls);
    let budget = wb.sheet_by_name("Budget").expect("Budget").id;
    let notes = wb.sheet_by_name("My Notes").expect("My Notes").id;
    assert_eq!(wb.cell_info(notes, 0, 1).input, "=Budget!B4+1");
    assert_eq!(wb.value(notes, 0, 1), Value::number(1651.5));
    assert_eq!(wb.cell_info(notes, 1, 1).input, "=SUM(Budget!B2:B3)");
    assert_eq!(wb.value(notes, 1, 1), Value::number(1650.5));
    assert_eq!(wb.cell_info(notes, 2, 1).input, "=Budget!$B$2*2");
    assert_eq!(wb.value(notes, 2, 1), Value::number(2400.0));
    assert_eq!(
        wb.cell_info(notes, 3, 1).input,
        "=SUM(Budget!$B2:B$3)+Budget!C2"
    );
    // A reference to a sheet whose name needs quotes.
    assert_eq!(wb.cell_info(budget, 5, 1).input, "='My Notes'!B2");
    assert_eq!(wb.value(budget, 5, 1), Value::number(1650.5));
    // Editing the source recalculates the dependents.
    wb.set_input(budget, 1, 1, "1000").expect("edit");
    assert_eq!(wb.value(notes, 0, 1), Value::number(1451.5));
    assert_eq!(wb.value(budget, 5, 1), Value::number(1450.5));
}

#[test]
fn xls_and_ods_dates_keep_a_date_format() {
    for (name, format) in [
        ("legacy3d.xls", LegacyFormat::Xls),
        ("legacy3d.ods", LegacyFormat::Ods),
    ] {
        let wb = import(name, format);
        let s = wb.sheet_by_name("Budget").expect("Budget").id;
        assert_eq!(wb.display(s, 1, 2), "2026-01-15", "{name}");
        assert_eq!(wb.display(s, 2, 2), "2026-02-01", "{name}");
        assert!(
            wb.display(s, 1, 4).starts_with("2026-01-15 09:30"),
            "{name}: {}",
            wb.display(s, 1, 4)
        );
        assert_eq!(wb.value(s, 1, 2), Value::number(46037.0), "{name}");
    }
    // .xls keeps its other number formats too.
    let wb = import("legacy3d.xls", LegacyFormat::Xls);
    let s = wb.sheet_by_name("Budget").expect("Budget").id;
    assert_eq!(wb.display(s, 1, 3), "25%");
    assert_eq!(wb.display(s, 2, 1), "450.50");
}

#[test]
fn xls_with_far_apart_cells_is_refused_before_allocating() {
    // Cells at A1 and IV65536: calamine would build a 16.7-million-cell grid (about 2 GB).
    let r = import_legacy(
        &load("corner.xls"),
        LegacyFormat::Xls,
        Arc::new(CacheHost::new()),
        &ImportOptions::default(),
    );
    match r {
        Err(emp_sheets::SheetError::TooLarge(msg)) => assert!(msg.contains("cells"), "{msg}"),
        Err(e) => panic!("expected TooLarge, got {e}"),
        Ok(_) => panic!("expected TooLarge, got a workbook"),
    }
}
