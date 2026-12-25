//! Charts and filters of an xlsx file (the parts calamine does not read): a sheet's `<autoFilter>` becomes its
//! filter, and the charts of its drawing become charts reading the same cells (when every series reads cells of
//! that sheet; others are left out with a warning).
//!
//! Every part is read through [`read_entry`] (size-capped) and parsed with `quick-xml`, which never resolves DTDs
//! or custom entities.

use super::read_entry;
use super::xlsx_styles::{attr, local};
use crate::address::Rect;
use crate::address::{SheetId, format_rect};
use crate::limits::{MAX_COLS, MAX_ROWS};
use crate::workbook::objects::{
    AutoFilter, ChartKind, FilterColumn, LegendPos, MAX_CHARTS, SeriesIn, SheetChart,
    SheetChartSpec, parse_chart_range,
};
use crate::workbook::{SheetError, Workbook};
use quick_xml::Reader;
use quick_xml::events::Event;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{Read, Seek};

/// Resolves a relationship target against the folder of the part that names it (`xl/worksheets/sheet1.xml` +
/// `../drawings/drawing1.xml` → `xl/drawings/drawing1.xml`).
pub(crate) fn resolve_target(part: &str, target: &str) -> String {
    if let Some(abs) = target.strip_prefix('/') {
        return abs.to_string();
    }
    let mut dirs: Vec<&str> = part.split('/').collect();
    dirs.pop();
    for seg in target.split('/') {
        match seg {
            ".." => {
                dirs.pop();
            }
            "." | "" => {}
            s => dirs.push(s),
        }
    }
    dirs.join("/")
}

/// `xl/worksheets/sheet1.xml` → `xl/worksheets/_rels/sheet1.xml.rels`.
fn rels_path(part: &str) -> String {
    match part.rfind('/') {
        Some(i) => format!("{}/_rels/{}.rels", &part[..i], &part[i + 1..]),
        None => format!("_rels/{part}.rels"),
    }
}

/// Relationship id → resolved part path.
fn parse_rels(part: &str, xml: &[u8]) -> HashMap<String, String> {
    let mut out = HashMap::new();
    let mut r = Reader::from_reader(xml);
    let mut buf = Vec::new();
    loop {
        match r.read_event_into(&mut buf) {
            Ok(Event::Start(e)) | Ok(Event::Empty(e)) if local(&e) == b"Relationship" => {
                if let (Some(id), Some(t)) = (attr(&e, b"Id"), attr(&e, b"Target"))
                    && attr(&e, b"TargetMode").as_deref() != Some("External")
                {
                    out.insert(id, resolve_target(part, &t));
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }
    out
}

/// The parts a sheet names whose path contains `kind`, in a fixed order.
pub(crate) fn related_parts<R: Read + Seek>(
    z: &mut zip::ZipArchive<R>,
    part: &str,
    kind: &str,
) -> Vec<String> {
    let Some(xml) = read_entry(z, &rels_path(part)) else {
        return Vec::new();
    };
    let mut out: Vec<String> = parse_rels(part, &xml)
        .into_values()
        .filter(|p| p.contains(kind))
        .collect();
    out.sort();
    out
}

/// The web addresses a sheet part links to, by relationship id.
pub(crate) fn link_addresses<R: Read + Seek>(
    z: &mut zip::ZipArchive<R>,
    part: &str,
) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    let Some(xml) = read_entry(z, &rels_path(part)) else {
        return out;
    };
    let mut r = Reader::from_reader(xml.as_slice());
    let mut buf = Vec::new();
    loop {
        match r.read_event_into(&mut buf) {
            Ok(Event::Start(e) | Event::Empty(e)) if local(&e) == b"Relationship" => {
                if attr(&e, b"Type").is_some_and(|t| t.ends_with("/hyperlink"))
                    && let (Some(id), Some(to)) = (attr(&e, b"Id"), attr(&e, b"Target"))
                {
                    out.insert(id, to);
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }
    out
}

/// Charts placed in a drawing: `(anchor cells, chart relationship id)`.
pub(crate) fn parse_drawing(xml: &[u8]) -> Vec<(Rect, String)> {
    #[derive(Default)]
    struct Anchor {
        from: (u32, u32, i64, i64),
        to: Option<(u32, u32, i64, i64)>,
        ext: Option<(i64, i64)>,
        chart: Option<String>,
    }
    let mut out = Vec::new();
    let mut r = Reader::from_reader(xml);
    let mut buf = Vec::new();
    let mut cur: Option<Anchor> = None;
    // Inside `from` (false) or `to` (true), and which coordinate is being read.
    let mut corner: Option<bool> = None;
    let mut field: Option<Vec<u8>> = None;
    let mut pos = (0u32, 0u32, 0i64, 0i64);
    loop {
        match r.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => match local(&e).as_slice() {
                b"twoCellAnchor" | b"oneCellAnchor" => cur = Some(Anchor::default()),
                b"from" => {
                    corner = Some(false);
                    pos = (0, 0, 0, 0);
                }
                b"to" => {
                    corner = Some(true);
                    pos = (0, 0, 0, 0);
                }
                f @ (b"col" | b"row" | b"colOff" | b"rowOff") if corner.is_some() => {
                    field = Some(f.to_vec());
                }
                _ => {}
            },
            Ok(Event::Empty(e)) => match local(&e).as_slice() {
                b"ext" => {
                    if let Some(a) = cur.as_mut()
                        && let (Some(cx), Some(cy)) = (attr(&e, b"cx"), attr(&e, b"cy"))
                        && let (Ok(cx), Ok(cy)) = (cx.parse::<i64>(), cy.parse::<i64>())
                    {
                        a.ext = Some((cx, cy));
                    }
                }
                b"chart" => {
                    if let Some(a) = cur.as_mut() {
                        a.chart = attr(&e, b"r:id");
                    }
                }
                _ => {}
            },
            Ok(Event::Text(t)) => {
                if let Some(f) = field.as_deref() {
                    let text = t.xml10_content();
                    let v = text.trim().parse::<i64>().unwrap_or(0).max(0);
                    match f {
                        b"col" => pos.1 = v.min(i64::from(MAX_COLS - 1)) as u32,
                        b"row" => pos.0 = v.min(i64::from(MAX_ROWS - 1)) as u32,
                        b"colOff" => pos.3 = v,
                        b"rowOff" => pos.2 = v,
                        _ => {}
                    }
                }
            }
            Ok(Event::End(e)) => match e.local_name().as_ref().as_bytes() {
                b"col" | b"row" | b"colOff" | b"rowOff" => field = None,
                b"from" => {
                    if let Some(a) = cur.as_mut() {
                        a.from = pos;
                    }
                    corner = None;
                }
                b"to" => {
                    if let Some(a) = cur.as_mut() {
                        a.to = Some(pos);
                    }
                    corner = None;
                }
                b"twoCellAnchor" | b"oneCellAnchor" => {
                    if let Some(a) = cur.take()
                        && let Some(id) = a.chart
                        && out.len() < MAX_CHARTS
                    {
                        let (r0, c0, _, _) = a.from;
                        let (r1, c1) = match (a.to, a.ext) {
                            // A corner at the very top-left of a cell ends in the cell before it.
                            (Some((r, c, ro, co)), _) => (
                                if ro == 0 && r > r0 { r - 1 } else { r },
                                if co == 0 && c > c0 { c - 1 } else { c },
                            ),
                            // One-cell anchors give a size in EMU (9525 per pixel), in Excel's default cells.
                            (None, Some((cx, cy))) => (
                                r0.saturating_add((cy / 9525 / 20).clamp(1, 200) as u32 - 1),
                                c0.saturating_add((cx / 9525 / 64).clamp(1, 100) as u32 - 1),
                            ),
                            (None, None) => (r0 + 14, c0 + 5),
                        };
                        out.push((
                            Rect::new(r0, c0, r1.min(MAX_ROWS - 1), c1.min(MAX_COLS - 1)),
                            id,
                        ));
                    }
                }
                _ => {}
            },
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }
    out
}

/// What a chart part says.
#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct ChartXml {
    /// Chart type (`None` for types the app does not draw).
    pub kind: Option<ChartKind>,
    /// Stacked or percent-stacked grouping.
    pub stacked: bool,
    /// Title text.
    pub title: Option<String>,
    /// Legend position; `None` = no legend.
    pub legend: Option<LegendPos>,
    /// Series references: name, categories (x values), values (y values).
    pub series: Vec<[Option<String>; 3]>,
}

/// Parses a chart part (`xl/charts/chart1.xml`).
pub(crate) fn parse_chart(xml: &[u8]) -> ChartXml {
    let mut out = ChartXml::default();
    let mut r = Reader::from_reader(xml);
    let mut buf = Vec::new();
    let mut stack: Vec<Vec<u8>> = Vec::new();
    let mut title = String::new();
    let mut ser: Option<[Option<String>; 3]> = None;
    let mut plot_seen = false;
    loop {
        let ev = r.read_event_into(&mut buf);
        let is_empty = matches!(ev, Ok(Event::Empty(_)));
        match ev {
            Ok(Event::Start(e)) | Ok(Event::Empty(e)) => {
                let name = local(&e);
                let in_plot_type = !plot_seen || out.kind.is_some();
                match name.as_slice() {
                    t @ (b"barChart" | b"bar3DChart" | b"lineChart" | b"line3DChart"
                    | b"stockChart" | b"areaChart" | b"area3DChart" | b"pieChart"
                    | b"pie3DChart" | b"doughnutChart" | b"ofPieChart" | b"scatterChart"
                    | b"bubbleChart" | b"radarChart" | b"surfaceChart" | b"surface3DChart") => {
                        // Combination charts: the first type wins.
                        if !plot_seen {
                            plot_seen = true;
                            out.kind =
                                match t {
                                    b"barChart" | b"bar3DChart" => Some(ChartKind::Bar),
                                    b"lineChart" | b"line3DChart" | b"stockChart"
                                    | b"radarChart" => Some(ChartKind::Line),
                                    b"areaChart" | b"area3DChart" => Some(ChartKind::Area),
                                    b"pieChart" | b"pie3DChart" | b"doughnutChart"
                                    | b"ofPieChart" => Some(ChartKind::Pie),
                                    b"scatterChart" | b"bubbleChart" => Some(ChartKind::Scatter),
                                    _ => None,
                                };
                        }
                    }
                    b"grouping"
                        if in_plot_type && stack.last().is_some_and(|p| p.ends_with(b"Chart")) =>
                    {
                        out.stacked = matches!(
                            attr(&e, b"val").as_deref(),
                            Some("stacked") | Some("percentStacked")
                        );
                    }
                    b"ser" if out.series.len() < 64 => ser = Some([None, None, None]),
                    b"legend" => out.legend = Some(LegendPos::Bottom),
                    b"legendPos" if stack.last().is_some_and(|p| p == b"legend") => {
                        out.legend = Some(match attr(&e, b"val").as_deref() {
                            Some("r") | Some("tr") => LegendPos::Right,
                            _ => LegendPos::Bottom,
                        });
                    }
                    _ => {}
                }
                if !is_empty {
                    stack.push(name);
                }
            }
            Ok(ref ev @ (Event::Text(_) | Event::GeneralRef(_))) => {
                let text: String = match ev {
                    Event::Text(t) => t.xml10_content().into_owned(),
                    Event::GeneralRef(g) => match g.resolve_char_ref() {
                        Ok(Some(ch)) => ch.to_string(),
                        _ => quick_xml::escape::resolve_predefined_entity(&g.xml10_content())
                            .unwrap_or_default()
                            .to_string(),
                    },
                    _ => String::new(),
                };
                let top = stack.last().map(Vec::as_slice);
                // Rich-text title of the chart (not of an axis or a series).
                if top == Some(b"t".as_slice())
                    && stack.iter().any(|s| s == b"title")
                    && !stack
                        .iter()
                        .any(|s| s == b"valAx" || s == b"catAx" || s == b"dateAx" || s == b"serAx")
                    && title.chars().count() < 200
                {
                    title.push_str(&text);
                }
                if top == Some(b"f".as_slice())
                    && let Some(s) = ser.as_mut()
                {
                    let slot = stack.iter().rev().find_map(|p| match p.as_slice() {
                        b"tx" => Some(0),
                        b"cat" | b"xVal" => Some(1),
                        b"val" | b"yVal" => Some(2),
                        _ => None,
                    });
                    if let Some(i) = slot {
                        // A reference may arrive in pieces (`'Q&amp;A'!$A$1`).
                        s[i].get_or_insert_with(String::new).push_str(&text);
                    }
                }
            }
            Ok(Event::End(e)) => {
                if e.local_name().as_ref() == "ser"
                    && let Some(s) = ser.take()
                {
                    out.series.push(s);
                }
                stack.pop();
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }
    let title = title.trim();
    out.title = (!title.is_empty()).then(|| title.chars().take(200).collect());
    out
}

/// A chart of `sheet_name` reading what the chart part reads, or why it can't be kept.
pub(crate) fn chart_spec(x: &ChartXml, sheet_name: &str) -> Result<SheetChartSpec, &'static str> {
    let kind = x.kind.ok_or("its chart type isn’t supported")?;
    let mut union: Option<Rect> = None;
    let mut first_val: Option<Rect> = None;
    let mut any_name = false;
    let mut any_cat = false;
    for s in &x.series {
        for (i, f) in s.iter().enumerate() {
            let Some(f) = f else { continue };
            // Literal or multi-area references can't be kept.
            let rect =
                parse_chart_range(f.trim_start_matches('(').trim_end_matches(')'), sheet_name)
                    .map_err(|_| "it reads cells on another sheet or a list of values")?;
            union = Some(union.map_or(rect, |u| u.union(&rect)));
            match i {
                0 => any_name = true,
                1 => any_cat = true,
                _ => {
                    if first_val.is_none() {
                        first_val = Some(rect);
                    }
                }
            }
        }
    }
    let (Some(rect), Some(val)) = (union, first_val) else {
        return Err("it has no data");
    };
    let series_in = if val.c0 == val.c1 {
        SeriesIn::Cols
    } else {
        SeriesIn::Rows
    };
    Ok(SheetChartSpec {
        kind,
        range: format_rect(&rect),
        title: x.title.clone(),
        series_in: Some(series_in),
        headers: Some(any_name),
        labels: Some(any_cat),
        legend: Some(x.legend.unwrap_or(LegendPos::None)),
        stacked: x.stacked && matches!(kind, ChartKind::Bar | ChartKind::Area),
    })
}

/// Reads the charts of a sheet part. Charts that can't be kept add a warning.
pub(crate) fn read_charts<R: Read + Seek>(
    z: &mut zip::ZipArchive<R>,
    sheet_part: &str,
    drawing_rid: &str,
    sheet_name: &str,
    warnings: &mut Vec<String>,
) -> Vec<SheetChart> {
    let Some(rels) = read_entry(z, &rels_path(sheet_part)).map(|x| parse_rels(sheet_part, &x))
    else {
        return Vec::new();
    };
    let Some(drawing) = rels.get(drawing_rid).cloned() else {
        return Vec::new();
    };
    let Some(anchors) = read_entry(z, &drawing).map(|x| parse_drawing(&x)) else {
        return Vec::new();
    };
    let drels = read_entry(z, &rels_path(&drawing))
        .map(|x| parse_rels(&drawing, &x))
        .unwrap_or_default();
    let mut out = Vec::new();
    let mut ids = HashSet::new();
    for (anchor, rid) in anchors {
        let Some(part) = drels.get(&rid) else {
            continue;
        };
        let Some(xml) = read_entry(z, part) else {
            continue;
        };
        let x = parse_chart(&xml);
        match chart_spec(&x, sheet_name) {
            Ok(spec) => {
                let mut n = out.len() + 1;
                while !ids.insert(format!("x{n}")) {
                    n += 1;
                }
                out.push(SheetChart {
                    id: format!("x{n}"),
                    spec,
                    anchor,
                });
            }
            Err(why) => warnings.push(format!("{sheet_name}: a chart was left out because {why}.")),
        }
    }
    out
}

/// Turns an `<autoFilter>` into the sheet's filter: the values each column shows become the values it hides.
pub(crate) fn apply_filter(
    wb: &mut Workbook,
    sid: SheetId,
    rect: Rect,
    cols: &[(u32, Vec<String>, bool)],
    sheet_name: &str,
    warnings: &mut Vec<String>,
) -> Result<(), SheetError> {
    wb.set_filter_raw(
        sid,
        Some(AutoFilter {
            rect,
            cols: Vec::new(),
        }),
    );
    let mut out = Vec::new();
    let mut custom = false;
    for (col, shown, blanks) in cols {
        if *col < rect.c0 || *col > rect.c1 {
            continue;
        }
        if shown.is_empty() && !blanks {
            custom = true;
            continue;
        }
        let Ok((values, _)) = wb.column_values(sid, *col, false) else {
            continue;
        };
        let shown: HashSet<&str> = shown.iter().map(String::as_str).collect();
        let hidden: Vec<String> = values
            .into_iter()
            .filter(|v| {
                if v.text.is_empty() {
                    !blanks
                } else {
                    !shown.contains(v.text.as_str())
                }
            })
            .map(|v| v.text)
            .collect();
        if !hidden.is_empty() {
            out.push(FilterColumn { col: *col, hidden });
        }
    }
    if custom {
        warnings.push(format!(
            "{sheet_name}: filter conditions other than lists of values were left out."
        ));
    }
    wb.set_filter_raw(sid, Some(AutoFilter { rect, cols: out }));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn targets_resolve() {
        assert_eq!(
            resolve_target("xl/worksheets/sheet1.xml", "../drawings/drawing1.xml"),
            "xl/drawings/drawing1.xml"
        );
        assert_eq!(
            resolve_target("xl/drawings/drawing1.xml", "/xl/charts/chart1.xml"),
            "xl/charts/chart1.xml"
        );
        assert_eq!(
            rels_path("xl/worksheets/sheet1.xml"),
            "xl/worksheets/_rels/sheet1.xml.rels"
        );
    }

    #[test]
    fn drawing_anchors() {
        let xml = br#"<xdr:wsDr xmlns:xdr="x" xmlns:r="r"><xdr:twoCellAnchor><xdr:from><xdr:col>4</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>1</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>10</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>16</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame><a:graphic><a:graphicData><c:chart r:id="rId1"/></a:graphicData></a:graphic></xdr:graphicFrame></xdr:twoCellAnchor></xdr:wsDr>"#;
        assert_eq!(
            parse_drawing(xml),
            vec![(Rect::new(1, 4, 15, 9), "rId1".to_string())]
        );
    }

    #[test]
    fn chart_part() {
        let xml = br#"<c:chartSpace xmlns:c="c" xmlns:a="a"><c:chart><c:title><c:tx><c:rich><a:p><a:r><a:t>Sales</a:t></a:r></a:p></c:rich></c:tx></c:title><c:plotArea><c:barChart><c:barDir val="col"/><c:grouping val="stacked"/><c:ser><c:tx><c:strRef><c:f>Data!$B$1</c:f></c:strRef></c:tx><c:cat><c:strRef><c:f>Data!$A$2:$A$4</c:f></c:strRef></c:cat><c:val><c:numRef><c:f>Data!$B$2:$B$4</c:f></c:numRef></c:val></c:ser><c:ser><c:tx><c:strRef><c:f>Data!$C$1</c:f></c:strRef></c:tx><c:val><c:numRef><c:f>Data!$C$2:$C$4</c:f></c:numRef></c:val></c:ser></c:barChart><c:valAx><c:title><c:tx><c:rich><a:p><a:r><a:t>Euros</a:t></a:r></a:p></c:rich></c:tx></c:title></c:valAx></c:plotArea><c:legend><c:legendPos val="r"/></c:legend></c:chart></c:chartSpace>"#;
        let x = parse_chart(xml);
        assert_eq!(x.kind, Some(ChartKind::Bar));
        assert!(x.stacked);
        assert_eq!(x.title.as_deref(), Some("Sales"));
        assert_eq!(x.legend, Some(LegendPos::Right));
        assert_eq!(x.series.len(), 2);
        let spec = chart_spec(&x, "Data").expect("kept");
        assert_eq!(spec.range, "A1:C4");
        assert_eq!(spec.series_in, Some(SeriesIn::Cols));
        assert_eq!((spec.headers, spec.labels), (Some(true), Some(true)));
        assert!(chart_spec(&x, "Other").is_err());
    }
}
