//! One category over time: what each category cost in each of the last months (1.0). One read of the ledger, instead of
//! twelve spending breakdowns.

use super::*;

/// `finance_category_history` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CategoryHistoryReq {
    instance_id: String,
    /// The last month, `YYYY-MM`.
    month: String,
    /// How many months, that one included (1 to 36).
    months: u32,
}

/// One category's row.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryHistoryRow {
    /// Absent for what has no category yet.
    #[serde(skip_serializing_if = "Option::is_none")]
    category_id: Option<String>,
    name: String,
    group: String,
    /// Spent in each month, oldest first; below zero when more came back than went out.
    amounts: Vec<String>,
    total: String,
    /// A month's usual amount: the total of the finished months divided by them (see `average_over`).
    average: String,
}

/// `finance_category_history` result.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryHistoryDto {
    currency: String,
    /// `YYYY-MM`, oldest first.
    months: Vec<String>,
    rows: Vec<CategoryHistoryRow>,
    /// All categories together, per month.
    totals: Vec<String>,
    /// The finished months an average is taken over: from the first transaction on, the running month left out.
    average_over: usize,
}

/// `finance_category_history` over a loaded ledger (pure).
pub fn category_history(
    l: &Ledger,
    last: YearMonth,
    months: u32,
    today: NaiveDate,
) -> CategoryHistoryDto {
    let n = months.clamp(1, 36) as i32;
    let span: Vec<YearMonth> = (0..n).map(|k| last.plus_months(k + 1 - n)).collect();
    let running = YearMonth::of(today);
    let first = l.txns.iter().map(|t| t.date).min().map(YearMonth::of);
    let finished: Vec<bool> = {
        let f: Vec<bool> = span
            .iter()
            .map(|m| *m < running && first.is_some_and(|x| *m >= x))
            .collect();
        // Only the running month so far: it is all there is to go by.
        if f.contains(&true) {
            f
        } else {
            span.iter().map(|m| *m == running).collect()
        }
    };
    let average_over = finished.iter().filter(|x| **x).count();
    let mut rows: BTreeMap<String, Vec<Decimal>> = BTreeMap::new();
    for (i, m) in span.iter().enumerate() {
        for (key, amount) in emp_finance::metrics::spending_by_category(
            &l.txns,
            &l.categories,
            m.first_day(),
            m.last_day(),
        ) {
            rows.entry(key)
                .or_insert_with(|| vec![Decimal::ZERO; span.len()])[i] = amount;
        }
    }
    let mut totals = vec![Decimal::ZERO; span.len()];
    for a in rows.values() {
        for (t, x) in totals.iter_mut().zip(a) {
            *t += x;
        }
    }
    let row = |category: Option<&Category>, amounts: Vec<Decimal>| {
        let total: Decimal = amounts.iter().sum();
        let usual: Decimal = amounts
            .iter()
            .zip(&finished)
            .filter(|(_, f)| **f)
            .map(|(a, _)| *a)
            .sum();
        CategoryHistoryRow {
            category_id: category.map(|c| c.id.clone()),
            name: category.map_or_else(|| "No category yet".to_owned(), |c| c.name.clone()),
            group: category.map(|c| c.group.clone()).unwrap_or_default(),
            amounts: amounts.into_iter().map(m2).collect(),
            total: m2(total),
            average: m2(if average_over == 0 {
                Decimal::ZERO
            } else {
                usual / Decimal::from(average_over)
            }),
        }
    };
    // In the budget's own order, what has no category last.
    let mut out: Vec<CategoryHistoryRow> = l
        .categories
        .iter()
        .filter_map(|c| rows.remove(&c.id).map(|a| row(Some(c), a)))
        .collect();
    let mut rest = vec![Decimal::ZERO; span.len()];
    for a in rows.into_values() {
        for (t, x) in rest.iter_mut().zip(a) {
            *t += x;
        }
    }
    if rest.iter().any(|x| !x.is_zero()) {
        out.push(row(None, rest));
    }
    CategoryHistoryDto {
        currency: l.currency.clone(),
        months: span.iter().map(ToString::to_string).collect(),
        rows: out,
        totals: totals.into_iter().map(m2).collect(),
        average_over,
    }
}

/// `finance_category_history({ instanceId, month, months }) → { currency, months, rows, totals, averageOver }`: spending per
/// category and month. Splits count by their parts; transfers do not count.
#[tauri::command]
pub async fn finance_category_history(
    app: AppHandle,
    req: CategoryHistoryReq,
) -> ApiResult<CategoryHistoryDto> {
    validate::id("instanceId", &req.instance_id)?;
    let last = month("month", &req.month)?;
    if !(1..=36).contains(&req.months) {
        return Err(ApiError::invalid("months", "must be 1 to 36"));
    }
    blocking(move || {
        let store = app.state::<AppState>().session()?;
        let l = Ledger::load(&store, &req.instance_id)?;
        Ok(category_history(&l, last, req.months, local_today(&store)))
    })
    .await
}
