//! `.xls` (Excel 97–2003) and `.ods` (OpenDocument) import through calamine: values, formulas where the syntax is
//! Excel's (xls), sheet names and visibility. Styles and layout are not read from these formats.
//!
//! Hardening (§9.16): `.ods` is a zip and goes through [`prescan_zip`]; its `content.xml` is scanned first for the
//! dense area calamine would allocate (repeated rows and columns), refused above `max_cells`. `.xls` grids are
//! bounded by the format (65,536 × 256).

use super::xlsx_import::{ImportResult, cap_warnings};
use super::{ImportOptions, prescan_zip, read_entry};
use crate::address::sanitize_sheet_name;
use crate::functions::is_supported;
use crate::host::Host;
use crate::limits::{MAX_COLS, MAX_ROWS};
use crate::value::{ErrorKind, Value};
use crate::workbook::sheet::{Cell, CellInput};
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

fn data_value(d: &Data) -> Value {
    match d {
        Data::Int(i) => Value::number(*i as f64),
        Data::Float(f) => Value::number(*f),
        Data::String(s) => Value::text(s),
        Data::Bool(b) => Value::Bool(*b),
        Data::DateTime(dt) => Value::number(dt.as_f64()),
        Data::DateTimeIso(s) => crate::datetime::parse_datetime_text(s, false)
            .map(Value::Number)
            .unwrap_or_else(|| Value::text(s)),
        Data::DurationIso(s) => Value::text(s),
        Data::Error(e) => Value::Error(match e {
            calamine::CellErrorType::Div0 => ErrorKind::Div0,
            calamine::CellErrorType::NA => ErrorKind::NA,
            calamine::CellErrorType::Name => ErrorKind::Name,
            calamine::CellErrorType::Null => ErrorKind::Null,
            calamine::CellErrorType::Num => ErrorKind::Num,
            calamine::CellErrorType::Ref => ErrorKind::Ref,
            calamine::CellErrorType::Value => ErrorKind::Value,
            calamine::CellErrorType::GettingData => ErrorKind::Fetch,
        }),
        Data::Empty => Value::Empty,
    }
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

type Grid = (calamine::Range<Data>, Option<calamine::Range<String>>);

fn read_sheets(
    bytes: &[u8],
    format: LegacyFormat,
    opts: &ImportOptions,
) -> Result<Vec<(String, bool, Grid)>, SheetError> {
    let err =
        |e: &dyn std::fmt::Display| SheetError::Io(format!("could not read the spreadsheet: {e}"));
    let mut out = Vec::new();
    match format {
        LegacyFormat::Xls => {
            let mut xl: Xls<_> = Xls::new(Cursor::new(bytes)).map_err(|e| err(&e))?;
            let metas: Vec<(String, bool)> = xl
                .sheets_metadata()
                .iter()
                .filter(|s| s.typ == calamine::SheetType::WorkSheet)
                .map(|s| (s.name.clone(), s.visible != calamine::SheetVisible::Visible))
                .collect();
            for (name, hidden) in metas {
                opts.check_cancel()?;
                let values = xl.worksheet_range(&name).map_err(|e| err(&e))?;
                let formulas = xl.worksheet_formula(&name).ok();
                out.push((name, hidden, (values, formulas)));
            }
        }
        LegacyFormat::Ods => {
            prescan_zip(Cursor::new(bytes))?;
            let mut z = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|e| err(&e))?;
            let content = read_entry(&mut z, "content.xml")
                .ok_or_else(|| SheetError::Io("missing content.xml".into()))?;
            let dense = ods_dense_cells(&content)?;
            if dense > opts.max_cells as u64 {
                return Err(SheetError::TooLarge(format!(
                    "the file has more than {} cells",
                    opts.max_cells
                )));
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
                out.push((name, hidden, (values, None)));
            }
        }
    }
    Ok(out)
}

fn import_inner(
    bytes: &[u8],
    format: LegacyFormat,
    host: Arc<dyn Host>,
    opts: &ImportOptions,
) -> Result<ImportResult, SheetError> {
    let sheets = read_sheets(bytes, format, opts)?;
    if sheets.is_empty() {
        return Err(SheetError::Io("the workbook has no worksheets".into()));
    }
    let mut warnings = Vec::new();
    let mut wb = Workbook::empty(host);
    let mut ids = Vec::new();
    for (name, hidden, _) in &sheets {
        let clean = sanitize_sheet_name(name);
        let unique = if wb.sheet_by_name(&clean).is_some() {
            wb.unique_sheet_name(&clean)
        } else {
            clean
        };
        if &unique != name {
            warnings.push(format!("Sheet \"{name}\" was renamed to \"{unique}\"."));
        }
        let id = wb.push_sheet(&unique);
        if let Some(s) = wb.sheet_mut(id) {
            s.hidden = *hidden;
        }
        ids.push(id);
    }
    let mut total = 0usize;
    let mut unsupported: BTreeSet<String> = BTreeSet::new();
    let mut kept_as_values = 0usize;
    let mut has_formulas = false;
    for (idx, (name, _, (values, formulas))) in sheets.iter().enumerate() {
        opts.check_cancel()?;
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
            at.insert((r, c), cells.len());
            cells.push((r, c, Cell::literal(data_value(d), 0)));
        }
        if let Some(fs) = formulas {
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
                let cached = at
                    .get(&(r, c))
                    .map(|i| cells[*i].2.value.clone())
                    .unwrap_or(Value::Empty);
                let cell = match wb.compile(f) {
                    Ok(formula) => {
                        for n in formula.expr.functions() {
                            if !is_supported(&n) {
                                unsupported.insert(n);
                            }
                        }
                        Cell {
                            input: CellInput::Formula(Arc::new(formula)),
                            value: cached,
                            style: 0,
                        }
                    }
                    Err(_) => {
                        kept_as_values += 1;
                        Cell::literal(cached, 0)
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
            "Formulas in OpenDocument files come across as their results; formatting is not imported.".into(),
        );
    } else {
        warnings
            .push("Formatting from .xls files is not imported; values and formulas are.".into());
    }
    if kept_as_values > 0 {
        warnings.push(format!(
            "{kept_as_values} formula(s) couldn't be read and were kept as their results."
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
