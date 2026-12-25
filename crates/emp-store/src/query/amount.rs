//! Numbers, amounts of money and dates as people write them.
//!
//! `1,200.50`, `1.200,50`, `1 200,50`, `1'200.50` and `1,20,000.50` are all one number in some country, and `1.234` is
//! two different ones. So a value is never read by dropping its separators: the decimal mark is settled for the whole
//! column first ([`TextRules::of_column`]), then each value either fits that mark, with groups of three (or the Indian
//! 2-2-3), or is refused. The same goes for the day/month order of dates. The currency sign or code beside an amount
//! is kept ([`column_currency`]): `€5` is five euros, not five dollars.
//!
//! The browser preview has the same rules: src/features/databases/engine/moneyText.ts (one value) and
//! src/backend/mock/lib/tableImport.ts (columns); tests/fixtures/import_parity.json checks both against this file.

use chrono_tz::Tz;

/// How a column's text is read as numbers, money and dates.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct TextRules {
    /// `3/12/2026` is 3 December (else 12 March).
    pub day_first: bool,
    /// The decimal mark is `,` and `.` groups thousands (else the other way round).
    pub decimal_comma: bool,
    /// The clock that times without a zone are read on (`None`: UTC).
    pub tz: Option<Tz>,
}

impl TextRules {
    /// These rules for one column: its own values settle the decimal mark and the day/month order where they can
    /// (`80,00` can only be a decimal comma, `25/12/2026` only a day first), otherwise the rule stays as it is.
    #[must_use]
    pub fn of_column<'a, I>(self, values: I) -> Self
    where
        I: IntoIterator<Item = &'a str>,
    {
        let (mut comma, mut point, mut day, mut month) = (0usize, 0usize, 0usize, 0usize);
        for v in values {
            match decimal_evidence(v) {
                Some(true) => comma += 1,
                Some(false) => point += 1,
                None => {}
            }
            match day_first_evidence(v) {
                Some(true) => day += 1,
                Some(false) => month += 1,
                None => {}
            }
        }
        let settle = |yes: usize, no: usize, otherwise: bool| match yes.cmp(&no) {
            std::cmp::Ordering::Greater => true,
            std::cmp::Ordering::Less => false,
            std::cmp::Ordering::Equal => otherwise,
        };
        Self {
            day_first: settle(day, month, self.day_first),
            decimal_comma: settle(comma, point, self.decimal_comma),
            ..self
        }
    }
}

/// Whether numbers are written with a decimal comma in a region (CLDR; `ll-CC`), for columns that don't say.
#[must_use]
pub fn region_decimal_comma(locale: &str) -> bool {
    let mut parts = locale.split('-');
    let lang = parts.next().unwrap_or_default().to_ascii_lowercase();
    let region = parts.next_back().unwrap_or_default();
    match lang.as_str() {
        "de" | "it" => !matches!(region, "CH" | "LI"),
        "es" => !matches!(
            region,
            "US" | "MX"
                | "BR"
                | "PE"
                | "GT"
                | "HN"
                | "NI"
                | "PA"
                | "PR"
                | "DO"
                | "SV"
                | "CU"
                | "419"
        ),
        "da" | "fr" | "nl" | "pt" | "sv" | "nb" | "nn" | "no" | "fi" | "pl" | "cs" | "sk"
        | "sl" | "hr" | "sr" | "bs" | "mk" | "sq" | "bg" | "ro" | "hu" | "ru" | "uk" | "be"
        | "tr" | "el" | "lt" | "lv" | "et" | "is" | "id" | "vi" | "ca" | "eu" | "gl" | "kk"
        | "az" | "ka" | "hy" | "af" | "lb" | "uz" => true,
        "ar" => matches!(region, "MA" | "DZ" | "TN"),
        // English on a computer set to one of these countries.
        "en" => matches!(
            region,
            "ZA" | "DE"
                | "AT"
                | "FR"
                | "BE"
                | "NL"
                | "ES"
                | "IT"
                | "PT"
                | "FI"
                | "SK"
                | "SI"
                | "EE"
                | "LV"
                | "LT"
                | "SE"
                | "NO"
                | "DK"
                | "PL"
                | "CZ"
                | "HU"
                | "RO"
                | "UA"
                | "ID"
        ),
        _ => false,
    }
}

// ───────────────────────────────────────────────────────────────────────────── currencies

/// What a sign or code beside an amount says about its currency.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mark {
    /// One currency (`€`, `CHF`, `R$`).
    Code(&'static str),
    /// `$`: the workspace's own dollar (or peso) when it has one, else US dollars.
    Dollar,
    /// `¥`: yuan in a yuan workspace, else yen.
    Yen,
    /// `Rs`: the workspace's own rupee when it has one, else Indian rupees.
    Rupee,
    /// `kr`: the workspace's own krone or króna; anywhere else it doesn't say which.
    Krone,
    /// A sign that names no currency (`¤`).
    Other,
}

impl Mark {
    /// The currency this mark means where `usual` are the usual ones (a column's own, then the workspace's); `None`
    /// when it doesn't say.
    #[must_use]
    pub fn currency(self, usual: &[&str]) -> Option<String> {
        let own = |set: &[&str]| {
            usual
                .iter()
                .find_map(|u| set.iter().find(|c| c.eq_ignore_ascii_case(u)))
                .map(|c| (*c).to_owned())
        };
        match self {
            Mark::Code(c) => Some(c.to_owned()),
            Mark::Dollar => Some(
                own(&[
                    "USD", "CAD", "AUD", "NZD", "HKD", "SGD", "TWD", "MXN", "ARS", "CLP", "COP",
                ])
                .unwrap_or_else(|| "USD".into()),
            ),
            Mark::Yen => Some(own(&["CNY", "JPY"]).unwrap_or_else(|| "JPY".into())),
            Mark::Rupee => Some(own(&["INR", "PKR", "LKR", "NPR"]).unwrap_or_else(|| "INR".into())),
            Mark::Krone => own(&["SEK", "NOK", "DKK", "ISK"]),
            Mark::Other => None,
        }
    }
}

/// Signs, longest first where one ends another.
const SIGNS: &[(&str, Mark)] = &[
    ("US$", Mark::Code("USD")),
    ("CA$", Mark::Code("CAD")),
    ("AU$", Mark::Code("AUD")),
    ("NZ$", Mark::Code("NZD")),
    ("HK$", Mark::Code("HKD")),
    ("NT$", Mark::Code("TWD")),
    ("MX$", Mark::Code("MXN")),
    ("R$", Mark::Code("BRL")),
    ("C$", Mark::Code("CAD")),
    ("A$", Mark::Code("AUD")),
    ("S$", Mark::Code("SGD")),
    ("$", Mark::Dollar),
    ("€", Mark::Code("EUR")),
    ("£", Mark::Code("GBP")),
    ("¥", Mark::Yen),
    ("￥", Mark::Yen),
    ("₹", Mark::Code("INR")),
    ("₩", Mark::Code("KRW")),
    ("₽", Mark::Code("RUB")),
    ("₺", Mark::Code("TRY")),
    ("₪", Mark::Code("ILS")),
    ("₫", Mark::Code("VND")),
    ("₱", Mark::Code("PHP")),
    ("₴", Mark::Code("UAH")),
    ("₦", Mark::Code("NGN")),
    ("₿", Mark::Code("BTC")),
    ("฿", Mark::Code("THB")),
    ("zł", Mark::Code("PLN")),
    ("Kč", Mark::Code("CZK")),
    ("Ft", Mark::Code("HUF")),
    ("lei", Mark::Code("RON")),
    ("SFr.", Mark::Code("CHF")),
    ("Fr.", Mark::Code("CHF")),
    ("Rs.", Mark::Rupee),
    ("Rs", Mark::Rupee),
    ("kr.", Mark::Krone),
    ("kr", Mark::Krone),
];

/// Codes read beside an amount (`USD 12`, `12 EUR`).
const CODES: &[&str] = &[
    "USD", "EUR", "GBP", "CAD", "AUD", "NZD", "CHF", "JPY", "CNY", "HKD", "SGD", "INR", "SEK",
    "NOK", "DKK", "ISK", "PLN", "CZK", "HUF", "RON", "BGN", "MXN", "BRL", "ARS", "CLP", "COP",
    "PEN", "ZAR", "KRW", "TWD", "ILS", "AED", "SAR", "EGP", "TRY", "RUB", "UAH", "THB", "PHP",
    "IDR", "MYR", "VND", "NGN", "KES", "PKR", "LKR", "NPR", "BTC", "ETH",
];

/// `₠`…`⃏` (the Currency Symbols block) and `¤`: a currency sign, whichever it is.
fn other_sign(c: char) -> bool {
    matches!(c, '¤' | '\u{20a0}'..='\u{20cf}')
}

/// Takes a currency sign or code off one end of `s`.
fn take_mark(s: &str, front: bool) -> Option<(&str, Mark)> {
    let cut = |m: &str| {
        if front {
            s.strip_prefix(m)
        } else {
            s.strip_suffix(m)
        }
    };
    // A word (`kr`, `USD`) stands by itself: the character beside it is not a letter.
    let apart = |rest: &str| {
        let beside = if front {
            rest.chars().next()
        } else {
            rest.chars().next_back()
        };
        !beside.is_some_and(char::is_alphabetic)
    };
    for &c in CODES {
        if let Some(rest) = cut(c)
            && apart(rest)
        {
            return Some((rest.trim(), Mark::Code(c)));
        }
    }
    for &(sign, mark) in SIGNS {
        if let Some(rest) = cut(sign)
            && (sign.ends_with(|c: char| !c.is_alphabetic() && c != '.') || apart(rest))
        {
            return Some((rest.trim(), mark));
        }
    }
    let c = if front {
        s.chars().next()
    } else {
        s.chars().next_back()
    }?;
    other_sign(c).then(|| {
        let n = c.len_utf8();
        let rest = if front { &s[n..] } else { &s[..s.len() - n] };
        (rest.trim(), Mark::Other)
    })
}

/// Takes the marks off both ends (`$5 USD`); a code says more than a sign.
fn strip_marks<'a>(s: &'a str, mark: &mut Option<Mark>) -> &'a str {
    let mut s = s.trim();
    for front in [true, false] {
        if let Some((rest, m)) = take_mark(s, front) {
            s = rest;
            if mark.is_none()
                || matches!(
                    (*mark, m),
                    (Some(Mark::Dollar | Mark::Other), Mark::Code(_))
                )
            {
                *mark = Some(m);
            }
        }
    }
    s
}

// ───────────────────────────────────────────────────────────────────────────── one value

/// A number read from text: its sign, its digits as a plain decimal (`1200.50`) and what stood beside it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Amount {
    neg: bool,
    /// Digits with `.` as the decimal mark, no separators, at least one digit.
    plain: String,
    /// `e3`, `E-05`.
    exponent: Option<String>,
    percent: bool,
    /// The currency sign or code.
    pub mark: Option<Mark>,
}

/// Reads one number: `1,234.5`, `-$12`, `(3)`, `45 %`, `1.2e5`, `12,50 €` with a decimal comma. A value holding both
/// marks (`1.234,50`) says itself which one is the decimal, whatever the column does. `None` when it isn't a number
/// or its groups are not three digits (the Indian 2-2-3 is fine).
pub(crate) fn read_amount(s: &str, decimal_comma: bool) -> Option<Amount> {
    let both = s.contains('.') && s.contains(',');
    let last_is_comma = both && s.rfind(',') > s.rfind('.');
    read_with_mark(s, if both { last_is_comma } else { decimal_comma })
}

fn read_with_mark(s: &str, decimal_comma: bool) -> Option<Amount> {
    let mut mark = None;
    let mut t = strip_marks(s, &mut mark);
    let mut neg = false;
    let brackets = t.strip_prefix('(').and_then(|r| r.strip_suffix(')'));
    if let Some(inner) = brackets {
        neg = true;
        t = strip_marks(inner, &mut mark);
    }
    if let Some(rest) = t.strip_prefix(['-', '+', '\u{2212}', '\u{2012}', '\u{2013}']) {
        if neg {
            return None;
        }
        neg = !t.starts_with('+');
        t = strip_marks(rest, &mut mark);
    }
    let (t, percent) = match t.strip_suffix('%').or_else(|| t.strip_prefix('%')) {
        Some(rest) => (rest.trim(), true),
        None => (t, false),
    };
    let (body, exponent) = match t.find(['e', 'E']) {
        Some(i) => (&t[..i], Some(&t[i..])),
        None => (t, None),
    };
    if let Some(e) = exponent {
        let d = e[1..].strip_prefix(['+', '-']).unwrap_or(&e[1..]);
        if !digits(d)
            || d.is_empty()
            || !body
                .bytes()
                .all(|b| b.is_ascii_digit() || b == b'.' || b == b',')
        {
            return None;
        }
    }
    Some(Amount {
        neg,
        plain: plain_decimal(body, decimal_comma)?,
        exponent: exponent.map(str::to_owned),
        percent,
        mark,
    })
}

fn digits(s: &str) -> bool {
    s.bytes().all(|b| b.is_ascii_digit())
}

/// `1.200,50` (decimal comma) or `1,200.50` as `1200.50`.
fn plain_decimal(body: &str, decimal_comma: bool) -> Option<String> {
    let (decimal, group) = if decimal_comma {
        (',', '.')
    } else {
        ('.', ',')
    };
    let (int, frac) = body.split_once(decimal).unwrap_or((body, ""));
    if !digits(frac) || (int.is_empty() && frac.is_empty()) {
        return None;
    }
    let int = ungroup(int, group)?;
    Some(match (int.is_empty(), frac.is_empty()) {
        (true, _) => format!("0.{frac}"),
        (_, true) => int,
        _ => format!("{int}.{frac}"),
    })
}

/// The digits of a whole number, its groups checked: the group mark, white space or apostrophes between threes, one
/// kind only. A grouped number doesn't start with 0 (`0,123` is a decimal comma, `030 123 456` a phone number).
fn ungroup(int: &str, group: char) -> Option<String> {
    if digits(int) {
        return Some(int.to_owned());
    }
    let kind = |c: char| match c {
        c if c == group => Some(0),
        c if c.is_whitespace() => Some(1),
        '\'' | '\u{2019}' => Some(2),
        _ => None,
    };
    let sep = int.chars().find_map(kind)?;
    if !int
        .chars()
        .all(|c| c.is_ascii_digit() || kind(c) == Some(sep))
    {
        return None;
    }
    let parts: Vec<&str> = int.split(|c| kind(c) == Some(sep)).collect();
    let (head, rest) = parts.split_first()?;
    let (last, middle) = rest.split_last()?;
    let threes = (1..=3).contains(&head.len()) && middle.iter().all(|g| g.len() == 3);
    let lakhs = group == ','
        && sep == 0
        && (1..=2).contains(&head.len())
        && middle.iter().all(|g| g.len() == 2);
    (last.len() == 3 && !head.starts_with('0') && (threes || lakhs)).then(|| parts.concat())
}

impl Amount {
    /// As a number (`45%` is 0.45); `None` past the largest one.
    pub(crate) fn number(&self) -> Option<f64> {
        let n: f64 = format!("{}{}", self.plain, self.exponent.as_deref().unwrap_or(""))
            .parse()
            .ok()?;
        let n = if self.percent { n / 100.0 } else { n };
        n.is_finite().then_some(if self.neg { -n } else { n })
    }

    /// As an amount of money, before its size and decimals are checked; percentages and exponents are none.
    pub(crate) fn money(&self) -> Option<String> {
        (!self.percent && self.exponent.is_none())
            .then(|| format!("{}{}", if self.neg { "-" } else { "" }, self.plain))
    }
}

/// `true` when a number would lose something of `s`: a code with leading zeros (`02134`), or more digits than a
/// number keeps (`4111111111111111`). Such a column stays text.
pub(crate) fn is_code(s: &str) -> bool {
    let t = s.trim();
    let t = t.strip_prefix(['-', '+']).unwrap_or(t);
    digits(t) && (t.len() > 15 || (t.len() > 1 && t.starts_with('0')))
}

// ───────────────────────────────────────────────────────────────────────────── evidence

/// What one value says about its column's decimal mark: `Some(true)` it can only be written with a decimal comma,
/// `Some(false)` only with a point, `None` it doesn't say.
fn decimal_evidence(s: &str) -> Option<bool> {
    if !s.contains(['.', ',']) {
        return None;
    }
    match (read_with_mark(s, true), read_with_mark(s, false)) {
        (Some(_), None) => Some(true),
        (None, Some(_)) => Some(false),
        _ => None,
    }
}

/// The same for the day/month order of `25/12/2026`.
fn day_first_evidence(s: &str) -> Option<bool> {
    let s = s.split('→').next().unwrap_or(s).trim();
    let mut parts = s.split('/');
    let n = |p: Option<&str>| p.filter(|p| p.len() <= 2)?.parse::<u32>().ok();
    let (a, b) = (n(parts.next())?, n(parts.next())?);
    parts.next()?.get(..4).filter(|y| digits(y))?;
    match (a > 12, b > 12) {
        (true, false) => Some(true),
        (false, true) => Some(false),
        _ => None,
    }
}

/// The currency sign or code beside an amount, whichever decimal mark it is written with.
pub(crate) fn mark_of(s: &str) -> Option<Mark> {
    read_amount(s, false)
        .or_else(|| read_amount(s, true))
        .and_then(|a| a.mark)
}

/// The currencies of a money column.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ColumnCurrency {
    /// The column's currency: the one most amounts carry (the first of them when several do).
    pub code: String,
    /// More than one currency: each row keeps its own.
    pub mixed: bool,
}

/// The currency a column's amounts carry (`usual`: see [`Mark::currency`]). `Ok(None)` when no value carries a sign; `Err(())` when one does but doesn't say which currency (`kr` outside the Nordic countries).
#[allow(clippy::result_unit_err)]
pub fn column_currency<'a, I>(values: I, usual: &[&str]) -> Result<Option<ColumnCurrency>, ()>
where
    I: IntoIterator<Item = &'a str>,
{
    let mut seen: Vec<(String, usize)> = Vec::new();
    for v in values {
        let Some(m) = mark_of(v).filter(|m| *m != Mark::Other) else {
            continue;
        };
        let code = m.currency(usual).ok_or(())?;
        match seen.iter_mut().find(|(c, _)| *c == code) {
            Some((_, n)) => *n += 1,
            None => seen.push((code, 1)),
        }
    }
    let mixed = seen.len() > 1;
    let mut best: Option<(String, usize)> = None;
    for (code, n) in seen {
        if best.as_ref().is_none_or(|(_, m)| n > *m) {
            best = Some((code, n));
        }
    }
    Ok(best.map(|(code, _)| ColumnCurrency { code, mixed }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn num(s: &str, comma: bool) -> Option<f64> {
        read_amount(s, comma).and_then(|a| a.number())
    }

    fn money(s: &str, comma: bool) -> Option<String> {
        read_amount(s, comma).and_then(|a| a.money())
    }

    fn rules(values: &[&str], locale: &str) -> TextRules {
        TextRules {
            decimal_comma: region_decimal_comma(locale),
            ..TextRules::default()
        }
        .of_column(values.iter().copied())
    }

    #[test]
    fn numbers_in_either_mark() {
        for (s, comma, want) in [
            ("1,234.5", false, Some(1234.5)),
            ("1.234,5", true, Some(1234.5)),
            ("80,00", true, Some(80.0)),
            ("80,00", false, None),
            ("80.00", true, None),
            // Both marks: the last one is the decimal whatever the column says.
            ("1.234,50", false, Some(1234.5)),
            ("1,234.50", true, Some(1234.5)),
            ("1 234,50", true, Some(1234.5)),
            ("1\u{202f}234\u{202f}567,5", true, Some(1_234_567.5)),
            ("1'234.50", false, Some(1234.5)),
            ("1’234", false, Some(1234.0)),
            ("12,34,567.5", false, Some(1_234_567.5)),
            ("12.34.567", true, None),
            ("1,2,3", false, None),
            ("1 2", false, None),
            ("0,123", false, None),
            ("0,123", true, Some(0.123)),
            ("1,234 567", false, None),
            ("12,5 %", true, Some(0.125)),
            ("%50", false, Some(0.5)),
            ("1.2E+05", false, Some(120_000.0)),
            ("1,2E+05", true, Some(120_000.0)),
            ("1,234e3", false, Some(1_234_000.0)),
            ("(-5)", false, None),
            ("−5", false, Some(-5.0)),
            ("$ (1,234.50)", false, Some(-1234.5)),
            ("1$2", false, None),
            ("", false, None),
            ("$", false, None),
            ("é", false, None),
            ("(", false, None),
            ("%", false, None),
            ("e5", false, None),
        ] {
            assert_eq!(num(s, comma), want, "{s} comma={comma}");
        }
    }

    #[test]
    fn marks_stand_beside_the_number() {
        for (s, base, want) in [
            ("€5", "USD", Some("EUR")),
            ("5 €", "USD", Some("EUR")),
            ("-£5", "USD", Some("GBP")),
            ("£-5", "USD", Some("GBP")),
            ("$5", "CAD", Some("CAD")),
            ("$5", "EUR", Some("USD")),
            ("CA$5", "USD", Some("CAD")),
            ("$5 AUD", "USD", Some("AUD")),
            ("USD 5", "EUR", Some("USD")),
            ("R$ 5", "USD", Some("BRL")),
            ("¥5", "USD", Some("JPY")),
            ("¥5", "CNY", Some("CNY")),
            ("5 kr", "NOK", Some("NOK")),
            ("5 kr", "USD", None),
            ("Rs. 500", "INR", Some("INR")),
            ("CHF 5", "USD", Some("CHF")),
            ("5 zł", "USD", Some("PLN")),
            ("¤5", "USD", None),
            ("5", "USD", None),
        ] {
            let m = read_amount(s, false).unwrap().mark;
            assert_eq!(m.and_then(|m| m.currency(&[base])).as_deref(), want, "{s}");
        }
        // Words that merely contain a sign are not amounts.
        for s in ["ABC 5", "5 USDX", "XUSD 5", "mkr 5", "5abc", "TOP 10"] {
            assert_eq!(read_amount(s, false), None, "{s}");
        }
    }

    #[test]
    fn columns_settle_what_one_value_cannot() {
        assert!(rules(&["1.234", "5,5"], "en-US").decimal_comma);
        assert!(!rules(&["1,234", "5.5"], "de-DE").decimal_comma);
        assert!(rules(&["1.234"], "de-DE").decimal_comma);
        assert!(!rules(&["1.234"], "en-US").decimal_comma);
        assert!(rules(&["1.234.567"], "en-US").decimal_comma);
        assert!(rules(&["0,125"], "en-US").decimal_comma);
        assert!(!rules(&["12.50", "1,234.56", "3,00"], "de-DE").decimal_comma);
        assert!(rules(&["25/12/2026", "03/12/2026"], "en-US").day_first);
        let dmy = TextRules {
            day_first: true,
            ..TextRules::default()
        };
        assert!(!dmy.of_column(["12/25/2026 10:00"]).day_first);
        assert!(dmy.of_column(["1/2/2026", "x/y/z", "1/2"]).day_first);
    }

    #[test]
    fn regions() {
        for (l, comma) in [
            ("en-US", false),
            ("en-GB", false),
            ("en-IE", false),
            ("en-IN", false),
            ("en-DE", true),
            ("en-ZA", true),
            ("de-DE", true),
            ("de-CH", false),
            ("fr-CH", true),
            ("fr-CA", true),
            ("es-ES", true),
            ("es-MX", false),
            ("es-419", false),
            ("pt-BR", true),
            ("ja-JP", false),
            ("ar-EG", false),
            ("ar-MA", true),
            ("en", false),
        ] {
            assert_eq!(region_decimal_comma(l), comma, "{l}");
        }
    }

    #[test]
    fn money_keeps_its_scale() {
        assert_eq!(money("1.200,50 €", true).as_deref(), Some("1200.50"));
        assert_eq!(money("5.", false).as_deref(), Some("5"));
        assert_eq!(money(".5", false).as_deref(), Some("0.5"));
        assert_eq!(money("5%", false), None);
        assert_eq!(money("1e3", false), None);
    }
}
