//! What a person means when they type: percentages in percent cells, codes that must keep their zeros, the format a
//! formula takes from the cells it reads, and totals that take in the row added above them.

use super::ops::{CellData, Op};
use super::sheet::{Cell, CellInput, Sheet};
use super::{Workbook, implicit_format};
use crate::address::{Rect, SheetId};
use crate::ast::{BinaryOp, CellRef, Expr, RefTarget, Reference, SheetRef, UnaryOp};
use crate::datetime::DateRules;
use crate::value::{Value, number_to_text, parse_number_text, round_sig15};
use chrono::Datelike;
use std::borrow::Cow;
use std::sync::Arc;

/// Deepest nesting of names and brackets followed for a format.
const MAX_DEPTH: usize = 16;

/// Characters of a number format outside quotes, escapes and `[…]`.
pub(super) fn bare(code: &str, f: impl Fn(char) -> bool) -> bool {
    let mut chars = code.chars();
    while let Some(c) = chars.next() {
        match c {
            '"' => {
                for q in chars.by_ref() {
                    if q == '"' {
                        break;
                    }
                }
            }
            '[' => {
                for q in chars.by_ref() {
                    if q == ']' {
                        break;
                    }
                }
            }
            '\\' | '_' | '*' => {
                chars.next();
            }
            c if f(c) => return true,
            _ => {}
        }
    }
    false
}

/// Does this format show numbers as percentages?
pub(crate) fn is_percent_format(code: &str) -> bool {
    bare(code, |c| c == '%')
}

fn is_money_format(code: &str) -> bool {
    code.contains(['$', '€', '£', '¥', '₹', '₩', '₽', '₺', '₪', '฿', '₫'])
}

/// Text that is a code rather than a number: digits only, with a leading zero (a ZIP code) or more than 15 of them (a
/// card or account number), which a number would lose.
#[must_use]
pub fn keep_as_text(field: &str) -> bool {
    let t = field.trim();
    is_digits(t) && (t.len() > 15 || (t.len() > 1 && t.starts_with('0')))
}

fn is_digits(t: &str) -> bool {
    !t.is_empty() && t.bytes().all(|b| b.is_ascii_digit())
}

/// How the fields of one column of imported or pasted text are read.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
struct ColumnRule {
    /// Holds a code ([`keep_as_text`]): its other digit-only fields stay text too, so they sort together.
    codes: bool,
    /// Holds a date that only reads day first (`26/11/2026`).
    day_first: bool,
    /// Holds a date that only reads month first (`11/26/2026`).
    month_first: bool,
}

/// Reads whole columns of text (a CSV file, a pasted table) the same way from top to bottom.
#[derive(Clone, Debug, Default)]
pub(crate) struct ColumnRules(Vec<ColumnRule>);

impl ColumnRules {
    /// Looks at one row.
    pub(crate) fn note(&mut self, row: &[String]) {
        for (c, field) in row.iter().enumerate() {
            let codes = keep_as_text(field);
            let order = crate::datetime::day_order(field);
            if !codes && order.is_none() {
                continue;
            }
            if self.0.len() <= c {
                self.0.resize(c + 1, ColumnRule::default());
            }
            let rule = &mut self.0[c];
            rule.codes |= codes;
            match order {
                Some(true) => rule.day_first = true,
                Some(false) => rule.month_first = true,
                None => {}
            }
        }
    }

    /// Does this field stay text?
    pub(crate) fn is_code(&self, col: usize, field: &str) -> bool {
        self.0.get(col).is_some_and(|r| r.codes) && is_digits(field.trim())
    }

    /// The date order of a column: what its own dates show, else `rules` (the person's setting).
    pub(crate) fn dates(&self, col: usize, rules: DateRules) -> DateRules {
        let day_first = match self.0.get(col) {
            Some(r) if r.day_first != r.month_first => r.day_first,
            _ => rules.day_first,
        };
        DateRules { day_first, ..rules }
    }
}

/// The number in a percent cell as it is typed: `0.0625` is `6.25%`.
fn percent_text(n: f64) -> String {
    format!("{}%", number_to_text(round_sig15(n * 100.0)))
}

/// What a format is about, with the format itself.
#[derive(Clone, Debug, PartialEq)]
enum Look {
    Date(String),
    Time(String),
    Money(String),
    Percent(String),
    Number(String),
}

impl Look {
    fn of(code: &str) -> Option<Look> {
        let c = code.trim();
        if c.is_empty() || c.eq_ignore_ascii_case("general") || c == "@" {
            return None;
        }
        let code = c.to_string();
        Some(if crate::numfmt::is_date_format(c) {
            if bare(c, |x| matches!(x, 'y' | 'Y' | 'd' | 'D')) || !c.contains(['h', 'H', 's', 'S'])
            {
                Look::Date(code)
            } else {
                Look::Time(code)
            }
        } else if is_percent_format(c) {
            Look::Percent(code)
        } else if is_money_format(c) {
            Look::Money(code)
        } else {
            Look::Number(code)
        })
    }

    fn code(self) -> String {
        match self {
            Look::Date(c) | Look::Time(c) | Look::Money(c) | Look::Percent(c) | Look::Number(c) => {
                c
            }
        }
    }

    fn is_date(&self) -> bool {
        matches!(self, Look::Date(_) | Look::Time(_))
    }
}

fn strip(mut e: &Expr) -> &Expr {
    while let Expr::Paren(inner) = e {
        e = inner;
    }
    e
}

/// A number written in the formula itself.
fn literal(e: &Expr) -> Option<f64> {
    match strip(e) {
        Expr::Number(n) => Some(*n),
        Expr::Unary(UnaryOp::Neg, x) => literal(x).map(|n| -n),
        _ => None,
    }
}

impl Workbook {
    /// How typed dates are read now: the day / month order of the person's setting, and this year for `Jan 5`.
    pub(crate) fn date_rules(&self) -> DateRules {
        DateRules {
            date1904: self.calc.date1904,
            day_first: self.day_first,
            this_year: Some(self.host.now().year()),
        }
    }

    /// The text of a cell as it is edited: [`Workbook::input_text_raw`], with a percent cell's number as a percentage.
    pub fn input_text(&self, cell: &Cell) -> String {
        if let CellInput::Value(Value::Number(n)) = &cell.input
            && self
                .styles
                .num_fmt(cell.style)
                .is_some_and(is_percent_format)
        {
            return percent_text(*n);
        }
        self.input_text_raw(cell)
    }

    /// Text put into a cell by someone who sees a percentage there: a plain number is that many percent.
    pub(crate) fn percent_entry<'a>(&self, style: u32, text: &'a str) -> Cow<'a, str> {
        let t = text.trim();
        let plain = !t.is_empty()
            && t.bytes()
                .all(|b| b.is_ascii_digit() || matches!(b, b'.' | b',' | b'+' | b'-'))
            && parse_number_text(t).is_some();
        if plain && self.styles.num_fmt(style).is_some_and(is_percent_format) {
            Cow::Owned(format!("{t}%"))
        } else {
            Cow::Borrowed(text)
        }
    }

    // ───────────────────────────────────────────────────────────── the format of a formula

    /// The format a typed formula takes from the cells it reads, when its own cell has none: `=A1+30` under a date is a
    /// date, `=SUM(C2:C9)` over dollars is dollars. `None`: leave it on General. (A whole formula that is a date
    /// function shows as a date anyway, see [`implicit_format`].)
    pub(crate) fn inferred_format(&self, sheet: SheetId, expr: &Expr) -> Option<String> {
        if super::implicit_format_of(expr).is_some() {
            return None;
        }
        self.look(sheet, expr, 0).map(Look::code)
    }

    fn cell_look(&self, s: &Sheet, r: u32, c: u32) -> Option<Look> {
        let style = self.effective_style(s, r, c);
        self.styles
            .num_fmt(style)
            .and_then(Look::of)
            .or_else(|| s.cell(r, c).and_then(implicit_format).and_then(Look::of))
    }

    fn ref_sheet(&self, r: &Reference, sheet: SheetId) -> Option<&Sheet> {
        match &r.sheet {
            None => self.sheet(sheet),
            Some(SheetRef::Id(id)) => self.sheet(*id),
            Some(SheetRef::Named(n)) => self.sheet_by_name(n),
        }
    }

    /// The look of the first number in `rect` (headings are passed over).
    fn rect_look(&self, s: &Sheet, rect: Rect) -> Option<Look> {
        let mut first: Option<(u32, u32)> = None;
        s.for_each_cell(&rect, |r, c, cell| {
            if matches!(cell.shown(), Value::Number(_)) && first.is_none_or(|f| (r, c) < f) {
                first = Some((r, c));
            }
        });
        let (r, c) = first?;
        self.cell_look(s, r, c)
    }

    /// The part of a table a lookup returns from: the whole of a single row or column, or its `nth` column.
    fn column_look(&self, sheet: SheetId, table: &Expr, nth: Option<f64>) -> Option<Look> {
        let Expr::Ref(r) = strip(table) else {
            return None;
        };
        let (r0, c0, r1, c1) = r.bounds()?;
        let s = self.ref_sheet(r, sheet)?;
        let rect = Rect { r0, c0, r1, c1 };
        if c0 == c1 || r0 == r1 {
            return self.rect_look(s, rect);
        }
        let n = nth.filter(|n| n.fract() == 0.0 && *n >= 1.0 && *n <= f64::from(c1 - c0 + 1))?;
        let c = c0 + n as u32 - 1;
        self.rect_look(
            s,
            Rect {
                c0: c,
                c1: c,
                ..rect
            },
        )
    }

    fn look(&self, sheet: SheetId, expr: &Expr, depth: usize) -> Option<Look> {
        if depth > MAX_DEPTH {
            return None;
        }
        let look = |e: &Expr| self.look(sheet, e, depth + 1);
        match expr {
            Expr::Paren(e) => look(e),
            Expr::Unary(UnaryOp::Neg, e) => look(e).filter(|l| !l.is_date()),
            Expr::Unary(UnaryOp::Plus | UnaryOp::At, e) => look(e),
            Expr::Ref(r) => {
                let (r0, c0, r1, c1) = r.bounds()?;
                let s = self.ref_sheet(r, sheet)?;
                if r0 == r1 && c0 == c1 {
                    return self.cell_look(s, r0, c0);
                }
                // A range that spills shows every cell in one format: only when it is one row or column.
                (r0 == r1 || c0 == c1)
                    .then(|| self.rect_look(s, Rect { r0, c0, r1, c1 }))
                    .flatten()
            }
            Expr::Name(n) => {
                let e = Arc::clone(&self.names.get(&n.to_uppercase())?.expr);
                self.look(sheet, &e, depth + 1)
            }
            Expr::Binary(op, a, b) => self.binary_look(*op, a, b, look(a), look(b)),
            Expr::Call { name, args } => self.call_look(sheet, name, args, depth),
            _ => None,
        }
    }

    fn binary_look(
        &self,
        op: BinaryOp,
        a: &Expr,
        b: &Expr,
        la: Option<Look>,
        lb: Option<Look>,
    ) -> Option<Look> {
        let is = |l: &Option<Look>, f: fn(&Look) -> bool| l.as_ref().is_some_and(f);
        let money: fn(&Look) -> bool = |l| matches!(l, Look::Money(_));
        let percent: fn(&Look) -> bool = |l| matches!(l, Look::Percent(_));
        let time: fn(&Look) -> bool = |l| matches!(l, Look::Time(_));
        match op {
            BinaryOp::Add | BinaryOp::Sub => match (is(&la, Look::is_date), is(&lb, Look::is_date))
            {
                // Between two dates lie days (a plain number); between two times, a time.
                (true, true) if is(&la, time) && is(&lb, time) => la,
                (true, true) if op == BinaryOp::Sub => None,
                (true, true) if is(&lb, time) => la,
                (true, true) if is(&la, time) => lb,
                (true, true) => None,
                (true, false) => la,
                (false, true) => lb.filter(|_| op == BinaryOp::Add),
                (false, false) => {
                    if is(&lb, money) && !is(&la, money) {
                        lb
                    } else {
                        la.or(lb)
                    }
                }
            },
            BinaryOp::Mul => match (is(&la, money), is(&lb, money)) {
                (true, false) => la,
                (false, true) => lb,
                (true, true) => None,
                // Half of 50% is a percentage; 50% of three is a number.
                (false, false)
                    if is(&la, percent) && (is(&lb, percent) || literal(b).is_some()) =>
                {
                    la
                }
                (false, false) if is(&lb, percent) && literal(a).is_some() => lb,
                _ => None,
            },
            BinaryOp::Div => {
                if is(&la, money) && !is(&lb, money) {
                    return la;
                }
                (is(&la, percent) && literal(b).is_some())
                    .then_some(la)
                    .flatten()
            }
            _ => None,
        }
    }

    fn call_look(&self, sheet: SheetId, name: &str, args: &[Expr], depth: usize) -> Option<Look> {
        // A range inside a function counts by its first number, however many columns it has.
        let arg = |e: &Expr| -> Option<Look> {
            if let Expr::Ref(r) = strip(e)
                && let Some((r0, c0, r1, c1)) = r.bounds()
                && let Some(s) = self.ref_sheet(r, sheet)
            {
                return if r0 == r1 && c0 == c1 {
                    self.cell_look(s, r0, c0)
                } else {
                    self.rect_look(s, Rect { r0, c0, r1, c1 })
                };
            }
            self.look(sheet, e, depth + 1)
        };
        if let Some(code) = super::date_function_format(name) {
            return Look::of(code);
        }
        match name.to_uppercase().as_str() {
            // A sum of dates is no date.
            "SUM" => args
                .iter()
                .find_map(arg)
                .filter(|l| !matches!(l, Look::Date(_))),
            "MIN" | "MAX" | "AVERAGE" | "MEDIAN" => args.iter().find_map(arg),
            "SUMIFS" => arg(args.first()?).filter(|l| !matches!(l, Look::Date(_))),
            "AVERAGEIFS" | "MINIFS" | "MAXIFS" | "LARGE" | "SMALL" | "ABS" | "ROUND"
            | "ROUNDUP" | "ROUNDDOWN" | "MROUND" => arg(args.first()?),
            "SUMIF" => arg(args.get(2).or(args.first())?).filter(|l| !matches!(l, Look::Date(_))),
            "AVERAGEIF" => arg(args.get(2).or(args.first())?),
            "SUBTOTAL" => {
                // 2, 3, 102 and 103 count.
                let f = literal(args.first()?)?;
                if [2.0, 3.0, 102.0, 103.0].contains(&f) {
                    return None;
                }
                arg(args.get(1)?).filter(|l| !matches!(l, Look::Date(_)))
            }
            "IF" => args
                .get(1)
                .and_then(arg)
                .or_else(|| args.get(2).and_then(arg)),
            "IFERROR" | "IFNA" => arg(args.first()?),
            // What a loan costs or an investment is worth is money: cents, never eleven decimals.
            "PMT" | "IPMT" | "PPMT" | "PV" | "FV" | "NPV" | "XNPV" | "CUMIPMT" | "CUMPRINC"
            | "SLN" | "SYD" | "DB" | "DDB" => args
                .iter()
                .filter_map(arg)
                .find(|l| matches!(l, Look::Money(_)))
                .or_else(|| Look::of("#,##0.00")),
            "IRR" | "XIRR" | "MIRR" | "RATE" | "EFFECT" | "NOMINAL" => Look::of("0.00%"),
            "IFS" => arg(args.get(1)?),
            "XLOOKUP" => self.column_look(sheet, args.get(2)?, None),
            "VLOOKUP" => self.column_look(sheet, args.get(1)?, literal(args.get(2)?)),
            "INDEX" => {
                let nth = args.get(2).and_then(literal);
                self.column_look(sheet, args.first()?, nth)
            }
            _ => None,
        }
    }

    // ───────────────────────────────────────────────────────────── totals

    /// A number typed into the empty cell between a list and its total belongs to the list: the total below it (or to
    /// its right) grows by that one cell, when it is a single function over exactly the cells before it.
    pub(crate) fn extended_total(&self, sheet: SheetId, row: u32, col: u32) -> Option<Op> {
        let s = self.sheet(sheet)?;
        if s.cell(row, col).is_some_and(Cell::has_content) {
            return None;
        }
        self.grown_total(s, (row + 1, col), |a, b| {
            let fits = a.col == col
                && b.col == col
                && a.row < b.row
                && b.row + 1 == row
                && !(a.row_abs || b.row_abs);
            fits.then_some(CellRef { row, ..b })
        })
        .or_else(|| {
            self.grown_total(s, (row, col + 1), |a, b| {
                let fits = a.row == row
                    && b.row == row
                    && a.col < b.col
                    && b.col + 1 == col
                    && !(a.col_abs || b.col_abs);
                fits.then_some(CellRef { col, ..b })
            })
        })
    }

    fn grown_total(
        &self,
        s: &Sheet,
        (r, c): (u32, u32),
        grow: impl Fn(CellRef, CellRef) -> Option<CellRef>,
    ) -> Option<Op> {
        let cell = s.cell(r, c)?;
        let CellInput::Formula(f) = &cell.input else {
            return None;
        };
        let Expr::Call { name, args } = &f.expr else {
            return None;
        };
        let known = ["SUM", "AVERAGE", "COUNT", "COUNTA", "MIN", "MAX"];
        if !known.contains(&name.to_uppercase().as_str()) || args.len() != 1 {
            return None;
        }
        let Expr::Ref(Reference { sheet: on, target }) = &args[0] else {
            return None;
        };
        if !matches!(on, None | Some(SheetRef::Id(_)))
            || matches!(on, Some(SheetRef::Id(id)) if *id != s.id)
        {
            return None;
        }
        let RefTarget::Area(a, b) = target else {
            return None;
        };
        let end = grow(*a, *b)?;
        let mut nf = (**f).clone();
        nf.expr = Expr::Call {
            name: name.clone(),
            args: vec![Expr::Ref(Reference {
                sheet: on.clone(),
                target: RefTarget::Area(*a, end),
            })],
        };
        Some(Op::Cell {
            sheet: s.id,
            row: r,
            col: c,
            data: Some(CellData {
                input: CellInput::Formula(Arc::new(nf)),
                style: cell.style,
                value: cell.value.clone(),
            }),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_are_sorted_by_what_they_show() {
        assert!(is_percent_format("0.00%"));
        assert!(is_percent_format("#,##0%;(0%)"));
        assert!(!is_percent_format("0\"%\""));
        assert!(!is_percent_format("0.0\\%"));
        assert!(matches!(Look::of("m/d/yyyy"), Some(Look::Date(_))));
        assert!(matches!(Look::of("mmm yyyy"), Some(Look::Date(_))));
        assert!(matches!(Look::of("h:mm"), Some(Look::Time(_))));
        assert!(matches!(Look::of("[h]:mm:ss"), Some(Look::Time(_))));
        assert!(matches!(Look::of("yyyy-mm-dd h:mm"), Some(Look::Date(_))));
        assert!(matches!(Look::of("\"€\"#,##0.00"), Some(Look::Money(_))));
        assert!(matches!(Look::of("#,##0"), Some(Look::Number(_))));
        assert_eq!(Look::of("General"), None);
        assert_eq!(Look::of("@"), None);
    }

    #[test]
    fn codes() {
        for t in ["02134", "00501", "4111111111111111", " 007 "] {
            assert!(keep_as_text(t), "{t}");
        }
        for t in ["0", "0.5", "10001", "123456789012345", "-05", "1,000", ""] {
            assert!(!keep_as_text(t), "{t}");
        }
    }

    #[test]
    fn percent_texts() {
        assert_eq!(percent_text(0.0625), "6.25%");
        assert_eq!(percent_text(0.07), "7%");
        assert_eq!(percent_text(0.29), "29%");
        assert_eq!(percent_text(-1.5), "-150%");
        assert_eq!(percent_text(0.0), "0%");
    }
}
