//! Editing tools: fill (copy / series), sort, copy & paste (TSV and internal clip), find & replace, and the
//! workbook linter behind `sheet_lint`.

use super::lists::ListSpec;
use super::objects::current_region;
use super::ops::{CellData, EditOutcome, Op};
use super::sheet::{CellInput, Formula, Sheet};
use super::style::CellStyle;
use super::{ColumnRules, ParsedInput, SheetError, Workbook, parse_input_with};
use crate::address::{Rect, SheetId, format_rect};
use crate::ast::{Expr, RefTarget};
use crate::printer::print_excel;
use crate::value::{ErrorKind, Value, parse_number_text, sort_cmp};
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::sync::Arc;

/// Fill mode.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FillMode {
    /// Extend numeric/date/text-number series.
    Series,
    /// Repeat the source.
    Copy,
}

/// Paste mode.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PasteMode {
    /// Content and formats.
    All,
    /// Values only.
    Values,
    /// Formats only.
    Formats,
    /// Formulas (inputs) only.
    Formulas,
}

/// A sort key.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SortKey {
    /// Absolute column index.
    pub col: u32,
    /// Descending?
    pub desc: bool,
}

/// Copy result (IPC `sheet_copy`).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CopyResult {
    /// Tab-separated display values.
    pub tsv: String,
    /// Minimal HTML table.
    pub html: String,
    /// Internal clip (JSON) preserving formulas and styles.
    pub clip: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct ClipCell {
    r: u32,
    c: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    input: Option<String>,
    #[serde(default)]
    value: Value,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    style: Option<CellStyle>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Clip {
    v: u32,
    rows: u32,
    cols: u32,
    origin: (u32, u32),
    cells: Vec<ClipCell>,
    /// The sheet row of each copied row, when a filter hid some between them.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    from_rows: Vec<u32>,
    /// Merged blocks, from the top-left cell.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    merges: Vec<Rect>,
    /// Dropdown lists, from the top-left cell.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    lists: Vec<ListSpec>,
}

/// A lint finding (IPC `sheet_lint` item).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LintFinding {
    /// Stable id.
    pub id: String,
    /// Sheet.
    pub sheet_id: SheetId,
    /// Affected cells.
    pub rect: Rect,
    /// Rule id.
    pub rule: String,
    /// Message.
    pub message: String,
    /// Suggested fix.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fix: Option<String>,
}

/// Most cells one pasted block is repeated over.
const MAX_REPEATED_PASTE: u64 = 100_000;

fn html_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn tsv_field(s: &str) -> String {
    if s.contains(['\t', '\n', '"', '\r']) {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s.to_string()
    }
}

/// Parse TSV (Excel clipboard flavour, with quoted fields).
pub fn parse_tsv(s: &str) -> Vec<Vec<String>> {
    let mut rows = Vec::new();
    let mut row = Vec::new();
    let mut field = String::new();
    let mut in_q = false;
    let mut chars = s.chars().peekable();
    let mut at_start = true;
    while let Some(c) = chars.next() {
        if in_q {
            if c == '"' {
                if chars.peek() == Some(&'"') {
                    field.push('"');
                    chars.next();
                } else {
                    in_q = false;
                }
            } else {
                field.push(c);
            }
            continue;
        }
        match c {
            '"' if at_start => in_q = true,
            '\t' => {
                row.push(std::mem::take(&mut field));
                at_start = true;
                continue;
            }
            '\r' => {}
            '\n' => {
                row.push(std::mem::take(&mut field));
                rows.push(std::mem::take(&mut row));
                at_start = true;
                continue;
            }
            c => field.push(c),
        }
        at_start = false;
    }
    if !field.is_empty() || !row.is_empty() {
        row.push(field);
        rows.push(row);
    }
    rows
}

pub(super) fn translated(f: &Formula, dr: i64, dc: i64) -> Formula {
    let mut nf = f.clone();
    nf.expr.translate(dr, dc);
    nf
}

/// Lower case, one character at a time (`str::to_lowercase` looks at a final sigma's neighbours, so what is found and
/// what is replaced could differ).
fn lower(text: &str) -> String {
    text.chars().flat_map(char::to_lowercase).collect()
}

/// `text` with every `query` replaced, whatever its case. Positions are kept in the original text: a lower-case copy
/// can be longer or shorter (`İ` grows by a byte, `ẞ` shrinks), and cutting the text by the copy's positions took the
/// wrong letters or none.
fn replace_any_case(text: &str, query: &str, replacement: &str) -> String {
    let query: Vec<char> = query.chars().flat_map(char::to_lowercase).collect();
    // Each lower-case character with where its source character starts and ends.
    let folded: Vec<(char, usize, usize)> = text
        .char_indices()
        .flat_map(|(i, c)| c.to_lowercase().map(move |l| (l, i, i + c.len_utf8())))
        .collect();
    let mut out = String::new();
    let (mut from, mut i) = (0, 0);
    while !query.is_empty() && i + query.len() <= folded.len() {
        let end = i + query.len();
        // Whole characters only: `i` is no match inside the two halves of `İ`.
        let whole = (i == 0 || folded[i - 1].1 != folded[i].1)
            && folded.get(end).is_none_or(|n| n.1 != folded[end - 1].1);
        if whole && folded[i..end].iter().map(|f| f.0).eq(query.iter().copied()) {
            out.push_str(&text[from..folded[i].1]);
            out.push_str(replacement);
            from = folded[end - 1].2;
            i = end;
        } else {
            i += 1;
        }
    }
    out.push_str(&text[from..]);
    out
}

impl Workbook {
    /// Sort the rows of a rectangle by key columns. Formulas move with their rows.
    ///
    /// Whole rows of the table move, never a column out of its rows: a single cell sorts the table around it, and a
    /// selection narrower than its table takes the table's other columns along. `only` sorts exactly the selected
    /// columns. A heading row stays on top, whether or not the caller saw one.
    pub fn sort_range(
        &mut self,
        sheet: SheetId,
        rect: Rect,
        keys: &[SortKey],
        has_header: bool,
        only: bool,
    ) -> Result<EditOutcome, SheetError> {
        let s = self
            .sheet(sheet)
            .ok_or_else(|| SheetError::NotFound(format!("sheet {sheet}")))?;
        let key = keys.first().map_or(rect.c0, |k| k.col);
        let (block, has_header) = self.sort_block(s, rect, key, has_header);
        let rect = if only {
            Rect {
                c0: rect.c0,
                c1: rect.c1.min(block.c1),
                ..block
            }
        } else {
            block
        };
        if keys.is_empty() || keys.iter().any(|k| k.col < rect.c0 || k.col > rect.c1) {
            return Err(SheetError::Invalid(
                "sort keys must be inside the range".into(),
            ));
        }
        let r0 = if has_header { rect.r0 + 1 } else { rect.r0 };
        if r0 > rect.r1 {
            return self.transact("Sort", None, vec![]);
        }
        let mut order: Vec<u32> = (r0..=rect.r1).collect();
        order.sort_by(|a, b| {
            for k in keys {
                let va = s.value_at(*a, k.col);
                let vb = s.value_at(*b, k.col);
                let o = match (va.is_empty(), vb.is_empty()) {
                    (true, true) => Ordering::Equal,
                    (true, false) => Ordering::Greater,
                    (false, true) => Ordering::Less,
                    _ => {
                        let o = sort_cmp(&va, &vb);
                        if k.desc { o.reverse() } else { o }
                    }
                };
                if o != Ordering::Equal {
                    return o;
                }
            }
            Ordering::Equal
        });
        let mut ops = Vec::new();
        for (i, &src_row) in order.iter().enumerate() {
            let dst = r0 + i as u32;
            if dst == src_row {
                continue;
            }
            for c in rect.c0..=rect.c1 {
                let data = s.cell(src_row, c).map(|cell| {
                    let input = match &cell.input {
                        CellInput::Formula(f) => CellInput::Formula(Arc::new(translated(
                            f,
                            dst as i64 - src_row as i64,
                            0,
                        ))),
                        other => other.clone(),
                    };
                    CellData {
                        input,
                        style: cell.style,
                        value: cell.value.clone(),
                    }
                });
                ops.push(Op::Cell {
                    sheet,
                    row: dst,
                    col: c,
                    data,
                });
            }
        }
        let mut out = self.transact("Sort", None, ops)?;
        out.area = Some(Rect { r0, ..rect });
        Ok(out)
    }

    /// The rows a sort moves for the cells `rect` (cut to the used area), and whether the first of them is a heading.
    /// Whole columns mean their table: the longest one in the key column, so a title above it stays put.
    fn sort_block(&self, s: &Sheet, rect: Rect, key: u32, has_header: bool) -> (Rect, bool) {
        let (rows, cols) = s.extent();
        if rows == 0 || rect.r0 >= rows || rect.c0 >= cols {
            return (rect, has_header);
        }
        let used = Rect {
            r1: rect.r1.min(rows - 1),
            c1: rect.c1.min(cols - 1),
            ..rect
        };
        if rect.r0 == rect.r1 && rect.c0 == rect.c1 {
            let region = current_region(s, rect.r0, rect.c0);
            return (region, self.looks_like_header(s, region));
        }
        let filled = |c: u32, r0: u32| (r0..=used.r1).find(|r| !s.value_at(*r, c).is_empty());
        let whole = rect.r0 == 0 && rect.r1 == crate::limits::MAX_ROWS - 1;
        let table = if whole {
            let mut best: Option<Rect> = None;
            let mut from = 0;
            while let Some(r) = filled(key, from) {
                let t = current_region(s, r, key);
                if best.is_none_or(|b| t.rows() > b.rows()) {
                    best = Some(t);
                }
                from = t.r1.max(r) + 1;
            }
            best
        } else {
            (used.c0..=used.c1)
                .filter_map(|c| filled(c, used.r0).map(|r| (r, c)))
                .min()
                .map(|(r, c)| current_region(s, r, c))
        };
        let Some(table) = table else {
            return (used, has_header);
        };
        let block = Rect {
            r0: if whole { table.r0 } else { used.r0 },
            r1: if whole { table.r1 } else { used.r1 },
            c0: used.c0.min(table.c0),
            c1: used.c1.max(table.c1),
        };
        // Selected from the top of the table: its first row may be a heading.
        let heading = block.r0 == table.r0 && self.looks_like_header(s, table);
        (block, has_header || heading)
    }

    /// Copy a rectangle.
    pub fn copy_range(&self, sheet: SheetId, rect: Rect) -> Result<CopyResult, SheetError> {
        let s = self
            .sheet(sheet)
            .ok_or_else(|| SheetError::NotFound(format!("sheet {sheet}")))?;
        if rect.area() > 2_000_000 {
            return Err(SheetError::TooLarge("copy area".into()));
        }
        // Rows a filter hides aren't copied: the person can't see them.
        let hidden = self.hidden_rows(s);
        let rows: Vec<u32> = (rect.r0..=rect.r1)
            .filter(|r| !hidden.contains(*r))
            .collect();
        let mut tsv = String::new();
        let mut html = String::from("<table>");
        for &r in &rows {
            html.push_str("<tr>");
            for c in rect.c0..=rect.c1 {
                let d = self.display(sheet, r, c);
                if c > rect.c0 {
                    tsv.push('\t');
                }
                tsv.push_str(&tsv_field(&d));
                html.push_str("<td>");
                html.push_str(&html_escape(&d));
                html.push_str("</td>");
            }
            html.push_str("</tr>");
            if Some(&r) != rows.last() {
                tsv.push('\n');
            }
        }
        html.push_str("</table>");
        let mut cells = Vec::new();
        let compact = rows.len() < rect.rows() as usize;
        let place = |r: u32| r - rect.r0 - hidden.count(rect.r0, r);
        s.for_each_cell(&rect, |r, c, cell| {
            if hidden.contains(r) {
                return;
            }
            cells.push(ClipCell {
                r: place(r),
                c: c - rect.c0,
                input: Some(self.input_text_raw(cell)).filter(|x| !x.is_empty()),
                value: cell.shown().clone(),
                style: Some(self.styles.get(cell.style).clone()).filter(|x| !x.is_default()),
            });
        });
        let clip = Clip {
            v: 1,
            rows: rows.len() as u32,
            cols: rect.cols(),
            origin: (rect.r0, rect.c0),
            cells,
            merges: s
                .merges
                .iter()
                .filter(|m| m.intersection(&rect) == Some(**m) && hidden.count(m.r0, m.r1) == 0)
                .map(|m| Rect::new(place(m.r0), m.c0 - rect.c0, place(m.r1), m.c1 - rect.c0))
                .collect(),
            lists: s
                .lists
                .iter()
                .filter_map(|l| {
                    let r = l.rect.intersection(&rect)?;
                    // (The rows of the block that show, so a list that lies between hidden rows stays in place.)
                    let shown: Vec<u32> = (r.r0..=r.r1).filter(|r| !hidden.contains(*r)).collect();
                    let (a, b) = (*shown.first()?, *shown.last()?);
                    Some(ListSpec {
                        rect: Rect::new(place(a), r.c0 - rect.c0, place(b), r.c1 - rect.c0),
                        ..self.list_spec(l)
                    })
                })
                .collect(),
            from_rows: if compact { rows } else { Vec::new() },
        };
        Ok(CopyResult {
            tsv,
            html,
            clip: serde_json::to_string(&clip).unwrap_or_default(),
        })
    }

    /// Where copies of a pasted block of `rows` × `cols` go: once at `at`, or side by side over all of `over` (the
    /// selected cells) when that is a whole number of blocks, as in Excel. A single row is not repeated into rows a
    /// filter hides.
    fn paste_places(
        &self,
        sheet: SheetId,
        at: (u32, u32),
        (rows, cols): (u32, u32),
        over: Option<Rect>,
    ) -> (Vec<(u32, u32)>, Rect) {
        let end = |a: u32, n: u32| a.saturating_add(n - 1);
        let once = (
            vec![at],
            Rect::new(at.0, at.1, end(at.0, rows), end(at.1, cols)),
        );
        let Some(over) = over else {
            return once;
        };
        let bigger = over.rows() > rows || over.cols() > cols;
        let whole = over.rows().is_multiple_of(rows) && over.cols().is_multiple_of(cols);
        if (over.r0, over.c0) != at || !bigger || !whole || over.area() > MAX_REPEATED_PASTE {
            return once;
        }
        let hidden = self
            .sheet(sheet)
            .map(|s| self.hidden_rows(s))
            .unwrap_or_default();
        if rows > 1 && hidden.count(over.r0, over.r1) > 0 {
            return once;
        }
        let places = (over.r0..=over.r1)
            .step_by(rows as usize)
            .filter(|r| !hidden.contains(*r))
            .flat_map(|r| {
                (over.c0..=over.c1)
                    .step_by(cols as usize)
                    .map(move |c| (r, c))
            })
            .collect();
        (places, over)
    }

    /// Paste at a position from an internal clip or TSV text. `over`: the selected cells, which the block repeats to
    /// fill when it fits them a whole number of times.
    pub fn paste(
        &mut self,
        sheet: SheetId,
        at: (u32, u32),
        clip: Option<&str>,
        tsv: Option<&str>,
        mode: PasteMode,
        over: Option<Rect>,
    ) -> Result<EditOutcome, SheetError> {
        if self.sheet(sheet).is_none() {
            return Err(SheetError::NotFound(format!("sheet {sheet}")));
        }
        let mut ops = Vec::new();
        let mut area = None;
        if let Some(c) = clip.and_then(|c| serde_json::from_str::<Clip>(c).ok()) {
            if c.rows == 0 || c.cols == 0 {
                return self.transact("Paste", None, vec![]);
            }
            let (places, all) = self.paste_places(sheet, at, (c.rows, c.cols), over);
            Self::check_coord(all.r1, all.c1)?;
            area = Some(all);
            // Each formula moves from its own row (a filter may have left out rows between them).
            let from_row = |i: u32| {
                c.from_rows
                    .get(i as usize)
                    .copied()
                    .unwrap_or(c.origin.0.saturating_add(i))
            };
            let end = |a: u32, n: u32| a.saturating_add(n - 1);
            // Clear the target area first for "all" pastes (cells absent from the clip are blank).
            if mode == PasteMode::All {
                let s = self
                    .sheet(sheet)
                    .ok_or_else(|| SheetError::NotFound(format!("sheet {sheet}")))?;
                let mut merges = s.merges.clone();
                let mut lists = s.lists.clone();
                for &p in &places {
                    let target = Rect::new(p.0, p.1, end(p.0, c.rows), end(p.1, c.cols));
                    if !lists.is_empty() || !c.lists.is_empty() {
                        lists = super::lists::cleared(&lists, &target);
                        lists.extend(c.lists.iter().filter_map(|l| {
                            let rect = Rect::new(
                                p.0.checked_add(l.rect.r0)?,
                                p.1.checked_add(l.rect.c0)?,
                                p.0.checked_add(l.rect.r1)?,
                                p.1.checked_add(l.rect.c1)?,
                            )
                            .intersection(&target)?;
                            self.list_from_spec(sheet, &ListSpec { rect, ..l.clone() })
                                .ok()
                        }));
                    }
                    s.for_each_cell(&target, |r, cc, _| {
                        ops.push(Op::Cell {
                            sheet,
                            row: r,
                            col: cc,
                            data: None,
                        })
                    });
                    merges.retain(|m| !m.intersects(&target));
                    merges.extend(c.merges.iter().filter_map(|m| {
                        let moved = Rect::new(
                            p.0.checked_add(m.r0)?,
                            p.1.checked_add(m.c0)?,
                            p.0.checked_add(m.r1)?,
                            p.1.checked_add(m.c1)?,
                        );
                        (moved.intersection(&target) == Some(moved)).then_some(moved)
                    }));
                }
                let lists = super::lists::joined(lists);
                if lists != s.lists && lists.len() <= super::lists::MAX_LISTS {
                    ops.push(Op::Lists { sheet, lists });
                }
                if merges != s.merges {
                    ops.push(Op::Merges { sheet, merges });
                }
            }
            for (&(r0, c0), cell) in places
                .iter()
                .flat_map(|p| c.cells.iter().map(move |cell| (p, cell)))
            {
                if cell.r >= c.rows || cell.c >= c.cols {
                    continue;
                }
                let (r, col) = (r0 + cell.r, c0 + cell.c);
                let dr = i64::from(r) - i64::from(from_row(cell.r));
                let dc = i64::from(c0) - i64::from(c.origin.1);
                let existing = self.sheet(sheet).and_then(|s| s.cell(r, col)).cloned();
                let style_id = match (&cell.style, mode) {
                    (_, PasteMode::Values | PasteMode::Formulas) => {
                        existing.as_ref().map(|e| e.style).unwrap_or(0)
                    }
                    (Some(st), _) => self.styles.intern(st.clone()),
                    (None, _) => 0,
                };
                let input = match mode {
                    PasteMode::Formats => existing
                        .as_ref()
                        .map(|e| e.input.clone())
                        .unwrap_or(CellInput::Value(Value::Empty)),
                    PasteMode::Values => CellInput::Value(cell.value.clone()),
                    PasteMode::All | PasteMode::Formulas => match cell
                        .input
                        .as_deref()
                        .map(|t| parse_input_with(t, self.date_rules()))
                    {
                        Some(ParsedInput::Formula(src)) => match self.compile(&src) {
                            Ok(f) => CellInput::Formula(Arc::new(translated(&f, dr, dc))),
                            Err(_) => CellInput::Value(Value::text(
                                cell.input.clone().unwrap_or_default(),
                            )),
                        },
                        Some(ParsedInput::Value(v, _)) => CellInput::Value(v),
                        _ => CellInput::Value(Value::Empty),
                    },
                };
                let value = match &input {
                    CellInput::Value(v) => v.clone(),
                    _ => Value::Empty,
                };
                ops.push(Op::Cell {
                    sheet,
                    row: r,
                    col,
                    data: Some(CellData {
                        input,
                        style: style_id,
                        value,
                    }),
                });
            }
        } else if let Some(t) = tsv {
            let rows = parse_tsv(t);
            let total: usize = rows.iter().map(|r| r.len()).sum();
            if total > 2_000_000 {
                return Err(SheetError::TooLarge("paste".into()));
            }
            // ZIP codes and long numbers keep their digits, and a column of dates is read in one order.
            let mut columns = ColumnRules::default();
            for row in &rows {
                columns.note(row);
            }
            let dates = self.date_rules();
            let width = rows.iter().map(Vec::len).max().unwrap_or(0) as u32;
            if rows.is_empty() || width == 0 {
                return self.transact("Paste", None, vec![]);
            }
            let (places, all) = self.paste_places(sheet, at, (rows.len() as u32, width), over);
            area = Some(all);
            for (&(r0, c0), (i, row)) in places
                .iter()
                .flat_map(|p| rows.iter().enumerate().map(move |row| (p, row)))
            {
                for (j, text) in row.iter().enumerate() {
                    let (r, c) = (r0.saturating_add(i as u32), c0.saturating_add(j as u32));
                    Self::check_coord(r, c)?;
                    let input = if text.is_empty() {
                        None
                    } else {
                        Some(text.as_str())
                    };
                    let read = if columns.is_code(j, text) {
                        let style = self
                            .sheet(sheet)
                            .and_then(|s| s.cell(r, c))
                            .map_or(0, |x| x.style);
                        let value = Value::text(text.trim());
                        Ok(Some(CellData {
                            input: CellInput::Value(value.clone()),
                            style,
                            value,
                        }))
                    } else {
                        self.cell_data_by_rules(sheet, r, c, input, columns.dates(j, dates))
                    };
                    // Pasted text is data: a leading '=' is treated as a formula only in formula mode.
                    let data = match read {
                        Ok(d) => d,
                        Err(_) => Some(CellData {
                            input: CellInput::Value(Value::text(text)),
                            style: 0,
                            value: Value::text(text),
                        }),
                    };
                    if mode == PasteMode::Formats {
                        continue;
                    }
                    ops.push(Op::Cell {
                        sheet,
                        row: r,
                        col: c,
                        data,
                    });
                }
            }
        }
        let mut out = self.transact("Paste", None, ops)?;
        out.area = area;
        Ok(out)
    }

    /// Find cells across the workbook.
    pub fn find(
        &self,
        query: &str,
        match_case: bool,
        whole_cell: bool,
        in_formulas: bool,
    ) -> Vec<(SheetId, u32, u32)> {
        let mut out = Vec::new();
        if query.is_empty() {
            return out;
        }
        let q = if match_case {
            query.to_string()
        } else {
            lower(query)
        };
        for s in &self.sheets {
            let mut hits: Vec<(u32, u32)> = Vec::new();
            for (&c, col) in &s.cols {
                for (&r, cell) in col {
                    if !cell.has_content() {
                        continue;
                    }
                    let text = if in_formulas {
                        self.input_text(cell)
                    } else {
                        self.format_display(cell.shown(), cell.style)
                    };
                    let t = if match_case { text } else { lower(&text) };
                    if (whole_cell && t == q) || (!whole_cell && t.contains(&q)) {
                        hits.push((r, c));
                    }
                }
            }
            hits.sort();
            out.extend(hits.into_iter().map(|(r, c)| (s.id, r, c)));
            if out.len() >= 10_000 {
                break;
            }
        }
        out
    }

    /// Replace text in cell inputs (literals and formulas). Returns the number of cells changed.
    pub fn replace(
        &mut self,
        query: &str,
        replacement: &str,
        match_case: bool,
        whole_cell: bool,
    ) -> Result<(usize, EditOutcome), SheetError> {
        if query.is_empty() {
            return Ok((0, EditOutcome::default()));
        }
        let hits = self.find(query, match_case, whole_cell, true);
        let mut edits: Vec<(SheetId, u32, u32, String)> = Vec::new();
        for (sid, r, c) in hits {
            let Some(cell) = self.sheet(sid).and_then(|s| s.cell(r, c)) else {
                continue;
            };
            let text = self.input_text(cell);
            let new = if whole_cell {
                replacement.to_string()
            } else if match_case {
                text.replace(query, replacement)
            } else {
                replace_any_case(&text, query, replacement)
            };
            if new != text {
                // A percent cell shows and takes percentages: 5% with 5 → 7 is 7%, not 700%.
                let new = self.percent_entry(cell.style, &new).into_owned();
                edits.push((sid, r, c, new));
            }
        }
        let mut ops = Vec::new();
        for (sid, r, c, text) in &edits {
            if let Ok(data) = self.cell_data_for_input(*sid, *r, *c, Some(text)) {
                ops.push(Op::Cell {
                    sheet: *sid,
                    row: *r,
                    col: *c,
                    data,
                });
            }
        }
        let n = ops.len();
        let out = self.transact("Replace", None, ops)?;
        Ok((n, out))
    }

    /// Values of a rectangle as rows of display-independent values (for "convert to database").
    pub fn rect_values(&self, sheet: SheetId, rect: Rect) -> Vec<Vec<Value>> {
        let Some(s) = self.sheet(sheet) else {
            return Vec::new();
        };
        (rect.r0..=rect.r1)
            .map(|r| (rect.c0..=rect.c1).map(|c| s.value_at(r, c)).collect())
            .collect()
    }

    /// Run the workbook linter (Spreadsheet Studio advisor rules).
    pub fn lint(&self) -> Vec<LintFinding> {
        let mut out = Vec::new();
        let mut used_names: rustc_hash::FxHashSet<String> = rustc_hash::FxHashSet::default();
        let mut volatile = 0usize;
        for s in &self.sheets {
            let mut push = |rule: &str, rect: Rect, message: String, fix: Option<String>| {
                out.push(LintFinding {
                    id: format!("{}:{}:{}", rule, s.id, format_rect(&rect)),
                    sheet_id: s.id,
                    rect,
                    rule: rule.to_string(),
                    message,
                    fix,
                });
            };
            for (&c, col) in &s.cols {
                for (&r, cell) in col {
                    let at = Rect::cell(r, c);
                    let a1 = format_rect(&at);
                    match &cell.input {
                        CellInput::Formula(f) => {
                            f.expr.walk(&mut |e| {
                                if let Expr::Name(n) = e {
                                    used_names.insert(n.to_uppercase());
                                }
                            });
                            if f.volatile {
                                volatile += 1;
                            }
                            let mut has_invalid = false;
                            let mut has_ref = false;
                            let mut has_const = false;
                            f.expr.walk(&mut |e| match e {
                                Expr::Ref(rf) if matches!(rf.target, RefTarget::Invalid) => {
                                    has_invalid = true
                                }
                                Expr::Ref(_) | Expr::Name(_) => has_ref = true,
                                Expr::Number(n)
                                    if *n != 0.0 && *n != 1.0 && *n != 100.0 && *n != 12.0 =>
                                {
                                    has_const = true
                                }
                                _ => {}
                            });
                            match cell.value.scalar() {
                                Value::Error(ErrorKind::Ref) => push(
                                    "ref_error",
                                    at,
                                    format!("{a1} shows #REF! — a referenced cell was deleted."),
                                    None,
                                ),
                                Value::Error(ErrorKind::Div0) => push(
                                    "div0",
                                    at,
                                    format!("{a1} divides by zero."),
                                    Some(format!("=IFERROR({},0)", print_excel(&f.expr, self))),
                                ),
                                Value::Error(ErrorKind::Circ) => push(
                                    "circular",
                                    at,
                                    format!("{a1} is part of a circular reference."),
                                    None,
                                ),
                                _ => {
                                    if has_invalid {
                                        push(
                                            "ref_error",
                                            at,
                                            format!("{a1} contains a #REF! reference."),
                                            None,
                                        );
                                    }
                                }
                            }
                            if has_ref && has_const {
                                push(
                                    "hardcoded_constant",
                                    at,
                                    format!(
                                        "{a1} mixes a hard-coded number into a formula; consider a named input cell."
                                    ),
                                    None,
                                );
                            }
                            // Inconsistent with the formulas directly above and below.
                            let sig = |row: u32| -> Option<String> {
                                match s.cell(row, c).map(|x| &x.input) {
                                    Some(CellInput::Formula(g)) => {
                                        Some(r1c1_signature(&g.expr, row, c, self))
                                    }
                                    _ => None,
                                }
                            };
                            if r > 0 {
                                let me = r1c1_signature(&f.expr, r, c, self);
                                if let (Some(up), Some(down)) = (sig(r - 1), sig(r + 1))
                                    && up == down
                                    && up != me
                                {
                                    push(
                                        "inconsistent_formula",
                                        at,
                                        format!("{a1} differs from the formulas above and below."),
                                        None,
                                    );
                                }
                            }
                        }
                        CellInput::Value(Value::Text(t)) if parse_number_text(t).is_some() => {
                            push(
                                "number_as_text",
                                at,
                                format!("{a1} is a number stored as text."),
                                Some(t.trim().to_string()),
                            );
                        }
                        _ => {}
                    }
                }
            }
            for m in &s.merges {
                let mut filled = 0;
                s.for_each_cell(m, |_, _, cell| {
                    if cell.has_content() {
                        filled += 1;
                    }
                });
                let (rows, _) = s.extent();
                if m.r0 > 0 && m.r1 + 1 < rows {
                    push(
                        "merged_in_data",
                        *m,
                        format!("Merged cells {} sit inside a data range.", format_rect(m)),
                        None,
                    );
                }
                let _ = filled;
            }
        }
        for n in self.names.values() {
            if !used_names.contains(&n.name.to_uppercase())
                && let Some(s) = self.sheets.first()
            {
                out.push(LintFinding {
                    id: format!("unused_name:{}", n.name),
                    sheet_id: s.id,
                    rect: Rect::cell(0, 0),
                    rule: "unused_name".into(),
                    message: format!("The name {} is not used by any formula.", n.name),
                    fix: None,
                });
            }
        }
        if volatile > 100
            && let Some(s) = self.sheets.first()
        {
            out.push(LintFinding {
                id: "volatile_heavy".into(),
                sheet_id: s.id,
                rect: Rect::cell(0, 0),
                rule: "volatile_heavy".into(),
                message: format!("{volatile} formulas use volatile functions (NOW, RAND, OFFSET, INDIRECT…), which recalculate on every change."),
                fix: None,
            });
        }
        out
    }
}

/// R1C1-style signature of a formula placed at `(row, col)` (relative references become offsets).
pub fn r1c1_signature(expr: &Expr, row: u32, col: u32, names: &Workbook) -> String {
    let mut e = expr.clone();
    e.walk_mut(&mut |x| {
        if let Expr::Ref(r) = x {
            let part = |v: u32, abs: bool, base: u32, p: char| {
                if abs {
                    format!("{p}{}", v + 1)
                } else {
                    format!("{p}[{}]", v as i64 - base as i64)
                }
            };
            let cell = |c: &crate::ast::CellRef| {
                format!(
                    "{}{}",
                    part(c.row, c.row_abs, row, 'R'),
                    part(c.col, c.col_abs, col, 'C')
                )
            };
            let s = match &r.target {
                RefTarget::Cell(c) => cell(c),
                RefTarget::Area(a, b) => format!("{}:{}", cell(a), cell(b)),
                other => format!("{other:?}"),
            };
            let sheet = match &r.sheet {
                Some(sr) => format!("{sr:?}!"),
                None => String::new(),
            };
            *x = Expr::Name(format!("{sheet}{s}"));
        }
    });
    print_excel(&e, names)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tsv_parsing() {
        assert_eq!(
            parse_tsv("a\tb\nc\td"),
            vec![vec!["a", "b"], vec!["c", "d"]]
        );
        assert_eq!(parse_tsv("\"x\ty\"\tz\r\n"), vec![vec!["x\ty", "z"]]);
        assert_eq!(parse_tsv("\"say \"\"hi\"\"\""), vec![vec!["say \"hi\""]]);
    }
}
