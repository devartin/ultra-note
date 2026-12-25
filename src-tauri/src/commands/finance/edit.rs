//! Commands that correct Money in place (1.0): an account's balance and terms, budget categories, recurring items, and
//! a transfer whose other half is missing. The browser mock's `financeEdit.ts` makes the same checks.

use super::*;

/// Deserialises a number that may be absent (`None`), `null` (`Some(None)`) or a value.
fn double_num<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<Option<f64>>, D::Error> {
    Option::<f64>::deserialize(d).map(Some)
}

/// `cat.target_type`.
const TARGET_TYPES: OptionKeys = &[("none", &[]), ("monthly", &[]), ("by_date", &["By date"])];

type Values = BTreeMap<String, Option<CellValue>>;

/// The new value of a money column: text sets it, `null` or an empty text clears it.
fn money_or_none(field: &str, v: Option<&str>, cur: &str) -> ApiResult<Option<CellValue>> {
    let Some(s) = v.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    let d = dec(field, s)?;
    if d < Decimal::ZERO {
        return Err(ApiError::invalid(field, "must not be negative"));
    }
    Ok(Some(money_cell(d, cur)))
}

/// Writes `values` to the row `id`, or to a new row (cells that would be empty are left out).
fn put(store: &Store, d: &InstanceDb, id: Option<&str>, values: Values) -> ApiResult<String> {
    if let Some(id) = id {
        if !values.is_empty() {
            store.db_rows_update(vec![RowUpdate {
                id: id.to_owned(),
                values,
                base_rev: None,
            }])?;
        }
        return Ok(id.to_owned());
    }
    let cells = values
        .into_iter()
        .filter_map(|(k, v)| Some((k, v?)))
        .collect();
    store
        .db_rows_insert_bulk(d.id(), vec![cells], None)?
        .into_iter()
        .next()
        .ok_or_else(|| ApiError::internal("row not created"))
}

// ───────────────────────────────────────────────────────────────────────────── accounts

/// `finance_account_update` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AccountUpdateReq {
    instance_id: String,
    id: String,
    #[serde(default)]
    name: Option<String>,
    /// `acct.type` key.
    #[serde(default, rename = "type")]
    kind: Option<String>,
    #[serde(default)]
    institution: Option<String>,
    /// What the account holds now; for a card or loan the amount owed (either sign).
    #[serde(default)]
    balance_today: Option<String>,
    #[serde(default, deserialize_with = "double_num")]
    apr: Option<Option<f64>>,
    #[serde(default, deserialize_with = "double_opt")]
    limit: Option<Option<String>>,
    #[serde(default, deserialize_with = "double_opt")]
    min_payment: Option<Option<String>>,
    #[serde(default)]
    on_budget: Option<bool>,
    #[serde(default)]
    closed: Option<bool>,
}

/// `finance_account_update` (testable body).
pub fn account_update(store: &Store, req: &AccountUpdateReq) -> ApiResult<String> {
    let l = Ledger::load(store, &req.instance_id)?;
    let d = l.db("accounts")?;
    let a = l
        .accounts
        .iter()
        .find(|a| a.id == req.id)
        .ok_or_else(|| ApiError::not_found("account"))?;
    let cur = a.currency.code();
    let mut v = Values::new();
    let mut kind = a.kind;
    if let Some(k) = &req.kind {
        if !ACCT_TYPES.iter().any(|(x, _)| x == k) {
            return Err(ApiError::invalid("type", "unknown account type"));
        }
        let (p, cell) = l
            .option("accounts", "acct.type", &["Type"], k, ACCT_TYPES)
            .ok_or_else(|| ApiError::invalid("type", "the Type column has no option for this"))?;
        v.insert(p, Some(cell));
        kind = account_type(Some(k));
    }
    if let Some(n) = &req.name {
        validate::non_empty("name", n, 500)?;
        v.insert(d.title_id().to_owned(), Some(CellValue::text(n.trim())));
    }
    if let (Some(i), Some(p)) = (
        &req.institution,
        d.keyed_id("institution", &["Institution"]),
    ) {
        validate::bounded("institution", i, 500)?;
        v.insert(
            p,
            Some(i.trim())
                .filter(|s| !s.is_empty())
                .map(CellValue::text),
        );
    }
    if let (Some(b), Some(p)) = (
        &req.balance_today,
        d.col_id("acct.opening", &["Opening balance"]),
    ) {
        let entered = dec("balanceToday", b)?;
        // What the account's own rows add up to; the opening balance makes up the rest.
        let rows = l.balance(a, local_today(store)) - a.opening_balance;
        let opening = emp_finance::ledger::opening_as_counted(kind, entered) - rows;
        // A card or loan opens with an amount owed, so rows that already owe more than this cannot be explained by it.
        if kind.is_liability() && opening > Decimal::ZERO {
            return Err(ApiError::invalid(
                "balanceToday",
                "the transactions in this account add up to more than that: a payment may be missing",
            ));
        }
        v.insert(p, Some(money_cell(opening, cur)));
        // It is what the bank shows today: the account is checked as of today, also when no opening was needed.
        if let Some(p) = d
            .col_id("acct.reconciled", &[])
            .or_else(|| d.keyed_id("last_reconciled", &["Last reconciled"]))
        {
            v.insert(p, Some(date_cell(local_today(store))));
        }
    }
    if let (Some(x), Some(p)) = (req.apr, d.col_id("acct.apr", &["APR"])) {
        if let Some(x) = x {
            validate::finite("apr", x)?;
        }
        v.insert(p, x.map(CellValue::number));
    }
    for (field, value, role, name) in [
        ("limit", &req.limit, "acct.limit", "Credit limit"),
        (
            "minPayment",
            &req.min_payment,
            "acct.min_payment",
            "Min payment",
        ),
    ] {
        if let (Some(x), Some(p)) = (value, d.col_id(role, &[name])) {
            v.insert(p, money_or_none(field, x.as_deref(), cur)?);
        }
    }
    if let (Some(x), Some(p)) = (req.on_budget, d.col_id("acct.on_budget", &["On budget"])) {
        v.insert(p, Some(CellValue::Check { v: x }));
    }
    if let (Some(x), Some(p)) = (req.closed, d.keyed_id("closed", &["Closed"])) {
        v.insert(p, Some(CellValue::Check { v: x }));
    }
    put(store, d, Some(&a.id), v)
}

/// `finance_account_update({ instanceId, id, name?, type?, institution?, balanceToday?, apr?, limit?, minPayment?,
/// onBudget?, closed? }) → { id }`: edits an account; only what is given changes (`null` clears). `balanceToday` sets
/// the opening balance so that today's balance reads that.
#[tauri::command]
pub async fn finance_account_update(app: AppHandle, req: AccountUpdateReq) -> ApiResult<IdDto> {
    validate::id("instanceId", &req.instance_id)?;
    validate::id("id", &req.id)?;
    blocking(move || {
        let store = app.state::<AppState>().session()?;
        Ok(IdDto {
            id: account_update(&store, &req)?,
        })
    })
    .await
}

// ───────────────────────────────────────────────────────────────────────────── categories

/// `finance_category_upsert` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CategoryUpsertReq {
    instance_id: String,
    /// Absent adds a category.
    #[serde(default)]
    id: Option<String>,
    #[serde(default)]
    name: Option<String>,
    /// A group's name as `finance_ledger` gives it.
    #[serde(default)]
    group: Option<String>,
    /// An amount a month, or `null` for none.
    #[serde(default, deserialize_with = "double_opt")]
    target: Option<Option<String>>,
    #[serde(default)]
    essential: Option<bool>,
    #[serde(default)]
    rollover: Option<bool>,
}

/// `finance_category_upsert` (testable body).
pub fn category_upsert(store: &Store, req: &CategoryUpsertReq) -> ApiResult<String> {
    let l = Ledger::load(store, &req.instance_id)?;
    let d = l.db("categories")?;
    if let Some(id) = &req.id
        && !l.categories.iter().any(|c| &c.id == id)
    {
        return Err(ApiError::not_found("category"));
    }
    if req.id.is_none() && (req.name.is_none() || req.group.is_none()) {
        return Err(ApiError::invalid(
            "name",
            "a new category needs a name and a group",
        ));
    }
    let mut v = Values::new();
    if let Some(n) = &req.name {
        validate::non_empty("name", n, 500)?;
        let n = n.trim();
        let taken = l.categories.iter().any(|c| {
            req.id.as_ref() != Some(&c.id) && c.name.trim().to_lowercase() == n.to_lowercase()
        });
        if taken {
            return Err(ApiError::invalid(
                "name",
                "you already have a category with this name",
            ));
        }
        v.insert(d.title_id().to_owned(), Some(CellValue::text(n)));
    }
    if let Some(g) = &req.group {
        let p = d
            .col("cat.group", &["Group"])
            .ok_or_else(|| ApiError::invalid("group", "no Group column"))?;
        let option = InstanceDb::option_id(p, g)
            .ok_or_else(|| ApiError::invalid("group", "unknown group"))?;
        // A new category looks like the others in its group.
        if req.id.is_none()
            && let Some(color) = d.keyed_id("color", &["Color"])
            && let Some(like) = l
                .categories
                .iter()
                .find(|c| norm(&c.group) == norm(g))
                .and_then(|c| d.rows.iter().find(|r| r.id == c.id))
                .and_then(|r| r.values.get(&color))
        {
            v.insert(color, Some(like.clone()));
        }
        v.insert(p.id.clone(), Some(option_cell(p, option)));
    }
    if let Some(t) = &req.target {
        let target = money_or_none("target", t.as_deref(), &l.currency)?;
        let kind = if target.is_some() { "monthly" } else { "none" };
        if let Some(p) = d.col_id("cat.target", &["Target"]) {
            v.insert(p, target);
        }
        if let Some((p, cell)) = l.option(
            "categories",
            "cat.target_type",
            &["Target type"],
            kind,
            TARGET_TYPES,
        ) {
            v.insert(p, Some(cell));
        }
    }
    for (value, role, name) in [
        (req.essential, "cat.essential", "Essential"),
        (req.rollover, "cat.rollover", "Rollover"),
    ] {
        if let (Some(x), Some(p)) = (value, d.col_id(role, &[name])) {
            v.insert(p, Some(CellValue::Check { v: x }));
        }
    }
    put(store, d, req.id.as_deref(), v)
}

/// `finance_category_upsert({ instanceId, id?, name?, group?, target?, essential?, rollover? }) → { id }`: adds a budget
/// category (with a name and a group) or edits one. A name another category has is refused.
#[tauri::command]
pub async fn finance_category_upsert(app: AppHandle, req: CategoryUpsertReq) -> ApiResult<IdDto> {
    validate::id("instanceId", &req.instance_id)?;
    validate::opt_id("id", req.id.as_deref())?;
    blocking(move || {
        let store = app.state::<AppState>().session()?;
        Ok(IdDto {
            id: category_upsert(&store, &req)?,
        })
    })
    .await
}

/// `finance_category_delete` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CategoryDeleteReq {
    instance_id: String,
    id: String,
    /// The category its transactions get (none when absent).
    #[serde(default)]
    move_to: Option<String>,
}

/// `finance_category_delete` result.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryDeletedDto {
    /// Rows deleted, for undo (`db_rows_restore`).
    ids: Vec<String>,
    /// Transactions that had the category.
    moved: Vec<String>,
}

/// `finance_category_delete` (testable body).
pub fn category_delete(store: &Store, req: &CategoryDeleteReq) -> ApiResult<CategoryDeletedDto> {
    let l = Ledger::load(store, &req.instance_id)?;
    let known = |id: &str| l.categories.iter().any(|c| c.id == id);
    if !known(&req.id) {
        return Err(ApiError::not_found("category"));
    }
    if let Some(to) = &req.move_to
        && (to == &req.id || !known(to))
    {
        return Err(ApiError::invalid("moveTo", "choose another category"));
    }
    let moved: Vec<String> = l
        .txns
        .iter()
        .filter(|t| t.category_id.as_deref() == Some(req.id.as_str()))
        .map(|t| t.id.clone())
        .collect();
    if let Some(p) = l
        .db("transactions")?
        .col_id("txn.category", &["Category"])
        .filter(|_| !moved.is_empty())
    {
        let to = rel_cell(req.move_to.as_deref());
        for chunk in moved.chunks(1_000) {
            store.db_rows_update(
                chunk
                    .iter()
                    .map(|id| RowUpdate::one(id, &p, Some(to.clone())))
                    .collect(),
            )?;
        }
    }
    store.db_rows_delete(std::slice::from_ref(&req.id))?;
    Ok(CategoryDeletedDto {
        ids: vec![req.id.clone()],
        moved,
    })
}

/// `finance_category_delete({ instanceId, id, moveTo? }) → { ids, moved }`: gives the category's transactions the
/// category `moveTo` (or none), then deletes it to the Trash.
#[tauri::command]
pub async fn finance_category_delete(
    app: AppHandle,
    req: CategoryDeleteReq,
) -> ApiResult<CategoryDeletedDto> {
    validate::id("instanceId", &req.instance_id)?;
    validate::id("id", &req.id)?;
    validate::opt_id("moveTo", req.move_to.as_deref())?;
    blocking(move || {
        let store = app.state::<AppState>().session()?;
        category_delete(&store, &req)
    })
    .await
}

// ───────────────────────────────────────────────────────────────────────────── recurring

/// `finance_recurring_upsert` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RecurringUpsertReq {
    instance_id: String,
    /// Absent adds an item.
    #[serde(default)]
    id: Option<String>,
    #[serde(default)]
    name: Option<String>,
    /// Without a sign: the kind says which way the money goes.
    #[serde(default)]
    amount: Option<String>,
    #[serde(default)]
    cadence: Option<String>,
    /// The two days of the cadence `semimonthly`, 31 for the last day.
    #[serde(default)]
    month_days: Option<Vec<u32>>,
    #[serde(default)]
    next_due: Option<String>,
    /// One of [`RECURRING_KINDS`].
    #[serde(default)]
    kind: Option<String>,
    /// Paid from (income: into).
    #[serde(default, deserialize_with = "double_opt")]
    account_id: Option<Option<String>>,
    /// Where a transfer goes.
    #[serde(default, deserialize_with = "double_opt")]
    to_account_id: Option<Option<String>>,
    #[serde(default, deserialize_with = "double_opt")]
    category_id: Option<Option<String>>,
}

/// `rrule` for a new first date: a single day it names (`BYMONTHDAY=5`) was the old date's, so it goes; a rule on several
/// days ("the 1st and the 15th") stays.
fn moved_rule(rrule: &str) -> String {
    rrule
        .split(';')
        .filter(|p| {
            !matches!(
                p.split_once('='),
                Some(("BYMONTHDAY" | "BYDAY", v)) if !v.contains(',')
            )
        })
        .collect::<Vec<_>>()
        .join(";")
}

/// `finance_recurring_upsert` (testable body).
pub fn recurring_upsert(store: &Store, req: &RecurringUpsertReq) -> ApiResult<String> {
    let l = Ledger::load(store, &req.instance_id)?;
    let d = l.db("recurring")?;
    let items = recurring_rows(&l);
    let old = match &req.id {
        Some(id) => Some(
            items
                .iter()
                .find(|r| &r.id == id)
                .ok_or_else(|| ApiError::not_found("recurring item"))?,
        ),
        None => None,
    };
    if old.is_none()
        && (req.name.is_none()
            || req.amount.is_none()
            || req.cadence.is_none()
            || req.next_due.is_none())
    {
        return Err(ApiError::invalid(
            "name",
            "a new item needs a name, an amount and a date",
        ));
    }
    if req
        .kind
        .as_deref()
        .is_some_and(|k| !RECURRING_KINDS.contains(&k))
    {
        return Err(ApiError::invalid(
            "kind",
            "must be bill, subscription, income or transfer",
        ));
    }
    let kind = req
        .kind
        .as_deref()
        .or(old.map(|o| o.kind.as_str()))
        .unwrap_or("bill");
    let mut v = Values::new();
    if let Some(n) = &req.name {
        validate::non_empty("name", n, 500)?;
        v.insert(d.title_id().to_owned(), Some(CellValue::text(n.trim())));
    }
    if req.amount.is_some() || req.kind.is_some() {
        let size = match (&req.amount, old) {
            (Some(a), _) => dec("amount", a)?,
            (None, Some(o)) => dec("amount", &o.amount)?,
            (None, None) => Decimal::ZERO,
        };
        if size.is_zero() {
            return Err(ApiError::invalid("amount", "must be more than zero"));
        }
        if let Some(p) = d.col_id("rec.amount", &["Amount"]) {
            v.insert(p, Some(money_cell(signed(kind, size), &l.currency)));
        }
    }
    if req.cadence.is_some() || req.next_due.is_some() {
        let day = match (&req.next_due, old) {
            (Some(s), _) => validate::ymd("nextDue", s)?,
            (None, Some(o)) => o.dtstart.parse().unwrap_or_else(|_| local_today(store)),
            (None, None) => local_today(store),
        };
        let rrule = match (&req.cadence, old) {
            (Some(c), _) if c == "semimonthly" => cadence_rule(c, req.month_days.as_deref())?,
            (Some(c), _) => cadence_rrule(c)
                .map_err(|_| ApiError::invalid("cadence", "unknown cadence"))?
                .to_owned(),
            (None, Some(o)) => moved_rule(&o.rrule),
            (None, None) => cadence_rrule("monthly")?.to_owned(),
        };
        if let Some(p) = d.col_id("rec.schedule", &["Schedule"]) {
            v.insert(
                p,
                Some(CellValue::Recurrence {
                    v: Some(RecurrenceValue {
                        rrule,
                        dtstart: day.to_string(),
                        tz: None,
                        mode: RecurrenceMode::Schedule,
                    }),
                }),
            );
        }
    }
    if (req.kind.is_some() || old.is_none())
        && let Some((p, cell)) = l.option("recurring", "rec.kind", &["Kind"], kind, REC_KINDS)
    {
        v.insert(p, Some(cell));
    }
    if old.is_none()
        && let Some(p) = d.col_id("rec.reminder_days", &["Reminder days"])
    {
        v.insert(p, Some(CellValue::number(3.0)));
    }
    for (field, value, role, name) in [
        ("accountId", &req.account_id, "rec.account", "Account"),
        (
            "toAccountId",
            &req.to_account_id,
            "rec.to_account",
            "To account",
        ),
    ] {
        let Some(value) = value else { continue };
        if value
            .as_ref()
            .is_some_and(|id| !l.accounts.iter().any(|a| &a.id == id))
        {
            return Err(ApiError::invalid(field, "unknown account"));
        }
        if let Some(p) = d.col_id(role, &[name]) {
            v.insert(p, value.as_deref().map(|id| rel_cell(Some(id))));
        }
    }
    let after = |new: &Option<Option<String>>, was: Option<&String>| {
        new.clone().unwrap_or_else(|| was.cloned())
    };
    let from = after(&req.account_id, old.and_then(|o| o.account_id.as_ref()));
    let to = after(
        &req.to_account_id,
        old.and_then(|o| o.to_account_id.as_ref()),
    );
    if kind == "transfer" && to.is_some() && to == from {
        return Err(ApiError::invalid(
            "toAccountId",
            "choose two different accounts",
        ));
    }
    if let Some(c) = &req.category_id {
        if c.as_ref()
            .is_some_and(|id| !l.categories.iter().any(|x| &x.id == id))
        {
            return Err(ApiError::invalid("categoryId", "unknown category"));
        }
        if let Some(p) = d.col_id("rec.category", &["Category"]) {
            v.insert(p, c.as_deref().map(|id| rel_cell(Some(id))));
        }
    }
    put(store, d, req.id.as_deref(), v)
}

/// `finance_recurring_upsert({ instanceId, id?, name?, amount?, cadence?, nextDue?, kind?, accountId?, toAccountId?,
/// categoryId? }) → { id }`: adds a recurring item (with a name, an amount, a cadence and a date) or edits one.
#[tauri::command]
pub async fn finance_recurring_upsert(app: AppHandle, req: RecurringUpsertReq) -> ApiResult<IdDto> {
    validate::id("instanceId", &req.instance_id)?;
    validate::opt_id("id", req.id.as_deref())?;
    for (field, v) in [
        ("accountId", &req.account_id),
        ("toAccountId", &req.to_account_id),
        ("categoryId", &req.category_id),
    ] {
        validate::opt_id(field, v.as_ref().and_then(|x| x.as_deref()))?;
    }
    blocking(move || {
        let store = app.state::<AppState>().session()?;
        Ok(IdDto {
            id: recurring_upsert(&store, &req)?,
        })
    })
    .await
}

// ───────────────────────────────────────────────────────────────────────────── transfers

/// `finance_txn_link_transfer` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LinkTransferReq {
    instance_id: String,
    id: String,
    /// The other account, or `null` to unlink.
    account_id: Option<String>,
}

/// `finance_txn_link_transfer` result.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkedDto {
    /// The other side (`null` after unlinking).
    id: Option<String>,
    /// Whether the other side was added.
    created: bool,
}

/// `finance_txn_link_transfer` (testable body).
pub fn link_transfer(store: &Store, req: &LinkTransferReq) -> ApiResult<LinkedDto> {
    let l = Ledger::load(store, &req.instance_id)?;
    let d = l.db("transactions")?;
    let col = d
        .col_id("txn.transfer", &["Transfer"])
        .ok_or_else(|| ApiError::invalid("instanceId", "no Transfer column"))?;
    let t = l
        .txns
        .iter()
        .find(|t| t.id == req.id)
        .ok_or_else(|| ApiError::not_found("transaction"))?;
    if t.split_parent.is_some() || t.has_splits {
        return Err(ApiError::invalid(
            "id",
            "this transaction is split: remove the split first",
        ));
    }
    let link = |id: &str, to: Option<&str>| RowUpdate::one(id, &col, Some(rel_cell(to)));
    let Some(account) = &req.account_id else {
        if let Some(other) = &t.transfer_id {
            store.db_rows_update(vec![link(&t.id, None), link(other, None)])?;
        }
        return Ok(LinkedDto {
            id: None,
            created: false,
        });
    };
    if t.is_transfer() {
        return Err(ApiError::invalid("id", "this is a transfer already"));
    }
    if !l.accounts.iter().any(|a| &a.id == account) {
        return Err(ApiError::invalid("accountId", "unknown account"));
    }
    if account == &t.account_id {
        return Err(ApiError::invalid("accountId", "choose another account"));
    }
    let cur = l.currency_of(account);
    if cur != l.currency_of(&t.account_id) {
        return Err(ApiError::invalid(
            "accountId",
            "these accounts keep different currencies",
        ));
    }
    let days = |c: &Txn| (c.date - t.date).num_days().abs();
    // The opposite amount there, not linked yet, closest date first (the rules' "mark as transfer" looks the same way).
    let found = l
        .txns
        .iter()
        .filter(|c| {
            &c.account_id == account
                && c.amount == -t.amount
                && c.transfer_id.is_none()
                && c.counts()
                && c.split_parent.is_none()
                && days(c) <= emp_finance::transfers::TRANSFER_DAYS
        })
        .min_by_key(|c| (days(c), c.id.clone()))
        .map(|c| c.id.clone());
    if let Some(other) = found {
        store.db_rows_update(vec![link(&t.id, Some(&other)), link(&other, Some(&t.id))])?;
        return Ok(LinkedDto {
            id: Some(other),
            created: false,
        });
    }
    // Its other half is not here: add it, entered by hand and linked.
    let c = |role: &str, n: &str| d.col_id(role, &[n]);
    let from = l
        .accounts
        .iter()
        .find(|a| a.id == t.account_id)
        .map(|a| a.name.trim())
        .filter(|n| !n.is_empty())
        .unwrap_or("Transfer");
    let mut v: BTreeMap<String, CellValue> = BTreeMap::new();
    v.insert(
        d.col_id("txn.raw", &[])
            .unwrap_or_else(|| d.title_id().to_owned()),
        CellValue::text(from),
    );
    for (p, cell) in [
        (c("txn.date", "Date"), date_cell(t.date)),
        (c("txn.amount", "Amount"), money_cell(-t.amount, &cur)),
        (c("txn.account", "Account"), rel_cell(Some(account))),
        (c("txn.reviewed", "Reviewed"), CellValue::Check { v: true }),
        (Some(col.clone()), rel_cell(Some(&t.id))),
    ] {
        if let Some(p) = p {
            v.insert(p, cell);
        }
    }
    for (role, name, key, known) in [
        ("txn.cleared", "Cleared", "uncleared", CLEARED),
        ("txn.source", "Source", "manual", TXN_SOURCES),
    ] {
        if let Some((p, cell)) = l.option("transactions", role, &[name], key, known) {
            v.insert(p, cell);
        }
    }
    let other = store
        .db_rows_insert_bulk(d.id(), vec![v], None)?
        .into_iter()
        .next()
        .ok_or_else(|| ApiError::internal("transaction not created"))?;
    store.db_rows_update(vec![link(&t.id, Some(&other))])?;
    Ok(LinkedDto {
        id: Some(other),
        created: true,
    })
}

/// `finance_txn_link_transfer({ instanceId, id, accountId }) → { id, created }`: makes a transaction a transfer to or
/// from `accountId`: links the opposite amount there within 3 days if one is free, else adds it. `accountId: null`
/// unlinks.
#[tauri::command]
pub async fn finance_txn_link_transfer(
    app: AppHandle,
    req: LinkTransferReq,
) -> ApiResult<LinkedDto> {
    validate::id("instanceId", &req.instance_id)?;
    validate::id("id", &req.id)?;
    validate::opt_id("accountId", req.account_id.as_deref())?;
    blocking(move || {
        let store = app.state::<AppState>().session()?;
        link_transfer(&store, &req)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::super::test_support;
    use super::*;

    fn money(store: &Store) -> String {
        let ws = store.workspace_list().unwrap().remove(0).id;
        let req: emp_store::LifeappInstall = serde_json::from_value(json!({
            "appId": "money-hq", "answers": { "method": "zero_based" }, "mode": "quick", "disabledKeys": [],
            "workspaceId": ws, "sampleData": false
        }))
        .unwrap();
        store
            .lifeapp_install(&req, &emp_store::NoProgress)
            .unwrap()
            .instance_id
    }

    fn account(store: &Store, inst: &str, name: &str, kind: &str, opening: &str) -> String {
        account_create(
            store,
            &serde_json::from_value(json!({
                "instanceId": inst, "name": name, "type": kind, "opening": opening
            }))
            .unwrap(),
        )
        .unwrap()
    }

    fn spend(
        store: &Store,
        inst: &str,
        account: &str,
        day: NaiveDate,
        payee: &str,
        amount: &str,
        category: Option<&str>,
    ) -> String {
        txn_create(
            store,
            &serde_json::from_value(json!({
                "instanceId": inst, "date": day.to_string(), "payee": payee, "amount": amount,
                "accountId": account, "categoryId": category,
            }))
            .unwrap(),
        )
        .unwrap()
    }

    fn category(l: &Ledger, name: &str) -> String {
        l.categories
            .iter()
            .find(|c| c.name == name)
            .unwrap_or_else(|| panic!("no category {name}"))
            .id
            .clone()
    }

    fn update(store: &Store, mut v: Value, inst: &str) -> ApiResult<String> {
        v["instanceId"] = json!(inst);
        account_update(store, &serde_json::from_value(v).unwrap())
    }

    /// "Nothing in it" is an answer: the opening balance stays zero, so the day it was checked says that somebody gave
    /// one, and the screens stop asking.
    #[test]
    fn a_balance_that_needs_no_opening_is_marked_as_checked_today() {
        let (_dir, store) = test_support::temp_store();
        let inst = money(&store);
        let today = local_today(&store);
        let chk = account(&store, &inst, "Main", "checking", "0");
        spend(&store, &inst, &chk, today, "Coffee", "-13", None);
        let checked = || {
            let l = Ledger::load(&store, &inst).unwrap();
            let a = l.accounts.iter().find(|a| a.id == chk).unwrap();
            (a.opening_balance, l.acct_meta[&chk].reconciled)
        };
        assert_eq!(checked(), (Decimal::ZERO, None));
        update(&store, json!({ "id": chk, "name": "Everyday" }), &inst).unwrap();
        assert_eq!(
            checked().1,
            None,
            "a new name says nothing about the balance"
        );
        update(&store, json!({ "id": chk, "balanceToday": "-13" }), &inst).unwrap();
        assert_eq!(checked(), (Decimal::ZERO, Some(today)));
    }

    #[test]
    fn a_balance_is_corrected_through_the_opening_balance() {
        let (_dir, store) = test_support::temp_store();
        let inst = money(&store);
        let today = local_today(&store);
        let chk = account(&store, &inst, "Main", "checking", "0");
        let card = account(&store, &inst, "Visa", "credit_card", "0");
        spend(&store, &inst, &chk, today, "Coffee", "-13", None);
        // Next month's rent, already entered, is not part of today's balance.
        spend(
            &store,
            &inst,
            &chk,
            today + chrono::Duration::days(9),
            "Rent",
            "-900",
            None,
        );
        spend(&store, &inst, &card, today, "Groceries", "-200", None);
        let balance = |id: &str| {
            let l = Ledger::load(&store, &inst).unwrap();
            let a = l.accounts.iter().find(|a| a.id == id).unwrap();
            l.balance(a, today)
        };
        assert_eq!(balance(&chk), Decimal::from(-13));
        update(
            &store,
            json!({ "id": chk, "balanceToday": "1,250.40" }),
            &inst,
        )
        .unwrap_err();
        update(
            &store,
            json!({ "id": chk, "balanceToday": "1250.40" }),
            &inst,
        )
        .unwrap();
        assert_eq!(balance(&chk), "1250.40".parse().unwrap());
        // What is owed on a card, entered either way round.
        for owed in ["350", "-350"] {
            update(&store, json!({ "id": card, "balanceToday": owed }), &inst).unwrap();
            assert_eq!(balance(&card), Decimal::from(-350));
        }
        // Less than its purchases add up to: a payment is missing, and an opening balance cannot stand in for it.
        let e = update(&store, json!({ "id": card, "balanceToday": "50" }), &inst).unwrap_err();
        assert_eq!(e.code, ErrorCode::Invalid);
        assert_eq!(balance(&card), Decimal::from(-350));
        update(
            &store,
            json!({ "id": card, "name": "Travel card", "apr": 21.9, "limit": "4000", "minPayment": "35", "onBudget": false, "closed": true, "institution": "Bank" }),
            &inst,
        )
        .unwrap();
        let l = Ledger::load(&store, &inst).unwrap();
        let a = l.accounts.iter().find(|a| a.id == card).unwrap();
        assert_eq!(
            (a.name.as_str(), a.on_budget, a.closed),
            ("Travel card", false, true)
        );
        assert_eq!(a.credit_limit, Some(Decimal::from(4000)));
        update(
            &store,
            json!({ "id": card, "apr": null, "limit": null, "minPayment": null, "institution": " " }),
            &inst,
        )
        .unwrap();
        let l = Ledger::load(&store, &inst).unwrap();
        let a = l.accounts.iter().find(|a| a.id == card).unwrap();
        assert_eq!(
            (a.apr_pct, a.credit_limit, a.min_payment),
            (None, None, None)
        );
        assert!(update(&store, json!({ "id": card, "limit": "-1" }), &inst).is_err());
        assert!(update(&store, json!({ "id": card, "type": "yacht" }), &inst).is_err());
    }

    #[test]
    fn categories_are_added_renamed_and_deleted_with_their_transactions() {
        let (_dir, store) = test_support::temp_store();
        let inst = money(&store);
        let today = local_today(&store);
        let put = |mut v: Value| {
            v["instanceId"] = json!(inst);
            category_upsert(&store, &serde_json::from_value(v).unwrap())
        };
        let l = Ledger::load(&store, &inst).unwrap();
        let group = l
            .categories
            .iter()
            .find(|c| !c.is_income && !c.is_saving)
            .unwrap()
            .group
            .clone();
        assert!(put(json!({ "name": "Pottery" })).is_err());
        assert!(put(json!({ "name": "Pottery", "group": "Nowhere" })).is_err());
        let id =
            put(json!({ "name": " Pottery ", "group": group, "target": "40", "essential": true }))
                .unwrap();
        let e = put(json!({ "name": "pottery", "group": group })).unwrap_err();
        assert_eq!(e.code, ErrorCode::Invalid);
        let l = Ledger::load(&store, &inst).unwrap();
        let c = l.categories.iter().find(|c| c.id == id).unwrap();
        assert_eq!((c.name.as_str(), c.essential), ("Pottery", true));
        assert_eq!(c.group, group);
        assert_eq!(l.cat_meta[&id].target, Decimal::from(40));
        // Its own name again is no clash; a target can be taken away.
        put(json!({ "id": id, "name": "Pottery", "target": null, "rollover": true })).unwrap();
        let l = Ledger::load(&store, &inst).unwrap();
        assert_eq!(l.cat_meta[&id].target, Decimal::ZERO);
        assert!(l.categories.iter().find(|c| c.id == id).unwrap().rollover);

        let chk = l.accounts[0].id.clone();
        let t = spend(&store, &inst, &chk, today, "Blue Bottle", "-6", Some(&id));
        let other = l
            .categories
            .iter()
            .find(|c| c.id != id && !c.is_income)
            .unwrap()
            .id
            .clone();
        let delete = |to: Option<&str>| {
            category_delete(
                &store,
                &CategoryDeleteReq {
                    instance_id: inst.clone(),
                    id: id.clone(),
                    move_to: to.map(str::to_owned),
                },
            )
        };
        assert!(delete(Some(&id)).is_err());
        let r = delete(Some(&other)).unwrap();
        assert_eq!((r.ids, r.moved), (vec![id.clone()], vec![t.clone()]));
        let l = Ledger::load(&store, &inst).unwrap();
        assert!(l.categories.iter().all(|c| c.id != id));
        let row = l.txns.iter().find(|x| x.id == t).unwrap();
        assert_eq!(row.category_id.as_deref(), Some(other.as_str()));
        assert!(delete(None).is_err());
    }

    #[test]
    fn a_recurring_item_is_added_corrected_and_projected() {
        let (_dir, store) = test_support::temp_store();
        let inst = money(&store);
        let today = local_today(&store);
        let l = Ledger::load(&store, &inst).unwrap();
        // The setup's own account ("Checking", on budget).
        let chk = l.accounts[0].id.clone();
        assert!(l.accounts[0].on_budget);
        update(&store, json!({ "id": chk, "balanceToday": "9000" }), &inst).unwrap();
        let sav = account(&store, &inst, "Savings", "savings", "100");
        let brk = account(&store, &inst, "Brokerage", "investment", "0");
        let put = |mut v: Value| {
            v["instanceId"] = json!(inst);
            recurring_upsert(&store, &serde_json::from_value(v).unwrap())
        };
        let last = || {
            let f = forecast(&store, &inst, 90, false).unwrap();
            assert_eq!(f.balance.len(), 90);
            f.balance[89].round()
        };
        assert_eq!(last(), 9100.0);
        let due = (today + chrono::Duration::days(3)).to_string();
        assert!(put(json!({ "name": "Rent" })).is_err());
        assert!(
            put(json!({ "name": "Rent", "amount": "0", "cadence": "monthly", "nextDue": due }))
                .is_err()
        );
        let rent = put(json!({
            "name": "Rent", "amount": "2000", "cadence": "monthly", "nextDue": due, "kind": "bill", "accountId": chk
        }))
        .unwrap();
        assert_eq!(last(), 3100.0);
        // The amount alone, then the kind alone.
        put(json!({ "id": rent, "amount": "1000" })).unwrap();
        assert_eq!(last(), 6100.0);
        put(json!({ "id": rent, "kind": "income" })).unwrap();
        assert_eq!(last(), 12100.0);
        put(json!({ "id": rent, "kind": "transfer", "toAccountId": sav })).unwrap();
        assert_eq!(last(), 9100.0);
        let e = put(json!({ "id": rent, "toAccountId": chk })).unwrap_err();
        assert_eq!(e.code, ErrorCode::Invalid);
        // Money sent to the brokerage leaves the forecast.
        put(json!({ "id": rent, "toAccountId": brk })).unwrap();
        assert_eq!(last(), 6100.0);
        // No destination chosen: the savings account.
        put(json!({ "id": rent, "toAccountId": null })).unwrap();
        assert_eq!(last(), 9100.0);
        put(json!({ "id": rent, "cadence": "quarterly", "kind": "bill" })).unwrap();
        assert_eq!(last(), 8100.0);
        let l = Ledger::load(&store, &inst).unwrap();
        let v = ledger_view(&l, today);
        let r = v.recurring.iter().find(|r| r.id == rent).unwrap();
        assert_eq!(
            (r.amount.as_str(), r.kind.as_str(), r.rrule.as_str()),
            ("-1000.00", "bill", "FREQ=MONTHLY;INTERVAL=3")
        );
        assert_eq!(moved_rule("FREQ=MONTHLY;BYMONTHDAY=5"), "FREQ=MONTHLY");
        assert_eq!(
            moved_rule("FREQ=MONTHLY;BYMONTHDAY=1,15"),
            "FREQ=MONTHLY;BYMONTHDAY=1,15"
        );
    }

    /// The browser preview's test of the same name has the same rows (money10.mock.test.ts).
    #[test]
    fn a_bill_named_for_what_it_is_is_known_by_its_payments() {
        let (_dir, store) = test_support::temp_store();
        let inst = money(&store);
        let today = local_today(&store);
        let chk = Ledger::load(&store, &inst).unwrap().accounts[0].id.clone();
        let card = account(&store, &inst, "Card", "credit_card", "0");
        // Due on the same days next month; paid in each of the last three.
        let next = |days: i64| today - chrono::Duration::days(days) + chrono::Months::new(1);
        let mut put = Vec::new();
        for (days, late, payee, amount, acct) in [
            (22, 0, "Parkside Residences", "-1500", &chk),
            (14, 0, "North Water", "-50", &chk),
            (14, 1, "City Gas", "-50", &chk),
            (6, 0, "Shoe shop", "-50", &chk),
            (19, 0, "Fitlab", "-30", &card),
        ] {
            for back in 1..=3 {
                let day = next(days) - chrono::Months::new(back) + chrono::Duration::days(late);
                put.push(day);
                spend(&store, &inst, acct, day, payee, amount, None);
            }
        }
        assert!(
            put.iter()
                .all(|d| *d <= today && (today - *d).num_days() < 90)
        );
        update(&store, json!({ "id": chk, "balanceToday": "20000" }), &inst).unwrap();
        for (name, amount, days, acct) in [
            ("Rent", "1500", 22, &chk),
            ("Water", "50", 14, &chk),
            ("Gas", "50", 14, &chk),
            ("Fitlab", "30", 19, &card),
        ] {
            recurring_upsert(
                &store,
                &serde_json::from_value(json!({
                    "instanceId": inst, "name": name, "amount": amount, "cadence": "monthly",
                    "nextDue": next(days).to_string(), "kind": "bill", "accountId": acct
                }))
                .unwrap(),
            )
            .unwrap();
        }
        // Three of each bill, and ninety days of the shoes (150 in the last ninety days).
        let left = forecast(&store, &inst, 90, false).unwrap().balance[89];
        let daily = (Decimal::from(150) / Decimal::from(90)).round_dp(2);
        let expected = 20000.0 - 3.0 * 1630.0 - emp_finance::money::to_f64(daily) * 90.0;
        assert!((left - expected).abs() < 1e-6, "{left} {expected}");
    }

    #[test]
    fn a_bill_paid_by_card_counts_once() {
        let (_dir, store) = test_support::temp_store();
        let inst = money(&store);
        let today = local_today(&store);
        let chk = Ledger::load(&store, &inst).unwrap().accounts[0].id.clone();
        update(&store, json!({ "id": chk, "balanceToday": "5000" }), &inst).unwrap();
        let card = account(&store, &inst, "Visa", "credit_card", "0");
        // 90 a month on the card for three months, and 45 of other things.
        for days in [20, 50, 80] {
            let day = today - chrono::Duration::days(days);
            spend(&store, &inst, &card, day, "Stream Box", "-90", None);
            spend(&store, &inst, &card, day, "Corner Shop", "-15", None);
        }
        let last = || forecast(&store, &inst, 90, false).unwrap().balance[89];
        let everyday = |total: i64| {
            let daily = (Decimal::from(total) / Decimal::from(90)).round_dp(2);
            5000.0 - emp_finance::money::to_f64(daily) * 90.0
        };
        // All of it as everyday spending, paid from checking.
        assert!((last() - everyday(315)).abs() < 1e-6);
        let put = |mut v: Value| {
            v["instanceId"] = json!(inst);
            recurring_upsert(&store, &serde_json::from_value(v).unwrap()).unwrap()
        };
        let due = (today + chrono::Duration::days(5)).to_string();
        put(
            json!({ "name": "Stream Box", "amount": "90", "cadence": "monthly", "nextDue": due, "kind": "subscription", "accountId": card }),
        );
        assert!((last() - (everyday(45) - 270.0)).abs() < 1e-6);
        // Paying the card off is not another expense.
        put(
            json!({ "name": "Card payment", "amount": "105", "cadence": "monthly", "nextDue": due, "kind": "transfer", "accountId": chk, "toAccountId": card }),
        );
        assert!((last() - (everyday(45) - 270.0)).abs() < 1e-6);
    }

    #[test]
    fn a_transfer_finds_its_other_half_or_adds_it() {
        let (_dir, store) = test_support::temp_store();
        let inst = money(&store);
        let today = local_today(&store);
        let m = YearMonth::of(today);
        let chk = account(&store, &inst, "Main", "checking", "5000");
        let car = account(&store, &inst, "Car loan", "auto_loan", "9000");
        let card = account(&store, &inst, "Visa", "credit_card", "300");
        let l = Ledger::load(&store, &inst).unwrap();
        assert!(!l.accounts.iter().find(|a| a.id == car).unwrap().on_budget);
        let debt = category(&l, "Debt payments");
        let link = |id: &str, to: Option<&str>| {
            link_transfer(
                &store,
                &LinkTransferReq {
                    instance_id: inst.clone(),
                    id: id.to_owned(),
                    account_id: to.map(str::to_owned),
                },
            )
        };
        let activity = || {
            let l = Ledger::load(&store, &inst).unwrap();
            let b = budget_month(&store, &inst, &l, m).unwrap();
            (
                b.category(&debt).unwrap().activity,
                b.to_be_assigned.unwrap(),
            )
        };
        assign_many(&store, &inst, m, &[(debt.clone(), Decimal::from(345))]).unwrap();
        let pay = spend(
            &store,
            &inst,
            &chk,
            today,
            "Car payment",
            "-345",
            Some(&debt),
        );
        let before = activity();
        assert_eq!(before.0, Decimal::from(-345));
        // 5,000 in checking, 300 owed on the card, 345 assigned.
        assert_eq!(before.1, Decimal::from(4355));
        // Linking the payment to the loan (off budget) leaves the budget as it was.
        let r = link(&pay, Some(&car)).unwrap();
        assert!(r.created);
        assert_eq!(activity(), before);
        let l = Ledger::load(&store, &inst).unwrap();
        let other = l
            .txns
            .iter()
            .find(|t| Some(&t.id) == r.id.as_ref())
            .unwrap();
        assert_eq!(
            (other.amount, other.transfer_id.as_deref(), other.date),
            (Decimal::from(345), Some(pay.as_str()), today)
        );
        let loan = l.accounts.iter().find(|a| a.id == car).unwrap();
        assert_eq!(l.balance(loan, today), Decimal::from(-8655));
        assert!(link(&pay, Some(&card)).is_err());
        // Unlinked, both rows stay.
        assert!(link(&pay, None).unwrap().id.is_none());
        let l = Ledger::load(&store, &inst).unwrap();
        assert!(l.txns.iter().all(|t| t.transfer_id.is_none()));
        // The other half is there already, two days later.
        let out = spend(&store, &inst, &chk, today, "Card payment", "-300", None);
        let into = spend(
            &store,
            &inst,
            &card,
            today - chrono::Duration::days(2),
            "Payment received",
            "300",
            None,
        );
        let r = link(&out, Some(&card)).unwrap();
        assert_eq!((r.id.as_deref(), r.created), (Some(into.as_str()), false));
        assert!(link(&out, Some(&chk)).is_err());
    }

    #[test]
    fn a_category_view_of_the_transactions_adds_up_like_the_budget() {
        let (_dir, store) = test_support::temp_store();
        let inst = money(&store);
        let today = local_today(&store);
        let chk = account(&store, &inst, "Main", "checking", "5000");
        let car = account(&store, &inst, "Car loan", "auto_loan", "9000");
        let l = Ledger::load(&store, &inst).unwrap();
        let debt = category(&l, "Debt payments");
        let food = category(&l, "Groceries");
        let pay = spend(
            &store,
            &inst,
            &chk,
            today,
            "Car payment",
            "-345",
            Some(&debt),
        );
        link_transfer(
            &store,
            &LinkTransferReq {
                instance_id: inst.clone(),
                id: pay,
                account_id: Some(car),
            },
        )
        .unwrap();
        let shop = spend(&store, &inst, &chk, today, "Big store", "-100", None);
        txn_split(
            &store,
            &serde_json::from_value(json!({
                "instanceId": inst, "parentId": shop,
                "parts": [{ "amount": "-70", "categoryId": food }, { "amount": "-30", "categoryId": debt }]
            }))
            .unwrap(),
        )
        .unwrap();
        spend(
            &store,
            &inst,
            &chk,
            today - chrono::Duration::days(60),
            "Old store",
            "-9",
            Some(&food),
        );
        let q = |v: Value| {
            let mut v = v;
            v["instanceId"] = json!(inst);
            v["limit"] = json!(50);
            let l = Ledger::load(&store, &inst).unwrap();
            let r = txns_query(&l, &serde_json::from_value(v).unwrap()).unwrap();
            (r.total, r.outflow, r.inflow)
        };
        assert_eq!(
            q(json!({ "categoryId": debt })),
            (2, "375.00".into(), "0.00".into())
        );
        assert_eq!(
            q(json!({ "categoryId": food })),
            (2, "79.00".into(), "0.00".into())
        );
        let from = (today - chrono::Duration::days(30)).to_string();
        assert_eq!(
            q(json!({ "categoryId": food, "from": from, "to": today.to_string() })),
            (1, "70.00".into(), "0.00".into())
        );
    }

    /// `crates/emp-finance/tests/fixtures/parity/budget.json`, which the browser mock runs in
    /// `src/backend/mock/budgetParity.test.ts`.
    #[test]
    fn budget_parity() {
        let fx: Value = serde_json::from_str(include_str!(
            "../../../../crates/emp-finance/tests/fixtures/parity/budget.json"
        ))
        .unwrap();
        let (_dir, store) = test_support::temp_store();
        let inst = money(&store);
        let text = |v: &Value, k: &str| v[k].as_str().unwrap_or_default().to_owned();
        let list = |k: &str| fx[k].as_array().unwrap().clone();
        let acct: HashMap<String, String> = list("accounts")
            .iter()
            .map(|a| {
                let (n, t, o) = (text(a, "name"), text(a, "type"), text(a, "opening"));
                let id = account(&store, &inst, &n, &t, &o);
                (n, id)
            })
            .collect();
        let l = Ledger::load(&store, &inst).unwrap();
        for t in list("transactions") {
            let cat = t["category"].as_str().map(|c| category(&l, c));
            let id = spend(
                &store,
                &inst,
                &acct[&text(&t, "account")],
                text(&t, "date").parse().unwrap(),
                &text(&t, "payee"),
                &text(&t, "amount"),
                cat.as_deref(),
            );
            if let Some(to) = t["transferTo"].as_str() {
                let r = link_transfer(
                    &store,
                    &LinkTransferReq {
                        instance_id: inst.clone(),
                        id,
                        account_id: Some(acct[to].clone()),
                    },
                )
                .unwrap();
                assert!(r.created);
            }
        }
        for a in list("assignments") {
            let item = (
                category(&l, &text(&a, "category")),
                text(&a, "amount").parse().unwrap(),
            );
            assign_many(&store, &inst, text(&a, "month").parse().unwrap(), &[item]).unwrap();
        }
        let l = Ledger::load(&store, &inst).unwrap();
        for (m, want) in fx["expect"].as_object().unwrap() {
            let month: YearMonth = m.parse().unwrap();
            let b = budget_month(&store, &inst, &l, month).unwrap();
            let available: serde_json::Map<String, Value> = want["available"]
                .as_object()
                .unwrap()
                .keys()
                .map(|n| {
                    let c = b.category(&category(&l, n)).unwrap();
                    (n.clone(), json!(m2(c.available)))
                })
                .collect();
            let got = json!({
                "toBeAssigned": m2(b.to_be_assigned.unwrap()),
                "uncategorizedOut": m2(b.uncategorized_out),
                "available": available,
            });
            assert_eq!(&got, want, "{m}");
        }
    }
}
