//! Cash-flow forecast (§15.5 `forecast::cashflow`).
//!
//! * Recurring items are expanded over the horizon (default 90 days). Schedules here cover the Money HQ
//!   cadences; the app may instead pass pre-expanded dates (from `rrule` in `emp-store::life`) via
//!   [`Schedule::Dates`].
//! * Discretionary daily spend is the average of daily non-recurring spend in variable categories over the
//!   trailing 90 days (SPEC §15.5 says the median; with lumpy spending most days are $0, so the median is $0
//!   and the projection would sit above its own p10–p90 band, whose resamples average the same days).
//! * The optional p10/p90 band comes from bootstrap resamples (default 1,000) of those 90 daily spends,
//!   seeded by the caller (`rng::seed_from(&[vault_id, month])`).
//! * A breach is reported when an account's projected balance falls below its low-balance threshold, with
//!   the top three outflows leading up to it.

use std::collections::{BTreeMap, HashMap, HashSet};

use chrono::{Datelike, Duration, NaiveDate};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};

use crate::error::{FinanceError, Result};
use crate::ledger::{Category, Txn};
use crate::money::to_f64;
use crate::payee::payee_key;
use crate::period::add_months_anchored;
use crate::rng::SplitMix64;

/// Default horizon.
pub const DEFAULT_HORIZON_DAYS: u32 = 90;
/// Maximum horizon.
pub const MAX_HORIZON_DAYS: u32 = 730;
/// Default bootstrap resamples.
pub const DEFAULT_SIMULATIONS: usize = 1000;
/// Cap on expanded occurrences per item.
pub const MAX_OCCURRENCES: usize = 5000;

/// Schedule frequency.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Frequency {
    /// Every `interval` days.
    Daily,
    /// Every `interval` weeks.
    Weekly,
    /// Every `interval` months (anchored on the anchor's day of month).
    Monthly,
    /// Every `interval` years.
    Yearly,
}

/// A recurring schedule.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Schedule {
    /// A single date.
    Once {
        /// Date.
        date: NaiveDate,
    },
    /// A regular cadence starting at `anchor`.
    Every {
        /// Frequency.
        freq: Frequency,
        /// Interval (≥ 1).
        interval: u32,
        /// First occurrence.
        anchor: NaiveDate,
        /// Last allowed date.
        #[serde(default)]
        until: Option<NaiveDate>,
    },
    /// Twice a month on two days (e.g. 1st and 15th), from `anchor` on.
    SemiMonthly {
        /// First day of month.
        day1: u32,
        /// Second day of month.
        day2: u32,
        /// Start.
        anchor: NaiveDate,
    },
    /// Pre-expanded dates.
    Dates {
        /// Dates.
        dates: Vec<NaiveDate>,
    },
}

impl Schedule {
    /// Occurrences within `[from, to]`, capped at [`MAX_OCCURRENCES`].
    pub fn occurrences(&self, from: NaiveDate, to: NaiveDate) -> Vec<NaiveDate> {
        let mut out = Vec::new();
        match self {
            Schedule::Once { date } => {
                if *date >= from && *date <= to {
                    out.push(*date);
                }
            }
            Schedule::Dates { dates } => out.extend(
                dates
                    .iter()
                    .copied()
                    .filter(|d| *d >= from && *d <= to)
                    .take(MAX_OCCURRENCES),
            ),
            Schedule::Every {
                freq,
                interval,
                anchor,
                until,
            } => {
                let step = (*interval).max(1);
                let end = until.map_or(to, |u| u.min(to));
                let mut k: u32 = 0;
                loop {
                    let d = match freq {
                        Frequency::Daily => {
                            anchor.checked_add_signed(Duration::days(i64::from(k * step)))
                        }
                        Frequency::Weekly => {
                            anchor.checked_add_signed(Duration::weeks(i64::from(k * step)))
                        }
                        Frequency::Monthly => Some(add_months_anchored(
                            *anchor,
                            (k * step) as i32,
                            anchor.day(),
                        )),
                        Frequency::Yearly => Some(add_months_anchored(
                            *anchor,
                            (k * step * 12) as i32,
                            anchor.day(),
                        )),
                    };
                    let Some(d) = d else { break };
                    if d > end || out.len() >= MAX_OCCURRENCES || k > 200_000 {
                        break;
                    }
                    if d >= from {
                        out.push(d);
                    }
                    k += 1;
                }
            }
            Schedule::SemiMonthly { day1, day2, anchor } => {
                let mut m = crate::period::YearMonth::of((*anchor).max(from));
                while m.first_day() <= to && out.len() < MAX_OCCURRENCES {
                    let mut ds = [m.day_clamped(*day1), m.day_clamped(*day2)];
                    ds.sort();
                    for d in ds {
                        if d >= from && d <= to && d >= *anchor && !out.contains(&d) {
                            out.push(d);
                        }
                    }
                    m = m.next();
                }
            }
        }
        out
    }
}

/// A recurring item to project.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecurringItem {
    /// Display name.
    pub name: String,
    /// Signed amount per occurrence.
    pub amount: Decimal,
    /// Account id.
    pub account_id: String,
    /// Where a transfer goes: the same amount arrives there on the same day, so moving money to one's own savings
    /// is not money lost.
    #[serde(default)]
    pub to_account: Option<String>,
    /// Schedule.
    pub schedule: Schedule,
}

/// An account in the forecast.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ForecastAccount {
    /// Account id.
    pub id: String,
    /// Current balance.
    pub balance: Decimal,
    /// Low-balance threshold.
    #[serde(default)]
    pub low_threshold: Option<Decimal>,
}

/// Forecast inputs.
#[derive(Debug, Clone)]
pub struct ForecastInput<'a> {
    /// Today (day 0; projections start tomorrow).
    pub today: NaiveDate,
    /// Horizon in days.
    pub horizon_days: u32,
    /// Liquid on-budget accounts.
    pub accounts: &'a [ForecastAccount],
    /// The account discretionary spending comes out of (defaults to the first account).
    pub spending_account: Option<&'a str>,
    /// Recurring items.
    pub recurring: &'a [RecurringItem],
    /// History used for discretionary spend (trailing 90 days are used).
    pub history: &'a [Txn],
    /// Categories (the `variable` flag selects discretionary categories).
    pub categories: &'a [Category],
    /// Row ids that belong to recurring series (excluded from discretionary spend).
    pub recurring_txn_ids: &'a HashSet<String>,
    /// Compute the p10/p90 band.
    pub band: bool,
    /// Bootstrap seed.
    pub seed: u64,
    /// Bootstrap resamples.
    pub simulations: usize,
}

/// A threshold breach.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Breach {
    /// First date below the threshold.
    pub date: NaiveDate,
    /// Account id.
    pub account_id: String,
    /// Projected balance on that date.
    pub amount: Decimal,
    /// Threshold.
    pub threshold: Decimal,
    /// Names of the three largest outflows between today and the breach.
    pub top_outflows: Vec<String>,
}

/// Forecast output (`finance_forecast`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Forecast {
    /// Dates (`today+1 ..= today+horizon`).
    pub t: Vec<NaiveDate>,
    /// Projected total balance.
    pub balance: Vec<f64>,
    /// 10th percentile band.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub p10: Option<Vec<f64>>,
    /// 90th percentile band.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub p90: Option<Vec<f64>>,
    /// Threshold of the spending account.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub threshold: Option<f64>,
    /// Breaches (first per account).
    pub breaches: Vec<Breach>,
    /// Discretionary daily spend used (positive).
    pub daily_discretionary: Decimal,
    /// Minimum projected total balance.
    pub min_balance: f64,
}

/// The 90 trailing daily discretionary spends (positive = spending), oldest first.
pub fn daily_discretionary_history(
    history: &[Txn],
    categories: &[Category],
    recurring_ids: &HashSet<String>,
    today: NaiveDate,
) -> Vec<Decimal> {
    let variable: HashMap<&str, bool> = categories
        .iter()
        .map(|c| (c.id.as_str(), c.variable && !c.is_income && !c.is_saving))
        .collect();
    let mut days = vec![Decimal::ZERO; 90];
    for t in history
        .iter()
        .filter(|t| t.counts() && !t.is_transfer() && !recurring_ids.contains(&t.id))
    {
        let age = (today - t.date).num_days();
        if !(0..90).contains(&age) {
            continue;
        }
        let is_var = t
            .category_id
            .as_deref()
            .is_none_or(|c| variable.get(c).copied().unwrap_or(false));
        if is_var && t.amount < Decimal::ZERO {
            days[89 - age as usize] -= t.amount;
        }
    }
    days
}

/// A scheduled item as its past payments are looked for ([`scheduled_rows`]).
#[derive(Debug, Clone)]
pub struct ScheduledItem<'a> {
    /// What the person called it.
    pub name: &'a str,
    /// Signed amount.
    pub amount: Decimal,
    /// The days it fell on around the trailing 90 days, also before it was entered.
    pub past: Vec<NaiveDate>,
}

/// How far from its day a payment may be made and still be that day's payment.
const PAID_WITHIN_DAYS: i64 = 4;

/// The history rows that are payments of scheduled items: rows of the trailing 90 days with the same direction whose
/// payee is the item's name, or either part of a "Payee · What for" name. An item nobody was paid under (a bill added
/// by hand is often named for what it is, "Rent") takes, for each day it fell on, the nearest row of the same amount
/// (within 1%, at least 1.00) within 4 days. A row is one payment: no item takes one another item has. They are left
/// out of everyday spending ([`ForecastInput::recurring_txn_ids`]): the schedule already projects them.
pub fn scheduled_rows(
    items: &[ScheduledItem<'_>],
    history: &[Txn],
    today: NaiveDate,
) -> HashSet<String> {
    let mut by_payee: HashMap<(String, bool), Vec<&Txn>> = HashMap::new();
    let rows: Vec<&Txn> = history
        .iter()
        .filter(|t| (0..90).contains(&(today - t.date).num_days()))
        .filter(|t| t.counts() && !t.is_transfer())
        .collect();
    for t in &rows {
        let payee = if t.payee.is_empty() { &t.raw } else { &t.payee };
        by_payee
            .entry((payee_key(payee), t.amount > Decimal::ZERO))
            .or_default()
            .push(t);
    }
    let mut taken: HashSet<String> = HashSet::new();
    let mut unnamed = Vec::new();
    for i in items {
        let mut found = false;
        for part in std::iter::once(i.name).chain(i.name.split(" · ")) {
            let key = payee_key(part);
            if key.is_empty() {
                continue;
            }
            for t in by_payee
                .get(&(key, i.amount > Decimal::ZERO))
                .into_iter()
                .flatten()
            {
                taken.insert(t.id.clone());
                found = true;
            }
        }
        if !found {
            unnamed.push(i);
        }
    }
    for i in unnamed {
        let slack = (i.amount.abs() * Decimal::new(1, 2)).max(Decimal::ONE);
        for day in &i.past {
            let paid = rows
                .iter()
                .filter(|t| (t.amount > Decimal::ZERO) == (i.amount > Decimal::ZERO))
                .filter(|t| (t.amount - i.amount).abs() <= slack)
                .filter(|t| (t.date - *day).num_days().abs() <= PAID_WITHIN_DAYS)
                .filter(|t| !taken.contains(&t.id))
                .min_by_key(|t| ((t.date - *day).num_days().abs(), &t.id));
            if let Some(t) = paid {
                taken.insert(t.id.clone());
            }
        }
    }
    taken
}

fn percentile(sorted: &[f64], p: f64) -> f64 {
    if sorted.is_empty() {
        return 0.0;
    }
    let rank = p * (sorted.len() - 1) as f64;
    let lo = rank.floor() as usize;
    let hi = rank.ceil() as usize;
    sorted[lo] + (sorted[hi] - sorted[lo]) * (rank - lo as f64)
}

/// Runs the forecast.
pub fn cashflow(input: &ForecastInput<'_>) -> Result<Forecast> {
    if input.horizon_days == 0 || input.horizon_days > MAX_HORIZON_DAYS {
        return Err(FinanceError::invalid(format!(
            "horizon must be 1–{MAX_HORIZON_DAYS} days"
        )));
    }
    if input.accounts.is_empty() {
        return Err(FinanceError::invalid("forecast needs at least one account"));
    }
    let h = input.horizon_days as usize;
    let start = input.today + Duration::days(1);
    let end = input.today + Duration::days(i64::from(input.horizon_days));
    let spend_acct = input.spending_account.unwrap_or(&input.accounts[0].id);
    let idx: HashMap<&str, usize> = input
        .accounts
        .iter()
        .enumerate()
        .map(|(i, a)| (a.id.as_str(), i))
        .collect();

    // Daily deltas per account from recurring items.
    let mut deltas = vec![vec![Decimal::ZERO; h]; input.accounts.len()];
    let mut outflows: Vec<Vec<(usize, String, Decimal)>> = vec![Vec::new(); input.accounts.len()];
    for item in input.recurring {
        let from = idx.get(item.account_id.as_str()).copied();
        let to = item
            .to_account
            .as_deref()
            .and_then(|a| idx.get(a).copied())
            .filter(|_| item.to_account.as_deref() != Some(item.account_id.as_str()));
        if from.is_none() && to.is_none() {
            continue;
        }
        for d in item.schedule.occurrences(start, end) {
            let di = (d - start).num_days() as usize;
            if let Some(ai) = from {
                deltas[ai][di] += item.amount;
                if item.amount < Decimal::ZERO {
                    outflows[ai].push((di, item.name.clone(), -item.amount));
                }
            }
            if let Some(ai) = to {
                deltas[ai][di] -= item.amount;
            }
        }
    }
    let hist = daily_discretionary_history(
        input.history,
        input.categories,
        input.recurring_txn_ids,
        input.today,
    );
    let daily = if hist.is_empty() {
        Decimal::ZERO
    } else {
        (hist.iter().copied().sum::<Decimal>() / Decimal::from(hist.len() as u64)).round_dp(2)
    };
    let si = idx.get(spend_acct).copied().unwrap_or(0);

    // Deterministic per-account paths.
    let mut paths: Vec<Vec<Decimal>> = Vec::with_capacity(input.accounts.len());
    for (ai, a) in input.accounts.iter().enumerate() {
        let mut bal = a.balance;
        let mut p = Vec::with_capacity(h);
        for (di, delta) in deltas[ai].iter().enumerate().take(h) {
            bal += *delta;
            if ai == si {
                bal -= daily;
            }
            let _ = di;
            p.push(bal);
        }
        paths.push(p);
    }
    let total: Vec<Decimal> = (0..h).map(|d| paths.iter().map(|p| p[d]).sum()).collect();

    let mut breaches = Vec::new();
    for (ai, a) in input.accounts.iter().enumerate() {
        let Some(th) = a.low_threshold else { continue };
        if let Some(di) = paths[ai].iter().position(|b| *b < th) {
            let mut outs: Vec<(String, Decimal)> = outflows[ai]
                .iter()
                .filter(|o| o.0 <= di)
                .map(|o| (o.1.clone(), o.2))
                .collect();
            if ai == si && daily > Decimal::ZERO {
                outs.push((
                    "Everyday spending".into(),
                    daily * Decimal::from(di as u64 + 1),
                ));
            }
            // Aggregate by name, then take the three largest.
            let mut agg: BTreeMap<String, Decimal> = BTreeMap::new();
            for (n, v) in outs {
                *agg.entry(n).or_default() += v;
            }
            let mut v: Vec<(String, Decimal)> = agg.into_iter().collect();
            v.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
            breaches.push(Breach {
                date: start + Duration::days(di as i64),
                account_id: a.id.clone(),
                amount: paths[ai][di],
                threshold: th,
                top_outflows: v.into_iter().take(3).map(|x| x.0).collect(),
            });
        }
    }
    breaches.sort_by(|a, b| {
        a.date
            .cmp(&b.date)
            .then_with(|| a.account_id.cmp(&b.account_id))
    });

    let (p10, p90) = if input.band {
        let sims = input.simulations.clamp(1, 10_000);
        let draws: Vec<f64> = hist.iter().map(|d| to_f64(*d)).collect();
        let base: Vec<f64> = (0..h)
            .map(|d| to_f64(total[d] + daily * Decimal::from(d as u64 + 1)))
            .collect();
        let mut rng = SplitMix64::new(input.seed);
        let mut by_day: Vec<Vec<f64>> = vec![Vec::with_capacity(sims); h];
        for _ in 0..sims {
            let mut cum = 0.0;
            for (d, slot) in by_day.iter_mut().enumerate() {
                cum += draws[rng.below(draws.len())];
                slot.push(base[d] - cum);
            }
        }
        let mut lo = Vec::with_capacity(h);
        let mut hi = Vec::with_capacity(h);
        for mut v in by_day {
            v.sort_by(f64::total_cmp);
            lo.push(percentile(&v, 0.10));
            hi.push(percentile(&v, 0.90));
        }
        (Some(lo), Some(hi))
    } else {
        (None, None)
    };
    let balance: Vec<f64> = total.iter().map(|d| to_f64(*d)).collect();
    Ok(Forecast {
        t: (0..h).map(|d| start + Duration::days(d as i64)).collect(),
        min_balance: balance.iter().copied().fold(f64::INFINITY, f64::min),
        balance,
        p10,
        p90,
        threshold: input
            .accounts
            .get(si)
            .and_then(|a| a.low_threshold)
            .map(to_f64),
        breaches,
        daily_discretionary: daily,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::{dec, txn};

    fn d(s: &str) -> NaiveDate {
        s.parse().unwrap()
    }

    #[test]
    fn schedules() {
        let m = Schedule::Every {
            freq: Frequency::Monthly,
            interval: 1,
            anchor: d("2026-01-31"),
            until: None,
        };
        assert_eq!(
            m.occurrences(d("2026-02-01"), d("2026-04-30")),
            vec![d("2026-02-28"), d("2026-03-31"), d("2026-04-30")]
        );
        let w = Schedule::Every {
            freq: Frequency::Weekly,
            interval: 2,
            anchor: d("2026-01-02"),
            until: Some(d("2026-02-01")),
        };
        assert_eq!(w.occurrences(d("2026-01-01"), d("2026-12-31")).len(), 3);
        let s = Schedule::SemiMonthly {
            day1: 15,
            day2: 1,
            anchor: d("2026-01-10"),
        };
        assert_eq!(
            s.occurrences(d("2026-01-01"), d("2026-02-20")),
            vec![d("2026-01-15"), d("2026-02-01"), d("2026-02-15")]
        );
        let y = Schedule::Every {
            freq: Frequency::Yearly,
            interval: 1,
            anchor: d("2024-02-29"),
            until: None,
        };
        assert_eq!(
            y.occurrences(d("2025-01-01"), d("2028-12-31")),
            vec![
                d("2025-02-28"),
                d("2026-02-28"),
                d("2027-02-28"),
                d("2028-02-29")
            ]
        );
        assert_eq!(
            Schedule::Once {
                date: d("2026-05-05")
            }
            .occurrences(d("2026-01-01"), d("2026-02-01")),
            vec![]
        );
    }

    #[test]
    fn projection_breach_and_band() {
        let today = d("2026-03-31");
        let accounts = vec![
            ForecastAccount {
                id: "chk".into(),
                balance: dec("2000"),
                low_threshold: Some(dec("500")),
            },
            ForecastAccount {
                id: "sav".into(),
                balance: dec("10000"),
                low_threshold: None,
            },
        ];
        let recurring = vec![
            RecurringItem {
                name: "Rent".into(),
                amount: dec("-1500"),
                account_id: "chk".into(),
                to_account: None,
                schedule: Schedule::Every {
                    freq: Frequency::Monthly,
                    interval: 1,
                    anchor: d("2026-04-01"),
                    until: None,
                },
            },
            RecurringItem {
                name: "Salary".into(),
                amount: dec("1800"),
                account_id: "chk".into(),
                to_account: None,
                schedule: Schedule::Every {
                    freq: Frequency::Monthly,
                    interval: 1,
                    anchor: d("2026-04-15"),
                    until: None,
                },
            },
            RecurringItem {
                name: "Gym".into(),
                amount: dec("-50"),
                account_id: "chk".into(),
                to_account: None,
                schedule: Schedule::Every {
                    freq: Frequency::Monthly,
                    interval: 1,
                    anchor: d("2026-04-01"),
                    until: None,
                },
            },
        ];
        // Discretionary: $20 every day for 90 days, plus a recurring row that must be ignored.
        let mut hist: Vec<Txn> = (0..90)
            .map(|i| {
                txn(
                    &format!("h{i}"),
                    "chk",
                    &(today - Duration::days(i)).to_string(),
                    "-20",
                )
            })
            .collect();
        hist.push(txn("rec", "chk", "2026-03-01", "-1500"));
        let rec_ids: HashSet<String> = ["rec".to_string()].into();
        let input = ForecastInput {
            today,
            horizon_days: 90,
            accounts: &accounts,
            spending_account: Some("chk"),
            recurring: &recurring,
            history: &hist,
            categories: &[],
            recurring_txn_ids: &rec_ids,
            band: true,
            seed: 7,
            simulations: 200,
        };
        let f = cashflow(&input).unwrap();
        assert_eq!(f.t.len(), 90);
        assert_eq!(f.daily_discretionary, dec("20"));
        // Day 1 (Apr 1): 12000 − 1500 − 50 − 20.
        assert!((f.balance[0] - 10430.0).abs() < 1e-9);
        let b = &f.breaches[0];
        assert_eq!(b.account_id, "chk");
        assert_eq!(b.date, d("2026-04-01"));
        assert_eq!(b.top_outflows[0], "Rent");
        // Constant history → the band collapses onto the projection.
        let p10 = f.p10.as_ref().unwrap();
        assert!((p10[45] - f.balance[45]).abs() < 1e-6);
        assert_eq!(f.threshold, Some(500.0));
        // Deterministic for the same seed.
        assert_eq!(cashflow(&input).unwrap(), f);
    }

    #[test]
    fn a_scheduled_bill_is_projected_once_and_a_transfer_is_not_lost() {
        // 90 days of history: rent of 2,000 three times and 10 a day of groceries.
        let today = d("2026-12-24");
        let mut hist: Vec<Txn> = (0..90)
            .map(|i| {
                let day = (today - Duration::days(i)).to_string();
                let mut t = txn(&format!("g{i}"), "chk", &day, "-10");
                t.payee = "Harvest Market".into();
                t
            })
            .collect();
        for (i, day) in ["2026-10-01", "2026-11-01", "2026-12-01"]
            .iter()
            .enumerate()
        {
            let mut t = txn(&format!("r{i}"), "chk", day, "-2000");
            t.payee = "Riverside  Apts".into();
            hist.push(t);
        }
        // Money back from the landlord is not a payment of the rent.
        let mut back = txn("back", "chk", "2026-12-02", "55");
        back.payee = "Riverside Apts".into();
        hist.push(back);
        let item = |name: &'static str, amount: &str, past: &[&str]| ScheduledItem {
            name,
            amount: dec(amount),
            past: past.iter().map(|p| d(p)).collect(),
        };
        let ids = scheduled_rows(&[item("Rent · riverside apts", "-2000", &[])], &hist, today);
        assert_eq!(
            ids,
            HashSet::from(["r0".to_string(), "r1".into(), "r2".into()])
        );
        let nameless = [item("", "-2000", &[]), item(" · ", "-2000", &[])];
        assert!(scheduled_rows(&nameless, &hist, today).is_empty());
        let monthly = |anchor: &str| Schedule::Every {
            freq: Frequency::Monthly,
            interval: 1,
            anchor: d(anchor),
            until: None,
        };
        let accounts = ["chk", "sav"].map(|id| ForecastAccount {
            id: id.into(),
            balance: dec("10000"),
            low_threshold: Some(dec("0")),
        });
        let mut recurring = vec![RecurringItem {
            name: "Rent · Riverside Apts".into(),
            amount: dec("-2000"),
            account_id: "chk".into(),
            to_account: None,
            schedule: monthly("2027-01-01"),
        }];
        let input = |recurring: &[RecurringItem]| {
            cashflow(&ForecastInput {
                today,
                horizon_days: 90,
                accounts: &accounts,
                spending_account: Some("chk"),
                recurring,
                history: &hist,
                categories: &[],
                recurring_txn_ids: &ids,
                band: false,
                seed: 1,
                simulations: 1,
            })
            .unwrap()
        };
        // Rent on 1 January, 1 February and 1 March, and 90 days of groceries.
        let f = input(&recurring);
        assert_eq!(f.daily_discretionary, dec("10"));
        assert!((f.balance[89] - (20000.0 - 6000.0 - 900.0)).abs() < 1e-9);
        // 600 a month to savings stays in the total; to an account outside the forecast it leaves.
        recurring.push(RecurringItem {
            name: "Transfer to savings".into(),
            amount: dec("-600"),
            account_id: "chk".into(),
            to_account: Some("sav".into()),
            schedule: monthly("2027-01-05"),
        });
        let f = input(&recurring);
        assert!((f.balance[89] - 13100.0).abs() < 1e-9);
        recurring[1].to_account = Some("brokerage".into());
        assert!((input(&recurring).balance[89] - 11300.0).abs() < 1e-9);
        recurring[1].account_id = "brokerage".into();
        recurring[1].to_account = Some("sav".into());
        assert!((input(&recurring).balance[89] - 14900.0).abs() < 1e-9);
    }

    #[test]
    fn a_bill_named_for_what_it_is_takes_its_payments_by_amount_and_day() {
        let today = d("2026-12-24");
        let pay = |id: &str, date: &str, amount: &str, payee: &str| {
            let mut t = txn(id, "chk", date, amount);
            t.payee = payee.into();
            t
        };
        let hist = vec![
            pay("oct", "2026-10-02", "-2000", "Parkside Residences"),
            pay("nov", "2026-11-05", "-2000.50", "Parkside Residences"),
            // Another purchase of the same size, further from the day it is due.
            pay("sofa", "2026-11-28", "-2000", "Oak Furniture"),
            pay("dec", "2026-12-01", "-2010", "Parkside Residences"),
            // Too late, too much, and money in.
            pay("late", "2026-12-09", "-2000", "Oak Furniture"),
            pay("other", "2026-12-02", "-2100", "Oak Furniture"),
            pay("in", "2026-12-02", "2000", "Acme"),
            // Two bills of 15 a month: each takes its own.
            pay("a", "2026-12-10", "-15", "Streamflix"),
            pay("b", "2026-12-10", "-15", "NWS Digital"),
            pay("c", "2026-12-11", "-15", "Lunch"),
        ];
        let first = ["2026-10-02", "2026-11-02", "2026-12-02"].map(d).to_vec();
        let tenth = ["2026-10-10", "2026-11-10", "2026-12-10"].map(d).to_vec();
        let item = |name: &'static str, amount: &str, past: &[NaiveDate]| ScheduledItem {
            name,
            amount: dec(amount),
            past: past.to_vec(),
        };
        let ids = scheduled_rows(&[item("Rent", "-2000", &first)], &hist, today);
        let set = |ids: &[&str]| ids.iter().map(|i| (*i).to_string()).collect::<HashSet<_>>();
        assert_eq!(ids, set(&["oct", "nov", "dec"]));
        let ids = scheduled_rows(
            &[
                item("Newspaper", "-15", &tenth),
                item("Streamflix", "-15", &tenth),
            ],
            &hist,
            today,
        );
        assert_eq!(ids, set(&["a", "b"]));
        // Nothing was paid yet: a new bill takes nothing.
        assert!(scheduled_rows(&[item("Gym", "-40", &tenth)], &hist, today).is_empty());
    }

    #[test]
    fn lumpy_spending_projects_inside_its_band() {
        let today = d("2026-03-31");
        let accounts = vec![ForecastAccount {
            id: "a".into(),
            balance: dec("20000"),
            low_threshold: None,
        }];
        // $90 every third day: two days in three are $0, so the median day is $0 but the average is $30.
        let hist: Vec<Txn> = (0..90)
            .filter(|i| i % 3 == 0)
            .map(|i| {
                txn(
                    &format!("h{i}"),
                    "a",
                    &(today - Duration::days(i)).to_string(),
                    "-90",
                )
            })
            .collect();
        let input = ForecastInput {
            today,
            horizon_days: 90,
            accounts: &accounts,
            spending_account: Some("a"),
            recurring: &[],
            history: &hist,
            categories: &[],
            recurring_txn_ids: &HashSet::new(),
            band: true,
            seed: 3,
            simulations: 500,
        };
        let f = cashflow(&input).unwrap();
        assert_eq!(f.daily_discretionary, dec("30"));
        assert!((f.balance[89] - (20000.0 - 30.0 * 90.0)).abs() < 1e-6);
        let (lo, hi) = (f.p10.as_ref().unwrap(), f.p90.as_ref().unwrap());
        for d in [10, 45, 89] {
            assert!(
                lo[d] <= f.balance[d] && f.balance[d] <= hi[d],
                "day {d}: {} not in {}..{}",
                f.balance[d],
                lo[d],
                hi[d]
            );
        }
    }

    #[test]
    fn band_orders_and_validation() {
        let today = d("2026-03-31");
        let accounts = vec![ForecastAccount {
            id: "a".into(),
            balance: dec("5000"),
            low_threshold: None,
        }];
        let hist: Vec<Txn> = (0..90)
            .map(|i| {
                txn(
                    &format!("h{i}"),
                    "a",
                    &(today - Duration::days(i)).to_string(),
                    if i % 3 == 0 { "-90" } else { "-0.01" },
                )
            })
            .collect();
        let none = HashSet::new();
        let input = ForecastInput {
            today,
            horizon_days: 30,
            accounts: &accounts,
            spending_account: None,
            recurring: &[],
            history: &hist,
            categories: &[],
            recurring_txn_ids: &none,
            band: true,
            seed: 1,
            simulations: 1000,
        };
        let f = cashflow(&input).unwrap();
        let (lo, hi) = (f.p10.unwrap(), f.p90.unwrap());
        assert!(lo.iter().zip(&hi).all(|(l, h)| l <= h));
        assert!(lo[29] < hi[29]);
        assert!(
            cashflow(&ForecastInput {
                horizon_days: 0,
                ..input.clone()
            })
            .is_err()
        );
        assert!(
            cashflow(&ForecastInput {
                accounts: &[],
                ..input
            })
            .is_err()
        );
    }
}
