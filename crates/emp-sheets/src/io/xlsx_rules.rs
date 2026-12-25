//! Color rules (Excel's conditional formatting) of an xlsx file, and a count of what a sheet holds that the app has no
//! place for, so that the import can say so.

use super::xlsx_styles::{argb, attr, local, read_font_part};
use crate::address::{Rect, format_a1, format_rect, parse_rect};
use crate::parser::{Dialect, parse};
use crate::printer::print_excel;
use crate::workbook::Workbook;
use crate::workbook::lists::ListSpec;
use crate::workbook::sheet::CondFormatRule;
use crate::workbook::style::{CellStyle, FontStyle};
use quick_xml::Reader;
use quick_xml::events::Event;

/// Most rules read from one sheet.
const MAX_RULES: usize = 1_000;
/// Most links read from one sheet.
const MAX_LINKS: usize = 100_000;
/// Most ranges read for one rule.
const MAX_RECTS: usize = 200;

/// One `<cfRule>`.
#[derive(Clone, Debug, Default)]
struct RuleXml {
    rects: Vec<Rect>,
    kind: String,
    op: String,
    text: Option<String>,
    formulas: Vec<String>,
    dxf: Option<usize>,
    colors: Vec<String>,
    priority: i64,
    rank: Option<u32>,
    percent: bool,
    bottom: bool,
    below: bool,
}

/// What a sheet's part holds after its cells.
#[derive(Debug, Default)]
pub(crate) struct SheetRules {
    rules: Vec<RuleXml>,
    /// Dropdown lists.
    pub lists: Vec<ListXml>,
    /// Other limits on what a cell takes (numbers between, dates after, …).
    pub validations: usize,
    /// Links on cells.
    pub links: Vec<LinkXml>,
}

/// One `<dataValidation type="list">`.
#[derive(Clone, Debug, Default)]
pub(crate) struct ListXml {
    sqref: String,
    formula: String,
    strict: bool,
}

/// One `<hyperlink>`.
#[derive(Clone, Debug, Default)]
pub(crate) struct LinkXml {
    /// Cells it is on.
    pub rect: Option<Rect>,
    /// Relationship that holds the address.
    pub rel: Option<String>,
    /// A place in this workbook.
    pub location: Option<String>,
}

impl ListXml {
    /// The lists as the app has them (`None` when the choices come from something else than words or cells).
    pub(crate) fn specs(&self) -> Option<Vec<ListSpec>> {
        let f = self.formula.trim();
        let (values, range) = match f.strip_prefix('"').and_then(|t| t.strip_suffix('"')) {
            Some(t) => {
                let all: Vec<String> = t
                    .replace("\"\"", "\"")
                    .split(',')
                    .map(|v| v.trim().to_owned())
                    .filter(|v| !v.is_empty())
                    .collect();
                (Some(all), None)
            }
            None => (None, Some(f.to_owned())),
        };
        let rects: Vec<Rect> = self
            .sqref
            .split_whitespace()
            .filter_map(parse_rect)
            .take(MAX_RECTS)
            .collect();
        (!rects.is_empty() && !f.is_empty()).then(|| {
            rects
                .into_iter()
                .map(|rect| ListSpec {
                    rect,
                    values: values.clone(),
                    range: range.clone(),
                    strict: self.strict,
                })
                .collect()
        })
    }
}

/// The looks of color rules (`<dxfs>` of `xl/styles.xml`).
pub(crate) fn parse_dxfs(xml: &[u8]) -> Vec<CellStyle> {
    let mut out: Vec<CellStyle> = Vec::new();
    let Some(at) = find(xml, b"<dxfs") else {
        return out;
    };
    let mut r = Reader::from_reader(&xml[at..]);
    let mut buf = Vec::new();
    let mut cur: Option<CellStyle> = None;
    let mut in_font = false;
    loop {
        match r.read_event_into(&mut buf) {
            Ok(ref ev @ (Event::Start(ref e) | Event::Empty(ref e))) => {
                let empty = matches!(ev, Event::Empty(_));
                match local(e).as_slice() {
                    b"dxf" if empty => out.push(CellStyle::default()),
                    b"dxf" => cur = Some(CellStyle::default()),
                    b"font" => in_font = !empty,
                    // A rule's fill is its background color (a cell's own is the foreground of a solid pattern).
                    b"bgColor" => {
                        if let (Some(st), Some(c)) =
                            (cur.as_mut(), attr(e, b"rgb").and_then(|c| argb(&c)))
                        {
                            st.fill = Some(c);
                        }
                    }
                    b"fgColor" => {
                        if let (Some(st), Some(c)) =
                            (cur.as_mut(), attr(e, b"rgb").and_then(|c| argb(&c)))
                        {
                            st.fill.get_or_insert(c);
                        }
                    }
                    b"numFmt" => {
                        if let Some(st) = cur.as_mut() {
                            st.num_fmt = attr(e, b"formatCode").filter(|f| f != "General");
                        }
                    }
                    name if in_font => {
                        if let Some(st) = cur.as_mut() {
                            let f = st.font.get_or_insert_with(FontStyle::default);
                            read_font_part(f, name, e);
                        }
                    }
                    _ => {}
                }
            }
            Ok(Event::End(e)) => match e.local_name().as_ref().as_bytes() {
                b"dxf" => out.push(cur.take().unwrap_or_default()),
                b"font" => in_font = false,
                b"dxfs" => break,
                _ => {}
            },
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
        if out.len() > 10_000 {
            break;
        }
    }
    out
}

fn find(hay: &[u8], needle: &[u8]) -> Option<usize> {
    hay.windows(needle.len()).position(|w| w == needle)
}

/// Reads what follows the cells of a worksheet part (the cells themselves are not read again).
pub(crate) fn parse_rules(xml: &[u8]) -> SheetRules {
    let mut out = SheetRules::default();
    let from = xml
        .windows(10)
        .rposition(|w| w == b"sheetData>")
        .map_or(0, |i| i + 10);
    let mut r = Reader::from_reader(&xml[from..]);
    r.config_mut().check_end_names = false;
    let mut buf = Vec::new();
    let mut rects: Vec<Rect> = Vec::new();
    let mut cur: Option<RuleXml> = None;
    let mut in_formula = false;
    // The list being read, and which of its texts (`true`: its choices, `false`: its cells).
    let mut list: Option<ListXml> = None;
    let mut part: Option<bool> = None;
    loop {
        match r.read_event_into(&mut buf) {
            Ok(ref ev @ (Event::Start(ref e) | Event::Empty(ref e))) => {
                let empty = matches!(ev, Event::Empty(_));
                match local(e).as_slice() {
                    b"conditionalFormatting" => {
                        rects = attr(e, b"sqref")
                            .unwrap_or_default()
                            .split_whitespace()
                            .filter_map(parse_rect)
                            .take(MAX_RECTS)
                            .collect();
                    }
                    // (Newer versions repeat a data bar in an extension, without a range of its own.)
                    b"cfRule" if !rects.is_empty() => {
                        let on = |k: &[u8]| matches!(attr(e, k).as_deref(), Some("1" | "true"));
                        let rule = RuleXml {
                            rects: rects.clone(),
                            kind: attr(e, b"type").unwrap_or_default(),
                            op: attr(e, b"operator").unwrap_or_default(),
                            text: attr(e, b"text"),
                            dxf: attr(e, b"dxfId").and_then(|v| v.parse().ok()),
                            priority: attr(e, b"priority")
                                .and_then(|v| v.parse().ok())
                                .unwrap_or(i64::MAX),
                            rank: attr(e, b"rank").and_then(|v| v.parse().ok()),
                            percent: on(b"percent"),
                            bottom: on(b"bottom"),
                            below: matches!(
                                attr(e, b"aboveAverage").as_deref(),
                                Some("0" | "false")
                            ),
                            ..RuleXml::default()
                        };
                        if empty {
                            out.push(rule);
                        } else {
                            cur = Some(rule);
                        }
                    }
                    b"formula" if cur.is_some() && !empty => {
                        in_formula = true;
                        if let Some(c) = cur.as_mut() {
                            c.formulas.push(String::new());
                        }
                    }
                    b"color" => {
                        if let (Some(c), Some(rgb)) =
                            (cur.as_mut(), attr(e, b"rgb").and_then(|c| argb(&c)))
                            && c.colors.len() < 3
                        {
                            c.colors.push(rgb);
                        }
                    }
                    b"dataValidation" => {
                        let on = |k: &[u8]| matches!(attr(e, k).as_deref(), Some("1" | "true"));
                        match attr(e, b"type").as_deref() {
                            Some("list") if !empty => {
                                list = Some(ListXml {
                                    sqref: attr(e, b"sqref").unwrap_or_default(),
                                    formula: String::new(),
                                    strict: on(b"showErrorMessage")
                                        && !matches!(
                                            attr(e, b"errorStyle").as_deref(),
                                            Some("warning" | "information")
                                        ),
                                });
                            }
                            // (Only a message beside the cell, no limit.)
                            None | Some("none") => {}
                            _ => out.validations += 1,
                        }
                    }
                    b"formula1" if list.is_some() => part = Some(true),
                    // Lists that read another sheet name their cells in an element.
                    b"sqref" if list.is_some() => part = Some(false),
                    b"hyperlink" if out.links.len() < MAX_LINKS => out.links.push(LinkXml {
                        rect: attr(e, b"ref").and_then(|r| parse_rect(&r)),
                        rel: attr(e, b"id"),
                        location: attr(e, b"location"),
                    }),
                    _ => {}
                }
            }
            Ok(Event::Text(t)) if part.is_some() => {
                if let Some(l) = list.as_mut() {
                    let into = if part == Some(true) {
                        &mut l.formula
                    } else {
                        &mut l.sqref
                    };
                    into.push_str(&t.xml10_content());
                }
            }
            Ok(Event::GeneralRef(g)) if part == Some(true) => {
                let name = g.xml10_content();
                let text = quick_xml::escape::unescape(&format!("&{name};"))
                    .map(std::borrow::Cow::into_owned)
                    .unwrap_or_default();
                if let Some(l) = list.as_mut() {
                    l.formula.push_str(&text);
                }
            }
            Ok(Event::Text(t)) if in_formula => {
                if let Some(f) = cur.as_mut().and_then(|c| c.formulas.last_mut()) {
                    f.push_str(&t.xml10_content());
                }
            }
            Ok(Event::GeneralRef(g)) if in_formula => {
                let name = g.xml10_content();
                let text = quick_xml::escape::unescape(&format!("&{name};"))
                    .map(std::borrow::Cow::into_owned)
                    .unwrap_or_default();
                if let Some(f) = cur.as_mut().and_then(|c| c.formulas.last_mut()) {
                    f.push_str(&text);
                }
            }
            Ok(Event::End(e)) => match e.local_name().as_ref().as_bytes() {
                b"formula" => in_formula = false,
                b"formula1" | b"sqref" => part = None,
                b"dataValidation" => {
                    if let Some(l) = list.take() {
                        out.lists.push(l);
                    }
                }
                b"cfRule" => {
                    if let Some(c) = cur.take() {
                        out.push(c);
                    }
                }
                b"conditionalFormatting" => rects.clear(),
                _ => {}
            },
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }
    out
}

/// A number or a plain text that a rule compares with.
fn literal(f: &str) -> Option<String> {
    let f = f.trim();
    if f.parse::<f64>().is_ok_and(f64::is_finite) {
        return Some(f.to_owned());
    }
    let t = f.strip_prefix('"')?.strip_suffix('"')?;
    // A text that reads as a number would be compared as one.
    (!t.replace("\"\"", "").contains('"') && t.trim().parse::<f64>().is_err() && !t.is_empty())
        .then(|| t.replace("\"\"", "\""))
}

/// What a rule checks.
enum Check {
    Cell(&'static str, Vec<String>),
    Formula(String),
    Bar,
    Scale,
}

impl RuleXml {
    fn check(&self) -> Option<Check> {
        let first = self.rects.first()?;
        let at = format_a1(
            self.rects.iter().map(|r| r.r0).min()?,
            self.rects.iter().map(|r| r.c0).min()?,
        );
        let all = {
            let a = format_rect(&Rect::new(first.r0, first.c0, first.r0, first.c0));
            let fixed = |s: &str| {
                let split = s.find(|c: char| c.is_ascii_digit()).unwrap_or(s.len());
                format!("${}${}", &s[..split], &s[split..])
            };
            format!("{}:{}", fixed(&a), fixed(&format_a1(first.r1, first.c1)))
        };
        let f = |i: usize| {
            self.formulas
                .get(i)
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
        };
        let filled = |test: String| Check::Formula(format!("=AND(NOT(ISBLANK({at})),{test})"));
        Some(match self.kind.as_str() {
            "cellIs" => {
                let a = f(0)?;
                let plain = match self.op.as_str() {
                    "greaterThan" => Some("gt"),
                    "lessThan" => Some("lt"),
                    "equal" => Some("eq"),
                    "between" => Some("between"),
                    _ => None,
                };
                let values: Option<Vec<String>> = if self.op == "between" {
                    literal(a)
                        .zip(f(1).and_then(literal))
                        .map(|(a, b)| vec![a, b])
                } else {
                    literal(a).map(|a| vec![a])
                };
                if let (Some(op), Some(values)) = (plain, values) {
                    return Some(Check::Cell(op, values));
                }
                match self.op.as_str() {
                    "greaterThan" => filled(format!("{at}>({a})")),
                    "lessThan" => filled(format!("{at}<({a})")),
                    "greaterThanOrEqual" => filled(format!("{at}>=({a})")),
                    "lessThanOrEqual" => filled(format!("{at}<=({a})")),
                    "equal" => filled(format!("{at}=({a})")),
                    "notEqual" => filled(format!("{at}<>({a})")),
                    "between" => filled(format!("{at}>=({a}),{at}<=({})", f(1)?)),
                    "notBetween" => filled(format!("OR({at}<({a}),{at}>({}))", f(1)?)),
                    _ => return None,
                }
            }
            "containsText" => match &self.text {
                Some(t) if !t.is_empty() => Check::Cell("text_contains", vec![t.clone()]),
                _ => Check::Formula(format!("={}", f(0)?)),
            },
            // These carry the formula that says the same.
            "expression" | "beginsWith" | "endsWith" | "notContainsText" | "containsBlanks"
            | "notContainsBlanks" | "containsErrors" | "notContainsErrors" | "timePeriod" => {
                Check::Formula(format!("={}", f(0)?))
            }
            "duplicateValues" if self.rects.len() == 1 => filled(format!("COUNTIF({all},{at})>1")),
            "uniqueValues" if self.rects.len() == 1 => filled(format!("COUNTIF({all},{at})=1")),
            "aboveAverage" if self.rects.len() == 1 => {
                let op = if self.below { "<" } else { ">" };
                Check::Formula(format!("=AND(ISNUMBER({at}),{at}{op}AVERAGE({all}))"))
            }
            "top10" if self.rects.len() == 1 && !self.percent => {
                let n = self.rank.unwrap_or(10);
                let (op, by) = if self.bottom {
                    ("<=", "SMALL")
                } else {
                    (">=", "LARGE")
                };
                Check::Formula(format!(
                    "=AND(ISNUMBER({at}),{at}{op}{by}({all},MIN({n},COUNT({all}))))"
                ))
            }
            "dataBar" => Check::Bar,
            "colorScale" if self.colors.len() >= 2 => Check::Scale,
            _ => return None,
        })
    }
}

impl SheetRules {
    fn push(&mut self, r: RuleXml) {
        if self.rules.len() < MAX_RULES {
            self.rules.push(r);
        }
    }

    /// The rules as the app has them, first one first, and how many it cannot show.
    pub(crate) fn into_rules(
        mut self,
        wb: &mut Workbook,
        looks: &[CellStyle],
    ) -> (Vec<CondFormatRule>, usize) {
        self.rules.sort_by_key(|r| r.priority);
        let mut out: Vec<CondFormatRule> = Vec::new();
        let mut lost = 0;
        for x in &self.rules {
            let look = x
                .dxf
                .and_then(|i| looks.get(i))
                .filter(|s| **s != CellStyle::default());
            let rules = match x.check() {
                Some(Check::Bar) => x.plain("data_bar"),
                Some(Check::Scale) => x.plain("color_scale"),
                Some(Check::Cell(op, values)) if look.is_some() => x
                    .plain("cell")
                    .into_iter()
                    .map(|r| CondFormatRule {
                        op: Some(op.to_owned()),
                        values: Some(values.clone()),
                        colors: None,
                        ..r
                    })
                    .collect(),
                Some(Check::Formula(f)) if look.is_some() => x.with_formula(wb, &f),
                _ => Vec::new(),
            };
            if rules.is_empty() || out.len() + rules.len() > MAX_RULES {
                lost += 1;
                continue;
            }
            let style_id = look.map(|s| wb.styles.intern(s.clone()));
            out.extend(rules.into_iter().map(|r| {
                CondFormatRule {
                    style_id: matches!(r.kind.as_str(), "cell" | "formula")
                        .then_some(style_id)
                        .flatten(),
                    ..r
                }
            }));
        }
        (out, lost)
    }
}

impl RuleXml {
    /// One rule for each range.
    fn plain(&self, kind: &str) -> Vec<CondFormatRule> {
        self.rects
            .iter()
            .map(|rect| CondFormatRule {
                id: None,
                rect: *rect,
                kind: kind.to_owned(),
                op: None,
                values: None,
                formula: None,
                style_id: None,
                colors: (!self.colors.is_empty()).then(|| self.colors.clone()),
            })
            .collect()
    }

    /// A formula is written for the top-left cell of all ranges together: each range gets it as its own first cell
    /// would read it.
    fn with_formula(&self, wb: &Workbook, f: &str) -> Vec<CondFormatRule> {
        let src = f.strip_prefix('=').unwrap_or(f);
        if src.contains('[') || src.contains('|') {
            return Vec::new();
        }
        let Ok(mut base) = parse(src, Dialect::Excel) else {
            return Vec::new();
        };
        if base
            .functions()
            .iter()
            .any(|n| !crate::functions::is_supported(n))
        {
            return Vec::new();
        }
        wb.bind(&mut base);
        let r0 = self.rects.iter().map(|r| r.r0).min().unwrap_or(0);
        let c0 = self.rects.iter().map(|r| r.c0).min().unwrap_or(0);
        self.plain("formula")
            .into_iter()
            .map(|r| {
                let mut e = base.clone();
                e.translate(
                    i64::from(r.rect.r0) - i64::from(r0),
                    i64::from(r.rect.c0) - i64::from(c0),
                );
                CondFormatRule {
                    formula: Some(format!("={}", print_excel(&e, wb))),
                    colors: None,
                    ..r
                }
            })
            .collect()
    }
}

/// "1 dropdown list, 2 notes and 3 links": what a sheet had that did not come along (empty when nothing).
pub(crate) fn left_out(parts: &[(usize, &str, &str)]) -> String {
    let words: Vec<String> = parts
        .iter()
        .filter(|(n, _, _)| *n > 0)
        .map(|(n, one, many)| format!("{n} {}", if *n == 1 { one } else { many }))
        .collect();
    match words.as_slice() {
        [] => String::new(),
        [one] => one.clone(),
        [rest @ .., last] => format!("{} and {last}", rest.join(", ")),
    }
}
