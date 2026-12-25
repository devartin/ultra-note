//! Budgets (§15.3): 50/30/20, zero-based, pay-yourself-first, envelopes and track-only.
//!
//! Core quantities per category and budget month:
//! * `activity` — sum of the category's transactions in on-budget accounts in the month, excluding transfers
//!   between two on-budget accounts (a card payment only moves money inside the budget). A transfer that leaves
//!   the budget, such as a loan payment or an investment, is activity of its category.
//! * `available = rollover_prev + assigned + activity`.
//! * `rollover_prev` — the previous month's `available` when the category rolls over (always under
//!   `envelopes`). Otherwise negative balances are carried as overspend and positive balances are released
//!   back to *To be assigned* (so money is never created or lost).
//! * `to_be_assigned = income_this_month + carry_tba_prev − Σ assigned` (zero-based and envelopes), where
//!   `carry_tba_prev` is last month's TBA plus balances released by non-rollover categories.
//!
//! A budget starts in the first month money was assigned ([`start_month`]). What was earned and spent before that
//! is not judged category by category: it is the money the budget starts with ([`starting_money`]).
//!
//! Invariant (tested on random ledgers): `Σ available + TBA = starting money + Σ income + Σ activity` over all
//! months so far.

use std::collections::{BTreeMap, HashMap, HashSet};

use chrono::NaiveDate;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};

use crate::error::{FinanceError, Result};
use crate::ledger::{Account, Category, Txn};
use crate::money::{Currency, to_f64};
use crate::period::{Period, YearMonth, budget_month_of, budget_period};

/// Budget method (Money HQ `method` question).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BudgetMethod {
    /// Needs 50% / Wants 30% / Savings & Debt 20% of net income.
    FiftyThirtyTwenty,
    /// Every unit of income is assigned.
    ZeroBased,
    /// A savings target comes off the top; the rest is free to spend.
    PayYourselfFirst,
    /// Zero-based with persistent envelope balances (every category rolls over).
    Envelopes,
    /// No plan; tracks income and spending only.
    TrackOnly,
}

impl BudgetMethod {
    /// Whether the method reports *To be assigned*.
    pub fn uses_tba(self) -> bool {
        matches!(self, Self::ZeroBased | Self::Envelopes)
    }
}

/// 50/30/20 group names.
pub const GROUP_NEEDS: &str = "Needs";
/// 50/30/20 group names.
pub const GROUP_WANTS: &str = "Wants";
/// 50/30/20 group names.
pub const GROUP_SAVINGS: &str = "Savings & Debt";

/// Budget configuration.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BudgetConfig {
    /// Method.
    pub method: BudgetMethod,
    /// First day of the budget month (1–28).
    pub month_start_day: u8,
    /// "Budget last month's income": this month's assignable income is last month's income.
    #[serde(default)]
    pub income_buffer: bool,
    /// Pay-yourself-first savings share of income (default 20%).
    #[serde(default)]
    pub savings_target_pct: Option<Decimal>,
}

/// Money assigned to a category for a month.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Assignment {
    /// Budget month.
    pub month: YearMonth,
    /// Category id.
    pub category_id: String,
    /// Assigned amount.
    pub amount: Decimal,
}

/// Inputs for budget computation.
#[derive(Debug, Clone, Copy)]
pub struct BudgetInput<'a> {
    /// Configuration.
    pub config: &'a BudgetConfig,
    /// The budget's currency: accounts in another one do not add to the starting money (no rates are kept).
    pub currency: &'a Currency,
    /// All categories (income categories included).
    pub categories: &'a [Category],
    /// All accounts, on and off budget. A row whose account is not listed counts as on budget.
    pub accounts: &'a [Account],
    /// All transactions (both sides of a transfer are needed to tell where it went).
    pub txns: &'a [Txn],
    /// Assignments (later duplicates for the same month/category override earlier ones).
    pub assignments: &'a [Assignment],
}

/// One category in one month.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryMonth {
    /// Category id.
    pub category_id: String,
    /// Assigned this month.
    pub assigned: Decimal,
    /// Activity this month (negative = spending).
    pub activity: Decimal,
    /// Available at month end.
    pub available: Decimal,
    /// Amount carried in from last month (`rollover_prev`).
    pub rollover: Decimal,
}

impl CategoryMonth {
    /// Net spending (`max(0, −activity)`).
    pub fn spent(&self) -> Decimal {
        (-self.activity).max(Decimal::ZERO)
    }

    /// Whether the category is overspent.
    pub fn overspent(&self) -> bool {
        self.available < Decimal::ZERO
    }
}

/// A 50/30/20 (or pay-yourself-first) group line.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupTarget {
    /// Group name.
    pub group: String,
    /// Share of net income (0–1).
    pub share: Decimal,
    /// Target amount.
    pub target: Decimal,
    /// Actual net spending in the group.
    pub actual: Decimal,
}

/// A computed budget month.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BudgetMonth {
    /// Month.
    pub month: YearMonth,
    /// Date range.
    pub period: Period,
    /// Income assignable this month (last month's income under the income buffer).
    pub income: Decimal,
    /// Income actually received this month.
    pub income_received: Decimal,
    /// Σ assigned.
    pub assigned_total: Decimal,
    /// Net spending across non-income categories (`−Σ activity`).
    pub spending: Decimal,
    /// TBA carried in (`carry_tba_prev`).
    pub carry_tba_prev: Decimal,
    /// To be assigned (zero-based and envelopes).
    pub to_be_assigned: Option<Decimal>,
    /// Left to spend (50/30/20, pay-yourself-first, track-only): `left_budget − left_spent`. `None` too when the
    /// month has neither income nor amounts assigned to spending: there is no budget, so nothing is left or over.
    pub left_to_spend: Option<Decimal>,
    /// What the month allows for spending under the method: the needs and wants targets (50/30/20), income less
    /// the savings target (pay yourself first) or income (track only); what was assigned to spending when that is
    /// more, as without any income.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub left_budget: Option<Decimal>,
    /// Spending counted against [`Self::left_budget`]: net spending in the needs and wants groups (50/30/20), all
    /// spending except saving (pay yourself first, and against what was assigned) or all spending (track only), each
    /// with [`Self::uncategorized_out`].
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub left_spent: Option<Decimal>,
    /// Per-category lines (non-income categories).
    pub categories: Vec<CategoryMonth>,
    /// Group targets (50/30/20 and pay-yourself-first).
    pub groups: Vec<GroupTarget>,
    /// Transactions in the month with no category (excluding transfers).
    pub uncategorized: usize,
    /// Money that went out in those (≥ 0). It is spent all the same, so [`Self::left_spent`] counts it: right after
    /// an import most rows have no category yet.
    #[serde(default)]
    pub uncategorized_out: Decimal,
}

impl BudgetMonth {
    /// Whether a category is over its budget. Under a plan by income one that nobody gave an amount has no limit to be
    /// over; where every bit has to be assigned it has: nothing.
    #[must_use]
    pub fn is_over(&self, c: &CategoryMonth) -> bool {
        c.overspent()
            && (self.to_be_assigned.is_some()
                || c.assigned > Decimal::ZERO
                || c.rollover > Decimal::ZERO)
    }

    /// Looks up a category line.
    pub fn category(&self, id: &str) -> Option<&CategoryMonth> {
        self.categories.iter().find(|c| c.category_id == id)
    }
}

/// 50/30/20 targets for a net income.
pub fn fifty_thirty_twenty(income: Decimal) -> [(String, Decimal, Decimal); 3] {
    let s = |p: i64| Decimal::new(p, 2);
    [
        (GROUP_NEEDS.to_string(), s(50), income * s(50)),
        (GROUP_WANTS.to_string(), s(30), income * s(30)),
        (GROUP_SAVINGS.to_string(), s(20), income * s(20)),
    ]
}

/// Which rows and accounts a budget is about.
struct Scope<'a> {
    off_budget: HashSet<&'a str>,
    account_of: HashMap<&'a str, &'a str>,
}

impl<'a> Scope<'a> {
    fn new(input: &BudgetInput<'a>) -> Self {
        let off_budget: HashSet<&str> = input
            .accounts
            .iter()
            .filter(|a| !a.on_budget)
            .map(|a| a.id.as_str())
            .collect();
        // Only the other side of a transfer is ever looked up.
        let linked: HashSet<&str> = input
            .txns
            .iter()
            .filter_map(|t| t.transfer_id.as_deref())
            .collect();
        let account_of = input
            .txns
            .iter()
            .filter(|t| linked.contains(t.id.as_str()))
            .map(|t| (t.id.as_str(), t.account_id.as_str()))
            .collect();
        Self {
            off_budget,
            account_of,
        }
    }

    fn on_budget(&self, t: &Txn) -> bool {
        !self.off_budget.contains(t.account_id.as_str())
    }

    /// Whether `t` is a transfer that stays inside the budget (its other side is on budget, or unknown).
    fn moves_inside(&self, t: &Txn) -> bool {
        t.transfer_id.as_deref().is_some_and(|other| {
            self.account_of
                .get(other)
                .is_none_or(|a| !self.off_budget.contains(a))
        })
    }
}

/// Longest history a budget month is computed over (50 years); older balances are part of its starting money.
pub const MAX_BUDGET_MONTHS: i32 = 600;

/// The month the budget of `to` starts in: the first month money was assigned to one of its spending categories,
/// `to` itself when nothing was assigned by then, and at most [`MAX_BUDGET_MONTHS`] back.
pub fn start_month(input: &BudgetInput<'_>, to: YearMonth) -> YearMonth {
    let spending: HashSet<&str> = input
        .categories
        .iter()
        .filter(|c| !c.is_income)
        .map(|c| c.id.as_str())
        .collect();
    input
        .assignments
        .iter()
        .filter(|a| !a.amount.is_zero() && spending.contains(a.category_id.as_str()))
        .map(|a| a.month)
        .min()
        .unwrap_or(to)
        .min(to)
        .max(to.plus_months(-MAX_BUDGET_MONTHS))
}

/// The money a budget starting in `from` has to assign before its first income: what its on-budget accounts held
/// the day before (cards count what is owed). Opening balances have no date, so they always count, also of an
/// account added later. Transfers inside the budget are left out on both sides, so one that is still on its way on
/// the first day neither adds nor takes money. Under the income buffer, last month's income is left out: it is this
/// month's income.
pub fn starting_money(input: &BudgetInput<'_>, from: YearMonth) -> Decimal {
    let scope = Scope::new(input);
    let first_day = budget_period(from, input.config.month_start_day).start;
    let counted: HashMap<&str, &Account> = input
        .accounts
        .iter()
        .filter(|a| a.on_budget && a.currency == *input.currency)
        .map(|a| (a.id.as_str(), a))
        .collect();
    let opening: Decimal = counted.values().map(|a| a.opening_balance).sum();
    let before: Decimal = input
        .txns
        .iter()
        .filter(|t| t.counts() && t.date < first_day && !scope.moves_inside(t))
        .filter(|t| {
            counted
                .get(t.account_id.as_str())
                .is_some_and(|a| a.opening_date.is_none_or(|d| t.date >= d))
        })
        .map(|t| t.amount)
        .sum();
    let held_back = if input.config.income_buffer {
        let income: HashSet<&str> = input
            .categories
            .iter()
            .filter(|c| c.is_income)
            .map(|c| c.id.as_str())
            .collect();
        input
            .txns
            .iter()
            .filter(|t| t.counts() && scope.on_budget(t) && !scope.moves_inside(t))
            .filter(|t| budget_month_of(t.date, input.config.month_start_day) == from.prev())
            .filter(|t| counted.contains_key(t.account_id.as_str()))
            .filter(|t| t.category_id.as_deref().is_some_and(|c| income.contains(c)))
            .map(|t| t.amount)
            .sum()
    } else {
        Decimal::ZERO
    };
    opening + before - held_back
}

/// The budget of month `m`, computed from the month the budget started in ([`start_month`]).
pub fn month(input: &BudgetInput<'_>, m: YearMonth) -> Result<BudgetMonth> {
    compute(input, start_month(input, m), m)?
        .pop()
        .ok_or_else(|| FinanceError::invalid("budget month out of range"))
}

/// Computes budget months `from..=to` (inclusive), starting with [`starting_money`]. Months before `from` are not
/// computed, so pass the first month the budget existed as `from` for correct rollovers ([`month`] does).
pub fn compute(
    input: &BudgetInput<'_>,
    from: YearMonth,
    to: YearMonth,
) -> Result<Vec<BudgetMonth>> {
    let cfg = input.config;
    if !(1..=28).contains(&cfg.month_start_day) {
        return Err(FinanceError::invalid("monthStartDay must be 1–28"));
    }
    if from.months_until(to) > 1200 {
        return Err(FinanceError::invalid("budget range too long"));
    }
    let income_cats: HashMap<&str, &Category> = input
        .categories
        .iter()
        .filter(|c| c.is_income)
        .map(|c| (c.id.as_str(), c))
        .collect();
    let spend_cats: Vec<&Category> = input.categories.iter().filter(|c| !c.is_income).collect();

    // Bucket transactions by budget month.
    let mut activity: HashMap<(YearMonth, &str), Decimal> = HashMap::new();
    let mut income: BTreeMap<YearMonth, Decimal> = BTreeMap::new();
    let mut uncategorized: HashMap<YearMonth, (usize, Decimal)> = HashMap::new();
    let scope = Scope::new(input);
    for t in input
        .txns
        .iter()
        .filter(|t| t.counts() && scope.on_budget(t) && !scope.moves_inside(t))
    {
        let m = budget_month_of(t.date, cfg.month_start_day);
        match t.category_id.as_deref() {
            Some(c) if income_cats.contains_key(c) => *income.entry(m).or_default() += t.amount,
            Some(c) => *activity.entry((m, c)).or_default() += t.amount,
            // A transfer out of the budget needs no category to be understood.
            None if t.is_transfer() => {}
            None => {
                let u = uncategorized.entry(m).or_default();
                u.0 += 1;
                u.1 -= t.amount.min(Decimal::ZERO);
            }
        }
    }
    let mut assigned: HashMap<(YearMonth, &str), Decimal> = HashMap::new();
    for a in input.assignments {
        assigned.insert((a.month, a.category_id.as_str()), a.amount);
    }

    let mut out = Vec::new();
    let mut prev_avail: HashMap<&str, Decimal> = HashMap::new();
    let mut prev_tba = starting_money(input, from);
    let mut m = from;
    while m <= to {
        let received = income.get(&m).copied().unwrap_or_default();
        let assignable = if cfg.income_buffer {
            income.get(&m.prev()).copied().unwrap_or_default()
        } else {
            received
        };
        let mut cats = Vec::with_capacity(spend_cats.len());
        let mut released = Decimal::ZERO;
        let mut assigned_total = Decimal::ZERO;
        let mut spending = Decimal::ZERO;
        let mut group_actual: HashMap<&str, Decimal> = HashMap::new();
        for c in &spend_cats {
            let prev = prev_avail.get(c.id.as_str()).copied().unwrap_or_default();
            let rolls = c.rollover || cfg.method == BudgetMethod::Envelopes;
            let rollover = if rolls || prev < Decimal::ZERO {
                prev
            } else {
                Decimal::ZERO
            };
            if !rolls && prev > Decimal::ZERO {
                released += prev;
            }
            let a = assigned
                .get(&(m, c.id.as_str()))
                .copied()
                .unwrap_or_default();
            let act = activity
                .get(&(m, c.id.as_str()))
                .copied()
                .unwrap_or_default();
            let avail = rollover + a + act;
            assigned_total += a;
            spending -= act;
            *group_actual.entry(c.group.as_str()).or_default() -= act;
            cats.push(CategoryMonth {
                category_id: c.id.clone(),
                assigned: a,
                activity: act,
                available: avail,
                rollover,
            });
        }
        for (c, cm) in spend_cats.iter().zip(&cats) {
            prev_avail.insert(c.id.as_str(), cm.available);
        }
        let carry = prev_tba + released;
        let tba = assignable + carry - assigned_total;
        let (unsorted, unsorted_out) = uncategorized.get(&m).copied().unwrap_or_default();
        let (groups, left) = match cfg.method {
            BudgetMethod::FiftyThirtyTwenty => {
                let g: Vec<GroupTarget> = fifty_thirty_twenty(assignable)
                    .into_iter()
                    .map(|(group, share, target)| GroupTarget {
                        actual: group_actual
                            .get(group.as_str())
                            .copied()
                            .unwrap_or_default(),
                        group,
                        share,
                        target,
                    })
                    .collect();
                let spend = g.iter().filter(|x| x.group != GROUP_SAVINGS);
                let budget: Decimal = spend.clone().map(|x| x.target).sum();
                let spent: Decimal = spend.map(|x| x.actual).sum();
                (g, Some((budget, spent)))
            }
            BudgetMethod::PayYourselfFirst => {
                let share =
                    cfg.savings_target_pct.unwrap_or(Decimal::new(20, 0)) / Decimal::ONE_HUNDRED;
                let saving_ids: Vec<&str> = spend_cats
                    .iter()
                    .filter(|c| c.is_saving)
                    .map(|c| c.id.as_str())
                    .collect();
                let saved: Decimal = cats
                    .iter()
                    .filter(|c| saving_ids.contains(&c.category_id.as_str()))
                    .map(|c| -c.activity)
                    .sum();
                let target = assignable * share;
                let g = vec![GroupTarget {
                    group: GROUP_SAVINGS.into(),
                    share,
                    target,
                    actual: saved,
                }];
                (g, Some((assignable - target, spending - saved)))
            }
            BudgetMethod::TrackOnly => (Vec::new(), Some((assignable, spending))),
            BudgetMethod::ZeroBased | BudgetMethod::Envelopes => (Vec::new(), None),
        };
        let left = left
            .and_then(|by_income| {
                // The plan: what was assigned to spending. It is the budget when no income came in, or when it is more
                // than that income allows, so nobody is over a budget they kept to.
                let (planned, spent) = spend_cats
                    .iter()
                    .zip(&cats)
                    .filter(|(c, _)| !c.is_saving)
                    .fold((Decimal::ZERO, Decimal::ZERO), |(a, s), (_, x)| {
                        (a + x.assigned, s - x.activity)
                    });
                if planned > Decimal::ZERO && planned > by_income.0 {
                    Some((planned, spent))
                } else {
                    // Neither income nor a plan: there is no budget.
                    (assignable > Decimal::ZERO).then_some(by_income)
                }
            })
            .map(|(budget, spent)| (budget, spent + unsorted_out));
        out.push(BudgetMonth {
            month: m,
            period: budget_period(m, cfg.month_start_day),
            income: assignable,
            income_received: received,
            assigned_total,
            spending,
            carry_tba_prev: carry,
            to_be_assigned: cfg.method.uses_tba().then_some(tba),
            left_to_spend: left.map(|(b, x)| b - x),
            left_budget: left.map(|(b, _)| b),
            left_spent: left.map(|(_, x)| x),
            categories: cats,
            groups,
            uncategorized: unsorted,
            uncategorized_out: unsorted_out,
        });
        prev_tba = tba;
        m = m.next();
    }
    Ok(out)
}

/// `day_of_period / days_in_period` for `today` (clamped to 0–1).
pub fn pace(period: &Period, today: NaiveDate) -> f64 {
    if today < period.start {
        return 0.0;
    }
    if today > period.end {
        return 1.0;
    }
    period.day_of(today) as f64 / period.days() as f64
}

/// "On track" when spent ÷ assigned ≤ pace + 0.1. Nothing spent is always on track; spending with nothing
/// assigned never is.
pub fn on_track(spent: Decimal, assigned: Decimal, pace: f64) -> bool {
    if spent <= Decimal::ZERO {
        return true;
    }
    if assigned <= Decimal::ZERO {
        return false;
    }
    to_f64(spent / assigned) <= pace + 0.1
}

/// Income stability answer.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum IncomeStability {
    /// Predictable.
    Stable,
    /// Varies somewhat.
    Variable,
    /// Irregular / freelance.
    Irregular,
}

/// Inputs for [`recommend_budget_method`].
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MethodAnswers {
    /// Income stability.
    pub stability: IncomeStability,
    /// Any debt with APR ≥ [`HIGH_APR_PCT`].
    pub has_high_apr_debt: bool,
    /// Cash is tight (balances near zero / frequent overdrafts).
    pub tight_cash: bool,
    /// Current savings rate (0–1), if known.
    pub savings_rate: Option<f64>,
    /// The user asked for something simple.
    pub prefers_simple: bool,
}

/// APR (percent) at or above which debt counts as high-interest.
pub const HIGH_APR_PCT: i64 = 10;

/// A recommendation with a short reason for the wizard.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MethodRecommendation {
    /// Recommended method.
    pub method: BudgetMethod,
    /// Turn on "Budget last month's income".
    pub income_buffer: bool,
    /// Reason id (`irregular_income`, `high_apr_or_tight_cash`, `strong_saver`, `simple`, `default`).
    pub reason: String,
}

/// `recommend_budget_method` (§16.2 Q4): irregular income → zero-based with income buffer; high-APR debt or
/// tight cash → zero-based; stable income with savings rate ≥ 20% → pay-yourself-first; "simple" → 50/30/20.
pub fn recommend_budget_method(a: &MethodAnswers) -> MethodRecommendation {
    let rec = |method, income_buffer, reason: &str| MethodRecommendation {
        method,
        income_buffer,
        reason: reason.into(),
    };
    if a.stability == IncomeStability::Irregular {
        return rec(BudgetMethod::ZeroBased, true, "irregular_income");
    }
    if a.has_high_apr_debt || a.tight_cash {
        return rec(BudgetMethod::ZeroBased, false, "high_apr_or_tight_cash");
    }
    if a.stability == IncomeStability::Stable && a.savings_rate.is_some_and(|r| r >= 0.20) {
        return rec(BudgetMethod::PayYourselfFirst, false, "strong_saver");
    }
    if a.prefers_simple {
        return rec(BudgetMethod::FiftyThirtyTwenty, false, "simple");
    }
    rec(BudgetMethod::FiftyThirtyTwenty, false, "default")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ledger::AccountType;
    use crate::rng::SplitMix64;
    use crate::testutil::{dec, txn};

    fn cat(id: &str, group: &str, income: bool, rollover: bool) -> Category {
        Category {
            id: id.into(),
            name: id.into(),
            group: group.into(),
            is_income: income,
            essential: false,
            rollover,
            variable: true,
            is_saving: group == GROUP_SAVINGS,
        }
    }

    fn usd() -> Currency {
        Currency::new("USD").unwrap()
    }

    fn acct(id: &str, kind: AccountType, opening: &str, on_budget: bool) -> Account {
        Account {
            id: id.into(),
            name: id.into(),
            kind,
            currency: usd(),
            opening_balance: dec(opening),
            opening_date: None,
            apr_pct: None,
            min_payment: None,
            credit_limit: None,
            on_budget,
            low_threshold: None,
            closed: false,
        }
    }

    fn assign(month: &str, category: &str, amount: &str) -> Assignment {
        Assignment {
            month: ym(month),
            category_id: category.into(),
            amount: dec(amount),
        }
    }

    /// Two rows linked as one transfer.
    fn linked(mut a: Txn, mut b: Txn) -> [Txn; 2] {
        a.transfer_id = Some(b.id.clone());
        b.transfer_id = Some(a.id.clone());
        [a, b]
    }

    fn ym(s: &str) -> YearMonth {
        s.parse().unwrap()
    }

    fn with_cat(mut t: Txn, c: &str) -> Txn {
        t.category_id = Some(c.into());
        t
    }

    fn cfg(method: BudgetMethod) -> BudgetConfig {
        BudgetConfig {
            method,
            month_start_day: 1,
            income_buffer: false,
            savings_target_pct: None,
        }
    }

    #[test]
    fn zero_based_rollover_and_release() {
        let cats = vec![
            cat("inc", "Income", true, false),
            cat("food", GROUP_NEEDS, false, false),
            cat("trip", GROUP_WANTS, false, true),
        ];
        let txns = vec![
            with_cat(txn("1", "a", "2026-01-01", "3000"), "inc"),
            with_cat(txn("2", "a", "2026-01-10", "-450"), "food"),
            with_cat(txn("3", "a", "2026-01-15", "-50"), "trip"),
            with_cat(txn("4", "a", "2026-02-01", "3000"), "inc"),
            with_cat(txn("5", "a", "2026-02-10", "-650"), "food"),
            {
                let mut t = with_cat(txn("6", "a", "2026-02-11", "-999"), "food");
                t.transfer_id = Some("x".into());
                t
            },
            txn("7", "a", "2026-02-12", "-5"),
        ];
        let asg = vec![
            Assignment {
                month: ym("2026-01"),
                category_id: "food".into(),
                amount: dec("500"),
            },
            Assignment {
                month: ym("2026-01"),
                category_id: "trip".into(),
                amount: dec("200"),
            },
            Assignment {
                month: ym("2026-02"),
                category_id: "food".into(),
                amount: dec("500"),
            },
        ];
        let c = cfg(BudgetMethod::ZeroBased);
        let input = BudgetInput {
            config: &c,
            categories: &cats,
            currency: &usd(),
            accounts: &[],
            txns: &txns,
            assignments: &asg,
        };
        let months = compute(&input, ym("2026-01"), ym("2026-03")).unwrap();
        let jan = &months[0];
        assert_eq!(jan.to_be_assigned, Some(dec("2300")));
        assert_eq!(jan.category("food").unwrap().available, dec("50"));
        assert_eq!(jan.category("trip").unwrap().available, dec("150"));
        let feb = &months[1];
        // food's +50 is released to TBA; trip rolls 150.
        assert_eq!(feb.carry_tba_prev, dec("2350"));
        assert_eq!(feb.to_be_assigned, Some(dec("4850")));
        assert_eq!(feb.category("food").unwrap().available, dec("-150"));
        assert!(feb.category("food").unwrap().overspent());
        assert_eq!(feb.category("trip").unwrap().rollover, dec("150"));
        assert_eq!(feb.uncategorized, 1);
        let mar = &months[2];
        // Overspend carries even without rollover.
        assert_eq!(mar.category("food").unwrap().rollover, dec("-150"));
        assert_eq!(mar.to_be_assigned, Some(dec("4850")));
    }

    #[test]
    fn fifty_thirty_twenty_left_to_spend() {
        let cats = vec![
            cat("inc", "Income", true, false),
            cat("rent", GROUP_NEEDS, false, false),
            cat("fun", GROUP_WANTS, false, false),
        ];
        let txns = vec![
            with_cat(txn("1", "a", "2026-03-01", "4000"), "inc"),
            with_cat(txn("2", "a", "2026-03-02", "-1500"), "rent"),
            with_cat(txn("3", "a", "2026-03-05", "-300"), "fun"),
        ];
        let c = cfg(BudgetMethod::FiftyThirtyTwenty);
        let input = BudgetInput {
            config: &c,
            categories: &cats,
            currency: &usd(),
            accounts: &[],
            txns: &txns,
            assignments: &[],
        };
        let m = &compute(&input, ym("2026-03"), ym("2026-03")).unwrap()[0];
        assert_eq!(m.to_be_assigned, None);
        assert_eq!(m.groups[0].target, dec("2000.00"));
        assert_eq!(m.groups[0].actual, dec("1500"));
        // (2000 − 1500) + (1200 − 300)
        assert_eq!(m.left_to_spend, Some(dec("1400.00")));
        // The parts the Budget page shows: 80% of income for needs and wants, less what they spent.
        assert_eq!(m.left_budget, Some(dec("3200.00")));
        assert_eq!(m.left_spent, Some(dec("1800")));
        // 100 that went out without a category yet is gone too; 25 that came in without one is not income yet.
        let mut txns = txns.clone();
        txns.push(txn("4", "a", "2026-03-06", "-100"));
        txns.push(txn("5", "a", "2026-03-07", "25"));
        let input = BudgetInput {
            txns: &txns,
            ..input
        };
        let m = &compute(&input, ym("2026-03"), ym("2026-03")).unwrap()[0];
        assert_eq!(m.uncategorized_out, dec("100"));
        assert_eq!(m.left_spent, Some(dec("1900")));
        assert_eq!(m.left_to_spend, Some(dec("1300.00")));
    }

    /// Someone who plans without a paycheck: what was assigned is the budget. Nothing assigned and nothing in: no
    /// budget at all, so nothing can be over it.
    #[test]
    fn without_income_the_plan_is_the_budget() {
        let cats = vec![
            cat("inc", "Income", true, false),
            cat("food", GROUP_NEEDS, false, false),
            cat("out", GROUP_WANTS, false, false),
            cat("cup", "Everyday", false, false),
            Category {
                is_saving: true,
                ..cat("save", GROUP_SAVINGS, false, false)
            },
        ];
        let txns = vec![
            with_cat(txn("1", "a", "2026-12-20", "-62.40"), "food"),
            txn("2", "a", "2026-12-21", "-24.50"),
            with_cat(txn("3", "a", "2026-12-22", "-12"), "cup"),
        ];
        let plan = |rows: &[(&str, &str)]| -> Vec<Assignment> {
            rows.iter()
                .map(|(c, a)| Assignment {
                    month: ym("2026-12"),
                    category_id: (*c).into(),
                    amount: dec(a),
                })
                .collect()
        };
        for method in [
            BudgetMethod::FiftyThirtyTwenty,
            BudgetMethod::PayYourselfFirst,
            BudgetMethod::TrackOnly,
        ] {
            let c = cfg(method);
            let run = |txns: &[Txn], assignments: &[Assignment]| {
                compute(
                    &BudgetInput {
                        config: &c,
                        categories: &cats,
                        currency: &usd(),
                        accounts: &[],
                        txns,
                        assignments,
                    },
                    ym("2026-12"),
                    ym("2026-12"),
                )
                .unwrap()
                .remove(0)
            };
            let m = run(&txns, &[]);
            assert_eq!(
                (m.left_to_spend, m.left_budget, m.left_spent),
                (None, None, None),
                "{method:?}: no plan, no income, nothing to be over"
            );
            let some = plan(&[
                ("food", "400"),
                ("cup", "120"),
                ("out", "150"),
                ("save", "50"),
            ]);
            let m = run(&txns, &some);
            // What is put aside is not to spend; what has no category yet is spent all the same.
            assert_eq!(m.left_budget, Some(dec("670")), "{method:?}");
            assert_eq!(m.left_spent, Some(dec("98.90")), "{method:?}");
            assert_eq!(m.left_to_spend, Some(dec("571.10")), "{method:?}");
            let few = run(&txns, &plan(&[("food", "50")]));
            let over: Vec<&str> = few
                .categories
                .iter()
                .filter(|c| few.is_over(c))
                .map(|c| c.category_id.as_str())
                .collect();
            assert_eq!(over, ["food"], "{method:?}: nobody gave the cup an amount");
            // Two dollars of interest do not turn a plan of 670 into a budget of 1.60.
            let mut more = txns.clone();
            more.push(with_cat(txn("4", "a", "2026-12-23", "2"), "inc"));
            assert_eq!(
                run(&more, &some).left_to_spend,
                Some(dec("571.10")),
                "{method:?}"
            );
            // An income that allows more than the plan is the budget, by the method.
            more.push(with_cat(txn("5", "a", "2026-12-23", "4000"), "inc"));
            assert!(
                run(&more, &some).left_budget > Some(dec("3000")),
                "{method:?}"
            );
        }
    }

    #[test]
    fn income_buffer_and_start_day() {
        let cats = vec![cat("inc", "Income", true, false)];
        let txns = vec![
            with_cat(txn("1", "a", "2026-01-20", "1000"), "inc"),
            with_cat(txn("2", "a", "2026-02-14", "700"), "inc"),
        ];
        let mut c = cfg(BudgetMethod::ZeroBased);
        c.income_buffer = true;
        c.month_start_day = 15;
        let input = BudgetInput {
            config: &c,
            categories: &cats,
            currency: &usd(),
            accounts: &[],
            txns: &txns,
            assignments: &[],
        };
        let months = compute(&input, ym("2026-01"), ym("2026-02")).unwrap();
        // Jan 15–Feb 14 receives both; February assigns January's income.
        assert_eq!(months[0].income_received, dec("1700"));
        assert_eq!(months[0].income, dec("0"));
        assert_eq!(months[1].income, dec("1700"));
        assert!(
            compute(
                &BudgetInput {
                    config: &BudgetConfig {
                        month_start_day: 29,
                        ..c.clone()
                    },
                    ..input
                },
                ym("2026-01"),
                ym("2026-01")
            )
            .is_err()
        );
    }

    #[test]
    fn envelopes_roll_everything() {
        let cats = vec![cat("food", GROUP_NEEDS, false, false)];
        let asg = vec![Assignment {
            month: ym("2026-01"),
            category_id: "food".into(),
            amount: dec("100"),
        }];
        let c = cfg(BudgetMethod::Envelopes);
        let input = BudgetInput {
            config: &c,
            categories: &cats,
            currency: &usd(),
            accounts: &[],
            txns: &[],
            assignments: &asg,
        };
        let months = compute(&input, ym("2026-01"), ym("2026-02")).unwrap();
        assert_eq!(months[1].category("food").unwrap().available, dec("100"));
        assert_eq!(months[1].to_be_assigned, Some(dec("-100")));
    }

    #[test]
    fn identity_holds_on_random_ledgers() {
        let mut rng = SplitMix64::new(42);
        for case in 0..60 {
            let cats: Vec<Category> = (0..5)
                .map(|i| {
                    cat(
                        &format!("c{i}"),
                        [GROUP_NEEDS, GROUP_WANTS, GROUP_SAVINGS][i % 3],
                        i == 0,
                        rng.below(2) == 1,
                    )
                })
                .collect();
            let mut txns = Vec::new();
            for k in 0..80 {
                let d = NaiveDate::from_ymd_opt(
                    2026,
                    1 + rng.below(6) as u32,
                    1 + rng.below(28) as u32,
                )
                .unwrap();
                let c = rng.below(6);
                let amt = Decimal::new(rng.below(200_000) as i64 - 100_000, 2);
                let mut t = txn(&k.to_string(), "a", &d.to_string(), &amt.to_string());
                if c < 5 {
                    t.category_id = Some(format!("c{c}"));
                }
                if c == 0 {
                    t.amount = t.amount.abs();
                }
                txns.push(t);
            }
            let asg: Vec<Assignment> = (0..20)
                .map(|_| Assignment {
                    month: YearMonth::new(2026, 1 + rng.below(6) as u32).unwrap(),
                    category_id: format!("c{}", 1 + rng.below(4)),
                    amount: Decimal::new(rng.below(100_000) as i64, 2),
                })
                .collect();
            let method = if case % 2 == 0 {
                BudgetMethod::ZeroBased
            } else {
                BudgetMethod::Envelopes
            };
            let c = BudgetConfig {
                method,
                month_start_day: 1 + rng.below(28) as u8,
                income_buffer: case % 3 == 0,
                savings_target_pct: None,
            };
            let input = BudgetInput {
                config: &c,
                categories: &cats,
                currency: &usd(),
                accounts: &[],
                txns: &txns,
                assignments: &asg,
            };
            let months = compute(&input, ym("2025-12"), ym("2026-07")).unwrap();
            let mut income = starting_money(&input, ym("2025-12"));
            let mut activity = Decimal::ZERO;
            for m in &months {
                income += m.income;
                activity += m.categories.iter().map(|c| c.activity).sum::<Decimal>();
                let avail: Decimal = m.categories.iter().map(|c| c.available).sum();
                assert_eq!(
                    avail + m.to_be_assigned.unwrap(),
                    income + activity,
                    "case {case} month {}",
                    m.month
                );
            }
        }
    }

    #[test]
    fn the_budget_holds_what_the_accounts_hold() {
        // Every row categorised, transfers on one day: categories plus To be assigned are the on-budget money, to
        // the cent, whenever the budget started.
        let mut rng = SplitMix64::new(7);
        for case in 0..60 {
            let cats: Vec<Category> = (0..4)
                .map(|i| cat(&format!("c{i}"), GROUP_NEEDS, i == 0, rng.below(2) == 1))
                .collect();
            let accounts = [
                acct("chk", AccountType::Checking, "812.40", true),
                acct("card", AccountType::CreditCard, "-95.15", true),
                acct("loan", AccountType::AutoLoan, "-5000", false),
            ];
            let mut txns = Vec::new();
            for k in 0..90 {
                let d = format!("2026-{:02}-{:02}", 1 + rng.below(8), 1 + rng.below(28));
                let amt = Decimal::new(rng.below(200_000) as i64 - 100_000, 2);
                let from = ["chk", "card", "loan"][rng.below(3)];
                let c = format!("c{}", rng.below(4));
                let a = with_cat(txn(&format!("a{k}"), from, &d, &amt.to_string()), &c);
                if k % 3 == 0 {
                    let to = ["card", "loan", "chk"][["chk", "card", "loan"]
                        .iter()
                        .position(|x| *x == from)
                        .unwrap()];
                    let b = with_cat(txn(&format!("b{k}"), to, &d, &(-amt).to_string()), &c);
                    txns.extend(linked(a, b));
                } else {
                    txns.push(a);
                }
            }
            let asg: Vec<Assignment> = (0..12)
                .map(|_| Assignment {
                    month: YearMonth::new(2026, 3 + rng.below(5) as u32).unwrap(),
                    category_id: format!("c{}", 1 + rng.below(3)),
                    amount: Decimal::new(rng.below(100_000) as i64, 2),
                })
                .collect();
            let mut c = cfg(if case % 2 == 0 {
                BudgetMethod::ZeroBased
            } else {
                BudgetMethod::Envelopes
            });
            c.month_start_day = 1 + rng.below(28) as u8;
            let cur = usd();
            let input = BudgetInput {
                config: &c,
                currency: &cur,
                categories: &cats,
                accounts: &accounts,
                txns: &txns,
                assignments: &asg,
            };
            for to in ["2026-02", "2026-05", "2026-09"] {
                let m = month(&input, ym(to)).unwrap();
                let held: Decimal = accounts
                    .iter()
                    .filter(|a| a.on_budget)
                    .map(|a| crate::ledger::balance_as_of(a, &txns, m.period.end))
                    .sum();
                let avail: Decimal = m.categories.iter().map(|c| c.available).sum();
                assert_eq!(avail + m.to_be_assigned.unwrap(), held, "case {case} {to}");
            }
        }
    }

    #[test]
    fn pace_and_track() {
        let p = budget_period(ym("2026-04"), 1);
        assert!((pace(&p, "2026-04-15".parse().unwrap()) - 0.5).abs() < 1e-9);
        assert_eq!(pace(&p, "2026-05-15".parse().unwrap()), 1.0);
        assert!(on_track(dec("55"), dec("100"), 0.5));
        assert!(!on_track(dec("61"), dec("100"), 0.5));
        assert!(!on_track(dec("1"), dec("0"), 0.5));
        assert!(on_track(dec("0"), dec("0"), 0.0));
    }

    #[test]
    fn recommendations() {
        let base = MethodAnswers {
            stability: IncomeStability::Stable,
            has_high_apr_debt: false,
            tight_cash: false,
            savings_rate: Some(0.25),
            prefers_simple: false,
        };
        assert_eq!(
            recommend_budget_method(&base).method,
            BudgetMethod::PayYourselfFirst
        );
        let r = recommend_budget_method(&MethodAnswers {
            stability: IncomeStability::Irregular,
            ..base.clone()
        });
        assert_eq!((r.method, r.income_buffer), (BudgetMethod::ZeroBased, true));
        assert_eq!(
            recommend_budget_method(&MethodAnswers {
                has_high_apr_debt: true,
                ..base.clone()
            })
            .method,
            BudgetMethod::ZeroBased
        );
        assert_eq!(
            recommend_budget_method(&MethodAnswers {
                savings_rate: Some(0.05),
                prefers_simple: true,
                ..base
            })
            .method,
            BudgetMethod::FiftyThirtyTwenty
        );
    }

    fn household() -> Vec<Category> {
        vec![
            cat("inc", "Income", true, false),
            cat("rent", GROUP_NEEDS, false, false),
            cat("food", GROUP_NEEDS, false, false),
            cat("debt", GROUP_SAVINGS, false, false),
        ]
    }

    #[test]
    fn spending_from_before_the_budget_started_is_not_overspending() {
        // Three past months of history, then a budget from December: rent 2,000 assigned and paid.
        let cats = household();
        let mut txns = Vec::new();
        for m in ["09", "10", "11", "12"] {
            for (id, day, amount, c) in [
                ("pay", "01", "3000", "inc"),
                ("rent", "02", "-2000", "rent"),
                ("food", "10", "-400", "food"),
            ] {
                txns.push(with_cat(
                    txn(
                        &format!("{id}{m}"),
                        "chk",
                        &format!("2026-{m}-{day}"),
                        amount,
                    ),
                    c,
                ));
            }
        }
        let asg = [
            assign("2026-12", "rent", "2000"),
            assign("2026-12", "food", "500"),
            // Neither a cleared amount nor one for a deleted category starts a budget.
            assign("2026-09", "food", "0"),
            assign("2026-09", "gone", "50"),
        ];
        let accounts = [acct("chk", AccountType::Checking, "0", true)];
        for method in [
            BudgetMethod::ZeroBased,
            BudgetMethod::Envelopes,
            BudgetMethod::FiftyThirtyTwenty,
        ] {
            let c = cfg(method);
            let cur = usd();
            let input = BudgetInput {
                config: &c,
                currency: &cur,
                categories: &cats,
                accounts: &accounts,
                txns: &txns,
                assignments: &asg,
            };
            assert_eq!(start_month(&input, ym("2026-12")), ym("2026-12"));
            assert_eq!(start_month(&input, ym("2026-10")), ym("2026-10"));
            assert_eq!(start_month(&input, ym("2027-02")), ym("2026-12"));
            let dec_ = month(&input, ym("2026-12")).unwrap();
            assert_eq!(dec_.category("rent").unwrap().available, dec("0"));
            assert_eq!(dec_.category("rent").unwrap().rollover, dec("0"));
            assert_eq!(dec_.category("food").unwrap().available, dec("100"));
            if method.uses_tba() {
                // 3 × 600 kept before the budget, 3,000 pay, 2,500 assigned: what the account holds (2,400) less
                // what the categories hold (100).
                assert_eq!(dec_.carry_tba_prev, dec("1800"));
                assert_eq!(dec_.to_be_assigned, Some(dec("2300")));
            }
        }
    }

    #[test]
    fn money_already_in_the_accounts_is_to_be_assigned() {
        let cats = household();
        let txns = [
            with_cat(txn("p", "chk", "2026-12-01", "3000"), "inc"),
            with_cat(txn("g", "card", "2026-11-20", "-150"), "food"),
        ];
        let mut euro = acct("eur", AccountType::Savings, "9000", true);
        euro.currency = Currency::new("EUR").unwrap();
        let mut accounts = vec![
            acct("chk", AccountType::Checking, "3200", true),
            // Owed when the card was added, plus one purchase in November.
            acct("card", AccountType::CreditCard, "-50", true),
            acct("401k", AccountType::Investment, "80000", false),
            euro,
        ];
        let c = cfg(BudgetMethod::ZeroBased);
        let cur = usd();
        let tba = |accounts: &[Account], asg: &[Assignment], m: &str| {
            month(
                &BudgetInput {
                    config: &c,
                    currency: &cur,
                    categories: &cats,
                    accounts,
                    txns: &txns,
                    assignments: asg,
                },
                ym(m),
            )
            .unwrap()
            .to_be_assigned
        };
        assert_eq!(tba(&accounts, &[], "2026-12"), Some(dec("6000")));
        let asg = [assign("2026-12", "rent", "2000")];
        assert_eq!(tba(&accounts, &asg, "2026-12"), Some(dec("4000")));
        // An account added later brings its balance along, in every month.
        accounts.push(acct("sav", AccountType::Savings, "500", true));
        assert_eq!(tba(&accounts, &asg, "2026-12"), Some(dec("4500")));
        assert_eq!(tba(&accounts, &asg, "2027-01"), Some(dec("6500")));
        // No accounts, no transactions, nothing assigned.
        assert_eq!(tba(&[], &[], "2026-10"), Some(dec("0")));
    }

    #[test]
    fn a_transfer_out_of_the_budget_is_activity_and_one_inside_it_is_not() {
        let cats = household();
        let accounts = [
            acct("chk", AccountType::Checking, "0", true),
            acct("card", AccountType::CreditCard, "0", true),
            acct("car", AccountType::AutoLoan, "-9000", false),
            acct("brk", AccountType::Investment, "0", false),
        ];
        let mut txns = vec![with_cat(txn("p", "chk", "2026-11-01", "3000"), "inc")];
        // A loan payment: off budget on the other side, so the category pays it.
        txns.extend(linked(
            with_cat(txn("l1", "chk", "2026-11-05", "-345"), "debt"),
            with_cat(txn("l2", "car", "2026-11-05", "345"), "debt"),
        ));
        // A card payment stays inside the budget, whatever category it carries.
        txns.extend(linked(
            with_cat(txn("c1", "chk", "2026-11-06", "-200"), "food"),
            txn("c2", "card", "2026-11-07", "200"),
        ));
        // Money moved to the brokerage without a category is not "uncategorised".
        txns.extend(linked(
            txn("b1", "chk", "2026-11-08", "-100"),
            txn("b2", "brk", "2026-11-08", "100"),
        ));
        // A row of an off-budget account is no spending of the budget, nor income to assign.
        txns.push(with_cat(txn("f", "brk", "2026-11-09", "-40"), "food"));
        txns.push(with_cat(txn("v", "brk", "2026-11-10", "12"), "inc"));
        txns.push(txn("u", "chk", "2026-11-11", "-5"));
        let c = cfg(BudgetMethod::ZeroBased);
        let cur = usd();
        let input = BudgetInput {
            config: &c,
            currency: &cur,
            categories: &cats,
            accounts: &accounts,
            txns: &txns,
            assignments: &[assign("2026-11", "debt", "345")],
        };
        let nov = month(&input, ym("2026-11")).unwrap();
        assert_eq!(nov.category("debt").unwrap().activity, dec("-345"));
        assert_eq!(nov.category("debt").unwrap().available, dec("0"));
        assert_eq!(nov.category("food").unwrap().activity, dec("0"));
        assert_eq!(nov.income, dec("3000"));
        assert_eq!(nov.uncategorized, 1);
        assert_eq!(nov.uncategorized_out, dec("5"));
        assert_eq!(nov.to_be_assigned, Some(dec("2655")));
        let dec_ = month(&input, ym("2026-12")).unwrap();
        assert_eq!(dec_.to_be_assigned, Some(dec("2655")));
    }

    #[test]
    fn a_transfer_under_way_when_the_budget_starts_costs_nothing() {
        let cats = household();
        let accounts = [
            acct("chk", AccountType::Checking, "1000", true),
            acct("card", AccountType::CreditCard, "-400", true),
        ];
        let txns = linked(
            txn("c1", "chk", "2026-11-30", "-400"),
            txn("c2", "card", "2026-12-02", "400"),
        );
        let c = cfg(BudgetMethod::ZeroBased);
        let cur = usd();
        let input = BudgetInput {
            config: &c,
            currency: &cur,
            categories: &cats,
            accounts: &accounts,
            txns: &txns,
            assignments: &[],
        };
        let m = month(&input, ym("2026-12")).unwrap();
        assert_eq!(m.to_be_assigned, Some(dec("600")));
    }

    #[test]
    fn last_months_income_is_not_counted_twice_under_the_buffer() {
        let cats = household();
        let accounts = [acct("chk", AccountType::Checking, "500", true)];
        let txns = [
            with_cat(txn("1", "chk", "2026-11-20", "1000"), "inc"),
            with_cat(txn("2", "chk", "2026-12-20", "700"), "inc"),
        ];
        let mut c = cfg(BudgetMethod::ZeroBased);
        c.income_buffer = true;
        let cur = usd();
        let input = BudgetInput {
            config: &c,
            currency: &cur,
            categories: &cats,
            accounts: &accounts,
            txns: &txns,
            assignments: &[assign("2026-12", "rent", "1200")],
        };
        // The account holds 1,500 on 1 December; December's 700 waits for January.
        let m = month(&input, ym("2026-12")).unwrap();
        assert_eq!(m.income, dec("1000"));
        assert_eq!(m.to_be_assigned, Some(dec("300")));
        let jan = month(&input, ym("2027-01")).unwrap();
        // Rent's unspent 1,200 comes back with December's income.
        assert_eq!(jan.to_be_assigned, Some(dec("2200")));
    }
}
