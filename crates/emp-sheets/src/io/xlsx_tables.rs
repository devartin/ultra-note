//! Excel's tables. The app has none, but formulas read them by name (`=SUM(Sales[Amount])`,
//! `=[@Qty]*[@Price]`): such references become the cells they stand for, so the formula goes on calculating.

use super::read_entry;
use super::xlsx_objects::related_parts;
use super::xlsx_styles::{FilterListColumn, attr, local, parse_sheet};
use crate::address::{Rect, col_to_letters, parse_rect, quote_sheet_name};
use crate::limits::{MAX_COLS, MAX_FORMULA_LEN};
use quick_xml::Reader;
use quick_xml::events::Event;
use std::collections::HashMap;
use std::io::{Read, Seek};

/// Most tables read from one file.
const MAX_TABLES: usize = 2_000;

/// One table: where it is and what its columns are called.
#[derive(Clone, Debug)]
struct Table {
    /// Index of its sheet in the file.
    sheet: usize,
    rect: Rect,
    header: bool,
    totals: bool,
    /// Column name (upper case) → offset from the first column.
    cols: HashMap<String, u32>,
}

impl Table {
    /// First and last row of the table's rows, without its headings and totals.
    fn body(&self) -> (u32, u32) {
        (
            self.rect.r0 + u32::from(self.header),
            self.rect.r1.saturating_sub(u32::from(self.totals)),
        )
    }
}

/// The range of a filter and the values its columns show.
pub(crate) type TableFilter = (Rect, Vec<FilterListColumn>);

/// The tables of a file.
#[derive(Debug, Default)]
pub(crate) struct Tables {
    /// Sheet names as the workbook has them now, by index in the file.
    sheets: Vec<String>,
    list: Vec<Table>,
    /// Name (upper case) → index in `list`.
    by_name: HashMap<String, usize>,
    filters: HashMap<usize, TableFilter>,
}

/// What became of a formula.
#[derive(Debug, PartialEq)]
pub(crate) enum Rewritten {
    /// It names no table.
    Same,
    /// The same formula over plain cells.
    Text(String),
    /// It reads another file, or a table that is not there.
    Unreadable,
}

fn key(name: &str) -> String {
    name.to_uppercase()
}

/// `_x000a_` in a stored name is a line break in formulas.
fn decode(name: &str) -> String {
    name.replace("_x000a_", "\n")
        .replace("_x000A_", "\n")
        .replace("_x000d_", "\r")
        .replace("_x000D_", "\r")
}

fn parse_table(xml: &[u8], sheet: usize) -> Option<(Vec<String>, Table)> {
    let mut r = Reader::from_reader(xml);
    let mut buf = Vec::new();
    let mut names = Vec::new();
    let mut table: Option<Table> = None;
    loop {
        match r.read_event_into(&mut buf) {
            Ok(Event::Start(e)) | Ok(Event::Empty(e)) => match local(&e).as_slice() {
                b"table" if table.is_none() => {
                    let rect = parse_rect(&attr(&e, b"ref")?)?;
                    names = [attr(&e, b"displayName"), attr(&e, b"name")]
                        .into_iter()
                        .flatten()
                        .collect();
                    table = Some(Table {
                        sheet,
                        rect,
                        header: attr(&e, b"headerRowCount").as_deref() != Some("0"),
                        totals: attr(&e, b"totalsRowCount")
                            .is_some_and(|v| v.trim() != "0" && !v.trim().is_empty()),
                        cols: HashMap::new(),
                    });
                }
                b"tableColumn" => {
                    if let (Some(t), Some(name)) = (table.as_mut(), attr(&e, b"name"))
                        && t.cols.len() < MAX_COLS as usize
                    {
                        let at = t.cols.len() as u32;
                        t.cols.entry(key(&decode(&name))).or_insert(at);
                    }
                }
                _ => {}
            },
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }
    let t = table?;
    let (first, last) = t.body();
    (first <= last && !names.is_empty()).then_some((names, t))
}

/// Which rows of a table a reference asks for.
#[derive(Clone, Copy, Default)]
struct Rows {
    headers: bool,
    data: bool,
    totals: bool,
    this: bool,
}

impl Tables {
    /// Reads the tables of every sheet: `parts` holds each sheet's part, `sheets` its name in the workbook.
    pub(crate) fn read<R: Read + Seek>(
        z: &mut zip::ZipArchive<R>,
        parts: &[Option<String>],
        sheets: Vec<String>,
    ) -> Tables {
        let mut out = Tables {
            sheets,
            ..Tables::default()
        };
        for (i, part) in parts.iter().enumerate() {
            let Some(part) = part else { continue };
            for path in related_parts(z, part, "/tables/") {
                if out.list.len() >= MAX_TABLES {
                    return out;
                }
                let Some(xml) = read_entry(z, &path) else {
                    continue;
                };
                let Some((names, t)) = parse_table(&xml, i) else {
                    continue;
                };
                // A sheet has one filter: the first table's that offers one.
                if let Some(f) = parse_sheet(&xml, 0).autofilter {
                    out.filters.entry(i).or_insert(f);
                }
                for n in names {
                    out.by_name.entry(key(&n)).or_insert(out.list.len());
                }
                out.list.push(t);
            }
        }
        out
    }

    /// The filter that a table brings to its sheet.
    pub(crate) fn filter_of(&mut self, sheet: usize) -> Option<TableFilter> {
        self.filters.remove(&sheet)
    }

    /// Replaces the table references of a formula. `at` is its cell (sheet index, row, column); a named range has none.
    pub(crate) fn rewrite(&self, f: &str, at: Option<(usize, u32, u32)>) -> Rewritten {
        if self.list.is_empty() && !f.contains('[') {
            return Rewritten::Same;
        }
        let mut out = String::with_capacity(f.len() + 16);
        let mut changed = false;
        let mut rest = f;
        while let Some(c) = rest.chars().next() {
            if c == '"' || c == '\'' {
                // A text, or a quoted sheet name ("" and '' inside stand for the mark itself: two texts in a row).
                let end = rest[1..].find(c).map_or(rest.len(), |i| i + 2);
                let part = &rest[..end];
                // '[Book2.xlsx]Sheet 1'!A1
                if c == '\'' && part.contains('[') {
                    return Rewritten::Unreadable;
                }
                out.push_str(part);
                rest = &rest[end..];
                continue;
            }
            if c == '[' {
                // [@Qty] and [Amount] mean the table the formula stands in; [1]Sheet1!A1 is another file.
                let Some((inner, after)) = bracket(rest) else {
                    return Rewritten::Unreadable;
                };
                let here = at.and_then(|(s, r, c)| {
                    self.list.iter().find(|t| {
                        t.sheet == s
                            && (t.rect.r0..=t.rect.r1).contains(&r)
                            && (t.rect.c0..=t.rect.c1).contains(&c)
                    })
                });
                let external = after
                    .chars()
                    .next()
                    .is_some_and(|c| c.is_alphanumeric() || matches!(c, '_' | '!' | '\''));
                match here
                    .filter(|_| !external)
                    .and_then(|t| self.cells(t, inner, at))
                {
                    Some(text) => out.push_str(&text),
                    None => return Rewritten::Unreadable,
                }
                changed = true;
                rest = after;
            } else if c.is_alphabetic() || c == '_' || c == '\\' {
                let end = rest
                    .find(|c: char| !(c.is_alphanumeric() || matches!(c, '_' | '.' | '\\' | '?')))
                    .unwrap_or(rest.len());
                let (word, after) = rest.split_at(end);
                let table = self.by_name.get(&key(word)).map(|i| &self.list[*i]);
                if after.starts_with('[') {
                    let (Some(t), Some((inner, after))) = (table, bracket(after)) else {
                        return Rewritten::Unreadable;
                    };
                    let Some(text) = self.cells(t, inner, at) else {
                        return Rewritten::Unreadable;
                    };
                    out.push_str(&text);
                    changed = true;
                    rest = after;
                } else {
                    // The table's name alone stands for its rows; not when it is a function's, a sheet's or part of A1.
                    let own =
                        !after.starts_with(['(', '!', '$', ':']) && !out.ends_with(['!', '$', ':']);
                    match table.filter(|_| own).and_then(|t| self.cells(t, "", at)) {
                        Some(text) => {
                            out.push_str(&text);
                            changed = true;
                        }
                        None => out.push_str(word),
                    }
                    rest = after;
                }
            } else if c.is_ascii_digit() || c == '$' || c == '.' {
                // A number or a cell: taken whole, so that the E of 1E5 is not read as a name.
                let end = rest
                    .find(|c: char| !(c.is_ascii_alphanumeric() || matches!(c, '$' | '.')))
                    .unwrap_or(rest.len())
                    .max(1);
                out.push_str(&rest[..end]);
                rest = &rest[end..];
            } else {
                out.push(c);
                rest = &rest[c.len_utf8()..];
            }
            if out.len() > MAX_FORMULA_LEN * 4 {
                return Rewritten::Unreadable;
            }
        }
        if changed {
            Rewritten::Text(out)
        } else {
            Rewritten::Same
        }
    }

    /// The cells that `Table[inner]` stands for, as a formula writes them.
    fn cells(&self, t: &Table, inner: &str, at: Option<(usize, u32, u32)>) -> Option<String> {
        let mut rows = Rows::default();
        let mut cols: Option<(u32, u32)> = None;
        let col = |name: &str| t.cols.get(&key(&unescape(name))).copied();
        let mut inner = inner.trim();
        if let Some(r) = inner.strip_prefix('@') {
            rows.this = true;
            inner = r.trim_start();
        }
        if inner.starts_with('[') {
            // [[#Headers],[Qty]:[Price]]
            let mut rest = inner;
            let mut open = false;
            loop {
                let (part, after) = if rest.starts_with('[') {
                    bracket(rest)?
                } else {
                    // Some writers leave out the brackets of a last, plain name: [[#This Row],Qty].
                    rest.split_at(rest.find([',', ':', '[']).unwrap_or(rest.len()))
                };
                if let Some(item) = part.trim().strip_prefix('#') {
                    rows.add(item)?;
                } else {
                    let i = col(part)?;
                    cols = match (cols, open) {
                        (Some((a, _)), true) => Some((a.min(i), a.max(i))),
                        (None, false) => Some((i, i)),
                        _ => return None,
                    };
                }
                let after = after.trim_start();
                open = after.starts_with(':');
                match after.strip_prefix([',', ':']) {
                    Some(r) => rest = r.trim_start(),
                    None if after.is_empty() => break,
                    None => return None,
                }
            }
        } else if let Some(item) = inner.strip_prefix('#') {
            rows.add(item)?;
        } else if !inner.is_empty() {
            let i = col(inner)?;
            cols = Some((i, i));
        }
        let (first, last) = t.body();
        let c0 = t.rect.c0 + cols.map_or(0, |c| c.0);
        let c1 = cols.map_or(t.rect.c1, |c| t.rect.c0 + c.1);
        if c1 > t.rect.c1 {
            return None;
        }
        let (a, b) = (col_to_letters(c0), col_to_letters(c1));
        let prefix = if at.is_some_and(|(s, _, _)| s == t.sheet) {
            String::new()
        } else {
            format!("{}!", quote_sheet_name(self.sheets.get(t.sheet)?))
        };
        if rows.this {
            // The row of the formula itself: it moves with the formula, the column does not.
            let (_, r, _) = at?;
            if r < first || r > last || rows.headers || rows.data || rows.totals {
                return None;
            }
            let r = r + 1;
            return Some(if c0 == c1 {
                format!("{prefix}${a}{r}")
            } else {
                format!("{prefix}${a}{r}:${b}{r}")
            });
        }
        if !(rows.headers || rows.totals) {
            rows.data = true;
        }
        if rows.headers && !t.header
            || rows.totals && !t.totals
            || rows.headers && rows.totals && !rows.data
        {
            return None;
        }
        let r0 = if rows.headers {
            t.rect.r0
        } else if rows.data {
            first
        } else {
            t.rect.r1
        } + 1;
        let r1 = if rows.totals {
            t.rect.r1
        } else if rows.data {
            last
        } else {
            t.rect.r0
        } + 1;
        Some(if c0 == c1 && r0 == r1 {
            format!("{prefix}${a}${r0}")
        } else {
            format!("{prefix}${a}${r0}:${b}${r1}")
        })
    }
}

impl Rows {
    /// `#Headers`, `#Data`, `#Totals`, `#All`, `#This Row` (without the `#`).
    fn add(&mut self, item: &str) -> Option<()> {
        match key(item.trim()).as_str() {
            "HEADERS" => self.headers = true,
            "DATA" => self.data = true,
            "TOTALS" => self.totals = true,
            "ALL" => {
                self.headers = true;
                self.data = true;
                self.totals = true;
            }
            "THIS ROW" => self.this = true,
            _ => return None,
        }
        Some(())
    }
}

/// Splits `[inner]after`, minding brackets inside and `'` before a bracket that belongs to a name.
fn bracket(s: &str) -> Option<(&str, &str)> {
    let mut depth = 0usize;
    let mut chars = s.char_indices();
    while let Some((i, c)) = chars.next() {
        match c {
            '\'' => {
                chars.next();
            }
            '[' => depth += 1,
            ']' => {
                depth = depth.checked_sub(1)?;
                if depth == 0 {
                    return Some((&s[1..i], &s[i + 1..]));
                }
            }
            _ if depth == 0 => return None,
            _ => {}
        }
    }
    None
}

/// `'#`, `'[`, `''` in a column name stand for the mark itself.
fn unescape(name: &str) -> String {
    let mut out = String::with_capacity(name.len());
    let mut chars = name.chars();
    while let Some(c) = chars.next() {
        match c {
            '\'' => out.extend(chars.next()),
            c => out.push(c),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tables() -> Tables {
        let xml = br##"<table name="Table1" displayName="Sales" ref="B2:E6" totalsRowCount="1">
          <autoFilter ref="B2:E5"/><tableColumns count="4"><tableColumn id="1" name="Item"/><tableColumn id="2" name="Qty"/>
          <tableColumn id="3" name="Unit Price"/><tableColumn id="4" name="Total [#]"/></tableColumns></table>"##;
        let (names, t) = parse_table(xml, 0).expect("table");
        let mut out = Tables {
            sheets: vec!["Data".into(), "My sheet".into()],
            ..Tables::default()
        };
        for n in names {
            out.by_name.insert(key(&n), 0);
        }
        out.list.push(t);
        out
    }

    fn on(f: &str, at: Option<(usize, u32, u32)>) -> String {
        match tables().rewrite(f, at) {
            Rewritten::Same => "same".into(),
            Rewritten::Unreadable => "unreadable".into(),
            Rewritten::Text(t) => t,
        }
    }

    #[test]
    fn references_become_cells() {
        let far = Some((1, 0, 0));
        let row = Some((0, 3, 4));
        for (f, at, want) in [
            ("SUM(Sales[Qty])", far, "SUM(Data!$C$3:$C$5)"),
            ("SUM(sales[qty])", Some((0, 9, 9)), "SUM($C$3:$C$5)"),
            ("SUM(Table1[Qty])", Some((0, 9, 9)), "SUM($C$3:$C$5)"),
            ("ROWS(Sales)", far, "ROWS(Data!$B$3:$E$5)"),
            ("ROWS(Sales[])", far, "ROWS(Data!$B$3:$E$5)"),
            (
                "Sales[[#This Row],[Qty]]*Sales[[#This Row],[Unit Price]]",
                row,
                "$C4*$D4",
            ),
            ("Sales[@Qty]*Sales[@[Unit Price]]", row, "$C4*$D4"),
            ("[@Qty]*2", row, "$C4*2"),
            ("[[#This Row],Qty]*2", row, "$C4*2"),
            ("SUM(Sales[@[Qty]:[Unit Price]])", row, "SUM($C4:$D4)"),
            ("SUM(Sales[[Qty]:[Unit Price]])", far, "SUM(Data!$C$3:$D$5)"),
            ("Sales[[#Totals],[Qty]]", far, "Data!$C$6"),
            ("Sales[[#Headers],[Qty]]", far, "Data!$C$2"),
            ("COUNTA(Sales[#All])", far, "COUNTA(Data!$B$2:$E$6)"),
            (
                "COUNTA(Sales[[#Headers],[#Data],[Qty]])",
                far,
                "COUNTA(Data!$C$2:$C$5)",
            ),
            ("SUM(Sales[Total '['#']])", far, "SUM(Data!$E$3:$E$5)"),
            ("SUM(Sales[Qty])", None, "SUM(Data!$C$3:$C$5)"),
            // Words that only look like the table.
            ("\"Sales[Qty]\"&Sales!A1&SALES(1)", far, "same"),
            ("1E5+$A$1", far, "same"),
            ("'My ''x'' sheet'!A1", far, "same"),
        ] {
            assert_eq!(on(f, at), want, "{f}");
        }
    }

    #[test]
    fn what_cannot_be_read_says_so() {
        let far = Some((1, 0, 0));
        for f in [
            "[1]Sheet1!A1",
            "'[Book 2.xlsx]Sheet1'!$A$1",
            "SUM(Other[Qty])",
            "SUM(Sales[Color])",
            "SUM(Sales[@Qty])",
            "SUM(Sales[Qty)",
            "[@Qty]",
            "Sales[[Qty],[Item]]",
            "Sales[[Qty]:]",
            "Sales[[#Nope],[Qty]]",
            "[",
            "Sales['",
        ] {
            assert_eq!(on(f, far), "unreadable", "{f}");
        }
    }
}
