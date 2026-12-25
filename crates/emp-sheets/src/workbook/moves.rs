//! Cut and paste: the cells move, and everything that referred to them follows (formulas on every sheet, names,
//! merges, charts), in one undo step. A moved formula keeps reading the cells it read before.

use super::lists::{CellList, ListSource, cleared, joined};
use super::objects::{HiddenRows, parse_chart_range};
use super::ops::{CellData, EditOutcome, Op};
use super::sheet::{Cell, CellInput, Formula};
use super::{DefinedName, SheetError, Workbook};
use crate::address::{Rect, SheetId, format_rect};
use crate::ast::{CellRef, Expr, RefTarget, Reference, SheetRef};
use crate::limits::{MAX_COLS, MAX_ROWS};
use std::sync::Arc;

/// Where cells go: the rows of `src` that show, one below the other from `at`.
struct Move {
    from: SheetId,
    to: SheetId,
    src: Rect,
    at: (u32, u32),
    hidden: HiddenRows,
}

impl Move {
    fn cell(&self, r: u32, c: u32) -> Option<(u32, u32)> {
        if !self.src.contains(r, c) || self.hidden.contains(r) {
            return None;
        }
        let down = r - self.src.r0 - self.hidden.count(self.src.r0, r);
        let row = self.at.0.checked_add(down).filter(|v| *v < MAX_ROWS)?;
        let col = (self.at.1 + (c - self.src.c0)).min(MAX_COLS);
        (col < MAX_COLS).then_some((row, col))
    }

    /// A block moves with its cells when all of it does, in one piece.
    fn rect(&self, r: Rect) -> Option<Rect> {
        if self.hidden.count(r.r0, r.r1) > 0 {
            return None;
        }
        let (r0, c0) = self.cell(r.r0, r.c0)?;
        let (r1, c1) = self.cell(r.r1, r.c1)?;
        Some(Rect { r0, c0, r1, c1 })
    }

    fn target(&self, t: &RefTarget) -> Option<RefTarget> {
        let corner = |c: &CellRef| -> Option<CellRef> {
            let (row, col) = self.cell(c.row, c.col)?;
            Some(CellRef { row, col, ..*c })
        };
        match t {
            RefTarget::Cell(c) => corner(c).map(RefTarget::Cell),
            RefTarget::Area(a, b) => {
                self.rect(Rect::new(
                    a.row.min(b.row),
                    a.col.min(b.col),
                    a.row.max(b.row),
                    a.col.max(b.col),
                ))?;
                Some(RefTarget::Area(corner(a)?, corner(b)?))
            }
            // Whole columns and rows move only as whole columns and rows.
            RefTarget::Cols { c0, c1, abs0, abs1 } => {
                let whole = self.src.r0 == 0 && self.src.r1 == MAX_ROWS - 1 && self.at.0 == 0;
                (whole && self.hidden.is_empty())
                    .then(|| {
                        Some(RefTarget::Cols {
                            c0: self.cell(0, *c0)?.1,
                            c1: self.cell(0, *c1)?.1,
                            abs0: *abs0,
                            abs1: *abs1,
                        })
                    })
                    .flatten()
            }
            RefTarget::Rows { r0, r1, abs0, abs1 } => {
                let whole = self.src.c0 == 0 && self.src.c1 == MAX_COLS - 1 && self.at.1 == 0;
                (whole && self.hidden.count(*r0.min(r1), *r0.max(r1)) == 0)
                    .then(|| {
                        Some(RefTarget::Rows {
                            r0: self.cell(*r0, 0)?.0,
                            r1: self.cell(*r1, 0)?.0,
                            abs0: *abs0,
                            abs1: *abs1,
                        })
                    })
                    .flatten()
            }
            RefTarget::Invalid => None,
        }
    }

    /// The reference as written in a formula that was on `was` and is now on `now`; `None` when nothing changes.
    fn reference(&self, r: &Reference, was: SheetId, now: SheetId) -> Option<Reference> {
        let on = match &r.sheet {
            None => was,
            Some(SheetRef::Id(id)) => *id,
            Some(SheetRef::Named(_)) => return None,
        };
        let moved = (on == self.from).then(|| self.target(&r.target)).flatten();
        let to = if moved.is_some() { self.to } else { on };
        // A cell that comes to the formula's own sheet needs no sheet name any more.
        let sheet = match &r.sheet {
            None if to == now => None,
            Some(_) if to == now && moved.is_some() => None,
            _ => Some(SheetRef::Id(to)),
        };
        let next = Reference {
            sheet,
            target: moved.unwrap_or_else(|| r.target.clone()),
        };
        (next != *r).then_some(next)
    }

    fn expr(&self, e: &Expr, was: SheetId, now: SheetId) -> Option<Expr> {
        let mut changes = false;
        e.walk(&mut |x| {
            if let Expr::Ref(r) = x {
                changes |= self.reference(r, was, now).is_some();
            }
        });
        if !changes {
            return None;
        }
        let mut out = e.clone();
        out.for_each_ref_mut(&mut |r| {
            if let Some(n) = self.reference(r, was, now) {
                *r = n;
            }
        });
        Some(out)
    }
}

fn with_expr(f: &Formula, expr: Expr) -> CellInput {
    CellInput::Formula(Arc::new(Formula { expr, ..f.clone() }))
}

impl Workbook {
    /// Moves the cells of `src` on `from` to `at` on `to` (cut and paste): formulas and formats go along, the source is
    /// left empty, and references to the moved cells follow them everywhere. Rows a filter hides stay where they are.
    pub fn move_range(
        &mut self,
        from: SheetId,
        src: Rect,
        to: SheetId,
        at: (u32, u32),
    ) -> Result<EditOutcome, SheetError> {
        let source = self
            .sheet(from)
            .ok_or_else(|| SheetError::NotFound(format!("sheet {from}")))?;
        let dest = self
            .sheet(to)
            .ok_or_else(|| SheetError::NotFound(format!("sheet {to}")))?;
        Self::check_coord(src.r1, src.c1)?;
        Self::check_coord(at.0, at.1)?;
        if from == to && at == (src.r0, src.c0) {
            return self.transact("Move cells", None, vec![]);
        }
        let mv = Move {
            from,
            to,
            src,
            at,
            hidden: self.hidden_rows(source),
        };
        type At = (u32, u32);
        let mut moving: Vec<(At, At, Cell)> = Vec::new();
        let mut off_grid = false;
        source.for_each_cell(&src, |r, c, cell| {
            if mv.hidden.contains(r) {
                return;
            }
            match mv.cell(r, c) {
                Some(p) => moving.push(((r, c), p, cell.clone())),
                None => off_grid = true,
            }
        });
        if off_grid {
            return Err(SheetError::Invalid("the cells don’t fit there".into()));
        }
        if moving.len() > 2_000_000 {
            return Err(SheetError::TooLarge("cut area".into()));
        }
        // The block the cells land on, empty cells included.
        let (rows, cols) = source.extent();
        let last = (
            src.r1.min(rows.saturating_sub(1)).max(src.r0),
            src.c1.min(cols.saturating_sub(1)).max(src.c0),
        );
        let height = last.0 - src.r0 + 1 - mv.hidden.count(src.r0, last.0);
        if height == 0 {
            return self.transact("Move cells", None, vec![]);
        }
        let land = Rect {
            r0: at.0,
            c0: at.1,
            r1: (at.0 + height - 1).min(MAX_ROWS - 1),
            c1: (at.1 + (last.1 - src.c0)).min(MAX_COLS - 1),
        };
        let leaves = |sheet: SheetId, r: u32, c: u32| {
            sheet == from && src.contains(r, c) && !mv.hidden.contains(r)
        };

        let mut ops = Vec::new();
        let empty = |sheet: SheetId, (row, col): (u32, u32)| Op::Cell {
            sheet,
            row,
            col,
            data: None,
        };
        for (p, _, _) in &moving {
            ops.push(empty(from, *p));
        }
        dest.for_each_cell(&land, |r, c, _| {
            if !leaves(to, r, c) {
                ops.push(empty(to, (r, c)));
            }
        });
        for (_, (row, col), cell) in &moving {
            let input = match &cell.input {
                CellInput::Formula(f) => mv
                    .expr(&f.expr, from, to)
                    .map_or_else(|| cell.input.clone(), |e| with_expr(f, e)),
                v => v.clone(),
            };
            ops.push(Op::Cell {
                sheet: to,
                row: *row,
                col: *col,
                data: Some(CellData {
                    input,
                    style: cell.style,
                    value: cell.value.clone(),
                }),
            });
        }
        for s in &self.sheets {
            for (&c, col) in &s.cols {
                for (&r, cell) in col {
                    let CellInput::Formula(f) = &cell.input else {
                        continue;
                    };
                    if leaves(s.id, r, c) || (s.id == to && land.contains(r, c)) {
                        continue;
                    }
                    if let Some(e) = mv.expr(&f.expr, s.id, s.id) {
                        ops.push(Op::Cell {
                            sheet: s.id,
                            row: r,
                            col: c,
                            data: Some(CellData {
                                input: with_expr(f, e),
                                style: cell.style,
                                value: cell.value.clone(),
                            }),
                        });
                    }
                }
            }
        }
        for (key, n) in &self.names {
            // A name without a sheet reads the sheet the cells leave.
            if let Some(e) = mv.expr(&n.expr, from, from) {
                ops.push(Op::Name {
                    key: key.clone(),
                    value: Some(DefinedName {
                        name: n.name.clone(),
                        expr: Arc::new(e),
                    }),
                });
            }
        }

        // Dropdown lists go along with their cells.
        if !source.lists.is_empty() || !dest.lists.is_empty() {
            let mut going: Vec<CellList> = Vec::new();
            for l in &source.lists {
                if let Some(rect) = l.rect.intersection(&src)
                    && let Some(rect) = mv.rect(rect)
                {
                    going.push(CellList { rect, ..l.clone() });
                }
            }
            let left = cleared(&source.lists, &src);
            let mut there = cleared(if from == to { &left } else { &dest.lists }, &land);
            there.extend(going);
            // The cells a list reads its choices from may be the ones that move.
            let follow = |lists: Vec<CellList>, on: SheetId| -> Vec<CellList> {
                joined(
                    lists
                        .into_iter()
                        .map(|l| match &l.source {
                            ListSource::Range(e) => match mv.expr(e, on, on) {
                                Some(mut e) => {
                                    // (A list always says which sheet its choices are on.)
                                    e.for_each_ref_mut(&mut |r| {
                                        if r.sheet.is_none() {
                                            r.sheet = Some(SheetRef::Id(on));
                                        }
                                    });
                                    CellList {
                                        source: ListSource::Range(Arc::new(e)),
                                        ..l
                                    }
                                }
                                None => l,
                            },
                            ListSource::Values(_) => l,
                        })
                        .collect(),
                )
            };
            let there = follow(there, to);
            if there != dest.lists {
                ops.push(Op::Lists {
                    sheet: to,
                    lists: there,
                });
            }
            if from != to {
                let left = follow(left, from);
                if left != source.lists {
                    ops.push(Op::Lists {
                        sheet: from,
                        lists: left,
                    });
                }
            }
        }

        let goes: Vec<Rect> = source
            .merges
            .iter()
            .filter(|m| mv.rect(**m).is_some())
            .copied()
            .collect();
        let landed = goes.iter().filter_map(|m| mv.rect(*m));
        let stay = |sheet: SheetId, merges: &[Rect]| -> Vec<Rect> {
            merges
                .iter()
                .filter(|m| !(sheet == from && goes.contains(m)))
                .filter(|m| !(sheet == to && m.intersects(&land)))
                .copied()
                .collect()
        };
        let mut dest_merges = stay(to, &dest.merges);
        dest_merges.extend(landed);
        if dest_merges != dest.merges {
            ops.push(Op::Merges {
                sheet: to,
                merges: dest_merges,
            });
        }
        if from != to {
            let left = stay(from, &source.merges);
            if left != source.merges {
                ops.push(Op::Merges {
                    sheet: from,
                    merges: left,
                });
            }
        } else {
            let mut charts = source.charts.clone();
            for c in &mut charts {
                if let Ok(r) = parse_chart_range(&c.spec.range, &source.name)
                    && let Some(r) = mv.rect(r)
                {
                    c.spec.range = format_rect(&r);
                }
            }
            if charts != source.charts {
                ops.push(Op::Charts {
                    sheet: from,
                    charts,
                });
            }
        }
        let mut out = self.transact("Move cells", None, ops)?;
        out.area = Some(land);
        Ok(out)
    }
}
