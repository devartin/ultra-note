//! History files from brokers: read, check against the book, show, add. `emp_finance::portfolio::broker` reads the file;
//! here every row gets one of three answers, the ones the check step shows: it is new, it is already recorded, or it
//! cannot be added and why. The browser mock's `portfolioImport.ts` makes the same checks.

use std::time::{Duration, Instant};

use emp_finance::portfolio::broker::{Broker, BrokerFile, BrokerKind, BrokerRow};
use emp_finance::portfolio::lots::{split_applies, split_shares};

use super::*;
use crate::commands::import::{caps, peek_file};
use crate::grants::GrantPurpose;

/// Files waiting for their check to be confirmed (dropped on lock).
static STAGED: LazyLock<Mutex<HashMap<String, StagedFile>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
const MAX_STAGED: usize = 4;
const STAGED_FOR: Duration = Duration::from_secs(60 * 60);
/// Account names in one file.
const MAX_FILE_ACCOUNTS: usize = 50;
/// Rows one command takes in or skips.
const MAX_ROWS: usize = 200_000;

/// Rows the store deletes in one call (`emp_store` `MAX_BATCH`).
const DELETE_AT_ONCE: usize = 1_000;

struct StagedFile {
    instance_id: String,
    name: String,
    file: Arc<BrokerFile>,
    expires: Instant,
}

/// Drops the files waiting for a check (vault lock: they are the person's data).
pub fn clear_staged() {
    STAGED.lock().clear();
}

/// Where the rows of one account named in the file go.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AccountChoice {
    /// The account's name in the file (empty when the file names none).
    name: String,
    /// The investment account; without one a new account is made.
    #[serde(default)]
    account_id: Option<String>,
    /// Name of the new account (default: the file's, else the broker's).
    #[serde(default)]
    new_name: Option<String>,
    /// Type of the new account (`taxable`, `ira`, …; default `taxable`).
    #[serde(default)]
    new_type: Option<String>,
}

/// `portfolio_import_preview` request: a file just chosen (`grantId`), or the same one again with other accounts
/// (`importId`).
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ImportPreviewReq {
    instance_id: String,
    #[serde(default)]
    grant_id: Option<String>,
    #[serde(default)]
    import_id: Option<String>,
    #[serde(default)]
    accounts: Vec<AccountChoice>,
}

/// An account of the file and where its rows go.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileAccountDto {
    name: String,
    account_id: Option<String>,
    rows: usize,
}

/// A row of the check step.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportRowDto {
    idx: usize,
    date: Option<String>,
    /// `buy`, `sell`, `dividend`, `interest`, `reinvest`, `fee`, `deposit`, `withdraw`, `split` or `opening`.
    #[serde(rename = "type")]
    kind: Option<BrokerKind>,
    /// The file's own words.
    action: String,
    symbol: Option<String>,
    name: String,
    /// Shares; for a split, new shares per old one.
    qty: Option<String>,
    price: Option<String>,
    amount: Option<String>,
    fees: String,
    account: String,
    /// `new`, `duplicate` or `problem`.
    status: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    note: Option<String>,
}

/// `portfolio_import_preview` result.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportPreviewDto {
    import_id: String,
    file_name: String,
    broker: Broker,
    currency: String,
    accounts: Vec<FileAccountDto>,
    rows: Vec<ImportRowDto>,
    new_count: usize,
    duplicates: usize,
    problems: usize,
}

/// `portfolio_import_commit` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ImportCommitReq {
    import_id: String,
    #[serde(default)]
    accounts: Vec<AccountChoice>,
    /// New rows left out by hand.
    #[serde(default)]
    skip: Vec<usize>,
    /// Asset class of tickers seen for the first time (default `us_equity`).
    #[serde(default)]
    classes: BTreeMap<String, String>,
}

/// `portfolio_import_commit` result; the ids are what one Undo takes back.
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportCommitDto {
    /// Entries added.
    pub ids: Vec<String>,
    /// Securities added.
    pub security_ids: Vec<String>,
    /// Accounts added.
    pub account_ids: Vec<String>,
}

fn staged(id: &str) -> ApiResult<(String, String, Arc<BrokerFile>)> {
    let now = Instant::now();
    let mut m = STAGED.lock();
    m.retain(|_, s| s.expires > now);
    let s = m.get(id).ok_or_else(|| {
        ApiError::invalid("importId", "this import expired; choose the file again")
    })?;
    Ok((s.instance_id.clone(), s.name.clone(), Arc::clone(&s.file)))
}

fn stage(instance_id: &str, name: &str, file: Arc<BrokerFile>) -> String {
    let now = Instant::now();
    let id = emp_store::model::ids::new_id();
    let mut m = STAGED.lock();
    m.retain(|_, s| s.expires > now);
    while m.len() >= MAX_STAGED {
        let Some(k) = m
            .iter()
            .min_by_key(|(_, s)| s.expires)
            .map(|(k, _)| k.clone())
        else {
            break;
        };
        m.remove(&k);
    }
    m.insert(
        id.clone(),
        StagedFile {
            instance_id: instance_id.to_owned(),
            name: name.to_owned(),
            file,
            expires: now + STAGED_FOR,
        },
    );
    id
}

/// The accounts of the file (one without a name when it names none) and where their rows go: the person's choice, else
/// the account of that name or with its last four digits, else the only one there is, else a new one.
fn accounts_of(
    data: &PortfolioData,
    file: &BrokerFile,
    choices: &[AccountChoice],
) -> ApiResult<Vec<FileAccountDto>> {
    let mut names: Vec<String> = file.accounts.clone();
    if names.is_empty() || file.rows.iter().any(|r| r.account.is_empty()) {
        names.push(String::new());
    }
    if names.len() > MAX_FILE_ACCOUNTS {
        return Err(ApiError::invalid(
            "grantId",
            "This file names too many accounts",
        ));
    }
    let only = names.len() == 1 && data.accounts.len() == 1;
    names
        .iter()
        .map(|name| {
            let account_id = match choices.iter().find(|c| &c.name == name) {
                Some(c) => {
                    if let Some(id) = &c.account_id
                        && !data.accounts.iter().any(|a| &a.id == id)
                    {
                        return Err(ApiError::invalid("accountId", "unknown investment account"));
                    }
                    c.account_id.clone()
                }
                None => {
                    let digits: String = name.chars().filter(char::is_ascii_digit).collect();
                    let last4 = digits.get(digits.len().saturating_sub(4)..).unwrap_or("");
                    data.accounts
                        .iter()
                        .find(|a| !name.is_empty() && a.name.eq_ignore_ascii_case(name))
                        .or_else(|| {
                            data.accounts
                                .iter()
                                .find(|a| last4.len() == 4 && a.name.contains(last4))
                        })
                        .or_else(|| data.accounts.first().filter(|_| only))
                        .map(|a| a.id.clone())
                }
            };
            Ok(FileAccountDto {
                name: name.clone(),
                account_id,
                rows: file.rows.iter().filter(|r| &r.account == name).count(),
            })
        })
        .collect()
}

/// A row that can be added, as a transaction of the book.
fn as_txn(row: &BrokerRow, account: &str) -> Option<InvTxn> {
    let kind = row.kind?;
    let trade = matches!(
        kind,
        BrokerKind::Buy | BrokerKind::Sell | BrokerKind::Reinvest | BrokerKind::Opening
    );
    let split = kind == BrokerKind::Split;
    Some(InvTxn {
        id: format!("#file:{:08}", row.idx),
        date: row.date?,
        kind: kind.stored(),
        account_id: account.to_owned(),
        security: match &row.symbol {
            Some(s) => symbol_key(s)?,
            None => String::new(),
        },
        qty: row.qty.filter(|_| trade),
        price: row.price.filter(|_| trade),
        amount: (!split).then_some(row.amount),
        fees: row.fees,
        ratio: row.ratio.filter(|_| split),
        acquired: None,
        basis: None,
    })
}

/// What makes two entries the same: day, kind, account, security, shares and money.
type Same = (NaiveDate, InvTxnType, String, String, Decimal, Decimal);

fn same(t: &InvTxn) -> Same {
    (
        t.date,
        t.kind,
        t.account_id.clone(),
        t.security.clone(),
        t.qty.unwrap_or_default().round_dp(4).normalize(),
        emp_finance::portfolio::cash::gross(t)
            .round_dp(2)
            .normalize(),
    )
}

/// The ratio of a split of which the file gives the shares it added: 90 more on 10 is 10 for 1. Brokers round shares,
/// so the nearest plain ratio counts.
fn ratio_from(held: Decimal, added: Decimal) -> Option<Decimal> {
    let r = (held + added)
        .checked_div(held)
        .filter(|r| *r > Decimal::ZERO)?;
    let near = Decimal::new(5, 3);
    for old in 1..=10 {
        let old = Decimal::from(old);
        let new = (r * old).round();
        if new > Decimal::ZERO && (r - new / old).abs() <= near * r {
            return Some(new / old);
        }
        // The other way round: 1 for 15.
        let olds = (old / r).round();
        if olds > Decimal::ZERO && (r - old / olds).abs() <= near * r {
            return Some(old / olds);
        }
    }
    Some(emp_finance::money::normalize(r))
}

/// Checks every row of the file against the book. Returns the rows shown and, by row, the transactions to add.
fn check(
    data: &PortfolioData,
    file: &BrokerFile,
    accounts: &[FileAccountDto],
    today: NaiveDate,
) -> (Vec<ImportRowDto>, BTreeMap<usize, InvTxn>) {
    let account_of = |name: &str| -> String {
        accounts
            .iter()
            .find(|a| a.name == name)
            .and_then(|a| a.account_id.clone())
            .unwrap_or_else(|| format!("{NEW_ACCOUNT}:{name}"))
    };
    let mut known: HashMap<Same, usize> = HashMap::new();
    for t in &data.txns {
        *known.entry(same(t)).or_default() += 1;
    }
    let mut status: Vec<(&'static str, Option<String>)> = Vec::with_capacity(file.rows.len());
    let mut fresh: BTreeMap<usize, InvTxn> = BTreeMap::new();
    // Shares by account and security while going through the file, for the splits that only say what they added.
    let mut book: Vec<&InvTxn> = data.txns.iter().collect();
    book.sort_by_key(|t| t.date);
    let mut next = 0;
    let mut held: HashMap<(String, String), Decimal> = HashMap::new();
    let count = |held: &mut HashMap<(String, String), Decimal>, t: &InvTxn| {
        if t.kind == InvTxnType::Split {
            for ((account, security), q) in held.iter_mut() {
                if split_applies(t, account, security) {
                    *q = split_shares(*q, t.ratio.unwrap_or(Decimal::ONE));
                }
            }
            return;
        }
        let q = t.qty.unwrap_or_default().abs();
        let e = held
            .entry((t.account_id.clone(), t.security.clone()))
            .or_default();
        match t.kind {
            InvTxnType::Buy | InvTxnType::Reinvest | InvTxnType::TransferIn => *e += q,
            InvTxnType::Sell | InvTxnType::TransferOut => *e = (*e - q).max(Decimal::ZERO),
            _ => {}
        }
    };
    let mut ratios: HashMap<usize, Decimal> = HashMap::new();
    for row in &file.rows {
        if let Some(p) = &row.problem {
            status.push(("problem", Some(p.clone())));
            continue;
        }
        if let Some(c) = row.currency.as_ref().filter(|c| **c != data.currency) {
            status.push((
                "problem",
                Some(format!(
                    "This row is in {c}. Investments counts in {}.",
                    data.currency
                )),
            ));
            continue;
        }
        let account = account_of(&row.account);
        let Some(mut t) = as_txn(row, &account) else {
            status.push(("problem", Some("The ticker could not be read.".into())));
            continue;
        };
        if t.date > today {
            status.push(("problem", Some("This day has not come yet.".into())));
            continue;
        }
        while let Some(b) = book.get(next).filter(|b| b.date < t.date) {
            count(&mut held, b);
            next += 1;
        }
        if t.kind == InvTxnType::Split {
            // Recorded by hand or from an earlier file, a few days apart at most: brokers post it late.
            if data.txns.iter().any(|x| {
                split_applies(x, &t.account_id, &t.security)
                    && (x.date - t.date).num_days().abs() <= 7
            }) {
                status.push(("duplicate", None));
                continue;
            }
            if t.ratio.is_none() {
                let had = held
                    .get(&(t.account_id.clone(), t.security.clone()))
                    .copied()
                    .unwrap_or_default();
                t.ratio = row
                    .qty
                    .filter(|_| had > Decimal::ZERO)
                    .and_then(|added| ratio_from(had, added));
            }
            let Some(r) = t.ratio else {
                status.push((
                    "problem",
                    Some("The shares held before this split are not known. Record it with Add trade, Stock split.".into()),
                ));
                continue;
            };
            ratios.insert(row.idx, r);
        } else if let Some(n) = known.get_mut(&same(&t)).filter(|n| **n > 0) {
            // Two equal rows in the file and one in the book: one is new.
            *n -= 1;
            status.push(("duplicate", None));
            continue;
        }
        count(&mut held, &t);
        status.push(("new", None));
        fresh.insert(row.idx, t);
    }
    // Sales of shares the book has never seen, and withdrawals of cash it does not know of.
    let before: std::collections::HashSet<String> = book_problems(&data.txns, data)
        .into_iter()
        .map(|(id, _)| id)
        .collect();
    let mut all = data.txns.clone();
    all.extend(fresh.values().cloned());
    for (id, msg) in uncovered(&all, data, true) {
        if before.contains(&id) {
            continue;
        }
        let Some(idx) = id.strip_prefix("#file:").and_then(|n| n.parse().ok()) else {
            continue;
        };
        let why = if msg.contains("in cash") {
            "The account has less cash than this on that day. Add the cash it started with first."
        } else {
            "More shares than the account had on that day. Add what it held before this file starts first."
        };
        fresh.remove(&idx);
        if let Some(s) = status.get_mut(idx) {
            *s = ("problem", Some(why.to_owned()));
        }
    }
    let rows = file
        .rows
        .iter()
        .zip(status)
        .map(|(r, (status, note))| ImportRowDto {
            idx: r.idx,
            date: r.date.map(|d| d.to_string()),
            kind: r.kind,
            action: r.action.chars().take(200).collect(),
            symbol: r.symbol.clone(),
            name: r.name.chars().take(200).collect(),
            qty: if r.kind == Some(BrokerKind::Split) {
                ratios.get(&r.idx).copied().or(r.ratio)
            } else {
                r.qty
            }
            .map(|q| dp(q, 8)),
            price: r.price.map(|p| dp(p, 4)),
            amount: (!r.amount.is_zero()).then(|| m2(r.amount)),
            fees: m2(r.fees),
            account: r.account.clone(),
            status,
            note,
        })
        .collect();
    (rows, fresh)
}

/// `portfolio_import_preview` over a file already read (testable body).
pub fn preview(
    store: &Store,
    import_id: &str,
    choices: &[AccountChoice],
) -> ApiResult<ImportPreviewDto> {
    let (instance_id, file_name, file) = staged(import_id)?;
    let data = PortfolioData::load(store, &instance_id)?;
    let accounts = accounts_of(&data, &file, choices)?;
    let (rows, fresh) = check(&data, &file, &accounts, local_today(store));
    let duplicates = rows.iter().filter(|r| r.status == "duplicate").count();
    Ok(ImportPreviewDto {
        import_id: import_id.to_owned(),
        file_name,
        broker: file.broker,
        currency: data.currency.clone(),
        accounts,
        new_count: fresh.len(),
        problems: rows.len() - fresh.len() - duplicates,
        duplicates,
        rows,
    })
}

/// Reads and stages a file; returns its import id.
pub fn read_file(store: &Store, instance_id: &str, name: &str, bytes: &[u8]) -> ApiResult<String> {
    let day_first = store.vault_settings().is_ok_and(|v| v.day_first());
    let opts = emp_finance::import::ImportOptions {
        confirmed_large: true,
        ..emp_finance::import::ImportOptions::default()
    };
    let file =
        crate::jobs::catch_panics(|| emp_finance::portfolio::broker::read(bytes, day_first, &opts))
            .map_err(|_| ApiError::invalid("grantId", "This file could not be read"))?
            .map_err(fin_err)?;
    if file.rows.len() > MAX_ROWS {
        return Err(ApiError::invalid("grantId", "This file has too many rows"));
    }
    Ok(stage(instance_id, name, Arc::new(file)))
}

/// `portfolio_import_commit` (testable body): adds the new rows that were not left out, in one write, with the accounts
/// and securities they need.
pub fn commit(store: &Store, req: &ImportCommitReq) -> ApiResult<ImportCommitDto> {
    let (instance_id, _, file) = staged(&req.import_id)?;
    let data = PortfolioData::load(store, &instance_id)?;
    let accounts = accounts_of(&data, &file, &req.accounts)?;
    let (_, mut fresh) = check(&data, &file, &accounts, local_today(store));
    for i in &req.skip {
        fresh.remove(i);
    }
    if fresh.is_empty() {
        return Err(ApiError::invalid("skip", "There is nothing left to add"));
    }
    // Without the rows left out, a sale may lack its shares.
    let mut after = data.txns.clone();
    after.extend(fresh.values().cloned());
    check_book(&data, &after, "skip")?;
    let (_, dbs) = load_instance(store, &instance_id)?;
    let inv = dbs
        .get("investments")
        .ok_or_else(|| ApiError::not_found("investment transactions database"))?;
    let mut out = ImportCommitDto::default();
    // Accounts.
    let mut account_ids: HashMap<String, String> = HashMap::new();
    for a in &accounts {
        if !file
            .rows
            .iter()
            .any(|r| r.account == a.name && fresh.contains_key(&r.idx))
        {
            continue;
        }
        let id = match &a.account_id {
            Some(id) => id.clone(),
            None => {
                let choice = req.accounts.iter().find(|c| c.name == a.name);
                let name = choice
                    .and_then(|c| c.new_name.as_deref())
                    .map(str::trim)
                    .filter(|n| !n.is_empty())
                    .or(Some(a.name.as_str()).filter(|n| !n.is_empty()))
                    .unwrap_or(match file.broker {
                        Broker::Fidelity => "Fidelity",
                        Broker::Schwab => "Schwab",
                        Broker::Vanguard => "Vanguard",
                        Broker::Robinhood => "Robinhood",
                        Broker::Trading212 => "Trading 212",
                        Broker::InteractiveBrokers => "Interactive Brokers",
                        Broker::Other => "Brokerage",
                    });
                validate::title("newName", name)?;
                let kind = choice
                    .and_then(|c| c.new_type.as_deref())
                    .unwrap_or("taxable");
                let id = create_account(store, &dbs, name, kind)?;
                out.account_ids.push(id.clone());
                id
            }
        };
        account_ids.insert(a.name.clone(), id);
    }
    // Securities.
    let mut securities: HashMap<String, String> = data
        .symbol_of
        .iter()
        .map(|(id, k)| (k.clone(), id.clone()))
        .collect();
    for r in &file.rows {
        let Some(t) = fresh.get(&r.idx) else { continue };
        if t.security.is_empty() || securities.contains_key(&t.security) {
            continue;
        }
        let ticker = r.symbol.as_deref().unwrap_or_default();
        let id = add_security(
            store,
            &dbs,
            ticker,
            &r.name,
            req.classes.get(ticker).map(String::as_str),
        )?;
        out.security_ids.push(id.clone());
        securities.insert(t.security.clone(), id);
    }
    // Entries, in one write.
    let mut rows = Vec::with_capacity(fresh.len());
    for r in &file.rows {
        let (Some(t), Some(kind)) = (fresh.get(&r.idx), r.kind) else {
            continue;
        };
        let word = serde_json::to_value(kind)
            .ok()
            .and_then(|v| v.as_str().map(str::to_owned))
            .unwrap_or_default();
        let e = Entry {
            title: entry_title(&word, Some(t.security.as_str()).filter(|s| !s.is_empty())),
            day: t.date,
            kind: kind_key(t.kind),
            security: securities.get(&t.security).map(String::as_str),
            account: account_ids.get(&r.account).map(String::as_str),
            qty: t.qty.or(t.ratio),
            price: t.price,
            amount: t.amount,
            fees: t.fees,
        };
        rows.push(
            entry_cells(store, inv, &data.currency, &e)?
                .into_iter()
                .filter_map(|(k, c)| Some((k, c?)))
                .collect(),
        );
    }
    out.ids = store.db_rows_insert_bulk(inv.id(), rows, None)?;
    STAGED.lock().remove(&req.import_id);
    refresh_lots(store, &instance_id)?;
    Ok(out)
}

/// Takes an import back (testable body): its entries, and the securities and accounts it added that nothing else uses.
pub fn undo(store: &Store, instance_id: &str, made: &ImportUndoReq) -> ApiResult<()> {
    let data = PortfolioData::load(store, instance_id)?;
    let (_, dbs) = load_instance(store, instance_id)?;
    let gone: std::collections::HashSet<&str> = made.ids.iter().map(String::as_str).collect();
    let known = |db: &str, id: &str| {
        dbs.get(db)
            .is_some_and(|d| d.rows.iter().any(|r| r.id == id))
    };
    let mut ids: Vec<String> = made
        .ids
        .iter()
        .filter(|id| known("investments", id))
        .cloned()
        .collect();
    let left: Vec<InvTxn> = data
        .txns
        .iter()
        .filter(|t| !gone.contains(t.id.as_str()))
        .cloned()
        .collect();
    check_book(&data, &left, "ids")?;
    ids.extend(
        made.security_ids
            .iter()
            .filter(|id| {
                known("securities", id)
                    && data.symbol_of.get(*id).is_none_or(|k| {
                        !left.iter().any(|t| &t.security == k)
                            && !data.own_prices.iter().any(|p| &p.security == k)
                    })
            })
            .cloned(),
    );
    ids.extend(
        made.account_ids
            .iter()
            .filter(|id| known("inv_accounts", id) && !left.iter().any(|t| &t.account_id == *id))
            .cloned(),
    );
    for part in ids.chunks(DELETE_AT_ONCE) {
        store.db_rows_delete(part)?;
    }
    refresh_lots(store, instance_id)
}

/// `portfolio_import_undo` request: what `portfolio_import_commit` answered.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ImportUndoReq {
    instance_id: String,
    ids: Vec<String>,
    #[serde(default)]
    security_ids: Vec<String>,
    #[serde(default)]
    account_ids: Vec<String>,
}

fn check_choices(accounts: &[AccountChoice]) -> ApiResult<()> {
    validate::list_len("accounts", accounts.len(), MAX_FILE_ACCOUNTS)?;
    for a in accounts {
        validate::bounded("accounts.name", &a.name, 400)?;
        validate::opt_id("accountId", a.account_id.as_deref())?;
        if let Some(n) = &a.new_name {
            validate::bounded("newName", n, 200)?;
        }
        if let Some(t) = &a.new_type
            && !IACCT_TYPES.iter().any(|(k, _)| k == t)
        {
            return Err(ApiError::invalid("newType", "unknown account type"));
        }
    }
    Ok(())
}

/// `portfolio_import_preview({ instanceId, grantId? | importId?, accounts? }) → { importId, fileName, broker, currency,
/// accounts, rows, newCount, duplicates, problems }`: reads a broker's history file and says of every row whether it is
/// new, already recorded, or cannot be added and why. Writes nothing.
#[tauri::command]
pub async fn portfolio_import_preview(
    app: AppHandle,
    req: ImportPreviewReq,
) -> ApiResult<ImportPreviewDto> {
    validate::id("instanceId", &req.instance_id)?;
    validate::opt_id("importId", req.import_id.as_deref())?;
    if let Some(g) = &req.grant_id {
        validate::grant_id("grantId", g)?;
    }
    check_choices(&req.accounts)?;
    blocking(move || {
        let state = app.state::<AppState>();
        let store = state.session()?;
        let id = match (&req.import_id, &req.grant_id) {
            (Some(id), _) => id.clone(),
            (None, Some(grant)) => {
                // The instance is checked before the file is read.
                instance_layout(&store, &req.instance_id)?;
                let file = peek_file(&state, grant, &[GrantPurpose::Import], caps::STATEMENT)?;
                read_file(&store, &req.instance_id, &file.name, &file.bytes)?
            }
            _ => return Err(ApiError::invalid("grantId", "choose a file")),
        };
        preview(&store, &id, &req.accounts)
    })
    .await
}

/// `portfolio_import_commit({ importId, accounts?, skip?, classes? }) → { ids, securityIds, accountIds }`: adds the new
/// rows of a checked file.
#[tauri::command]
pub async fn portfolio_import_commit(
    app: AppHandle,
    req: ImportCommitReq,
) -> ApiResult<ImportCommitDto> {
    validate::id("importId", &req.import_id)?;
    check_choices(&req.accounts)?;
    validate::list_len("skip", req.skip.len(), MAX_ROWS)?;
    validate::list_len("classes", req.classes.len(), 10_000)?;
    if req
        .classes
        .values()
        .any(|c| !ASSET_CLASSES.iter().any(|(k, _)| k == c))
    {
        return Err(ApiError::invalid("classes", "unknown asset class"));
    }
    blocking(move || {
        let store = app.state::<AppState>().session()?;
        commit(&store, &req)
    })
    .await
}

/// `portfolio_import_undo({ instanceId, ids, securityIds, accountIds }) → void`: takes back what an import added.
#[tauri::command]
pub async fn portfolio_import_undo(app: AppHandle, req: ImportUndoReq) -> ApiResult<()> {
    validate::id("instanceId", &req.instance_id)?;
    for (field, ids) in [
        ("ids", &req.ids),
        ("securityIds", &req.security_ids),
        ("accountIds", &req.account_ids),
    ] {
        // As many as one file can bring in, so not `validate::ids`.
        validate::list_len(field, ids.len(), MAX_ROWS)?;
        ids.iter().try_for_each(|id| validate::id(field, id))?;
    }
    blocking(move || {
        let store = app.state::<AppState>().session()?;
        undo(&store, &req.instance_id, &req)
    })
    .await
}

#[cfg(test)]
#[path = "broker_tests.rs"]
mod tests;
