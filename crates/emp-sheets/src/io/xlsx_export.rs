//! xlsx export with rust_xlsxwriter. Text is written with `write_string`; formulas are printed from their
//! parsed ASTs (with `_xlfn.` prefixes); sheet names are sanitised (§9.17).

use crate::address::{SheetId, sanitize_sheet_name};
use crate::printer::{PrintOptions, SheetNames, print};
use crate::value::Value;
use crate::workbook::lists::ListSource;
use crate::workbook::objects::{ChartKind, LegendPos, REF_ERROR};
use crate::workbook::sheet::CellInput;
use crate::workbook::sheet::Sheet;
use crate::workbook::style::{BorderStyle, CellStyle, HAlign, VAlign};
use crate::workbook::{SheetError, Workbook};
use rust_xlsxwriter::{
    Chart, ChartLegendPosition, ChartType, Color, ConditionalFormat2ColorScale,
    ConditionalFormat3ColorScale, ConditionalFormatCell, ConditionalFormatCellRule,
    ConditionalFormatDataBar, ConditionalFormatFormula, ConditionalFormatText,
    ConditionalFormatTextRule, DataValidation, FilterCondition, Format, FormatAlign, FormatBorder,
    FormatUnderline, Formula, ObjectMovement, Workbook as XlsxBook, Worksheet, XlsxError,
};
use std::collections::HashMap;

/// Excel's default column width and row height in pixels (what a column without a custom size gets in Excel).
const XL_COL_PX: f64 = 64.0;
const XL_ROW_PX: f64 = 20.0;

/// The sheet's filter as an xlsx autofilter: each filtered column lists the values it shows, and the rows the filter
/// hides are written hidden (Excel does not re-run a filter when it opens a file).
fn write_filter(wb: &Workbook, s: &Sheet, ws: &mut Worksheet) -> Result<(), SheetError> {
    let Some(f) = &s.filter else {
        return Ok(());
    };
    let r = f.rect;
    ws.autofilter(r.r0, r.c0 as u16, r.r1, r.c1 as u16)
        .map_err(xe)?;
    if f.cols.is_empty() {
        return Ok(());
    }
    ws.filter_automatic_off();
    for fc in &f.cols {
        let Ok((values, _)) = wb.column_values(s.id, fc.col, false) else {
            continue;
        };
        let mut cond = FilterCondition::new();
        let mut any = false;
        for v in values.iter().filter(|v| !fc.hidden.contains(&v.text)) {
            cond = if v.text.is_empty() {
                cond.add_list_blanks_filter()
            } else {
                cond.add_list_filter(v.text.as_str())
            };
            any = true;
        }
        if any {
            ws.filter_column(fc.col as u16, &cond).map_err(xe)?;
        }
    }
    for (a, b) in wb.filter_hidden_rows(s.id) {
        for row in a..=b {
            ws.set_row_hidden(row).map_err(xe)?;
        }
    }
    Ok(())
}

/// The sheet's charts as native xlsx charts reading the same cells, placed over their anchor cells.
fn write_charts(
    wb: &Workbook,
    s: &Sheet,
    sheet_name: &str,
    ws: &mut Worksheet,
) -> Result<(), SheetError> {
    for c in &s.charts {
        if c.spec.range == REF_ERROR {
            continue;
        }
        let Some(layout) = wb.chart_layout(s.id, c) else {
            continue;
        };
        let stacked = c.spec.stacked;
        let mut chart = Chart::new(match (c.spec.kind, stacked) {
            (ChartKind::Bar, false) => ChartType::Column,
            (ChartKind::Bar, true) => ChartType::ColumnStacked,
            (ChartKind::Line, _) => ChartType::Line,
            (ChartKind::Area, false) => ChartType::Area,
            (ChartKind::Area, true) => ChartType::AreaStacked,
            (ChartKind::Pie, _) => ChartType::Pie,
            (ChartKind::Scatter, _) => ChartType::ScatterStraightWithMarkers,
        });
        // A pie shows one series.
        let take = if c.spec.kind == ChartKind::Pie {
            1
        } else {
            layout.series.len()
        };
        for (name, v) in layout.series.iter().take(take) {
            let series = chart.add_series();
            series.set_values((sheet_name, v.r0, v.c0 as u16, v.r1, v.c1 as u16));
            if let Some(k) = layout.categories {
                series.set_categories((sheet_name, k.r0, k.c0 as u16, k.r1, k.c1 as u16));
            }
            if let Some((r, col)) = name {
                series.set_name((sheet_name, *r, *col as u16));
            }
        }
        match &c.spec.title {
            Some(t) if !t.is_empty() => {
                chart.title().set_name(t);
            }
            // Without a title, Excel names a one-series chart after its series; keep it blank like the app.
            _ => {
                chart.title().set_hidden();
            }
        }
        match c.spec.legend.unwrap_or_default() {
            LegendPos::None => {
                chart.legend().set_hidden();
            }
            LegendPos::Right => {
                chart.legend().set_position(ChartLegendPosition::Right);
            }
            LegendPos::Bottom => {
                chart.legend().set_position(ChartLegendPosition::Bottom);
            }
        }
        let a = c.anchor;
        let width: f64 = (a.c0..=a.c1)
            .map(|col| s.col_widths.get(&col).copied().unwrap_or(XL_COL_PX))
            .sum();
        let height: f64 = (a.r0..=a.r1)
            .map(|row| s.row_heights.get(&row).copied().unwrap_or(XL_ROW_PX))
            .sum();
        chart.set_width(width.clamp(64.0, 8_000.0) as u32);
        chart.set_height(height.clamp(40.0, 8_000.0) as u32);
        // Move and size with cells (as the app draws it), sized over the anchor's rows as stored: rows the filter hides
        // count their height, so the chart's cells in the file are its anchor (Excel then shrinks it as the app does).
        chart.set_object_movement(ObjectMovement::MoveAndSizeWithCellsAfter);
        ws.insert_chart(a.r0, a.c0 as u16, &chart).map_err(xe)?;
    }
    Ok(())
}

/// The sheet's dropdown lists. Choices that do not fit in a file's own list (over 255 characters in all, or with a
/// comma in one) are kept in `spare`, the cells of a hidden sheet, and read from there.
fn write_lists(
    wb: &Workbook,
    s: &Sheet,
    ws: &mut Worksheet,
    pn: &ExportNames<'_>,
    popts: PrintOptions,
    spare: &mut Spare,
) -> Result<(), SheetError> {
    for l in &s.lists {
        let mut dv = DataValidation::new();
        dv = match &l.source {
            ListSource::Range(e) => {
                dv.allow_list_formula(Formula::new(format!("={}", print(e, pn, popts))))
            }
            ListSource::Values(v) => {
                let long: usize = v.iter().map(|t| t.encode_utf16().count() + 1).sum();
                if long > 250 || v.iter().any(|t| t.contains([',', '"'])) {
                    let col = spare.add(v);
                    let name = &spare.name;
                    let c = crate::address::col_to_letters(col);
                    dv.allow_list_formula(Formula::new(format!(
                        "='{name}'!${c}$1:${c}${}",
                        v.len()
                    )))
                } else {
                    dv.allow_list_strings(v).map_err(xe)?
                }
            }
        };
        if l.strict {
            // (The same words as in the app; Excel allows 255 characters.)
            let text: String = format!("Choose one of: {}", wb.list_values(l).join(", "));
            if text.encode_utf16().count() <= 255 {
                dv = dv.set_error_message(text).map_err(xe)?;
            }
        } else {
            dv = dv.show_error_message(false);
        }
        let r = l.rect;
        ws.add_data_validation(r.r0, r.c0 as u16, r.r1, r.c1 as u16, &dv)
            .map_err(xe)?;
    }
    Ok(())
}

/// Lists that need cells of their own in the file.
struct Spare {
    name: String,
    columns: Vec<Vec<String>>,
}

impl Spare {
    fn add(&mut self, values: &[String]) -> u32 {
        let at = self.columns.iter().position(|c| c == values);
        at.unwrap_or_else(|| {
            self.columns.push(values.to_vec());
            self.columns.len() - 1
        }) as u32
    }
}

fn xe(e: XlsxError) -> SheetError {
    SheetError::Io(e.to_string())
}

fn color(s: &str) -> Option<Color> {
    let h = s.trim().trim_start_matches('#');
    if h.len() != 6 {
        return None;
    }
    u32::from_str_radix(h, 16).ok().map(Color::RGB)
}

fn border(b: BorderStyle) -> FormatBorder {
    match b {
        BorderStyle::Thin => FormatBorder::Thin,
        BorderStyle::Medium => FormatBorder::Medium,
        BorderStyle::Thick => FormatBorder::Thick,
        BorderStyle::Dashed => FormatBorder::Dashed,
    }
}

/// Convert an EMP style to an xlsx format.
pub fn to_format(st: &CellStyle) -> Format {
    let mut f = Format::new();
    if let Some(n) = &st.num_fmt {
        f = f.set_num_format(n);
    }
    if let Some(font) = &st.font {
        if font.b == Some(true) {
            f = f.set_bold();
        }
        if font.i == Some(true) {
            f = f.set_italic();
        }
        if font.u == Some(true) {
            f = f.set_underline(FormatUnderline::Single);
        }
        if font.s == Some(true) {
            f = f.set_font_strikethrough();
        }
        if let Some(c) = font.color.as_deref().and_then(color) {
            f = f.set_font_color(c);
        }
        if let Some(sz) = font.size {
            f = f.set_font_size(sz);
        }
    }
    if let Some(c) = st.fill.as_deref().and_then(color) {
        f = f.set_background_color(c);
    }
    if let Some(a) = &st.align {
        f = match a.h {
            Some(HAlign::Left) => f.set_align(FormatAlign::Left),
            Some(HAlign::Center) => f.set_align(FormatAlign::Center),
            Some(HAlign::Right) => f.set_align(FormatAlign::Right),
            None => f,
        };
        f = match a.v {
            Some(VAlign::Top) => f.set_align(FormatAlign::Top),
            Some(VAlign::Middle) => f.set_align(FormatAlign::VerticalCenter),
            Some(VAlign::Bottom) => f.set_align(FormatAlign::Bottom),
            None => f,
        };
        if a.wrap == Some(true) {
            f = f.set_text_wrap();
        }
    }
    if let Some(b) = &st.border {
        if let Some(e) = &b.t {
            f = f.set_border_top(border(e.style));
            if let Some(c) = color(&e.color) {
                f = f.set_border_top_color(c);
            }
        }
        if let Some(e) = &b.r {
            f = f.set_border_right(border(e.style));
            if let Some(c) = color(&e.color) {
                f = f.set_border_right_color(c);
            }
        }
        if let Some(e) = &b.b {
            f = f.set_border_bottom(border(e.style));
            if let Some(c) = color(&e.color) {
                f = f.set_border_bottom_color(c);
            }
        }
        if let Some(e) = &b.l {
            f = f.set_border_left(border(e.style));
            if let Some(c) = color(&e.color) {
                f = f.set_border_left_color(c);
            }
        }
    }
    f
}

struct ExportNames<'a> {
    map: &'a HashMap<SheetId, String>,
}

impl SheetNames for ExportNames<'_> {
    fn sheet_name(&self, id: SheetId) -> Option<String> {
        self.map.get(&id).cloned()
    }
}

fn result_text(v: &Value) -> String {
    match v.scalar() {
        Value::Bool(b) => if *b { "TRUE" } else { "FALSE" }.to_string(),
        other => other.display(),
    }
}

/// Export the workbook to xlsx bytes.
pub fn export_xlsx(wb: &Workbook) -> Result<Vec<u8>, SheetError> {
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| export_inner(wb)))
        .unwrap_or_else(|_| Err(SheetError::Internal("xlsx export panicked".into())))
}

fn export_inner(wb: &Workbook) -> Result<Vec<u8>, SheetError> {
    let mut book = XlsxBook::new();
    // Unique sanitised names.
    let mut names: HashMap<SheetId, String> = HashMap::new();
    let mut used: Vec<String> = Vec::new();
    for s in wb.sheets() {
        let mut n = sanitize_sheet_name(&s.name);
        let mut i = 2;
        while used.iter().any(|u| u.eq_ignore_ascii_case(&n)) {
            let suffix = format!(" ({i})");
            n = format!(
                "{}{}",
                n.chars().take(31 - suffix.len()).collect::<String>(),
                suffix
            );
            i += 1;
        }
        used.push(n.clone());
        names.insert(s.id, n);
    }
    let mut spare = Spare {
        name: (1..)
            .map(|i| {
                if i == 1 {
                    "Lists".to_owned()
                } else {
                    format!("Lists {i}")
                }
            })
            .find(|n| !used.iter().any(|u| u.eq_ignore_ascii_case(n)))
            .unwrap_or_else(|| "Lists".into()),
        columns: Vec::new(),
    };
    let pn = ExportNames { map: &names };
    let popts = PrintOptions {
        dialect: crate::parser::Dialect::Excel,
        xlfn: true,
    };
    let mut formats: HashMap<u32, Format> = HashMap::new();
    let mut fmt = |id: u32| -> Format {
        formats
            .entry(id)
            .or_insert_with(|| to_format(wb.styles().get(id)))
            .clone()
    };
    for s in wb.sheets() {
        let ws = book.add_worksheet();
        ws.set_name(names.get(&s.id).cloned().unwrap_or_else(|| "Sheet".into()))
            .map_err(xe)?;
        if s.hidden {
            ws.set_hidden(true);
        }
        if let Some(c) = s.color.as_deref().and_then(color) {
            ws.set_tab_color(c);
        }
        for (&c, &w) in &s.col_widths {
            if c < 16_384 && w <= 0.0 {
                ws.set_column_hidden(c as u16).map_err(xe)?;
            } else if c < 16_384 {
                ws.set_column_width_pixels(c as u16, w.clamp(0.0, 4096.0) as u32)
                    .map_err(xe)?;
            }
        }
        for (&r, &h) in &s.row_heights {
            if h <= 0.0 {
                ws.set_row_hidden(r).map_err(xe)?;
            } else {
                ws.set_row_height_pixels(r, h.clamp(0.0, 4096.0) as u32)
                    .map_err(xe)?;
            }
        }
        for (&c, &st) in &s.col_styles {
            if c < 16_384 {
                ws.set_column_format(c as u16, &fmt(st)).map_err(xe)?;
            }
        }
        for (&r, &st) in &s.row_styles {
            ws.set_row_format(r, &fmt(st)).map_err(xe)?;
        }
        for m in &s.merges {
            let st = s.cell(m.r0, m.c0).map(|c| c.style).unwrap_or(0);
            ws.merge_range(m.r0, m.c0 as u16, m.r1, m.c1 as u16, "", &fmt(st))
                .map_err(xe)?;
        }
        for (r, c) in s.positions() {
            let Some(cell) = s.cell(r, c) else { continue };
            let f = fmt(cell.style);
            let col = c as u16;
            match &cell.input {
                CellInput::Formula(formula) => {
                    let text = format!("={}", print(&formula.expr, &pn, popts));
                    let res = result_text(&cell.value);
                    let fx = Formula::new(text).set_result(res);
                    if let Some(rect) = s.spills.get(&(r, c)) {
                        ws.write_dynamic_array_formula_with_format(
                            rect.r0,
                            rect.c0 as u16,
                            rect.r1,
                            rect.c1 as u16,
                            fx,
                            &f,
                        )
                        .map_err(xe)?;
                        // The other cells of the spill carry their cached values (readers that don't
                        // recalculate would otherwise see 0).
                        if let Value::Array(a) = &cell.value {
                            for rr in rect.r0..=rect.r1 {
                                for cc in rect.c0..=rect.c1 {
                                    if (rr, cc) == (r, c) {
                                        continue;
                                    }
                                    let v = a.get((rr - r) as usize, (cc - c) as usize);
                                    let col = cc as u16;
                                    match v {
                                        Value::Number(n) => {
                                            ws.write_number_with_format(rr, col, *n, &f)
                                                .map_err(xe)?;
                                        }
                                        Value::Text(t) => {
                                            ws.write_string_with_format(rr, col, &**t, &f)
                                                .map_err(xe)?;
                                        }
                                        Value::Bool(b) => {
                                            ws.write_boolean_with_format(rr, col, *b, &f)
                                                .map_err(xe)?;
                                        }
                                        _ => {}
                                    }
                                }
                            }
                        }
                    } else if formula.dynamic {
                        ws.write_dynamic_array_formula_with_format(r, col, r, col, fx, &f)
                            .map_err(xe)?;
                    } else {
                        ws.write_formula_with_format(r, col, fx, &f).map_err(xe)?;
                    }
                }
                CellInput::Value(v) => match v {
                    Value::Number(n) => {
                        ws.write_number_with_format(r, col, *n, &f).map_err(xe)?;
                    }
                    Value::Text(t) => {
                        ws.write_string_with_format(r, col, &**t, &f).map_err(xe)?;
                    }
                    Value::Bool(b) => {
                        ws.write_boolean_with_format(r, col, *b, &f).map_err(xe)?;
                    }
                    Value::Error(e) => {
                        ws.write_formula_with_format(
                            r,
                            col,
                            Formula::new(format!("={}", e.as_str())).set_result(e.as_str()),
                            &f,
                        )
                        .map_err(xe)?;
                    }
                    Value::Empty | Value::Array(_) => {
                        if cell.style != 0 {
                            ws.write_blank(r, col, &f).map_err(xe)?;
                        }
                    }
                },
            }
        }
        if s.frozen_rows > 0 || s.frozen_cols > 0 {
            ws.set_freeze_panes(s.frozen_rows, s.frozen_cols as u16)
                .map_err(xe)?;
        }
        for rule in &s.cond_formats {
            let rr = rule.rect;
            let style = rule.style_id.map(&mut fmt).unwrap_or_default();
            let vals: Vec<String> = rule.values.clone().unwrap_or_default();
            let num = |i: usize| vals.get(i).and_then(|v| v.parse::<f64>().ok());
            match rule.kind.as_str() {
                "cell" => {
                    let cf = match (rule.op.as_deref(), num(0), num(1)) {
                        (Some("gt"), Some(a), _) => Some(
                            ConditionalFormatCell::new()
                                .set_rule(ConditionalFormatCellRule::GreaterThan(a)),
                        ),
                        (Some("lt"), Some(a), _) => Some(
                            ConditionalFormatCell::new()
                                .set_rule(ConditionalFormatCellRule::LessThan(a)),
                        ),
                        (Some("eq"), Some(a), _) => Some(
                            ConditionalFormatCell::new()
                                .set_rule(ConditionalFormatCellRule::EqualTo(a)),
                        ),
                        (Some("between"), Some(a), Some(b)) => Some(
                            ConditionalFormatCell::new()
                                .set_rule(ConditionalFormatCellRule::Between(a, b)),
                        ),
                        _ => None,
                    };
                    if let (Some("text_contains"), Some(t)) = (rule.op.as_deref(), vals.first()) {
                        let cf = ConditionalFormatText::new()
                            .set_rule(ConditionalFormatTextRule::Contains(t.clone()))
                            .set_format(style);
                        ws.add_conditional_format(rr.r0, rr.c0 as u16, rr.r1, rr.c1 as u16, &cf)
                            .map_err(xe)?;
                    } else if let Some(cf) = cf {
                        ws.add_conditional_format(
                            rr.r0,
                            rr.c0 as u16,
                            rr.r1,
                            rr.c1 as u16,
                            &cf.set_format(style),
                        )
                        .map_err(xe)?;
                    }
                }
                "formula" => {
                    if let Some(src) = &rule.formula {
                        let src = src.strip_prefix('=').unwrap_or(src);
                        if let Ok(mut e) = crate::parser::parse(src, crate::parser::Dialect::Excel)
                        {
                            wb.bind(&mut e);
                            let text = format!("={}", print(&e, &pn, popts));
                            let cf = ConditionalFormatFormula::new()
                                .set_rule(text.as_str())
                                .set_format(style);
                            ws.add_conditional_format(
                                rr.r0,
                                rr.c0 as u16,
                                rr.r1,
                                rr.c1 as u16,
                                &cf,
                            )
                            .map_err(xe)?;
                        }
                    }
                }
                "data_bar" => {
                    let mut bar = ConditionalFormatDataBar::new();
                    if let Some(c) = rule
                        .colors
                        .as_ref()
                        .and_then(|c| c.first())
                        .and_then(|c| color(c))
                    {
                        bar = bar.set_fill_color(c);
                    }
                    ws.add_conditional_format(rr.r0, rr.c0 as u16, rr.r1, rr.c1 as u16, &bar)
                        .map_err(xe)?;
                }
                "color_scale" => {
                    let colors: Vec<Color> = rule
                        .colors
                        .iter()
                        .flatten()
                        .filter_map(|c| color(c))
                        .collect();
                    let (r0, c0, r1, c1) = (rr.r0, rr.c0 as u16, rr.r1, rr.c1 as u16);
                    match colors.as_slice() {
                        [low, high] => {
                            let cf = ConditionalFormat2ColorScale::new()
                                .set_minimum_color(*low)
                                .set_maximum_color(*high);
                            ws.add_conditional_format(r0, c0, r1, c1, &cf).map_err(xe)?;
                        }
                        [low, middle, high] => {
                            let cf = ConditionalFormat3ColorScale::new()
                                .set_minimum_color(*low)
                                .set_midpoint_color(*middle)
                                .set_maximum_color(*high);
                            ws.add_conditional_format(r0, c0, r1, c1, &cf).map_err(xe)?;
                        }
                        _ => {}
                    }
                }
                _ => {}
            }
        }
        let sheet_name = names.get(&s.id).cloned().unwrap_or_else(|| "Sheet".into());
        write_filter(wb, s, ws)?;
        write_charts(wb, s, &sheet_name, ws)?;
        write_lists(wb, s, ws, &pn, popts, &mut spare)?;
    }
    if !spare.columns.is_empty() {
        let ws = book.add_worksheet();
        ws.set_name(spare.name.as_str()).map_err(xe)?;
        ws.set_hidden(true);
        for (c, values) in spare.columns.iter().enumerate() {
            for (r, v) in values.iter().enumerate() {
                ws.write_string(r as u32, c as u16, v).map_err(xe)?;
            }
        }
    }
    for (name, reference) in wb.named_ranges() {
        let key = name.to_uppercase();
        let text = wb
            .names
            .get(&key)
            .map(|n| print(&n.expr, &pn, popts))
            .unwrap_or(reference);
        if book.define_name(name.clone(), &format!("={text}")).is_err() {
            continue;
        }
    }
    book.save_to_buffer().map_err(xe)
}
