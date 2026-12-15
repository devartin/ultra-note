//! `.xls` (Excel 97–2003) and `.ods` (OpenDocument) import through calamine: values, formulas where the syntax is
//! Excel's (xls), sheet names and visibility. Styles and layout are not read from these formats.
//!
//! Hardening (§9.16): calamine builds a dense grid per sheet (and for `.xls`, every sheet as soon as the file is
//! opened), so the dense area is measured before calamine runs and refused above `max_cells` (`.xls`: at most
//! [`XLS_MAX_DENSE`]). `.ods` is a zip and goes through [`prescan_zip`]; its `content.xml` is scanned for repeated
//! rows and columns. `.xls` goes through [`biff::scan`], which also recovers number formats and re-renders the 3D
//! (cross-sheet) references calamine decodes wrongly.
//!
//! Dates: `.xls` cells keep their own number formats; `.ods` dates, times and durations get a date/time format by
//! the kind of value.

use super::biff::{self, BiffScan, Tok3d};
use super::xlsx_import::{ImportResult, cap_warnings};
use super::{ImportOptions, prescan_zip, read_entry};
use crate::address::{col_to_letters, quote_sheet_name, sanitize_sheet_name};
use crate::functions::is_supported;
use crate::host::Host;
use crate::limits::{MAX_COLS, MAX_ROWS};
use crate::value::{ErrorKind, Value};
use crate::workbook::sheet::{Cell, CellInput};
use crate::workbook::style::CellStyle;
use crate::workbook::{SheetError, Workbook};
use calamine::{Data, Ods, Reader, Xls};
use std::collections::BTreeSet;
use std::io::Cursor;
use std::sync::Arc;

/// A legacy spreadsheet format.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LegacyFormat {
    /// Excel 97–2003 binary workbook.
    Xls,
    /// OpenDocument spreadsheet.
    Ods,
}

/// Recognises `.xls` (OLE compound file) and `.ods` (zip with the OpenDocument spreadsheet mimetype) from the name
/// and the first bytes.
#[must_use]
pub fn detect_legacy(name: &str, bytes: &[u8]) -> Option<LegacyFormat> {
    let lower = name.to_ascii_lowercase();
    if bytes.starts_with(&[0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]) {
        return Some(LegacyFormat::Xls);
    }
    if bytes.starts_with(b"PK\x03\x04") {
        let head = &bytes[..bytes.len().min(256)];
        let mime = b"application/vnd.oasis.opendocument.spreadsheet";
        if lower.ends_with(".ods") || head.windows(mime.len()).any(|w| w == mime) {
            return Some(LegacyFormat::Ods);
        }
    }
    None
}

/// Most cells calamine may allocate for an `.xls` file (all sheets, values and formulas): at most about 450 MB of
/// grids at calamine's cell sizes.
pub const XLS_MAX_DENSE: u64 = 3_000_000;

/// A number format for a date/time value by its kind: a date, a time of day or both.
fn date_format_for(v: f64) -> &'static str {
    if v.fract() == 0.0 {
        "yyyy-mm-dd"
    } else if (0.0..1.0).contains(&v) {
        "hh:mm:ss"
    } else {
        "yyyy-mm-dd hh:mm"
    }
}

/// An ISO 8601 duration (`PT12H30M15S`, `P1DT2H`) in days.
fn iso_duration_days(s: &str) -> Option<f64> {
    let t = s.trim();
    let (neg, t) = t.strip_prefix('-').map_or((false, t), |r| (true, r));
    let t = t.strip_prefix('P')?;
    let (date, time) = t.split_once('T').unwrap_or((t, ""));
    let mut secs = 0.0;
    let mut take = |part: &str, units: &[(char, f64)]| -> Option<()> {
        let mut num = String::new();
        for ch in part.chars() {
            if ch.is_ascii_digit() || ch == '.' || ch == ',' {
                num.push(if ch == ',' { '.' } else { ch });
            } else {
                let mult = units.iter().find(|(u, _)| *u == ch)?.1;
                secs += num.parse::<f64>().ok()? * mult;
                num.clear();
            }
        }
        num.is_empty().then_some(())
    };
    take(date, &[('D', 86_400.0), ('W', 604_800.0)])?;
    take(time, &[('H', 3_600.0), ('M', 60.0), ('S', 1.0)])?;
    let days = secs / 86_400.0;
    Some(if neg { -days } else { days })
}

/// A calamine value and, for dates, times and durations, a number format that shows it as one.
fn data_value(d: &Data) -> (Value, Option<&'static str>) {
    match d {
        Data::Int(i) => (Value::number(*i as f64), None),
        Data::Float(f) => (Value::number(*f), None),
        Data::String(s) => (Value::text(s), None),
        Data::Bool(b) => (Value::Bool(*b), None),
        Data::DateTime(dt) => {
            let v = dt.as_f64();
            let fmt = if dt.is_duration() {
                "[h]:mm:ss"
            } else {
                date_format_for(v)
            };
            (Value::number(v), Some(fmt))
        }
        Data::DateTimeIso(s) => match crate::datetime::parse_datetime_text(s, false) {
            Some(v) => (Value::Number(v), Some(date_format_for(v))),
            None => (Value::text(s), None),
        },
        Data::DurationIso(s) => match iso_duration_days(s) {
            Some(v) => (Value::Number(v), Some("[h]:mm:ss")),
            None => (Value::text(s), None),
        },
        Data::Error(e) => (
            Value::Error(match e {
                calamine::CellErrorType::Div0 => ErrorKind::Div0,
                calamine::CellErrorType::NA => ErrorKind::NA,
                calamine::CellErrorType::Name => ErrorKind::Name,
                calamine::CellErrorType::Null => ErrorKind::Null,
                calamine::CellErrorType::Num => ErrorKind::Num,
                calamine::CellErrorType::Ref => ErrorKind::Ref,
                calamine::CellErrorType::Value => ErrorKind::Value,
                calamine::CellErrorType::GettingData => ErrorKind::Fetch,
            }),
            None,
        ),
        Data::Empty => (Value::Empty, None),
    }
}

/// How calamine 0.38 renders a 3D token (its `PtgRef3d` decoder shifts the column field and reads the relative
/// flags from the column bits; its `PtgArea3d` decoder indexes sheets by XTI number and keeps the flag bits in the
/// columns). Used to find the token in calamine's formula text.
fn calamine_3d(tok: &Tok3d, scan: &BiffScan, names: &[String]) -> String {
    let mut f = String::new();
    match *tok {
        Tok3d::Ref { ixti, row, col } => {
            let sh = scan
                .xtis
                .get(usize::from(ixti))
                .and_then(|x| usize::try_from(x.first).ok())
                .and_then(|i| names.get(i))
                .map_or("#REF", String::as_str);
            f.push_str(sh);
            f.push('!');
            if col & 2 != 0 {
                f.push('$');
            }
            f.push_str(&col_to_letters(u32::from(col << 2)));
            if col & 1 != 0 {
                f.push('$');
            }
            f.push_str(&(u32::from(row) + 1).to_string());
        }
        Tok3d::Area { ixti, rows, cols } => {
            let sh = names.get(usize::from(ixti)).map_or("#REF", String::as_str);
            f.push_str(&format!(
                "{sh}!${}${}:${}${}",
                col_to_letters(u32::from(cols.0)),
                u32::from(rows.0) + 1,
                col_to_letters(u32::from(cols.1)),
                u32::from(rows.1) + 1
            ));
        }
    }
    f
}

/// One cell of a `ColRelU` reference: `$` marks the absolute parts.
fn cell_ref(row: u16, col: u16) -> String {
    format!(
        "{}{}{}{}",
        if col & 0x4000 != 0 { "" } else { "$" },
        col_to_letters(u32::from(col & 0x3FFF)),
        if col & 0x8000 != 0 { "" } else { "$" },
        u32::from(row) + 1
    )
}

/// The correct text of a 3D token, or `None` when it points outside this workbook, across several sheets or at a
/// sheet that was not imported (the formula then keeps its result).
fn correct_3d(tok: &Tok3d, scan: &BiffScan, final_names: &[Option<String>]) -> Option<String> {
    let ixti = match tok {
        Tok3d::Ref { ixti, .. } | Tok3d::Area { ixti, .. } => *ixti,
    };
    let xti = scan.xtis.get(usize::from(ixti))?;
    if scan.has_supbooks && scan.internal_supbook != Some(xti.supbook) {
        return None;
    }
    if xti.first != xti.last {
        return None;
    }
    let name = final_names
        .get(usize::try_from(xti.first).ok()?)?
        .as_ref()?;
    let sheet = quote_sheet_name(name);
    Some(match *tok {
        Tok3d::Ref { row, col, .. } => format!("{sheet}!{}", cell_ref(row, col)),
        Tok3d::Area { rows, cols, .. } => format!(
            "{sheet}!{}:{}",
            cell_ref(rows.0, cols.0),
            cell_ref(rows.1, cols.1)
        ),
    })
}

/// Rewrites the 3D references of a formula calamine decoded. `None` keeps the cell's cached result instead.
fn fix_3d(
    formula: &str,
    f3d: &biff::Formula3d,
    scan: &BiffScan,
    names: &[String],
    final_names: &[Option<String>],
) -> Option<String> {
    if !f3d.complete {
        // A token the scanner does not know: later 3D references can't be checked.
        return (!formula.contains('!')).then(|| formula.to_string());
    }
    let mut out = String::with_capacity(formula.len() + 16);
    let mut rest = formula;
    for tok in &f3d.toks {
        let wrong = calamine_3d(tok, scan, names);
        let right = correct_3d(tok, scan, final_names)?;
        let at = rest.find(&wrong)?;
        out.push_str(&rest[..at]);
        out.push_str(&right);
        rest = &rest[at + wrong.len()..];
    }
    out.push_str(rest);
    Some(out)
}

fn attr_num(e: &quick_xml::events::BytesStart<'_>, key: &[u8]) -> u64 {
    e.attributes()
        .flatten()
        .find(|a| a.key.as_ref().as_bytes() == key)
        .and_then(|a| a.value.trim().parse().ok())
        .unwrap_or(1)
}

fn has_attr(e: &quick_xml::events::BytesStart<'_>, key: &[u8]) -> bool {
    e.attributes()
        .flatten()
        .any(|a| a.key.as_ref().as_bytes() == key)
}

/// An upper bound of the cells calamine materialises for the tables of an ODS `content.xml`: per table, the rows up
/// to the last row with a value times the widest such row (repeats included).
fn ods_dense_cells(content: &[u8]) -> Result<u64, SheetError> {
    use quick_xml::events::Event;
    let mut r = quick_xml::Reader::from_reader(content);
    let mut buf = Vec::new();
    let mut total: u64 = 0;
    let (mut rows, mut last_row, mut width) = (0u64, 0u64, 0u64);
    let (mut row_rep, mut col, mut row_width) = (1u64, 0u64, 0u64);
    loop {
        let ev = r
            .read_event_into(&mut buf)
            .map_err(|e| SheetError::Io(format!("could not read the spreadsheet: {e}")))?;
        match ev {
            Event::Empty(e) if e.name().as_ref().as_bytes() == b"table:table-row" => {
                // An empty row (no cells) still moves later rows down.
                let rep = attr_num(&e, b"table:number-rows-repeated");
                rows = rows.saturating_add(rep.min(u64::from(MAX_ROWS)));
            }
            Event::Start(e) | Event::Empty(e) => match e.name().as_ref().as_bytes() {
                b"table:table" => (rows, last_row, width) = (0, 0, 0),
                b"table:table-row" => {
                    row_rep = attr_num(&e, b"table:number-rows-repeated");
                    col = 0;
                    row_width = 0;
                }
                b"table:table-cell" | b"table:covered-table-cell" => {
                    let rep = attr_num(&e, b"table:number-columns-repeated");
                    col = col.saturating_add(rep);
                    if has_attr(&e, b"office:value-type") || has_attr(&e, b"table:formula") {
                        row_width = col;
                    }
                }
                _ => {}
            },
            Event::End(e) => match e.name().as_ref().as_bytes() {
                b"table:table-row" => {
                    rows = rows.saturating_add(row_rep.min(u64::from(MAX_ROWS)));
                    if row_width > 0 {
                        last_row = rows;
                        width = width.max(row_width.min(u64::from(MAX_COLS)));
                    }
                }
                b"table:table" => total = total.saturating_add(last_row.saturating_mul(width)),
                _ => {}
            },
            Event::Eof => break,
            _ => {}
        }
        buf.clear();
    }
    Ok(total)
}

/// Imports an `.xls` or `.ods` file from memory. Runs inside `catch_unwind`.
pub fn import_legacy(
    bytes: &[u8],
    format: LegacyFormat,
    host: Arc<dyn Host>,
    opts: &ImportOptions,
) -> Result<ImportResult, SheetError> {
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        import_inner(bytes, format, host, opts)
    }))
    .unwrap_or_else(|_| Err(SheetError::Internal("spreadsheet import panicked".into())))
}

/// One sheet as calamine read it: name, hidden, values, formulas, and for `.xls` its `BoundSheet8` index.
struct RawSheet {
    name: String,
    hidden: bool,
    values: calamine::Range<Data>,
    formulas: Option<calamine::Range<String>>,
    bound: Option<usize>,
}

/// The sheets of the file, plus for `.xls` the BIFF scan, every `BoundSheet8` name as calamine has it and the 1904
/// date system flag.
struct RawBook {
    sheets: Vec<RawSheet>,
    biff: Option<(BiffScan, Vec<String>)>,
    date1904: bool,
}

fn too_large(cells: u64, cap: u64) -> SheetError {
    SheetError::TooLarge(format!(
        "the sheets span {cells} cells (including the empty cells between the used ones), more than {cap}"
    ))
}

fn read_sheets(
    bytes: &[u8],
    format: LegacyFormat,
    opts: &ImportOptions,
) -> Result<RawBook, SheetError> {
    let err =
        |e: &dyn std::fmt::Display| SheetError::Io(format!("could not read the spreadsheet: {e}"));
    let mut out = Vec::new();
    match format {
        LegacyFormat::Xls => {
            // calamine allocates every sheet's dense grid inside `Xls::new`: measure first.
            let scan = biff::scan(bytes)?;
            let dense = scan
                .sheets
                .iter()
                .fold(0u64, |a, s| a.saturating_add(s.dense));
            let cap = (opts.max_cells as u64).min(XLS_MAX_DENSE);
            if dense > cap {
                return Err(too_large(dense, cap));
            }
            opts.check_cancel()?;
            let mut xl: Xls<_> = Xls::new(Cursor::new(bytes)).map_err(|e| err(&e))?;
            let all: Vec<(String, bool, bool)> = xl
                .sheets_metadata()
                .iter()
                .map(|s| {
                    (
                        s.name.clone(),
                        s.typ == calamine::SheetType::WorkSheet,
                        s.visible != calamine::SheetVisible::Visible,
                    )
                })
                .collect();
            for (i, (name, worksheet, hidden)) in all.iter().enumerate() {
                if !worksheet {
                    continue;
                }
                opts.check_cancel()?;
                let values = xl.worksheet_range(name).map_err(|e| err(&e))?;
                let formulas = xl.worksheet_formula(name).ok();
                out.push(RawSheet {
                    name: name.clone(),
                    hidden: *hidden,
                    values,
                    formulas,
                    bound: Some(i),
                });
            }
            let names = all.into_iter().map(|(n, _, _)| n).collect();
            let date1904 = xl.has_1904_epoch();
            return Ok(RawBook {
                sheets: out,
                biff: Some((scan, names)),
                date1904,
            });
        }
        LegacyFormat::Ods => {
            prescan_zip(Cursor::new(bytes))?;
            let mut z = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|e| err(&e))?;
            let content = read_entry(&mut z, "content.xml")
                .ok_or_else(|| SheetError::Io("missing content.xml".into()))?;
            let dense = ods_dense_cells(&content)?;
            if dense > opts.max_cells as u64 {
                return Err(too_large(dense, opts.max_cells as u64));
            }
            let mut od: Ods<_> = Ods::new(Cursor::new(bytes)).map_err(|e| err(&e))?;
            let metas: Vec<(String, bool)> = od
                .sheets_metadata()
                .iter()
                .filter(|s| s.typ == calamine::SheetType::WorkSheet)
                .map(|s| (s.name.clone(), s.visible != calamine::SheetVisible::Visible))
                .collect();
            for (name, hidden) in metas {
                opts.check_cancel()?;
                let values = od.worksheet_range(&name).map_err(|e| err(&e))?;
                // OpenFormula syntax differs from Excel's: ODS cells keep their computed values.
                out.push(RawSheet {
                    name,
                    hidden,
                    values,
                    formulas: None,
                    bound: None,
                });
            }
        }
    }
    Ok(RawBook {
        sheets: out,
        biff: None,
        date1904: false,
    })
}

fn import_inner(
    bytes: &[u8],
    format: LegacyFormat,
    host: Arc<dyn Host>,
    opts: &ImportOptions,
) -> Result<ImportResult, SheetError> {
    let book = read_sheets(bytes, format, opts)?;
    let sheets = book.sheets;
    if sheets.is_empty() {
        return Err(SheetError::Io("the workbook has no worksheets".into()));
    }
    let mut warnings = Vec::new();
    let mut wb = Workbook::empty(host);
    wb.calc.date1904 = book.date1904;
    let mut ids = Vec::new();
    // `BoundSheet8` index → the name the sheet got here (for re-rendering cross-sheet references).
    let bound_count = book.biff.as_ref().map_or(0, |(_, n)| n.len());
    let mut final_names: Vec<Option<String>> = vec![None; bound_count];
    for raw in &sheets {
        let name = &raw.name;
        let clean = sanitize_sheet_name(name);
        let unique = if wb.sheet_by_name(&clean).is_some() {
            wb.unique_sheet_name(&clean)
        } else {
            clean
        };
        if &unique != name {
            warnings.push(format!("Sheet \"{name}\" was renamed to \"{unique}\"."));
        }
        if let Some(slot) = raw.bound.and_then(|i| final_names.get_mut(i)) {
            *slot = Some(unique.clone());
        }
        let id = wb.push_sheet(&unique);
        if let Some(s) = wb.sheet_mut(id) {
            s.hidden = raw.hidden;
        }
        ids.push(id);
    }
    let mut total = 0usize;
    let mut unsupported: BTreeSet<String> = BTreeSet::new();
    let mut kept_as_values = 0usize;
    let mut has_formulas = false;
    // Number format code → style id.
    let mut fmt_styles: std::collections::HashMap<String, u32> = std::collections::HashMap::new();
    let mut style_for = |wb: &mut Workbook, code: &str| -> u32 {
        if let Some(id) = fmt_styles.get(code) {
            return *id;
        }
        let id = wb.styles.intern(CellStyle {
            num_fmt: Some(code.to_string()),
            ..CellStyle::default()
        });
        fmt_styles.insert(code.to_string(), id);
        id
    };
    for (idx, raw) in sheets.iter().enumerate() {
        opts.check_cancel()?;
        let (name, values) = (&raw.name, &raw.values);
        let bsheet = book
            .biff
            .as_ref()
            .and_then(|(scan, _)| raw.bound.and_then(|i| scan.sheets.get(i)));
        let mut cells: Vec<(u32, u32, Cell)> = Vec::new();
        let mut at: std::collections::HashMap<(u32, u32), usize> = std::collections::HashMap::new();
        for (r, c, d) in values.used_cells() {
            let (Ok(r), Ok(c)) = (u32::try_from(r), u32::try_from(c)) else {
                continue;
            };
            let (r, c) = (
                r + values.start().map_or(0, |s| s.0),
                c + values.start().map_or(0, |s| s.1),
            );
            if r >= MAX_ROWS || c >= MAX_COLS {
                continue;
            }
            total += 1;
            if total > opts.max_cells {
                return Err(SheetError::TooLarge(format!(
                    "the file has more than {} cells",
                    opts.max_cells
                )));
            }
            let (v, date_fmt) = data_value(d);
            let style = date_fmt.map_or(0, |f| style_for(&mut wb, f));
            at.insert((r, c), cells.len());
            cells.push((r, c, Cell::literal(v, style)));
        }
        if let Some(fs) = &raw.formulas {
            // Formulas with 3D references, re-rendered from the file's own tokens.
            let fixes: std::collections::HashMap<(u32, u32), &biff::Formula3d> = bsheet
                .map(|b| b.formulas_3d.iter().map(|(k, f)| (*k, f)).collect())
                .unwrap_or_default();
            let biff8 = book.biff.as_ref().is_some_and(|(s, _)| s.biff8);
            for (r, c, f) in fs.used_cells() {
                let f = f.trim();
                if f.is_empty() {
                    continue;
                }
                let (Ok(r), Ok(c)) = (u32::try_from(r), u32::try_from(c)) else {
                    continue;
                };
                let (r, c) = (
                    r + fs.start().map_or(0, |s| s.0),
                    c + fs.start().map_or(0, |s| s.1),
                );
                if r >= MAX_ROWS || c >= MAX_COLS {
                    continue;
                }
                has_formulas = true;
                let f = f.strip_prefix('=').unwrap_or(f);
                let fixed: Option<String> = match (&book.biff, fixes.get(&(r, c))) {
                    (Some((scan, names)), Some(f3d)) => fix_3d(f, f3d, scan, names, &final_names),
                    // Before BIFF8 the 3D tokens have another layout: keep such formulas as their results.
                    (Some(_), None) if !biff8 && f.contains('!') => None,
                    _ => Some(f.to_string()),
                };
                let (cached, style) = at
                    .get(&(r, c))
                    .map(|i| (cells[*i].2.value.clone(), cells[*i].2.style))
                    .unwrap_or((Value::Empty, 0));
                let compiled = fixed.as_deref().map(|f| wb.compile(f));
                let cell = match compiled {
                    Some(Ok(formula)) => {
                        for n in formula.expr.functions() {
                            if !is_supported(&n) {
                                unsupported.insert(n);
                            }
                        }
                        Cell {
                            input: CellInput::Formula(Arc::new(formula)),
                            value: cached,
                            style,
                        }
                    }
                    _ => {
                        kept_as_values += 1;
                        Cell::literal(cached, style)
                    }
                };
                match at.get(&(r, c)) {
                    Some(i) => cells[*i].2 = cell,
                    None => {
                        at.insert((r, c), cells.len());
                        cells.push((r, c, cell));
                    }
                }
            }
        }
        // The file's own number formats (dates, percentages, currency) win over the kind-based date formats.
        if let (Some(b), Some((scan, _))) = (bsheet, &book.biff) {
            for (r, c, xf) in &b.cell_xfs {
                let (Some(i), Some(Some(code))) =
                    (at.get(&(*r, *c)), scan.xf_formats.get(usize::from(*xf)))
                else {
                    continue;
                };
                let id = style_for(&mut wb, code);
                cells[*i].2.style = id;
            }
        }
        if let Some(sheet) = wb.sheet_mut(ids[idx]) {
            for (r, c, cell) in cells {
                sheet.put(r, c, cell);
            }
        } else {
            warnings.push(format!("Sheet \"{name}\" could not be imported."));
        }
    }
    if format == LegacyFormat::Ods {
        warnings.push(
            "Formulas in OpenDocument files come across as their results; formatting other than dates and times is not imported.".into(),
        );
    } else {
        warnings.push(
            "Number formats, values and formulas are imported from .xls files; other formatting is not."
                .into(),
        );
    }
    if kept_as_values > 0 {
        warnings.push(format!(
            "{kept_as_values} formula(s) couldn’t be read and were kept as their results."
        ));
    }
    if !unsupported.is_empty() {
        warnings.push(format!(
            "Unsupported functions show #NAME? (the original formulas are kept): {}",
            unsupported.into_iter().collect::<Vec<_>>().join(", ")
        ));
    }
    if wb.sheets.iter().all(|s| s.hidden)
        && let Some(s) = wb.sheets.first_mut()
    {
        s.hidden = false;
    }
    if has_formulas {
        wb.rebuild_deps();
        let _ = wb.recalc_all();
    }
    cap_warnings(&mut warnings);
    Ok(ImportResult {
        workbook: wb,
        warnings,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_formats() {
        assert_eq!(
            detect_legacy(
                "a.xls",
                &[0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1, 0]
            ),
            Some(LegacyFormat::Xls)
        );
        let mut ods = b"PK\x03\x04".to_vec();
        ods.extend_from_slice(b"\0\0\0\0mimetypeapplication/vnd.oasis.opendocument.spreadsheet");
        assert_eq!(detect_legacy("b.bin", &ods), Some(LegacyFormat::Ods));
        assert_eq!(detect_legacy("c.xlsx", b"PK\x03\x04xl/"), None);
        assert_eq!(detect_legacy("d.csv", b"a,b\n1,2"), None);
    }

    #[test]
    fn ods_dense_area_counts_repeats() {
        let xml = br#"<office:document-content><office:body><office:spreadsheet>
            <table:table table:name="S">
              <table:table-row><table:table-cell office:value-type="float" office:value="1"/></table:table-row>
              <table:table-row table:number-rows-repeated="1000"><table:table-cell table:number-columns-repeated="5"/></table:table-row>
              <table:table-row><table:table-cell table:number-columns-repeated="999"/><table:table-cell office:value-type="string"/></table:table-row>
            </table:table></office:spreadsheet></office:body></office:document-content>"#;
        // 1,002 rows up to the last value × 1,000 columns.
        assert_eq!(ods_dense_cells(xml).unwrap(), 1_002_000);
    }
}
