//! A small BIFF (Excel 97–2003 `.xls`) record scanner that runs before and alongside calamine.
//!
//! calamine materialises every sheet of an `.xls` file as dense grids when the reader is created, and reserves
//! whatever area a sheet's `DIMENSIONS` record claims. Two cells at `A1` and `IV65536` are 16.7 million slots, about
//! 2 GB of memory, from a 6 KB file. [`scan`] walks the records first (no allocation proportional to the claimed
//! area) so the importer can refuse such files before calamine sees them.
//!
//! The same pass collects what calamine drops or gets wrong:
//! * the number format of every value cell (XF → FORMAT), so dates, percentages and currency keep their formats;
//! * the 3D reference tokens (`PtgRef3d`, `PtgArea3d`) of each formula. calamine 0.38 decodes their column field
//!   and sheet index incorrectly (`=Budget!B4` comes out as `=Budget!E$4`); the importer re-renders them.
//!
//! Every read is bounds-checked: a malformed record ends the scan of its substream, never panics.

use crate::workbook::SheetError;
use std::io::{Cursor, Read};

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
}

/// What the scan learnt about one `BoundSheet8` entry.
#[derive(Clone, Debug, Default)]
pub(crate) struct BiffSheet {
    /// Cells calamine allocates for this sheet: the `DIMENSIONS` reservation or the value grid (whichever is
    /// larger), plus the formula grid.
    pub dense: u64,
    /// `(row, col, xf)` of the value cells whose XF has a number format other than General.
    pub cell_xfs: Vec<(u32, u32, u16)>,
    /// `(row, col)` → the formula's 3D tokens (only formulas that have some, or that could not be scanned).
    pub formulas_3d: Vec<((u32, u32), Formula3d)>,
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

/// The area calamine reserves for a `DIMENSIONS` record (mirrors its arithmetic, wrap-around included).
fn dimensions_area(d: &[u8]) -> u64 {
    let (rf, rl, mut cf, cl) = match d.len() {
        10 => (
            u32::from(u16_at(d, 0).unwrap_or(0)),
            u32::from(u16_at(d, 2).unwrap_or(0)),
            u32::from(u16_at(d, 4).unwrap_or(0)),
            u32::from(u16_at(d, 6).unwrap_or(0)),
        ),
        14 | 16 => (
            u32_at(d, 0).unwrap_or(0),
            u32_at(d, 4).unwrap_or(0),
            u32::from(u16_at(d, 8).unwrap_or(0)),
            u32::from(u16_at(d, 10).unwrap_or(0)),
        ),
        _ => return 0,
    };
    if cf > 0xFF || cl < cf {
        cf = 0;
    }
    let (start, end) = if rl >= 1 && cl >= 1 {
        ((rf, cf), (rl - 1, cl - 1))
    } else {
        ((rf, cf), (rf, cf))
    };
    let rows = u64::from(end.0.wrapping_sub(start.0).wrapping_add(1));
    let cols = u64::from(end.1.wrapping_sub(start.1).wrapping_add(1));
    if rows == 0 || cols == 0 {
        // Wrapped to zero: calamine computes 2^32 here.
        return u64::MAX;
    }
    rows.saturating_mul(cols)
}

fn scan_sheet(stream: &[u8], pos: usize, scan: &BiffScan, sheet: &mut BiffSheet) {
    let Some(body) = stream.get(pos..) else {
        return;
    };
    let mut values = Bbox::default();
    let mut formulas = Bbox::default();
    let mut reserved = 0u64;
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
            0x0200 => reserved = reserved.max(dimensions_area(d)),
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
                    if scan.biff8
                        && let Some(cce) = u16_at(d, 20)
                    {
                        let end = (22 + usize::from(cce)).min(d.len());
                        let f = scan_rgce(d.get(22..end).unwrap_or(&[]));
                        if !f.toks.is_empty() || !f.complete {
                            sheet.formulas_3d.push(((r, c), f));
                        }
                    }
                }
            }
            _ => {}
        }
    }
    sheet.dense = reserved.max(values.area()).saturating_add(formulas.area());
}

/// Scans an `.xls` file: sheets, number formats, the dense area calamine would allocate and 3D formula tokens.
pub(crate) fn scan(bytes: &[u8]) -> Result<BiffScan, SheetError> {
    let stream = workbook_stream(bytes)?;
    let mut out = BiffScan::default();
    let mut formats: std::collections::HashMap<u16, String> = std::collections::HashMap::new();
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
    fn dimensions_area_mirrors_calamine() {
        let mut d = Vec::new();
        d.extend_from_slice(&0u32.to_le_bytes());
        d.extend_from_slice(&65536u32.to_le_bytes());
        d.extend_from_slice(&0u16.to_le_bytes());
        d.extend_from_slice(&256u16.to_le_bytes());
        d.extend_from_slice(&0u16.to_le_bytes());
        assert_eq!(dimensions_area(&d), 65536 * 256);
        // rwMic above rwMac wraps around in calamine: refused as huge.
        let mut bad = Vec::new();
        bad.extend_from_slice(&10u32.to_le_bytes());
        bad.extend_from_slice(&2u32.to_le_bytes());
        bad.extend_from_slice(&0u16.to_le_bytes());
        bad.extend_from_slice(&1u16.to_le_bytes());
        bad.extend_from_slice(&0u16.to_le_bytes());
        assert!(dimensions_area(&bad) > 1_000_000_000);
    }

    #[test]
    fn records_stop_at_truncation() {
        let s = [0x09, 0x08, 0x02, 0x00, 0x00, 0x06, 0x0A, 0x00, 0x05];
        let v: Vec<_> = Records { s: &s, at: 0 }.collect();
        assert_eq!(v.len(), 1);
    }
}
