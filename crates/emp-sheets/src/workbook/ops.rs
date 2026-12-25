//! Primitive, invertible edit operations, the undo stack (200 groups per workbook, §14.2), and the
//! high-level edit API used by the IPC layer.

use super::lists::CellList;
use super::objects::{AutoFilter, SheetChart};
use super::recalc::{RecalcReport, Seeds};
use super::sheet::{Cell, CellInput, CondFormatRule, Sheet};
use super::structural::StructOp;
use super::style::{CellStyle, StylePatch};
use super::{
    CalcSettings, DefinedName, ParsedInput, SheetError, Workbook, is_valid_name, parse_input_with,
};
use crate::address::{CellKey, Rect, SheetId, is_valid_sheet_name};
use crate::datetime::DateRules;
use crate::limits::{MAX_COLS, MAX_ROWS, UNDO_GROUPS};
use crate::value::Value;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, VecDeque};
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::Arc;

/// The full content of a cell, used for undo snapshots.
#[derive(Clone, Debug, PartialEq)]
pub struct CellData {
    /// Entered content.
    pub input: CellInput,
    /// Style id.
    pub style: u32,
    /// Cached value.
    pub value: Value,
}

impl From<Cell> for CellData {
    fn from(c: Cell) -> Self {
        CellData {
            input: c.input,
            style: c.style,
            value: c.value,
        }
    }
}

/// A primitive operation. Applying one returns its inverse.
#[derive(Clone, Debug)]
pub enum Op {
    /// Replace a cell (or remove it with `None`).
    Cell {
        /// Sheet.
        sheet: SheetId,
        /// Row.
        row: u32,
        /// Column.
        col: u32,
        /// New content.
        data: Option<CellData>,
    },
    /// Insert/delete rows or columns.
    Structural(Box<StructOp>),
    /// Insert a sheet at a tab position.
    AddSheet {
        /// Tab position.
        index: usize,
        /// The sheet.
        sheet: Box<Sheet>,
    },
    /// Remove a sheet.
    RemoveSheet {
        /// Sheet id.
        id: SheetId,
    },
    /// Set sheet metadata.
    SheetMeta {
        /// Sheet id.
        id: SheetId,
        /// Name.
        name: String,
        /// Tab colour.
        color: Option<String>,
        /// Hidden.
        hidden: bool,
        /// Frozen `(rows, cols)`.
        frozen: (u32, u32),
    },
    /// Move a sheet to a tab position.
    MoveSheet {
        /// Sheet id.
        id: SheetId,
        /// New tab position.
        index: usize,
    },
    /// Set or remove a defined name.
    Name {
        /// Upper-case key.
        key: String,
        /// New value.
        value: Option<DefinedName>,
    },
    /// Replace the merges of a sheet.
    Merges {
        /// Sheet.
        sheet: SheetId,
        /// Merges.
        merges: Vec<Rect>,
    },
    /// Replace custom row heights (`rows = true`) or column widths.
    Sizes {
        /// Sheet.
        sheet: SheetId,
        /// Rows or columns.
        rows: bool,
        /// Sizes.
        map: BTreeMap<u32, f64>,
    },
    /// Replace the default styles of whole columns and rows.
    AxisStyles {
        /// Sheet.
        sheet: SheetId,
        /// Column → style.
        cols: BTreeMap<u32, u32>,
        /// Row → style.
        rows: BTreeMap<u32, u32>,
    },
    /// Replace conditional formats.
    CondFormats {
        /// Sheet.
        sheet: SheetId,
        /// Rules.
        rules: Vec<CondFormatRule>,
    },
    /// Replace the dropdown lists.
    Lists {
        /// Sheet.
        sheet: SheetId,
        /// Lists.
        lists: Vec<CellList>,
    },
    /// Replace charts.
    Charts {
        /// Sheet.
        sheet: SheetId,
        /// Charts.
        charts: Vec<SheetChart>,
    },
    /// Replace (or remove) the filter.
    Filter {
        /// Sheet.
        sheet: SheetId,
        /// Filter.
        filter: Option<AutoFilter>,
    },
    /// Replace calculation settings.
    Calc(CalcSettings),
}

/// Side effects of applied operations, turned into a recalculation.
#[derive(Debug, Default)]
pub(crate) struct Effects {
    pub seeds: Seeds,
    pub rebuild: bool,
    pub sheets: Vec<SheetId>,
}

impl Effects {
    fn sheet(&mut self, id: SheetId) {
        if !self.sheets.contains(&id) {
            self.sheets.push(id);
        }
    }
}

/// One undo step.
#[derive(Clone, Debug)]
pub struct UndoGroup {
    /// Label ("Typing", "Paste", …).
    pub label: String,
    key: Option<String>,
    ops: Vec<Op>,
}

/// Undo and redo stacks.
#[derive(Clone, Debug, Default)]
pub struct UndoStack {
    undo: VecDeque<UndoGroup>,
    redo: Vec<UndoGroup>,
}

impl UndoStack {
    /// Number of undo groups.
    pub fn undo_len(&self) -> usize {
        self.undo.len()
    }
    /// Number of redo groups.
    pub fn redo_len(&self) -> usize {
        self.redo.len()
    }
    /// Labels of the undo groups, most recent last.
    pub fn labels(&self) -> Vec<String> {
        self.undo.iter().map(|g| g.label.clone()).collect()
    }
    fn push(&mut self, g: UndoGroup) {
        self.redo.clear();
        if let (Some(k), Some(top)) = (&g.key, self.undo.back_mut())
            && top.key.as_ref() == Some(k)
        {
            top.ops.extend(g.ops);
            return;
        }
        self.undo.push_back(g);
        while self.undo.len() > UNDO_GROUPS {
            self.undo.pop_front();
        }
    }
}

/// One cell edit (`sheet_set_cells` item). `input: None` clears the content.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CellEdit {
    /// Row.
    pub row: u32,
    /// Column.
    pub col: u32,
    /// Typed text, or `None` to clear.
    pub input: Option<String>,
}

/// One cell of [`SheetContent`].
#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ContentCell {
    /// Row.
    pub row: u32,
    /// Column.
    pub col: u32,
    /// Typed text.
    pub input: String,
    /// Its look.
    #[serde(default)]
    pub style: Option<CellStyle>,
}

/// What a new sheet starts with (`sheet_add.content`).
#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SheetContent {
    /// Cells.
    pub cells: Vec<ContentCell>,
    /// Column widths.
    #[serde(default)]
    pub col_widths: Vec<(u32, f64)>,
    /// Frozen `(rows, columns)`.
    #[serde(default)]
    pub frozen: (u32, u32),
}

/// A rejected cell edit.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CellError {
    /// Row.
    pub row: u32,
    /// Column.
    pub col: u32,
    /// Message (formula parse errors include the span in `from..to`).
    pub message: String,
}

/// Result of an edit.
#[derive(Clone, Debug, Default)]
pub struct EditOutcome {
    /// Recalculation report.
    pub report: RecalcReport,
    /// Sheets touched by the edit.
    pub changed_sheets: Vec<SheetId>,
    /// Rejected edits.
    pub errors: Vec<CellError>,
    /// Workbook revision after the edit.
    pub rev: u64,
    /// The cells a sort sorted (heading left out; wider than the request when the rest of the table came along), or the
    /// ones a paste filled.
    pub area: Option<Rect>,
}

/// What `clear` removes.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ClearWhat {
    /// Content and formats.
    All,
    /// Content only.
    Contents,
    /// Formats only.
    Formats,
}

/// Row or column axis.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Axis {
    /// Rows.
    Rows,
    /// Columns.
    Cols,
}

const STYLE_FILL_LIMIT: u64 = 100_000;
/// Most whole rows one format gives a default style.
const MAX_STYLED_ROWS: u32 = 10_000;

impl Workbook {
    pub(crate) fn apply_op(&mut self, op: Op, fx: &mut Effects) -> Result<Op, SheetError> {
        match op {
            Op::Cell {
                sheet,
                row,
                col,
                data,
            } => {
                let key = CellKey::new(sheet, row, col);
                let s = self
                    .sheet_mut(sheet)
                    .ok_or_else(|| SheetError::NotFound(format!("sheet {sheet}")))?;
                let prev = s.take(row, col);
                if let Some(rect) = s.clear_spill((row, col)) {
                    fx.seeds.rects.push((sheet, rect));
                }
                s.blocked.remove(&(row, col));
                let new_formula = data.as_ref().is_some_and(|d| d.input.is_formula());
                if let Some(d) = data
                    && (d.style != 0 || !matches!(&d.input, CellInput::Value(Value::Empty)))
                {
                    let value = match &d.input {
                        CellInput::Value(v) => v.clone(),
                        CellInput::Formula(_) => d.value.clone(),
                    };
                    s.put(
                        row,
                        col,
                        Cell {
                            input: d.input.clone(),
                            value,
                            style: d.style,
                        },
                    );
                    if let CellInput::Formula(f) = &d.input {
                        let p = self.precedents(&f.expr, sheet);
                        self.deps.set(key, &p, f.volatile || f.external);
                    }
                }
                if prev.as_ref().is_some_and(|c| c.input.is_formula()) && !new_formula {
                    self.deps.remove(key);
                }
                fx.seeds.positions.push(key);
                if new_formula {
                    fx.seeds.formulas.push(key);
                }
                fx.sheet(sheet);
                Ok(Op::Cell {
                    sheet,
                    row,
                    col,
                    data: prev.map(CellData::from),
                })
            }
            Op::Structural(st) => self.apply_structural(*st, fx),
            Op::AddSheet { index, sheet } => {
                let id = sheet.id;
                if self.sheet(id).is_some() {
                    return Err(SheetError::Invalid("sheet id already exists".into()));
                }
                let idx = index.min(self.sheets.len());
                self.sheets.insert(idx, *sheet);
                if id >= self.next_sheet_id {
                    self.next_sheet_id = id.wrapping_add(1);
                }
                self.rebind_all();
                fx.rebuild = true;
                fx.seeds.all = true;
                fx.sheet(id);
                Ok(Op::RemoveSheet { id })
            }
            Op::RemoveSheet { id } => {
                let idx = self
                    .sheet_index(id)
                    .ok_or_else(|| SheetError::NotFound(format!("sheet {id}")))?;
                let sheet = self.sheets.remove(idx);
                fx.rebuild = true;
                fx.seeds.all = true;
                fx.sheet(id);
                Ok(Op::AddSheet {
                    index: idx,
                    sheet: Box::new(sheet),
                })
            }
            Op::SheetMeta {
                id,
                name,
                color,
                hidden,
                frozen,
            } => {
                let s = self
                    .sheet_mut(id)
                    .ok_or_else(|| SheetError::NotFound(format!("sheet {id}")))?;
                let inv = Op::SheetMeta {
                    id,
                    name: s.name.clone(),
                    color: s.color.clone(),
                    hidden: s.hidden,
                    frozen: (s.frozen_rows, s.frozen_cols),
                };
                let renamed = s.name != name;
                s.name = name;
                s.color = color;
                s.hidden = hidden;
                s.frozen_rows = frozen.0;
                s.frozen_cols = frozen.1;
                if renamed {
                    self.rebind_all();
                    fx.rebuild = true;
                    fx.seeds.all = true;
                }
                fx.sheet(id);
                Ok(inv)
            }
            Op::MoveSheet { id, index } => {
                let idx = self
                    .sheet_index(id)
                    .ok_or_else(|| SheetError::NotFound(format!("sheet {id}")))?;
                let s = self.sheets.remove(idx);
                let to = index.min(self.sheets.len());
                self.sheets.insert(to, s);
                fx.sheet(id);
                Ok(Op::MoveSheet { id, index: idx })
            }
            Op::Name { key, value } => {
                let prev = match value {
                    Some(v) => self.names.insert(key.clone(), v),
                    None => self.names.remove(&key),
                };
                for f in self.deps.name_dependents(&key) {
                    fx.seeds.formulas.push(f);
                }
                fx.rebuild = true;
                Ok(Op::Name { key, value: prev })
            }
            Op::Merges { sheet, merges } => {
                let s = self
                    .sheet_mut(sheet)
                    .ok_or_else(|| SheetError::NotFound(format!("sheet {sheet}")))?;
                let prev = std::mem::replace(&mut s.merges, merges);
                fx.sheet(sheet);
                Ok(Op::Merges {
                    sheet,
                    merges: prev,
                })
            }
            Op::Sizes { sheet, rows, map } => {
                let s = self
                    .sheet_mut(sheet)
                    .ok_or_else(|| SheetError::NotFound(format!("sheet {sheet}")))?;
                let prev = if rows {
                    std::mem::replace(&mut s.row_heights, map)
                } else {
                    std::mem::replace(&mut s.col_widths, map)
                };
                fx.sheet(sheet);
                Ok(Op::Sizes {
                    sheet,
                    rows,
                    map: prev,
                })
            }
            Op::AxisStyles { sheet, cols, rows } => {
                let s = self
                    .sheet_mut(sheet)
                    .ok_or_else(|| SheetError::NotFound(format!("sheet {sheet}")))?;
                let cols = std::mem::replace(&mut s.col_styles, cols);
                let rows = std::mem::replace(&mut s.row_styles, rows);
                fx.sheet(sheet);
                Ok(Op::AxisStyles { sheet, cols, rows })
            }
            Op::CondFormats { sheet, rules } => {
                let s = self
                    .sheet_mut(sheet)
                    .ok_or_else(|| SheetError::NotFound(format!("sheet {sheet}")))?;
                let prev = std::mem::replace(&mut s.cond_formats, rules);
                fx.sheet(sheet);
                Ok(Op::CondFormats { sheet, rules: prev })
            }
            Op::Lists { sheet, lists } => {
                let s = self
                    .sheet_mut(sheet)
                    .ok_or_else(|| SheetError::NotFound(format!("sheet {sheet}")))?;
                let prev = std::mem::replace(&mut s.lists, lists);
                fx.sheet(sheet);
                Ok(Op::Lists { sheet, lists: prev })
            }
            Op::Charts { sheet, charts } => {
                let s = self
                    .sheet_mut(sheet)
                    .ok_or_else(|| SheetError::NotFound(format!("sheet {sheet}")))?;
                let prev = std::mem::replace(&mut s.charts, charts);
                fx.sheet(sheet);
                Ok(Op::Charts {
                    sheet,
                    charts: prev,
                })
            }
            Op::Filter { sheet, filter } => {
                let s = self
                    .sheet_mut(sheet)
                    .ok_or_else(|| SheetError::NotFound(format!("sheet {sheet}")))?;
                let prev = std::mem::replace(&mut s.filter, filter);
                fx.sheet(sheet);
                Ok(Op::Filter {
                    sheet,
                    filter: prev,
                })
            }
            Op::Calc(c) => {
                let prev = std::mem::replace(&mut self.calc, c);
                fx.seeds.all = true;
                Ok(Op::Calc(prev))
            }
        }
    }

    /// Re-bind sheet names in every formula and name (after sheets are added or renamed).
    pub(crate) fn rebind_all(&mut self) {
        let lookup: Vec<(String, SheetId)> = self
            .sheets
            .iter()
            .map(|s| (s.name.to_lowercase(), s.id))
            .collect();
        let bind = |e: &mut crate::ast::Expr| {
            e.for_each_ref_mut(&mut |r| {
                if let Some(crate::ast::SheetRef::Named(n)) = &r.sheet {
                    let l = n.to_lowercase();
                    if let Some((_, id)) = lookup.iter().find(|(name, _)| *name == l) {
                        r.sheet = Some(crate::ast::SheetRef::Id(*id));
                    }
                }
            });
        };
        for s in self.sheets.iter_mut() {
            for col in s.cols.values_mut() {
                for cell in col.values_mut() {
                    if let CellInput::Formula(f) = &cell.input {
                        let needs = {
                            let mut n = false;
                            f.expr.walk(&mut |e| {
                                if let crate::ast::Expr::Ref(r) = e
                                    && matches!(r.sheet, Some(crate::ast::SheetRef::Named(_)))
                                {
                                    n = true;
                                }
                            });
                            n
                        };
                        if needs {
                            let mut nf = (**f).clone();
                            bind(&mut nf.expr);
                            cell.input = CellInput::Formula(Arc::new(nf));
                        }
                    }
                }
            }
        }
        for n in self.names.values_mut() {
            let mut e = (*n.expr).clone();
            bind(&mut e);
            n.expr = Arc::new(e);
        }
    }

    /// Apply operations as one undo group and recalculate.
    pub(crate) fn transact(
        &mut self,
        label: &str,
        key: Option<String>,
        ops: Vec<Op>,
    ) -> Result<EditOutcome, SheetError> {
        let r = catch_unwind(AssertUnwindSafe(|| -> Result<EditOutcome, SheetError> {
            let mut fx = Effects::default();
            let mut inverses = Vec::with_capacity(ops.len());
            for op in ops {
                match self.apply_op(op, &mut fx) {
                    Ok(inv) => inverses.push(inv),
                    Err(e) => {
                        // roll back what was applied
                        let mut rb = Effects::default();
                        for inv in inverses.into_iter().rev() {
                            let _ = self.apply_op(inv, &mut rb);
                        }
                        self.finish(rb);
                        return Err(e);
                    }
                }
            }
            if !inverses.is_empty() {
                inverses.reverse();
                self.undo.push(UndoGroup {
                    label: label.to_string(),
                    key,
                    ops: inverses,
                });
            }
            Ok(self.finish(fx))
        }));
        r.unwrap_or_else(|_| Err(SheetError::Internal("edit panicked".into())))
    }

    pub(crate) fn finish(&mut self, fx: Effects) -> EditOutcome {
        if fx.rebuild {
            self.rebuild_deps();
        }
        let edited = fx.seeds.positions.clone();
        let mut report = self.guarded_recalc(fx.seeds, None);
        // Edited cells are always reported as changed so the grid repaints them.
        report.changed.extend(edited);
        report.changed.sort_unstable();
        report.changed.dedup();
        self.touch();
        EditOutcome {
            report,
            changed_sheets: fx.sheets,
            errors: Vec::new(),
            rev: self.rev,
            area: None,
        }
    }

    fn replay(&mut self, from_undo: bool) -> Option<EditOutcome> {
        let group = if from_undo {
            self.undo.undo.pop_back()?
        } else {
            self.undo.redo.pop()?
        };
        let mut fx = Effects::default();
        let mut inverses = Vec::with_capacity(group.ops.len());
        for op in group.ops {
            if let Ok(inv) = self.apply_op(op, &mut fx) {
                inverses.push(inv);
            }
        }
        inverses.reverse();
        let g = UndoGroup {
            label: group.label,
            key: None,
            ops: inverses,
        };
        if from_undo {
            self.undo.redo.push(g);
        } else {
            self.undo.undo.push_back(g);
        }
        Some(self.finish(fx))
    }

    /// Undo the last group. Returns `None` when there is nothing to undo.
    pub fn undo(&mut self) -> Option<EditOutcome> {
        catch_unwind(AssertUnwindSafe(|| self.replay(true)))
            .ok()
            .flatten()
    }

    /// Redo the last undone group.
    pub fn redo(&mut self) -> Option<EditOutcome> {
        catch_unwind(AssertUnwindSafe(|| self.replay(false)))
            .ok()
            .flatten()
    }

    /// The undo stack (labels and sizes).
    pub fn undo_stack(&self) -> &UndoStack {
        &self.undo
    }

    /// Build the cell data for typed text, keeping the existing style (and adding a format hint).
    pub(crate) fn cell_data_for_input(
        &mut self,
        sheet: SheetId,
        row: u32,
        col: u32,
        input: Option<&str>,
    ) -> Result<Option<CellData>, String> {
        self.cell_data_by_rules(sheet, row, col, input, self.date_rules())
    }

    /// [`Workbook::cell_data_for_input`] with dates read by `rules` (a pasted column shows its own order).
    pub(crate) fn cell_data_by_rules(
        &mut self,
        sheet: SheetId,
        row: u32,
        col: u32,
        input: Option<&str>,
        rules: DateRules,
    ) -> Result<Option<CellData>, String> {
        let existing_style = self.sheet(sheet).map_or(0, |s| s.base_style(row, col));
        let text = input.unwrap_or("");
        match parse_input_with(text, rules) {
            ParsedInput::Clear => {
                // An empty cell needs no style of its own when its row or column gives it the same one.
                let given = self.sheet(sheet).map_or(0, |s| s.default_style(row, col));
                if existing_style == given {
                    Ok(None)
                } else {
                    Ok(Some(CellData {
                        input: CellInput::Value(Value::Empty),
                        style: existing_style,
                        value: Value::Empty,
                    }))
                }
            }
            ParsedInput::Value(v, hint) => {
                let mut style = existing_style;
                if let Some(h) = hint
                    && self.styles.num_fmt(style).is_none()
                {
                    style = self.with_num_fmt(style, h);
                }
                Ok(Some(CellData {
                    input: CellInput::Value(v.clone()),
                    style,
                    value: v,
                }))
            }
            ParsedInput::Formula(src) => match self.compile(&src) {
                Ok(f) => {
                    let mut style = existing_style;
                    // `=A1+30` under a date shows as a date, `=SUM(C2:C9)` over dollars as dollars.
                    if self.styles.num_fmt(style).is_none()
                        && let Some(code) = self.inferred_format(sheet, &f.expr)
                    {
                        style = self.with_num_fmt(style, &code);
                    }
                    Ok(Some(CellData {
                        input: CellInput::Formula(Arc::new(f)),
                        style,
                        value: Value::Empty,
                    }))
                }
                Err(SheetError::Parse(p)) => {
                    Err(format!("{} ({}..{})", p.message, p.start + 1, p.end + 1))
                }
                Err(e) => Err(e.to_string()),
            },
        }
    }

    fn with_num_fmt(&mut self, style: u32, code: &str) -> u32 {
        let patch = StylePatch {
            num_fmt: Some(Some(code.to_string())),
            ..Default::default()
        };
        self.styles.patched(style, &patch)
    }

    /// Set cell inputs (typing, paste of text). Invalid formulas are reported in `errors` and skipped.
    pub fn set_cells(
        &mut self,
        sheet: SheetId,
        edits: &[CellEdit],
        undo_group: Option<&str>,
    ) -> Result<EditOutcome, SheetError> {
        if self.sheet(sheet).is_none() {
            return Err(SheetError::NotFound(format!("sheet {sheet}")));
        }
        let mut ops = Vec::with_capacity(edits.len());
        let mut errors = Vec::new();
        let mut choices = HashMap::new();
        let has_lists = self.sheet(sheet).is_some_and(|s| !s.lists.is_empty());
        for e in edits {
            Self::check_coord(e.row, e.col)?;
            if e.input
                .as_ref()
                .is_some_and(|s| s.chars().count() > crate::limits::MAX_FORMULA_LEN * 4)
            {
                errors.push(CellError {
                    row: e.row,
                    col: e.col,
                    message: "Input is too long".into(),
                });
                continue;
            }
            let accepted = if has_lists {
                let typed = e.input.as_deref().unwrap_or("");
                self.list_accepts(sheet, (e.row, e.col), typed, &mut choices)
            } else {
                Ok(None)
            };
            let read = accepted.and_then(|choice| {
                let input = choice.as_deref().or(e.input.as_deref());
                self.cell_data_for_input(sheet, e.row, e.col, input)
            });
            match read {
                Ok(data) => ops.push(Op::Cell {
                    sheet,
                    row: e.row,
                    col: e.col,
                    data,
                }),
                Err(message) => errors.push(CellError {
                    row: e.row,
                    col: e.col,
                    message,
                }),
            }
        }
        // A number typed between a list and its total joins the total (one number at a time, as a person adds a line).
        if let ([edit], [Op::Cell { data: Some(d), .. }]) = (edits, ops.as_slice())
            && matches!(d.input, CellInput::Value(Value::Number(_)))
            && let Some(total) = self.extended_total(sheet, edit.row, edit.col)
        {
            ops.push(total);
        }
        let mut out = self.transact("Edit cells", undo_group.map(|s| s.to_string()), ops)?;
        out.errors = errors;
        Ok(out)
    }

    /// Set one cell from typed text (convenience).
    pub fn set_input(
        &mut self,
        sheet: SheetId,
        row: u32,
        col: u32,
        input: &str,
    ) -> Result<EditOutcome, SheetError> {
        let edit = CellEdit {
            row,
            col,
            input: if input.is_empty() {
                None
            } else {
                Some(input.to_string())
            },
        };
        let out = self.set_cells(sheet, &[edit], None)?;
        if let Some(e) = out.errors.first() {
            return Err(SheetError::Invalid(e.message.clone()));
        }
        Ok(out)
    }

    /// Apply a style patch to rectangles. Rows a filter hides keep their look.
    pub fn set_style(
        &mut self,
        sheet: SheetId,
        rects: &[Rect],
        patch: &StylePatch,
    ) -> Result<EditOutcome, SheetError> {
        let s = self
            .sheet(sheet)
            .ok_or_else(|| SheetError::NotFound(format!("sheet {sheet}")))?;
        let hidden = self.hidden_rows(s);
        let mut targets: Vec<(u32, u32, Option<Cell>)> = Vec::new();
        // Whole columns and rows also get a default style, so cells filled in later look the same.
        let (mut col_styles, mut row_styles) = (s.col_styles.clone(), s.row_styles.clone());
        for rect in rects {
            let whole_cols = rect.r0 == 0 && rect.r1 == MAX_ROWS - 1;
            if whole_cols {
                for c in rect.c0..=rect.c1 {
                    let ns = self
                        .styles
                        .patched(col_styles.get(&c).copied().unwrap_or(0), patch);
                    if ns == 0 {
                        col_styles.remove(&c);
                    } else {
                        col_styles.insert(c, ns);
                    }
                }
                if rect.c0 == 0 && rect.c1 == MAX_COLS - 1 {
                    for ns in row_styles.values_mut() {
                        *ns = self.styles.patched(*ns, patch);
                    }
                }
            } else if rect.c0 == 0 && rect.c1 == MAX_COLS - 1 && rect.rows() <= MAX_STYLED_ROWS {
                for r in (rect.r0..=rect.r1).filter(|r| !hidden.contains(*r)) {
                    let ns = self
                        .styles
                        .patched(row_styles.get(&r).copied().unwrap_or(0), patch);
                    if ns == 0 {
                        row_styles.remove(&r);
                    } else {
                        row_styles.insert(r, ns);
                    }
                }
            }
        }
        let s = self
            .sheet(sheet)
            .ok_or_else(|| SheetError::NotFound(format!("sheet {sheet}")))?;
        for rect in rects {
            let whole_cols = rect.r0 == 0 && rect.r1 == MAX_ROWS - 1;
            let whole_rows = rect.c0 == 0 && rect.c1 == MAX_COLS - 1;
            let whole = whole_cols || whole_rows;
            // Where a styled column crosses a styled row, the empty cell gets both looks as its own.
            let crossing: Vec<(u32, u32)> = match (whole_cols, whole_rows) {
                (true, false) => s
                    .row_styles
                    .keys()
                    .flat_map(|&r| (rect.c0..=rect.c1).map(move |c| (r, c)))
                    .take(STYLE_FILL_LIMIT as usize)
                    .collect(),
                (false, true) => s
                    .col_styles
                    .keys()
                    .flat_map(|&c| (rect.r0..=rect.r1).map(move |r| (r, c)))
                    .take(STYLE_FILL_LIMIT as usize)
                    .collect(),
                _ => Vec::new(),
            };
            targets.extend(
                crossing
                    .into_iter()
                    .filter(|&(r, c)| !hidden.contains(r) && s.cell(r, c).is_none())
                    .map(|(r, c)| (r, c, None)),
            );
            if rect.area() <= STYLE_FILL_LIMIT && !whole {
                for r in (rect.r0..=rect.r1).filter(|r| !hidden.contains(*r)) {
                    for c in rect.c0..=rect.c1 {
                        targets.push((r, c, s.cell(r, c).cloned()));
                    }
                }
            } else {
                s.for_each_cell(rect, |r, c, cell| {
                    if !hidden.contains(r) {
                        targets.push((r, c, Some(cell.clone())));
                    }
                });
            }
        }
        let mut ops = Vec::with_capacity(targets.len());
        for (r, c, cell) in targets {
            let (input, value, style) = match cell {
                Some(cell) => (cell.input, cell.value, cell.style),
                None => {
                    let given = self.sheet(sheet).map_or(0, |s| s.default_style(r, c));
                    (CellInput::Value(Value::Empty), Value::Empty, given)
                }
            };
            let ns = self.styles.patched(style, patch);
            if ns == style {
                continue;
            }
            ops.push(Op::Cell {
                sheet,
                row: r,
                col: c,
                data: Some(CellData {
                    input,
                    style: ns,
                    value,
                }),
            });
        }
        if self
            .sheet(sheet)
            .is_some_and(|s| s.col_styles != col_styles || s.row_styles != row_styles)
        {
            ops.push(Op::AxisStyles {
                sheet,
                cols: col_styles,
                rows: row_styles,
            });
        }
        self.transact("Format cells", None, ops)
    }

    /// Clear contents and/or formats. Rows a filter hides keep theirs: nobody sees them go.
    pub fn clear(
        &mut self,
        sheet: SheetId,
        rects: &[Rect],
        what: ClearWhat,
    ) -> Result<EditOutcome, SheetError> {
        let s = self
            .sheet(sheet)
            .ok_or_else(|| SheetError::NotFound(format!("sheet {sheet}")))?;
        let hidden = self.hidden_rows(s);
        let mut ops = Vec::new();
        for rect in rects {
            s.for_each_cell(rect, |r, c, cell| {
                if hidden.contains(r) {
                    return;
                }
                let data = match what {
                    ClearWhat::All => None,
                    ClearWhat::Contents => {
                        if cell.style == 0 {
                            None
                        } else {
                            Some(CellData {
                                input: CellInput::Value(Value::Empty),
                                style: cell.style,
                                value: Value::Empty,
                            })
                        }
                    }
                    ClearWhat::Formats => {
                        if !cell.has_content() {
                            None
                        } else {
                            Some(CellData {
                                input: cell.input.clone(),
                                style: 0,
                                value: cell.value.clone(),
                            })
                        }
                    }
                };
                ops.push(Op::Cell {
                    sheet,
                    row: r,
                    col: c,
                    data,
                });
            });
        }
        // Whole columns and rows lose the look their empty cells would take, too.
        if what != ClearWhat::Contents {
            let (mut cols, mut rows) = (s.col_styles.clone(), s.row_styles.clone());
            for rect in rects {
                if rect.r0 == 0 && rect.r1 == MAX_ROWS - 1 {
                    cols.retain(|c, _| *c < rect.c0 || *c > rect.c1);
                }
                if rect.c0 == 0 && rect.c1 == MAX_COLS - 1 {
                    rows.retain(|r, _| *r < rect.r0 || *r > rect.r1);
                }
            }
            if cols != s.col_styles || rows != s.row_styles {
                ops.push(Op::AxisStyles { sheet, cols, rows });
            }
        }
        self.transact("Clear", None, ops)
    }

    /// Add a sheet after `after` (or at the end). Returns its id.
    pub fn add_sheet(
        &mut self,
        name: Option<&str>,
        after: Option<SheetId>,
    ) -> Result<SheetId, SheetError> {
        let name = match name {
            Some(n) => {
                if !is_valid_sheet_name(n) {
                    return Err(SheetError::Invalid(format!("invalid sheet name: {n}")));
                }
                if self.sheet_by_name(n).is_some() {
                    return Err(SheetError::Invalid(format!(
                        "a sheet named {n} already exists"
                    )));
                }
                n.to_string()
            }
            None => self.unique_sheet_name(&format!("Sheet{}", self.sheets.len() + 1)),
        };
        let index = match after {
            Some(a) => self
                .sheet_index(a)
                .map(|i| i + 1)
                .unwrap_or(self.sheets.len()),
            None => self.sheets.len(),
        };
        let id = self.next_sheet_id;
        let sheet = Sheet::new(id, name);
        self.transact(
            "Add sheet",
            None,
            vec![Op::AddSheet {
                index,
                sheet: Box::new(sheet),
            }],
        )?;
        Ok(id)
    }

    /// Adds a sheet that is filled at once (a summary of a table): one undo step takes all of it away again. A name that
    /// is taken gets a number.
    pub fn add_filled_sheet(
        &mut self,
        name: Option<&str>,
        after: Option<SheetId>,
        content: &SheetContent,
    ) -> Result<SheetId, SheetError> {
        let base = name.map_or_else(|| format!("Sheet{}", self.sheets.len() + 1), str::to_owned);
        if !is_valid_sheet_name(&base) {
            return Err(SheetError::Invalid(format!("invalid sheet name: {base}")));
        }
        let name = if self.sheet_by_name(&base).is_some() {
            self.unique_sheet_name(&base)
        } else {
            base
        };
        let index = after
            .and_then(|a| self.sheet_index(a))
            .map_or(self.sheets.len(), |i| i + 1);
        let id = self.next_sheet_id;
        let mut sheet = Sheet::new(id, name);
        sheet.col_widths = content.col_widths.iter().copied().collect();
        (sheet.frozen_rows, sheet.frozen_cols) = content.frozen;
        let mut cells = Vec::with_capacity(content.cells.len());
        for c in &content.cells {
            Self::check_coord(c.row, c.col)?;
            let mut data = self
                .cell_data_for_input(id, c.row, c.col, Some(&c.input))
                .map_err(SheetError::Invalid)?
                .unwrap_or(CellData {
                    input: CellInput::Value(Value::Empty),
                    style: 0,
                    value: Value::Empty,
                });
            if let Some(st) = &c.style {
                data.style = self.styles.intern(st.clone());
            }
            cells.push(Op::Cell {
                sheet: id,
                row: c.row,
                col: c.col,
                data: Some(data),
            });
        }
        let mut ops = vec![Op::AddSheet {
            index,
            sheet: Box::new(sheet),
        }];
        ops.extend(cells);
        self.transact("Add sheet", None, ops)?;
        Ok(id)
    }

    /// Update sheet name / colour / hidden.
    pub fn update_sheet(
        &mut self,
        id: SheetId,
        name: Option<&str>,
        color: Option<Option<String>>,
        hidden: Option<bool>,
    ) -> Result<EditOutcome, SheetError> {
        let s = self
            .sheet(id)
            .ok_or_else(|| SheetError::NotFound(format!("sheet {id}")))?;
        let mut new_name = s.name.clone();
        if let Some(n) = name {
            if !is_valid_sheet_name(n) {
                return Err(SheetError::Invalid(format!("invalid sheet name: {n}")));
            }
            if let Some(other) = self.sheet_by_name(n)
                && other.id != id
            {
                return Err(SheetError::Invalid(format!(
                    "a sheet named {n} already exists"
                )));
            }
            new_name = n.to_string();
        }
        if hidden == Some(true)
            && self
                .sheets
                .iter()
                .filter(|x| !x.hidden && x.id != id)
                .count()
                == 0
        {
            return Err(SheetError::Invalid(
                "at least one sheet must stay visible".into(),
            ));
        }
        let op = Op::SheetMeta {
            id,
            name: new_name,
            color: color.unwrap_or_else(|| s.color.clone()),
            hidden: hidden.unwrap_or(s.hidden),
            frozen: (s.frozen_rows, s.frozen_cols),
        };
        self.transact("Update sheet", None, vec![op])
    }

    /// Freeze panes.
    pub fn freeze(&mut self, id: SheetId, rows: u32, cols: u32) -> Result<EditOutcome, SheetError> {
        let s = self
            .sheet(id)
            .ok_or_else(|| SheetError::NotFound(format!("sheet {id}")))?;
        let op = Op::SheetMeta {
            id,
            name: s.name.clone(),
            color: s.color.clone(),
            hidden: s.hidden,
            frozen: (rows, cols),
        };
        self.transact("Freeze panes", None, vec![op])
    }

    /// Remove a sheet (the last visible sheet cannot be removed).
    pub fn remove_sheet(&mut self, id: SheetId) -> Result<EditOutcome, SheetError> {
        if self.sheet(id).is_none() {
            return Err(SheetError::NotFound(format!("sheet {id}")));
        }
        if self.sheets.len() <= 1 {
            return Err(SheetError::Invalid(
                "a workbook needs at least one sheet".into(),
            ));
        }
        self.transact("Delete sheet", None, vec![Op::RemoveSheet { id }])
    }

    /// Move a sheet to a tab position.
    pub fn move_sheet(&mut self, id: SheetId, index: usize) -> Result<EditOutcome, SheetError> {
        if self.sheet(id).is_none() {
            return Err(SheetError::NotFound(format!("sheet {id}")));
        }
        self.transact("Move sheet", None, vec![Op::MoveSheet { id, index }])
    }

    /// Define (or remove with `None`) a workbook-level name, e.g. `Rate` → `Inputs!$B$2`.
    pub fn set_named_range(
        &mut self,
        name: &str,
        reference: Option<&str>,
    ) -> Result<EditOutcome, SheetError> {
        if !is_valid_name(name) {
            return Err(SheetError::Invalid(format!("invalid name: {name}")));
        }
        let key = name.to_uppercase();
        let value = match reference {
            Some(r) => Some(DefinedName {
                name: name.to_string(),
                expr: Arc::new(self.name_expr(r)?),
            }),
            None => None,
        };
        self.transact("Define name", None, vec![Op::Name { key, value }])
    }

    /// Set custom sizes (`None` resets to automatic).
    pub fn resize(
        &mut self,
        sheet: SheetId,
        axis: Axis,
        indices: &[u32],
        size: Option<f64>,
    ) -> Result<EditOutcome, SheetError> {
        let s = self
            .sheet(sheet)
            .ok_or_else(|| SheetError::NotFound(format!("sheet {sheet}")))?;
        let rows = axis == Axis::Rows;
        let mut map = if rows {
            s.row_heights.clone()
        } else {
            s.col_widths.clone()
        };
        for &i in indices {
            match size {
                Some(x) if x.is_finite() && x >= 0.0 => {
                    map.insert(i, x.min(4096.0));
                }
                _ => {
                    map.remove(&i);
                }
            }
        }
        self.transact("Resize", None, vec![Op::Sizes { sheet, rows, map }])
    }

    /// Merge or unmerge a rectangle. Merging keeps the top-left value and empties the other cells, so no hidden number
    /// is left in a total; undo brings them back.
    pub fn merge(
        &mut self,
        sheet: SheetId,
        rect: Rect,
        merge: bool,
    ) -> Result<EditOutcome, SheetError> {
        let s = self
            .sheet(sheet)
            .ok_or_else(|| SheetError::NotFound(format!("sheet {sheet}")))?;
        let mut merges: Vec<Rect> = s
            .merges
            .iter()
            .filter(|m| !m.intersects(&rect))
            .copied()
            .collect();
        let mut ops = Vec::new();
        if merge && rect.area() > 1 {
            merges.push(rect);
            s.for_each_cell(&rect, |row, col, cell| {
                if (row, col) != (rect.r0, rect.c0) && cell.has_content() {
                    ops.push(Op::Cell {
                        sheet,
                        row,
                        col,
                        data: Some(CellData {
                            input: CellInput::Value(Value::Empty),
                            style: cell.style,
                            value: Value::Empty,
                        }),
                    });
                }
            });
        }
        ops.push(Op::Merges { sheet, merges });
        self.transact(if merge { "Merge" } else { "Unmerge" }, None, ops)
    }

    /// Replace the conditional formats of a sheet.
    pub fn set_cond_formats(
        &mut self,
        sheet: SheetId,
        mut rules: Vec<CondFormatRule>,
    ) -> Result<EditOutcome, SheetError> {
        for r in &mut rules {
            // Highlight rules may describe their look inline (`colors: [fill, text]`).
            if matches!(r.kind.as_str(), "cell" | "formula")
                && r.style_id.is_none()
                && let Some(cols) = &r.colors
            {
                let fill = cols.first().filter(|c| !c.is_empty()).cloned();
                let text = cols.get(1).filter(|c| !c.is_empty()).cloned();
                r.style_id = Some(self.styles.intern(crate::workbook::style::CellStyle {
                    fill,
                    font: Some(crate::workbook::style::FontStyle {
                        b: Some(true),
                        color: text,
                        ..Default::default()
                    }),
                    ..Default::default()
                }));
            }
            if r.kind == "color_scale" {
                let default = ["#F8696B", "#FFEB84", "#63BE7B"].map(String::from).to_vec();
                let cols = r.colors.clone().filter(|c| c.len() >= 2).unwrap_or(default);
                let steps: Vec<u32> = (0..=24)
                    .map(|i| {
                        let t = f64::from(i) / 24.0;
                        let fill = scale_color(&cols, t);
                        self.styles.intern(crate::workbook::style::CellStyle {
                            fill: Some(fill),
                            ..Default::default()
                        })
                    })
                    .collect();
                r.values = Some(steps.iter().map(u32::to_string).collect());
            }
        }
        self.transact(
            "Conditional formatting",
            None,
            vec![Op::CondFormats { sheet, rules }],
        )
    }

    /// Change calculation settings.
    pub fn set_calc_settings(&mut self, calc: CalcSettings) -> Result<EditOutcome, SheetError> {
        self.transact("Calculation settings", None, vec![Op::Calc(calc)])
    }

    /// Insert rows or columns.
    pub fn insert_span(
        &mut self,
        sheet: SheetId,
        axis: Axis,
        at: u32,
        count: u32,
    ) -> Result<EditOutcome, SheetError> {
        let op = StructOp::new(sheet, axis, at, count, true)?;
        self.transact("Insert", None, vec![Op::Structural(Box::new(op))])
    }

    /// Delete rows or columns. References to deleted cells become `#REF!`. Rows a filter hides inside the span stay.
    pub fn delete_span(
        &mut self,
        sheet: SheetId,
        axis: Axis,
        at: u32,
        count: u32,
    ) -> Result<EditOutcome, SheetError> {
        let mut op = StructOp::new(sheet, axis, at, count, false)?;
        if axis == Axis::Rows
            && let Some(s) = self.sheet(sheet)
        {
            let hidden = self.hidden_rows(s);
            if !hidden.is_empty() {
                let shown = hidden.gaps(at, at + count - 1);
                if shown.is_empty() {
                    return self.transact("Delete", None, vec![]);
                }
                op = StructOp::delete_runs(sheet, axis, &shown)?;
            }
        }
        self.transact("Delete", None, vec![Op::Structural(Box::new(op))])
    }
}

/// The colour at `t` (0..1) of a two- or three-colour scale (`#RRGGBB`).
fn scale_color(cols: &[String], t: f64) -> String {
    fn rgb(c: &str) -> (f64, f64, f64) {
        let h = c.trim_start_matches('#');
        let p = |i: usize| {
            f64::from(u8::from_str_radix(h.get(i..i + 2).unwrap_or("00"), 16).unwrap_or(0))
        };
        (p(0), p(2), p(4))
    }
    let mix = |a: &str, b: &str, t: f64| {
        let (a, b) = (rgb(a), rgb(b));
        let m = |x: f64, y: f64| (x + (y - x) * t).round().clamp(0.0, 255.0) as u8;
        format!("#{:02X}{:02X}{:02X}", m(a.0, b.0), m(a.1, b.1), m(a.2, b.2))
    };
    match cols {
        [a, b] => mix(a, b, t),
        [a, b, c, ..] => {
            if t <= 0.5 {
                mix(a, b, t * 2.0)
            } else {
                mix(b, c, (t - 0.5) * 2.0)
            }
        }
        [a] => mix(a, a, 0.0),
        [] => "#FFFFFF".into(),
    }
}
