//! xlsx import (calamine for values and formulas, `xlsx_styles` for formats and layout).

use super::xlsx_objects::{apply_filter, link_addresses, read_charts, related_parts};
use super::xlsx_rules::{LinkXml, SheetRules, left_out, parse_dxfs, parse_rules};
use super::xlsx_styles::{parse_sheet, parse_styles, parse_workbook};
use super::xlsx_tables::{Rewritten, Tables};
use super::{
    ImportOptions, MAX_SHARED_FORMULA_BYTES, damaged_file, error_kind, prescan_zip, read_entry,
    shared_formulas_too_large,
};
use crate::address::{CellKey, Rect, sanitize_sheet_name};
use crate::functions::is_supported;
use crate::host::Host;
use crate::limits::{MAX_COLS, MAX_ROWS};
use crate::value::{ErrorKind, Value};
use crate::workbook::lists::MAX_LISTS;
use crate::workbook::sheet::{Cell, CellInput};
use crate::workbook::{DefinedName, SheetError, Workbook, is_valid_name};
use calamine::{
    Data, DataType, Reader, Xlsx, XlsxError, XlsxFormulaMetadata, expand_shared_formula,
};
use std::collections::{BTreeMap, BTreeSet};
use std::io::Cursor;
use std::sync::Arc;

/// Result of an import.
#[derive(Debug)]
pub struct ImportResult {
    /// The workbook.
    pub workbook: Workbook,
    /// Human-readable warnings (unsupported functions, dropped macros, …).
    pub warnings: Vec<String>,
}

fn data_value(d: &Data) -> Value {
    match d {
        Data::Int(i) => Value::number(*i as f64),
        Data::Float(f) => Value::number(*f),
        Data::String(s) => Value::text(s),
        Data::Bool(b) => Value::Bool(*b),
        Data::DateTime(dt) => Value::number(dt.as_f64()),
        Data::DateTimeIso(s) => crate::datetime::parse_datetime_text(s, false)
            .map(Value::Number)
            .unwrap_or_else(|| Value::text(s)),
        Data::DurationIso(s) => Value::text(s),
        Data::Error(e) => Value::Error(error_kind(e)),
        Data::Empty => Value::Empty,
    }
}

/// Whether calamine refused a row or cell because it lies outside Excel's grid.
fn is_outside_grid(e: &XlsxError) -> bool {
    matches!(
        e,
        XlsxError::ColumnNumberOverflow | XlsxError::RowNumberOverflow
    )
}

/// Import an xlsx file from memory. Runs inside `catch_unwind`.
pub fn import_xlsx(
    bytes: &[u8],
    host: Arc<dyn Host>,
    opts: &ImportOptions,
) -> Result<ImportResult, SheetError> {
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        import_inner(bytes, host, opts)
    }))
    .unwrap_or_else(|_| Err(damaged_file()))
}

fn import_inner(
    bytes: &[u8],
    host: Arc<dyn Host>,
    opts: &ImportOptions,
) -> Result<ImportResult, SheetError> {
    prescan_zip(Cursor::new(bytes))?;
    let mut warnings = Vec::new();
    let mut z =
        zip::ZipArchive::new(Cursor::new(bytes)).map_err(|e| SheetError::Io(e.to_string()))?;
    let wb_xml = read_entry(&mut z, "xl/workbook.xml")
        .ok_or_else(|| SheetError::Io("missing xl/workbook.xml".into()))?;
    let rels = read_entry(&mut z, "xl/_rels/workbook.xml.rels").unwrap_or_default();
    let info = parse_workbook(&wb_xml, &rels);
    let (xfs, looks) = read_entry(&mut z, "xl/styles.xml")
        .map(|x| (parse_styles(&x), parse_dxfs(&x)))
        .unwrap_or_default();
    if z.by_name("xl/vbaProject.bin").is_ok() {
        warnings.push("Macros were removed; Ultranote never runs macros.".to_string());
    }
    let mut xl: Xlsx<_> = Xlsx::new(Cursor::new(bytes))
        .map_err(|e| SheetError::Io(format!("could not read xlsx: {e}")))?;
    let mut wb = Workbook::empty(host);
    wb.calc.date1904 = info.date1904;
    let style_ids: Vec<u32> = xfs.into_iter().map(|s| wb.styles.intern(s)).collect();

    // Create sheets first so cross-sheet references bind.
    let metas: Vec<(String, bool)> = xl
        .sheets_metadata()
        .iter()
        .filter(|s| s.typ == calamine::SheetType::WorkSheet)
        .map(|s| (s.name.clone(), s.visible != calamine::SheetVisible::Visible))
        .collect();
    if metas.is_empty() {
        return Err(SheetError::Io("the workbook has no worksheets".into()));
    }
    let mut ids = Vec::new();
    for (name, hidden) in &metas {
        let clean = sanitize_sheet_name(name);
        let unique = if wb.sheet_by_name(&clean).is_some() {
            wb.unique_sheet_name(&clean)
        } else {
            clean
        };
        if &unique != name {
            warnings.push(format!("Sheet \"{name}\" was renamed to \"{unique}\"."));
        }
        let id = wb.push_sheet(&unique);
        if let Some(s) = wb.sheet_mut(id) {
            s.hidden = *hidden;
        }
        ids.push(id);
    }
    let part_of = |name: &String| {
        info.sheets
            .iter()
            .find(|(n, _, _)| n == name)
            .map(|(_, path, _)| path.clone())
    };
    let parts: Vec<Option<String>> = metas.iter().map(|(n, _)| part_of(n)).collect();
    let sheet_names = wb.sheets.iter().map(|s| s.name.clone()).collect();
    let mut tables = Tables::read(&mut z, &parts, sheet_names);
    // Names before formulas (so precedents include them).
    for (name, reference) in xl.defined_names().to_vec() {
        if name.starts_with("_xlnm.") || !is_valid_name(&name) {
            continue;
        }
        let plain = match tables.rewrite(&reference, None) {
            Rewritten::Text(t) => t,
            _ => reference.clone(),
        };
        match wb.name_expr(&plain) {
            Ok(e) => {
                wb.names.insert(
                    name.to_uppercase(),
                    DefinedName {
                        name: name.clone(),
                        expr: Arc::new(e),
                    },
                );
            }
            Err(_) => warnings.push(format!(
                "The name {name} ({reference}) could not be imported."
            )),
        }
    }

    let mut total_cells = 0usize;
    let mut total_styled = 0usize;
    let mut shared_bytes = 0usize;
    let mut unsupported: BTreeSet<String> = BTreeSet::new();
    // Per sheet: id, name in the file, part path, autofilter, drawing relationship (read once values are known).
    type Objects = (
        crate::address::SheetId,
        String,
        Option<String>,
        Option<(Rect, Vec<(u32, Vec<String>, bool)>)>,
        Option<String>,
    );
    let mut objects: Vec<Objects> = Vec::new();
    // Color rules read names and other sheets: they are made once all of those are there.
    let mut rules: Vec<(crate::address::SheetId, String, SheetRules)> = Vec::new();
    let mut notes: Vec<(crate::address::SheetId, usize)> = Vec::new();
    let mut addresses: Vec<BTreeMap<String, String>> = Vec::new();
    for (idx, (orig_name, _)) in metas.iter().enumerate() {
        opts.check_cancel()?;
        let sid = ids[idx];
        // Cells are streamed one by one. calamine's `worksheet_range`/`worksheet_formula` build a
        // dense rows × columns grid of the used area, so two cells at A1 and XFD1048576 would
        // allocate ~17 billion entries and abort the process (an xlsx bomb).
        let mut cells: Vec<(u32, u32, Cell)> = Vec::new();
        let mut outside = false;
        {
            let mut reader = xl
                .worksheet_cells_reader(orig_name)
                .map_err(|e| SheetError::Io(format!("{orig_name}: {e}")))?;
            loop {
                let cell = match reader.next_cell() {
                    Ok(Some(cell)) => cell,
                    Ok(None) => break,
                    // The reader goes on after the row or cell it refused.
                    Err(e) if is_outside_grid(&e) => {
                        outside = true;
                        continue;
                    }
                    Err(e) => return Err(SheetError::Io(format!("{orig_name}: {e}"))),
                };
                if cell.get_value().is_empty() {
                    continue;
                }
                let (row, col) = cell.get_position();
                if row >= MAX_ROWS || col >= MAX_COLS {
                    outside = true;
                    continue;
                }
                total_cells += 1;
                if total_cells > opts.max_cells {
                    return Err(SheetError::TooLarge(format!(
                        "the file has more than {} cells",
                        opts.max_cells
                    )));
                }
                if total_cells.is_multiple_of(65_536) {
                    opts.check_cancel()?;
                }
                let value = Data::from(cell.get_value().clone());
                cells.push((row, col, Cell::literal(data_value(&value), 0)));
            }
        }
        let mut by_pos: std::collections::HashMap<(u32, u32), usize> = cells
            .iter()
            .enumerate()
            .map(|(i, (r, c, _))| ((*r, *c), i))
            .collect();
        let mut formulas: Vec<(u32, u32, String)> = Vec::new();
        if let Ok(mut reader) = xl.worksheet_cells_reader(orig_name) {
            // Shared formulas by index: the text and the cell it is written for.
            let mut shared: std::collections::HashMap<usize, (String, (u32, u32))> =
                std::collections::HashMap::new();
            // A malformed formula stream keeps the values read above (as calamine's own
            // `worksheet_formula(..).ok()` did). The metadata reader is used because `next_formula` repeats an array
            // formula in every cell of its range: only the first cell holds it, the others hold its results
            // (see `adopt_spill_children`).
            loop {
                let cell = match reader.next_cell_with_formula_metadata() {
                    Ok(Some(cell)) => cell,
                    Err(e) if is_outside_grid(&e) => continue,
                    Ok(None) | Err(_) => break,
                };
                let (row, col) = cell.pos;
                let text = match cell.formula {
                    Some(XlsxFormulaMetadata::Normal { formula }) => formula,
                    Some(XlsxFormulaMetadata::Shared {
                        shared_index,
                        range,
                        formula,
                    }) => {
                        let start = range.map_or(cell.pos, |r| r.start);
                        shared.insert(shared_index, (formula.clone(), start));
                        formula
                    }
                    Some(XlsxFormulaMetadata::SharedDerived { shared_index }) => {
                        let Some(Ok(text)) = shared
                            .get(&shared_index)
                            .map(|(f, start)| expand_shared_formula(f, *start, cell.pos))
                        else {
                            continue;
                        };
                        shared_bytes = shared_bytes.saturating_add(text.len());
                        if shared_bytes > MAX_SHARED_FORMULA_BYTES {
                            return Err(shared_formulas_too_large());
                        }
                        text
                    }
                    _ => continue,
                };
                if text.trim().is_empty() || row >= MAX_ROWS || col >= MAX_COLS {
                    continue;
                }
                if formulas.len() >= opts.max_cells {
                    return Err(SheetError::TooLarge(format!(
                        "the file has more than {} cells",
                        opts.max_cells
                    )));
                }
                formulas.push((row, col, text));
            }
        }
        if outside {
            warnings.push(format!(
                "{orig_name}: cells outside the 1,048,576 × 16,384 grid were dropped."
            ));
        }
        {
            for (row, col, f) in formulas {
                let f = f.as_str();
                let cached = by_pos
                    .get(&(row, col))
                    .map(|i| cells[*i].2.value.clone())
                    .unwrap_or(Value::Empty);
                let at = crate::address::format_a1(row, col);
                let plain = tables.rewrite(f, Some((idx, row, col)));
                let cell = if f.contains('|') {
                    warnings.push(format!(
                        "{orig_name}!{at}: DDE formula imported as text: ={f}"
                    ));
                    Cell::literal(Value::text(format!("={f}")), 0)
                } else if plain == Rewritten::Unreadable {
                    // Another file's cells: the last value it had is all there is.
                    warnings.push(format!(
                        "{orig_name}!{at}: reads another file or a table that is missing, so it keeps its last value and no longer updates: ={f}"
                    ));
                    Cell::literal(
                        match cached {
                            Value::Empty => Value::Error(ErrorKind::Ref),
                            v => v,
                        },
                        0,
                    )
                } else {
                    let f = match &plain {
                        Rewritten::Text(t) => t.as_str(),
                        _ => f,
                    };
                    match wb.compile(f) {
                        Ok(formula) => {
                            for name in formula.expr.functions() {
                                if !is_supported(&name) {
                                    unsupported.insert(name);
                                }
                            }
                            Cell {
                                input: CellInput::Formula(Arc::new(formula)),
                                value: cached,
                                style: 0,
                            }
                        }
                        Err(e) => {
                            warnings.push(format!(
                                "{orig_name}!{at}: formula kept as its cached value ({e}): ={f}"
                            ));
                            Cell::literal(cached, 0)
                        }
                    }
                };
                match by_pos.get(&(row, col)) {
                    Some(i) => cells[*i].2 = cell,
                    None => {
                        by_pos.insert((row, col), cells.len());
                        cells.push((row, col, cell));
                    }
                }
            }
        }
        // Layout and styles from the sheet XML.
        let part = parts[idx].clone();
        let mut extras = part
            .as_deref()
            .and_then(|path| read_entry(&mut z, path))
            .map(|xml| {
                rules.push((sid, orig_name.clone(), parse_rules(&xml)));
                parse_sheet(&xml, opts.max_cells.saturating_sub(total_styled))
            })
            .unwrap_or_default();
        addresses.push(
            part.as_deref()
                .map(|p| link_addresses(&mut z, p))
                .unwrap_or_default(),
        );
        if let Some(path) = part.as_deref() {
            for p in related_parts(&mut z, path, "comments") {
                let xml = read_entry(&mut z, &p).unwrap_or_default();
                notes.push((sid, count_notes(&xml)));
            }
        }
        // A table's own filter keys, when the sheet has none.
        if extras.autofilter.is_none() {
            extras.autofilter = tables.filter_of(idx);
        }
        let filter_rect = extras.autofilter.as_ref().map(|(rect, _)| *rect);
        objects.push((
            sid,
            orig_name.clone(),
            part,
            extras.autofilter.take(),
            extras.drawing.take(),
        ));
        // Styled empty cells become cells too: bound them across the whole workbook.
        total_styled += extras.cell_styles.len();
        let Some(sheet) = wb.sheet_mut(sid) else {
            continue;
        };
        for (r, c, cell) in cells {
            sheet.put(r, c, cell);
        }
        for (r, c, xf) in extras.cell_styles {
            let st = style_ids.get(xf as usize).copied().unwrap_or(0);
            if st == 0 {
                continue;
            }
            match sheet.cell_mut(r, c) {
                Some(cell) => cell.style = st,
                None => sheet.put(
                    r,
                    c,
                    Cell {
                        input: CellInput::Value(Value::Empty),
                        value: Value::Empty,
                        style: st,
                    },
                ),
            }
        }
        sheet.col_widths = extras.col_widths.into_iter().collect();
        sheet.row_heights = extras.row_heights.into_iter().collect();
        // Rows hidden by hand stay hidden (height 0); the ones a filter hides come back with the filter.
        let filtered = |r: u32| filter_rect.is_some_and(|rect| r > rect.r0 && r <= rect.r1);
        for r in extras.hidden_rows.into_iter().filter(|r| !filtered(*r)) {
            sheet.row_heights.insert(r, 0.0);
        }
        sheet.frozen_rows = extras.frozen.0;
        sheet.frozen_cols = extras.frozen.1;
        sheet.merges = extras.merges;
        sheet.color = extras.tab_color;
    }
    if !unsupported.is_empty() {
        warnings.push(format!(
            "Unsupported functions show #NAME? (the original formulas are kept): {}",
            unsupported.into_iter().collect::<Vec<_>>().join(", ")
        ));
    }
    if wb.sheets.iter().all(|s| s.hidden)
        && let Some(s) = wb.sheets.first_mut()
    {
        s.hidden = false;
    }
    for (sid, name, found) in rules {
        let mut validations = found.validations;
        for l in &found.lists {
            let made: Option<Vec<_>> = l.specs().and_then(|specs| {
                specs
                    .iter()
                    .map(|spec| wb.list_from_spec(sid, spec).ok())
                    .collect()
            });
            match (made, wb.sheet_mut(sid)) {
                (Some(made), Some(s)) if s.lists.len() + made.len() <= MAX_LISTS => {
                    s.lists.extend(made);
                }
                _ => validations += 1,
            }
        }
        let known = ids
            .iter()
            .position(|i| *i == sid)
            .and_then(|i| addresses.get(i));
        let links = found
            .links
            .iter()
            .filter(|l| !keep_link(&mut wb, sid, l, known))
            .count();
        let (list, lost) = found.into_rules(&mut wb, &looks);
        if !list.is_empty() {
            wb.set_cond_formats(sid, list)?;
        }
        let notes = notes
            .iter()
            .filter(|(s, _)| *s == sid)
            .map(|(_, n)| n)
            .sum();
        let gone = left_out(&[
            (
                validations,
                "rule for what may be typed",
                "rules for what may be typed",
            ),
            (notes, "note", "notes"),
            (links, "link (its text stays)", "links (their text stays)"),
            (lost, "color rule", "color rules"),
        ]);
        if !gone.is_empty() {
            warnings.push(format!("{name}: left out {gone}."));
        }
    }
    // Importing is not something to undo.
    wb.undo = crate::workbook::ops::UndoStack::default();
    // Recalculate (cached values from the file are only a fallback for formulas we can't read).
    wb.rebuild_deps();
    let _ = wb.recalc_all();
    adopt_spill_children(&mut wb);
    // Filters and charts read the recalculated values (a filter keeps the values it hides).
    for (sid, name, part, filter, drawing) in objects {
        if let Some((rect, cols)) = filter {
            apply_filter(&mut wb, sid, rect, &cols, &name, &mut warnings)?;
        }
        if let (Some(part), Some(rid)) = (part, drawing) {
            let charts = read_charts(&mut z, &part, &rid, &name, &mut warnings);
            if let Some(s) = wb.sheet_mut(sid) {
                s.charts = charts;
            }
        }
    }
    cap_warnings(&mut warnings);
    Ok(ImportResult {
        workbook: wb,
        warnings,
    })
}

/// Turns a link on a cell into `=HYPERLINK("address","text")`, which shows the same text and is a link again in Excel.
/// `false` when it can not be kept: a link to a place in the file, or one on a cell with a formula.
fn keep_link(
    wb: &mut Workbook,
    sid: crate::address::SheetId,
    link: &LinkXml,
    addresses: Option<&BTreeMap<String, String>>,
) -> bool {
    let Some(rect) = link.rect.filter(|r| r.r0 == r.r1 && r.c0 == r.c1) else {
        return false;
    };
    let Some(url) = link
        .rel
        .as_ref()
        .and_then(|id| addresses.and_then(|a| a.get(id)))
        .filter(|_| link.location.is_none())
    else {
        return false;
    };
    let low = url.to_ascii_lowercase();
    if url.chars().count() > 255
        || !["http://", "https://", "mailto:"]
            .iter()
            .any(|p| low.starts_with(p))
    {
        return false;
    }
    let text = match wb.sheet(sid).and_then(|s| s.cell(rect.r0, rect.c0)) {
        Some(Cell {
            input: CellInput::Value(Value::Text(t)),
            ..
        }) if t.chars().count() <= 255 => t.to_string(),
        _ => return false,
    };
    let quoted = |s: &str| s.replace('"', "\"\"");
    let src = format!("HYPERLINK(\"{}\",\"{}\")", quoted(url), quoted(&text));
    let Ok(f) = wb.compile(&src) else {
        return false;
    };
    let Some(cell) = wb.sheet_mut(sid).and_then(|s| s.cell_mut(rect.r0, rect.c0)) else {
        return false;
    };
    cell.input = CellInput::Formula(Arc::new(f));
    true
}

/// Notes in a comments part (each `<comment ref=…>`; newer threads come with an old-style copy of themselves).
fn count_notes(xml: &[u8]) -> usize {
    xml.windows(9).filter(|w| *w == b"<comment ").count()
}

/// Most warnings an import returns; a hostile file could otherwise produce one per cell.
pub(crate) const MAX_WARNINGS: usize = 200;

/// Keep the first [`MAX_WARNINGS`] warnings and summarise the rest.
pub(crate) fn cap_warnings(warnings: &mut Vec<String>) {
    if warnings.len() > MAX_WARNINGS {
        let more = warnings.len() - MAX_WARNINGS;
        warnings.truncate(MAX_WARNINGS);
        warnings.push(format!("… and {more} more warning(s)."));
    }
}

/// Excel stores spilled values as plain cells; when a dynamic-array anchor is blocked only by such
/// literal cells, drop them and let the anchor spill.
fn adopt_spill_children(wb: &mut Workbook) {
    // A list that reads another list (a summary's figures) spills only once that one does.
    for _ in 0..8 {
        if !adopt_once(wb) {
            break;
        }
    }
}

fn adopt_once(wb: &mut Workbook) -> bool {
    let mut anchors: Vec<(u16, u32, u32, Rect)> = Vec::new();
    for s in &wb.sheets {
        for (&(r, c), rect) in &s.blocked {
            let mut only_literals = true;
            s.for_each_cell(rect, |rr, cc, cell| {
                if (rr, cc) != (r, c) && cell.input.is_formula() {
                    only_literals = false;
                }
            });
            if only_literals {
                anchors.push((s.id, r, c, *rect));
            }
        }
    }
    if anchors.is_empty() {
        return false;
    }
    let mut formulas = Vec::new();
    for (sid, r, c, rect) in anchors {
        if let Some(s) = wb.sheet_mut(sid) {
            for rr in rect.r0..=rect.r1 {
                for cc in rect.c0..=rect.c1 {
                    if (rr, cc) == (r, c) {
                        continue;
                    }
                    if let Some(cell) = s.cell(rr, cc) {
                        let style = cell.style;
                        s.take(rr, cc);
                        if style != 0 {
                            s.put(
                                rr,
                                cc,
                                Cell {
                                    input: CellInput::Value(Value::Empty),
                                    value: Value::Empty,
                                    style,
                                },
                            );
                        }
                    }
                }
            }
        }
        formulas.push(CellKey::new(sid, r, c));
    }
    let _ = wb.guarded_recalc(
        crate::workbook::recalc::Seeds {
            formulas,
            ..Default::default()
        },
        None,
    );
    true
}
