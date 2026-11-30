//! Cash held in investment accounts (ULTRANOTE-1.0 §5: Investments' value counts in Net worth).
//!
//! Trades settle against the account's cash. Sales (net of fees), dividends, interest and returns of capital add to
//! it; buys (plus fees) and account fees take from it. A buy or fee larger than the cash on hand is paid with new
//! money: the shortfall is an implied deposit, so recording holdings without their deposits still values them.
//! `transfer_in` / `transfer_out` rows without a security are explicit cash deposits and withdrawals.
//!
//! The investor's external flows (deposits positive, withdrawals negative; shares transferred in at their basis and
//! out at their value) are what XIRR and TWR measure against; sale proceeds and income stay in the account, so they
//! are not flows. Within a day, money coming in (sales, income, deposits) settles before money going out.

use std::collections::BTreeMap;

use chrono::NaiveDate;
use rust_decimal::Decimal;

use super::{InvTxn, InvTxnType};

/// Whether `t` moves cash in or out of the account (a transfer without a security).
#[must_use]
pub fn is_cash_move(t: &InvTxn) -> bool {
    matches!(t.kind, InvTxnType::TransferIn | InvTxnType::TransferOut)
        && t.security.trim().is_empty()
}

/// The gross trade value of `t`: its amount, else quantity × price.
#[must_use]
pub fn gross(t: &InvTxn) -> Decimal {
    t.amount
        .map(|a| a.abs())
        .unwrap_or_else(|| t.qty.unwrap_or_default().abs() * t.price.unwrap_or_default())
}

/// The cash effect of `t` on its account before any implied deposit (positive = cash in).
#[must_use]
pub fn cash_effect(t: &InvTxn) -> Decimal {
    let g = gross(t);
    let fees = t.fees.abs();
    match t.kind {
        InvTxnType::Buy => -(g + fees),
        InvTxnType::Sell => g - fees,
        InvTxnType::Dividend | InvTxnType::Interest | InvTxnType::ReturnOfCapital => g,
        InvTxnType::Fee => -(if g.is_zero() { fees } else { g }),
        InvTxnType::TransferIn if is_cash_move(t) => g,
        InvTxnType::TransferOut if is_cash_move(t) => -g,
        InvTxnType::Reinvest
        | InvTxnType::Split
        | InvTxnType::TransferIn
        | InvTxnType::TransferOut => Decimal::ZERO,
    }
}

/// Cash of every account replayed from investment transactions.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct CashBook {
    /// Cash per account after the last transaction.
    pub balances: BTreeMap<String, Decimal>,
    /// External flows `(date, account, amount)`, money in positive, in settlement order.
    pub flows: Vec<(NaiveDate, String, Decimal)>,
    /// Total cash across accounts at the end of each day with a transaction, ascending.
    pub by_day: Vec<(NaiveDate, Decimal)>,
    /// Withdrawals larger than the cash on hand (the excess was ignored), by transaction id.
    pub overdrawn: Vec<String>,
}

impl CashBook {
    /// Total cash across accounts now.
    #[must_use]
    pub fn total(&self) -> Decimal {
        self.balances.values().copied().sum()
    }

    /// Total cash across accounts at the end of `d`.
    #[must_use]
    pub fn total_on(&self, d: NaiveDate) -> Decimal {
        match self.by_day.partition_point(|(x, _)| *x <= d) {
            0 => Decimal::ZERO,
            i => self.by_day[i - 1].1,
        }
    }

    /// External flows by date (money in positive), summed per day, as `f64` for the return maths.
    #[must_use]
    pub fn daily_flows(&self) -> Vec<(NaiveDate, f64)> {
        let mut by: BTreeMap<NaiveDate, Decimal> = BTreeMap::new();
        for (d, _, a) in &self.flows {
            *by.entry(*d).or_default() += *a;
        }
        by.into_iter()
            .filter(|(_, a)| !a.is_zero())
            .map(|(d, a)| (d, crate::money::to_f64(a)))
            .collect()
    }
}

/// Settlement order within a day: money in (0) before money out (1).
fn order(t: &InvTxn) -> u8 {
    u8::from(cash_effect(t) < Decimal::ZERO)
}

/// Replays `txns` (any order) into per-account cash and external flows.
#[must_use]
pub fn replay(txns: &[InvTxn]) -> CashBook {
    let mut idx: Vec<&InvTxn> = txns.iter().collect();
    idx.sort_by(|a, b| {
        a.date
            .cmp(&b.date)
            .then_with(|| order(a).cmp(&order(b)))
            .then_with(|| a.id.cmp(&b.id))
    });
    let mut book = CashBook::default();
    for t in idx {
        let bal = book.balances.entry(t.account_id.clone()).or_default();
        let effect = cash_effect(t);
        match t.kind {
            InvTxnType::TransferIn if is_cash_move(t) => {
                *bal += effect;
                book.flows.push((t.date, t.account_id.clone(), effect));
            }
            InvTxnType::TransferOut if is_cash_move(t) => {
                let out = (-effect).min(*bal).max(Decimal::ZERO);
                if out < -effect {
                    book.overdrawn.push(t.id.clone());
                }
                *bal -= out;
                if !out.is_zero() {
                    book.flows.push((t.date, t.account_id.clone(), -out));
                }
            }
            // Shares moving between accounts: an external flow at basis (in) or value (out), no cash.
            InvTxnType::TransferIn => {
                let v = t.basis.unwrap_or_else(|| gross(t));
                if !v.is_zero() {
                    book.flows.push((t.date, t.account_id.clone(), v));
                }
            }
            InvTxnType::TransferOut => {
                let v = gross(t);
                if !v.is_zero() {
                    book.flows.push((t.date, t.account_id.clone(), -v));
                }
            }
            _ => {
                *bal += effect;
                if *bal < Decimal::ZERO {
                    // Paid with new money: the shortfall is an implied deposit.
                    book.flows.push((t.date, t.account_id.clone(), -*bal));
                    *bal = Decimal::ZERO;
                }
            }
        }
        let total: Decimal = book.balances.values().copied().sum();
        match book.by_day.last_mut() {
            Some((d, v)) if *d == t.date => *v = total,
            _ => book.by_day.push((t.date, total)),
        }
    }
    book
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(s: &str) -> NaiveDate {
        s.parse().unwrap()
    }

    fn t(
        id: &str,
        date: &str,
        kind: InvTxnType,
        sec: &str,
        qty: &str,
        price: &str,
        amount: &str,
    ) -> InvTxn {
        let p = |s: &str| (!s.is_empty()).then(|| s.parse::<Decimal>().unwrap());
        InvTxn {
            id: id.into(),
            date: d(date),
            kind,
            account_id: "a".into(),
            security: sec.into(),
            qty: p(qty),
            price: p(price),
            amount: p(amount),
            fees: Decimal::ZERO,
            ratio: None,
            acquired: None,
            basis: None,
        }
    }

    #[test]
    fn sales_and_income_stay_in_the_account() {
        let book = replay(&[
            t("1", "2026-01-02", InvTxnType::Buy, "VTI", "10", "200", ""),
            t("2", "2026-03-02", InvTxnType::Sell, "VTI", "4", "250", ""),
            t("3", "2026-04-02", InvTxnType::Dividend, "VTI", "", "", "30"),
        ]);
        assert_eq!(book.total(), Decimal::new(1030, 0));
        // Only the first buy is new money.
        assert_eq!(book.daily_flows(), vec![(d("2026-01-02"), 2000.0)]);
        assert_eq!(book.total_on(d("2026-01-01")), Decimal::ZERO);
        assert_eq!(book.total_on(d("2026-03-15")), Decimal::new(1000, 0));
    }

    #[test]
    fn buys_spend_cash_first_and_withdrawals_are_flows() {
        let book = replay(&[
            t("1", "2026-01-02", InvTxnType::TransferIn, "", "", "", "500"),
            t("2", "2026-01-03", InvTxnType::Buy, "VTI", "3", "200", ""),
            t("3", "2026-02-01", InvTxnType::Sell, "VTI", "1", "250", ""),
            t(
                "4",
                "2026-02-02",
                InvTxnType::TransferOut,
                "",
                "",
                "",
                "400",
            ),
        ]);
        // 500 in, buy 600 (100 new money), sale +250, withdraw 250 of the 400 asked (only 250 on hand).
        assert_eq!(book.total(), Decimal::ZERO);
        assert_eq!(
            book.daily_flows(),
            vec![
                (d("2026-01-02"), 500.0),
                (d("2026-01-03"), 100.0),
                (d("2026-02-02"), -250.0)
            ]
        );
        assert_eq!(book.overdrawn, vec!["4".to_string()]);
    }

    #[test]
    fn same_day_sale_funds_a_buy() {
        let book = replay(&[
            t("1", "2026-01-02", InvTxnType::Buy, "BND", "10", "70", ""),
            t("b", "2026-05-01", InvTxnType::Buy, "VTI", "1", "500", ""),
            t("a", "2026-05-01", InvTxnType::Sell, "BND", "10", "70", ""),
        ]);
        assert_eq!(book.daily_flows(), vec![(d("2026-01-02"), 700.0)]);
        assert_eq!(book.total(), Decimal::new(200, 0));
    }
}
