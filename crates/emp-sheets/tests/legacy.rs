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

/// One BIFF record.
fn rec(typ: u16, data: &[u8]) -> Vec<u8> {
    let mut out = typ.to_le_bytes().to_vec();
    out.extend((data.len() as u16).to_le_bytes());
    out.extend(data);
    out
}

fn le(words: &[u16]) -> Vec<u8> {
    words.iter().flat_map(|w| w.to_le_bytes()).collect()
}

/// A `Formula` record at `(row, col)` with a cached number and the given tokens.
fn formula(row: u16, col: u16, cached: f64, rgce: &[u8]) -> Vec<u8> {
    let mut d = le(&[row, col, 0]);
    d.extend(cached.to_le_bytes());
    d.extend([0; 6]);
    d.extend((rgce.len() as u16).to_le_bytes());
    d.extend(rgce);
    rec(0x0006, &d)
}

fn number(row: u16, col: u16, v: f64) -> Vec<u8> {
    let mut d = le(&[row, col, 0]);
    d.extend(v.to_le_bytes());
    rec(0x0203, &d)
}

/// `PtgExp`: the formula is in the record after the cell at `(row, col)`.
fn exp(row: u16, col: u16) -> Vec<u8> {
    let mut d = vec![0x01];
    d.extend(le(&[row, col]));
    d
}

/// A BIFF8 `.xls` with the given global records and one stream of cell records per sheet. `at` overrides where the
/// sheets are said to start.
fn xls(globals: &[Vec<u8>], sheets: &[(&str, Vec<Vec<u8>>)], at: Option<u32>) -> Vec<u8> {
    let bof = |kind: u16| rec(0x0809, &le(&[0x0600, kind, 0, 0, 0, 0, 0, 0]));
    let bound = |pos: u32, name: &str| {
        let mut d = pos.to_le_bytes().to_vec();
        d.extend([0, 0, name.len() as u8, 0]);
        d.extend(name.as_bytes());
        rec(0x0085, &d)
    };
    let eof = rec(0x000A, &[]);
    let head = |starts: &[u32]| {
        let mut out = bof(0x0005);
        for ((name, _), pos) in sheets.iter().zip(starts) {
            out.extend(bound(*pos, name));
        }
        out.extend(globals.concat());
        out.extend(&eof);
        out
    };
    let bodies: Vec<Vec<u8>> = sheets
        .iter()
        .map(|(_, cells)| [bof(0x0010), cells.concat(), eof.clone()].concat())
        .collect();
    let mut pos = head(&vec![0; sheets.len()]).len() as u32;
    let mut starts = Vec::new();
    for b in &bodies {
        starts.push(at.unwrap_or(pos));
        pos += b.len() as u32;
    }
    let mut stream = head(&starts);
    stream.extend(bodies.concat());
    let mut cf = cfb::CompoundFile::create(std::io::Cursor::new(Vec::new())).expect("cfb");
    let mut s = cf.create_stream("/Workbook").expect("stream");
    std::io::Write::write_all(&mut s, &stream).expect("write");
    drop(s);
    cf.flush().expect("flush");
    cf.into_inner().into_inner()
}

fn import_bytes(b: &[u8]) -> Result<emp_sheets::Workbook, emp_sheets::SheetError> {
    import_legacy(
        b,
        LegacyFormat::Xls,
        Arc::new(CacheHost::new()),
        &ImportOptions::default(),
    )
    .map(|r| r.workbook)
}

#[test]
fn crafted_xls_records_are_errors_not_panics() {
    // RUSTSEC-2026-0628: calamine before 0.39 sliced and read these without checking their lengths. The importer
    // reports a panic it caught as a damaged file, so any other outcome shows the reader coped.
    let cell = || vec![number(0, 0, 1.0)];
    let cases: Vec<(&str, Vec<u8>)> = vec![
        (
            "sheet offset past the end",
            xls(&[], &[("A", cell())], Some(0x7FFF_FFFF)),
        ),
        (
            "empty CodePage",
            xls(&[rec(0x0042, &[])], &[("A", cell())], None),
        ),
        (
            "empty DateMode",
            xls(&[rec(0x0022, &[])], &[("A", cell())], None),
        ),
        (
            "empty ExternSheet",
            xls(&[rec(0x0017, &[])], &[("A", cell())], None),
        ),
        (
            "short Lbl",
            xls(&[rec(0x0018, &[0; 3])], &[("A", cell())], None),
        ),
        (
            "short SST",
            xls(&[rec(0x00FC, &[0xFF; 9])], &[("A", cell())], None),
        ),
        (
            "short Number",
            xls(&[], &[("A", vec![rec(0x0203, &[0; 5])])], None),
        ),
        (
            "short Formula",
            xls(&[], &[("A", vec![rec(0x0006, &[0; 19])])], None),
        ),
        (
            "huge Dimensions",
            xls(
                &[],
                &[("A", vec![rec(0x0200, &[0xFF; 14]), number(0, 0, 1.0)])],
                None,
            ),
        ),
        (
            "cut formula token",
            xls(&[], &[("A", vec![formula(0, 0, 1.0, &[0x3B, 0, 0])])], None),
        ),
    ];
    for (what, bytes) in cases {
        if let Err(e) = import_bytes(&bytes) {
            assert!(!e.to_string().contains("damaged"), "{what}: {e}");
        }
    }
    // calamine 0.40 still panics here: the importer contains it.
    let merge = xls(&[], &[("A", vec![rec(0x00E5, &[9, 0, 1])])], None);
    assert!(import_bytes(&merge).is_err());
}

#[test]
fn xls_shared_and_array_formulas() {
    // A1:A3 = 1, 2, 3; B1:B3 share "=A1*2" (PtgRefN, relative); C1 is "{=SUM(A1:A3*A1:A3)}"; D1:D3 is one array
    // formula "{=A1:A3*2}" over three cells; E1 is "=A2>=2".
    let area = |ptg: u8| {
        let mut d = vec![ptg];
        d.extend(le(&[0, 2, 0xC000, 0xC000]));
        d
    };
    let mut shr = le(&[0, 2]);
    shr.extend([1, 1, 0, 3]); // B1:B3, unused, cUse
    let shr_rgce = [&[0x4C][..], &le(&[0, 0xC0FF]), &[0x1E, 2, 0, 0x05]].concat();
    shr.extend((shr_rgce.len() as u16).to_le_bytes());
    shr.extend(&shr_rgce);
    let array = |last_row: u16, col: u8, rgce: Vec<u8>| {
        let mut d = le(&[0, last_row]);
        d.extend([col, col]);
        d.extend([0; 6]);
        d.extend((rgce.len() as u16).to_le_bytes());
        d.extend(rgce);
        rec(0x0221, &d)
    };
    let sum = [&area(0x65)[..], &area(0x65), &[0x05, 0x22, 1, 4, 0]].concat();
    let doubled = [&area(0x65)[..], &[0x1E, 2, 0, 0x05]].concat();
    let ge = [&[0x44][..], &le(&[1, 0xC000]), &[0x1E, 2, 0, 0x0C]].concat();
    let cells = vec![
        number(0, 0, 1.0),
        formula(0, 1, 2.0, &exp(0, 1)),
        rec(0x04BC, &shr),
        formula(0, 2, 14.0, &exp(0, 2)),
        array(0, 2, sum),
        formula(0, 3, 2.0, &exp(0, 3)),
        array(2, 3, doubled),
        formula(0, 4, 1.0, &ge),
        number(1, 0, 2.0),
        formula(1, 1, 4.0, &exp(0, 1)),
        formula(1, 3, 4.0, &exp(0, 3)),
        number(2, 0, 3.0),
        formula(2, 1, 6.0, &exp(0, 1)),
        formula(2, 3, 6.0, &exp(0, 3)),
    ];
    let wb = import_bytes(&xls(&[], &[("Data", cells)], None)).expect("import");
    let s = wb.sheets()[0].id;
    let input = |r, c| wb.cell_info(s, r, c).input;
    assert_eq!(
        [input(0, 1), input(1, 1), input(2, 1)],
        ["=A1*2", "=A2*2", "=A3*2"]
    );
    assert_eq!(wb.value(s, 2, 1), Value::number(6.0));
    assert_eq!(input(0, 2), "=SUM(A1:A3*A1:A3)");
    assert_eq!(wb.value(s, 0, 2), Value::number(14.0));
    // Three cells of one array keep their results: a formula in each would spill over the next (#SPILL!).
    for (r, v) in [(0, 2.0), (1, 4.0), (2, 6.0)] {
        assert_eq!(wb.value(s, r, 3), Value::number(v));
        assert!(!input(r, 3).starts_with('='), "{}", input(r, 3));
    }
    // `>=` and `>` were swapped by calamine before 0.39.
    assert_eq!(input(0, 4), "=A2>=2");
}

#[test]
fn xls_references_into_other_workbooks_keep_their_results() {
    // SUPBOOK 0 is another workbook, SUPBOOK 1 this one; XTI 0 points at the other's first sheet, XTI 1 at ours.
    let globals = [
        rec(0x01AE, &[1, 0, 3, 0, 0, b'x', b'y', b'z']),
        rec(0x01AE, &le(&[2, 0x0401])),
        rec(0x0017, &le(&[2, 0, 0, 0, 1, 0, 0])),
    ];
    let ref3d = |ixti: u16| [&[0x5A][..], &le(&[ixti, 0, 0xC000])].concat();
    let single = |c: u8, rgce: Vec<u8>| {
        let mut d = le(&[0, 0]);
        d.extend([c, c]);
        d.extend([0; 6]);
        d.extend((rgce.len() as u16).to_le_bytes());
        d.extend(rgce);
        rec(0x0221, &d)
    };
    let sheets = [
        ("My Data", vec![number(0, 0, 5.0)]),
        (
            "Calc",
            vec![
                formula(0, 0, 99.0, &ref3d(0)),
                formula(0, 1, 5.0, &ref3d(1)),
                // The same two as one-cell array formulas.
                formula(0, 2, 99.0, &exp(0, 2)),
                single(2, ref3d(0)),
                formula(0, 3, 5.0, &exp(0, 3)),
                single(3, ref3d(1)),
            ],
        ),
    ];
    let wb = import_bytes(&xls(&globals, &sheets, None)).expect("import");
    let s = wb.sheet_by_name("Calc").expect("Calc").id;
    for c in [0, 2] {
        assert_eq!(wb.value(s, 0, c), Value::number(99.0), "column {c}");
        assert!(!wb.cell_info(s, 0, c).input.starts_with('='));
    }
    for c in [1, 3] {
        assert_eq!(wb.cell_info(s, 0, c).input, "='My Data'!A1", "column {c}");
        assert_eq!(wb.value(s, 0, c), Value::number(5.0));
    }
}

#[test]
fn xls_shared_formulas_expand_within_a_limit() {
    // An 8 KB formula said to cover 20,000 cells, 160 MB once repeated. Whether the cells name the record or not:
    // calamine goes by its range.
    for anchor in [(0, 0), (999, 99)] {
        let mut shr = le(&[0, 19_999]);
        shr.extend([0, 0, 0, 0]);
        let mut rgce = vec![0x1E, 1, 0];
        for _ in 0..2_000 {
            rgce.extend([0x1E, 1, 0, 0x03]);
        }
        shr.extend((rgce.len() as u16).to_le_bytes());
        shr.extend(&rgce);
        let mut cells = vec![
            formula(0, 0, 1.0, &exp(anchor.0, anchor.1)),
            rec(0x04BC, &shr),
        ];
        cells.extend((1..20_000).map(|r| formula(r, 0, 1.0, &exp(anchor.0, anchor.1))));
        match import_bytes(&xls(&[], &[("A", cells)], None)) {
            Err(emp_sheets::SheetError::TooLarge(m)) => {
                assert!(m.contains("shared formulas"), "{m}");
            }
            Err(e) => panic!("expected TooLarge, got {e}"),
            Ok(_) => panic!("expected TooLarge, got a workbook"),
        }
    }
}
