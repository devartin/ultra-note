//! A small BIFF (Excel 97–2003 `.xls`) record scanner that runs before and alongside calamine.
//!
//! calamine materialises every sheet of an `.xls` file as dense grids when the reader is created. Two cells at `A1`
//! and `IV65536` are 16.7 million slots, about 2 GB of memory, from a 6 KB file. [`scan`] walks the records first
//! (no allocation proportional to the claimed area) so the importer can refuse such files, and files whose shared
//! formulas expand without bound, before calamine sees them.
//!
//! The same pass collects what calamine drops or cannot tell apart:
//! * the number format of every value cell (XF → FORMAT), so dates, percentages and currency keep their formats;
//! * the 3D reference tokens (`PtgRef3d`, `PtgArea3d`) of each formula. calamine shows a reference into another
//!   workbook, or across several sheets, as one into a sheet of this workbook; the importer keeps such formulas as
//!   their results, and points the others at the names the sheets got here;
//! * the cells of an array formula that covers several cells. calamine gives each of them the whole formula.
//!
//! Every read is bounds-checked: a malformed record ends the scan of its substream, never panics.

use crate::workbook::SheetError;
use std::collections::HashMap;
use std::io::{Cursor, Read};
use std::sync::Arc;

/// One `XTI` entry of the `EXTERNSHEET` record.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Xti {
    /// Index of the `SUPBOOK` record.
    pub supbook: u16,
    /// First sheet (BoundSheet index), negative for workbook-level and deleted sheets.
    pub first: i16,
    /// Last sheet.
    pub last: i16,
}

/// A 3D reference token of a formula, as stored.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Tok3d {
    /// `PtgRef3d`: XTI index, row and `ColRelU` (column in 14 bits, column-relative bit 14, row-relative bit 15).
    Ref { ixti: u16, row: u16, col: u16 },
    /// `PtgArea3d`: XTI index, first/last rows and `ColRelU` columns.
    Area {
        ixti: u16,
        rows: (u16, u16),
        cols: (u16, u16),
    },
}

/// The 3D tokens of one formula.
#[derive(Clone, Debug, Default)]
pub(crate) struct Formula3d {
    /// The tokens in formula order.
    pub toks: Vec<Tok3d>,
    /// False when a token the scanner does not know stopped it: later tokens are unknown.
    pub complete: bool,
    /// The cell keeps its result instead of a formula: it is one of several cells of an array formula (each would
    /// spill over the others), or its shared formula is not where the cell says it is.
    pub keep_result: bool,
}

/// What the scan learnt about one `BoundSheet8` entry.
#[derive(Clone, Debug, Default)]
pub(crate) struct BiffSheet {
    /// Cells calamine allocates for this sheet: the value grid plus the formula grid.
    pub dense: u64,
    /// `(row, col, xf)` of the value cells whose XF has a number format other than General.
    pub cell_xfs: Vec<(u32, u32, u16)>,
    /// `(row, col)` → the formula's 3D tokens (only formulas that have some, that could not be scanned or that are
    /// kept as their results). The cells of a shared formula share theirs.
    pub formulas_3d: Vec<((u32, u32), Arc<Formula3d>)>,
    /// At most this many bytes of formula tokens are decoded for the cells that use a shared or array formula.
    pub shared_bytes: u64,
}

/// The result of [`scan`].
#[derive(Clone, Debug, Default)]
pub(crate) struct BiffScan {
    /// BIFF8 (Excel 97 and later). Formula tokens are only scanned for BIFF8.
    pub biff8: bool,
    /// `BoundSheet8` entries in file order (the order of calamine's sheet metadata).
    pub sheets: Vec<BiffSheet>,
    /// Number format code per XF index (`None` for General).
    pub xf_formats: Vec<Option<String>>,
    /// `EXTERNSHEET` entries.
    pub xtis: Vec<Xti>,
    /// Index of the self-referencing `SUPBOOK` (references into this workbook), when there is one.
    pub internal_supbook: Option<u16>,
    /// Whether any `SUPBOOK` record was seen.
    pub has_supbooks: bool,
}

fn u16_at(d: &[u8], i: usize) -> Option<u16> {
    d.get(i..i + 2).map(|b| u16::from_le_bytes([b[0], b[1]]))
}

fn u32_at(d: &[u8], i: usize) -> Option<u32> {
    d.get(i..i + 4)
        .map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
}

/// Iterates `(type, data)` records; stops at the end of the stream or at a truncated record.
struct Records<'a> {
    s: &'a [u8],
    at: usize,
}

impl<'a> Iterator for Records<'a> {
    type Item = (u16, &'a [u8]);
    fn next(&mut self) -> Option<Self::Item> {
        let typ = u16_at(self.s, self.at)?;
        let len = usize::from(u16_at(self.s, self.at + 2)?);
        let data = self.s.get(self.at + 4..self.at + 4 + len)?;
        self.at += 4 + len;
        Some((typ, data))
    }
}

/// Reads the `Workbook` (BIFF8) or `Book` (BIFF5) stream of an OLE compound file.
fn workbook_stream(bytes: &[u8]) -> Result<Vec<u8>, SheetError> {
    let err =
        |e: &dyn std::fmt::Display| SheetError::Io(format!("could not read the spreadsheet: {e}"));
    let mut cf = cfb::CompoundFile::open(Cursor::new(bytes)).map_err(|e| err(&e))?;
    let name = if cf.is_stream("/Workbook") {
        "/Workbook"
    } else if cf.is_stream("/Book") {
        "/Book"
    } else {
        return Err(SheetError::Io(
            "could not read the spreadsheet: no workbook stream".into(),
        ));
    };
    let stream = cf.open_stream(name).map_err(|e| err(&e))?;
    let mut out = Vec::new();
    // A stream is never larger than the file that holds it.
    stream
        .take(bytes.len() as u64)
        .read_to_end(&mut out)
        .map_err(|e| err(&e))?;
    Ok(out)
}

/// Decodes the characters of an `XLUnicodeString` body (after `cch`): grbit, optional rich/ext headers, chars.
fn unicode_chars(d: &[u8], cch: usize) -> Option<String> {
    let grbit = *d.first()?;
    let mut i = 1;
    if grbit & 0x08 != 0 {
        i += 2; // cRun
    }
    if grbit & 0x04 != 0 {
        i += 4; // cbExtRst
    }
    if grbit & 0x01 != 0 {
        let raw = d.get(i..i + cch * 2)?;
        let units: Vec<u16> = raw
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        Some(String::from_utf16_lossy(&units))
    } else {
        Some(d.get(i..i + cch)?.iter().map(|&b| char::from(b)).collect())
    }
}

/// `FORMAT` record → (index, code).
fn parse_format(d: &[u8], biff8: bool) -> Option<(u16, String)> {
    let ifmt = u16_at(d, 0)?;
    let code = if biff8 {
        let cch = usize::from(u16_at(d, 2)?);
        unicode_chars(d.get(4..)?, cch)?
    } else {
        let cch = usize::from(*d.get(2)?);
        d.get(3..3 + cch)?.iter().map(|&b| char::from(b)).collect()
    };
    Some((ifmt, code))
}

/// Byte length of the token data after a ptg byte, or `None` for a token the scanner does not know.
fn ptg_len(ptg: u8, rest: &[u8]) -> Option<usize> {
    Some(match ptg {
        0x01 | 0x02 => 4,
        0x03..=0x16 => 0,
        0x17 => {
            let cch = usize::from(*rest.first()?);
            let high = rest.get(1)? & 0x01 != 0;
            2 + cch * if high { 2 } else { 1 }
        }
        0x19 => {
            let etpg = *rest.first()?;
            if etpg & 0x04 != 0 {
                let n = usize::from(u16_at(rest, 1)?) + 1;
                3 + 2 * n
            } else {
                3
            }
        }
        0x1C | 0x1D => 1,
        0x1E => 2,
        0x1F => 8,
        0x20..=0x7F => match (ptg & 0x1F) | 0x20 {
            // Classed tokens (reference/value/array class in bits 5–6): normalise to the 0x2X/0x3X form.
            0x20 => 7,                      // PtgArray
            0x21 | 0x29 => 2,               // PtgFunc, PtgMemFunc
            0x22 => 3,                      // PtgFuncVar
            0x23 | 0x24 | 0x2A | 0x2C => 4, // PtgName, PtgRef, PtgRefErr, PtgRefN
            0x25 | 0x2B | 0x2D => 8,        // PtgArea, PtgAreaErr, PtgAreaN
            0x26..=0x28 => 6,               // PtgMemArea, PtgMemErr, PtgMemNoMem
            0x39 | 0x3A | 0x3C => 6,        // PtgNameX, PtgRef3d, PtgRefErr3d
            0x3B | 0x3D => 10,              // PtgArea3d, PtgAreaErr3d
            _ => return None,
        },
        _ => return None,
    })
}

/// Scans a BIFF8 `rgce` for 3D reference tokens.
pub(crate) fn scan_rgce(mut rgce: &[u8]) -> Formula3d {
    let mut out = Formula3d::default();
    while let Some((&ptg, rest)) = rgce.split_first() {
        let Some(len) = ptg_len(ptg, rest) else {
            return out;
        };
        let Some(data) = rest.get(..len) else {
            return out;
        };
        if (0x20..=0x7F).contains(&ptg) {
            match (ptg & 0x1F) | 0x20 {
                0x3A => out.toks.push(Tok3d::Ref {
                    ixti: u16_at(data, 0).unwrap_or(0),
                    row: u16_at(data, 2).unwrap_or(0),
                    col: u16_at(data, 4).unwrap_or(0),
                }),
                0x3B => out.toks.push(Tok3d::Area {
                    ixti: u16_at(data, 0).unwrap_or(0),
                    rows: (u16_at(data, 2).unwrap_or(0), u16_at(data, 4).unwrap_or(0)),
                    cols: (u16_at(data, 6).unwrap_or(0), u16_at(data, 8).unwrap_or(0)),
                }),
                _ => {}
            }
        }
        rgce = &rest[len..];
    }
    out.complete = true;
    out
}

/// Bounding box of positions, as the number of cells of the dense grid built from them.
#[derive(Default)]
struct Bbox(Option<(u32, u32, u32, u32)>);

impl Bbox {
    fn add(&mut self, r: u32, c: u32) {
        self.0 = Some(match self.0 {
            None => (r, c, r, c),
            Some((r0, c0, r1, c1)) => (r0.min(r), c0.min(c), r1.max(r), c1.max(c)),
        });
    }
    fn area(&self) -> u64 {
        self.0.map_or(0, |(r0, c0, r1, c1)| {
            u64::from(r1 - r0 + 1) * u64::from(c1 - c0 + 1)
        })
    }
}

/// A `ShrFmla` or `Array` record: the cells it covers and its formula.
struct SharedFormula {
    rows: (u32, u32),
    cols: (u32, u32),
    f3d: Arc<Formula3d>,
    len: u64,
}

impl SharedFormula {
    fn covers(&self, (r, c): (u32, u32)) -> bool {
        (self.rows.0..=self.rows.1).contains(&r) && (self.cols.0..=self.cols.1).contains(&c)
    }

    /// Cells in its range.
    fn area(&self) -> u64 {
        let span = |(a, b): (u32, u32)| u64::from(b.saturating_sub(a)) + 1;
        span(self.rows) * span(self.cols)
    }
}

/// Reads a `ShrFmla` or `Array` record: `RefU` (first/last row, first/last column), then the formula at `offset`.
fn shared_formula(d: &[u8], offset: usize, array: bool, biff8: bool) -> Option<SharedFormula> {
    let rows = (u32::from(u16_at(d, 0)?), u32::from(u16_at(d, 2)?));
    let cols = (u32::from(*d.get(4)?), u32::from(*d.get(5)?));
    let cce = usize::from(u16_at(d, offset)?);
    let start = offset + 2;
    let rgce = d.get(start..(start + cce).min(d.len())).unwrap_or(&[]);
    // Before BIFF8 the tokens have another layout: the importer keeps formulas with sheet references as results.
    let mut f3d = if biff8 {
        scan_rgce(rgce)
    } else {
        Formula3d {
            complete: true,
            ..Formula3d::default()
        }
    };
    f3d.keep_result = array && (rows.0 != rows.1 || cols.0 != cols.1);
    Some(SharedFormula {
        rows,
        cols,
        f3d: Arc::new(f3d),
        len: rgce.len() as u64,
    })
}

fn scan_sheet(stream: &[u8], pos: usize, scan: &BiffScan, sheet: &mut BiffSheet) {
    let Some(body) = stream.get(pos..) else {
        return;
    };
    let mut values = Bbox::default();
    let mut formulas = Bbox::default();
    // Shared and array formulas by the cell whose record they follow, and the cells that use one: `(cell, that cell)`.
    let mut shared: HashMap<(u32, u32), SharedFormula> = HashMap::new();
    let mut shared_cells: Vec<((u32, u32), (u32, u32))> = Vec::new();
    // `(cells covered, formula length)` of every such record.
    let mut repeats: Vec<(u64, u64)> = Vec::new();
    let mut last_formula = (0, 0);
    let mut seen_bof = false;
    let mut depth = 0usize;
    let fmt_of = |xf: u16| {
        scan.xf_formats
            .get(usize::from(xf))
            .is_some_and(Option::is_some)
    };
    for (typ, d) in (Records { s: body, at: 0 }) {
        if depth > 0 {
            match typ {
                0x0809 => depth += 1,
                0x000A => depth -= 1,
                _ => {}
            }
            continue;
        }
        let rc = || {
            Some((
                u32::from(u16_at(d, 0)?),
                u32::from(u16_at(d, 2)?),
                u16_at(d, 4)?,
            ))
        };
        match typ {
            0x0809 => {
                if seen_bof {
                    depth += 1;
                } else {
                    seen_bof = true;
                }
            }
            0x000A => break,
            // Number, Label, RString, BoolErr, Rk, LabelSst.
            0x0203 | 0x0204 | 0x00D6 | 0x0205 | 0x027E | 0x00FD => {
                if let Some((r, c, xf)) = rc() {
                    values.add(r, c);
                    if fmt_of(xf) {
                        sheet.cell_xfs.push((r, c, xf));
                    }
                }
            }
            // MulRk: row, first column, (xf, rk) × n, last column.
            0x00BD => {
                if let (Some(r), Some(c0)) = (u16_at(d, 0), u16_at(d, 2)) {
                    let n = d.len().saturating_sub(6) / 6;
                    for i in 0..n {
                        let c = u32::from(c0) + i as u32;
                        values.add(u32::from(r), c);
                        if let Some(xf) = u16_at(d, 4 + i * 6)
                            && fmt_of(xf)
                        {
                            sheet.cell_xfs.push((u32::from(r), c, xf));
                        }
                    }
                }
            }
            // Formula.
            0x0006 => {
                if let Some((r, c, xf)) = rc() {
                    values.add(r, c);
                    formulas.add(r, c);
                    if fmt_of(xf) {
                        sheet.cell_xfs.push((r, c, xf));
                    }
                    last_formula = (r, c);
                    let cce = usize::from(u16_at(d, 20).unwrap_or(0));
                    let rgce = d.get(22..(22 + cce).min(d.len())).unwrap_or(&[]);
                    if rgce.first() == Some(&0x01) {
                        // PtgExp: the formula is in the record that follows the named cell's.
                        let at = |i| u32::from(u16_at(rgce, i).unwrap_or(u16::MAX));
                        shared_cells.push(((r, c), (at(1), at(3))));
                    } else if scan.biff8 && !rgce.is_empty() {
                        let f = scan_rgce(rgce);
                        if !f.toks.is_empty() || !f.complete {
                            sheet.formulas_3d.push(((r, c), Arc::new(f)));
                        }
                    }
                }
            }
            // ShrFmla, Array.
            0x04BC | 0x0221 => {
                let array = typ == 0x0221;
                let offset = if array { 12 } else { 8 };
                if let Some(f) = shared_formula(d, offset, array, scan.biff8) {
                    repeats.push((f.area(), f.len));
                    shared.insert(last_formula, f);
                }
            }
            _ => {}
        }
    }
    let kept = Arc::new(Formula3d {
        keep_result: true,
        ..Formula3d::default()
    });
    // calamine takes any record whose range holds the cell, whatever the cell says: count each record for every cell
    // it could be used by.
    let users = shared_cells.len() as u64;
    sheet.shared_bytes = repeats.iter().fold(0, |sum: u64, (area, len)| {
        sum.saturating_add((*area).min(users).saturating_mul(*len))
    });
    for (cell, anchor) in shared_cells {
        match shared.get(&anchor).filter(|f| f.covers(cell)) {
            Some(f) if f.f3d.keep_result || !f.f3d.toks.is_empty() || !f.f3d.complete => {
                sheet.formulas_3d.push((cell, f.f3d.clone()));
            }
            Some(_) => {}
            None => sheet.formulas_3d.push((cell, kept.clone())),
        }
    }
    sheet.dense = values.area().saturating_add(formulas.area());
}

/// Scans an `.xls` file: sheets, number formats, the dense area calamine would allocate and 3D formula tokens.
pub(crate) fn scan(bytes: &[u8]) -> Result<BiffScan, SheetError> {
    let stream = workbook_stream(bytes)?;
    let mut out = BiffScan::default();
    let mut formats: HashMap<u16, String> = HashMap::new();
    let mut xf_ifmt: Vec<u16> = Vec::new();
    let mut positions: Vec<usize> = Vec::new();
    let mut supbooks = 0u16;
    let mut first_bof = true;
    for (typ, d) in (Records { s: &stream, at: 0 }) {
        match typ {
            0x0809 if first_bof => {
                first_bof = false;
                out.biff8 = u16_at(d, 0) == Some(0x0600);
            }
            0x002F => {
                return Err(SheetError::Io(
                    "the spreadsheet is password-protected".into(),
                ));
            }
            0x041E => {
                if let Some((i, code)) = parse_format(d, out.biff8) {
                    formats.insert(i, code);
                }
            }
            0x00E0 => xf_ifmt.push(u16_at(d, 2).unwrap_or(0)),
            0x0085 => {
                positions.push(u32_at(d, 0).map_or(usize::MAX, |p| p as usize));
                out.sheets.push(BiffSheet::default());
            }
            0x01AE => {
                out.has_supbooks = true;
                // A self-referencing SUPBOOK has cch = 0x0401.
                if u16_at(d, 2) == Some(0x0401) && out.internal_supbook.is_none() {
                    out.internal_supbook = Some(supbooks);
                }
                supbooks = supbooks.saturating_add(1);
            }
            0x0017 if out.biff8 => {
                let n = usize::from(u16_at(d, 0).unwrap_or(0));
                out.xtis.extend(
                    d.get(2..)
                        .unwrap_or(&[])
                        .chunks_exact(6)
                        .take(n)
                        .map(|x| Xti {
                            supbook: u16::from_le_bytes([x[0], x[1]]),
                            first: i16::from_le_bytes([x[2], x[3]]),
                            last: i16::from_le_bytes([x[4], x[5]]),
                        }),
                );
            }
            0x000A => break,
            _ => {}
        }
    }
    out.xf_formats = xf_ifmt
        .iter()
        .map(|i| {
            let code = formats
                .get(i)
                .cloned()
                .or_else(|| crate::numfmt::builtin_format(u32::from(*i)).map(str::to_string))?;
            (!code.is_empty() && !code.eq_ignore_ascii_case("general")).then_some(code)
        })
        .collect();
    let mut sheets = std::mem::take(&mut out.sheets);
    for (sheet, pos) in sheets.iter_mut().zip(positions) {
        scan_sheet(&stream, pos, &out, sheet);
    }
    out.sheets = sheets;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rgce_scanner_finds_3d_tokens_in_order() {
        // =Budget!B4+SUM(Budget!B2:B3): PtgRef3d, PtgArea3d, PtgFuncVar SUM, PtgAdd.
        let rgce = [
            0x5A, 0x00, 0x00, 0x03, 0x00, 0x01, 0xC0, // Ref3d ixti 0, row 3, col B relative
            0x3B, 0x01, 0x00, 0x01, 0x00, 0x02, 0x00, 0x01, 0xC0, 0x01,
            0xC0, // Area3d ixti 1, rows 1..2, col B
            0x22, 0x01, 0x04, 0x00, // FuncVar SUM, 1 arg
            0x03, // add
        ];
        let f = scan_rgce(&rgce);
        assert!(f.complete);
        assert_eq!(
            f.toks,
            vec![
                Tok3d::Ref {
                    ixti: 0,
                    row: 3,
                    col: 0xC001
                },
                Tok3d::Area {
                    ixti: 1,
                    rows: (1, 2),
                    cols: (0xC001, 0xC001)
                }
            ]
        );
        // An unknown token stops the scan and marks it incomplete.
        let f = scan_rgce(&[0x5A, 0, 0, 3, 0, 1, 0xC0, 0x18, 1, 2, 3]);
        assert!(!f.complete);
        assert_eq!(f.toks.len(), 1);
        // Truncated data never panics.
        assert!(!scan_rgce(&[0x3B, 0x01]).complete);
    }

    #[test]
    fn records_stop_at_truncation() {
        let s = [0x09, 0x08, 0x02, 0x00, 0x00, 0x06, 0x0A, 0x00, 0x05];
        let v: Vec<_> = Records { s: &s, at: 0 }.collect();
        assert_eq!(v.len(), 1);
    }
}
