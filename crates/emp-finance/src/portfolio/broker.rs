//! History files from brokers (CSV): Fidelity, Schwab, Vanguard, Robinhood, Trading 212, Interactive Brokers, and any
//! plain sheet with a date, what happened, a ticker, shares, a price and an amount.
//!
//! [`read`] turns a file into [`BrokerRow`]s in the words of Investments. A row it cannot use keeps its line and says
//! why in plain words; nothing is guessed silently. Whether the account held the shares, and whether a row is already
//! there, is the caller's check: it has the book.

use chrono::NaiveDate;
use rust_decimal::Decimal;
use serde::Serialize;

use super::InvTxnType;
use crate::error::{FinanceError, Result};
use crate::import::ImportOptions;
use crate::import::amount::{detect_decimal_comma, parse_amount};
use crate::import::csv::read_rows;
use crate::import::dates::{DateFormat, parse_date};
use crate::import::decode::decode;
use crate::money::normalize;

/// Who wrote the file, by its columns.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Broker {
    /// Fidelity "Accounts History".
    Fidelity,
    /// Charles Schwab "Transactions".
    Schwab,
    /// Vanguard "Download center".
    Vanguard,
    /// Robinhood "Account activity".
    Robinhood,
    /// Trading 212 "History".
    Trading212,
    /// Interactive Brokers activity statement.
    InteractiveBrokers,
    /// Anything else with the columns needed.
    Other,
}

/// What a row records.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum BrokerKind {
    /// Shares bought.
    Buy,
    /// Shares sold.
    Sell,
    /// A dividend or a fund's capital gain, paid in cash.
    Dividend,
    /// Interest.
    Interest,
    /// A dividend that became shares, when the file has no cash row for it.
    Reinvest,
    /// A fee or tax taken from the account.
    Fee,
    /// Money put in.
    Deposit,
    /// Money taken out.
    Withdraw,
    /// A stock split (`ratio`, or `qty` = the shares it added).
    Split,
    /// Shares that arrived from another broker, at their cost.
    Opening,
}

impl BrokerKind {
    /// The stored transaction type.
    #[must_use]
    pub fn stored(self) -> InvTxnType {
        match self {
            Self::Buy => InvTxnType::Buy,
            Self::Sell => InvTxnType::Sell,
            Self::Dividend => InvTxnType::Dividend,
            Self::Interest => InvTxnType::Interest,
            Self::Reinvest => InvTxnType::Reinvest,
            Self::Fee => InvTxnType::Fee,
            Self::Deposit | Self::Opening => InvTxnType::TransferIn,
            Self::Withdraw => InvTxnType::TransferOut,
            Self::Split => InvTxnType::Split,
        }
    }
}

/// One row of the file.
#[derive(Debug, Clone, PartialEq)]
pub struct BrokerRow {
    /// Position in the file (0-based, over the rows returned).
    pub idx: usize,
    /// Date.
    pub date: Option<NaiveDate>,
    /// The file's own words for what happened.
    pub action: String,
    /// What it is (`None` with a `problem`).
    pub kind: Option<BrokerKind>,
    /// Ticker, upper case.
    pub symbol: Option<String>,
    /// The security's name, when the file has one.
    pub name: String,
    /// The account the file names (several accounts in one file).
    pub account: String,
    /// Shares, positive (a split: the shares it added, signed).
    pub qty: Option<Decimal>,
    /// Price per share.
    pub price: Option<Decimal>,
    /// The trade before fees, or the cash paid; positive.
    pub amount: Decimal,
    /// Fees, positive.
    pub fees: Decimal,
    /// New shares per old one, when the file says it.
    pub ratio: Option<Decimal>,
    /// The currency the file gives for the row.
    pub currency: Option<String>,
    /// Why the row cannot be added.
    pub problem: Option<String>,
}

/// A file read.
#[derive(Debug, Clone, PartialEq)]
pub struct BrokerFile {
    /// Who wrote it.
    pub broker: Broker,
    /// Its rows, oldest first.
    pub rows: Vec<BrokerRow>,
    /// Accounts it names, in order of appearance.
    pub accounts: Vec<String>,
}

/// Funds brokers park cash in. Moving money into them is not an investment: it stays the account's cash.
const SWEEP: &[&str] = &[
    "SPAXX", "FDRXX", "FCASH", "FZFXX", "FDIC", "CORE", "VMFXX", "SWGXX", "BDPS",
];

fn head(h: &str) -> String {
    let h = h.trim().trim_start_matches('\u{feff}').to_lowercase();
    let h = h
        .strip_suffix("($)")
        .or_else(|| h.strip_suffix("(usd)"))
        .unwrap_or(&h);
    h.trim().to_owned()
}

/// The columns of a table.
#[derive(Debug, Default, Clone)]
struct Cols {
    date: Option<usize>,
    action: Option<usize>,
    symbol: Option<usize>,
    name: Option<usize>,
    qty: Option<usize>,
    price: Option<usize>,
    amount: Option<usize>,
    fees: Vec<usize>,
    account: Option<usize>,
    currency: Option<usize>,
    class: Option<usize>,
}

const DATE: &[&str] = &[
    "run date",
    "trade date",
    "activity date",
    "tradedate",
    "transaction date",
    "date/time",
    "date",
    "time",
    "settle date",
    "datum",
];
const ACTION: &[&str] = &[
    "action",
    "trans code",
    "transaction type",
    "buy/sell",
    "activity type",
    "activity",
    "type",
    "transaction",
    "side",
    "what",
];
const SYMBOL: &[&str] = &[
    "symbol",
    "ticker",
    "ticker symbol",
    "instrument",
    "symbol/cusip",
    "stock symbol",
    "stock",
    "security",
];
const NAME: &[&str] = &[
    "investment name",
    "security description",
    "security name",
    "fund name",
    "name",
    "investment",
    "fund",
    "company",
    "description",
];
const QTY: &[&str] = &[
    "quantity",
    "shares",
    "no. of shares",
    "number of shares",
    "shares/unit",
    "units",
    "qty",
];
const PRICE: &[&str] = &[
    "price",
    "share price",
    "price / share",
    "price per share",
    "t. price",
    "tradeprice",
    "unit price",
    "price/share",
];
const AMOUNT: &[&str] = &[
    "net amount",
    "amount",
    "total",
    "proceeds",
    "netcash",
    "total amount",
    "value",
];
const FEES: &[&str] = &[
    "commission",
    "fees",
    "fee",
    "fees & comm",
    "commission fees",
    "comm/fee",
    "ibcommission",
    "commissions",
    "fees and commissions",
    "currency conversion fee",
    "stamp duty",
    "stamp duty reserve tax",
    "transaction fee",
    "finra fee",
];
const ACCOUNT: &[&str] = &[
    "account name",
    "account",
    "account number",
    "clientaccountid",
];
const CURRENCY: &[&str] = &["currency (total)", "currency", "currencyprimary"];
const CLASS: &[&str] = &["asset category", "assetclass"];

impl Cols {
    fn of(row: &[String]) -> Self {
        let h: Vec<String> = row.iter().map(|c| head(c)).collect();
        let find = |names: &[&str]| names.iter().find_map(|n| h.iter().position(|x| x == n));
        Self {
            date: find(DATE),
            action: find(ACTION),
            symbol: find(SYMBOL),
            name: find(NAME),
            qty: find(QTY),
            price: find(PRICE),
            amount: find(AMOUNT),
            fees: h
                .iter()
                .enumerate()
                .filter(|(_, x)| FEES.contains(&x.as_str()))
                .map(|(i, _)| i)
                .collect(),
            account: find(ACCOUNT),
            currency: find(CURRENCY),
            class: find(CLASS),
        }
    }

    /// Whether these columns can hold a history.
    fn history(&self) -> bool {
        self.date.is_some()
            && self.action.is_some()
            && (self.amount.is_some() || self.qty.is_some())
    }
}

fn broker_of(header: &[String]) -> Broker {
    let h: Vec<String> = header.iter().map(|c| head(c)).collect();
    let has = |n: &str| h.iter().any(|x| x == n);
    if has("run date") && has("action") {
        Broker::Fidelity
    } else if has("fees & comm") {
        Broker::Schwab
    } else if has("trans code") && has("activity date") {
        Broker::Robinhood
    } else if has("transaction type") && has("investment name") {
        Broker::Vanguard
    } else if has("no. of shares") && (has("isin") || has("price / share")) {
        Broker::Trading212
    } else if has("tradeprice") || has("ibcommission") {
        Broker::InteractiveBrokers
    } else {
        Broker::Other
    }
}

/// A record before its words are understood.
struct Raw {
    date: String,
    action: String,
    symbol: String,
    name: String,
    qty: String,
    price: String,
    amount: String,
    fees: Vec<String>,
    account: String,
    currency: String,
    class: String,
}

fn record(c: &Cols, row: &[String], action: Option<&str>) -> Raw {
    let at = |i: Option<usize>| {
        i.and_then(|i| row.get(i))
            .map(|s| s.trim().to_owned())
            .unwrap_or_default()
    };
    Raw {
        date: at(c.date),
        action: action.map_or_else(|| at(c.action), str::to_owned),
        symbol: at(c.symbol),
        // Robinhood writes "Apple⏎CUSIP: 037833100".
        name: at(c.name)
            .lines()
            .next()
            .unwrap_or_default()
            .trim()
            .to_owned(),
        qty: at(c.qty),
        price: at(c.price),
        amount: at(c.amount),
        fees: c.fees.iter().map(|i| at(Some(*i))).collect(),
        account: at(c.account),
        currency: at(c.currency).to_uppercase(),
        class: at(c.class),
    }
}

/// The sections of an Interactive Brokers activity statement, each with its own header.
fn statement(rows: &[Vec<String>]) -> Vec<Raw> {
    let mut out = Vec::new();
    let mut cols: Option<(String, Cols)> = None;
    for r in rows {
        let (Some(section), Some(tag)) = (r.first(), r.get(1)) else {
            continue;
        };
        let rest = &r[2..];
        if tag == "Header" {
            cols = Some((section.clone(), Cols::of(rest)));
            continue;
        }
        if tag != "Data" {
            continue;
        }
        let Some((_, c)) = cols.as_ref().filter(|(s, _)| s == section) else {
            continue;
        };
        let words = |i: Option<usize>| i.and_then(|i| rest.get(i)).cloned().unwrap_or_default();
        // "Total" rows repeat what the rows above said.
        if rest.iter().any(|x| x.starts_with("Total")) {
            continue;
        }
        match section.as_str() {
            "Trades" if rest.first().is_some_and(|x| x == "Order") => {
                let raw = record(c, rest, Some(""));
                let action = if raw.qty.trim_start().starts_with('-') {
                    "Sell"
                } else {
                    "Buy"
                };
                out.push(Raw {
                    action: action.into(),
                    ..raw
                });
            }
            "Dividends" | "Withholding Tax" | "Corporate Actions" => {
                let text = words(c.name);
                let action = match section.as_str() {
                    "Dividends" => "Dividend",
                    "Withholding Tax" => "Withholding tax",
                    _ => text.as_str(),
                };
                let raw = record(c, rest, Some(action));
                out.push(Raw {
                    // "VTI(US9229087690) Cash Dividend USD 0.9 per Share"
                    symbol: text.split('(').next().unwrap_or_default().trim().to_owned(),
                    name: String::new(),
                    ..raw
                });
            }
            "Deposits & Withdrawals" | "Interest" | "Fees" => {
                let action = match section.as_str() {
                    "Interest" => "Interest",
                    "Fees" => "Fee",
                    _ => "Transfer",
                };
                let raw = record(c, rest, Some(action));
                out.push(Raw {
                    name: String::new(),
                    ..raw
                });
            }
            _ => {}
        }
    }
    out
}

/// The day of a date cell: "12/20/2024 as of 12/19/2024", "2024-03-05, 10:31:22", "20240305;103122".
fn day_text(s: &str) -> &str {
    let s = s.trim();
    let s = s.split(" as of ").next().unwrap_or(s);
    s.split([',', ';']).next().unwrap_or(s).trim()
}

/// The date format most rows can be read in. US brokers write the month first; for others `day_first` decides when
/// both readings work.
fn date_format(cells: &[&str], broker: Broker, day_first: bool) -> Option<DateFormat> {
    let month_first = match broker {
        Broker::Fidelity | Broker::Schwab | Broker::Vanguard | Broker::Robinhood => true,
        _ => !day_first,
    };
    let order = if month_first {
        [DateFormat::Mdy, DateFormat::Dmy]
    } else {
        [DateFormat::Dmy, DateFormat::Mdy]
    };
    let mut best: Option<(DateFormat, usize)> = None;
    for f in [DateFormat::Ymd]
        .into_iter()
        .chain(order)
        .chain([DateFormat::DmyDot, DateFormat::DMonY])
    {
        let n = cells.iter().filter(|c| parse_date(c, f).is_some()).count();
        if n > best.map_or(0, |b| b.1) {
            best = Some((f, n));
        }
    }
    best.map(|b| b.0)
}

/// What the words of a row mean, before its figures are looked at.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Word {
    Buy,
    Sell,
    Dividend,
    Interest,
    ReinvestShares,
    Fee,
    Cash,
    Withdraw,
    Split,
    SplitOld,
    Shares,
    Sweep,
    Option,
    Unknown,
}

fn word(action: &str) -> Word {
    let a = action.trim().to_lowercase();
    match a.as_str() {
        // Robinhood's codes, and single letters of other exports.
        "cdiv" | "mdiv" | "div" => return Word::Dividend,
        "ach" | "rtp" | "wire" | "eft" => return Word::Cash,
        "spl" | "spr" => return Word::Split,
        "int" | "mint" | "slip" | "gdbp" => return Word::Interest,
        "gold" | "dfee" | "afee" | "dtax" => return Word::Fee,
        "acati" | "acato" | "rec" | "itrf" => return Word::Shares,
        "bto" | "sto" | "btc" | "stc" | "oexp" | "oasgn" | "ocas" => return Word::Option,
        "b" => return Word::Buy,
        "s" => return Word::Sell,
        _ => {}
    }
    let starts = |w: &[&str]| w.iter().any(|w| a.starts_with(w));
    let has = |w: &[&str]| w.iter().any(|w| a.contains(w));
    // The first word decides: fund names carry "dividend", "tax" and "income" too.
    if has(&["to open", "to close", "option", "expired", "assigned"]) {
        return Word::Option;
    }
    if starts(&["sweep"]) {
        return Word::Sweep;
    }
    if starts(&["stock split close"]) {
        return Word::SplitOld;
    }
    if starts(&[
        "you bought",
        "bought",
        "buy",
        "purchase",
        "market buy",
        "limit buy",
        "stop buy",
        "stop limit buy",
    ]) {
        return Word::Buy;
    }
    if starts(&[
        "you sold",
        "sold",
        "sell",
        "redemption",
        "market sell",
        "limit sell",
        "stop sell",
        "stop limit sell",
    ]) {
        return Word::Sell;
    }
    if starts(&["reinvest dividend"]) || (starts(&["qual div", "div"]) && has(&["reinvest"])) {
        return Word::Dividend;
    }
    if starts(&["reinvest"]) {
        return Word::ReinvestShares;
    }
    if starts(&[
        "dividend",
        "qualified div",
        "non-qualified div",
        "cash div",
        "special div",
        "pr yr",
        "ordinary div",
        "capital gain",
        "long term cap",
        "short term cap",
        "long-term cap",
        "short-term cap",
    ]) {
        return Word::Dividend;
    }
    if has(&["split"]) {
        return Word::Split;
    }
    if has(&["tax"]) {
        return Word::Fee;
    }
    if has(&["interest", "lending"]) {
        return Word::Interest;
    }
    if has(&["fee", "commission", "charge"]) {
        return Word::Fee;
    }
    if starts(&["withdraw"]) {
        return Word::Withdraw;
    }
    if starts(&["distribution"]) {
        // Fidelity's word for the shares a split adds; without shares it is a fund paying out.
        return Word::Split;
    }
    if has(&["exchange in", "contribution"]) {
        return Word::Buy;
    }
    if has(&["exchange out"]) {
        return Word::Sell;
    }
    if has(&["(incoming)", "security transfer", "shares transferred"]) {
        return Word::Shares;
    }
    if has(&[
        "deposit",
        "funds",
        "transfer",
        "wire",
        "moneylink",
        "journal",
        "rollover",
        "withdraw",
        "cash",
    ]) {
        return Word::Cash;
    }
    Word::Unknown
}

/// "10 for 1", "3-for-2", "1:10": new shares per old one.
fn ratio_in(text: &str) -> Option<Decimal> {
    let t = text
        .to_lowercase()
        .replace("-for-", " for ")
        .replace(':', " for ");
    let words: Vec<&str> = t.split_whitespace().collect();
    words.windows(3).find_map(|w| {
        let new: Decimal = w[0].trim_matches('(').parse().ok()?;
        let old: Decimal = w[2].trim_matches([')', ',', '.']).parse().ok()?;
        (w[1] == "for" && new > Decimal::ZERO && old > Decimal::ZERO).then(|| normalize(new / old))
    })
}

/// The ticker in the words of a row: "YOU BOUGHT VANGUARD TOTAL STK MKT (VTI) (Cash)".
fn symbol_of(raw: &str) -> Option<String> {
    let s = raw.trim().trim_start_matches('$').to_uppercase();
    (!s.is_empty()
        && s.len() <= 32
        && s != "--"
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || ".-/".contains(c)))
    .then(|| s.replace('/', "."))
}

/// Words of a security's name that stay in capitals.
const CAPITALS: &[&str] = &[
    "ETF", "ETN", "US", "USA", "UK", "EU", "MSCI", "FTSE", "NYSE", "REIT", "ADR", "TIPS", "AI",
    "II", "III", "IV", "PLC", "LP", "LLC", "NV", "SA", "AG", "SE", "AT&T", "IBM", "CVS", "UPS",
];

/// Brokers write names in capitals: "NVIDIA CORP" reads better as "Nvidia Corp". A name with small letters is kept.
fn tidy_name(name: &str) -> String {
    if name.chars().any(char::is_lowercase) {
        return name.to_owned();
    }
    name.split_whitespace()
        .map(|w| {
            if CAPITALS.contains(&w) || w.chars().any(|c| c.is_ascii_digit()) {
                return w.to_owned();
            }
            let mut start = true;
            w.chars()
                .map(|c| {
                    let keep = start;
                    start = !c.is_alphanumeric();
                    if keep {
                        c
                    } else {
                        c.to_lowercase().next().unwrap_or(c)
                    }
                })
                .collect()
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// Whether a symbol names an option contract ("-AAPL240119C150", "AAPL 01/19/2024 150.00 C").
fn is_option(symbol: &str, class: &str, name: &str) -> bool {
    let s = symbol.trim();
    let n = name.to_uppercase();
    s.starts_with('-')
        || class.to_lowercase().contains("option")
        || n.starts_with("CALL ")
        || n.starts_with("PUT ")
        || (s.contains(' ') && s.chars().any(|c| c.is_ascii_digit()))
}

/// Reads a broker's history file. `day_first`: how the person writes dates, for files that could be read both ways.
pub fn read(bytes: &[u8], day_first: bool, opts: &ImportOptions<'_>) -> Result<BrokerFile> {
    opts.check_size(bytes.len())?;
    let (text, _) = decode(bytes);
    let rows = read_rows(&text, opts)?;
    let (broker, raws) = if rows
        .iter()
        .any(|r| r.len() > 3 && r[0] == "Trades" && r[1] == "Header")
    {
        (Broker::InteractiveBrokers, statement(&rows))
    } else {
        let Some((at, cols)) = rows
            .iter()
            .enumerate()
            .map(|(i, r)| (i, Cols::of(r)))
            .find(|(_, c)| c.history())
        else {
            let holdings = rows.iter().take(20).any(|r| {
                let c = Cols::of(r);
                c.symbol.is_some() && c.qty.is_some()
            });
            return Err(FinanceError::parse(if holdings {
                "This file lists what you hold now, not what you did. Download your broker’s activity or history instead."
            } else {
                "No history was found in this file. It needs a row of column names with at least a date, an action and an amount."
            }));
        };
        let broker = broker_of(&rows[at]);
        let raws = rows[at + 1..]
            .iter()
            // Notes under the table are one long cell.
            .filter(|r| r.iter().filter(|c| !c.is_empty()).count() >= 3)
            .map(|r| record(&cols, r, None))
            .collect();
        (broker, raws)
    };
    let days: Vec<&str> = raws.iter().map(|r| day_text(&r.date)).collect();
    let format = date_format(&days, broker, day_first);
    let comma = detect_decimal_comma(
        raws.iter()
            .flat_map(|r| [r.amount.as_str(), r.price.as_str()])
            // Whole numbers say nothing about the separator.
            .filter(|s| s.contains([',', '.'])),
    );
    let mut out: Vec<BrokerRow> = Vec::with_capacity(raws.len());
    let mut accounts: Vec<String> = Vec::new();
    let mut closed: Option<Decimal> = None;
    for r in &raws {
        let date = format.and_then(|f| parse_date(day_text(&r.date), f));
        // Totals under the table have words where the date is.
        if date.is_none() && (r.date.is_empty() || !r.date.chars().any(|c| c.is_ascii_digit())) {
            continue;
        }
        if !r.account.is_empty() && !accounts.contains(&r.account) {
            accounts.push(r.account.clone());
        }
        let mut row = understand(r, date, comma);
        // Trading 212 writes a split as the old shares leaving and the new ones arriving.
        match word(&r.action) {
            Word::SplitOld => {
                closed = row.qty.map(|q| q.abs()).filter(|q| !q.is_zero());
                continue;
            }
            Word::Split => {
                if let (Some(old), Some(new)) = (closed.take(), row.qty) {
                    row.ratio = Some(normalize(new.abs() / old));
                    row.kind = Some(BrokerKind::Split);
                    row.problem = None;
                }
            }
            _ => {}
        }
        out.push(row);
    }
    if out.is_empty() {
        return Err(FinanceError::parse(
            "This file has column names but no rows under them.",
        ));
    }
    // Brokers list the newest first. Within a day the file's own order is kept, turned the same way.
    let first = out.iter().find_map(|r| r.date);
    let last = out.iter().rev().find_map(|r| r.date);
    if first > last && broker != Broker::InteractiveBrokers {
        out.reverse();
    }
    out.sort_by_key(|r| r.date.unwrap_or(NaiveDate::MAX));
    settle_reinvestments(&mut out);
    for (i, r) in out.iter_mut().enumerate() {
        r.idx = i;
    }
    Ok(BrokerFile {
        broker,
        rows: out,
        accounts,
    })
}

fn understand(r: &Raw, date: Option<NaiveDate>, comma: bool) -> BrokerRow {
    let number = |s: &str| -> Option<Decimal> {
        // Robinhood marks the shares a reverse split takes with an S: "10S".
        let s = s.trim().trim_end_matches(['S', 's']);
        parse_amount(s, comma).ok()
    };
    let w = word(&r.action);
    let qty = number(&r.qty).filter(|q| !q.is_zero());
    let price = number(&r.price).filter(|p| !p.is_zero()).map(|p| p.abs());
    let cash = number(&r.amount);
    let fees: Decimal = r
        .fees
        .iter()
        .filter_map(|f| number(f))
        .map(|f| f.abs())
        .sum();
    let mut out = BrokerRow {
        idx: 0,
        date,
        action: r.action.split_whitespace().collect::<Vec<_>>().join(" "),
        kind: None,
        symbol: symbol_of(&r.symbol),
        name: tidy_name(&r.name),
        account: r.account.clone(),
        qty: qty.map(|q| q.abs()),
        price,
        amount: cash.unwrap_or_default().abs(),
        fees,
        ratio: None,
        currency: (r.currency.len() == 3).then(|| r.currency.clone()),
        problem: None,
    };
    let no = |mut o: BrokerRow, why: &str| {
        o.problem = Some(why.to_owned());
        o
    };
    if date.is_none() {
        return no(out, "The date could not be read.");
    }
    if w == Word::Option || is_option(&r.symbol, &r.class, &r.name) {
        return no(out, "Options are not kept in Investments.");
    }
    let sweep = out
        .symbol
        .as_deref()
        .is_some_and(|s| SWEEP.iter().any(|k| s == *k || s.starts_with("CORE")));
    let shares = qty.unwrap_or_default();
    let kind = match w {
        Word::Sweep => return no(out, "Cash moved inside the account."),
        Word::ReinvestShares | Word::Buy | Word::Sell if sweep => {
            return no(out, "Cash moved inside the account.");
        }
        Word::Buy if qty.is_none() => {
            // "Contribution" without shares is money put in.
            if out.symbol.is_none() && !out.amount.is_zero() {
                BrokerKind::Deposit
            } else {
                return no(out, "The number of shares is missing.");
            }
        }
        Word::Buy => BrokerKind::Buy,
        Word::Sell if qty.is_none() => return no(out, "The number of shares is missing."),
        Word::Sell => BrokerKind::Sell,
        Word::ReinvestShares if qty.is_none() => BrokerKind::Dividend,
        Word::ReinvestShares => BrokerKind::Reinvest,
        Word::Split if qty.is_none() && !out.amount.is_zero() => BrokerKind::Dividend,
        Word::Split => {
            out.ratio = ratio_in(&r.action).or_else(|| ratio_in(&r.name));
            // The shares a split adds or takes away keep their sign.
            out.qty = qty;
            out.price = None;
            out.amount = Decimal::ZERO;
            if out.ratio.is_none() && qty.is_none() {
                return no(out, "The file does not say how the shares were split.");
            }
            BrokerKind::Split
        }
        Word::Dividend => BrokerKind::Dividend,
        // Interest charged on a loan is a cost.
        Word::Interest if cash.is_some_and(|c| c < Decimal::ZERO) => BrokerKind::Fee,
        Word::Interest => BrokerKind::Interest,
        // Tax given back.
        Word::Fee
            if cash.is_some_and(|c| c > Decimal::ZERO)
                && r.action.to_lowercase().contains("tax") =>
        {
            BrokerKind::Interest
        }
        Word::Fee => BrokerKind::Fee,
        Word::Shares | Word::Cash if !shares.is_zero() && out.symbol.is_some() && !sweep => {
            if shares < Decimal::ZERO {
                return no(
                    out,
                    "Shares moved to another broker. Add this by hand if you want it here.",
                );
            }
            if price.is_none() && out.amount.is_zero() {
                return no(
                    out,
                    "Shares moved in without what they cost. Use “Add what you own” for them.",
                );
            }
            BrokerKind::Opening
        }
        Word::Withdraw => BrokerKind::Withdraw,
        Word::Cash | Word::Shares => {
            if cash.is_some_and(|c| c < Decimal::ZERO) {
                BrokerKind::Withdraw
            } else {
                BrokerKind::Deposit
            }
        }
        Word::Unknown | Word::Option | Word::SplitOld => {
            return no(out, "Investments has no place for this kind of entry.");
        }
    };
    let trade = matches!(
        kind,
        BrokerKind::Buy | BrokerKind::Sell | BrokerKind::Reinvest | BrokerKind::Opening
    );
    let needs_symbol = trade || matches!(kind, BrokerKind::Dividend | BrokerKind::Split);
    if needs_symbol && out.symbol.is_none() {
        return no(out, "There is no ticker on this row.");
    }
    if trade {
        let q = shares.abs();
        let by_price = price.map(|p| normalize(p * q));
        // Brokers round a price to four places, so shares times price can miss the total by a little.
        let same = |a: Decimal, b: Decimal| {
            (a - b).abs() <= Decimal::new(1, 2).max(b / Decimal::from(10_000))
        };
        let total = out.amount;
        // The amount is what moved in cash, fees included, unless shares times price says it is the trade alone.
        let net = if kind == BrokerKind::Sell {
            total + fees
        } else {
            total - fees
        };
        out.amount = match by_price {
            Some(g) if total.is_zero() => g,
            Some(g) if !fees.is_zero() && same(total, g) && !same(net, g) => total,
            _ => net,
        };
        if out.amount <= Decimal::ZERO && by_price.is_none() {
            return no(out, "There is no price or amount on this row.");
        }
        // A price in another currency (pence, dollars) than the total: the total is what was paid.
        let unit = normalize(out.amount / q);
        out.price = match price {
            Some(p) if (p - unit).abs() * Decimal::from(50) <= p => Some(p),
            _ => Some(unit),
        };
    } else if kind != BrokerKind::Split {
        // A fee may sit in the fee column alone.
        if out.amount.is_zero() && kind == BrokerKind::Fee {
            out.amount = fees;
        }
        out.fees = Decimal::ZERO;
        out.qty = None;
        out.price = None;
        if out.amount.is_zero() {
            return no(out, "There is no amount on this row.");
        }
    }
    if matches!(kind, BrokerKind::Deposit | BrokerKind::Withdraw) {
        out.symbol = None;
    }
    out.kind = Some(kind);
    out
}

/// Brokers write a reinvested dividend as two rows: the cash that came in and the shares it bought. Kept as a
/// dividend and a buy, so the dividend counts once; without the cash row the shares are a reinvested dividend.
fn settle_reinvestments(rows: &mut [BrokerRow]) {
    let mut used = vec![false; rows.len()];
    for i in 0..rows.len() {
        if rows[i].kind != Some(BrokerKind::Reinvest) {
            continue;
        }
        let paid = rows[i].amount + rows[i].fees;
        let near = |d: Option<NaiveDate>| {
            d.zip(rows[i].date)
                .is_some_and(|(a, b)| (a - b).num_days().abs() <= 5)
        };
        let cash = (0..rows.len()).find(|&k| {
            !used[k]
                && rows[k].kind == Some(BrokerKind::Dividend)
                && rows[k].symbol == rows[i].symbol
                && rows[k].account == rows[i].account
                && near(rows[k].date)
                && (rows[k].amount - paid).abs() <= Decimal::new(1, 2)
        });
        if let Some(k) = cash {
            used[k] = true;
            rows[i].kind = Some(BrokerKind::Buy);
        }
    }
}

#[cfg(test)]
#[path = "broker_tests.rs"]
mod tests;
