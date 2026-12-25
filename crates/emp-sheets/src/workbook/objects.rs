//! Objects that sit on a sheet beside its cells: floating charts (IPC `SheetChart`, SPEC §11.3 `sheet_chart_set`,
//! §14.5 "charts: line, bar, area, pie and scatter") and the sheet's filter (an Excel autofilter, toggled with
//! ⌘⇧F, SPEC §8 "Sheets").
//!
//! * A chart reads a rectangle of its own sheet and floats over the grid, anchored to a rectangle of cells. Its
//!   data ([`Workbook::chart_data`]) is computed here from the cells' values, so both apps draw the same numbers.
//! * A filter covers a rectangle whose first row is the header row. Each filtered column lists the display texts it
//!   hides; a body row is hidden while any of its filtered cells shows a hidden text (re-evaluated live, so editing
//!   a cell can hide or show its row at once).
//!
//! Structural edits move and resize both (see `structural.rs`); edits are undoable like every other operation.

use super::ops::{EditOutcome, Op};
use super::sheet::Sheet;
use super::{SheetError, Workbook};
use crate::address::{Rect, SheetId, format_rect, letters_to_col, parse_rect};
use crate::limits::{MAX_COLS, MAX_ROWS};
use crate::numfmt::is_date_format;
use crate::value::Value;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};

/// Most charts on one sheet.
pub const MAX_CHARTS: usize = 64;
/// Longest chart title.
pub const MAX_TITLE: usize = 200;
/// Rows (or columns, for series in rows) a chart reads; the rest is reported as `truncated`.
pub const MAX_CHART_POINTS: usize = 5_000;
/// Series a chart draws at most.
pub const MAX_SERIES: usize = 24;
/// Distinct values listed for one filter column.
pub const MAX_FILTER_VALUES: usize = 10_000;
/// Hidden texts one filter column may keep.
pub const MAX_FILTER_HIDDEN: usize = 10_000;
/// Longest hidden text kept by a filter.
pub const MAX_FILTER_TEXT: usize = 1_024;
/// The range text of a chart whose cells were all deleted.
pub const REF_ERROR: &str = "#REF!";

/// Chart type (§14.5).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ChartKind {
    /// Vertical bars (Excel's column chart).
    #[default]
    Bar,
    /// Lines.
    Line,
    /// Filled lines.
    Area,
    /// Parts of a whole (the first series).
    Pie,
    /// x/y points: the label column holds the x values.
    Scatter,
}

/// Whether each column or each row of the range is a series.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SeriesIn {
    /// Each column is a series (labels down the first column).
    #[default]
    Cols,
    /// Each row is a series (labels across the first row).
    Rows,
}

/// Where the legend sits.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LegendPos {
    /// Below the plot.
    #[default]
    Bottom,
    /// Right of the plot.
    Right,
    /// No legend.
    None,
}

/// What a chart shows (IPC `SheetChartSpec`). `seriesIn`, `headers` and `labels` may be left out of a request: they
/// are then detected from the cells, and a stored chart always has them.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SheetChartSpec {
    /// Chart type.
    #[serde(rename = "type")]
    pub kind: ChartKind,
    /// A1 range on the chart's own sheet (`A1:C13`); [`REF_ERROR`] once its cells were deleted.
    pub range: String,
    /// Title.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    /// Series in columns or rows.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub series_in: Option<SeriesIn>,
    /// The first row (series in columns) or column (series in rows) names the series.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub headers: Option<bool>,
    /// The first column (series in columns) or row (series in rows) holds the labels (x values of a scatter).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub labels: Option<bool>,
    /// Legend position.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub legend: Option<LegendPos>,
    /// Stack the series (bar and area).
    #[serde(default, skip_serializing_if = "is_false")]
    pub stacked: bool,
}

fn is_false(b: &bool) -> bool {
    !*b
}

/// A chart floating over a sheet (IPC `SheetChart`).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SheetChart {
    /// Stable id.
    pub id: String,
    /// What it shows.
    pub spec: SheetChartSpec,
    /// The cells it covers: from the top-left corner of `(r0, c0)` to the bottom-right corner of `(r1, c1)`.
    pub anchor: Rect,
}

/// One series of [`ChartData`].
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct ChartSeries {
    /// Name (the header cell, or "Series n").
    pub name: String,
    /// One value per category; `None` for empty, text or error cells.
    pub values: Vec<Option<f64>>,
}

/// The numbers a chart draws (IPC `SheetChartData`).
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChartData {
    /// Category labels as the cells show them ("1", "2", … without a label column).
    pub categories: Vec<String>,
    /// The label cells as numbers, when every one is a number or empty (x values of a scatter).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub xs: Option<Vec<Option<f64>>>,
    /// Series.
    pub series: Vec<ChartSeries>,
    /// Number format of the first number plotted (for axis and tooltip text).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub num_fmt: Option<String>,
    /// Series in columns or rows (as used).
    pub series_in: SeriesIn,
    /// Header row/column used.
    pub headers: bool,
    /// Label column/row used.
    pub labels: bool,
    /// More points than a chart draws: only the first [`MAX_CHART_POINTS`] are included.
    pub truncated: bool,
    /// Why there is nothing to draw (the range was deleted).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    /// Nothing is left to draw because the filter hides every row that holds a number (the cells aren't empty).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub all_hidden: bool,
}

impl ChartData {
    /// Whether any series holds a number.
    fn has_numbers(&self) -> bool {
        self.series
            .iter()
            .any(|s| s.values.iter().any(|v| v.is_some_and(f64::is_finite)))
    }
}

/// One filtered column: the display texts it hides (`""` = empty cells).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FilterColumn {
    /// Absolute column index (inside the filter's rectangle).
    pub col: u32,
    /// Hidden display texts.
    #[serde(default)]
    pub hidden: Vec<String>,
}

/// A sheet's filter (IPC `SheetFilter` without `hiddenRows`). The first row of `rect` is the header row.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AutoFilter {
    /// The filtered table, header row included.
    pub rect: Rect,
    /// Columns with a condition.
    #[serde(default)]
    pub cols: Vec<FilterColumn>,
}

/// One entry of a filter column's value list.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct FilterValue {
    /// Display text (`""` = empty cells).
    pub text: String,
    /// Rows showing it.
    pub count: u32,
}

/// A filter's conditions: each filtered column with the display texts it hides.
type FilterConds<'a> = Vec<(u32, HashSet<&'a str>)>;

fn invalid(msg: impl Into<String>) -> SheetError {
    SheetError::Invalid(msg.into())
}

fn rect_in_grid(r: &Rect) -> bool {
    r.r0 <= r.r1 && r.c0 <= r.c1 && r.r1 < MAX_ROWS && r.c1 < MAX_COLS
}

/// Splits `Sheet!A1:B2` / `'My sheet'!A1:B2` into the sheet name (unquoted) and the reference.
fn split_sheet(text: &str) -> (Option<String>, &str) {
    match text.rfind('!') {
        Some(i) => {
            let name = text[..i].trim();
            let name = name
                .strip_prefix('\'')
                .and_then(|n| n.strip_suffix('\''))
                .map(|n| n.replace("''", "'"))
                .unwrap_or_else(|| name.to_string());
            (Some(name), &text[i + 1..])
        }
        None => (None, text),
    }
}

/// Parses a chart range on `sheet` (an optional prefix must name that sheet; `$` anchors are ignored).
pub fn parse_chart_range(text: &str, sheet_name: &str) -> Result<Rect, SheetError> {
    let t = text.trim().trim_start_matches('=');
    let (name, reference) = split_sheet(t);
    if let Some(n) = name
        && !n.eq_ignore_ascii_case(sheet_name)
    {
        return Err(invalid("a chart uses cells on its own sheet"));
    }
    let reference = reference.replace('$', "");
    parse_rect(&reference)
        .or_else(|| whole_lines(&reference))
        .ok_or_else(|| invalid("that isn’t a range of cells"))
}

/// `A:C` (whole columns) or `2:5` (whole rows).
fn whole_lines(text: &str) -> Option<Rect> {
    let (a, b) = text.split_once(':')?;
    let (a, b) = (a.trim(), b.trim());
    if let (Ok(r0), Ok(r1)) = (a.parse::<u32>(), b.parse::<u32>()) {
        let (r0, r1) = (r0.min(r1), r0.max(r1));
        return (r0 >= 1 && r1 <= MAX_ROWS).then(|| Rect::new(r0 - 1, 0, r1 - 1, MAX_COLS - 1));
    }
    let (c0, c1) = (letters_to_col(a)?, letters_to_col(b)?);
    let (c0, c1) = (c0.min(c1), c0.max(c1));
    (c1 < MAX_COLS).then(|| Rect::new(0, c0, MAX_ROWS - 1, c1))
}

impl Sheet {
    /// The display-independent extent as an inclusive rectangle (`None` when the sheet is empty).
    fn used_rect(&self) -> Option<Rect> {
        let (rows, cols) = self.extent();
        (rows > 0 && cols > 0).then(|| Rect::new(0, 0, rows - 1, cols - 1))
    }

    /// Does the cell hold anything (a value, a formula or a spilled value)?
    fn filled(&self, r: u32, c: u32) -> bool {
        !self.value_at(r, c).is_empty()
    }
}

/// The rows a filter hides, as ascending inclusive runs.
#[derive(Clone, Debug, Default)]
pub(crate) struct HiddenRows(Vec<(u32, u32)>);

impl HiddenRows {
    pub(crate) fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    pub(crate) fn contains(&self, r: u32) -> bool {
        let i = self.0.partition_point(|run| run.1 < r);
        self.0.get(i).is_some_and(|run| run.0 <= r)
    }

    /// Hidden rows between `r0` and `r1` (inclusive).
    pub(crate) fn count(&self, r0: u32, r1: u32) -> u32 {
        let from = self.0.partition_point(|run| run.1 < r0);
        self.0[from..]
            .iter()
            .take_while(|run| run.0 <= r1)
            .map(|run| run.1.min(r1) - run.0.max(r0) + 1)
            .sum()
    }

    /// The runs of rows between `r0` and `r1` (inclusive) that show.
    pub(crate) fn gaps(&self, r0: u32, r1: u32) -> Vec<(u32, u32)> {
        let mut out = Vec::new();
        let mut next = r0;
        for &(a, b) in &self.0 {
            if b < next {
                continue;
            }
            if a > r1 {
                break;
            }
            if a > next {
                out.push((next, a - 1));
            }
            next = b + 1;
        }
        if next <= r1 {
            out.push((next, r1));
        }
        out
    }
}

/// Where a chart without an anchor goes: right of the used area, one below the other, below the frozen rows and
/// right of the frozen columns (a chart starting in a frozen pane stays put while the sheet scrolls under it).
fn default_anchor(s: &Sheet, slot: u32) -> Rect {
    let c0 = s
        .used_rect()
        .map_or(1, |u| u.c1 + 2)
        .max(s.frozen_cols)
        .min(MAX_COLS - 8);
    let r0 = (s.frozen_rows.max(1) + slot * 17).min(MAX_ROWS - 16);
    Rect::new(r0, c0, r0 + 14, c0 + 5)
}

/// Reads a stored chart. Life-app templates store flat specs (`{type, title, range, stacked}`) without an id or an
/// anchor: they get `c<n>` and a place right of the data, so they show up and can be edited like any chart.
fn chart_from_value(v: &serde_json::Value, index: usize, sheet: &Sheet) -> Option<SheetChart> {
    if let Ok(c) = serde_json::from_value::<SheetChart>(v.clone()) {
        return Some(c);
    }
    let o = v.as_object()?;
    let spec_val = o.get("spec").cloned().unwrap_or_else(|| {
        let mut flat = o.clone();
        flat.remove("id");
        flat.remove("anchor");
        serde_json::Value::Object(flat)
    });
    let spec: SheetChartSpec = serde_json::from_value(spec_val).ok()?;
    let id = o
        .get("id")
        .and_then(serde_json::Value::as_str)
        .map_or_else(|| format!("c{}", index + 1), str::to_owned);
    let anchor = o
        .get("anchor")
        .and_then(|a| serde_json::from_value::<Rect>(a.clone()).ok())
        .filter(rect_in_grid)
        .unwrap_or_else(|| default_anchor(sheet, index as u32));
    Some(SheetChart { id, spec, anchor })
}

impl Workbook {
    /// Turns stored chart values into charts (flat template specs included; values that are not charts are dropped)
    /// and resolves their ranges, as [`Workbook::set_charts`] and loading do.
    pub(crate) fn charts_from_values(
        &self,
        sheet: SheetId,
        values: &[serde_json::Value],
    ) -> Vec<SheetChart> {
        let Some(s) = self.sheet(sheet) else {
            return Vec::new();
        };
        values
            .iter()
            .take(MAX_CHARTS)
            .enumerate()
            .filter_map(|(i, v)| chart_from_value(v, i, s))
            .map(|mut c| {
                if let Ok(rect) = parse_chart_range(&c.spec.range, &s.name) {
                    c.spec.range = format_rect(&rect);
                    self.resolve_flags(s, rect, &mut c.spec);
                }
                c
            })
            .collect()
    }

    /// Replace the charts of a sheet from stored values (life-app templates; flat specs are accepted).
    pub fn set_charts(
        &mut self,
        sheet: SheetId,
        charts: Vec<serde_json::Value>,
    ) -> Result<EditOutcome, SheetError> {
        if self.sheet(sheet).is_none() {
            return Err(SheetError::NotFound(format!("sheet {sheet}")));
        }
        let charts = self.charts_from_values(sheet, &charts);
        self.transact("Charts", None, vec![Op::Charts { sheet, charts }])
    }

    /// The charts of a sheet.
    pub fn charts(&self, sheet: SheetId) -> &[SheetChart] {
        self.sheet(sheet).map_or(&[], |s| s.charts.as_slice())
    }

    /// Adds or replaces (same id) a chart. The range must be on the chart's sheet; `seriesIn`, `headers` and
    /// `labels` left out are detected and stored.
    pub fn upsert_chart(
        &mut self,
        sheet: SheetId,
        id: &str,
        spec: SheetChartSpec,
        anchor: Rect,
    ) -> Result<EditOutcome, SheetError> {
        self.put_chart(sheet, id, spec, anchor, false)
    }

    /// Changes a chart of the sheet (its settings and cells), as [`Workbook::upsert_chart`] does, but only one that
    /// is there: a chart that is gone (deleted in another window) is refused with `NotFound`, never brought back
    /// (docs-sheets r3).
    pub fn update_chart(
        &mut self,
        sheet: SheetId,
        id: &str,
        spec: SheetChartSpec,
        anchor: Rect,
    ) -> Result<EditOutcome, SheetError> {
        self.put_chart(sheet, id, spec, anchor, true)
    }

    fn put_chart(
        &mut self,
        sheet: SheetId,
        id: &str,
        mut spec: SheetChartSpec,
        anchor: Rect,
        existing: bool,
    ) -> Result<EditOutcome, SheetError> {
        let s = self
            .sheet(sheet)
            .ok_or_else(|| SheetError::NotFound(format!("sheet {sheet}")))?;
        if id.is_empty() || id.len() > 64 {
            return Err(invalid("invalid chart id"));
        }
        if existing && !s.charts.iter().any(|c| c.id == id) {
            return Err(SheetError::NotFound("chart".into()));
        }
        if !rect_in_grid(&anchor) || anchor.rows() > 2_000 || anchor.cols() > 500 {
            return Err(invalid("the chart doesn’t fit on the sheet"));
        }
        if let Some(t) = &spec.title {
            let t = t.trim();
            if t.chars().count() > MAX_TITLE {
                return Err(invalid("chart titles are limited to 200 characters"));
            }
            spec.title = (!t.is_empty()).then(|| t.to_string());
        }
        let rect = parse_chart_range(&spec.range, &s.name)?;
        spec.range = format_rect(&rect);
        self.resolve_flags(s, rect, &mut spec);
        let mut charts = s.charts.clone();
        let chart = SheetChart {
            id: id.to_string(),
            spec,
            anchor,
        };
        match charts.iter_mut().find(|c| c.id == id) {
            Some(slot) => *slot = chart,
            None => {
                if charts.len() >= MAX_CHARTS {
                    return Err(SheetError::TooLarge("charts".into()));
                }
                charts.push(chart);
            }
        }
        self.transact("Chart", None, vec![Op::Charts { sheet, charts }])
    }

    /// New cells for one or more charts, one undo step (a drag, a handle or an arrow press moves one). Only charts of
    /// the sheet move: a chart that is gone (deleted in another window) is refused, never brought back, as an upsert
    /// would. Each id must be a chart of the sheet, named once; each anchor must fit the sheet as in
    /// [`Workbook::upsert_chart`]. Nothing is written when one is refused.
    pub fn move_charts(
        &mut self,
        sheet: SheetId,
        moves: &[(String, Rect)],
    ) -> Result<EditOutcome, SheetError> {
        let s = self
            .sheet(sheet)
            .ok_or_else(|| SheetError::NotFound(format!("sheet {sheet}")))?;
        if moves.is_empty() {
            return Err(invalid("no chart to move"));
        }
        if moves.len() > MAX_CHARTS {
            return Err(SheetError::TooLarge("charts".into()));
        }
        let mut charts = s.charts.clone();
        let mut seen = HashSet::new();
        for (id, anchor) in moves {
            if !seen.insert(id.as_str()) {
                return Err(invalid("a chart is moved twice"));
            }
            if !rect_in_grid(anchor) || anchor.rows() > 2_000 || anchor.cols() > 500 {
                return Err(invalid("the chart doesn’t fit on the sheet"));
            }
            let slot = charts
                .iter_mut()
                .find(|c| &c.id == id)
                .ok_or_else(|| SheetError::NotFound("chart".into()))?;
            slot.anchor = *anchor;
        }
        let label = if moves.len() == 1 {
            "Move chart"
        } else {
            "Move charts"
        };
        self.transact(label, None, vec![Op::Charts { sheet, charts }])
    }

    /// Removes a chart.
    pub fn delete_chart(&mut self, sheet: SheetId, id: &str) -> Result<EditOutcome, SheetError> {
        let s = self
            .sheet(sheet)
            .ok_or_else(|| SheetError::NotFound(format!("sheet {sheet}")))?;
        if !s.charts.iter().any(|c| c.id == id) {
            return Err(SheetError::NotFound("chart".into()));
        }
        let charts = s.charts.iter().filter(|c| c.id != id).cloned().collect();
        self.transact("Delete chart", None, vec![Op::Charts { sheet, charts }])
    }

    /// Fills in the series layout a spec leaves out, from the cells of `rect`.
    fn resolve_flags(&self, s: &Sheet, rect: Rect, spec: &mut SheetChartSpec) {
        let grid = ChartGrid::read(s, rect, &[]);
        let series_in = spec.series_in.unwrap_or_else(|| grid.default_orientation());
        let headers = spec
            .headers
            .unwrap_or_else(|| grid.detect_headers(series_in));
        let labels = spec
            .labels
            .unwrap_or_else(|| grid.detect_labels(self, s, series_in, headers));
        spec.series_in = Some(series_in);
        spec.headers = Some(headers);
        spec.labels = Some(labels);
    }

    /// The numbers a chart draws, at most [`MAX_CHART_POINTS`] points of [`MAX_SERIES`] series (trailing empty
    /// rows are left out). Flags the spec leaves out are detected. Rows the filter hides are left out, as Excel and
    /// Google Sheets do (and as an exported workbook draws them: its hidden rows stay hidden there).
    pub fn chart_data(
        &self,
        sheet: SheetId,
        spec: &SheetChartSpec,
    ) -> Result<ChartData, SheetError> {
        let s = self
            .sheet(sheet)
            .ok_or_else(|| SheetError::NotFound(format!("sheet {sheet}")))?;
        if spec.range.trim() == REF_ERROR {
            return Ok(ChartData {
                error: Some("The cells this chart showed were deleted.".into()),
                ..ChartData::default()
            });
        }
        let rect = parse_chart_range(&spec.range, &s.name)?;
        let hidden = self.hidden_in(s, rect);
        let grid = ChartGrid::read(s, rect, &hidden);
        let series_in = spec.series_in.unwrap_or_else(|| grid.default_orientation());
        let headers = spec
            .headers
            .unwrap_or_else(|| grid.detect_headers(series_in));
        let labels = spec
            .labels
            .unwrap_or_else(|| grid.detect_labels(self, s, series_in, headers));
        let mut data = grid.data(self, s, series_in, headers, labels);
        // Nothing left to draw while the filter hides rows: say so when the hidden rows hold the numbers (the
        // cells aren't empty, and adding numbers isn't the fix). Only on this empty path, so it costs nothing else.
        if !hidden.is_empty() && !data.has_numbers() {
            data.all_hidden = ChartGrid::read(s, rect, &[])
                .data(self, s, series_in, headers, labels)
                .has_numbers();
        }
        Ok(data)
    }

    /// A table without the totals at its right and lower edges: next to the months they add up, a total is one spike
    /// that flattens everything else. They go by their heading, or by adding up the columns before them (a block under
    /// a section title such as "EXPENSES" has no headings of its own; the title goes too). Mirrored in
    /// src/features/sheets/engine/objects.ts (`withoutTotals`).
    fn without_totals(&self, sheet: SheetId, s: &Sheet, mut rect: Rect) -> Rect {
        let text = |r: u32, c: u32| self.display(sheet, r, c);
        let num = |r: u32, c: u32| match s.value_at(r, c) {
            Value::Number(n) => Some(n),
            _ => None,
        };
        let title = |r: u32| {
            (rect.c0..=rect.c1).all(|c| num(r, c).is_none())
                && (rect.c0..=rect.c1).filter(|c| s.filled(r, *c)).count() <= 1
        };
        let mut top = rect.r0;
        while rect.r1 > top + 1 && title(top) {
            top += 1;
        }
        rect.r0 = top;
        let last = rect.r1.min(rect.r0 + 200);
        // Whether column `c` adds up the columns from `from` to it, in nearly every row.
        let adds_up = |c: u32, from: u32| {
            let (mut rows, mut hits) = (0u32, 0u32);
            for r in rect.r0..=last {
                let Some(v) = num(r, c) else { continue };
                let sum: f64 = (from..c).filter_map(|x| num(r, x)).sum();
                rows += 1;
                hits += u32::from(v != 0.0 && (v - sum).abs() < 0.005);
            }
            rows >= 2 && hits * 5 >= rows * 4
        };
        if rect.c1 - rect.c0 <= 64 {
            let first = rect.c0 + 1;
            let total = (first + 2..=rect.c1)
                .find(|&c| adds_up(c, first) || (c >= first + 3 && adds_up(c, first + 1)));
            if let Some(c) = total {
                rect.c1 = c - 1;
            }
        }
        while rect.c1 > rect.c0 + 1 && is_total(&text(rect.r0, rect.c1)) {
            rect.c1 -= 1;
        }
        while rect.r1 > rect.r0 + 2 && is_total(&text(rect.r1, rect.c0)) {
            rect.r1 -= 1;
        }
        rect
    }

    /// A chart for a selection: a single cell grows to the block of filled cells around it (its totals left out); the
    /// type is a line for dates or many points, else bars; one series names the chart and needs no legend.
    pub fn suggest_chart(&self, sheet: SheetId, rect: Rect) -> Result<SheetChartSpec, SheetError> {
        let s = self
            .sheet(sheet)
            .ok_or_else(|| SheetError::NotFound(format!("sheet {sheet}")))?;
        if !rect_in_grid(&rect) {
            return Err(invalid("invalid rectangle"));
        }
        let rect = if rect.r0 == rect.r1 && rect.c0 == rect.c1 {
            self.without_totals(sheet, s, current_region(s, rect.r0, rect.c0))
        } else {
            rect
        };
        // Whole rows or columns: the part that holds data.
        let rect = s
            .used_rect()
            .and_then(|u| u.intersection(&rect))
            .unwrap_or(rect);
        let grid = ChartGrid::read(s, rect, &self.hidden_in(s, rect));
        let series_in = grid.default_orientation();
        let headers = grid.detect_headers(series_in);
        let labels = grid.detect_labels(self, s, series_in, headers);
        let data = grid.data(self, s, series_in, headers, labels);
        let dates = labels && grid.label_is_date(self, s, series_in, headers);
        let kind = if dates || data.categories.len() > 12 {
            ChartKind::Line
        } else {
            ChartKind::Bar
        };
        let title = match data.series.as_slice() {
            [one] if headers && !one.name.is_empty() => Some(one.name.clone()),
            _ => None,
        };
        Ok(SheetChartSpec {
            kind,
            range: format_rect(&grid.rect),
            title,
            series_in: Some(series_in),
            headers: Some(headers),
            labels: Some(labels),
            legend: Some(if data.series.len() == 1 {
                LegendPos::None
            } else {
                LegendPos::Bottom
            }),
            stacked: false,
        })
    }

    // ───────────────────────────────────────────────────────────────── filter

    /// The filter of a sheet.
    pub fn filter(&self, sheet: SheetId) -> Option<&AutoFilter> {
        self.sheet(sheet).and_then(|s| s.filter.as_ref())
    }

    /// Sets (or with `None` removes) the filter of a sheet. Hidden texts are de-duplicated and conditions outside
    /// the rectangle or without hidden texts are dropped.
    pub fn set_filter(
        &mut self,
        sheet: SheetId,
        filter: Option<AutoFilter>,
    ) -> Result<EditOutcome, SheetError> {
        if self.sheet(sheet).is_none() {
            return Err(SheetError::NotFound(format!("sheet {sheet}")));
        }
        let filter = match filter {
            None => None,
            Some(mut f) => {
                if !rect_in_grid(&f.rect) {
                    return Err(invalid("invalid filter range"));
                }
                let mut seen = HashSet::new();
                let mut cols = Vec::new();
                for mut c in std::mem::take(&mut f.cols) {
                    if c.col < f.rect.c0 || c.col > f.rect.c1 || !seen.insert(c.col) {
                        continue;
                    }
                    if c.hidden.len() > MAX_FILTER_HIDDEN {
                        return Err(SheetError::TooLarge("filter".into()));
                    }
                    let mut uniq = HashSet::new();
                    c.hidden
                        .retain(|t| t.chars().count() <= MAX_FILTER_TEXT && uniq.insert(t.clone()));
                    if !c.hidden.is_empty() {
                        cols.push(c);
                    }
                }
                cols.sort_by_key(|c| c.col);
                f.cols = cols;
                Some(f)
            }
        };
        let label = if filter.is_some() {
            "Filter"
        } else {
            "Remove filter"
        };
        self.transact(label, None, vec![Op::Filter { sheet, filter }])
    }

    /// Sets the filter without an undo step (import).
    pub(crate) fn set_filter_raw(&mut self, sheet: SheetId, filter: Option<AutoFilter>) {
        if let Some(s) = self.sheet_mut(sheet) {
            s.filter = filter;
        }
    }

    /// Body rows of the filter's rectangle (inside the used area) and, for each filtered column, its hidden set.
    fn filter_body<'a>(&self, s: &'a Sheet) -> Option<(u32, u32, FilterConds<'a>)> {
        let f = s.filter.as_ref()?;
        let (rows, _) = s.extent();
        let first = f.rect.r0.checked_add(1)?;
        let last = f.rect.r1.min(rows.saturating_sub(1));
        if rows == 0 || first > last {
            return None;
        }
        let conds = f
            .cols
            .iter()
            .map(|c| (c.col, c.hidden.iter().map(String::as_str).collect()))
            .collect();
        Some((first, last, conds))
    }

    fn row_hidden_by(
        &self,
        s: &Sheet,
        r: u32,
        conds: &[(u32, HashSet<&str>)],
        skip: Option<u32>,
    ) -> bool {
        conds.iter().any(|(col, hidden)| {
            Some(*col) != skip && {
                let v = s.value_at(r, *col);
                let style = self.effective_style(s, r, *col);
                hidden.contains(self.display_at(s, r, *col, &v, style).as_str())
            }
        })
    }

    /// Rows the filter hides, as inclusive runs `(first, last)`.
    pub fn filter_hidden_rows(&self, sheet: SheetId) -> Vec<(u32, u32)> {
        let Some(s) = self.sheet(sheet) else {
            return Vec::new();
        };
        self.hidden_between(s, 0, u32::MAX)
    }

    /// The rows of a sheet its filter hides. What a person does to a selection leaves them out.
    pub(crate) fn hidden_rows(&self, s: &Sheet) -> HiddenRows {
        if s.filter.as_ref().is_none_or(|f| f.cols.is_empty()) {
            return HiddenRows::default();
        }
        HiddenRows(self.hidden_between(s, 0, u32::MAX))
    }

    /// Rows between `from` and `to` (inclusive) the filter hides, as inclusive runs.
    fn hidden_between(&self, s: &Sheet, from: u32, to: u32) -> Vec<(u32, u32)> {
        let Some((first, last, conds)) = self.filter_body(s) else {
            return Vec::new();
        };
        if conds.is_empty() {
            return Vec::new();
        }
        let mut runs: Vec<(u32, u32)> = Vec::new();
        for r in first.max(from)..=last.min(to) {
            if self.row_hidden_by(s, r, &conds, None) {
                match runs.last_mut() {
                    Some(run) if run.1 + 1 == r => run.1 = r,
                    _ => runs.push((r, r)),
                }
            }
        }
        runs
    }

    /// Rows of `rect` a chart leaves out: the ones the filter hides.
    fn hidden_in(&self, s: &Sheet, rect: Rect) -> Vec<(u32, u32)> {
        self.hidden_between(s, rect.r0, rect.r1)
    }

    /// The distinct texts of a filter column (rows hidden by the other columns' conditions left out, as in Excel),
    /// numbers first in order, then text, then empty cells. `true` when the list was cut at [`MAX_FILTER_VALUES`].
    pub fn filter_values(
        &self,
        sheet: SheetId,
        col: u32,
    ) -> Result<(Vec<FilterValue>, bool), SheetError> {
        self.column_values(sheet, col, true)
    }

    /// Like [`Workbook::filter_values`], with or without the rows the other columns hide.
    pub(crate) fn column_values(
        &self,
        sheet: SheetId,
        col: u32,
        skip_others: bool,
    ) -> Result<(Vec<FilterValue>, bool), SheetError> {
        let s = self
            .sheet(sheet)
            .ok_or_else(|| SheetError::NotFound(format!("sheet {sheet}")))?;
        let f = s
            .filter
            .as_ref()
            .ok_or_else(|| SheetError::NotFound("filter".into()))?;
        if col < f.rect.c0 || col > f.rect.c1 {
            return Err(invalid("that column isn’t part of the filter"));
        }
        let Some((first, last, conds)) = self.filter_body(s) else {
            return Ok((Vec::new(), false));
        };
        // text → (count, sort key)
        let mut seen: BTreeMap<String, (u32, Option<f64>)> = BTreeMap::new();
        let mut truncated = false;
        for r in first..=last {
            if skip_others && self.row_hidden_by(s, r, &conds, Some(col)) {
                continue;
            }
            let v = s.value_at(r, col);
            let style = self.effective_style(s, r, col);
            let text = self.display_at(s, r, col, &v, style);
            let num = match v.scalar() {
                Value::Number(n) => Some(*n),
                _ => None,
            };
            if let Some(e) = seen.get_mut(&text) {
                e.0 += 1;
            } else if seen.len() < MAX_FILTER_VALUES {
                seen.insert(text, (1, num));
            } else {
                truncated = true;
            }
        }
        let mut out: Vec<(String, u32, Option<f64>)> =
            seen.into_iter().map(|(t, (n, k))| (t, n, k)).collect();
        out.sort_by(|a, b| {
            let rank = |x: &(String, u32, Option<f64>)| match (x.0.is_empty(), x.2) {
                (true, _) => 2,
                (false, Some(_)) => 0,
                (false, None) => 1,
            };
            rank(a).cmp(&rank(b)).then_with(|| match (a.2, b.2) {
                (Some(x), Some(y)) => x.total_cmp(&y),
                _ => a.0.to_lowercase().cmp(&b.0.to_lowercase()),
            })
        });
        Ok((
            out.into_iter()
                .map(|(text, count, _)| FilterValue { text, count })
                .collect(),
            truncated,
        ))
    }

    /// The table a filter covers when it is turned on at `rect`: a single cell grows to the block of filled cells
    /// around it.
    pub fn filter_region(&self, sheet: SheetId, rect: Rect) -> Result<Rect, SheetError> {
        let s = self
            .sheet(sheet)
            .ok_or_else(|| SheetError::NotFound(format!("sheet {sheet}")))?;
        if !rect_in_grid(&rect) {
            return Err(invalid("invalid rectangle"));
        }
        let single = rect.r0 == rect.r1 && rect.c0 == rect.c1;
        let rect = if single {
            current_region(s, rect.r0, rect.c0)
        } else {
            rect
        };
        if single && rect.r0 == rect.r1 && rect.c0 == rect.c1 && !s.filled(rect.r0, rect.c0) {
            return Err(invalid("Click inside a table to filter it."));
        }
        Ok(s.used_rect()
            .and_then(|u| u.intersection(&rect))
            .unwrap_or(rect))
    }
}

impl Workbook {
    /// Does the first row of `rect` look like headings? Bold, or text (and blanks) over a row where a text heading
    /// sits over a number. Sorting from a single cell keeps such a row on top.
    pub(crate) fn looks_like_header(&self, s: &Sheet, rect: Rect) -> bool {
        if rect.r1 <= rect.r0 {
            return false;
        }
        let last = rect.c1.min(rect.c0 + 20);
        let bold = (rect.c0..=last).any(|c| {
            let style = self.styles().get(self.effective_style(s, rect.r0, c));
            style.font.as_ref().and_then(|f| f.b) == Some(true)
        });
        if bold {
            return true;
        }
        let mut all_text = true;
        let mut text_over_number = false;
        for c in rect.c0..=last {
            let top = s.value_at(rect.r0, c);
            match top.scalar() {
                Value::Empty => {}
                Value::Text(_) => {
                    if matches!(s.value_at(rect.r0 + 1, c).scalar(), Value::Number(_)) {
                        text_over_number = true;
                    }
                }
                _ => all_text = false,
            }
        }
        all_text && text_over_number
    }
}

/// Where a chart's parts are on its sheet (for xlsx export): the series' name cells and value ranges, and the
/// category range.
#[derive(Clone, Debug, PartialEq)]
pub struct ChartLayout {
    /// Category (label) cells, if the chart has a label line.
    pub categories: Option<Rect>,
    /// Series: the cell naming it (with a header line) and its values.
    pub series: Vec<(Option<(u32, u32)>, Rect)>,
}

impl Workbook {
    /// The cell ranges a chart reads, cut to the used area of its sheet (`None` when it reads nothing).
    pub fn chart_layout(&self, sheet: SheetId, chart: &SheetChart) -> Option<ChartLayout> {
        let s = self.sheet(sheet)?;
        let rect = parse_chart_range(&chart.spec.range, &s.name).ok()?;
        let used = s.used_rect()?;
        let part = used.intersection(&rect)?;
        let grid = ChartGrid::read(s, rect, &[]);
        let o = chart
            .spec
            .series_in
            .unwrap_or_else(|| grid.default_orientation());
        let headers = chart.spec.headers.unwrap_or_else(|| grid.detect_headers(o));
        let labels = chart
            .spec
            .labels
            .unwrap_or_else(|| grid.detect_labels(self, s, o, headers));
        let h = u32::from(headers);
        let cap = MAX_CHART_POINTS as u32;
        let mut series = Vec::new();
        // The same lines as on screen: columns of words are left out.
        let drawn: Vec<u32> = grid
            .series_lines(o, usize::from(headers), usize::from(labels))
            .into_iter()
            .take(MAX_SERIES)
            .map(|j| j as u32)
            .collect();
        let categories = match o {
            SeriesIn::Cols => {
                let (p0, p1) = (rect.r0 + h, part.r1.min(rect.r0 + h + cap - 1));
                if p0 > p1 {
                    return None;
                }
                for c in drawn.iter().map(|j| rect.c0 + j).filter(|c| *c <= part.c1) {
                    series.push((headers.then_some((rect.r0, c)), Rect::new(p0, c, p1, c)));
                }
                labels.then(|| Rect::new(p0, rect.c0, p1, rect.c0))
            }
            SeriesIn::Rows => {
                let (p0, p1) = (rect.c0 + h, part.c1.min(rect.c0 + h + cap - 1));
                if p0 > p1 {
                    return None;
                }
                for r in drawn.iter().map(|j| rect.r0 + j).filter(|r| *r <= part.r1) {
                    series.push((headers.then_some((r, rect.c0)), Rect::new(r, p0, r, p1)));
                }
                labels.then(|| Rect::new(rect.r0, p0, rect.r0, p1))
            }
        };
        (!series.is_empty()).then_some(ChartLayout { categories, series })
    }
}

/// A heading or label that names a total, an average or a share of the numbers beside it.
fn is_total(text: &str) -> bool {
    let t = text.trim().to_lowercase();
    let word = t.split(|c: char| !c.is_alphanumeric()).next().unwrap_or("");
    matches!(
        word,
        "total" | "totals" | "subtotal" | "sum" | "avg" | "average" | "mean"
    ) || t.starts_with("grand total")
        || t.starts_with('%')
        || t.ends_with('%')
}

/// Excel's "current region": the rectangle of filled cells connected to `(r, c)` (diagonals included). Each pass
/// grows every side as far as it goes (a cell deep in a long table reaches its header row in one pass).
pub(super) fn current_region(s: &Sheet, r: u32, c: u32) -> Rect {
    let mut rect = Rect::cell(r, c);
    let Some(used) = s.used_rect() else {
        return rect;
    };
    let row_has = |row: u32, c0: u32, c1: u32| (c0..=c1).any(|cc| s.filled(row, cc));
    let col_has = |col: u32, r0: u32, r1: u32| (r0..=r1).any(|rr| s.filled(rr, col));
    for _ in 0..64 {
        let mut grew = false;
        let (c0, c1) = (rect.c0.saturating_sub(1), (rect.c1 + 1).min(used.c1));
        let (r0, r1) = (rect.r0.saturating_sub(1), (rect.r1 + 1).min(used.r1));
        while rect.r0 > 0 && row_has(rect.r0 - 1, c0, c1) {
            rect.r0 -= 1;
            grew = true;
        }
        while rect.r1 < used.r1 && row_has(rect.r1 + 1, c0, c1) {
            rect.r1 += 1;
            grew = true;
        }
        while rect.c0 > 0 && col_has(rect.c0 - 1, r0, r1) {
            rect.c0 -= 1;
            grew = true;
        }
        while rect.c1 < used.c1 && col_has(rect.c1 + 1, r0, r1) {
            rect.c1 += 1;
            grew = true;
        }
        if !grew {
            break;
        }
    }
    rect
}

/// The cells of a chart range, cut to the used area, without the rows the filter hides.
struct ChartGrid {
    /// The range as given (clamped to the grid).
    rect: Rect,
    /// The sheet row of each row of `cells` (hidden rows are skipped).
    rows: Vec<u32>,
    /// Rows × cols of values (the used part of the range; at most [`MAX_CHART_POINTS`] + 1 along the long side).
    cells: Vec<Vec<Value>>,
    /// The part of the range past the used area or the caps holds more cells.
    cut: bool,
}

impl ChartGrid {
    /// Reads `rect`, leaving out the rows of `hidden` (ascending inclusive runs).
    fn read(s: &Sheet, rect: Rect, hidden: &[(u32, u32)]) -> ChartGrid {
        let Some(part) = s.used_rect().and_then(|u| u.intersection(&rect)) else {
            return ChartGrid {
                rect,
                rows: Vec::new(),
                cells: Vec::new(),
                cut: false,
            };
        };
        // The range always starts at its own corner (an empty first row still decides the header).
        let cap = MAX_CHART_POINTS + 1;
        let mut rows = Vec::new();
        let mut cut = false;
        let mut runs = hidden.iter().copied().peekable();
        let mut r = rect.r0;
        while r <= part.r1 {
            while runs.peek().is_some_and(|&(_, b)| b < r) {
                runs.next();
            }
            if let Some(&(a, b)) = runs.peek()
                && a <= r
            {
                r = b.saturating_add(1);
                continue;
            }
            if rows.len() == cap {
                cut = true;
                break;
            }
            rows.push(r);
            r += 1;
        }
        let c1 = part.c1.min(rect.c0 + MAX_CHART_POINTS as u32);
        cut |= c1 < part.c1;
        let cells = rows
            .iter()
            .map(|&r| (rect.c0..=c1).map(|c| s.value_at(r, c)).collect())
            .collect();
        ChartGrid {
            rect,
            rows,
            cells,
            cut,
        }
    }

    /// The sheet cell of point `i` on series line `j` (orientation applied).
    fn pos(&self, o: SeriesIn, i: usize, j: usize) -> (u32, u32) {
        let (ri, cj) = match o {
            SeriesIn::Cols => (i, j),
            SeriesIn::Rows => (j, i),
        };
        let r = self
            .rows
            .get(ri)
            .copied()
            .unwrap_or_else(|| self.rect.r0.saturating_add(ri as u32));
        (r, self.rect.c0 + cj as u32)
    }

    fn rows(&self) -> usize {
        self.cells.len()
    }

    fn cols(&self) -> usize {
        self.cells.first().map_or(0, Vec::len)
    }

    /// The value at point `i` of series line `j` (orientation applied).
    fn at(&self, o: SeriesIn, i: usize, j: usize) -> &Value {
        static EMPTY: Value = Value::Empty;
        let (r, c) = match o {
            SeriesIn::Cols => (i, j),
            SeriesIn::Rows => (j, i),
        };
        self.cells
            .get(r)
            .and_then(|row| row.get(c))
            .map_or(&EMPTY, |v| v.scalar())
    }

    /// Points (along the categories) and lines (series candidates).
    fn dims(&self, o: SeriesIn) -> (usize, usize) {
        match o {
            SeriesIn::Cols => (self.rows(), self.cols()),
            SeriesIn::Rows => (self.cols(), self.rows()),
        }
    }

    /// Excel's rule: more rows than columns → series in columns.
    /// Columns of words (a "Group" column beside the numbers) don't count.
    fn default_orientation(&self) -> SeriesIn {
        let words = (1..self.cols())
            .filter(|&j| self.is_words(SeriesIn::Cols, j, 1))
            .count();
        if self.cols() - words > self.rows() {
            SeriesIn::Rows
        } else {
            SeriesIn::Cols
        }
    }

    /// A line that holds words and not one number past its first `start` points: nothing to draw.
    fn is_words(&self, o: SeriesIn, j: usize, start: usize) -> bool {
        let (n, _) = self.dims(o);
        let mut text = false;
        for i in start..n {
            match self.at(o, i, j) {
                Value::Number(_) => return false,
                Value::Text(t) if !t.is_empty() => text = true,
                _ => {}
            }
        }
        text
    }

    /// The lines drawn as series, after the labels: columns of words are left out, unless there is nothing else.
    fn series_lines(&self, o: SeriesIn, start: usize, first: usize) -> Vec<usize> {
        let (n, m) = self.dims(o);
        let kept: Vec<usize> = (first..m)
            .filter(|&j| !self.is_words(o, j, start))
            .collect();
        let numbers = kept
            .iter()
            .any(|&j| (start..n).any(|i| matches!(self.at(o, i, j), Value::Number(_))));
        if numbers { kept } else { (first..m).collect() }
    }

    /// The first line names the series: no numbers in it, some text, and numbers below.
    fn detect_headers(&self, o: SeriesIn) -> bool {
        let (n, m) = self.dims(o);
        if n < 2 {
            return false;
        }
        let first: Vec<&Value> = (0..m).map(|j| self.at(o, 0, j)).collect();
        let no_numbers = first.iter().all(|v| !matches!(v, Value::Number(_)));
        let some_text = first
            .iter()
            .any(|v| matches!(v, Value::Text(t) if !t.is_empty()));
        let numbers_below =
            (1..n).any(|i| (0..m).any(|j| matches!(self.at(o, i, j), Value::Number(_))));
        no_numbers && some_text && numbers_below
    }

    /// The first series line holds labels: text in it, or (with headers) an empty corner over numbers, or dates.
    fn detect_labels(&self, wb: &Workbook, s: &Sheet, o: SeriesIn, headers: bool) -> bool {
        let (n, m) = self.dims(o);
        if m < 2 {
            return false;
        }
        if self.label_is_date(wb, s, o, headers) {
            return true;
        }
        let start = usize::from(headers);
        let body = (start..n).map(|i| self.at(o, i, 0));
        let mut any_text = false;
        let mut any = false;
        for v in body {
            match v {
                Value::Text(t) if !t.is_empty() => any_text = true,
                Value::Number(_) | Value::Bool(_) | Value::Error(_) => any = true,
                _ => {}
            }
        }
        let corner_empty = headers && self.at(o, 0, 0).is_empty();
        any_text || (corner_empty && any)
    }

    /// Are the label cells dates (by number format)?
    fn label_is_date(&self, wb: &Workbook, s: &Sheet, o: SeriesIn, headers: bool) -> bool {
        let (n, _) = self.dims(o);
        let cells: Vec<(u32, u32)> = (usize::from(headers)..n)
            .take(64)
            .map(|i| self.pos(o, i, 0))
            .collect();
        dates_in(wb, s, &cells)
    }

    fn data(
        &self,
        wb: &Workbook,
        s: &Sheet,
        o: SeriesIn,
        headers: bool,
        labels: bool,
    ) -> ChartData {
        let (n, m) = self.dims(o);
        let start = usize::from(headers);
        let first_series = usize::from(labels);
        let mut out = ChartData {
            series_in: o,
            headers,
            labels,
            truncated: self.cut,
            ..ChartData::default()
        };
        if n <= start || m <= first_series {
            return out;
        }
        let display = |i: usize, j: usize| -> String {
            let (r, c) = self.pos(o, i, j);
            let v = s.value_at(r, c);
            let style = wb.effective_style(s, r, c);
            wb.display_at(s, r, c, &v, style)
        };
        // Leave out trailing points with no label and no value.
        let mut end = n;
        while end > start
            && (first_series..m).all(|j| !matches!(self.at(o, end - 1, j), Value::Number(_)))
            && (!labels || self.at(o, end - 1, 0).is_empty())
        {
            end -= 1;
        }
        let mut lines = self.series_lines(o, start, first_series);
        if lines.len() > MAX_SERIES {
            lines.truncate(MAX_SERIES);
            out.truncated = true;
        }
        for &j in &lines {
            let name = if headers {
                display(0, j)
            } else {
                String::new()
            };
            let name = if name.is_empty() {
                format!("Series {}", out.series.len() + 1)
            } else {
                name
            };
            let values = (start..end)
                .map(|i| match self.at(o, i, j) {
                    Value::Number(x) if x.is_finite() => Some(*x),
                    _ => None,
                })
                .collect();
            out.series.push(ChartSeries { name, values });
        }
        out.categories = (start..end)
            .map(|i| {
                if labels {
                    display(i, 0)
                } else {
                    (i - start + 1).to_string()
                }
            })
            .collect();
        if labels {
            let xs: Vec<Option<f64>> = (start..end)
                .map(|i| match self.at(o, i, 0) {
                    Value::Number(x) if x.is_finite() => Some(*x),
                    _ => None,
                })
                .collect();
            let numeric =
                (start..end).all(|i| matches!(self.at(o, i, 0), Value::Number(_) | Value::Empty));
            if numeric && xs.iter().any(Option::is_some) {
                out.xs = Some(xs);
            }
        }
        out.num_fmt = (start..end)
            .flat_map(|i| lines.iter().map(move |&j| (i, j)))
            .find(|&(i, j)| matches!(self.at(o, i, j), Value::Number(_)))
            .and_then(|(i, j)| {
                let (r, c) = self.pos(o, i, j);
                wb.styles()
                    .num_fmt(wb.effective_style(s, r, c))
                    .filter(|f| !f.is_empty() && !f.eq_ignore_ascii_case("general"))
                    .map(str::to_owned)
            });
        out
    }
}

/// Is a label line made of dates (by the number format of its numbers)?
fn dates_in(wb: &Workbook, s: &Sheet, cells: &[(u32, u32)]) -> bool {
    cells.iter().any(|&(r, c)| {
        matches!(s.value_at(r, c), Value::Number(_))
            && wb
                .styles()
                .num_fmt(wb.effective_style(s, r, c))
                .is_some_and(is_date_format)
    })
}
