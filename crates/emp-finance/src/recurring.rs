//! Recurring-transaction and subscription detection (§15.4).

use std::collections::BTreeMap;

use chrono::{Duration, NaiveDate};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};

use crate::calendar::HolidayCalendar;
use crate::money::{median, to_f64};
use crate::payee::payee_key;
use crate::period::{YearMonth, add_months_anchored};

/// A detected cadence.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Cadence {
    /// Every 7 days (±1).
    Weekly,
    /// Every 14 days (±2).
    Biweekly,
    /// Twice a month on two set days ("the 15th and the last day"), as many employers pay. Never found by its interval:
    /// 24 payments a year are 15.2 days apart, which reads as every two weeks ([`twice_a_month`]).
    SemiMonthly,
    /// Every 30.44 days (±3).
    Monthly,
    /// Every 91.31 days (±7).
    Quarterly,
    /// Every 365.25 days (±10).
    Yearly,
}

impl Cadence {
    /// All cadences in table order.
    pub const ALL: [Cadence; 6] = [
        Cadence::Weekly,
        Cadence::Biweekly,
        Cadence::SemiMonthly,
        Cadence::Monthly,
        Cadence::Quarterly,
        Cadence::Yearly,
    ];

    /// Nominal interval in days.
    pub fn days(self) -> f64 {
        match self {
            Cadence::Weekly => 7.0,
            Cadence::Biweekly => 14.0,
            Cadence::SemiMonthly => 15.22,
            Cadence::Monthly => 30.44,
            Cadence::Quarterly => 91.31,
            Cadence::Yearly => 365.25,
        }
    }

    /// Tolerance in days.
    pub fn tolerance(self) -> f64 {
        match self {
            Cadence::Weekly => 1.0,
            Cadence::Biweekly => 2.0,
            Cadence::SemiMonthly => 3.0,
            Cadence::Monthly => 3.0,
            Cadence::Quarterly => 7.0,
            Cadence::Yearly => 10.0,
        }
    }

    /// Occurrences per year.
    pub fn per_year(self) -> Decimal {
        Decimal::from(match self {
            Cadence::Weekly => 52,
            Cadence::Biweekly => 26,
            Cadence::SemiMonthly => 24,
            Cadence::Monthly => 12,
            Cadence::Quarterly => 4,
            Cadence::Yearly => 1,
        })
    }

    /// Advances `d` by one period: days for weekly cadences, calendar months (anchored on `anchor_day`) otherwise. Twice a
    /// month needs its two days ([`MonthDays::next_after`]); here it is half a month.
    pub fn advance(self, d: NaiveDate, anchor_day: u32) -> NaiveDate {
        match self {
            Cadence::Weekly => d + Duration::days(7),
            Cadence::Biweekly => d + Duration::days(14),
            Cadence::SemiMonthly => d + Duration::days(15),
            Cadence::Monthly => add_months_anchored(d, 1, anchor_day),
            Cadence::Quarterly => add_months_anchored(d, 3, anchor_day),
            Cadence::Yearly => add_months_anchored(d, 12, anchor_day),
        }
    }

    /// Minimum occurrences needed (2 for yearly, otherwise 3).
    pub fn min_occurrences(self) -> usize {
        if self == Cadence::Yearly { 2 } else { 3 }
    }
}

/// Annual cost of a recurring amount.
pub fn annual_cost(amount: Decimal, cadence: Cadence) -> Decimal {
    amount * cadence.per_year()
}

/// The two days of a month something is paid on; 31 is the last day of the month.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MonthDays(pub u32, pub u32);

impl MonthDays {
    /// The first of its days after `d`.
    #[must_use]
    pub fn next_after(self, d: NaiveDate) -> NaiveDate {
        let mut m = YearMonth::of(d);
        for _ in 0..3 {
            for day in [self.0, self.1] {
                let x = m.day_clamped(day);
                if x > d {
                    return x;
                }
            }
            m = m.plus_months(1);
        }
        d + Duration::days(15)
    }

    /// `FREQ=MONTHLY;BYMONTHDAY=15,-1`.
    #[must_use]
    pub fn rrule(self) -> String {
        let day = |d: u32| {
            if d >= 31 {
                "-1".to_owned()
            } else {
                d.to_string()
            }
        };
        format!("FREQ=MONTHLY;BYMONTHDAY={},{}", day(self.0), day(self.1))
    }
}

/// The two days of the month a series falls on, when it is paid twice a month: about two payments in every month over at
/// least three, each within three days before a set day (a payday on a weekend is paid on the Friday) or one day after.
/// Something paid every two weeks drifts through the month and does not fit.
#[must_use]
pub fn twice_a_month(dates: &[NaiveDate]) -> Option<MonthDays> {
    let (first, last) = (dates.first()?, dates.last()?);
    let months = YearMonth::of(*first).months_until(YearMonth::of(*last)) + 1;
    if dates.len() < 5 || months < 3 {
        return None;
    }
    // Nearly always fourteen days apart: every two weeks, even while it still falls near the same two days.
    let fortnights = dates
        .windows(2)
        .filter(|w| (w[1] - w[0]).num_days() == 14)
        .count();
    if fortnights * 10 >= (dates.len() - 1) * 7 {
        return None;
    }
    // How far `d` is before (positive) or after the nearest `day` of a month.
    let gap = |d: NaiveDate, day: u32| -> i64 {
        [-1, 0, 1]
            .into_iter()
            .map(|k| (YearMonth::of(d).plus_months(k).day_clamped(day) - d).num_days())
            .min_by_key(|g| g.abs())
            .unwrap_or(99)
    };
    let fits = |d: NaiveDate, day: u32| (-1..=3).contains(&gap(d, day));
    // The most usual days are tried first: of several that fit, the one most payments land on exactly.
    let mut best: Option<(usize, MonthDays)> = None;
    for a in 1..=28u32 {
        for b in (a + 10).max(12)..=31u32 {
            // Days 29 and 30 are written as the last day when a short month pays on its last.
            if b.abs_diff(a) > 20 || !(dates.iter().all(|d| fits(*d, a) || fits(*d, b))) {
                continue;
            }
            // One payment for each of the two days, in turn.
            let turn: Vec<bool> = dates
                .iter()
                .map(|d| gap(*d, a).abs() < gap(*d, b).abs())
                .collect();
            if turn.windows(2).any(|w| w[0] == w[1]) {
                continue;
            }
            let exact = dates
                .iter()
                .filter(|d| gap(**d, a) == 0 || gap(**d, b) == 0)
                .count();
            if best.is_none_or(|(n, _)| exact > n || (exact == n && b == 31)) {
                best = Some((exact, MonthDays(a, b)));
            }
        }
    }
    // Half of the payments on the day itself: a two-week series over a few months never gets there.
    best.filter(|(n, _)| n * 2 >= dates.len()).map(|(_, d)| d)
}

/// The amount something costs now and, when it changed, what it cost before: the level of the last payments against the
/// level before the last change. Charges within 2% of each other are one level, and a level counts once it was paid
/// twice (or is the newest one). `None` for the change when it is older than a year of payments or the amounts are
/// different every time.
#[must_use]
pub fn price_level(rows: &[(NaiveDate, Decimal)]) -> (Decimal, Option<PriceChange>) {
    let near = |a: Decimal, b: Decimal| (a - b).abs() <= a.abs() * Decimal::new(2, 2);
    let mut levels: Vec<(NaiveDate, Decimal, usize)> = Vec::new();
    for (d, a) in rows {
        match levels.last_mut() {
            Some((_, level, n)) if near(*level, *a) => {
                *level = *a;
                *n += 1;
            }
            _ => levels.push((*d, *a, 1)),
        }
    }
    let Some((since, now, times)) = levels.last().copied() else {
        return (Decimal::ZERO, None);
    };
    let changed = levels
        .len()
        .checked_sub(2)
        .and_then(|i| levels.get(i))
        .filter(|(_, was, n)| *n >= 2 && (now - *was).abs() > Decimal::new(50, 2))
        .filter(|_| {
            rows.last()
                .is_some_and(|(d, _)| *d - since <= Duration::days(366))
        })
        // Something that costs another amount every time has no price to rise.
        .filter(|_| levels.len() <= 1 + rows.len() / 3)
        .map(|(_, was, _)| PriceChange {
            from: *was,
            to: now,
        });
    let amounts: Vec<Decimal> = rows.iter().map(|(_, a)| *a).collect();
    // One new charge may be a slip or the new price: until it is charged again the usual amount stands.
    let amount = if times >= 2 {
        now
    } else {
        median(&amounts).unwrap_or(now)
    };
    (amount, changed)
}

/// A transaction considered for detection.
#[derive(Debug, Clone, PartialEq)]
pub struct RecurringTxn {
    /// Row id.
    pub id: String,
    /// Date.
    pub date: NaiveDate,
    /// Signed amount.
    pub amount: Decimal,
    /// Normalised payee.
    pub payee: String,
}

/// Kind suggestion for `finance_recurring_accept`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RecurringKind {
    /// A bill (rent, utilities, insurance, loans).
    Bill,
    /// A subscription service.
    Subscription,
    /// Recurring income.
    Income,
}

/// A price change between the previous typical amount and the latest charge.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PriceChange {
    /// What it cost before the last change.
    pub from: Decimal,
    /// Latest amount.
    pub to: Decimal,
}

/// A detected recurring series (IPC `finance_recurring_detect` row plus diagnostics).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecurringCandidate {
    /// Display payee (first spelling seen).
    pub payee: String,
    /// Cadence.
    pub cadence: Cadence,
    /// Signed amount it costs now ([`price_level`]).
    pub amount: Decimal,
    /// Most recent amount.
    pub latest_amount: Decimal,
    /// Amount coefficient of variation ≥ 0.10.
    pub variable: bool,
    /// Last occurrence.
    pub last_date: NaiveDate,
    /// Next due date, shifted to a business day.
    pub next_due: NaiveDate,
    /// The two days of a [`Cadence::SemiMonthly`] series.
    #[serde(skip)]
    pub days: Option<MonthDays>,
    /// `0.5·interval_fit + 0.3·amount_fit + 0.2·min(n/6, 1)`.
    pub confidence: f64,
    /// Member rows, oldest first.
    pub row_ids: Vec<String>,
    /// Price change, if flagged.
    pub price_change: Option<PriceChange>,
    /// Suggested kind.
    pub kind: RecurringKind,
    /// Annual cost (absolute).
    pub annual_cost: Decimal,
}

/// Minimum confidence for a candidate to be shown.
pub const MIN_CONFIDENCE: f64 = 0.6;

const SUBSCRIPTION_HINTS: &[&str] = &[
    "netflix",
    "spotify",
    "hulu",
    "disney",
    "apple.com",
    "icloud",
    "youtube",
    "prime",
    "adobe",
    "dropbox",
    "microsoft",
    "google",
    "patreon",
    "audible",
    "peloton",
    "hbo",
    "paramount",
    "max.com",
    "nytimes",
    "substack",
    "github",
    "openai",
    "notion",
    "chatgpt",
    "gym",
    "fitness",
    "xbox",
    "playstation",
    "nintendo",
    "crunchyroll",
    "duolingo",
    "1password",
];

fn stats(values: &[f64]) -> (f64, f64) {
    let n = values.len() as f64;
    let mean = values.iter().sum::<f64>() / n;
    let var = values.iter().map(|v| (v - mean).powi(2)).sum::<f64>() / n;
    (mean, var.sqrt())
}

/// Detects recurring series. Groups are formed by normalised payee and sign. When `today` is given, series
/// whose next occurrence is more than one full period overdue are treated as ended and dropped.
pub fn detect(
    txns: &[RecurringTxn],
    calendar: &HolidayCalendar,
    today: Option<NaiveDate>,
) -> Vec<RecurringCandidate> {
    let mut groups: BTreeMap<(String, bool), Vec<&RecurringTxn>> = BTreeMap::new();
    for t in txns.iter().filter(|t| !t.amount.is_zero()) {
        groups
            .entry((payee_key(&t.payee), t.amount > Decimal::ZERO))
            .or_default()
            .push(t);
    }
    let mut out = Vec::new();
    for ((_, positive), mut g) in groups {
        g.sort_by(|a, b| a.date.cmp(&b.date).then_with(|| a.id.cmp(&b.id)));
        if g.len() < 2 {
            continue;
        }
        let intervals: Vec<f64> = g
            .windows(2)
            .map(|w| (w[1].date - w[0].date).num_days() as f64)
            .collect();
        let mut sorted = intervals.clone();
        sorted.sort_by(f64::total_cmp);
        let mid = sorted.len() / 2;
        let med = if sorted.len() % 2 == 1 {
            sorted[mid]
        } else {
            (sorted[mid - 1] + sorted[mid]) / 2.0
        };
        let days = (12.0..=19.0)
            .contains(&med)
            .then(|| twice_a_month(&g.iter().map(|t| t.date).collect::<Vec<_>>()))
            .flatten();
        let Some(cadence) = days.map(|_| Cadence::SemiMonthly).or_else(|| {
            Cadence::ALL
                .into_iter()
                .filter(|c| *c != Cadence::SemiMonthly)
                .find(|c| (med - c.days()).abs() <= c.tolerance())
        }) else {
            continue;
        };
        if g.len() < cadence.min_occurrences() {
            continue;
        }
        let interval_fit = intervals
            .iter()
            .filter(|i| (**i - cadence.days()).abs() <= cadence.tolerance())
            .count() as f64
            / intervals.len() as f64;
        let (typical, price_change) =
            price_level(&g.iter().map(|t| (t.date, t.amount)).collect::<Vec<_>>());
        // A plain price rise does not make the amount a varying one: the payments since it count.
        let since = price_change.as_ref().map_or(0, |p| {
            g.iter()
                .rposition(|t| (t.amount - p.to).abs() > p.to.abs() * Decimal::new(2, 2))
                .map_or(0, |i| i + 1)
        });
        let abs: Vec<f64> = g[since..].iter().map(|t| to_f64(t.amount.abs())).collect();
        let (mean, sd) = stats(&abs);
        let cv = if mean > 0.0 { sd / mean } else { 1.0 };
        let amount_fit = (1.0 - cv / 0.10).clamp(0.0, 1.0);
        let confidence =
            0.5 * interval_fit + 0.3 * amount_fit + 0.2 * (g.len() as f64 / 6.0).min(1.0);
        if confidence < MIN_CONFIDENCE {
            continue;
        }
        let last = g[g.len() - 1];
        let anchor = chrono::Datelike::day(&last.date);
        let step =
            |d: NaiveDate| days.map_or_else(|| cadence.advance(d, anchor), |m| m.next_after(d));
        // A payday paid early (the Friday before) is still the same payday: the next one comes after it.
        let raw_next = match days {
            Some(m) => {
                let next = m.next_after(last.date);
                if (next - last.date).num_days() <= 3 {
                    m.next_after(next)
                } else {
                    next
                }
            }
            None => step(last.date),
        };
        if let Some(today) = today
            && step(raw_next) < today
        {
            continue;
        }
        let next_due = calendar.next_business_day_on_or_after(raw_next);
        let key = payee_key(&last.payee);
        let kind = if positive {
            RecurringKind::Income
        } else if SUBSCRIPTION_HINTS.iter().any(|h| key.contains(h))
            || (cv < 0.10
                && matches!(cadence, Cadence::Monthly | Cadence::Yearly)
                && typical.abs() <= Decimal::from(30))
        {
            RecurringKind::Subscription
        } else {
            RecurringKind::Bill
        };
        out.push(RecurringCandidate {
            payee: g[0].payee.clone(),
            cadence,
            amount: typical,
            latest_amount: last.amount,
            variable: cv >= 0.10,
            last_date: last.date,
            next_due,
            days,
            confidence: (confidence * 1000.0).round() / 1000.0,
            row_ids: g.iter().map(|t| t.id.clone()).collect(),
            price_change,
            kind,
            annual_cost: annual_cost(typical.abs(), cadence),
        });
    }
    out.sort_by(|a, b| {
        b.confidence
            .total_cmp(&a.confidence)
            .then_with(|| a.payee.cmp(&b.payee))
    });
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rt(id: usize, payee: &str, date: NaiveDate, amount: &str) -> RecurringTxn {
        RecurringTxn {
            id: id.to_string(),
            date,
            amount: amount.parse().unwrap(),
            payee: payee.into(),
        }
    }

    fn ymd(y: i32, m: u32, d: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(y, m, d).unwrap()
    }

    #[test]
    fn monthly_subscription_with_price_change() {
        let mut t = Vec::new();
        for (i, m) in (1..=6).enumerate() {
            let amt = if m == 6 { "-17.99" } else { "-15.49" };
            t.push(rt(i, "Netflix.com", ymd(2026, m, 3), amt));
        }
        t.push(rt(99, "Random Store", ymd(2026, 2, 9), "-30"));
        let cal = HolidayCalendar::us_federal(2026..=2026);
        let found = detect(&t, &cal, Some(ymd(2026, 6, 20)));
        assert_eq!(found.len(), 1);
        let c = &found[0];
        assert_eq!(c.cadence, Cadence::Monthly);
        assert_eq!(c.kind, RecurringKind::Subscription);
        assert_eq!(c.amount, "-15.49".parse().unwrap());
        assert_eq!(
            c.price_change,
            Some(PriceChange {
                from: "-15.49".parse().unwrap(),
                to: "-17.99".parse().unwrap()
            })
        );
        // 2026-07-03 is the observed Independence Day holiday (Friday) → Monday 07-06.
        assert_eq!(c.next_due, ymd(2026, 7, 6));
        assert!(c.confidence > 0.8, "{}", c.confidence);
        assert_eq!(c.annual_cost, "185.88".parse().unwrap());
    }

    fn pay(id: usize, y: i32, m: u32, day: u32) -> RecurringTxn {
        rt(
            id,
            "Acme Corp Payroll",
            YearMonth::new(y, m).unwrap().day_clamped(day),
            "2600.00",
        )
    }

    #[test]
    fn pay_on_the_15th_and_the_last_day_is_24_paychecks_a_year() {
        let t: Vec<RecurringTxn> = (1..=12)
            .flat_map(|m| {
                [
                    pay(m as usize * 2, 2026, m, 15),
                    pay(m as usize * 2 + 1, 2026, m, 30),
                ]
            })
            .take(23)
            .collect();
        let cal = HolidayCalendar::weekends_only();
        let c = detect(&t, &cal, Some(ymd(2026, 12, 24))).remove(0);
        assert_eq!(c.cadence, Cadence::SemiMonthly);
        // February pays on its last day, so the second day is 30 or the last: 30 is what most months show.
        assert_eq!(c.days.unwrap().0, 15);
        assert!(c.days.unwrap().1 >= 30);
        assert_eq!(c.annual_cost, "62400.00".parse().unwrap());
        assert!(c.next_due >= ymd(2026, 12, 30) && c.next_due <= ymd(2026, 12, 31));
        assert_eq!(serde_json::to_value(c.cadence).unwrap(), "semimonthly");
        // Paid on the Friday before a weekend.
        let early = |d: NaiveDate| match chrono::Datelike::weekday(&d) {
            chrono::Weekday::Sat => d - Duration::days(1),
            chrono::Weekday::Sun => d - Duration::days(2),
            _ => d,
        };
        let dates: Vec<NaiveDate> = (1..=12)
            .flat_map(|m| [15, 31].map(|d| early(YearMonth::new(2026, m).unwrap().day_clamped(d))))
            .collect();
        assert_eq!(twice_a_month(&dates), Some(MonthDays(15, 31)));
        assert_eq!(MonthDays(15, 31).rrule(), "FREQ=MONTHLY;BYMONTHDAY=15,-1");
        assert_eq!(
            MonthDays(15, 31).next_after(ymd(2027, 2, 15)),
            ymd(2027, 2, 28)
        );
        let first: Vec<NaiveDate> = (1..=6)
            .flat_map(|m| [ymd(2026, m, 1), ymd(2026, m, 15)])
            .collect();
        assert_eq!(twice_a_month(&first), Some(MonthDays(1, 15)));
    }

    #[test]
    fn every_two_weeks_is_never_twice_a_month() {
        for (start, n) in [
            (ymd(2026, 1, 2), 26),
            (ymd(2026, 1, 1), 7),
            (ymd(2026, 2, 13), 6),
            (ymd(2026, 1, 15), 12),
        ] {
            let dates: Vec<NaiveDate> = (0..n).map(|i| start + Duration::days(14 * i)).collect();
            assert_eq!(twice_a_month(&dates), None, "{start} × {n}");
        }
    }

    #[test]
    fn a_raised_price_is_the_price_and_the_rise_stays_visible() {
        let t: Vec<RecurringTxn> = (1..=12)
            .map(|m| {
                rt(
                    m as usize,
                    "Netflix",
                    ymd(2026, m, 3),
                    if m <= 6 { "-15.49" } else { "-17.99" },
                )
            })
            .collect();
        let c = detect(
            &t,
            &HolidayCalendar::weekends_only(),
            Some(ymd(2026, 12, 20)),
        )
        .remove(0);
        assert_eq!(c.amount, "-17.99".parse().unwrap());
        assert!(!c.variable);
        assert_eq!(
            c.price_change,
            Some(PriceChange {
                from: "-15.49".parse().unwrap(),
                to: "-17.99".parse().unwrap()
            })
        );
        assert_eq!(c.annual_cost, "215.88".parse().unwrap());
        // An electricity bill is different every time: no price, so no rise.
        let t: Vec<RecurringTxn> = ["-80", "-120", "-95", "-140", "-141"]
            .iter()
            .enumerate()
            .map(|(i, a)| rt(i, "City Power", ymd(2026, 1 + i as u32, 15), a))
            .collect();
        assert_eq!(
            detect(&t, &HolidayCalendar::weekends_only(), None)[0].price_change,
            None
        );
    }

    #[test]
    fn biweekly_income_and_yearly_and_variable() {
        let mut t = Vec::new();
        let start = ymd(2026, 1, 2);
        for i in 0..6 {
            t.push(rt(
                i,
                "ACME Payroll",
                start + Duration::days(14 * i as i64),
                "2100.00",
            ));
        }
        t.push(rt(10, "Insurance Co", ymd(2024, 3, 1), "-1200"));
        t.push(rt(11, "Insurance Co", ymd(2025, 3, 4), "-1250"));
        for (i, amt) in ["-80", "-120", "-95", "-140"].iter().enumerate() {
            t.push(rt(20 + i, "City Power", ymd(2026, 1 + i as u32, 15), amt));
        }
        let cal = HolidayCalendar::weekends_only();
        let found = detect(&t, &cal, None);
        let pay = found.iter().find(|c| c.payee == "ACME Payroll").unwrap();
        assert_eq!(
            (pay.cadence, pay.kind),
            (Cadence::Biweekly, RecurringKind::Income)
        );
        let ins = found.iter().find(|c| c.payee == "Insurance Co").unwrap();
        assert_eq!(ins.cadence, Cadence::Yearly);
        // Variable amounts: cv ≈ 0.21 → amount_fit 0 → 0.5 + 0 + 0.2·4/6 ≈ 0.633 ≥ 0.6, flagged variable.
        let power = found.iter().find(|c| c.payee == "City Power").unwrap();
        assert!(power.variable);
        assert_eq!(power.kind, RecurringKind::Bill);
    }

    #[test]
    fn rejects_irregular_short_and_stale() {
        let t = vec![
            rt(1, "A", ymd(2026, 1, 1), "-5"),
            rt(2, "A", ymd(2026, 1, 9), "-5"),
            rt(3, "A", ymd(2026, 2, 20), "-5"),
        ];
        assert!(detect(&t, &HolidayCalendar::default(), None).is_empty());
        let t = vec![
            rt(1, "B", ymd(2026, 1, 1), "-5"),
            rt(2, "B", ymd(2026, 2, 1), "-5"),
        ];
        assert!(
            detect(&t, &HolidayCalendar::default(), None).is_empty(),
            "monthly needs 3"
        );
        let t: Vec<_> = (0..4)
            .map(|i| rt(i, "C", ymd(2025, 1 + i as u32, 1), "-9.99"))
            .collect();
        assert!(
            detect(&t, &HolidayCalendar::default(), Some(ymd(2026, 1, 1))).is_empty(),
            "ended long ago"
        );
        assert_eq!(
            detect(&t, &HolidayCalendar::default(), Some(ymd(2025, 5, 15))).len(),
            1
        );
    }
}
