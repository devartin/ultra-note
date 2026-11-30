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
