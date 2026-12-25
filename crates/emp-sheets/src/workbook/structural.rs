//! Structural edits (insert/delete rows and columns): cells move, and every reference across the workbook
//! (formulas, defined names, merges, conditional formats, charts and the filter) is rewritten. References to
//! deleted cells become `#REF!` (SPEC §14.2).

use super::lists::{CellList, ListSource};
use super::objects::{AutoFilter, REF_ERROR, SheetChart, parse_chart_range};
use super::ops::{Axis, CellData, Effects, Op};
use super::sheet::{Cell, CellInput, CondFormatRule};
use super::{DefinedName, SheetError, Workbook};
use crate::address::{CellKey, Rect, SheetId, format_rect};
use crate::ast::{CellRef, Expr, RefTarget, Reference, SheetRef};
use crate::limits::{MAX_COLS, MAX_ROWS};
use std::collections::BTreeMap;
use std::sync::Arc;

/// Ascending, separate runs of rows or columns: `(first, length, lines in the runs before it)`. One for a plain insert
/// or delete; several when a filter hides rows between the deleted ones.
#[derive(Clone, Debug, PartialEq)]
struct Runs(Vec<(u32, u32, u32)>);

impl Runs {
    fn new(runs: &[(u32, u32)]) -> Runs {
        let mut before = 0;
        Runs(
            runs.iter()
                .map(|&(at, n)| {
                    let run = (at, n, before);
                    before += n;
                    run
                })
                .collect(),
        )
    }

    fn at(&self) -> u32 {
        self.0.first().map_or(0, |r| r.0)
    }

    fn contains(&self, v: u32) -> bool {
        let i = self.0.partition_point(|r| r.0 <= v);
        i > 0 && v < self.0[i - 1].0 + self.0[i - 1].1
    }

    /// Lines of the runs before `v`.
    fn before(&self, v: u32) -> u32 {
        let i = self.0.partition_point(|r| r.0 < v);
        i.checked_sub(1).map_or(0, |i| {
            let (at, n, before) = self.0[i];
            before + n.min(v - at)
        })
    }

    /// Where line `v` goes when the runs are inserted.
    fn pushed(&self, v: u32) -> u64 {
        let i = self
            .0
            .partition_point(|&(at, _, before)| u64::from(at) <= u64::from(v) + u64::from(before));
        let added = i.checked_sub(1).map_or(0, |i| self.0[i].1 + self.0[i].2);
        u64::from(v) + u64::from(added)
    }
}

/// An insert or delete of rows/columns, with the state to restore afterwards (used by undo).
#[derive(Clone, Debug)]
pub struct StructOp {
    sheet: SheetId,
    axis: Axis,
    /// The rows / columns removed (or inserted), as they are numbered with them on the sheet.
    runs: Runs,
    insert: bool,
    restore_cells: Vec<(u32, u32, CellData)>,
    restore_formulas: Vec<(CellKey, CellInput)>,
    names: Option<BTreeMap<String, DefinedName>>,
    merges: Option<Vec<Rect>>,
    sizes: Option<BTreeMap<u32, f64>>,
    styles: Option<BTreeMap<u32, u32>>,
    cond_formats: Option<Vec<CondFormatRule>>,
    objects: Option<(Vec<SheetChart>, Option<AutoFilter>)>,
    /// Dropdown lists of every sheet (a list may read its choices from the edited one).
    lists: Option<Vec<(SheetId, Vec<CellList>)>>,
}

impl StructOp {
    /// A plain insert (`insert = true`) or delete.
    pub fn new(
        sheet: SheetId,
        axis: Axis,
        at: u32,
        count: u32,
        insert: bool,
    ) -> Result<StructOp, SheetError> {
        let max = if axis == Axis::Rows {
            MAX_ROWS
        } else {
            MAX_COLS
        };
        if count == 0 || at >= max || at as u64 + count as u64 > max as u64 {
            return Err(SheetError::Invalid("span is outside the grid".into()));
        }
        Ok(StructOp {
            sheet,
            axis,
            runs: Runs::new(&[(at, count)]),
            insert,
            restore_cells: Vec::new(),
            restore_formulas: Vec::new(),
            names: None,
            merges: None,
            sizes: None,
            styles: None,
            cond_formats: None,
            objects: None,
            lists: None,
        })
    }
}

impl StructOp {
    /// Deletes several runs of rows or columns at once (ascending inclusive `(first, last)`).
    pub(crate) fn delete_runs(
        sheet: SheetId,
        axis: Axis,
        runs: &[(u32, u32)],
    ) -> Result<StructOp, SheetError> {
        let (Some(first), Some(last)) = (runs.first(), runs.last()) else {
            return Err(SheetError::Invalid("nothing to delete".into()));
        };
        let mut op = StructOp::new(sheet, axis, first.0, last.1 - first.0 + 1, false)?;
        let runs: Vec<(u32, u32)> = runs.iter().map(|&(a, b)| (a, b - a + 1)).collect();
        op.runs = Runs::new(&runs);
        Ok(op)
    }
}

/// Shift an inclusive span `[v0, v1]` for an insert/delete of `runs`. `None` = deleted.
fn shift_runs(v0: u32, v1: u32, runs: &Runs, insert: bool, max: u32) -> Option<(u32, u32)> {
    if let [(at, n, _)] = runs.0.as_slice() {
        return shift_span(v0, v1, *at, *n, insert, max);
    }
    if insert {
        let (a, b) = (runs.pushed(v0), runs.pushed(v1));
        return (a < u64::from(max)).then(|| (a as u32, b.min(u64::from(max) - 1) as u32));
    }
    // The lines of the span that are left, numbered without the deleted ones.
    let a = v0 - runs.before(v0);
    let left = (v1 - v0 + 1) - (runs.before(v1.saturating_add(1)) - runs.before(v0));
    (left > 0).then(|| (a, a + left - 1))
}

/// Shift an inclusive span `[v0, v1]` for an insert/delete of `n` at `at`. `None` = deleted.
fn shift_span(v0: u32, v1: u32, at: u32, n: u32, insert: bool, max: u32) -> Option<(u32, u32)> {
    if insert {
        let a = if v0 >= at {
            v0 as u64 + n as u64
        } else {
            v0 as u64
        };
        let b = if v1 >= at {
            v1 as u64 + n as u64
        } else {
            v1 as u64
        };
        if a >= max as u64 {
            return None;
        }
        Some((a as u32, b.min(max as u64 - 1) as u32))
    } else {
        let end = at + n; // exclusive
        if v0 >= at && v1 < end {
            return None;
        }
        let a = if v0 < at {
            v0
        } else if v0 >= end {
            v0 - n
        } else {
            at
        };
        let b = if v1 < at {
            v1
        } else if v1 >= end {
            v1 - n
        } else {
            at.saturating_sub(1)
        };
        if b < a {
            return None;
        }
        Some((a, b))
    }
}

fn shift_one(v: u32, runs: &Runs, insert: bool, max: u32) -> Option<u32> {
    shift_runs(v, v, runs, insert, max).map(|x| x.0)
}

impl StructOp {
    fn max(&self) -> u32 {
        if self.axis == Axis::Rows {
            MAX_ROWS
        } else {
            MAX_COLS
        }
    }

    fn rewrite_ref(&self, r: &mut Reference, formula_sheet: SheetId) -> bool {
        let target = match &r.sheet {
            None => formula_sheet,
            Some(SheetRef::Id(id)) => *id,
            Some(SheetRef::Named(_)) => return false,
        };
        if target != self.sheet {
            return false;
        }
        let rows = self.axis == Axis::Rows;
        let (runs, ins, max) = (&self.runs, self.insert, self.max());
        let before = r.target.clone();
        let new = match &r.target {
            RefTarget::Cell(c) => {
                let mut c2 = *c;
                let ok = if rows {
                    shift_one(c.row, runs, ins, max).map(|v| c2.row = v)
                } else {
                    shift_one(c.col, runs, ins, max).map(|v| c2.col = v)
                };
                ok.map(|_| RefTarget::Cell(c2))
            }
            RefTarget::Area(a, b) => {
                let (lo, hi) = if rows {
                    (a.row.min(b.row), a.row.max(b.row))
                } else {
                    (a.col.min(b.col), a.col.max(b.col))
                };
                shift_runs(lo, hi, runs, ins, max).map(|(x, y)| {
                    let (mut a2, mut b2): (CellRef, CellRef) = (*a, *b);
                    if rows {
                        if a.row <= b.row {
                            a2.row = x;
                            b2.row = y;
                        } else {
                            a2.row = y;
                            b2.row = x;
                        }
                    } else if a.col <= b.col {
                        a2.col = x;
                        b2.col = y;
                    } else {
                        a2.col = y;
                        b2.col = x;
                    }
                    RefTarget::Area(a2, b2)
                })
            }
            RefTarget::Rows { r0, r1, abs0, abs1 } => {
                if rows {
                    shift_runs(*r0.min(r1), *r0.max(r1), runs, ins, max).map(|(x, y)| {
                        RefTarget::Rows {
                            r0: x,
                            r1: y,
                            abs0: *abs0,
                            abs1: *abs1,
                        }
                    })
                } else {
                    Some(r.target.clone())
                }
            }
            RefTarget::Cols { c0, c1, abs0, abs1 } => {
                if !rows {
                    shift_runs(*c0.min(c1), *c0.max(c1), runs, ins, max).map(|(x, y)| {
                        RefTarget::Cols {
                            c0: x,
                            c1: y,
                            abs0: *abs0,
                            abs1: *abs1,
                        }
                    })
                } else {
                    Some(r.target.clone())
                }
            }
            RefTarget::Invalid => Some(RefTarget::Invalid),
        };
        r.target = new.unwrap_or(RefTarget::Invalid);
        r.target != before
    }

    fn rewrite_expr(&self, e: &mut Expr, formula_sheet: SheetId) -> bool {
        let mut changed = false;
        e.for_each_ref_mut(&mut |r| {
            if self.rewrite_ref(r, formula_sheet) {
                changed = true;
            }
        });
        changed
    }

    fn rewrite_rect(&self, rect: &Rect) -> Option<Rect> {
        let (runs, ins, max) = (&self.runs, self.insert, self.max());
        if self.axis == Axis::Rows {
            shift_runs(rect.r0, rect.r1, runs, ins, max).map(|(a, b)| Rect {
                r0: a,
                r1: b,
                c0: rect.c0,
                c1: rect.c1,
            })
        } else {
            shift_runs(rect.c0, rect.c1, runs, ins, max).map(|(a, b)| Rect {
                c0: a,
                c1: b,
                r0: rect.r0,
                r1: rect.r1,
            })
        }
    }

    /// A chart's anchor: moves and grows with its cells; when all its rows (columns) go, it keeps its size at the
    /// edit position so the chart stays on the sheet.
    fn rewrite_anchor(&self, a: &Rect) -> Rect {
        if let Some(r) = self.rewrite_rect(a) {
            return r;
        }
        let max = self.max();
        if self.axis == Axis::Rows {
            let h = a.r1 - a.r0;
            let r0 = self.runs.at().min(max - 1 - h);
            Rect::new(r0, a.c0, r0 + h, a.c1)
        } else {
            let w = a.c1 - a.c0;
            let c0 = self.runs.at().min(max - 1 - w);
            Rect::new(a.r0, c0, a.r1, c0 + w)
        }
    }

    /// Charts and filter of the edited sheet after the edit.
    fn rewrite_objects(
        &self,
        sheet_name: &str,
        charts: &mut [SheetChart],
        filter: &mut Option<AutoFilter>,
    ) {
        for c in charts.iter_mut() {
            c.anchor = self.rewrite_anchor(&c.anchor);
            if let Ok(rect) = parse_chart_range(&c.spec.range, sheet_name) {
                c.spec.range = self
                    .rewrite_rect(&rect)
                    .map_or_else(|| REF_ERROR.to_string(), |r| format_rect(&r));
            }
        }
        if let Some(f) = filter {
            match self.rewrite_rect(&f.rect) {
                // The header row went: the filter goes too.
                Some(r) if self.axis == Axis::Cols || !self.deletes(f.rect.r0) => {
                    f.rect = r;
                    if self.axis == Axis::Cols {
                        let (runs, ins, max) = (&self.runs, self.insert, self.max());
                        f.cols = std::mem::take(&mut f.cols)
                            .into_iter()
                            .filter_map(|mut fc| {
                                if !ins && runs.contains(fc.col) {
                                    return None;
                                }
                                fc.col = shift_one(fc.col, runs, ins, max)?;
                                Some(fc)
                            })
                            .collect();
                    }
                }
                _ => *filter = None,
            }
        }
    }

    /// Does this edit delete row/column `v`?
    fn deletes(&self, v: u32) -> bool {
        !self.insert && self.runs.contains(v)
    }

    fn in_span(&self, r: u32, c: u32) -> bool {
        let v = if self.axis == Axis::Rows { r } else { c };
        self.runs.contains(v)
    }

    fn moved(&self, r: u32, c: u32) -> Option<(u32, u32)> {
        let max = self.max();
        if self.axis == Axis::Rows {
            shift_one(r, &self.runs, self.insert, max).map(|v| (v, c))
        } else {
            shift_one(c, &self.runs, self.insert, max).map(|v| (r, v))
        }
    }
}

impl Workbook {
    pub(crate) fn apply_structural(
        &mut self,
        st: StructOp,
        fx: &mut Effects,
    ) -> Result<Op, SheetError> {
        let sid = st.sheet;
        if self.sheet(sid).is_none() {
            return Err(SheetError::NotFound(format!("sheet {sid}")));
        }
        let names_before = self.names.clone();
        let lists_before: Vec<(SheetId, Vec<CellList>)> = self
            .sheets
            .iter()
            .filter(|s| !s.lists.is_empty())
            .map(|s| (s.id, s.lists.clone()))
            .collect();
        let styles_before = self
            .sheet(sid)
            .map(|s| {
                if st.axis == Axis::Rows {
                    s.row_styles.clone()
                } else {
                    s.col_styles.clone()
                }
            })
            .unwrap_or_default();
        let (merges_before, sizes_before, cf_before, objects_before) = {
            let s = self
                .sheet(sid)
                .ok_or_else(|| SheetError::NotFound(format!("sheet {sid}")))?;
            let sizes = if st.axis == Axis::Rows {
                s.row_heights.clone()
            } else {
                s.col_widths.clone()
            };
            (
                s.merges.clone(),
                sizes,
                s.cond_formats.clone(),
                (s.charts.clone(), s.filter.clone()),
            )
        };
        // 1. Rewrite formulas everywhere, remembering the originals (at their original positions).
        let mut changed_formulas: Vec<(CellKey, CellInput)> = Vec::new();
        for s in self.sheets.iter_mut() {
            let fs = s.id;
            for (&c, col) in s.cols.iter_mut() {
                for (&r, cell) in col.iter_mut() {
                    if let CellInput::Formula(f) = &cell.input {
                        let mut nf = (**f).clone();
                        if st.rewrite_expr(&mut nf.expr, fs) {
                            changed_formulas.push((CellKey::new(fs, r, c), cell.input.clone()));
                            cell.input = CellInput::Formula(Arc::new(nf));
                        }
                    }
                }
            }
        }
        for s in self.sheets.iter_mut() {
            let id = s.id;
            for l in &mut s.lists {
                if let ListSource::Range(e) = &l.source {
                    let mut e = (**e).clone();
                    if st.rewrite_expr(&mut e, id) {
                        l.source = ListSource::Range(Arc::new(e));
                    }
                }
            }
            if id == sid {
                s.lists = std::mem::take(&mut s.lists)
                    .into_iter()
                    .filter_map(|l| {
                        let rect = st.rewrite_rect(&l.rect)?;
                        Some(CellList { rect, ..l })
                    })
                    .collect();
            }
        }
        // 2. Names.
        for n in self.names.values_mut() {
            let mut e = (*n.expr).clone();
            // Names are workbook-scoped; unqualified references are treated as being on the edited sheet.
            if st.rewrite_expr(&mut e, sid) {
                n.expr = Arc::new(e);
            }
        }
        // 3. Move cells on the target sheet.
        let mut removed: Vec<(u32, u32, CellData)> = Vec::new();
        {
            let s = self
                .sheet_mut(sid)
                .ok_or_else(|| SheetError::NotFound(format!("sheet {sid}")))?;
            let old = std::mem::take(&mut s.cols);
            for (c, col) in old {
                for (r, cell) in col {
                    if !st.insert && st.in_span(r, c) {
                        removed.push((r, c, CellData::from(cell)));
                        continue;
                    }
                    match st.moved(r, c) {
                        Some((nr, nc)) => s.put(nr, nc, cell),
                        None => removed.push((r, c, CellData::from(cell))),
                    }
                }
            }
            s.spills.clear();
            s.spill_children.clear();
            s.blocked.clear();
            s.merges = s
                .merges
                .iter()
                .filter_map(|m| st.rewrite_rect(m))
                .filter(|m| m.area() > 1)
                .collect();
            for cf in s.cond_formats.iter_mut() {
                if let Some(r) = st.rewrite_rect(&cf.rect) {
                    cf.rect = r;
                } else {
                    cf.rect = Rect {
                        r0: u32::MAX,
                        c0: u32::MAX,
                        r1: u32::MAX,
                        c1: u32::MAX,
                    };
                }
            }
            s.cond_formats.retain(|cf| cf.rect.r0 != u32::MAX);
            let mut charts = std::mem::take(&mut s.charts);
            let mut filter = s.filter.take();
            st.rewrite_objects(&s.name, &mut charts, &mut filter);
            s.charts = charts;
            s.filter = filter;
            let sizes = if st.axis == Axis::Rows {
                &mut s.row_heights
            } else {
                &mut s.col_widths
            };
            let old_sizes = std::mem::take(sizes);
            for (i, v) in old_sizes {
                if !st.insert && st.runs.contains(i) {
                    continue;
                }
                if let Some(ni) = shift_one(i, &st.runs, st.insert, st.max()) {
                    sizes.insert(ni, v);
                }
            }
        }
        if let Some(s) = self.sheet_mut(sid) {
            let styles = if st.axis == Axis::Rows {
                &mut s.row_styles
            } else {
                &mut s.col_styles
            };
            *styles = std::mem::take(styles)
                .into_iter()
                .filter(|(i, _)| st.insert || !st.runs.contains(*i))
                .filter_map(|(i, v)| Some((shift_one(i, &st.runs, st.insert, st.max())?, v)))
                .collect();
        }
        // 4. Restore state carried by the op (undo of the opposite operation).
        {
            let s = self
                .sheet_mut(sid)
                .ok_or_else(|| SheetError::NotFound(format!("sheet {sid}")))?;
            for (r, c, d) in &st.restore_cells {
                s.put(
                    *r,
                    *c,
                    Cell {
                        input: d.input.clone(),
                        value: d.value.clone(),
                        style: d.style,
                    },
                );
            }
            if let Some(m) = &st.merges {
                s.merges = m.clone();
            }
            if let Some(sz) = &st.sizes {
                if st.axis == Axis::Rows {
                    s.row_heights = sz.clone();
                } else {
                    s.col_widths = sz.clone();
                }
            }
            if let Some(styles) = &st.styles {
                if st.axis == Axis::Rows {
                    s.row_styles = styles.clone();
                } else {
                    s.col_styles = styles.clone();
                }
            }
            if let Some(cf) = &st.cond_formats {
                s.cond_formats = cf.clone();
            }
            if let Some((charts, filter)) = &st.objects {
                s.charts = charts.clone();
                s.filter = filter.clone();
            }
        }
        for (k, input) in &st.restore_formulas {
            if let Some(s) = self.sheet_mut(k.sheet())
                && let Some(cell) = s.cell_mut(k.row(), k.col())
            {
                cell.input = input.clone();
            }
        }
        if let Some(lists) = &st.lists {
            for s in self.sheets.iter_mut() {
                s.lists = lists
                    .iter()
                    .find(|(id, _)| *id == s.id)
                    .map(|(_, l)| l.clone())
                    .unwrap_or_default();
            }
        }
        if let Some(n) = &st.names {
            self.names = n.clone();
        }
        fx.rebuild = true;
        fx.seeds.all = true;
        for s in &self.sheets {
            if !fx.sheets.contains(&s.id) {
                fx.sheets.push(s.id);
            }
        }
        let inverse = StructOp {
            sheet: sid,
            axis: st.axis,
            runs: st.runs.clone(),
            insert: !st.insert,
            restore_cells: if st.insert { Vec::new() } else { removed },
            restore_formulas: changed_formulas,
            names: Some(names_before),
            merges: Some(merges_before),
            sizes: Some(sizes_before),
            styles: Some(styles_before),
            cond_formats: Some(cf_before),
            objects: Some(objects_before),
            lists: Some(lists_before),
        };
        Ok(Op::Structural(Box::new(inverse)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spans() {
        // insert 2 rows at 5
        assert_eq!(shift_span(0, 10, 5, 2, true, 100), Some((0, 12)));
        assert_eq!(shift_span(5, 10, 5, 2, true, 100), Some((7, 12)));
        assert_eq!(shift_span(0, 4, 5, 2, true, 100), Some((0, 4)));
        assert_eq!(shift_span(99, 99, 5, 2, true, 100), None);
        // delete rows 5..7
        assert_eq!(shift_span(0, 10, 5, 2, false, 100), Some((0, 8)));
        assert_eq!(shift_span(5, 6, 5, 2, false, 100), None);
        assert_eq!(shift_span(6, 10, 5, 2, false, 100), Some((5, 8)));
        assert_eq!(shift_span(0, 5, 5, 2, false, 100), Some((0, 4)));
        assert_eq!(shift_span(8, 9, 5, 2, false, 100), Some((6, 7)));
    }

    #[test]
    fn several_runs_shift_like_one_after_the_other() {
        // Rows 1, 3-4 and 8 go (from the bottom up, so the numbers stay valid).
        let list = [(1, 1), (3, 2), (8, 1)];
        let runs = Runs::new(&list);
        for v0 in 0..12u32 {
            for v1 in v0..12 {
                let step = |(a, b): (u32, u32), (at, n): (u32, u32), insert| {
                    shift_span(a, b, at, n, insert, 100)
                };
                let deleted = list
                    .iter()
                    .rev()
                    .try_fold((v0, v1), |s, r| step(s, *r, false));
                assert_eq!(shift_runs(v0, v1, &runs, false, 100), deleted, "{v0}-{v1}");
                let inserted = list.iter().try_fold((v0, v1), |s, r| step(s, *r, true));
                assert_eq!(shift_runs(v0, v1, &runs, true, 100), inserted, "{v0}-{v1}");
            }
            assert_eq!(runs.contains(v0), matches!(v0, 1 | 3 | 4 | 8));
        }
    }
}
