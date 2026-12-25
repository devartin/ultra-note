//! Sheet commands (SPEC §11.3 Sheets): tile reads (`sheet_get_range`), cell details, and edit batches routed to
//! the emp-sheets engine of the workbook (see [`crate::repo::workbooks`] for persistence). Sheet ids on the wire
//! are the `sheets.id` UUIDs; the engine's numeric ids never leave the store.

use emp_sheets::workbook::lists::ListSpec;
use emp_sheets::workbook::ops::SheetContent;
use emp_sheets::workbook::sheet::CondFormatRule;
use emp_sheets::workbook::table::TableInfo;
use emp_sheets::{
    AutoFilter, Axis, CellEdit, CellError, CellInfo, ChartData, ClearWhat, CopyResult, EditOutcome,
    FillMode, FilterColumn, FilterValue, PackedCells, PasteMode, RangeData, Rect, SheetChartSpec,
    SheetId, StylePatch,
};
use serde::{Deserialize, Serialize};

use crate::repo::workbooks::{Engine, SheetMeta, sheet_err};
use crate::{Result, Store, StoreError};

/// Maximum edits per `sheet_set_cells` call.
pub const MAX_EDITS: usize = 100_000;
/// Maximum area of one range read.
pub const MAX_RANGE_AREA: u64 = 1_000_000;

/// `sheet_chart_set` upsert input. `update`: change a chart that is there, refused with `NOT_FOUND` when it is gone
/// (deleted in another window) instead of bringing it back (docs-sheets r3: the chart settings popover).
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ChartUpsert {
    #[serde(default)]
    id: Option<String>,
    spec: SheetChartSpec,
    anchor: Rect,
    #[serde(default)]
    update: bool,
}

/// One chart's new cells in `sheet_chart_move`.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ChartMove {
    /// The chart.
    pub id: String,
    /// The cells it covers now (inclusive).
    pub anchor: Rect,
}

/// `sheet_filter_set` input.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FilterInput {
    /// The table (a single cell grows to its table when `cols` is left out).
    pub rect: Rect,
    /// Conditions; left out when turning the filter on.
    #[serde(default)]
    pub cols: Option<Vec<FilterColumn>>,
}

/// `sheet_filter_values` result.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct FilterValues {
    /// Distinct values (numbers in order, then text, then empty cells).
    pub values: Vec<FilterValue>,
    /// More values than listed.
    pub truncated: bool,
}

/// A rectangle of a sheet that changed outside the visible window.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirtyRect {
    /// Sheet id.
    pub sheet_id: String,
    /// Rectangle.
    pub rect: Rect,
}

/// `sheet_get_range` result.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct RangeResult {
    /// Workbook data revision.
    pub rev: i64,
    /// Cells and layout of the window.
    #[serde(flatten)]
    pub data: RangeData,
    /// The sheet's conditional-format rules (so the rule editor lists them after a reload; the browser backend
    /// sends the same).
    pub rules: Vec<CondFormatRule>,
    /// The sheet's dropdown lists.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub lists: Vec<ListSpec>,
}

/// `sheet_list_values` result: the choices a cell offers.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct ListValues {
    /// The choices, in order.
    pub values: Vec<String>,
    /// Nothing else may be typed.
    pub strict: bool,
}

/// Result of edits (`sheet_set_cells`, `sheet_paste`, `sheet_clear`, …).
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EditResult {
    /// Workbook data revision after the edit.
    pub rev: i64,
    /// Changed cells inside the visible window.
    pub changed: PackedCells,
    /// Other changed areas.
    pub dirty_rects: Vec<DirtyRect>,
    /// Recalculation time.
    pub recalc_ms: u64,
    /// Rejected edits.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub errors: Option<Vec<CellError>>,
    /// `sheet_sort`: the rows that were sorted, heading left out (wider than the request when the rest of the table
    /// came along).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sorted: Option<Rect>,
    /// `sheet_paste`: the cells that were filled (a block repeats over a larger selection it fits).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pasted: Option<Rect>,
    /// The engine's report behind `sorted` and `pasted`.
    #[serde(skip)]
    area: Option<Rect>,
}

/// `sheet_paste.cutFrom`: the cells a cut took, on a sheet of the same workbook. Pasting moves them.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CutFrom {
    /// Sheet the cells were cut on.
    pub sheet_id: String,
    /// The cells.
    pub rect: Rect,
}

/// `sheet_set_style` result.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct StyleResult {
    /// Every style by id (new ids included).
    pub styles: std::collections::BTreeMap<u32, emp_sheets::CellStyle>,
    /// Restyled cells.
    pub changed: PackedCells,
}

/// `sheet_sort` key (`{col, dir}` on the wire).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SortSpec {
    /// Column.
    pub col: u32,
    /// `asc|desc`.
    pub dir: crate::query::model::SortDir,
}

/// `sheet_update.patch`.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SheetPatch {
    /// Name.
    #[serde(default)]
    pub name: Option<String>,
    /// Colour (`null` clears).
    #[serde(default, deserialize_with = "crate::model::double_option")]
    pub color: Option<Option<String>>,
    /// Hidden.
    #[serde(default)]
    pub hidden: Option<bool>,
}

/// `sheet_selection_stats` result: the status bar's figures for a selection, computed in one pass.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SelectionStats {
    /// Sum of the numbers.
    pub sum: f64,
    /// Count of numbers.
    pub count: usize,
    /// Count of non-empty cells.
    pub count_a: usize,
    /// Average of the numbers (`None` without numbers).
    pub average: Option<f64>,
    /// Smallest number.
    pub min: Option<f64>,
    /// Largest number.
    pub max: Option<f64>,
}

impl SelectionStats {
    fn add(&mut self, v: &emp_sheets::Value) {
        match v {
            emp_sheets::Value::Empty => {}
            emp_sheets::Value::Number(n) if n.is_finite() => {
                self.count_a += 1;
                self.count += 1;
                self.sum += n;
                self.min = Some(self.min.map_or(*n, |m| m.min(*n)));
                self.max = Some(self.max.map_or(*n, |m| m.max(*n)));
            }
            emp_sheets::Value::Text(t) if t.is_empty() => {}
            _ => self.count_a += 1,
        }
    }
}

fn check_rect(r: &Rect) -> Result<()> {
    if r.r1 < r.r0
        || r.c1 < r.c0
        || r.r1 >= emp_sheets::limits::MAX_ROWS
        || r.c1 >= emp_sheets::limits::MAX_COLS
    {
        return Err(StoreError::invalid_field("rect", "invalid rectangle"));
    }
    Ok(())
}

fn bounding(rects: &[Rect]) -> Option<Rect> {
    let mut it = rects.iter();
    let first = *it.next()?;
    Some(it.fold(first, |a, b| Rect {
        r0: a.r0.min(b.r0),
        c0: a.c0.min(b.c0),
        r1: a.r1.max(b.r1),
        c1: a.c1.max(b.c1),
    }))
}

fn edit_result(
    e: &Engine,
    sid: SheetId,
    out: &EditOutcome,
    visible: Option<&Rect>,
    ms: u64,
) -> EditResult {
    let changed =
        e.wb.packed_changes(sid, &out.report.changed, &out.report.dirty_rects, visible);
    let mut dirty: Vec<DirtyRect> = out
        .report
        .dirty_rects
        .iter()
        .filter_map(|(s, r)| {
            Some(DirtyRect {
                sheet_id: e.uuid(*s)?.to_owned(),
                rect: *r,
            })
        })
        .collect();
    // Changed cells on other sheets, or outside the window, as one bounding rectangle per sheet.
    let mut per_sheet: std::collections::BTreeMap<SheetId, Vec<Rect>> =
        std::collections::BTreeMap::new();
    for k in &out.report.changed {
        let (s, r, c) = (k.sheet(), k.row(), k.col());
        let inside =
            s == sid && visible.is_none_or(|v| r >= v.r0 && r <= v.r1 && c >= v.c0 && c <= v.c1);
        if !inside {
            per_sheet.entry(s).or_default().push(Rect {
                r0: r,
                c0: c,
                r1: r,
                c1: c,
            });
        }
    }
    for (s, rects) in per_sheet {
        if let (Some(u), Some(b)) = (e.uuid(s), bounding(&rects)) {
            dirty.push(DirtyRect {
                sheet_id: u.to_owned(),
                rect: b,
            });
        }
    }
    EditResult {
        rev: e.rev(),
        changed,
        dirty_rects: dirty,
        recalc_ms: ms,
        errors: (!out.errors.is_empty()).then(|| out.errors.clone()),
        sorted: None,
        pasted: None,
        area: out.area,
    }
}

impl Store {
    fn sheet_edit(
        &self,
        sheet_id: &str,
        visible: Option<Rect>,
        f: impl FnOnce(&mut Engine, SheetId) -> std::result::Result<EditOutcome, emp_sheets::SheetError>,
    ) -> Result<EditResult> {
        if let Some(v) = &visible {
            check_rect(v)?;
        }
        let wb = self.workbook_of(sheet_id)?;
        let started = std::time::Instant::now();
        let sheet = sheet_id.to_owned();
        let ((out, sid), rev) = self.sheet_mutate(&wb, move |e| {
            let sid = e.engine_id(&sheet)?;
            Ok((f(e, sid).map_err(sheet_err)?, sid))
        })?;
        let ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
        self.sheet_read(&wb, |e| {
            let mut r = edit_result(e, sid, &out, visible.as_ref(), ms);
            r.rev = rev;
            Ok(r)
        })
    }

    fn sheet_view<T>(
        &self,
        sheet_id: &str,
        f: impl FnOnce(&Engine, SheetId) -> Result<T>,
    ) -> Result<T> {
        let wb = self.workbook_of(sheet_id)?;
        self.sheet_read(&wb, |e| f(e, e.engine_id(sheet_id)?))
    }

    /// `sheet_get_range`: one tile of cells (display strings, kinds, styles) plus layout and conditional formats.
    pub fn sheet_get_range(&self, sheet_id: &str, rect: Rect) -> Result<RangeResult> {
        check_rect(&rect)?;
        // A one-row or one-column strip (the axis sizes of a whole sheet) only reads what exists in it.
        let strip = rect.r0 == rect.r1 || rect.c0 == rect.c1;
        if rect.area() > MAX_RANGE_AREA && !strip {
            return Err(StoreError::TooLarge("range"));
        }
        self.sheet_view(sheet_id, |e, sid| {
            Ok(RangeResult {
                rev: e.rev(),
                data: e.wb.range_data(sid, &rect),
                rules: e
                    .wb
                    .sheet(sid)
                    .map(|s| s.cond_formats.clone())
                    .unwrap_or_default(),
                lists: e.wb.list_specs(sid),
            })
        })
    }

    /// `sheet_selection_stats`: sum, counts, average, min and max of the cells in `rects` (overlaps counted once;
    /// spilled values included; rows a filter hides left out, as on screen). At most 64 rectangles.
    pub fn sheet_selection_stats(&self, sheet_id: &str, rects: &[Rect]) -> Result<SelectionStats> {
        if rects.is_empty() || rects.len() > 64 {
            return Err(StoreError::invalid_field(
                "rects",
                "invalid number of ranges",
            ));
        }
        for r in rects {
            check_rect(r)?;
        }
        self.sheet_view(sheet_id, |e, sid| {
            let mut st = SelectionStats::default();
            let Some(sheet) = e.wb.sheet(sid) else {
                return Ok(st);
            };
            let hidden = e.wb.filter_hidden_rows(sid);
            let is_hidden = |r: u32| {
                let i = hidden.partition_point(|run| run.1 < r);
                hidden.get(i).is_some_and(|run| run.0 <= r)
            };
            for (i, rect) in rects.iter().enumerate() {
                for (r, c, v) in sheet.values_in(rect) {
                    if is_hidden(r) {
                        continue;
                    }
                    // A cell inside an earlier rectangle was counted there.
                    if rects[..i].iter().any(|p| p.contains(r, c)) {
                        continue;
                    }
                    st.add(&v);
                }
            }
            if st.count > 0 {
                st.average = Some(st.sum / st.count as f64);
            }
            Ok(st)
        })
    }

    /// `sheet_get_cell`.
    pub fn sheet_get_cell(&self, sheet_id: &str, row: u32, col: u32) -> Result<CellInfo> {
        check_rect(&Rect {
            r0: row,
            c0: col,
            r1: row,
            c1: col,
        })?;
        self.sheet_view(sheet_id, |e, sid| Ok(e.wb.cell_info(sid, row, col)))
    }

    /// Sheet metadata.
    pub fn sheet_meta(&self, sheet_id: &str) -> Result<SheetMeta> {
        self.sheet_view(sheet_id, |e, _| {
            e.metas()
                .into_iter()
                .find(|m| m.id == sheet_id)
                .ok_or(StoreError::NotFound("sheet"))
        })
    }

    /// `sheet_set_cells`: one undo group; invalid formulas are reported in `errors` and skipped.
    pub fn sheet_set_cells(
        &self,
        sheet_id: &str,
        edits: Vec<CellEdit>,
        visible: Rect,
        undo_group: Option<String>,
    ) -> Result<EditResult> {
        if edits.len() > MAX_EDITS {
            return Err(StoreError::TooLarge("edits"));
        }
        self.sheet_edit(sheet_id, Some(visible), move |e, sid| {
            e.wb.set_cells(sid, &edits, undo_group.as_deref())
        })
    }

    /// `sheet_set_style`.
    pub fn sheet_set_style(
        &self,
        sheet_id: &str,
        rects: Vec<Rect>,
        patch: StylePatch,
    ) -> Result<StyleResult> {
        for r in &rects {
            check_rect(r)?;
        }
        let vis = bounding(&rects);
        let r = self.sheet_edit(sheet_id, vis, move |e, sid| {
            e.wb.set_style(sid, &rects, &patch)
        })?;
        let wb = self.workbook_of(sheet_id)?;
        let styles = self.sheet_read(&wb, |e| {
            Ok(e.wb
                .styles()
                .all()
                .iter()
                .enumerate()
                .map(|(i, s)| (u32::try_from(i).unwrap_or(u32::MAX), s.clone()))
                .collect())
        })?;
        Ok(StyleResult {
            styles,
            changed: r.changed,
        })
    }

    /// `sheet_clear`.
    pub fn sheet_clear(
        &self,
        sheet_id: &str,
        rects: Vec<Rect>,
        what: ClearWhat,
    ) -> Result<EditResult> {
        for r in &rects {
            check_rect(r)?;
        }
        let vis = bounding(&rects);
        self.sheet_edit(sheet_id, vis, move |e, sid| e.wb.clear(sid, &rects, what))
    }

    /// `sheet_insert` (rows / columns; references are rewritten).
    pub fn sheet_insert(&self, sheet_id: &str, axis: Axis, at: u32, count: u32) -> Result<i64> {
        Ok(self
            .sheet_edit(sheet_id, None, move |e, sid| {
                e.wb.insert_span(sid, axis, at, count)
            })?
            .rev)
    }

    /// `sheet_delete_span`.
    pub fn sheet_delete_span(
        &self,
        sheet_id: &str,
        axis: Axis,
        at: u32,
        count: u32,
    ) -> Result<i64> {
        Ok(self
            .sheet_edit(sheet_id, None, move |e, sid| {
                e.wb.delete_span(sid, axis, at, count)
            })?
            .rev)
    }

    /// `sheet_resize` (`None` size = auto / default).
    pub fn sheet_resize(
        &self,
        sheet_id: &str,
        axis: Axis,
        indices: Vec<u32>,
        size: Option<f64>,
    ) -> Result<()> {
        if size.is_some_and(|s| !s.is_finite() || !(0.0..=4_000.0).contains(&s)) {
            return Err(StoreError::invalid_field("size", "invalid size"));
        }
        if indices.len() > 100_000 {
            return Err(StoreError::TooLarge("indices"));
        }
        self.sheet_edit(sheet_id, None, move |e, sid| {
            e.wb.resize(sid, axis, &indices, size)
        })?;
        Ok(())
    }

    /// `sheet_merge`.
    pub fn sheet_merge(&self, sheet_id: &str, rect: Rect, merge: bool) -> Result<()> {
        check_rect(&rect)?;
        self.sheet_edit(sheet_id, None, move |e, sid| e.wb.merge(sid, rect, merge))?;
        Ok(())
    }

    /// `sheet_freeze`.
    pub fn sheet_freeze(&self, sheet_id: &str, rows: u32, cols: u32) -> Result<SheetMeta> {
        self.sheet_edit(sheet_id, None, move |e, sid| e.wb.freeze(sid, rows, cols))?;
        self.sheet_meta(sheet_id)
    }

    /// `sheet_copy`.
    pub fn sheet_copy(&self, sheet_id: &str, rect: Rect) -> Result<CopyResult> {
        check_rect(&rect)?;
        self.sheet_view(sheet_id, |e, sid| {
            e.wb.copy_range(sid, rect).map_err(sheet_err)
        })
    }

    /// `sheet_paste` (internal clip preferred, else TSV). With `cut_from` and everything pasted, the cells move instead:
    /// their formulas stay as they are, and every formula that read them follows ([`emp_sheets::Workbook::move_range`]).
    /// `over`: the selected cells, which a pasted block repeats to fill when it fits them a whole number of times.
    #[allow(clippy::too_many_arguments)]
    pub fn sheet_paste(
        &self,
        sheet_id: &str,
        at: (u32, u32),
        clip: Option<String>,
        tsv: Option<String>,
        mode: PasteMode,
        visible: Rect,
        cut_from: Option<CutFrom>,
        over: Option<Rect>,
    ) -> Result<EditResult> {
        if clip.as_ref().is_some_and(|c| c.len() > 64 << 20)
            || tsv.as_ref().is_some_and(|c| c.len() > 64 << 20)
        {
            return Err(StoreError::TooLarge("clipboard"));
        }
        if let Some(cut) = cut_from.filter(|_| mode == PasteMode::All) {
            check_rect(&cut.rect)?;
            if self.workbook_of(&cut.sheet_id)? != self.workbook_of(sheet_id)? {
                return Err(StoreError::invalid_field(
                    "cutFrom",
                    "the cut cells are in another spreadsheet",
                ));
            }
            let mut r = self.sheet_edit(sheet_id, Some(visible), move |e, sid| {
                let from = e
                    .engine_id(&cut.sheet_id)
                    .map_err(|_| emp_sheets::SheetError::NotFound("sheet".into()))?;
                e.wb.move_range(from, cut.rect, sid, at)
            })?;
            r.pasted = r.area.take();
            return Ok(r);
        }
        if let Some(o) = &over {
            check_rect(o)?;
        }
        let mut r = self.sheet_edit(sheet_id, Some(visible), move |e, sid| {
            e.wb.paste(sid, at, clip.as_deref(), tsv.as_deref(), mode, over)
        })?;
        r.pasted = r.area.take();
        Ok(r)
    }

    /// `sheet_fill`.
    pub fn sheet_fill(
        &self,
        sheet_id: &str,
        source: Rect,
        target: Rect,
        mode: FillMode,
    ) -> Result<EditResult> {
        check_rect(&source)?;
        check_rect(&target)?;
        self.sheet_edit(sheet_id, Some(target), move |e, sid| {
            e.wb.fill(sid, source, target, mode)
        })
    }

    /// `sheet_sort`: whole rows of the table around `rect` move, unless `only` asks for exactly the selected columns.
    pub fn sheet_sort(
        &self,
        sheet_id: &str,
        rect: Rect,
        keys: Vec<SortSpec>,
        has_header: bool,
        only: bool,
    ) -> Result<EditResult> {
        check_rect(&rect)?;
        let keys: Vec<emp_sheets::SortKey> = keys
            .into_iter()
            .map(|k| emp_sheets::SortKey {
                col: k.col,
                desc: k.dir == crate::query::model::SortDir::Desc,
            })
            .collect();
        // The changed cells come back for the selected rows across the sheet: a sort can take the whole table along.
        let window = Rect {
            c0: 0,
            c1: emp_sheets::limits::MAX_COLS - 1,
            ..rect
        };
        let mut r = self.sheet_edit(sheet_id, Some(window), move |e, sid| {
            e.wb.sort_range(sid, rect, &keys, has_header, only)
        })?;
        r.sorted = r.area.take();
        Ok(r)
    }

    /// `sheet_add` → the new sheet. With `content` it comes filled, as one undo step, and a taken name gets a number.
    pub fn sheet_add(
        &self,
        workbook_id: &str,
        name: Option<&str>,
        after_id: Option<&str>,
        content: Option<SheetContent>,
    ) -> Result<SheetMeta> {
        if content.as_ref().is_some_and(|c| c.cells.len() > MAX_EDITS) {
            return Err(StoreError::TooLarge("content"));
        }
        let (name, after) = (name.map(str::to_owned), after_id.map(str::to_owned));
        let (uuid, _) = self.sheet_mutate(workbook_id, move |e| {
            if e.wb.sheets().len() >= crate::repo::workbooks::MAX_SHEETS {
                return Err(StoreError::TooLarge("sheets"));
            }
            let after = after.map(|a| e.engine_id(&a)).transpose()?;
            let sid = match &content {
                Some(c) => e.wb.add_filled_sheet(name.as_deref(), after, c),
                None => e.wb.add_sheet(name.as_deref(), after),
            }
            .map_err(sheet_err)?;
            Ok(e.register(sid))
        })?;
        self.sheet_meta(&uuid)
    }

    /// `sheet_update`.
    pub fn sheet_update(&self, sheet_id: &str, patch: SheetPatch) -> Result<SheetMeta> {
        self.sheet_edit(sheet_id, None, move |e, sid| {
            e.wb.update_sheet(sid, patch.name.as_deref(), patch.color, patch.hidden)
        })?;
        self.sheet_meta(sheet_id)
    }

    /// `sheet_remove` (a workbook keeps at least one sheet).
    pub fn sheet_remove(&self, sheet_id: &str) -> Result<()> {
        self.sheet_edit(sheet_id, None, |e, sid| e.wb.remove_sheet(sid))?;
        Ok(())
    }

    /// `sheet_reorder`.
    pub fn sheet_reorder(
        &self,
        sheet_id: &str,
        before_id: Option<&str>,
        after_id: Option<&str>,
    ) -> Result<SheetMeta> {
        let wb = self.workbook_of(sheet_id)?;
        let (sheet, before, after) = (
            sheet_id.to_owned(),
            before_id.map(str::to_owned),
            after_id.map(str::to_owned),
        );
        self.sheet_mutate(&wb, move |e| {
            let sid = e.engine_id(&sheet)?;
            let order: Vec<SheetId> =
                e.wb.sheets()
                    .iter()
                    .map(|s| s.id)
                    .filter(|s| *s != sid)
                    .collect();
            let index = match (&after, &before) {
                (Some(a), _) => {
                    let a = e.engine_id(a)?;
                    order
                        .iter()
                        .position(|s| *s == a)
                        .map_or(order.len(), |i| i + 1)
                }
                (None, Some(b)) => {
                    let b = e.engine_id(b)?;
                    order.iter().position(|s| *s == b).unwrap_or(0)
                }
                (None, None) => order.len(),
            };
            e.wb.move_sheet(sid, index).map(|_| ()).map_err(sheet_err)
        })?;
        self.sheet_meta(sheet_id)
    }

    /// `sheet_cond_format_set` (replaces the sheet's rules).
    pub fn sheet_cond_format_set(&self, sheet_id: &str, rules: Vec<CondFormatRule>) -> Result<()> {
        if rules.len() > 1_000 {
            return Err(StoreError::TooLarge("rules"));
        }
        self.sheet_edit(sheet_id, None, move |e, sid| {
            e.wb.set_cond_formats(sid, rules)
        })?;
        Ok(())
    }

    /// `sheet_list_set`: gives cells a dropdown list, or takes it away (`None`). One undo step.
    pub fn sheet_list_set(
        &self,
        sheet_id: &str,
        rects: &[Rect],
        list: Option<&ListSpec>,
    ) -> Result<()> {
        if rects.is_empty() || rects.len() > 64 {
            return Err(StoreError::invalid_field(
                "rects",
                "invalid number of ranges",
            ));
        }
        for r in rects {
            check_rect(r)?;
        }
        self.sheet_edit(sheet_id, None, |e, sid| e.wb.set_list(sid, rects, list))?;
        Ok(())
    }

    /// `sheet_table_at`: the table around a selection and what its columns hold.
    pub fn sheet_table_at(&self, sheet_id: &str, rect: Rect) -> Result<TableInfo> {
        check_rect(&rect)?;
        self.sheet_view(sheet_id, |e, sid| {
            e.wb.table_at(sid, rect).map_err(sheet_err)
        })
    }

    /// `sheet_list_values`: the choices of a cell's list (`None` without one).
    pub fn sheet_list_values(
        &self,
        sheet_id: &str,
        row: u32,
        col: u32,
    ) -> Result<Option<ListValues>> {
        self.sheet_view(sheet_id, |e, sid| {
            let list = e.wb.sheet(sid).and_then(|s| s.list_at(row, col));
            Ok(list.map(|l| ListValues {
                values: e.wb.list_values(l),
                strict: l.strict,
            }))
        })
    }

    /// `sheet_chart_set`: upserts (`{id?, spec, anchor}`), changes (`{id, spec, anchor, update:true}`: only a chart
    /// that is there, else `NOT_FOUND`) or deletes (`{id, delete:true}`) a chart. A chart without an id gets a new one.
    /// One undo step.
    pub fn sheet_chart_set(&self, sheet_id: &str, chart: serde_json::Value) -> Result<()> {
        if serde_json::to_vec(&chart)?.len() > 256 * 1024 {
            return Err(StoreError::TooLarge("chart"));
        }
        let delete = chart.get("delete").and_then(serde_json::Value::as_bool) == Some(true);
        if delete {
            let id = chart
                .get("id")
                .and_then(serde_json::Value::as_str)
                .ok_or_else(|| StoreError::invalid("a chart to delete needs its id"))?
                .to_owned();
            self.sheet_edit(sheet_id, None, move |e, sid| e.wb.delete_chart(sid, &id))?;
            return Ok(());
        }
        let input: ChartUpsert = serde_json::from_value(chart)
            .map_err(|e| StoreError::invalid(format!("invalid chart: {e}")))?;
        if input.update {
            let id = input
                .id
                .ok_or_else(|| StoreError::invalid("a chart to change needs its id"))?;
            self.sheet_edit(sheet_id, None, move |e, sid| {
                e.wb.update_chart(sid, &id, input.spec, input.anchor)
            })?;
            return Ok(());
        }
        let id = input.id.unwrap_or_else(crate::model::ids::new_id);
        self.sheet_edit(sheet_id, None, move |e, sid| {
            e.wb.upsert_chart(sid, &id, input.spec, input.anchor)
        })?;
        Ok(())
    }

    /// `sheet_chart_move`: new cells for one or more charts, one undo step (a chart moved or resized in the webview).
    /// Refused as a whole when a chart is unknown (deleted in another window: it is not brought back) or named twice,
    /// or an anchor doesn't fit the sheet.
    pub fn sheet_chart_move(&self, sheet_id: &str, moves: Vec<ChartMove>) -> Result<()> {
        if moves.len() > emp_sheets::workbook::objects::MAX_CHARTS {
            return Err(StoreError::TooLarge("moves"));
        }
        for m in &moves {
            check_rect(&m.anchor)?;
        }
        let moves: Vec<(String, Rect)> = moves.into_iter().map(|m| (m.id, m.anchor)).collect();
        self.sheet_edit(sheet_id, None, move |e, sid| e.wb.move_charts(sid, &moves))?;
        Ok(())
    }

    /// `sheet_chart_data`: the numbers a chart (saved or not) draws from the sheet's current values.
    pub fn sheet_chart_data(&self, sheet_id: &str, spec: &SheetChartSpec) -> Result<ChartData> {
        self.sheet_view(sheet_id, |e, sid| {
            e.wb.chart_data(sid, spec).map_err(sheet_err)
        })
    }

    /// `sheet_chart_suggest`: a chart for a selection (a single cell grows to its table).
    pub fn sheet_chart_suggest(&self, sheet_id: &str, rect: Rect) -> Result<SheetChartSpec> {
        check_rect(&rect)?;
        self.sheet_view(sheet_id, |e, sid| {
            e.wb.suggest_chart(sid, rect).map_err(sheet_err)
        })
    }

    /// `sheet_filter_set`: turns the filter on (`cols` left out: a single cell grows to its table), changes its
    /// conditions, or (`None`) turns it off. One undo step.
    pub fn sheet_filter_set(
        &self,
        sheet_id: &str,
        filter: Option<FilterInput>,
    ) -> Result<SheetMeta> {
        if let Some(f) = &filter {
            check_rect(&f.rect)?;
            if f.cols.as_ref().is_some_and(|c| c.len() > 1_000) {
                return Err(StoreError::TooLarge("filter"));
            }
        }
        self.sheet_edit(sheet_id, None, move |e, sid| {
            let filter = match filter {
                None => None,
                Some(FilterInput { rect, cols: None }) => Some(AutoFilter {
                    rect: e.wb.filter_region(sid, rect)?,
                    cols: Vec::new(),
                }),
                Some(FilterInput {
                    rect,
                    cols: Some(cols),
                }) => Some(AutoFilter { rect, cols }),
            };
            e.wb.set_filter(sid, filter)
        })?;
        self.sheet_meta(sheet_id)
    }

    /// `sheet_filter_values`: the values a filter column lists, with how many rows show each.
    pub fn sheet_filter_values(&self, sheet_id: &str, col: u32) -> Result<FilterValues> {
        self.sheet_view(sheet_id, |e, sid| {
            let (values, truncated) = e.wb.filter_values(sid, col).map_err(sheet_err)?;
            Ok(FilterValues { values, truncated })
        })
    }
}
