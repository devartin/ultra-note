//! The table around a selection and what its columns hold (IPC `sheet_table_at`): what "Summarize this table" offers.

use super::objects::current_region;
use super::sheet::{CellInput, Sheet};
use super::{SheetError, Workbook};
use crate::address::{Rect, SheetId};
use crate::limits::{MAX_COLS, MAX_ROWS};
use crate::numfmt::is_date_format;
use crate::value::Value;
use serde::Serialize;

/// Cells of a column that are looked at to tell what it holds.
const LOOKED_AT: usize = 1_000;
/// Most empty rows below a table that count as room for it to grow.
const ROOM: u32 = 1_000;

/// What a column mostly holds.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ColumnKind {
    /// Numbers.
    Number,
    /// Dates.
    Date,
    /// Text (and anything else).
    Text,
    /// Nothing.
    Empty,
}

/// One column of a [`TableInfo`].
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TableColumn {
    /// Its heading, as the cell shows it ("Column C" without one).
    pub name: String,
    /// What it holds.
    pub kind: ColumnKind,
    /// The number format of its first number.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub num_fmt: Option<String>,
    /// Different values among the cells that were looked at.
    pub distinct: u32,
}

/// A table (IPC `SheetTableInfo`).
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct TableInfo {
    /// Its rows without heading and without a row of totals.
    pub body: Rect,
    /// Empty rows right below it: rows typed there belong to it as well.
    pub room: u32,
    /// Its columns.
    pub columns: Vec<TableColumn>,
}

impl Workbook {
    /// The table at `rect` (a single cell grows to the block of filled cells around it).
    pub fn table_at(&self, sheet: SheetId, rect: Rect) -> Result<TableInfo, SheetError> {
        let s = self
            .sheet(sheet)
            .ok_or_else(|| SheetError::NotFound(format!("sheet {sheet}")))?;
        let nothing = || SheetError::Invalid("Click inside a table to summarize it.".into());
        if rect.r1 < rect.r0 || rect.c1 < rect.c0 || rect.r1 >= MAX_ROWS || rect.c1 >= MAX_COLS {
            return Err(SheetError::Invalid("invalid rectangle".into()));
        }
        let (rows, cols) = s.extent();
        if rows == 0 || cols == 0 {
            return Err(nothing());
        }
        let rect = if rect.r0 == rect.r1 && rect.c0 == rect.c1 {
            current_region(s, rect.r0, rect.c0)
        } else {
            rect
        };
        let mut t = rect
            .intersection(&Rect::new(0, 0, rows - 1, cols - 1))
            .ok_or_else(nothing)?;
        // A title above the headings is not part of the table: one filled cell over a fuller row.
        let filled = |r: u32| {
            (t.c0..=t.c1)
                .filter(|c| !s.value_at(r, *c).is_empty())
                .count()
        };
        while t.r1 > t.r0 + 1 && filled(t.r0) <= 1 && filled(t.r0 + 1) > 1 {
            t.r0 += 1;
        }
        if t.r1 == t.r0 {
            return Err(nothing());
        }
        let text_row = |r: u32| {
            (t.c0..=t.c1)
                .all(|c| matches!(s.value_at(r, c).scalar(), Value::Text(_) | Value::Empty))
        };
        let heading = self.looks_like_header(s, t) || (text_row(t.r0) && !text_row(t.r0 + 1));
        let head = t.r0;
        let mut body = t;
        if heading {
            body.r0 += 1;
        }
        let total = body.r1 > body.r0 && self.is_total_row(s, body);
        if total {
            body.r1 -= 1;
        }
        let mut room = 0;
        if !total {
            let last = (body.r1 + ROOM).min(MAX_ROWS - 1);
            let below = Rect::new((body.r1 + 1).min(last), body.c0, last, body.c1);
            let next = (last > body.r1)
                .then(|| s.values_in(&below).into_iter().map(|(r, _, _)| r).min())
                .flatten();
            room = next.map_or(last, |r| r.saturating_sub(2).max(body.r1)) - body.r1;
        }
        let columns = (body.c0..=body.c1)
            .map(|c| self.table_column(s, body, c, heading.then_some(head)))
            .collect();
        Ok(TableInfo {
            body,
            room,
            columns,
        })
    }

    fn table_column(&self, s: &Sheet, body: Rect, c: u32, head: Option<u32>) -> TableColumn {
        let (mut numbers, mut dates, mut others) = (0, 0, 0);
        let mut num_fmt = None;
        let mut seen = std::collections::HashSet::new();
        let mut looked = 0;
        for r in body.r0..=body.r1 {
            if looked >= LOOKED_AT {
                break;
            }
            let v = s.value_at(r, c);
            match v.scalar() {
                Value::Empty => continue,
                Value::Number(_) => {
                    let code = self
                        .styles()
                        .num_fmt(self.effective_style(s, r, c))
                        .map(str::to_owned);
                    if code.as_deref().is_some_and(is_date_format) {
                        dates += 1;
                    } else {
                        numbers += 1;
                    }
                    num_fmt = num_fmt.or(code);
                }
                _ => others += 1,
            }
            looked += 1;
            seen.insert(self.display(s.id, r, c).to_lowercase());
        }
        let kind = if looked == 0 {
            ColumnKind::Empty
        } else if dates * 2 > looked {
            ColumnKind::Date
        } else if numbers * 2 > looked {
            ColumnKind::Number
        } else {
            let _ = others;
            ColumnKind::Text
        };
        let name = head
            .map(|r| self.display(s.id, r, c).trim().to_owned())
            .filter(|n| !n.is_empty())
            .unwrap_or_else(|| format!("Column {}", crate::address::col_to_letters(c)));
        TableColumn {
            name,
            kind,
            num_fmt,
            distinct: seen.len() as u32,
        }
    }

    /// Is the last row a row of totals: a sum (or another function over a column) under cells that are not one?
    fn is_total_row(&self, s: &Sheet, body: Rect) -> bool {
        let sums = |r: u32, c: u32| match s.cell(r, c).map(|x| &x.input) {
            Some(CellInput::Formula(f)) => f.expr.functions().iter().any(|n| {
                matches!(
                    n.as_str(),
                    "SUM" | "SUBTOTAL" | "AGGREGATE" | "AVERAGE" | "COUNT" | "COUNTA"
                )
            }),
            _ => false,
        };
        (body.c0..=body.c1).any(|c| sums(body.r1, c) && !sums(body.r1 - 1, c))
    }
}
