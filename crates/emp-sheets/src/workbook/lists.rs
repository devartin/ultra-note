//! Dropdown lists: which values a block of cells takes (Excel's list validation, IPC `SheetList`).
//!
//! The choices are written down (`values`) or read from cells (`range`), so a list of categories kept on a sheet stays
//! the one place to change it. A strict list refuses anything else that is typed; the choice is written the way the list
//! has it (`food` becomes `Food`). Lists move with their cells: inserted and deleted rows, cut and paste, copy, fill.

use super::ops::{EditOutcome, Op};
use super::sheet::Sheet;
use super::{SheetError, Workbook};
use crate::address::{Rect, SheetId};
use crate::ast::{Expr, RefTarget, SheetRef};
use crate::limits::{MAX_COLS, MAX_ROWS};
use crate::printer::print_excel;
use crate::value::Value;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

/// Most lists on one sheet.
pub const MAX_LISTS: usize = 2_000;
/// Most choices of one list.
pub const MAX_CHOICES: usize = 5_000;
/// Longest choice.
pub const MAX_CHOICE_TEXT: usize = 255;

/// Where the choices of a list come from.
#[derive(Clone, Debug, PartialEq)]
pub enum ListSource {
    /// Written down.
    Values(Vec<String>),
    /// Cells (bound to their sheet).
    Range(Arc<Expr>),
}

/// A dropdown list on a block of cells.
#[derive(Clone, Debug, PartialEq)]
pub struct CellList {
    /// The cells that have the list.
    pub rect: Rect,
    /// The choices.
    pub source: ListSource,
    /// Nothing else may be typed.
    pub strict: bool,
}

/// A list as it is stored and sent (IPC `SheetList`): `values` or `range`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ListSpec {
    /// The cells that have the list.
    pub rect: Rect,
    /// The choices, written down.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub values: Option<Vec<String>>,
    /// The cells that hold the choices (`Lists!$A$2:$A$9`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub range: Option<String>,
    /// Nothing else may be typed.
    #[serde(default = "yes")]
    pub strict: bool,
}

fn yes() -> bool {
    true
}

/// `rect` without `hole`, as up to four rectangles.
fn without(rect: Rect, hole: &Rect) -> Vec<Rect> {
    let Some(h) = rect.intersection(hole) else {
        return vec![rect];
    };
    let mut out = Vec::new();
    if h.r0 > rect.r0 {
        out.push(Rect::new(rect.r0, rect.c0, h.r0 - 1, rect.c1));
    }
    if h.r1 < rect.r1 {
        out.push(Rect::new(h.r1 + 1, rect.c0, rect.r1, rect.c1));
    }
    if h.c0 > rect.c0 {
        out.push(Rect::new(h.r0, rect.c0, h.r1, h.c0 - 1));
    }
    if h.c1 < rect.c1 {
        out.push(Rect::new(h.r0, h.c1 + 1, h.r1, rect.c1));
    }
    out
}

/// The lists that are left when `hole` has none.
pub(crate) fn cleared(lists: &[CellList], hole: &Rect) -> Vec<CellList> {
    lists
        .iter()
        .flat_map(|l| {
            without(l.rect, hole)
                .into_iter()
                .map(|rect| CellList { rect, ..l.clone() })
        })
        .collect()
}

/// Joins lists that are the same and lie edge to edge (what copying and filling cell by cell leaves behind).
pub(crate) fn joined(mut lists: Vec<CellList>) -> Vec<CellList> {
    lists.dedup();
    let mut i = 0;
    while i < lists.len() {
        let mut j = i + 1;
        let mut grew = false;
        while j < lists.len() {
            let (a, b) = (lists[i].rect, lists[j].rect);
            let same = lists[i].strict == lists[j].strict && lists[i].source == lists[j].source;
            let stacked = a.c0 == b.c0 && a.c1 == b.c1 && (a.r1 + 1 == b.r0 || b.r1 + 1 == a.r0);
            let beside = a.r0 == b.r0 && a.r1 == b.r1 && (a.c1 + 1 == b.c0 || b.c1 + 1 == a.c0);
            if same && (stacked || beside) {
                lists[i].rect = a.union(&b);
                lists.remove(j);
                grew = true;
            } else {
                j += 1;
            }
        }
        if !grew {
            i += 1;
        }
    }
    lists
}

impl Sheet {
    /// The list of a cell.
    pub fn list_at(&self, r: u32, c: u32) -> Option<&CellList> {
        self.lists.iter().find(|l| l.rect.contains(r, c))
    }
}

impl Workbook {
    /// The spec as a stored list; a range without a sheet is on `sheet`.
    pub(crate) fn list_from_spec(
        &self,
        sheet: SheetId,
        spec: &ListSpec,
    ) -> Result<CellList, SheetError> {
        let r = spec.rect;
        if r.r1 < r.r0 || r.c1 < r.c0 || r.r1 >= MAX_ROWS || r.c1 >= MAX_COLS {
            return Err(SheetError::Invalid(
                "those cells are not on the sheet".into(),
            ));
        }
        let source = match (&spec.values, &spec.range) {
            (_, Some(text)) => {
                let mut e = self.name_expr(text.trim())?;
                e.for_each_ref_mut(&mut |r| {
                    if r.sheet.is_none() {
                        r.sheet = Some(SheetRef::Id(sheet));
                    }
                });
                let gone = match &e {
                    Expr::Ref(r) => matches!(r.sheet, Some(SheetRef::Named(_))),
                    Expr::Name(n) => !self.names.contains_key(&n.to_uppercase()),
                    _ => true,
                };
                if gone {
                    return Err(SheetError::Invalid(
                        "the choices must be in a range of cells".into(),
                    ));
                }
                ListSource::Range(Arc::new(e))
            }
            (Some(values), None) => {
                let mut seen = HashSet::new();
                let values: Vec<String> = values
                    .iter()
                    .map(|v| v.trim().chars().take(MAX_CHOICE_TEXT).collect::<String>())
                    .filter(|v| !v.is_empty() && seen.insert(v.to_lowercase()))
                    .take(MAX_CHOICES)
                    .collect();
                if values.is_empty() {
                    return Err(SheetError::Invalid(
                        "a list needs at least one choice".into(),
                    ));
                }
                ListSource::Values(values)
            }
            (None, None) => {
                return Err(SheetError::Invalid(
                    "a list needs at least one choice".into(),
                ));
            }
        };
        Ok(CellList {
            rect: r,
            source,
            strict: spec.strict,
        })
    }

    /// A stored list as it is sent and saved.
    pub fn list_spec(&self, l: &CellList) -> ListSpec {
        let (values, range) = match &l.source {
            ListSource::Values(v) => (Some(v.clone()), None),
            ListSource::Range(e) => (None, Some(print_excel(e, self))),
        };
        ListSpec {
            rect: l.rect,
            values,
            range,
            strict: l.strict,
        }
    }

    /// Every list of a sheet, as sent.
    pub fn list_specs(&self, sheet: SheetId) -> Vec<ListSpec> {
        self.sheet(sheet)
            .map(|s| s.lists.iter().map(|l| self.list_spec(l)).collect())
            .unwrap_or_default()
    }

    /// Gives `rects` a list, or takes theirs away. One undo step.
    pub fn set_list(
        &mut self,
        sheet: SheetId,
        rects: &[Rect],
        list: Option<&ListSpec>,
    ) -> Result<EditOutcome, SheetError> {
        let s = self
            .sheet(sheet)
            .ok_or_else(|| SheetError::NotFound(format!("sheet {sheet}")))?;
        let mut lists = s.lists.clone();
        for r in rects {
            lists = cleared(&lists, r);
            if let Some(spec) = list {
                lists.push(self.list_from_spec(
                    sheet,
                    &ListSpec {
                        rect: *r,
                        ..spec.clone()
                    },
                )?);
            }
        }
        let lists = joined(lists);
        if lists.len() > MAX_LISTS {
            return Err(SheetError::TooLarge("dropdown lists on one sheet".into()));
        }
        self.transact("Dropdown list", None, vec![Op::Lists { sheet, lists }])
    }

    /// The choices of a list as the person sees them: in order, each once, empty cells left out.
    pub fn list_values(&self, l: &CellList) -> Vec<String> {
        match &l.source {
            ListSource::Values(v) => v.clone(),
            ListSource::Range(e) => self.range_choices(e),
        }
    }

    fn range_choices(&self, e: &Expr) -> Vec<String> {
        let mut seen = HashSet::new();
        let mut out = Vec::new();
        let mut add = |t: String| {
            let t = t.trim().to_owned();
            if !t.is_empty() && out.len() < MAX_CHOICES && seen.insert(t.to_lowercase()) {
                out.push(t);
            }
        };
        let e = match e {
            Expr::Name(n) => match self.names.get(&n.to_uppercase()) {
                Some(d) => &*d.expr,
                None => return out,
            },
            e => e,
        };
        if let Expr::Ref(r) = e
            && let Some(SheetRef::Id(id)) = &r.sheet
            && let Some(s) = self.sheet(*id)
        {
            let rect = match &r.target {
                RefTarget::Cell(c) => Rect::cell(c.row, c.col),
                RefTarget::Area(a, b) => Rect::new(a.row, a.col, b.row, b.col),
                RefTarget::Cols { c0, c1, .. } => Rect::new(0, *c0, MAX_ROWS - 1, *c1),
                RefTarget::Rows { r0, r1, .. } => Rect::new(*r0, 0, *r1, MAX_COLS - 1),
                RefTarget::Invalid => return out,
            };
            let mut cells: Vec<(u32, u32)> = s
                .values_in(&rect)
                .into_iter()
                .map(|(r, c, _)| (r, c))
                .collect();
            cells.sort_unstable();
            for (r, c) in cells {
                add(self.display(*id, r, c));
            }
            return out;
        }
        match self.eval_expr_at(0, 0, 0, e) {
            Value::Array(a) => {
                for r in 0..a.rows() {
                    for c in 0..a.cols() {
                        add(a.get(r, c).display());
                    }
                }
            }
            Value::Error(_) => {}
            v => add(v.display()),
        }
        out
    }

    /// What `text` becomes in a cell with a strict list: the choice as the list writes it, or why it is refused. Cells
    /// without a strict list, formulas and empty text pass. `known` keeps the choices of lists already read.
    pub(crate) fn list_accepts(
        &self,
        sheet: SheetId,
        (row, col): (u32, u32),
        text: &str,
        known: &mut HashMap<Rect, Vec<String>>,
    ) -> Result<Option<String>, String> {
        let Some(l) = self.sheet(sheet).and_then(|s| s.list_at(row, col)) else {
            return Ok(None);
        };
        let t = text.trim();
        if t.is_empty() || t.starts_with('=') {
            return Ok(None);
        }
        let choices = known.entry(l.rect).or_insert_with(|| self.list_values(l));
        // A list whose cells are empty or gone must not lock the cells that use it.
        if choices.is_empty() {
            return Ok(None);
        }
        let low = t.to_lowercase();
        if let Some(c) = choices.iter().find(|c| c.to_lowercase() == low) {
            return Ok(Some(c.clone()));
        }
        let number = |s: &str| match super::parse_input_with(s, self.date_rules()) {
            super::ParsedInput::Value(Value::Number(n), _) => Some(n),
            _ => None,
        };
        if let Some(n) = number(t)
            && choices.iter().any(|c| number(c) == Some(n))
        {
            return Ok(None);
        }
        if !l.strict {
            return Ok(None);
        }
        Err(refusal(choices))
    }

    /// The lists of `target` after a block is repeated over it (fill), or `None` when nothing changes.
    pub(crate) fn lists_filled(
        &self,
        s: &Sheet,
        source: Rect,
        target: Rect,
    ) -> Option<Vec<CellList>> {
        if s.lists.is_empty() {
            return None;
        }
        let down = target.c0 >= source.c0
            && target.c1 <= source.c1
            && (target.r1 > source.r1 || target.r0 < source.r0);
        let mut lists = s.lists.clone();
        // Each filled column (row) goes on with the list of the nearest cell of the block.
        let lanes = if down {
            source.c0..=source.c1
        } else {
            source.r0..=source.r1
        };
        for lane in lanes {
            let (from, over) = if down {
                let from = if target.r1 > source.r1 {
                    source.r1
                } else {
                    source.r0
                };
                ((from, lane), Rect::new(target.r0, lane, target.r1, lane))
            } else {
                let from = if target.c1 > source.c1 {
                    source.c1
                } else {
                    source.c0
                };
                ((lane, from), Rect::new(lane, target.c0, lane, target.c1))
            };
            let list = s.list_at(from.0, from.1).cloned();
            for rect in without(over, &source) {
                lists = cleared(&lists, &rect);
                if let Some(l) = &list {
                    lists.push(CellList { rect, ..l.clone() });
                }
            }
        }
        let lists = joined(lists);
        (lists != s.lists && lists.len() <= MAX_LISTS).then_some(lists)
    }
}

/// "Choose one of: Food, Rent, Fun."
fn refusal(choices: &[String]) -> String {
    const SHOWN: usize = 6;
    let shown: Vec<&str> = choices.iter().take(SHOWN).map(String::as_str).collect();
    if choices.len() > SHOWN {
        format!(
            "Choose one of the {} in the list: {} and more.",
            choices.len(),
            shown.join(", ")
        )
    } else {
        format!("Choose one of: {}.", shown.join(", "))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_hole_leaves_four_sides() {
        let r = Rect::new(0, 0, 9, 9);
        let parts = without(r, &Rect::new(3, 3, 5, 5));
        assert_eq!(parts.iter().map(Rect::area).sum::<u64>(), 91);
        assert!(parts.iter().all(|p| !p.intersects(&Rect::new(3, 3, 5, 5))));
        assert_eq!(without(r, &Rect::new(20, 20, 21, 21)), vec![r]);
        assert!(without(r, &r).is_empty());
    }
}
