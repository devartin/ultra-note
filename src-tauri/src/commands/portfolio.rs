//! Portfolio commands (SPEC §11.3 "Portfolio and tax", §15.7, §16.3).
//!
//! Loads a Portfolio instance's databases by role (§15.0) — investment transactions (`inv.*`), securities (`sec.*`),
//! target allocation (`alloc.*`) and the investment accounts — rebuilds tax lots with `emp-finance`, values them with
//! quotes from the market router (cache first, NetGuard + offline mode for misses) and derives performance,
//! rebalancing, dividends and realised gains. `portfolio_rebuild` writes the lots back into the *Lots* database.

use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, LazyLock};

use chrono::{Datelike, NaiveDate};
use emp_finance::Decimal;
use emp_finance::money::{from_f64, to_f64};
use emp_finance::portfolio::alloc::Target;
use emp_finance::portfolio::holdings::{PriceQuote, SecurityInfo, Valuation};
use emp_finance::portfolio::lots::{LotBook, RebuildOptions};
use emp_finance::portfolio::{CostMethod, InvTxn, InvTxnType, TaxTreatment};
use emp_integrations::market::{BarInterval, Quote};
use emp_store::Store;
use emp_store::dbmodel::{CellValue, ComputedKind, ComputedValue, DateValue, RowDto};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::{AppHandle, Manager, State, Webview};

use super::finance::{
    InstanceDb, MoneyDto, OptionKeys, amount, date, dec, fin_err, instance_layout, load_instance,
    local_today, norm, option_cell, option_for_key, option_key, rel, text,
};
use super::job_sink;
use super::recent::{Recent, session_cap};
use crate::error::{ApiError, ApiResult};
use crate::jobs::JobRef;
use crate::state::{AppState, blocking};
use crate::validate;
use parking_lot::Mutex;

pub mod broker;

/// Symbols valued per request.
pub const MAX_SYMBOLS: usize = 200;
/// Symbols with fetched history for `portfolio_performance`.
pub const MAX_HISTORY_SYMBOLS: usize = 50;

// ───────────────────────────────────────────────────────────────────────────── loading

/// A Portfolio instance as `emp-finance` inputs.
#[derive(Clone, Debug, Default)]
pub struct PortfolioData {
    /// Base currency.
    pub currency: String,
    /// Investment transactions.
    pub txns: Vec<InvTxn>,
    /// Prices set by hand (`price` entries), oldest first.
    pub own_prices: Vec<OwnPrice>,
    /// Securities by symbol key.
    pub securities: HashMap<String, SecurityInfo>,
    /// Tax treatment by account id.
    pub treatment: HashMap<String, TaxTreatment>,
    /// Target allocation.
    pub targets: Vec<Target>,
    /// Lots database (for `portfolio_rebuild`).
    pub lots_db: Option<InstanceDb>,
    /// Security row id → symbol key.
    pub symbol_of: HashMap<String, String>,
    /// Investment accounts in database order.
    pub accounts: Vec<PfAccount>,
    /// Database ids by key (`inv_accounts`, `securities`, `investments`, `allocation`, `lots`).
    pub db_ids: BTreeMap<String, String>,
    /// Cost-basis method of the accounts without one of their own: Portfolio's setup answer `basis` (FIFO unless
    /// the person chose average cost).
    pub default_method: CostMethod,
    /// Accounts whose "Basis method" (`iacct.basis`) names a method of their own.
    pub methods: HashMap<String, CostMethod>,
}

/// A price the person set for a security without a public one (a workplace plan's fund, shares of an employer), as they
/// typed it on its day.
#[derive(Clone, Debug, PartialEq)]
pub struct OwnPrice {
    /// Row id.
    pub id: String,
    /// The day it is from.
    pub date: NaiveDate,
    /// Symbol key.
    pub security: String,
    /// Price per share.
    pub price: Decimal,
}

/// An investment account.
#[derive(Clone, Debug)]
pub struct PfAccount {
    /// Row id.
    pub id: String,
    /// Name.
    pub name: String,
    /// Account type key (`taxable`, `roth_ira`, `401k`, …).
    pub kind: String,
    /// Tax treatment.
    pub treatment: TaxTreatment,
}

/// Investment account types.
pub const IACCT_TYPES: OptionKeys = &[
    ("401k", &["401(k)"]),
    ("403b", &["403(b)"]),
    ("ira", &["Traditional IRA", "IRA"]),
    ("roth_ira", &["Roth IRA"]),
    ("hsa", &["HSA"]),
    ("taxable", &["Taxable brokerage", "Brokerage"]),
    ("529", &["529 plan"]),
    ("crypto", &[]),
    ("pension", &[]),
    ("other", &[]),
];
/// Tax treatments.
pub const TREATMENTS: OptionKeys = &[
    ("taxable", &[]),
    ("deferred", &["Tax-deferred", "Tax deferred"]),
    ("free", &["Tax-free", "Tax free"]),
];
/// Asset classes.
pub const ASSET_CLASSES: OptionKeys = &[
    ("us_equity", &["US stocks"]),
    ("intl_developed", &["International"]),
    ("emerging", &["Emerging markets"]),
    ("bonds", &[]),
    ("inflation_linked", &[]),
    ("reit", &[]),
    ("cash", &[]),
    ("crypto", &[]),
    ("other", &[]),
];
/// Cost-basis methods (`iacct.basis`, Portfolio's setup question `basis`).
pub const BASIS_METHODS: OptionKeys = &[
    ("fifo", &["FIFO", "First in, first out"]),
    ("average", &["Average cost", "Average"]),
];
/// Investment transaction types.
pub const INV_TYPES: OptionKeys = &[
    ("buy", &[]),
    ("sell", &[]),
    ("dividend", &[]),
    ("reinvest", &["Reinvested dividend"]),
    ("fee", &[]),
    ("split", &[]),
    ("transfer_in", &[]),
    ("transfer_out", &[]),
    ("return_of_capital", &[]),
    ("interest", &[]),
    (OWN_PRICE, &["Price set"]),
];
/// The Type of an entry that only says what a share was worth on a day ([`OwnPrice`]).
const OWN_PRICE: &str = "price";

/// Revision fingerprint of a Portfolio instance (see `Ledger::load`), with the setup's cost-basis method (a tune-up
/// can change it without touching a database).
type PfKey = (Vec<(String, String, i64, i64)>, String, CostMethod);

/// Cached Portfolio data by instance id.
type PfCache = Recent<(PfKey, Arc<PortfolioData>)>;

/// Portfolio data built this session, by instance id; valid while the instance's databases are unchanged.
static PORTFOLIOS: LazyLock<Mutex<PfCache>> =
    LazyLock::new(|| Mutex::new(Recent::new(session_cap(8))));

/// Build gates of [`PortfolioData::load`].
static PORTFOLIO_GATES: super::finance::BuildGates = LazyLock::new(|| Mutex::new(HashMap::new()));

/// A cost-basis method with the cache epoch and write stamp it was read at.
type MethodAt = (u64, u64, CostMethod);

/// The setup's cost-basis method by instance id, with the cache epoch and write stamp it was read at: answers only
/// change in a write (a tune-up), so a Portfolio read between writes does not decode the instance record again.
static DEFAULT_METHODS: LazyLock<Mutex<Recent<MethodAt>>> =
    LazyLock::new(|| Mutex::new(Recent::new(session_cap(64))));

/// The cost-basis method Portfolio instance `instance_id` was set up with (its wizard answer `basis`, resolved as
/// generation saw it): FIFO unless the person chose average cost (r3-fin-basis). Accounts with a "Basis method" of
/// their own override it.
pub fn default_method(store: &Store, instance_id: &str) -> CostMethod {
    let epoch = super::finance::cache_epoch();
    let stamp = store.write_stamp();
    if let Some((e, s, m)) = DEFAULT_METHODS.lock().get(instance_id)
        && *e == epoch
        && *s == stamp
    {
        return *m;
    }
    let m = match store.lifeapp_answers(instance_id) {
        Ok(a) => method_of_answers(&a),
        Err(e) => {
            tracing::debug!(
                code = e.code(),
                "life-app answers unavailable; FIFO cost basis"
            );
            CostMethod::Fifo
        }
    };
    let mut cache = DEFAULT_METHODS.lock();
    if super::finance::epoch_current(epoch) {
        cache.insert(instance_id.to_owned(), (epoch, stamp, m));
    }
    m
}

/// The cost-basis method of Portfolio's wizard answers (`basis`: `fifo` or `average`; FIFO when unanswered).
#[must_use]
pub fn method_of_answers(answers: &serde_json::Map<String, Value>) -> CostMethod {
    answers
        .get("basis")
        .and_then(Value::as_str)
        .and_then(CostMethod::from_choice)
        .unwrap_or_default()
}

/// Drops every cached Portfolio (vault lock). Ends the cache epoch first (`finance::cache_epoch`), so a build still
/// running from before the lock does not store its data afterwards.
pub fn clear_portfolio_cache() {
    #[cfg(test)]
    let _tests = super::finance::KEEP_CACHES.write();
    super::finance::bump_cache_epoch();
    broker::clear_staged();
    PORTFOLIOS.lock().clear();
}

fn treatment_of_key(k: &str) -> TaxTreatment {
    match k {
        "deferred" => TaxTreatment::Deferred,
        "free" => TaxTreatment::Free,
        _ => TaxTreatment::Taxable,
    }
}

/// The key of a tax treatment.
#[must_use]
pub fn treatment_key(t: TaxTreatment) -> &'static str {
    match t {
        TaxTreatment::Taxable => "taxable",
        TaxTreatment::Deferred => "deferred",
        TaxTreatment::Free => "free",
    }
}

fn inv_type(name: &str) -> Option<InvTxnType> {
    serde_json::from_value(json!(norm(name))).ok()
}

fn treatment(name: Option<&str>) -> TaxTreatment {
    match name.map(norm).as_deref() {
        Some("tax_deferred") => TaxTreatment::Deferred,
        Some("tax_free") => TaxTreatment::Free,
        _ => TaxTreatment::Taxable,
    }
}

fn treatment_of_type(name: Option<&str>) -> Option<TaxTreatment> {
    match name.map(norm).as_deref()? {
        "401_k" | "403_b" | "traditional_ira" | "pension" => Some(TaxTreatment::Deferred),
        "roth_ira" | "hsa" | "529_plan" => Some(TaxTreatment::Free),
        "taxable_brokerage" | "crypto" => Some(TaxTreatment::Taxable),
        _ => None,
    }
}

/// Normalises a ticker cell to a `SymbolKey` (bare tickers default to `XNAS`).
#[must_use]
pub fn symbol_key(raw: &str) -> Option<String> {
    super::market::stock_key(raw)
}

impl PortfolioData {
    /// The Portfolio instance `instance_id`, from the session cache while its databases are unchanged.
    pub fn load(store: &Store, instance_id: &str) -> ApiResult<Arc<Self>> {
        // Read before any data: a lock while this builds ends the epoch, and the build is not cached (K1).
        let epoch = super::finance::cache_epoch();
        let fingerprint = || -> ApiResult<(String, PfKey)> {
            let lay = instance_layout(store, instance_id)?;
            let currency = store
                .vault_settings()
                .map(|v| v.base_currency)
                .unwrap_or_else(|_| "USD".into());
            let key: PfKey = (
                lay.dbs
                    .iter()
                    .map(|(k, s, _)| {
                        (
                            k.clone(),
                            s.database.id.clone(),
                            s.database.data_rev,
                            s.database.schema_rev,
                        )
                    })
                    .collect(),
                currency.clone(),
                default_method(store, instance_id),
            );
            Ok((currency, key))
        };
        let cached = |key: &PfKey| {
            PORTFOLIOS
                .lock()
                .get(instance_id)
                .filter(|(k, _)| k == key)
                .map(|(_, d)| Arc::clone(d))
        };
        let (_, key) = fingerprint()?;
        if let Some(d) = cached(&key) {
            return Ok(d);
        }
        // Single flight, as `Ledger::load`.
        let gate = super::finance::build_gate(&PORTFOLIO_GATES, instance_id);
        let _building = gate.lock();
        let (currency, key) = fingerprint()?;
        if let Some(d) = cached(&key) {
            return Ok(d);
        }
        let (_, dbs) = load_instance(store, instance_id)?;
        let mut d = Self::build(dbs, currency);
        d.default_method = key.2;
        let d = Arc::new(d);
        let mut cache = PORTFOLIOS.lock();
        if !super::finance::epoch_current(epoch) {
            return Ok(d);
        }
        cache.insert(instance_id.to_owned(), (key, Arc::clone(&d)));
        Ok(d)
    }

    /// Builds the Portfolio inputs from loaded databases.
    #[must_use]
    pub fn build(mut dbs: BTreeMap<String, InstanceDb>, currency: String) -> Self {
        let mut p = PortfolioData {
            currency,
            db_ids: dbs
                .iter()
                .map(|(k, d)| (k.clone(), d.id().to_owned()))
                .collect(),
            ..PortfolioData::default()
        };
        if let Some(d) = dbs.get("securities") {
            let tk = d.col_id("sec.ticker", &["Ticker"]);
            let class = d.col("sec.class", &["Asset class"]);
            let er = d.col_id("sec.expense_ratio", &["Expense ratio"]);
            for r in &d.rows {
                let raw = text(tk.as_ref().and_then(|c| r.values.get(c)));
                let Some(key) = symbol_key(&raw) else {
                    continue;
                };
                p.symbol_of.insert(r.id.clone(), key.clone());
                p.securities.insert(
                    key.clone(),
                    SecurityInfo {
                        symbol: key,
                        name: d.title(r),
                        asset_class: d.option_name(r, class).unwrap_or_else(|| "Other".into()),
                        expense_ratio: amount(er.as_ref().and_then(|c| r.values.get(c)))
                            .map(|x| x / Decimal::ONE_HUNDRED),
                    },
                );
            }
        }
        if let Some(d) = dbs.get("inv_accounts") {
            let tt = d.keyed("tax_treatment", &["Tax treatment"]);
            let ty = d.keyed("type", &["Type"]);
            let basis = d.col(
                "iacct.basis",
                &["Basis method", "Cost-basis method", "Cost basis method"],
            );
            for r in &d.rows {
                if let Some(m) = option_key(r, basis, BASIS_METHODS)
                    .as_deref()
                    .and_then(CostMethod::from_choice)
                {
                    p.methods.insert(r.id.clone(), m);
                }
                let t = option_key(r, tt, TREATMENTS)
                    .map(|k| treatment_of_key(&k))
                    .or_else(|| d.option_name(r, tt).map(|n| treatment(Some(&n))))
                    .or_else(|| treatment_of_type(d.option_name(r, ty).as_deref()))
                    .unwrap_or_default();
                p.treatment.insert(r.id.clone(), t);
                p.accounts.push(PfAccount {
                    id: r.id.clone(),
                    name: Some(d.title(r))
                        .filter(|n| !n.trim().is_empty())
                        .unwrap_or_else(|| "Account".into()),
                    kind: option_key(r, ty, IACCT_TYPES).unwrap_or_else(|| "taxable".into()),
                    treatment: t,
                });
            }
        }
        if let Some(d) = dbs.get("investments") {
            let c = |role: &str, n: &str| d.col_id(role, &[n]);
            let (dt, sec, acct, qty, price, am, fees) = (
                c("inv.date", "Date"),
                c("inv.security", "Security"),
                c("inv.account", "Account"),
                c("inv.qty", "Quantity"),
                c("inv.price", "Price"),
                c("inv.amount", "Amount"),
                c("inv.fees", "Fees"),
            );
            let ty = d.col("inv.type", &["Type"]);
            let get = |r: &RowDto, c: &Option<String>| -> Option<CellValue> {
                c.as_ref().and_then(|c| r.values.get(c)).cloned()
            };
            for r in &d.rows {
                let Some(date) = date(get(r, &dt).as_ref()) else {
                    continue;
                };
                let security = rel(get(r, &sec).as_ref())
                    .and_then(|id| p.symbol_of.get(&id).cloned())
                    .unwrap_or_default();
                let Some(kind) = d.option_name(r, ty).and_then(|n| inv_type(&n)) else {
                    if option_key(r, ty, INV_TYPES).as_deref() == Some(OWN_PRICE)
                        && !security.is_empty()
                        && let Some(price) =
                            amount(get(r, &price).as_ref()).filter(|x| *x > Decimal::ZERO)
                    {
                        p.own_prices.push(OwnPrice {
                            id: r.id.clone(),
                            date,
                            security,
                            price,
                        });
                    }
                    continue;
                };
                let quantity = amount(get(r, &qty).as_ref());
                p.txns.push(InvTxn {
                    id: r.id.clone(),
                    date,
                    kind,
                    account_id: rel(get(r, &acct).as_ref()).unwrap_or_default(),
                    security,
                    ratio: if kind == InvTxnType::Split {
                        quantity
                    } else {
                        None
                    },
                    qty: if kind == InvTxnType::Split {
                        None
                    } else {
                        quantity.map(|q| q.abs())
                    },
                    price: amount(get(r, &price).as_ref()),
                    amount: amount(get(r, &am).as_ref()),
                    fees: amount(get(r, &fees).as_ref()).unwrap_or_default().abs(),
                    acquired: None,
                    basis: None,
                });
            }
            // A split comes before the day's trades: the market opens with the new shares.
            let after_split = |t: &InvTxn| t.kind != InvTxnType::Split;
            p.txns.sort_by(|a, b| {
                a.date
                    .cmp(&b.date)
                    .then_with(|| after_split(a).cmp(&after_split(b)))
                    .then_with(|| a.id.cmp(&b.id))
            });
            p.own_prices
                .sort_by(|a, b| a.date.cmp(&b.date).then_with(|| a.id.cmp(&b.id)));
        }
        if let Some(d) = dbs.get("allocation") {
            let class = d.col("alloc.class", &["Class"]);
            let tg = d.col_id("alloc.target", &["Target %"]);
            let ba = d.col_id("alloc.band_abs", &["Band abs (pp)"]);
            let br = d.col_id("alloc.band_rel", &["Band rel (%)"]);
            let num = |r: &RowDto, c: &Option<String>| {
                amount(c.as_ref().and_then(|c| r.values.get(c))).map(to_f64)
            };
            for r in &d.rows {
                let Some(t) = num(r, &tg) else { continue };
                p.targets.push(Target {
                    asset_class: d.option_name(r, class).unwrap_or_else(|| d.title(r)),
                    target: t,
                    band_abs: num(r, &ba),
                    band_rel: num(r, &br).map(|x| x / 100.0),
                });
            }
        }
        p.lots_db = dbs.remove("lots");
        p
    }

    /// How lots are rebuilt: each account's cost-basis method (its own "Basis method", else the setup's), the US
    /// long-term threshold. Every cost basis and gain Portfolio shows or hands on (holdings, lots, realised gains,
    /// the Taxes input, the rebalance estimate, Money's valuation at cost) comes from a rebuild with these.
    #[must_use]
    pub fn rebuild_options(&self) -> RebuildOptions {
        RebuildOptions {
            default_method: self.default_method,
            methods: self.methods.clone(),
            long_term_days: emp_finance::portfolio::US_LONG_TERM_DAYS,
        }
    }

    /// The cost-basis method of an account.
    #[must_use]
    pub fn method_of(&self, account_id: &str) -> CostMethod {
        self.methods
            .get(account_id)
            .copied()
            .unwrap_or(self.default_method)
    }

    /// Rebuilds the lot book with [`PortfolioData::rebuild_options`].
    #[must_use]
    pub fn book(&self) -> LotBook {
        emp_finance::portfolio::lots::rebuild(&self.txns, &self.rebuild_options())
    }

    /// What a price set by hand is per share of today: later splits applied, one per day however many accounts it was
    /// recorded in. Of a price and a split of the same day, the one recorded first came first (row ids are in order of
    /// time): a price set in the morning was for the old shares.
    fn in_todays_price(&self, own: &OwnPrice) -> Decimal {
        let mut days = std::collections::HashSet::new();
        self.txns
            .iter()
            .filter(|t| t.kind == InvTxnType::Split && t.security == own.security)
            .filter(|t| t.date > own.date || (t.date == own.date && t.id > own.id))
            .filter(|t| days.insert(t.date))
            .filter_map(|t| t.ratio.filter(|r| *r > Decimal::ZERO))
            .fold(own.price, |p, r| p.checked_div(r).unwrap_or(p))
    }

    /// The last price set by hand for `security` up to `today`.
    fn own_price(&self, security: &str, today: NaiveDate) -> Option<PriceQuote> {
        let p = self
            .own_prices
            .iter()
            .rfind(|p| p.security == security && p.date <= today)?;
        Some(PriceQuote {
            price: self.in_todays_price(p),
            prev_close: None,
            as_of: p.date,
        })
    }

    /// Adds the prices set by hand for the securities the market has none for. The order everywhere: the market's
    /// price, else the person's, else what the shares cost.
    pub fn fill_prices(&self, prices: &mut HashMap<String, PriceQuote>, today: NaiveDate) {
        for p in &self.own_prices {
            if !prices.contains_key(&p.security)
                && let Some(q) = self.own_price(&p.security, today)
            {
                prices.insert(p.security.clone(), q);
            }
        }
    }

    /// The prices set by hand as closes of their days, for the securities the market has no history of.
    #[must_use]
    pub fn own_closes(
        &self,
        has_history: impl Fn(&str) -> bool,
    ) -> HashMap<String, BTreeMap<NaiveDate, Decimal>> {
        let mut out: HashMap<String, BTreeMap<NaiveDate, Decimal>> = HashMap::new();
        for p in self.own_prices.iter().filter(|p| !has_history(&p.security)) {
            out.entry(p.security.clone())
                .or_default()
                .insert(p.date, self.in_todays_price(p));
        }
        out
    }

    /// Symbols currently held.
    #[must_use]
    pub fn held(book: &LotBook) -> HashMap<String, Decimal> {
        let mut m: HashMap<String, Decimal> = HashMap::new();
        for l in &book.lots {
            *m.entry(l.security.clone()).or_default() += l.qty;
        }
        m.retain(|_, q| *q > Decimal::ZERO);
        m
    }
}

fn price_map(quotes: &[Quote]) -> HashMap<String, PriceQuote> {
    quotes
        .iter()
        .filter(|q| q.is_sane())
        .filter_map(|q| {
            Some((
                q.symbol.clone(),
                PriceQuote {
                    price: from_f64(q.price),
                    prev_close: q
                        .prev_close
                        .filter(|x| x.is_finite() && *x > 0.0)
                        .map(from_f64),
                    as_of: chrono::DateTime::from_timestamp_millis(q.as_of)?.date_naive(),
                },
            ))
        })
        .collect()
}

/// The time of the oldest usable quote (unix ms).
fn oldest_quote(quotes: &[Quote]) -> Option<i64> {
    quotes
        .iter()
        .filter(|q| q.is_sane() && q.as_of > 0)
        .map(|q| q.as_of)
        .min()
}

/// Portfolio data with what its holdings cost now.
struct Quoted {
    data: Arc<PortfolioData>,
    book: LotBook,
    prices: HashMap<String, PriceQuote>,
    /// The oldest quote among them ([`oldest_quote`]).
    as_of: Option<i64>,
    today: NaiveDate,
    store: Store,
}

/// The Portfolio data with the quotes of its holdings. `wait`: wait (within the first-fetch deadline) for quotes
/// not cached yet, as a rebalance plan needs; otherwise answer at once with the cached quotes (holdings without one
/// are valued at cost) while the missing ones are fetched in the background — the summary is local data first
/// (walk-enc#12, walk-plain#11: the first visit after unlock and the first trade waited seconds on the network).
async fn load_with_quotes(app: &AppHandle, instance_id: &str, wait: bool) -> ApiResult<Quoted> {
    let (app2, id) = (app.clone(), instance_id.to_owned());
    let (data, book, today, store, router) = blocking(move || {
        let state = app2.state::<AppState>();
        let store = state.session()?;
        let data = PortfolioData::load(&store, &id)?;
        let book = data.book();
        let today = local_today(&store);
        // Valuation works offline from cost basis when no router is available.
        let router = super::market::router(&state).ok();
        Ok((data, book, today, store, router))
    })
    .await?;
    let symbols: Vec<String> = PortfolioData::held(&book)
        .into_keys()
        .take(MAX_SYMBOLS)
        .collect();
    let quotes = match router {
        Some(r) if !symbols.is_empty() => {
            let quotes = if wait {
                let q = super::market::quotes_for(&r, &symbols).await;
                let quoted_in = q.iter().map(|q| q.currency.as_str());
                super::market::ensure_rates(&r, quoted_in, &data.currency).await;
                q
            } else {
                super::market::quotes_cached_refreshing(&r, &symbols)
            };
            super::market::quotes_in(&r, quotes, &data.currency)
        }
        _ => Vec::new(),
    };
    let mut prices = price_map(&quotes);
    data.fill_prices(&mut prices, today);
    Ok(Quoted {
        data,
        book,
        as_of: oldest_quote(&quotes),
        prices,
        today,
        store,
    })
}

// ───────────────────────────────────────────────────────────────────────────── rebuild

/// An `{ instanceId, onEvent }` request.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RebuildReq {
    instance_id: String,
    on_event: tauri::ipc::JavaScriptChannelId,
}

fn computed(kind: ComputedKind, value: Value, display: String) -> CellValue {
    CellValue::Computed {
        v: ComputedValue {
            kind,
            value,
            display,
        },
    }
}

/// The Lots database's columns.
struct LotCols {
    title: String,
    sec: Option<String>,
    acct: Option<String>,
    acq: Option<String>,
    qty: Option<String>,
    basis: Option<String>,
    term: Option<String>,
}

impl LotCols {
    fn of(db: &InstanceDb) -> Self {
        Self {
            title: db.title_id().to_owned(),
            sec: db.keyed_id("security", &["Security"]),
            acct: db.keyed_id("account", &["Account"]),
            acq: db.keyed_id("acquired", &["Acquired"]),
            qty: db.keyed_id("qty", &["Quantity"]),
            basis: db.keyed_id("basis", &["Cost basis"]),
            term: db.keyed_id("term", &["Term"]),
        }
    }
}

/// A lot's holding term on `today`: "Long" once it has been held more than a year (the US rule the realised gains use),
/// "Short" until then.
fn lot_term(acquired: NaiveDate, today: NaiveDate) -> &'static str {
    if (today - acquired).num_days() > emp_finance::portfolio::US_LONG_TERM_DAYS {
        "Long"
    } else {
        "Short"
    }
}

/// One row of the Lots database: what [`write_lots`] writes for a lot, and what an existing row reads back as.
#[derive(Debug, PartialEq, Eq, PartialOrd, Ord)]
struct LotRow {
    security: Option<String>,
    account: Option<String>,
    acquired: Option<NaiveDate>,
    qty: String,
    /// The cost basis to the cent, as the computed cell stores it.
    basis_value: String,
    /// The cost basis as shown.
    basis: String,
    term: String,
    title: String,
}

/// The rows the Lots database should hold for `book` (one per open lot, in the book's order).
fn lot_rows(cols: &LotCols, data: &PortfolioData, book: &LotBook, today: NaiveDate) -> Vec<LotRow> {
    let row_of: HashMap<&str, &str> = data
        .symbol_of
        .iter()
        .map(|(row, sym)| (sym.as_str(), row.as_str()))
        .collect();
    book.lots
        .iter()
        .map(|l| {
            let term = lot_term(l.acquired, today);
            LotRow {
                security: cols
                    .sec
                    .as_ref()
                    .and_then(|_| row_of.get(l.security.as_str()))
                    .map(|r| (*r).to_owned()),
                account: cols
                    .acct
                    .as_ref()
                    .filter(|_| !l.account_id.is_empty())
                    .map(|_| l.account_id.clone()),
                acquired: cols.acq.as_ref().map(|_| l.acquired),
                qty: cols
                    .qty
                    .as_ref()
                    .map(|_| l.qty.normalize().to_string())
                    .unwrap_or_default(),
                basis_value: cols
                    .basis
                    .as_ref()
                    .map(|_| l.basis.round_dp(2).to_string())
                    .unwrap_or_default(),
                // Shown as money ("$2,000", "$750.50"), the way Money's calculated columns read.
                basis: cols
                    .basis
                    .as_ref()
                    .map(|_| {
                        emp_store::lifeapps::metrics::format_money(
                            to_f64(l.basis.round_dp(2)),
                            &data.currency,
                        )
                    })
                    .unwrap_or_default(),
                term: cols
                    .term
                    .as_ref()
                    .map(|_| term.to_owned())
                    .unwrap_or_default(),
                // The ticker without its market ("VTI", not "VTI:XNAS").
                title: format!(
                    "{} · {}",
                    l.security.split(':').next().unwrap_or(&l.security),
                    l.acquired
                ),
            }
        })
        .collect()
}

/// An existing Lots row, read the way [`lot_rows`] describes one.
fn read_lot_row(cols: &LotCols, r: &RowDto) -> LotRow {
    let get = |c: &Option<String>| c.as_ref().and_then(|p| r.values.get(p));
    LotRow {
        security: rel(get(&cols.sec)),
        account: rel(get(&cols.acct)),
        acquired: date(get(&cols.acq)),
        qty: text(get(&cols.qty)),
        basis_value: match get(&cols.basis) {
            Some(CellValue::Computed { v }) => v.value.as_str().unwrap_or_default().to_owned(),
            _ => String::new(),
        },
        basis: text(get(&cols.basis)),
        term: text(get(&cols.term)),
        title: text(r.values.get(&cols.title)),
    }
}

/// Whether the Lots database already holds exactly the rows `book` makes (in any order).
fn lots_current(db: &InstanceDb, data: &PortfolioData, book: &LotBook, today: NaiveDate) -> bool {
    let cols = LotCols::of(db);
    if db.rows.len() != book.lots.len() {
        return false;
    }
    let mut want = lot_rows(&cols, data, book, today);
    let mut have: Vec<LotRow> = db.rows.iter().map(|r| read_lot_row(&cols, r)).collect();
    want.sort_unstable();
    have.sort_unstable();
    want == have
}

fn write_lots(
    store: &Store,
    db: &InstanceDb,
    data: &PortfolioData,
    book: &LotBook,
    today: NaiveDate,
) -> ApiResult<()> {
    let old: Vec<String> = db.rows.iter().map(|r| r.id.clone()).collect();
    for c in old.chunks(1_000) {
        store.db_rows_purge(c)?;
    }
    let cols = LotCols::of(db);
    let want = lot_rows(&cols, data, book, today);
    let mut rows = Vec::new();
    for w in &want {
        let mut v = BTreeMap::new();
        v.insert(cols.title.clone(), CellValue::text(&w.title));
        if let (Some(p), Some(r)) = (&cols.sec, &w.security) {
            v.insert(p.clone(), CellValue::Relation { v: vec![r.clone()] });
        }
        if let (Some(p), Some(a)) = (&cols.acct, &w.account) {
            v.insert(p.clone(), CellValue::Relation { v: vec![a.clone()] });
        }
        if let (Some(p), Some(d)) = (&cols.acq, w.acquired) {
            v.insert(
                p.clone(),
                CellValue::Date {
                    v: Some(DateValue {
                        start: d.to_string(),
                        end: None,
                        time: false,
                        tz: None,
                    }),
                },
            );
        }
        rows.push(v);
    }
    let mut ids = Vec::new();
    for c in rows.chunks(1_000) {
        ids.extend(store.db_rows_insert_bulk(db.id(), c.to_vec(), None)?);
    }
    for ((id, l), w) in ids.iter().zip(&book.lots).zip(&want) {
        if let Some(p) = &cols.qty {
            store.db_row_set_computed(
                id,
                p,
                computed(ComputedKind::Number, json!(to_f64(l.qty)), w.qty.clone()),
            )?;
        }
        if let Some(p) = &cols.basis {
            store.db_row_set_computed(
                id,
                p,
                computed(ComputedKind::Money, json!(w.basis_value), w.basis.clone()),
            )?;
        }
        if let Some(p) = &cols.term {
            store.db_row_set_computed(
                id,
                p,
                computed(ComputedKind::Text, json!(w.term), w.term.clone()),
            )?;
        }
    }
    Ok(())
}

/// Serialises rewrites of Lots databases: a trade's refresh, "Recalculate cost basis" and app upkeep's follow-up can
/// meet, and each loads, compares and writes under this lock (two rewrites at once would each insert a full set).
static LOTS_WRITE: Mutex<()> = Mutex::new(());

/// Rewrites the Lots database of Portfolio instance `instance_id` when it no longer holds what the transactions and
/// each account's cost-basis method make; returns whether it did. Nothing is written when the rows already match.
pub fn sync_lots(store: &Store, instance_id: &str) -> ApiResult<bool> {
    let _writing = LOTS_WRITE.lock();
    let data = PortfolioData::load(store, instance_id)?;
    let Some(db) = &data.lots_db else {
        return Ok(false);
    };
    let book = data.book();
    let today = local_today(store);
    if lots_current(db, &data, &book, today) {
        return Ok(false);
    }
    write_lots(store, db, &data, &book, today)?;
    Ok(true)
}

/// Daily upkeep of the Lots databases (r5-fin-lotsterm): a lot turns long-term the day after it has been held a year,
/// with no write to anything the lots are made from, so app upkeep calls this on its first pass of a session and on its
/// first pass of each new day (its existing idle wake-up; no timer of its own). Each row whose Term no longer matches
/// its Acquired date gets the right one in place (the rows, their ids and the rest of their cells stay); nothing is
/// written while every Term is current. Returns how many rows changed.
pub fn refresh_lot_terms(store: &Store) -> usize {
    let Ok(workspaces) = store.workspace_list() else {
        return 0;
    };
    let mut changed = 0;
    for w in workspaces {
        let Ok(Some(id)) = store.lifeapp_installed(&w.id, "portfolio") else {
            continue;
        };
        match lot_terms(store, &id) {
            Ok(n) => changed += n,
            Err(e) => tracing::warn!(code = e.code.as_str(), "Lots terms not refreshed"),
        }
    }
    changed
}

/// Sets the Term of every Lots row of Portfolio `instance_id` to what its Acquired date makes it today.
fn lot_terms(store: &Store, instance_id: &str) -> ApiResult<usize> {
    let _writing = LOTS_WRITE.lock();
    let data = PortfolioData::load(store, instance_id)?;
    let Some(db) = &data.lots_db else {
        return Ok(0);
    };
    let cols = LotCols::of(db);
    let Some(term_col) = &cols.term else {
        return Ok(0);
    };
    let today = local_today(store);
    let mut changed = 0;
    for r in &db.rows {
        let row = read_lot_row(&cols, r);
        let Some(acquired) = row.acquired else {
            continue;
        };
        let want = lot_term(acquired, today);
        if row.term != want {
            store.db_row_set_computed(
                &r.id,
                term_col,
                computed(ComputedKind::Text, json!(want), want.to_owned()),
            )?;
            changed += 1;
        }
    }
    Ok(changed)
}

/// Portfolio databases whose writes can change the lots (the Lots database's own rewrite is not among them).
const LOT_INPUTS: [&str; 3] = ["inv_accounts", "investments", "securities"];

/// App upkeep after writes (`touched`: the `(instance id, app id)` whose databases `changes` holds): keeps each
/// Portfolio's Lots database in step with its inputs (r3-fin-basis). An account's "Basis method" edited in its
/// table, a tune-up that changes the setup's method (it reports every database of the app as changed) and
/// transactions edited by hand all reach the Lots database here; trades refresh it themselves.
pub fn follow_lots(
    store: &Store,
    touched: &[(String, String)],
    changes: &BTreeMap<String, Option<std::collections::BTreeSet<String>>>,
) {
    for (id, _) in touched.iter().filter(|(_, app)| app == "portfolio") {
        let inputs_changed = instance_layout(store, id).is_ok_and(|lay| {
            lay.dbs.iter().any(|(k, s, _)| {
                LOT_INPUTS.contains(&k.as_str()) && changes.contains_key(&s.database.id)
            })
        });
        if !inputs_changed {
            continue;
        }
        if let Err(e) = sync_lots(store, id) {
            tracing::warn!(code = e.code.as_str(), "Lots database not refreshed");
        }
    }
}

/// Tune-up review of Portfolio (r3-fin-basis review#2): a new cost-basis method in setup works the Lots out again for
/// every account without a "Basis method" of its own — their cost basis and realised gains change — although no
/// record the app makes changes. `diff` (what `lifeapp_tuneup_preview` found for `answers`) then lists the Lots
/// database as updated ("Update Lots" in the review, "Updated Lots" when done) instead of "No changes yet". Only when
/// the Lots database is there and such an account has transactions; app upkeep rewrites it after the tune-up
/// ([`follow_lots`]).
pub fn tuneup_lots(
    store: &Store,
    instance_id: &str,
    answers: &serde_json::Map<String, Value>,
    diff: &mut emp_store::PlanDiff,
) {
    if diff.update.iter().any(|u| u.key == "lots")
        || method_of_answers(answers) == default_method(store, instance_id)
        || !super::finance::find_instance(store, instance_id)
            .is_ok_and(|(_, app)| app == "portfolio")
    {
        return;
    }
    let Ok(data) = PortfolioData::load(store, instance_id) else {
        return;
    };
    let follows_setup = data
        .txns
        .iter()
        .any(|t| !data.methods.contains_key(&t.account_id));
    if data.lots_db.is_none() || !follows_setup {
        return;
    }
    diff.keep.retain(|k| k != "lots");
    diff.update.push(emp_store::lifeapps::plan::PlanUpdate {
        key: "lots".into(),
        fields: vec!["basis".into()],
        conflict: false,
    });
}

/// `portfolio_rebuild({ instanceId, onEvent })` (job) ⇒ `{ lots, realizedEvents }`: replays every investment
/// transaction into tax lots and rewrites the *Lots* database.
#[tauri::command]
pub async fn portfolio_rebuild(
    webview: Webview,
    state: State<'_, AppState>,
    req: RebuildReq,
) -> ApiResult<JobRef> {
    validate::id("instanceId", &req.instance_id)?;
    let store = state.session()?;
    let sink = job_sink(&webview, &req.on_event);
    Ok(state.jobs.spawn("portfolio_rebuild", true, store.now(), sink, move |ctx| {
        ctx.report(0, 3, Some("Loading"));
        let _writing = LOTS_WRITE.lock();
        let data = PortfolioData::load(&store, &req.instance_id)?;
        ctx.check_cancelled()?;
        ctx.report(1, 3, Some("Rebuilding lots"));
        let book = data.book();
        ctx.check_cancelled()?;
        ctx.report(2, 3, Some("Saving"));
        if let Some(db) = &data.lots_db {
            write_lots(&store, db, &data, &book, local_today(&store))?;
        }
        ctx.report(3, 3, Some("Done"));
        Ok(json!({ "lots": book.lots.len(), "realizedEvents": book.realized.len(), "warnings": book.warnings }))
    }))
}

// ───────────────────────────────────────────────────────────────────────────── summary

/// An `{ instanceId }` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InstanceReq {
    instance_id: String,
}

/// One holding (IPC shape).
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HoldingDto {
    symbol: String,
    name: String,
    qty: String,
    price: Option<f64>,
    value: MoneyDto,
    cost_basis: MoneyDto,
    gain: MoneyDto,
    gain_pct: f64,
    weight: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    day_pct: Option<f64>,
    stale: bool,
    asset_class: String,
    /// The day of the price when the person set it by hand (`YYYY-MM-DD`): no market price was found.
    #[serde(skip_serializing_if = "Option::is_none")]
    own_price_on: Option<String>,
}

/// `portfolio_summary` result.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SummaryDto {
    total_value: MoneyDto,
    day_change: MoneyDto,
    day_change_pct: f64,
    unrealized: MoneyDto,
    unrealized_pct: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    xirr_ytd: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    xirr_all: Option<f64>,
    div_ttm: MoneyDto,
    div_fwd12m: MoneyDto,
    max_drift: f64,
    fees_per_year: MoneyDto,
    /// Cash in the accounts (sale proceeds, income and deposits not yet invested); part of `totalValue`.
    cash: MoneyDto,
    /// Money put in, net of money taken out (deposits, and buys paid from outside the accounts), as of today.
    contributed: MoneyDto,
    /// The holdings' cost basis, summed here in decimals (3c perf P2-13).
    total_cost: MoneyDto,
    holdings: Vec<HoldingDto>,
    allocation: Vec<Value>,
    /// Day of the first money put in (`YYYY-MM-DD`): a return is only "a year" once this is a year ago.
    #[serde(skip_serializing_if = "Option::is_none")]
    since: Option<String>,
    /// When the prices are from: the oldest quote among the holdings, so an old price is never called current. Now when
    /// nothing is priced.
    as_of: i64,
}

/// Computes `portfolio_summary` from loaded data (pure). `as_of` (unix ms) is when `prices` are from.
#[must_use]
pub fn summarize(
    data: &PortfolioData,
    book: &LotBook,
    prices: &HashMap<String, PriceQuote>,
    today: NaiveDate,
    as_of: i64,
) -> SummaryDto {
    let cur = data.currency.as_str();
    let mut all = prices.clone();
    data.fill_prices(&mut all, today);
    let mut v: Valuation =
        emp_finance::portfolio::holdings::value(book, &all, &data.securities, today);
    let own_price_on = |symbol: &str| {
        let own = data.own_price(symbol, today)?;
        (all.get(symbol) == Some(&own)).then(|| own.as_of.to_string())
    };
    // Sale proceeds, income and deposits stay in the accounts as cash: part of the value (and of Net worth).
    let cash_book = emp_finance::portfolio::cash::replay(&data.txns);
    let cash = cash_book.total();
    v.total_value += cash;
    if !v.total_value.is_zero() {
        for h in &mut v.holdings {
            h.weight = to_f64(h.value / v.total_value);
        }
    }
    let mut by_class: BTreeMap<String, Decimal> = BTreeMap::new();
    for h in &v.holdings {
        *by_class.entry(h.asset_class.clone()).or_default() += h.value;
    }
    if cash > Decimal::ZERO {
        *by_class.entry("Cash".into()).or_default() += cash;
    }
    let alloc = emp_finance::portfolio::alloc::allocation(&by_class, &data.targets);
    let held = PortfolioData::held(book);
    let div = emp_finance::portfolio::dividends::summary(&book.income, &held, today);
    let contribs = cash_book.daily_flows();
    let contributed: Decimal = cash_book.flows.iter().map(|(_, _, a)| *a).sum();
    let since = cash_book
        .flows
        .iter()
        .find(|(_, _, a)| *a > Decimal::ZERO)
        .map(|(d, _, _)| d.to_string());
    let total = to_f64(v.total_value);
    let xirr_all = emp_finance::portfolio::perf::portfolio_xirr(&contribs, None, total, today);
    let ytd_start = NaiveDate::from_ymd_opt(today.year(), 1, 1);
    let start_value = ytd_start.map(|d| {
        // The value on Jan 1: the positions held at the end of Dec 31 at their cost (no closes here), plus the cash
        // then. Lots are rebuilt from the earlier transactions, so shares sold since still count.
        let before: Vec<InvTxn> = data.txns.iter().filter(|t| t.date < d).cloned().collect();
        let open = emp_finance::portfolio::lots::rebuild(&before, &data.rebuild_options());
        let b: Decimal = open.lots.iter().map(|l| l.basis).sum();
        (d, to_f64(b + cash_book.total_on(d.pred_opt().unwrap_or(d))))
    });
    let xirr_ytd = start_value.filter(|(_, v0)| *v0 > 0.0).and_then(|s| {
        emp_finance::portfolio::perf::portfolio_xirr(&contribs, Some(s), total, today)
    });
    SummaryDto {
        total_value: MoneyDto::of(v.total_value, cur),
        day_change: MoneyDto::of(v.day_change, cur),
        day_change_pct: v.day_change_pct,
        unrealized: MoneyDto::of(v.unrealized, cur),
        unrealized_pct: if v.total_basis.is_zero() { 0.0 } else { to_f64(v.unrealized / v.total_basis) },
        xirr_ytd: xirr_ytd.filter(|x| x.is_finite()),
        xirr_all: xirr_all.filter(|x| x.is_finite()),
        div_ttm: MoneyDto::of(div.ttm, cur),
        div_fwd12m: MoneyDto::of(div.forward_12m, cur),
        max_drift: emp_finance::portfolio::alloc::max_drift(&alloc),
        fees_per_year: MoneyDto::of(v.fees_per_year, cur),
        cash: MoneyDto::of(cash, cur),
        contributed: MoneyDto::of(contributed, cur),
        total_cost: MoneyDto::of(v.total_basis, cur),
        holdings: v
            .holdings
            .iter()
            .map(|h| HoldingDto {
                symbol: h.symbol.clone(),
                name: h.name.clone(),
                qty: h.qty.normalize().to_string(),
                price: h.price.map(to_f64),
                value: MoneyDto::of(h.value, cur),
                cost_basis: MoneyDto::of(h.cost_basis, cur),
                gain: MoneyDto::of(h.gain, cur),
                gain_pct: h.gain_pct,
                weight: h.weight,
                day_pct: h.day_pct,
                stale: h.stale,
                asset_class: h.asset_class.clone(),
                own_price_on: own_price_on(&h.symbol),
            })
            .collect(),
        allocation: alloc
            .iter()
            .map(|a| json!({ "assetClass": a.asset_class, "current": a.current, "target": a.target, "drift": a.drift, "status": a.status }))
            .collect(),
        since,
        as_of,
    }
}

/// `portfolio_summary({ instanceId }) → { totalValue, dayChange, …, holdings, allocation, asOf }`.
#[tauri::command]
pub async fn portfolio_summary(app: AppHandle, req: InstanceReq) -> ApiResult<SummaryDto> {
    validate::id("instanceId", &req.instance_id)?;
    let q = load_with_quotes(&app, &req.instance_id, false).await?;
    let as_of = q.as_of.unwrap_or_else(|| q.store.now());
    Ok(summarize(&q.data, &q.book, &q.prices, q.today, as_of))
}

// ───────────────────────────────────────────────────────────────────────────── performance

/// `portfolio_performance` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PerformanceReq {
    instance_id: String,
    range: String,
    #[serde(default)]
    benchmark: Option<String>,
}

/// `portfolio_performance` result.
#[derive(Debug, Default, Serialize)]
pub struct PerformanceDto {
    t: Vec<i64>,
    value: Vec<f64>,
    contributions: Vec<f64>,
    twr: Vec<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    benchmark: Option<Vec<f64>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    xirr: Option<f64>,
}

/// The first day of a performance range.
pub fn range_start(
    range: &str,
    today: NaiveDate,
    first: Option<NaiveDate>,
) -> ApiResult<NaiveDate> {
    let months = |n: i32| emp_finance::period::add_months(today, -n);
    Ok(match range {
        "1m" => months(1),
        "3m" => months(3),
        "ytd" => NaiveDate::from_ymd_opt(today.year(), 1, 1).unwrap_or(today),
        "1y" => months(12),
        "5y" => months(60),
        "all" => first.unwrap_or(today),
        _ => {
            return Err(ApiError::invalid(
                "range",
                "must be 1m, 3m, ytd, 1y, 5y or all",
            ));
        }
    })
}

/// Quantity of each symbol held at the end of each day in `days` (ascending), **in today's shares**: price histories come
/// adjusted for splits, so 10 shares held before a 10 for 1 split count as the 100 they became. Splits are applied account
/// by account (a file can record one in each).
#[must_use]
pub fn positions_by_day(txns: &[InvTxn], days: &[NaiveDate]) -> Vec<HashMap<String, Decimal>> {
    use emp_finance::portfolio::lots::{in_todays_shares, split_applies, split_shares};
    let split: std::collections::HashSet<&str> = txns
        .iter()
        .filter(|t| t.kind == InvTxnType::Split)
        .map(|t| t.security.as_str())
        .collect();
    let mut out = Vec::with_capacity(days.len());
    let mut pos: BTreeMap<(&str, &str), Decimal> = BTreeMap::new();
    let mut i = 0;
    for d in days {
        while i < txns.len() && txns[i].date <= *d {
            let t = &txns[i];
            i += 1;
            if t.security.is_empty() {
                continue;
            }
            let q = t.qty.unwrap_or_default();
            let mine = (t.security.as_str(), t.account_id.as_str());
            match t.kind {
                InvTxnType::Buy | InvTxnType::Reinvest | InvTxnType::TransferIn => {
                    *pos.entry(mine).or_default() += q;
                }
                InvTxnType::Sell | InvTxnType::TransferOut => {
                    let e = pos.entry(mine).or_default();
                    *e = (*e - q).max(Decimal::ZERO);
                }
                InvTxnType::Split => {
                    if let Some(r) = t.ratio.filter(|r| *r > Decimal::ZERO) {
                        for ((security, account), e) in &mut pos {
                            if split_applies(t, account, security) {
                                *e = split_shares(*e, r);
                            }
                        }
                    }
                }
                _ => {}
            }
        }
        let mut held: HashMap<String, Decimal> = HashMap::new();
        for ((security, account), q) in &pos {
            *held.entry((*security).to_owned()).or_default() += if split.contains(security) {
                in_todays_shares(txns, account, security, *d, *q)
            } else {
                *q
            };
        }
        out.push(held);
    }
    out
}

/// The portfolio's value at the end of each day in `days` (ascending): account cash (sale proceeds, income) plus the
/// shares held at their last close. Shares without a close by then are worth what they cost, as `portfolio_summary`
/// values a holding without a price: their cost is in the money put in, so leaving them out would draw a loss.
#[must_use]
pub fn values_by_day(
    data: &PortfolioData,
    cash: &emp_finance::portfolio::cash::CashBook,
    closes: &HashMap<String, BTreeMap<NaiveDate, f64>>,
    days: &[NaiveDate],
) -> Vec<(NaiveDate, f64)> {
    let positions = positions_by_day(&data.txns, days);
    // The transactions of the symbols that are held on some day before their first close.
    let first_close: HashMap<&str, NaiveDate> = closes
        .iter()
        .filter_map(|(s, m)| Some((s.as_str(), *m.keys().next()?)))
        .collect();
    let unpriced: std::collections::HashSet<&str> = days
        .iter()
        .zip(&positions)
        .flat_map(|(d, pos)| {
            let first_close = &first_close;
            pos.iter()
                .filter(move |(s, q)| {
                    !q.is_zero() && first_close.get(s.as_str()).is_none_or(|c| c > d)
                })
                .map(|(s, _)| s.as_str())
        })
        .collect();
    let theirs: Vec<InvTxn> = data
        .txns
        .iter()
        .filter(|t| unpriced.contains(t.security.as_str()))
        .cloned()
        .collect();
    let (mut seen, mut cost) = (0usize, HashMap::<String, Decimal>::new());
    let mut last: HashMap<&str, f64> = HashMap::new();
    let mut out = Vec::with_capacity(days.len());
    for (d, pos) in days.iter().zip(&positions) {
        let upto = theirs.partition_point(|t| t.date <= *d);
        if upto != seen {
            seen = upto;
            let book =
                emp_finance::portfolio::lots::rebuild(&theirs[..upto], &data.rebuild_options());
            cost.clear();
            for l in book.lots {
                *cost.entry(l.security).or_default() += l.basis;
            }
        }
        let mut v = to_f64(cash.total_on(*d));
        for (sym, q) in pos {
            if let Some(c) = closes.get(sym).and_then(|m| m.get(d)) {
                last.insert(sym.as_str(), *c);
            }
            v += match last.get(sym.as_str()) {
                Some(p) => to_f64(*q) * p,
                None => cost.get(sym).copied().map_or(0.0, to_f64),
            };
        }
        out.push((*d, v));
    }
    out
}

/// The days of a chart from `from` to `today`: every day with a close, the prices set by hand among them. With nothing
/// but those, the chart starts on `from` all the same, at what the shares cost: a gain made before the first price was
/// set belongs to it.
fn chart_days(
    data: &PortfolioData,
    closes: &mut HashMap<String, BTreeMap<NaiveDate, f64>>,
    from: NaiveDate,
    today: NaiveDate,
) -> Vec<NaiveDate> {
    let market = closes.values().any(|m| !m.is_empty());
    add_own_closes(data, closes, from, today);
    let mut days: Vec<NaiveDate> = closes.values().flat_map(|m| m.keys().copied()).collect();
    if !market && !days.is_empty() {
        days.push(from);
    }
    days.sort();
    days.dedup();
    days
}

/// Puts the prices set by hand into the closes of a chart from `from` to `today`, for the securities without a history
/// of their own: the last one before the chart starts counts from its first day, and the latest one still counts today.
fn add_own_closes(
    data: &PortfolioData,
    closes: &mut HashMap<String, BTreeMap<NaiveDate, f64>>,
    from: NaiveDate,
    today: NaiveDate,
) {
    for (symbol, points) in data.own_closes(|s| closes.get(s).is_some_and(|m| !m.is_empty())) {
        let mut m: BTreeMap<NaiveDate, f64> = points
            .range(from..=today)
            .map(|(d, p)| (*d, to_f64(*p)))
            .collect();
        if let Some((_, p)) = points.range(..=from).next_back() {
            m.insert(from, to_f64(*p));
        }
        if let Some((_, p)) = points.range(..=today).next_back() {
            m.insert(today, to_f64(*p));
        }
        closes.insert(symbol, m);
    }
}

/// `portfolio_performance({ instanceId, range, benchmark? }) → { t, value, contributions, twr, benchmark?, xirr? }`
/// from daily closes (cached closed bars; NetGuard for the rest).
#[tauri::command]
pub async fn portfolio_performance(
    app: AppHandle,
    req: PerformanceReq,
) -> ApiResult<PerformanceDto> {
    validate::id("instanceId", &req.instance_id)?;
    let bench = req
        .benchmark
        .as_deref()
        .map(|b| super::market::symbol_key("benchmark", b))
        .transpose()?;
    let app2 = app.clone();
    let id = req.instance_id.clone();
    let (data, today, router) = blocking(move || {
        let state = app2.state::<AppState>();
        let store = state.session()?;
        let data = PortfolioData::load(&store, &id)?;
        Ok((data, local_today(&store), super::market::router(&state)?))
    })
    .await?;
    let first = data.txns.first().map(|t| t.date);
    // A chart starts where the portfolio does: months of $0 before the first trade say nothing, and a return over
    // them would be stretched over time the money was not there.
    let from = range_start(&req.range, today, first)?.max(first.unwrap_or(today));
    if from >= today {
        return Ok(PerformanceDto::default());
    }
    let mut symbols: Vec<String> = data
        .txns
        .iter()
        .map(|t| t.security.clone())
        .filter(|s| !s.is_empty())
        .collect();
    symbols.sort();
    symbols.dedup();
    symbols.truncate(MAX_HISTORY_SYMBOLS);
    let mut fetched = Vec::new();
    for s in &symbols {
        if let Ok(series) = router
            .bars(s, BarInterval::Day, from, today, true, &BTreeMap::new())
            .await
        {
            fetched.push((s, series));
        }
    }
    let quoted_in = fetched.iter().map(|(_, s)| s.currency.as_str());
    super::market::ensure_rates(&router, quoted_in, &data.currency).await;
    // Closes in another currency count at today's rate, as the summary counts today's price; without a rate the shares
    // count at cost.
    let mut closes: HashMap<String, BTreeMap<NaiveDate, f64>> = fetched
        .into_iter()
        .filter_map(|(s, series)| {
            let (rate, _) = router.cached_rate(&series.currency, &data.currency)?;
            let bars = series.bars.iter().map(|b| (b.date, b.close * rate));
            Some((s.clone(), bars.collect()))
        })
        .collect();
    let days = chart_days(&data, &mut closes, from, today);
    if days.is_empty() {
        return Ok(PerformanceDto::default());
    }
    let cash_book = emp_finance::portfolio::cash::replay(&data.txns);
    let values = values_by_day(&data, &cash_book, &closes, &days);
    let (before, flows): (Vec<_>, Vec<_>) = cash_book
        .daily_flows()
        .into_iter()
        .filter(|(d, _)| *d <= today)
        .partition(|(d, _)| *d < from);
    let twr = emp_finance::portfolio::perf::twr(&values, &flows);
    // "Contributed" is all the money put in so far, not only what came in during the range.
    let mut cum: f64 = before.iter().map(|(_, a)| a).sum();
    let mut fi = 0;
    let contributions: Vec<f64> = days
        .iter()
        .map(|d| {
            while fi < flows.len() && flows[fi].0 <= *d {
                cum += flows[fi].1;
                fi += 1;
            }
            cum
        })
        .collect();
    let twr_by_day: HashMap<NaiveDate, f64> =
        twr.t.iter().copied().zip(twr.twr.iter().copied()).collect();
    let benchmark = match &bench {
        Some(b) => router
            .bars(b, BarInterval::Day, from, today, true, &BTreeMap::new())
            .await
            .ok()
            .map(|s| {
                let m: BTreeMap<NaiveDate, f64> =
                    s.bars.iter().map(|x| (x.date, x.close)).collect();
                let base = m.values().next().copied().filter(|x| *x > 0.0);
                let mut lastb = None;
                days.iter()
                    .map(|d| {
                        if let Some(c) = m.get(d) {
                            lastb = Some(*c);
                        }
                        match (lastb, base) {
                            (Some(c), Some(b)) => c / b - 1.0,
                            _ => 0.0,
                        }
                    })
                    .collect()
            }),
        None => None,
    };
    let start_value = values.first().filter(|(_, v)| *v > 0.0).copied();
    let end = values.last().map_or(0.0, |x| x.1);
    let xirr = emp_finance::portfolio::perf::portfolio_xirr(&flows, start_value, end, today)
        .filter(|x| x.is_finite());
    Ok(PerformanceDto {
        t: days
            .iter()
            .map(|d| emp_integrations::market::date_to_millis(*d))
            .collect(),
        value: values.iter().map(|x| x.1).collect(),
        contributions,
        twr: days
            .iter()
            .map(|d| twr_by_day.get(d).copied().unwrap_or(0.0))
            .collect(),
        benchmark,
        xirr,
    })
}

// ───────────────────────────────────────────────────────────────────────────── rebalance

/// `portfolio_rebalance_plan` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RebalanceReq {
    instance_id: String,
    new_cash: String,
    allow_taxable_sells: bool,
    min_trade: String,
    fractional: bool,
    /// The investment account that receives the new cash (default: the first taxable account, else the first).
    #[serde(default)]
    cash_account_id: Option<String>,
}

/// `portfolio_rebalance_plan({ instanceId, newCash, allowTaxableSells, minTrade, fractional }) → { trades, after,
/// estRealizedGain }` (proposals only; EMP never trades).
#[tauri::command]
pub async fn portfolio_rebalance_plan(app: AppHandle, req: RebalanceReq) -> ApiResult<Value> {
    validate::id("instanceId", &req.instance_id)?;
    let new_cash = dec("newCash", &req.new_cash)?;
    let min_trade = dec("minTrade", &req.min_trade)?;
    validate::opt_id("cashAccountId", req.cash_account_id.as_deref())?;
    let Quoted {
        data, book, prices, ..
    } = load_with_quotes(&app, &req.instance_id, true).await?;
    let cash_account = match &req.cash_account_id {
        Some(id) if data.accounts.iter().any(|a| &a.id == id) => Some(id.clone()),
        Some(_) => {
            return Err(ApiError::invalid(
                "cashAccountId",
                "unknown investment account",
            ));
        }
        None => data
            .accounts
            .iter()
            .find(|a| a.treatment == TaxTreatment::Taxable)
            .or(data.accounts.first())
            .map(|a| a.id.clone()),
    };
    let mut by: BTreeMap<(String, String), Vec<emp_finance::portfolio::lots::Lot>> =
        BTreeMap::new();
    for l in &book.lots {
        by.entry((l.account_id.clone(), l.security.clone()))
            .or_default()
            .push(l.clone());
    }
    let positions: Vec<_> = by
        .into_iter()
        .filter_map(|((account_id, symbol), lots)| {
            // Without a quote (offline), a position is valued at its average cost, as `portfolio_summary` does.
            let qty: Decimal = lots.iter().map(|l| l.qty).sum();
            let basis: Decimal = lots.iter().map(|l| l.basis).sum();
            let price = prices
                .get(&symbol)
                .map(|p| p.price)
                .or_else(|| (qty > Decimal::ZERO).then(|| basis / qty))?;
            Some(emp_finance::portfolio::rebalance::RebalancePosition {
                asset_class: data
                    .securities
                    .get(&symbol)
                    .map_or_else(|| "Other".into(), |s| s.asset_class.clone()),
                qty: lots.iter().map(|l| l.qty).sum(),
                account_id,
                symbol,
                price,
                lots,
            })
        })
        .collect();
    // Cash already in the receiving account (sale proceeds, dividends) is invested with the new cash: the summary
    // counts it as a Cash class, so a plan that ignored it could never bring the allocation back to target.
    let cash_book = emp_finance::portfolio::cash::replay(&data.txns);
    let idle = cash_account
        .as_ref()
        .and_then(|a| cash_book.balances.get(a))
        .copied()
        .unwrap_or_default()
        .max(Decimal::ZERO);
    // Idle cash in the other accounts is part of the portfolio the targets describe (the allocation counts it as
    // Cash), so it counts in the plan's total; the plan only invests the receiving account's cash.
    let held_cash: Decimal = cash_book
        .balances
        .iter()
        .filter(|(a, _)| Some(*a) != cash_account.as_ref())
        .map(|(_, v)| (*v).max(Decimal::ZERO))
        .sum();
    let opts = emp_finance::portfolio::rebalance::RebalanceOptions {
        new_cash: new_cash + idle,
        cash_account: cash_account.clone(),
        allow_taxable_sells: req.allow_taxable_sells,
        min_trade,
        fractional: req.fractional,
        class_proxies: BTreeMap::new(),
        proxy_prices: BTreeMap::new(),
        held_cash,
        fixed_menu: data
            .accounts
            .iter()
            .filter_map(|a| Some((a.id.clone(), fixed_menu_label(&a.kind)?.to_owned())))
            .collect(),
    };
    let plan =
        emp_finance::portfolio::rebalance::plan(&positions, &data.treatment, &data.targets, &opts)
            .map_err(fin_err)?;
    let mut seen = std::collections::HashSet::new();
    let mut notes: Vec<String> = plan
        .notes
        .iter()
        .filter(|n| seen.insert(n.as_str()))
        .cloned()
        .collect();
    if idle > Decimal::ZERO {
        let name = cash_account
            .as_ref()
            .and_then(|a| data.accounts.iter().find(|x| &x.id == a))
            .map_or("the account", |a| a.name.as_str());
        notes.insert(0, format!("Includes the cash already in {name}"));
    }
    let after = after_with_cash(&positions, &plan.trades, cash_book.total() + new_cash);
    Ok(json!({
        "trades": plan.trades.iter().map(|t| json!({
            "accountId": t.account_id, "symbol": t.symbol, "side": t.side, "qty": t.qty.normalize().to_string(),
            "amount": t.amount.round_dp(2).to_string(),
            "estRealizedGain": t.est_realized_gain.map(|g| g.round_dp(2).to_string()),
        })).collect::<Vec<_>>(),
        "after": after,
        "estRealizedGain": plan.est_realized_gain.round_dp(2).to_string(),
        "stillOutside": plan.still_outside,
        "cashLeft": plan.cash_left.round_dp(2).to_string(),
        "notes": notes,
    }))
}

/// What to call an account of this type when it can only buy what it already holds: a workplace or education plan has
/// a fund menu of its own, a crypto exchange sells no funds.
fn fixed_menu_label(kind: &str) -> Option<&'static str> {
    Some(match kind {
        "401k" => "401(k)",
        "403b" => "403(b)",
        "529" => "529 plan",
        "pension" => "pension",
        "crypto" => "crypto account",
        _ => return None,
    })
}

/// The allocation after a plan, over the whole portfolio as `portfolio_summary` counts it: every class's positions
/// after the trades, plus a Cash class for the cash left in the accounts (`cash` = cash held now plus new cash).
pub fn after_with_cash(
    positions: &[emp_finance::portfolio::rebalance::RebalancePosition],
    trades: &[emp_finance::portfolio::rebalance::Trade],
    cash: Decimal,
) -> Vec<Value> {
    use emp_finance::portfolio::rebalance::Side;
    let mut by: Vec<(String, Decimal)> = Vec::new();
    let mut add = |class: &str, v: Decimal| match by.iter_mut().find(|(c, _)| c == class) {
        Some((_, x)) => *x += v,
        None => by.push((class.to_owned(), v)),
    };
    for p in positions {
        add(&p.asset_class, p.qty * p.price);
    }
    let class_of = |sym: &str| {
        positions
            .iter()
            .find(|p| p.symbol == sym)
            .map_or("Other", |p| p.asset_class.as_str())
    };
    let mut spent = Decimal::ZERO;
    for t in trades {
        let v = match t.side {
            Side::Buy => t.amount,
            Side::Sell => -t.amount,
        };
        spent += v;
        add(class_of(&t.symbol), v);
    }
    let left = (cash - spent).max(Decimal::ZERO);
    if left > Decimal::ZERO {
        add("Cash", left);
    }
    let total: Decimal = by.iter().map(|(_, v)| *v).sum();
    by.into_iter()
        .map(|(c, v)| {
            let pct = if total.is_zero() {
                0.0
            } else {
                (to_f64(v / total) * 10_000.0).round() / 100.0
            };
            json!({ "assetClass": c, "pct": pct })
        })
        .collect()
}

// ───────────────────────────────────────────────────────────────────────────── dividends, realised

/// An `{ instanceId, year }` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct YearReq {
    instance_id: String,
    year: i32,
}

fn year(y: i32) -> ApiResult<()> {
    if (1900..=2200).contains(&y) {
        Ok(())
    } else {
        Err(ApiError::invalid("year", "invalid year"))
    }
}

/// `portfolio_dividends({ instanceId, year }) → { month, paid, projected }[]`.
#[tauri::command]
pub async fn portfolio_dividends(app: AppHandle, req: YearReq) -> ApiResult<Vec<Value>> {
    validate::id("instanceId", &req.instance_id)?;
    year(req.year)?;
    blocking(move || {
        let store = app.state::<AppState>().session()?;
        let data = PortfolioData::load(&store, &req.instance_id)?;
        let book = data.book();
        let held = PortfolioData::held(&book);
        Ok(emp_finance::portfolio::dividends::calendar(&book.income, &held, req.year, local_today(&store))
            .into_iter()
            .map(|m| json!({ "month": m.month.to_string(), "paid": m.paid.round_dp(2).to_string(), "projected": m.projected.round_dp(2).to_string() }))
            .collect())
    })
    .await
}

/// `portfolio_realized({ instanceId, year }) → { lots, totals: { short, long } }`.
#[tauri::command]
pub async fn portfolio_realized(app: AppHandle, req: YearReq) -> ApiResult<Value> {
    validate::id("instanceId", &req.instance_id)?;
    year(req.year)?;
    blocking(move || {
        let store = app.state::<AppState>().session()?;
        let data = PortfolioData::load(&store, &req.instance_id)?;
        Ok(realized_report(&data, req.year))
    })
    .await
}

/// `portfolio_realized` over loaded data (pure): the year's sales with each account's cost-basis method, their
/// totals by term, and the methods behind them (every account's when nothing was sold) for the section's note.
#[must_use]
pub fn realized_report(data: &PortfolioData, year: i32) -> Value {
    let book = data.book();
    let (mut short, mut long) = (Decimal::ZERO, Decimal::ZERO);
    let mut methods: Vec<&'static str> = Vec::new();
    let lots: Vec<Value> = book
        .realized
        .iter()
        .filter(|r| r.sold.year() == year)
        .map(|r| {
            match r.term {
                emp_finance::portfolio::lots::Term::Short => short += r.gain,
                emp_finance::portfolio::lots::Term::Long => long += r.gain,
            }
            let m = data.method_of(&r.account_id).key();
            if !methods.contains(&m) {
                methods.push(m);
            }
            json!({
                "symbol": r.symbol, "accountId": r.account_id, "acquired": r.acquired.to_string(), "sold": r.sold.to_string(),
                "qty": r.qty.normalize().to_string(), "proceeds": r.proceeds.round_dp(2).to_string(),
                "basis": r.basis.round_dp(2).to_string(), "gain": r.gain.round_dp(2).to_string(), "term": r.term,
            })
        })
        .collect();
    if methods.is_empty() {
        for a in &data.accounts {
            let m = data.method_of(&a.id).key();
            if !methods.contains(&m) {
                methods.push(m);
            }
        }
    }
    if methods.is_empty() {
        methods.push(data.default_method.key());
    }
    methods.sort_unstable();
    json!({ "lots": lots, "totals": { "short": short.round_dp(2).to_string(), "long": long.round_dp(2).to_string() }, "methods": methods })
}

// ───────────────────────────────────────────────────────────────────────────── book view and trades (ULTRANOTE-1.0 §5)

/// Investment transactions listed by [`portfolio_book`] (newest first).
pub const MAX_BOOK_TXNS: usize = 500;

/// `PortfolioBook.dbs`.
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BookDbsDto {
    accounts: Option<String>,
    securities: Option<String>,
    transactions: Option<String>,
    targets: Option<String>,
}

/// An investment account of the book.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BookAccountDto {
    id: String,
    name: String,
    #[serde(rename = "type")]
    kind: String,
    tax: &'static str,
}

/// A security of the book.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BookSecurityDto {
    id: String,
    symbol: String,
    name: String,
    asset_class: String,
}

/// An open tax lot.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BookLotDto {
    symbol: String,
    account_id: String,
    account_name: String,
    tax_treatment: &'static str,
    acquired: String,
    qty: String,
    cost_per_unit: String,
    basis: String,
}

/// A dividend or interest payment.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BookIncomeDto {
    id: String,
    date: String,
    symbol: String,
    account_id: String,
    amount: String,
    kind: String,
    reinvested: bool,
    tax_treatment: &'static str,
}

/// An investment transaction.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BookTxnDto {
    id: String,
    date: String,
    #[serde(rename = "type")]
    kind: String,
    symbol: String,
    name: String,
    account_id: String,
    qty: Option<String>,
    price: Option<String>,
    amount: Option<String>,
    fees: String,
}

/// `portfolio_book` result.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BookDto {
    currency: String,
    dbs: BookDbsDto,
    accounts: Vec<BookAccountDto>,
    securities: Vec<BookSecurityDto>,
    lots: Vec<BookLotDto>,
    income: Vec<BookIncomeDto>,
    txns: Vec<BookTxnDto>,
    warnings: Vec<String>,
    /// Each account's cost-basis method (`fifo` | `average`), as its lots are rebuilt (r3-fin-basis).
    basis_methods: BTreeMap<String, &'static str>,
    /// The setup's method, which accounts without a "Basis method" of their own use.
    basis_default: &'static str,
}

fn kind_key(k: InvTxnType) -> String {
    serde_json::to_value(k)
        .ok()
        .and_then(|v| v.as_str().map(str::to_owned))
        .unwrap_or_default()
}

fn dp(d: Decimal, places: u32) -> String {
    d.round_dp(places).normalize().to_string()
}

/// Money with exactly two decimals ("2000.00"), as the browser mock's `centsToStr`.
fn m2(d: Decimal) -> String {
    let mut d = d.round_dp(2);
    d.rescale(2);
    d.to_string()
}

/// `portfolio_book` over loaded data (pure): accounts, securities, open lots (each account's cost-basis method),
/// income and the latest transactions — what the Holdings, holding page, rebalance and Taxes views read instead of
/// whole databases.
#[must_use]
pub fn book_view(data: &PortfolioData) -> BookDto {
    let book = data.book();
    let acct: HashMap<&str, &PfAccount> =
        data.accounts.iter().map(|a| (a.id.as_str(), a)).collect();
    let tax = |id: &str| treatment_key(data.treatment.get(id).copied().unwrap_or_default());
    let sec_name = |k: &str| {
        data.securities
            .get(k)
            .map(|s| s.name.clone())
            .unwrap_or_default()
    };
    let mut securities: Vec<BookSecurityDto> = data
        .symbol_of
        .iter()
        .filter_map(|(id, key)| {
            let s = data.securities.get(key)?;
            Some(BookSecurityDto {
                id: id.clone(),
                symbol: key.clone(),
                name: s.name.clone(),
                asset_class: s.asset_class.clone(),
            })
        })
        .collect();
    securities.sort_by(|a, b| a.symbol.cmp(&b.symbol));
    BookDto {
        currency: data.currency.clone(),
        dbs: BookDbsDto {
            accounts: data.db_ids.get("inv_accounts").cloned(),
            securities: data.db_ids.get("securities").cloned(),
            transactions: data.db_ids.get("investments").cloned(),
            targets: data.db_ids.get("allocation").cloned(),
        },
        accounts: data
            .accounts
            .iter()
            .map(|a| BookAccountDto {
                id: a.id.clone(),
                name: a.name.clone(),
                kind: a.kind.clone(),
                tax: treatment_key(a.treatment),
            })
            .collect(),
        securities,
        lots: book
            .lots
            .iter()
            .filter(|l| l.qty > Decimal::ZERO)
            .map(|l| BookLotDto {
                symbol: l.security.clone(),
                account_id: l.account_id.clone(),
                account_name: acct
                    .get(l.account_id.as_str())
                    .map(|a| a.name.clone())
                    .unwrap_or_default(),
                tax_treatment: tax(&l.account_id),
                acquired: l.acquired.to_string(),
                qty: dp(l.qty, 8),
                cost_per_unit: dp(l.unit_basis(), 4),
                basis: m2(l.basis),
            })
            .collect(),
        income: book
            .income
            .iter()
            .map(|i| BookIncomeDto {
                id: i.txn_id.clone(),
                date: i.date.to_string(),
                symbol: i.security.clone(),
                account_id: i.account_id.clone(),
                amount: m2(i.amount),
                kind: kind_key(i.kind),
                reinvested: i.reinvested,
                tax_treatment: tax(&i.account_id),
            })
            .collect(),
        txns: {
            let mut all: Vec<BookTxnDto> = data
                .txns
                .iter()
                .rev()
                .take(MAX_BOOK_TXNS)
                .map(|t| BookTxnDto {
                    id: t.id.clone(),
                    date: t.date.to_string(),
                    kind: kind_key(t.kind),
                    symbol: t.security.clone(),
                    name: sec_name(&t.security),
                    account_id: t.account_id.clone(),
                    qty: t.qty.or(t.ratio).map(|q| dp(q, 8)),
                    price: t.price.map(|p| dp(p, 4)),
                    amount: t.amount.map(m2),
                    fees: m2(t.fees),
                })
                .collect();
            all.extend(
                data.own_prices
                    .iter()
                    .rev()
                    .take(MAX_BOOK_TXNS)
                    .map(|p| BookTxnDto {
                        id: p.id.clone(),
                        date: p.date.to_string(),
                        kind: OWN_PRICE.to_owned(),
                        symbol: p.security.clone(),
                        name: sec_name(&p.security),
                        account_id: String::new(),
                        qty: None,
                        price: Some(dp(p.price, 4)),
                        amount: None,
                        fees: m2(Decimal::ZERO),
                    }),
            );
            // Newest first; entries of one day keep the order above.
            all.sort_by(|a, b| b.date.cmp(&a.date));
            all.into_iter().take(MAX_BOOK_TXNS).collect()
        },
        warnings: book.warnings,
        basis_methods: data
            .accounts
            .iter()
            .map(|a| (a.id.clone(), data.method_of(&a.id).key()))
            .collect(),
        basis_default: data.default_method.key(),
    }
}

/// `portfolio_book({ instanceId }) → PortfolioBook`.
#[tauri::command]
pub async fn portfolio_book(app: AppHandle, req: InstanceReq) -> ApiResult<BookDto> {
    validate::id("instanceId", &req.instance_id)?;
    blocking(move || {
        let store = app.state::<AppState>().session()?;
        let data = PortfolioData::load(&store, &req.instance_id)?;
        Ok(book_view(&data))
    })
    .await
}

/// `portfolio_trade` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TradeReq {
    instance_id: String,
    /// The transaction to change (absent: a new one).
    #[serde(default)]
    id: Option<String>,
    date: String,
    /// `buy`, `sell`, `dividend`, `interest`, `reinvest`, `fee`, `deposit` or `withdraw` (cash into or out of the
    /// account, stored as a transfer without a security), `opening` (a holding owned already, stored as a transfer in
    /// at its cost), `split` (`qty` new shares for every `oldShares`, in one account or, without one, in all of them) or
    /// `price` (what a share was worth on the day, for a security the market has no price of).
    #[serde(rename = "type")]
    kind: String,
    /// Ticker (`VTI`, `VTI:ARCX`); optional for interest, fees, deposits and withdrawals.
    #[serde(default)]
    symbol: Option<String>,
    /// Name for a new security.
    #[serde(default)]
    name: Option<String>,
    /// Asset-class key for a new security (default `us_equity`).
    #[serde(default)]
    asset_class: Option<String>,
    /// Investment account (default: the first one, created as "Brokerage" when there is none).
    #[serde(default)]
    account_id: Option<String>,
    #[serde(default)]
    qty: Option<String>,
    /// Splits: how many old shares the `qty` new ones replace (default 1).
    #[serde(default)]
    old_shares: Option<String>,
    #[serde(default)]
    price: Option<String>,
    /// Cash amount (dividends, interest, fees, deposits, withdrawals; trades default to quantity × price).
    #[serde(default)]
    amount: Option<String>,
    #[serde(default)]
    fees: Option<String>,
}

/// `portfolio_trade` result.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TradeDto {
    /// The transaction row.
    pub id: String,
    /// The account it went into (empty for a split of every account, and for a price).
    pub account_id: String,
    /// The security row (none for interest, fees and cash moves without a ticker).
    pub security_id: Option<String>,
}

fn money_cell(d: Decimal, cur: &str) -> CellValue {
    CellValue::Money {
        v: Some(d.round_dp(4).normalize().to_string()),
        cur: cur.to_owned(),
    }
}

/// Rows of `txns` the book cannot honour, by transaction id with a message: a sale or share transfer out of more
/// shares than the account held on its date (replayed in date order, shares in before shares out within a day), or
/// a withdrawal of more cash than the account held.
#[must_use]
pub fn book_problems(txns: &[InvTxn], data: &PortfolioData) -> Vec<(String, String)> {
    uncovered(txns, data, false)
}

/// [`book_problems`]; with `leave_out`, a row the book cannot honour is passed over as if it were not there (an import
/// leaves it out), instead of taking what there is.
fn uncovered(txns: &[InvTxn], data: &PortfolioData, leave_out: bool) -> Vec<(String, String)> {
    let name = |id: &str| {
        data.accounts
            .iter()
            .find(|a| a.id == id)
            .map_or_else(|| "this account".to_owned(), |a| a.name.clone())
    };
    let label = |k: &str| k.split(':').next().unwrap_or(k).to_owned();
    let out_of = |t: &InvTxn| {
        matches!(t.kind, InvTxnType::Sell | InvTxnType::TransferOut) && !t.security.is_empty()
    };
    let mut idx: Vec<&InvTxn> = txns.iter().collect();
    // Splits first (the market opens with the new shares), then shares in, then shares out.
    let turn = |t: &InvTxn| u8::from(t.kind != InvTxnType::Split) + u8::from(out_of(t));
    idx.sort_by(|a, b| {
        a.date
            .cmp(&b.date)
            .then_with(|| turn(a).cmp(&turn(b)))
            .then_with(|| a.id.cmp(&b.id))
    });
    let mut held: HashMap<(&str, &str), Decimal> = HashMap::new();
    let mut out = Vec::new();
    for t in idx {
        if t.security.is_empty() {
            continue;
        }
        if t.kind == InvTxnType::Split {
            if let Some(r) = t.ratio.filter(|r| *r > Decimal::ZERO) {
                for ((account, security), e) in &mut held {
                    if emp_finance::portfolio::lots::split_applies(t, account, security) {
                        *e = emp_finance::portfolio::lots::split_shares(*e, r);
                    }
                }
            }
            continue;
        }
        let q = t.qty.unwrap_or_default().abs();
        let e = held
            .entry((t.account_id.as_str(), t.security.as_str()))
            .or_default();
        match t.kind {
            InvTxnType::Buy | InvTxnType::Reinvest | InvTxnType::TransferIn => *e += q,
            InvTxnType::Sell | InvTxnType::TransferOut => {
                if q > *e {
                    let verb = if t.kind == InvTxnType::Sell {
                        "a sale"
                    } else {
                        "a transfer"
                    };
                    out.push((
                        t.id.clone(),
                        format!(
                            "on {} {} held {} {}: {verb} of {} is more than that",
                            t.date,
                            name(&t.account_id),
                            e.normalize(),
                            label(&t.security),
                            q.normalize()
                        ),
                    ));
                    if !leave_out {
                        *e = Decimal::ZERO;
                    }
                } else {
                    *e -= q;
                }
            }
            _ => {}
        }
    }
    let cash = emp_finance::portfolio::cash::replay(txns);
    for id in cash.overdrawn {
        if let Some(t) = txns.iter().find(|t| t.id == id) {
            out.push((
                id.clone(),
                format!(
                    "on {} {} had less than {} in cash to withdraw",
                    t.date,
                    name(&t.account_id),
                    m2(emp_finance::portfolio::cash::gross(t))
                ),
            ));
        }
    }
    out
}

/// Refuses a change to the transactions (`after` instead of `data.txns`) that leaves a row uncovered that was not
/// before (older inconsistent data does not block unrelated edits).
fn check_book(data: &PortfolioData, after: &[InvTxn], field: &str) -> ApiResult<()> {
    let before: std::collections::HashSet<String> = book_problems(&data.txns, data)
        .into_iter()
        .map(|(id, _)| id)
        .collect();
    match book_problems(after, data)
        .into_iter()
        .find(|(id, _)| !before.contains(id))
    {
        Some((_, msg)) => {
            let mut m = msg;
            if let Some(c) = m.get_mut(0..1) {
                c.make_ascii_uppercase();
            }
            Err(ApiError::invalid(field, m))
        }
        None => Ok(()),
    }
}

/// Creates an investment account row (`type` key, its tax treatment derived); returns its id.
fn create_account(
    store: &Store,
    dbs: &BTreeMap<String, InstanceDb>,
    name: &str,
    kind: &str,
) -> ApiResult<String> {
    let d = dbs
        .get("inv_accounts")
        .ok_or_else(|| ApiError::not_found("investment accounts database"))?;
    let tax = match kind {
        "401k" | "403b" | "ira" | "pension" => "deferred",
        "roth_ira" | "hsa" | "529" => "free",
        _ => "taxable",
    };
    let mut v = BTreeMap::new();
    v.insert(d.title_id().to_owned(), CellValue::text(name));
    if let Some(p) = d.keyed("type", &["Type"])
        && let Some(o) = option_for_key(p, kind, IACCT_TYPES)
    {
        v.insert(p.id.clone(), option_cell(p, o));
    }
    if let Some(p) = d.keyed("tax_treatment", &["Tax treatment"])
        && let Some(o) = option_for_key(p, tax, TREATMENTS)
    {
        v.insert(p.id.clone(), option_cell(p, o));
    }
    store
        .db_rows_insert_bulk(d.id(), vec![v], None)?
        .into_iter()
        .next()
        .ok_or_else(|| ApiError::internal("account not created"))
}

/// Placeholder account id while validating a trade into an account that does not exist yet.
const NEW_ACCOUNT: &str = "#new-account";

/// `portfolio_trade` (testable body): records a new transaction, or replaces `req.id`.
pub fn trade(store: &Store, req: &TradeReq) -> ApiResult<TradeDto> {
    let kind = req.kind.as_str();
    if ![
        "buy", "sell", "dividend", "interest", "reinvest", "fee", "deposit", "withdraw", "opening",
        "split", OWN_PRICE,
    ]
    .contains(&kind)
    {
        return Err(ApiError::invalid(
            "type",
            "must be buy, sell, dividend, interest, reinvest, fee, deposit, withdraw, opening, split or price",
        ));
    }
    let day = validate::ymd("date", &req.date)?;
    if matches!(kind, "split" | OWN_PRICE) {
        return mark(store, req, day);
    }
    let opt_dec = |field: &str, v: &Option<String>| -> ApiResult<Option<Decimal>> {
        v.as_deref()
            .filter(|s| !s.trim().is_empty())
            .map(|s| dec(field, s))
            .transpose()
    };
    let qty = opt_dec("qty", &req.qty)?;
    let price = opt_dec("price", &req.price)?;
    let cash = opt_dec("amount", &req.amount)?;
    let fees = opt_dec("fees", &req.fees)?.unwrap_or_default();
    if fees < Decimal::ZERO {
        return Err(ApiError::invalid("fees", "must not be negative"));
    }
    // `opening`: shares owned before they were recorded here. A transfer in at their cost: no cash pays for them.
    let trades = matches!(kind, "buy" | "sell" | "reinvest" | "opening");
    let cash_move = matches!(kind, "deposit" | "withdraw");
    if trades && !qty.is_some_and(|q| q > Decimal::ZERO) {
        return Err(ApiError::invalid("qty", "enter how many shares"));
    }
    if trades && !price.is_some_and(|p| p >= Decimal::ZERO) {
        return Err(ApiError::invalid("price", "enter the price per share"));
    }
    if !trades && !cash.is_some_and(|a| a > Decimal::ZERO) {
        return Err(ApiError::invalid("amount", "enter the amount"));
    }
    let symbol = req
        .symbol
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && !cash_move);
    let key = match symbol {
        Some(s) => {
            Some(symbol_key(s).ok_or_else(|| ApiError::invalid("symbol", "not a ticker symbol"))?)
        }
        None if matches!(kind, "interest" | "fee" | "deposit" | "withdraw") => None,
        None => return Err(ApiError::invalid("symbol", "enter a ticker symbol")),
    };
    let data = PortfolioData::load(store, &req.instance_id)?;
    let (_, dbs) = load_instance(store, &req.instance_id)?;
    let cur = data.currency.clone();
    let inv = dbs
        .get("investments")
        .ok_or_else(|| ApiError::not_found("investment transactions database"))?;
    if let Some(id) = &req.id
        && !inv.rows.iter().any(|r| &r.id == id)
    {
        return Err(ApiError::not_found("investment transaction"));
    }
    // The account (validated before anything is written).
    let account = match &req.account_id {
        Some(id) => {
            if !data.accounts.iter().any(|a| &a.id == id) {
                return Err(ApiError::invalid("accountId", "unknown investment account"));
            }
            Some(id.clone())
        }
        None => data.accounts.first().map(|a| a.id.clone()),
    };
    let gross = if trades {
        cash.unwrap_or_else(|| qty.unwrap_or_default() * price.unwrap_or_default())
    } else {
        cash.unwrap_or_default()
    };
    let stored_kind = match kind {
        "deposit" | "opening" => InvTxnType::TransferIn,
        "withdraw" => InvTxnType::TransferOut,
        k => inv_type(k).ok_or_else(|| ApiError::invalid("type", "unknown type"))?,
    };
    // The book after the change: every sale needs the shares on its date, every withdrawal the cash.
    let candidate = InvTxn {
        id: req.id.clone().unwrap_or_else(|| "#new".into()),
        date: day,
        kind: stored_kind,
        account_id: account.clone().unwrap_or_else(|| NEW_ACCOUNT.into()),
        security: key.clone().unwrap_or_default(),
        qty: if trades { qty } else { None },
        price: if trades { price } else { None },
        amount: Some(gross),
        fees,
        ratio: None,
        acquired: None,
        basis: None,
    };
    let mut after: Vec<InvTxn> = data
        .txns
        .iter()
        .filter(|t| Some(&t.id) != req.id.as_ref())
        .cloned()
        .collect();
    after.push(candidate);
    check_book(&data, &after, if trades { "qty" } else { "amount" })?;
    let account_id = match account {
        Some(a) => a,
        None => create_account(store, &dbs, "Brokerage", "taxable")?,
    };
    // The security.
    let security_id = match &key {
        None => None,
        Some(k) => match data.symbol_of.iter().find(|(_, v)| *v == k) {
            Some((id, _)) => Some(id.clone()),
            None => Some(add_security(
                store,
                &dbs,
                symbol.unwrap_or_default(),
                req.name.as_deref().unwrap_or_default(),
                req.asset_class.as_deref(),
            )?),
        },
    };
    let v = entry_cells(
        store,
        inv,
        &cur,
        &Entry {
            title: entry_title(kind, key.as_deref()),
            day,
            kind: kind_key(stored_kind),
            security: security_id.as_deref(),
            account: Some(&account_id),
            qty: qty.filter(|_| trades),
            price: price.filter(|_| trades),
            amount: Some(gross),
            fees,
        },
    )?;
    let id = put_entry(store, inv, req.id.as_deref(), v)?;
    refresh_lots(store, &req.instance_id)?;
    Ok(TradeDto {
        id,
        account_id,
        security_id,
    })
}

/// The security row for a ticker not seen before.
fn add_security(
    store: &Store,
    dbs: &BTreeMap<String, InstanceDb>,
    ticker: &str,
    name: &str,
    class: Option<&str>,
) -> ApiResult<String> {
    let d = dbs
        .get("securities")
        .ok_or_else(|| ApiError::not_found("securities database"))?;
    let raw = ticker.trim().to_uppercase();
    let name = Some(name.trim()).filter(|n| !n.is_empty()).unwrap_or(&raw);
    validate::title("name", name)?;
    let mut v = BTreeMap::new();
    v.insert(d.title_id().to_owned(), CellValue::text(name));
    if let Some(p) = d.col_id("sec.ticker", &["Ticker"]) {
        v.insert(
            p,
            CellValue::Ticker {
                v: Some(raw.clone()),
            },
        );
    }
    if let Some(p) = d.col("sec.class", &["Asset class"])
        && let Some(o) = option_for_key(p, class.unwrap_or("us_equity"), ASSET_CLASSES)
    {
        v.insert(p.id.clone(), option_cell(p, o));
    }
    store
        .db_rows_insert_bulk(d.id(), vec![v], None)?
        .into_iter()
        .next()
        .ok_or_else(|| ApiError::internal("security not created"))
}

/// An entry's title: "Buy VTI", "Cash deposit", "Split NVDA".
fn entry_title(kind: &str, symbol: Option<&str>) -> String {
    let label = symbol.map_or("cash", |k| k.split(':').next().unwrap_or(k));
    match kind {
        "buy" => format!("Buy {label}"),
        "sell" => format!("Sell {label}"),
        "dividend" => format!("Dividend {label}"),
        "interest" => format!("Interest {label}"),
        "reinvest" => format!("Reinvest {label}"),
        "deposit" => "Cash deposit".to_owned(),
        "withdraw" => "Cash withdrawal".to_owned(),
        "opening" => format!("Already owned {label}"),
        "split" => format!("Split {label}"),
        OWN_PRICE => format!("Price of {label}"),
        _ => format!("Fee {label}"),
    }
}

/// What a row of the investment transactions says.
struct Entry<'a> {
    title: String,
    day: NaiveDate,
    /// Type key (`buy`, `transfer_in`, `split`, `price`, …).
    kind: String,
    security: Option<&'a str>,
    account: Option<&'a str>,
    qty: Option<Decimal>,
    price: Option<Decimal>,
    amount: Option<Decimal>,
    fees: Decimal,
}

/// The option of the Type column for `key`; a workspace made before that kind existed gets it added.
fn type_option(store: &Store, inv: &InstanceDb, key: &str) -> ApiResult<Option<CellValue>> {
    let Some(p) = inv.col("inv.type", &["Type"]) else {
        return Ok(None);
    };
    if let Some(o) = option_for_key(p, key, INV_TYPES) {
        return Ok(Some(option_cell(p, o)));
    }
    let mut name = key.replace('_', " ");
    if let Some(c) = name.get_mut(0..1) {
        c.make_ascii_uppercase();
    }
    let added = store.db_select_option_upsert(
        &p.id,
        emp_store::dbmodel::SelectOptionInput {
            id: None,
            name,
            color: emp_store::model::common::BlockColor::Gray,
            group: None,
        },
    )?;
    Ok(option_for_key(&added, key, INV_TYPES).map(|o| option_cell(&added, o)))
}

/// The cells of `e`; `None` clears one (an edit from a trade to cash).
fn entry_cells(
    store: &Store,
    inv: &InstanceDb,
    cur: &str,
    e: &Entry<'_>,
) -> ApiResult<BTreeMap<String, Option<CellValue>>> {
    let c = |role: &str, n: &str| inv.col_id(role, &[n]);
    let one = |id: Option<&str>| {
        Some(CellValue::Relation {
            v: id.map(str::to_owned).into_iter().collect(),
        })
    };
    let mut v: BTreeMap<String, Option<CellValue>> = BTreeMap::new();
    v.insert(inv.title_id().to_owned(), Some(CellValue::text(&e.title)));
    if let Some(p) = c("inv.type", "Type") {
        let kind = type_option(store, inv, &e.kind)?
            .ok_or_else(|| ApiError::invalid("type", "the Type column has no option for this"))?;
        v.insert(p, Some(kind));
    }
    if let Some(p) = c("inv.date", "Date") {
        v.insert(
            p,
            Some(CellValue::Date {
                v: Some(DateValue {
                    start: e.day.to_string(),
                    end: None,
                    time: false,
                    tz: None,
                }),
            }),
        );
    }
    if let Some(p) = c("inv.security", "Security") {
        v.insert(p, one(e.security));
    }
    if let Some(p) = c("inv.account", "Account") {
        v.insert(p, one(e.account));
    }
    if let Some(p) = c("inv.qty", "Quantity") {
        v.insert(
            p,
            Some(CellValue::Number {
                v: e.qty.map(to_f64),
            }),
        );
    }
    if let Some(p) = c("inv.price", "Price") {
        v.insert(p, e.price.map(|x| money_cell(x, cur)));
    }
    if let Some(p) = c("inv.amount", "Amount") {
        v.insert(p, e.amount.map(|x| money_cell(x, cur)));
    }
    if let Some(p) = c("inv.fees", "Fees") {
        v.insert(p, Some(money_cell(e.fees, cur)));
    }
    Ok(v)
}

/// Writes an entry: a new row, or over the row `id`.
fn put_entry(
    store: &Store,
    inv: &InstanceDb,
    id: Option<&str>,
    values: BTreeMap<String, Option<CellValue>>,
) -> ApiResult<String> {
    if let Some(id) = id {
        store.db_rows_update(vec![emp_store::dbmodel::RowUpdate {
            id: id.to_owned(),
            values,
            base_rev: None,
        }])?;
        return Ok(id.to_owned());
    }
    let cells = values
        .into_iter()
        .filter_map(|(k, c)| Some((k, c?)))
        .collect();
    store
        .db_rows_insert_bulk(inv.id(), vec![cells], None)?
        .into_iter()
        .next()
        .ok_or_else(|| ApiError::internal("transaction not created"))
}

/// The most shares one share can become, or that can become one, in a split.
const MAX_SPLIT: i64 = 1000;

/// `portfolio_trade` of type `split` or `price`: an entry about a security, not about an account's cash.
fn mark(store: &Store, req: &TradeReq, day: NaiveDate) -> ApiResult<TradeDto> {
    let positive = |field: &str, v: &Option<String>| -> ApiResult<Option<Decimal>> {
        let Some(s) = v.as_deref().map(str::trim).filter(|s| !s.is_empty()) else {
            return Ok(None);
        };
        let d = dec(field, s)?;
        if d <= Decimal::ZERO {
            return Err(ApiError::invalid(field, "must be more than zero"));
        }
        Ok(Some(d))
    };
    let raw = req.symbol.as_deref().map(str::trim).unwrap_or_default();
    if raw.is_empty() {
        return Err(ApiError::invalid("symbol", "enter a ticker symbol"));
    }
    let key = symbol_key(raw).ok_or_else(|| ApiError::invalid("symbol", "not a ticker symbol"))?;
    if day > local_today(store) {
        return Err(ApiError::invalid("date", "choose today or a day before it"));
    }
    let data = PortfolioData::load(store, &req.instance_id)?;
    let label = key.split(':').next().unwrap_or(&key).to_owned();
    let security = data
        .symbol_of
        .iter()
        .find(|(_, v)| **v == key)
        .map(|(id, _)| id.clone())
        .ok_or_else(|| ApiError::invalid("symbol", format!("You don’t hold {label} yet")))?;
    let (_, dbs) = load_instance(store, &req.instance_id)?;
    let inv = dbs
        .get("investments")
        .ok_or_else(|| ApiError::not_found("investment transactions database"))?;
    if let Some(id) = &req.id
        && !inv.rows.iter().any(|r| &r.id == id)
    {
        return Err(ApiError::not_found("investment transaction"));
    }
    let blank = |kind: &str| Entry {
        title: entry_title(kind, Some(&key)),
        day,
        kind: kind.to_owned(),
        security: Some(&security),
        account: None,
        qty: None,
        price: None,
        amount: None,
        fees: Decimal::ZERO,
    };
    if req.kind == OWN_PRICE {
        let price = positive("price", &req.price)?
            .ok_or_else(|| ApiError::invalid("price", "enter the price per share"))?;
        // One price a day: setting it again corrects it.
        let same_day = data
            .own_prices
            .iter()
            .find(|p| p.security == key && p.date == day)
            .map(|p| p.id.clone());
        let e = Entry {
            price: Some(price),
            ..blank(OWN_PRICE)
        };
        let v = entry_cells(store, inv, &data.currency, &e)?;
        let id = put_entry(store, inv, req.id.as_deref().or(same_day.as_deref()), v)?;
        return Ok(TradeDto {
            id,
            account_id: String::new(),
            security_id: Some(security.clone()),
        });
    }
    let new = positive("qty", &req.qty)?
        .ok_or_else(|| ApiError::invalid("qty", "enter how many new shares"))?;
    let old = positive("oldShares", &req.old_shares)?.unwrap_or(Decimal::ONE);
    let most = Decimal::from(MAX_SPLIT);
    let ratio = new
        .checked_div(old)
        .filter(|r| *r <= most && *r * most >= Decimal::ONE)
        .ok_or_else(|| ApiError::invalid("qty", "check the numbers of the split"))?;
    if ratio == Decimal::ONE {
        return Err(ApiError::invalid(
            "qty",
            "the number of shares stays the same",
        ));
    }
    if let Some(a) = &req.account_id
        && !data.accounts.iter().any(|x| &x.id == a)
    {
        return Err(ApiError::invalid("accountId", "unknown investment account"));
    }
    let mut after: Vec<InvTxn> = data
        .txns
        .iter()
        .filter(|t| Some(&t.id) != req.id.as_ref())
        .cloned()
        .collect();
    let counts_for = |account: &str| req.account_id.as_deref().is_none_or(|a| a == account);
    if after.iter().any(|t| {
        t.kind == InvTxnType::Split
            && t.security == key
            && t.date == day
            && (t.account_id.is_empty() || counts_for(&t.account_id))
    }) {
        return Err(ApiError::invalid(
            "date",
            format!("A split of {label} on this day is already recorded"),
        ));
    }
    let before: Vec<InvTxn> = after.iter().filter(|t| t.date < day).cloned().collect();
    let held: Decimal = emp_finance::portfolio::lots::rebuild(&before, &data.rebuild_options())
        .lots
        .iter()
        .filter(|l| l.security == key && counts_for(&l.account_id))
        .map(|l| l.qty)
        .sum();
    if held.is_zero() {
        return Err(ApiError::invalid(
            "date",
            format!("You held no {label} before this day"),
        ));
    }
    after.push(InvTxn {
        id: req.id.clone().unwrap_or_else(|| "#new".into()),
        date: day,
        kind: InvTxnType::Split,
        account_id: req.account_id.clone().unwrap_or_default(),
        security: key.clone(),
        qty: None,
        price: None,
        amount: None,
        fees: Decimal::ZERO,
        ratio: Some(ratio),
        acquired: None,
        basis: None,
    });
    check_book(&data, &after, "qty")?;
    let e = Entry {
        account: req.account_id.as_deref(),
        qty: Some(ratio),
        ..blank("split")
    };
    let v = entry_cells(store, inv, &data.currency, &e)?;
    let id = put_entry(store, inv, req.id.as_deref(), v)?;
    refresh_lots(store, &req.instance_id)?;
    Ok(TradeDto {
        id,
        account_id: req.account_id.clone().unwrap_or_default(),
        security_id: Some(security.clone()),
    })
}

/// Keeps the Lots database in step with the transactions.
fn refresh_lots(store: &Store, instance_id: &str) -> ApiResult<()> {
    sync_lots(store, instance_id).map(|_| ())
}

/// `portfolio_trade({ instanceId, id?, date, type, symbol?, name?, assetClass?, accountId?, qty?, price?, amount?,
/// fees? }) → { id, accountId, securityId }`: records (or, with `id`, replaces) a buy, sell, dividend, interest,
/// reinvestment, fee, cash deposit or withdrawal (adding the security, and a "Brokerage" account when there is
/// none) and refreshes the Lots database. Refused when a sale would need shares the account did not hold on its
/// date, or a withdrawal more cash than it had.
#[tauri::command]
pub async fn portfolio_trade(app: AppHandle, req: TradeReq) -> ApiResult<TradeDto> {
    validate::id("instanceId", &req.instance_id)?;
    validate::opt_id("id", req.id.as_deref())?;
    validate::opt_id("accountId", req.account_id.as_deref())?;
    if let Some(s) = &req.symbol {
        validate::bounded("symbol", s, 40)?;
    }
    if let Some(c) = &req.asset_class
        && !ASSET_CLASSES.iter().any(|(k, _)| k == c)
    {
        return Err(ApiError::invalid("assetClass", "unknown asset class"));
    }
    blocking(move || {
        let store = app.state::<AppState>().session()?;
        trade(&store, &req)
    })
    .await
}

/// `portfolio_trade_delete` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TradeDeleteReq {
    instance_id: String,
    id: String,
}

/// `portfolio_trade_delete` (testable body).
pub fn trade_delete(store: &Store, instance_id: &str, id: &str) -> ApiResult<()> {
    let data = PortfolioData::load(store, instance_id)?;
    let (_, dbs) = load_instance(store, instance_id)?;
    let inv = dbs
        .get("investments")
        .ok_or_else(|| ApiError::not_found("investment transactions database"))?;
    if !inv.rows.iter().any(|r| r.id == id) {
        return Err(ApiError::not_found("investment transaction"));
    }
    let after: Vec<InvTxn> = data.txns.iter().filter(|t| t.id != id).cloned().collect();
    check_book(&data, &after, "id")?;
    store.db_rows_delete(&[id.to_owned()])?;
    refresh_lots(store, instance_id)
}

/// `portfolio_trade_delete({ instanceId, id })`: deletes an investment transaction and refreshes the Lots database;
/// refused while a later sale or withdrawal depends on it.
#[tauri::command]
pub async fn portfolio_trade_delete(app: AppHandle, req: TradeDeleteReq) -> ApiResult<()> {
    validate::id("instanceId", &req.instance_id)?;
    validate::id("id", &req.id)?;
    blocking(move || {
        let store = app.state::<AppState>().session()?;
        trade_delete(&store, &req.instance_id, &req.id)
    })
    .await
}

/// `portfolio_account_create` request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AccountCreateReq {
    instance_id: String,
    name: String,
    /// Account type key (`taxable`, `ira`, `roth_ira`, `401k`, `403b`, `hsa`, `529`, `crypto`, `pension`, `other`);
    /// the tax treatment follows from it.
    #[serde(rename = "type")]
    kind: String,
}

/// An `{ id }` result.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdDto {
    id: String,
}

/// `portfolio_account_create({ instanceId, name, type }) → { id }`: adds an investment account (an IRA, a 401(k), a
/// brokerage account…) with the tax treatment of its type.
#[tauri::command]
pub async fn portfolio_account_create(app: AppHandle, req: AccountCreateReq) -> ApiResult<IdDto> {
    validate::id("instanceId", &req.instance_id)?;
    validate::non_empty("name", &req.name, 200)?;
    if !IACCT_TYPES.iter().any(|(k, _)| *k == req.kind) {
        return Err(ApiError::invalid("type", "unknown account type"));
    }
    blocking(move || {
        let store = app.state::<AppState>().session()?;
        let (_, dbs) = load_instance(&store, &req.instance_id)?;
        Ok(IdDto {
            id: create_account(&store, &dbs, req.name.trim(), &req.kind)?,
        })
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(s: &str) -> NaiveDate {
        s.parse().unwrap()
    }

    fn txn(id: &str, date: &str, kind: InvTxnType, qty: &str, price: &str) -> InvTxn {
        InvTxn {
            id: id.into(),
            date: d(date),
            kind,
            account_id: "acct".into(),
            security: "VTI:ARCX".into(),
            qty: Some(qty.parse().unwrap()),
            price: Some(price.parse().unwrap()),
            amount: None,
            fees: Decimal::ZERO,
            ratio: None,
            acquired: None,
            basis: None,
        }
    }

    #[test]
    fn option_names_map_to_types() {
        assert_eq!(inv_type("Transfer in"), Some(InvTxnType::TransferIn));
        assert_eq!(
            inv_type("Return of capital"),
            Some(InvTxnType::ReturnOfCapital)
        );
        assert_eq!(inv_type("Nonsense"), None);
        assert_eq!(treatment(Some("Tax-deferred")), TaxTreatment::Deferred);
        assert_eq!(
            treatment_of_type(Some("Roth IRA")),
            Some(TaxTreatment::Free)
        );
        assert_eq!(
            treatment_of_type(Some("401(k)")),
            Some(TaxTreatment::Deferred)
        );
    }

    #[test]
    fn positions_replay_by_day() {
        let txns = vec![
            txn("1", "2026-01-02", InvTxnType::Buy, "10", "100"),
            txn("2", "2026-01-05", InvTxnType::Sell, "4", "110"),
        ];
        let days = [d("2026-01-01"), d("2026-01-02"), d("2026-01-06")];
        let p = positions_by_day(&txns, &days);
        assert!(p[0].is_empty());
        assert_eq!(p[1]["VTI:ARCX"], Decimal::from(10));
        assert_eq!(p[2]["VTI:ARCX"], Decimal::from(6));
    }

    #[test]
    fn summary_values_lots_at_quotes() {
        let mut data = PortfolioData {
            currency: "USD".into(),
            ..PortfolioData::default()
        };
        data.txns = vec![txn("1", "2025-01-02", InvTxnType::Buy, "10", "100")];
        data.securities.insert(
            "VTI:ARCX".into(),
            SecurityInfo {
                symbol: "VTI:ARCX".into(),
                name: "Total market".into(),
                asset_class: "US equity".into(),
                expense_ratio: None,
            },
        );
        data.targets = vec![Target {
            asset_class: "US equity".into(),
            target: 100.0,
            band_abs: None,
            band_rel: None,
        }];
        let book = data.book();
        let mut prices = HashMap::new();
        prices.insert(
            "VTI:ARCX".to_owned(),
            PriceQuote {
                price: Decimal::from(120),
                prev_close: Some(Decimal::from(118)),
                as_of: d("2026-11-26"),
            },
        );
        let s = summarize(&data, &book, &prices, d("2026-11-26"), 0);
        assert_eq!(s.total_value.amount, "1200");
        assert_eq!(s.unrealized.amount, "200");
        assert_eq!(s.holdings.len(), 1);
        assert!(s.max_drift.abs() < 1e-9);
    }

    #[test]
    fn a_holding_without_a_price_counts_at_cost_in_the_chart() {
        let mut other = txn("2", "2026-01-05", InvTxnType::Buy, "5", "20");
        other.security = "ZZZQ:XNAS".into();
        let mut more = txn("3", "2026-01-07", InvTxnType::Buy, "5", "30");
        more.security = "ZZZQ:XNAS".into();
        let data = PortfolioData {
            currency: "USD".into(),
            txns: vec![
                txn("1", "2026-01-02", InvTxnType::Buy, "10", "100"),
                other,
                more,
            ],
            ..PortfolioData::default()
        };
        let cash = emp_finance::portfolio::cash::replay(&data.txns);
        let days = ["2026-01-02", "2026-01-05", "2026-01-06", "2026-01-07"].map(d);
        let vti = days
            .iter()
            .copied()
            .zip([100.0, 101.0, 102.0, 103.0])
            .collect();
        let mut closes = HashMap::from([("VTI:ARCX".to_owned(), vti)]);
        let values = |closes: &HashMap<String, BTreeMap<NaiveDate, f64>>| {
            values_by_day(&data, &cash, closes, &days)
                .into_iter()
                .map(|(_, v)| v)
                .collect::<Vec<_>>()
        };
        // 5 × 20 from the 5th, 5 × 30 more from the 7th: what was put in, so the chart shows no loss.
        assert_eq!(values(&closes), [1000.0, 1110.0, 1120.0, 1280.0]);
        // From its first close on, the close counts.
        closes.insert(
            "ZZZQ:XNAS".into(),
            BTreeMap::from([(d("2026-01-06"), 22.0)]),
        );
        assert_eq!(values(&closes), [1000.0, 1110.0, 1130.0, 1250.0]);
        assert!(values_by_day(&PortfolioData::default(), &cash, &closes, &[]).is_empty());
    }

    #[test]
    fn a_summary_says_since_when_and_how_old_its_prices_are() {
        let quote = |as_of: i64| Quote {
            symbol: "VTI:ARCX".into(),
            price: 100.0,
            change: 0.0,
            change_pct: 0.0,
            open: None,
            high: None,
            low: None,
            prev_close: None,
            volume: None,
            currency: "USD".into(),
            market_state: emp_integrations::market::MarketState::Closed,
            as_of,
            source: "stooq".into(),
            freshness: emp_integrations::market::Freshness::Eod,
            delayed_min: 0,
        };
        assert_eq!(oldest_quote(&[quote(9), quote(5), quote(7)]), Some(5));
        // A quote without a time says nothing about age.
        assert_eq!(oldest_quote(&[quote(9), quote(0)]), Some(9));
        assert_eq!(oldest_quote(&[]), None);
        let mut data = PortfolioData {
            currency: "USD".into(),
            ..PortfolioData::default()
        };
        let today = d("2026-12-24");
        let s = summarize(&data, &data.book(), &HashMap::new(), today, 5);
        assert_eq!((s.since.as_deref(), s.as_of), (None, 5));
        data.txns = vec![txn("1", "2026-12-20", InvTxnType::Buy, "10", "100")];
        let s = summarize(&data, &data.book(), &HashMap::new(), today, 5);
        assert_eq!(s.since.as_deref(), Some("2026-12-20"));
    }

    #[test]
    fn a_holding_owned_already_takes_no_cash() {
        let (_dir, store) = super::super::finance::test_support::temp_store();
        let inst = empty_portfolio(&store);
        let req = |v: Value| {
            let mut v = v;
            v["instanceId"] = json!(inst);
            trade(&store, &trade_req(v))
        };
        req(json!({ "date": "2024-05-01", "type": "opening", "symbol": "VTI", "qty": "10", "price": "200" }))
            .unwrap();
        let data = PortfolioData::load(&store, &inst).unwrap();
        let book = data.book();
        assert!(book.warnings.is_empty(), "{:?}", book.warnings);
        assert_eq!(book.lots.len(), 1);
        assert_eq!(book.lots[0].basis, Decimal::from(2000));
        assert_eq!(book.lots[0].acquired, d("2024-05-01"));
        let s = summarize(&data, &book, &HashMap::new(), d("2026-12-24"), 0);
        assert_eq!(
            (s.cash.amount.as_str(), s.contributed.amount.as_str()),
            ("0", "2000")
        );
        assert_eq!(s.since.as_deref(), Some("2024-05-01"));
        // It can be sold like any other.
        req(json!({ "date": "2026-06-01", "type": "sell", "symbol": "VTI", "qty": "4", "price": "250" })).unwrap();
        assert!(req(json!({ "date": "2024-05-01", "type": "opening", "symbol": "BND", "qty": "0", "price": "1" })).is_err());
        assert!(
            req(json!({ "date": "2024-05-01", "type": "opening", "symbol": "BND", "qty": "3" }))
                .is_err()
        );
    }

    #[test]
    fn ranges_are_validated() {
        let today = d("2026-11-26");
        assert_eq!(range_start("ytd", today, None).unwrap(), d("2026-01-01"));
        assert_eq!(range_start("1y", today, None).unwrap(), d("2025-11-26"));
        assert_eq!(
            range_start("all", today, Some(d("2020-01-01"))).unwrap(),
            d("2020-01-01")
        );
        assert!(range_start("2w", today, None).is_err());
    }

    #[test]
    fn loads_a_portfolio_instance() {
        let (_dir, store) = super::super::finance::test_support::temp_store();
        let (_, inst) = super::super::finance::test_support::install(&store, "portfolio");
        let data = PortfolioData::load(&store, &inst).unwrap();
        assert!(!data.securities.is_empty(), "securities");
        assert!(!data.txns.is_empty(), "investment transactions");
        let book = data.book();
        assert!(!book.lots.is_empty(), "lots");
        let s = summarize(&data, &book, &HashMap::new(), local_today(&store), 0);
        assert!(!s.holdings.is_empty());
        if let Some(db) = &data.lots_db {
            write_lots(&store, db, &data, &book, local_today(&store)).unwrap();
            assert_eq!(
                super::super::db::all_rows(&store, db.id(), None)
                    .unwrap()
                    .len(),
                book.lots.len()
            );
        }
    }

    fn empty_portfolio(store: &Store) -> String {
        let ws = store.workspace_list().unwrap().remove(0).id;
        let req: emp_store::LifeappInstall = serde_json::from_value(json!({
            "appId": "portfolio", "answers": {}, "mode": "quick", "disabledKeys": [], "workspaceId": ws, "sampleData": false
        }))
        .unwrap();
        store
            .lifeapp_install(&req, &emp_store::NoProgress)
            .unwrap()
            .instance_id
    }

    fn trade_req(v: Value) -> TradeReq {
        serde_json::from_value(v).unwrap()
    }

    #[test]
    fn trades_build_lots_income_and_realised_gains() {
        let (_dir, store) = super::super::finance::test_support::temp_store();
        let inst = empty_portfolio(&store);
        let buy = trade(
            &store,
            &trade_req(json!({ "instanceId": inst, "date": "2026-01-15", "type": "buy", "symbol": "VTI", "name": "Total market", "qty": "10", "price": "200" })),
        )
        .unwrap();
        assert!(buy.security_id.is_some());
        let b = book_view(&PortfolioData::load(&store, &inst).unwrap());
        assert_eq!(b.lots.len(), 1);
        assert_eq!(
            (
                b.lots[0].qty.as_str(),
                b.lots[0].basis.as_str(),
                b.lots[0].cost_per_unit.as_str()
            ),
            ("10", "2000.00", "200")
        );
        assert_eq!(b.securities[0].asset_class, "US equity");
        assert!(b.accounts.iter().any(|a| a.id == buy.account_id));

        trade(&store, &trade_req(json!({ "instanceId": inst, "date": "2026-03-20", "type": "dividend", "symbol": "VTI", "amount": "30", "accountId": buy.account_id }))).unwrap();
        trade(&store, &trade_req(json!({ "instanceId": inst, "date": "2026-06-15", "type": "sell", "symbol": "VTI", "qty": "4", "price": "250", "accountId": buy.account_id }))).unwrap();
        let err = trade(&store, &trade_req(json!({ "instanceId": inst, "date": "2026-07-01", "type": "sell", "symbol": "VTI", "qty": "7", "price": "250", "accountId": buy.account_id }))).unwrap_err();
        assert!(err.message.contains("held 6 VTI"), "{}", err.message);
        assert!(trade(&store, &trade_req(json!({ "instanceId": inst, "date": "2026-07-01", "type": "buy", "symbol": "VTI", "price": "250" }))).is_err(), "a buy needs shares");

        let data = PortfolioData::load(&store, &inst).unwrap();
        let b = book_view(&data);
        assert_eq!(
            (b.lots[0].qty.as_str(), b.lots[0].basis.as_str()),
            ("6", "1200.00")
        );
        assert_eq!(b.income.len(), 1);
        assert_eq!(
            (b.income[0].amount.as_str(), b.income[0].tax_treatment),
            ("30.00", "taxable")
        );
        assert_eq!(b.txns.len(), 3);
        assert_eq!(b.txns[0].kind, "sell", "newest first");
        let book = data.book();
        assert_eq!(book.realized.len(), 1);
        assert_eq!(book.realized[0].gain, Decimal::from(200), "4 × (250 − 200)");
        assert_eq!(
            book.realized[0].term,
            emp_finance::portfolio::lots::Term::Short
        );
        // The Lots database follows the trades.
        let lots_db = data.lots_db.as_ref().unwrap();
        assert_eq!(
            super::super::db::all_rows(&store, lots_db.id(), None)
                .unwrap()
                .len(),
            1
        );
    }

    #[test]
    fn sales_need_the_shares_on_their_date_and_cash_stays_in_the_account() {
        let (_dir, store) = super::super::finance::test_support::temp_store();
        let inst = empty_portfolio(&store);
        let t = |v: Value| trade(&store, &trade_req(v));
        let buy = t(json!({ "instanceId": inst, "date": "2026-02-02", "type": "buy", "symbol": "BND", "qty": "20", "price": "70" })).unwrap();
        let acct = buy.account_id.clone();
        // A sale dated before the buy is refused (the reviewer's probe C: it used to corrupt activity and XIRR).
        let err = t(json!({ "instanceId": inst, "date": "2025-01-02", "type": "sell", "symbol": "BND", "qty": "5", "price": "60", "accountId": acct })).unwrap_err();
        assert!(
            err.message.contains("On 2025-01-02") && err.message.contains("held 0 BND"),
            "{}",
            err.message
        );
        // The day after, a sale is fine.
        t(json!({ "instanceId": inst, "date": "2026-02-03", "type": "sell", "symbol": "BND", "qty": "5", "price": "70", "accountId": acct })).unwrap();
        // Proceeds (5 × 70 = 350) stay as cash; withdrawing more than that is refused, less is fine.
        let data = PortfolioData::load(&store, &inst).unwrap();
        assert_eq!(
            emp_finance::portfolio::cash::replay(&data.txns).total(),
            Decimal::from(350)
        );
        assert!(t(json!({ "instanceId": inst, "date": "2026-03-01", "type": "withdraw", "amount": "400", "accountId": acct })).is_err());
        let w = t(json!({ "instanceId": inst, "date": "2026-03-01", "type": "withdraw", "amount": "300", "accountId": acct })).unwrap();
        assert!(w.security_id.is_none());
        let b = book_view(&PortfolioData::load(&store, &inst).unwrap());
        assert_eq!(
            (b.txns[0].kind.as_str(), b.txns[0].symbol.as_str()),
            ("transfer_out", "")
        );
        // Editing the buy down to 4 shares would leave the 5-share sale uncovered: refused. Deleting it too.
        let edit = t(
            json!({ "instanceId": inst, "id": buy.id, "date": "2026-02-02", "type": "buy", "symbol": "BND", "qty": "4", "price": "70", "accountId": acct }),
        );
        assert!(edit.is_err());
        assert!(trade_delete(&store, &inst, &buy.id).is_err());
        // Editing it to 30 shares works and the lots follow.
        t(json!({ "instanceId": inst, "id": buy.id, "date": "2026-02-02", "type": "buy", "symbol": "BND", "qty": "30", "price": "70", "accountId": acct })).unwrap();
        let data = PortfolioData::load(&store, &inst).unwrap();
        assert_eq!(
            data.book().positions()[&(acct.clone(), "BND:XNAS".to_string())],
            Decimal::from(25)
        );
        // Deleting the withdrawal is fine.
        trade_delete(&store, &inst, &w.id).unwrap();
        assert_eq!(PortfolioData::load(&store, &inst).unwrap().txns.len(), 2);
    }

    #[test]
    fn new_investment_accounts_take_the_treatment_of_their_type() {
        let (_dir, store) = super::super::finance::test_support::temp_store();
        let inst = empty_portfolio(&store);
        let (_, dbs) = load_instance(&store, &inst).unwrap();
        let roth = create_account(&store, &dbs, "Roth IRA", "roth_ira").unwrap();
        let ira = create_account(&store, &dbs, "Rollover IRA", "ira").unwrap();
        let data = PortfolioData::load(&store, &inst).unwrap();
        assert_eq!(data.treatment[&roth], TaxTreatment::Free);
        assert_eq!(data.treatment[&ira], TaxTreatment::Deferred);
        let b = book_view(&data);
        assert!(
            b.accounts
                .iter()
                .any(|a| a.id == roth && a.kind == "roth_ira" && a.tax == "free")
        );
    }

    #[test]
    fn the_summary_counts_account_cash_and_the_ytd_start_uses_the_shares_then_held() {
        // Bought 10 at 100 last year, sold 4 at 150 this year: the value is 6 shares + 600 cash; the Jan 1 value is the
        // 10 shares then held (at cost, 1,000), not the 6 still open.
        let txns = vec![
            txn("1", "2025-06-01", InvTxnType::Buy, "10", "100"),
            txn("2", "2026-03-02", InvTxnType::Sell, "4", "150"),
        ];
        let data = PortfolioData {
            currency: "USD".into(),
            txns,
            ..PortfolioData::default()
        };
        let book = data.book();
        let prices: HashMap<String, PriceQuote> = [(
            "VTI:ARCX".to_string(),
            PriceQuote {
                price: Decimal::from(150),
                prev_close: None,
                as_of: d("2026-06-01"),
            },
        )]
        .into();
        let s = summarize(&data, &book, &prices, d("2026-06-01"), 0);
        assert_eq!(s.total_value.amount, "1500", "6 × 150 + 600 cash");
        assert_eq!(s.cash.amount, "600");
        // YTD: from 1,000 on Jan 1 to 1,500 on Jun 1 with no flows.
        let ytd = s.xirr_ytd.unwrap();
        let expect = 1.5f64.powf(365.0 / 151.0) - 1.0;
        assert!((ytd - expect).abs() < 1e-3, "{ytd} vs {expect}");
    }

    #[test]
    fn xirr_and_twr_match_hand_calculations() {
        // 10 shares at 100 on 2025-01-01; 10 more at 110 on 2025-07-02 (value had risen 10%); 121 a share on
        // 2026-01-01. Each half-period gains 10%, so TWR = 1.1 × 1.1 − 1 = 21%.
        let txns = vec![
            txn("1", "2025-01-01", InvTxnType::Buy, "10", "100"),
            txn("2", "2025-07-02", InvTxnType::Buy, "10", "110"),
        ];
        let flows = emp_finance::portfolio::perf::contributions(&txns);
        assert_eq!(
            flows,
            vec![(d("2025-01-01"), 1000.0), (d("2025-07-02"), 1100.0)]
        );
        let values = vec![
            (d("2025-01-01"), 1000.0),
            (d("2025-07-02"), 2200.0),
            (d("2026-01-01"), 2420.0),
        ];
        let twr = emp_finance::portfolio::perf::twr(&values, &flows);
        assert!(
            (twr.twr.last().unwrap() - 0.21).abs() < 1e-9,
            "{:?}",
            twr.twr
        );
        // XIRR: the rate r with −1000 − 1100/(1+r)^(182/365) + 2420/(1+r)^(365/365) = 0.
        let r = emp_finance::portfolio::perf::portfolio_xirr(&flows, None, 2420.0, d("2026-01-01"))
            .unwrap();
        let npv = -1000.0 - 1100.0 / (1.0 + r).powf(182.0 / 365.0) + 2420.0 / (1.0 + r);
        assert!(npv.abs() < 1e-6, "r = {r}, npv = {npv}");
        assert!((r - 0.2098).abs() < 0.0005, "r = {r}");
        // One buy held a year at +10%: XIRR = TWR = 10%.
        let one = emp_finance::portfolio::perf::portfolio_xirr(
            &[(d("2025-01-01"), 1000.0)],
            None,
            1100.0,
            d("2026-01-01"),
        )
        .unwrap();
        assert!((one - 0.10).abs() < 1e-6, "{one}");
    }

    const BASIS_FIXTURE: &str =
        include_str!("../../../crates/emp-finance/tests/fixtures/parity/portfolio-basis.json");

    fn money2(s: &str) -> String {
        m2(s.trim().parse::<Decimal>().unwrap())
    }

    /// Mock ↔ desktop parity of the cost-basis method (r3-fin-basis): `portfolio-basis.json` runs here through the
    /// app's own install, trade and read paths, and through the browser mock in `src/backend/mock/portfolioBasis.test.ts`;
    /// both must produce exactly its `expect`.
    #[test]
    fn basis_fixture_matches_the_mock() {
        let fx: Value = serde_json::from_str(BASIS_FIXTURE).unwrap();
        let (_dir, store) = super::super::finance::test_support::temp_store();
        let ws = store.workspace_list().unwrap().remove(0).id;
        let mut answers = fx["answers"].clone();
        answers["accounts"] = Value::Array(
            fx["accounts"]
                .as_array()
                .unwrap()
                .iter()
                .map(|a| json!({ "name": a["name"], "broker": "", "currency": "USD", "type": a["type"], "taxTreatment": a["taxTreatment"] }))
                .collect(),
        );
        let req: emp_store::LifeappInstall = serde_json::from_value(json!({
            "appId": "portfolio", "answers": answers, "mode": "quick", "disabledKeys": [], "workspaceId": ws, "sampleData": false
        }))
        .unwrap();
        let inst = store
            .lifeapp_install(&req, &emp_store::NoProgress)
            .unwrap()
            .instance_id;
        let data = PortfolioData::load(&store, &inst).unwrap();
        let id_of: HashMap<String, String> = data
            .accounts
            .iter()
            .map(|a| (a.name.clone(), a.id.clone()))
            .collect();
        let name_of: HashMap<String, String> =
            id_of.iter().map(|(n, i)| (i.clone(), n.clone())).collect();
        // An account's own "Basis method".
        let (_, dbs) = load_instance(&store, &inst).unwrap();
        let accts = dbs.get("inv_accounts").unwrap();
        let basis = accts
            .col("iacct.basis", &["Basis method"])
            .expect("Investment accounts has a Basis method");
        for a in fx["accounts"].as_array().unwrap() {
            let Some(m) = a["basis"].as_str() else {
                continue;
            };
            let mut v = BTreeMap::new();
            v.insert(
                basis.id.clone(),
                Some(CellValue::Select {
                    v: option_for_key(basis, m, BASIS_METHODS),
                }),
            );
            store
                .db_rows_update(vec![emp_store::dbmodel::RowUpdate {
                    id: id_of[a["name"].as_str().unwrap()].clone(),
                    values: v,
                    base_rev: None,
                }])
                .unwrap();
        }
        for t in fx["trades"].as_array().unwrap() {
            trade(
                &store,
                &trade_req(json!({
                    "instanceId": inst, "date": t["date"], "type": t["type"], "symbol": t["symbol"],
                    "qty": t["qty"], "price": t["price"], "accountId": id_of[t["account"].as_str().unwrap()],
                })),
            )
            .unwrap();
        }
        let data = PortfolioData::load(&store, &inst).unwrap();
        let ex = &fx["expect"];
        let tick = |k: &str| k.split(':').next().unwrap_or_default().to_owned();

        let b = book_view(&data);
        assert_eq!(b.basis_default, ex["basisDefault"].as_str().unwrap());
        let methods: BTreeMap<String, String> = b
            .basis_methods
            .iter()
            .map(|(id, m)| (name_of[id].clone(), (*m).to_owned()))
            .collect();
        let want: BTreeMap<String, String> =
            serde_json::from_value(ex["basisMethods"].clone()).unwrap();
        assert_eq!(methods, want, "methods");

        let r = realized_report(&data, i32::try_from(fx["year"].as_i64().unwrap()).unwrap());
        assert_eq!(
            (
                money2(r["totals"]["short"].as_str().unwrap()),
                money2(r["totals"]["long"].as_str().unwrap())
            ),
            (
                money2(ex["realized"]["short"].as_str().unwrap()),
                money2(ex["realized"]["long"].as_str().unwrap())
            ),
            "realised totals"
        );
        let got: Vec<Value> = r["lots"]
            .as_array()
            .unwrap()
            .iter()
            .map(|l| {
                json!({
                    "account": name_of[l["accountId"].as_str().unwrap()], "symbol": tick(l["symbol"].as_str().unwrap()),
                    "acquired": l["acquired"], "qty": l["qty"], "basis": money2(l["basis"].as_str().unwrap()),
                    "gain": money2(l["gain"].as_str().unwrap()), "term": l["term"],
                })
            })
            .collect();
        assert_eq!(Value::Array(got), ex["realizedLots"], "realised lots");

        let book = data.book();
        let sum = summarize(&data, &book, &HashMap::new(), d("2026-11-26"), 0);
        let cost: BTreeMap<String, String> = sum
            .holdings
            .iter()
            .map(|h| (tick(&h.symbol), money2(&h.cost_basis.amount)))
            .collect();
        let want: BTreeMap<String, String> =
            serde_json::from_value(ex["costBasis"].clone()).unwrap();
        assert_eq!(cost, want, "cost basis");

        let mut lots: Vec<Value> = b
            .lots
            .iter()
            .map(|l| {
                json!({ "account": name_of[&l.account_id], "symbol": tick(&l.symbol), "acquired": l.acquired, "qty": l.qty, "basis": l.basis })
            })
            .collect();
        lots.sort_by_key(|l| {
            (
                l["account"].as_str().unwrap_or_default().to_owned(),
                l["acquired"].as_str().unwrap_or_default().to_owned(),
            )
        });
        assert_eq!(Value::Array(lots), ex["lots"], "open lots");
    }

    /// The setup's method follows a tune-up (the cached Portfolio is rebuilt though no database changed), and an
    /// account's own method keeps winning.
    #[test]
    fn a_tuneup_changes_the_default_method() {
        let (_dir, store) = super::super::finance::test_support::temp_store();
        let ws = store.workspace_list().unwrap().remove(0).id;
        let req: emp_store::LifeappInstall = serde_json::from_value(json!({
            "appId": "portfolio", "answers": { "basis": "fifo" }, "mode": "guided", "disabledKeys": [], "workspaceId": ws, "sampleData": false
        }))
        .unwrap();
        let inst = store
            .lifeapp_install(&req, &emp_store::NoProgress)
            .unwrap()
            .instance_id;
        let acct = PortfolioData::load(&store, &inst).unwrap().accounts[0]
            .id
            .clone();
        for (date, kind, qty, price) in [
            ("2026-01-05", "buy", "10", "100"),
            ("2026-02-05", "buy", "10", "200"),
            ("2026-03-05", "sell", "5", "300"),
        ] {
            trade(&store, &trade_req(json!({ "instanceId": inst, "date": date, "type": kind, "symbol": "VTI", "qty": qty, "price": price, "accountId": acct }))).unwrap();
        }
        let gain = |store: &Store| {
            let data = PortfolioData::load(store, &inst).unwrap();
            data.book().realized.iter().map(|r| r.gain).sum::<Decimal>()
        };
        assert_eq!(gain(&store), Decimal::from(1000));
        let mut answers = store.lifeapp_raw_answers(&inst).unwrap();
        answers.insert("basis".into(), json!("average"));
        store
            .lifeapp_tuneup_apply(&inst, &answers, &[], &emp_store::NoProgress)
            .unwrap();
        assert_eq!(default_method(&store, &inst), CostMethod::AverageCost);
        assert_eq!(gain(&store), Decimal::from(750));
        // The tax estimate's capital gains come from the same rebuild.
        let data = PortfolioData::load(&store, &inst).unwrap();
        assert_eq!(
            data.book().realized_totals(2026).0,
            Decimal::from(750),
            "short-term gains for Taxes"
        );
    }

    /// A tune-up review names the Lots database when a new setup method changes them (r3-fin-basis review#2: it read
    /// "No changes yet"), and not when the method stays or every account with transactions has its own.
    #[test]
    fn a_tuneup_review_names_the_lots_a_new_method_changes() {
        let (_dir, store) = super::super::finance::test_support::temp_store();
        let ws = store.workspace_list().unwrap().remove(0).id;
        let req: emp_store::LifeappInstall = serde_json::from_value(json!({
            "appId": "portfolio", "answers": { "basis": "fifo" }, "mode": "guided", "disabledKeys": [], "workspaceId": ws, "sampleData": false
        }))
        .unwrap();
        let inst = store
            .lifeapp_install(&req, &emp_store::NoProgress)
            .unwrap()
            .instance_id;
        let lots_lines = |answers: &serde_json::Map<String, Value>| {
            let mut d = store.lifeapp_tuneup_preview(&inst, answers).unwrap();
            assert!(
                d.update.iter().all(|u| u.key != "lots"),
                "no record the app makes changes"
            );
            tuneup_lots(&store, &inst, answers, &mut d);
            let keep = d.keep.iter().any(|k| k == "lots");
            let lines: Vec<(String, Vec<String>, bool)> = d
                .update
                .into_iter()
                .filter(|u| u.key == "lots")
                .map(|u| (u.key, u.fields, u.conflict))
                .collect();
            (lines, keep)
        };
        let same = store.lifeapp_raw_answers(&inst).unwrap();
        let mut avg = same.clone();
        avg.insert("basis".into(), json!("average"));
        // No transactions yet: nothing to work out again.
        assert!(lots_lines(&avg).0.is_empty());
        let acct = PortfolioData::load(&store, &inst).unwrap().accounts[0]
            .id
            .clone();
        trade(&store, &trade_req(json!({ "instanceId": inst, "date": "2026-01-05", "type": "buy", "symbol": "VTI", "qty": "10", "price": "100", "accountId": acct }))).unwrap();
        assert_eq!(lots_lines(&same), (vec![], true));
        assert_eq!(
            lots_lines(&avg),
            (
                vec![("lots".to_owned(), vec!["basis".to_owned()], false)],
                false
            ),
            "Update Lots"
        );
        // The account's own method wins over the setup's: the Lots stay as they are.
        let (_, dbs) = load_instance(&store, &inst).unwrap();
        let basis = dbs
            .get("inv_accounts")
            .unwrap()
            .col("iacct.basis", &["Basis method"])
            .unwrap();
        let mut v = BTreeMap::new();
        v.insert(
            basis.id.clone(),
            Some(CellValue::Select {
                v: option_for_key(basis, "fifo", BASIS_METHODS),
            }),
        );
        store
            .db_rows_update(vec![emp_store::dbmodel::RowUpdate {
                id: acct,
                values: v,
                base_rev: None,
            }])
            .unwrap();
        assert!(lots_lines(&avg).0.is_empty());
    }

    /// The Lots database follows the cost-basis method (r3-fin-basis review): an account's own "Basis method" edited
    /// in its table, and a tune-up that changes the setup's method, reach it through app upkeep ([`follow_lots`]),
    /// and nothing is rewritten while it already matches.
    #[test]
    fn the_lots_database_follows_the_method() {
        let (_dir, store) = super::super::finance::test_support::temp_store();
        let ws = store.workspace_list().unwrap().remove(0).id;
        let req: emp_store::LifeappInstall = serde_json::from_value(json!({
            "appId": "portfolio", "mode": "quick", "disabledKeys": [], "workspaceId": ws, "sampleData": false,
            "answers": { "basis": "average", "accounts": [
                { "name": "Brokerage", "broker": "", "currency": "USD", "type": "taxable", "taxTreatment": "taxable" },
                { "name": "Roth IRA", "broker": "", "currency": "USD", "type": "roth_ira", "taxTreatment": "free" }
            ] }
        }))
        .unwrap();
        let inst = store
            .lifeapp_install(&req, &emp_store::NoProgress)
            .unwrap()
            .instance_id;
        let data = PortfolioData::load(&store, &inst).unwrap();
        let id_of: HashMap<String, String> = data
            .accounts
            .iter()
            .map(|a| (a.name.clone(), a.id.clone()))
            .collect();
        for (acct, date, kind, sym, qty, price) in [
            ("Brokerage", "2026-01-05", "buy", "VTI", "10", "100"),
            ("Brokerage", "2026-02-05", "buy", "VTI", "10", "200"),
            ("Brokerage", "2026-03-05", "sell", "VTI", "5", "300"),
            ("Roth IRA", "2025-01-10", "buy", "BND", "10", "70"),
            ("Roth IRA", "2025-06-10", "buy", "BND", "10", "80"),
        ] {
            trade(&store, &trade_req(json!({ "instanceId": inst, "date": date, "type": kind, "symbol": sym, "qty": qty, "price": price, "accountId": id_of[acct] }))).unwrap();
        }
        // (account name, acquired, basis) of every Lots row, sorted.
        let lots_db = |store: &Store| {
            let data = PortfolioData::load(store, &inst).unwrap();
            let db = data.lots_db.as_ref().unwrap();
            let cols = LotCols::of(db);
            let name_of: HashMap<&str, &str> = data
                .accounts
                .iter()
                .map(|a| (a.id.as_str(), a.name.as_str()))
                .collect();
            let mut out: Vec<(String, String, String)> =
                super::super::db::all_rows(store, db.id(), None)
                    .unwrap()
                    .iter()
                    .map(|r| {
                        let l = read_lot_row(&cols, r);
                        let basis = super::super::finance::amount(
                            cols.basis.as_ref().and_then(|p| r.values.get(p)),
                        )
                        .unwrap_or_default();
                        (
                            name_of[l.account.as_deref().unwrap_or_default()].to_owned(),
                            l.acquired.map(|d| d.to_string()).unwrap_or_default(),
                            m2(basis),
                        )
                    })
                    .collect();
            out.sort();
            out
        };
        let row = |a: &str, d: &str, b: &str| (a.to_owned(), d.to_owned(), b.to_owned());
        assert_eq!(
            lots_db(&store),
            vec![
                row("Brokerage", "2026-01-05", "750.00"),
                row("Brokerage", "2026-02-05", "1500.00"),
                row("Roth IRA", "2025-01-10", "750.00"),
                row("Roth IRA", "2025-06-10", "750.00"),
            ],
            "average cost after the trades"
        );
        // What app upkeep hands over after writes to these databases.
        let upkeep = |store: &Store, keys: &[&str]| {
            let data = PortfolioData::load(store, &inst).unwrap();
            let changes: BTreeMap<String, Option<std::collections::BTreeSet<String>>> = keys
                .iter()
                .map(|k| (data.db_ids[*k].clone(), None))
                .collect();
            let list: Vec<(String, Option<Vec<String>>)> =
                changes.keys().map(|d| (d.clone(), None)).collect();
            let touched = store.lifeapp_react(&list).unwrap();
            assert!(
                touched
                    .iter()
                    .any(|(i, app)| i == &inst && app == "portfolio")
            );
            follow_lots(store, &touched, &changes);
        };
        let row_ids = |store: &Store| {
            let data = PortfolioData::load(store, &inst).unwrap();
            let mut ids: Vec<String> = data
                .lots_db
                .as_ref()
                .unwrap()
                .rows
                .iter()
                .map(|r| r.id.clone())
                .collect();
            ids.sort();
            ids
        };
        // Nothing to do: the rows already match (no rewrite, the same row ids).
        let before = row_ids(&store);
        upkeep(&store, &["inv_accounts", "investments"]);
        assert_eq!(row_ids(&store), before, "no rewrite while the rows match");
        assert!(!sync_lots(&store, &inst).unwrap());

        // Brokerage's own "Basis method" → FIFO, set in the Investment accounts table.
        let (_, dbs) = load_instance(&store, &inst).unwrap();
        let accts = dbs.get("inv_accounts").unwrap();
        let basis = accts.col("iacct.basis", &["Basis method"]).unwrap();
        let mut v = BTreeMap::new();
        v.insert(
            basis.id.clone(),
            Some(CellValue::Select {
                v: option_for_key(basis, "fifo", BASIS_METHODS),
            }),
        );
        store
            .db_rows_update(vec![emp_store::dbmodel::RowUpdate {
                id: id_of["Brokerage"].clone(),
                values: v,
                base_rev: None,
            }])
            .unwrap();
        // A write to the Lots database alone (its own rewrite) is not an input.
        upkeep(&store, &["lots"]);
        assert_eq!(lots_db(&store)[0], row("Brokerage", "2026-01-05", "750.00"));
        upkeep(&store, &["inv_accounts"]);
        assert_eq!(
            lots_db(&store),
            vec![
                row("Brokerage", "2026-01-05", "500.00"),
                row("Brokerage", "2026-02-05", "2000.00"),
                row("Roth IRA", "2025-01-10", "750.00"),
                row("Roth IRA", "2025-06-10", "750.00"),
            ],
            "Brokerage by FIFO, the Roth IRA still by the setup's average cost"
        );

        // A tune-up to FIFO: the Roth IRA (no method of its own) follows. A tune-up reports every database as changed.
        let mut answers = store.lifeapp_raw_answers(&inst).unwrap();
        answers.insert("basis".into(), json!("fifo"));
        store
            .lifeapp_tuneup_apply(&inst, &answers, &[], &emp_store::NoProgress)
            .unwrap();
        let keys: Vec<String> = PortfolioData::load(&store, &inst)
            .unwrap()
            .db_ids
            .keys()
            .cloned()
            .collect();
        let all: Vec<&str> = keys.iter().map(String::as_str).collect();
        upkeep(&store, &all);
        assert_eq!(
            lots_db(&store),
            vec![
                row("Brokerage", "2026-01-05", "500.00"),
                row("Brokerage", "2026-02-05", "2000.00"),
                row("Roth IRA", "2025-01-10", "700.00"),
                row("Roth IRA", "2025-06-10", "800.00"),
            ],
            "every account by FIFO after the tune-up"
        );
        let before = row_ids(&store);
        upkeep(&store, &all);
        assert_eq!(
            row_ids(&store),
            before,
            "a second pass leaves the rows alone"
        );
    }

    /// r5-fin-lotsterm: a lot's Term turns "Long" on the day it has been held more than a year, with no write to
    /// anything the lots are made from: the daily upkeep sets it in place, on the same rows.
    #[test]
    fn lot_terms_turn_long_on_the_day() {
        use std::sync::atomic::{AtomicI64, Ordering};
        struct Manual(Arc<AtomicI64>);
        impl emp_store::Clock for Manual {
            fn now_ms(&self) -> i64 {
                self.0.load(Ordering::SeqCst)
            }
        }
        // Local noon of `d`, the day `local_today` reads.
        let noon = |d: &str| {
            NaiveDate::parse_from_str(d, "%Y-%m-%d")
                .unwrap()
                .and_hms_opt(12, 0, 0)
                .unwrap()
                .and_local_timezone(chrono::Local)
                .unwrap()
                .timestamp_millis()
        };
        let now = Arc::new(AtomicI64::new(noon("2026-12-07")));
        let dir = tempfile::tempdir().unwrap();
        let mut opts = emp_store::StoreOptions::new(dir.path().join("device.key"));
        opts.background_indexing = false;
        opts.clock = Arc::new(Manual(now.clone()));
        let store = emp_store::Store::create(
            dir.path(),
            emp_store::CreateOptions {
                password: None,
                kdf: emp_crypto::KdfParams::INSECURE_TEST,
                auto_lock: emp_store::model::AutoLock::default(),
                workspace_name: Some("Terms".into()),
            },
            opts,
        )
        .unwrap()
        .store;
        let inst = empty_portfolio(&store);
        trade(&store, &trade_req(json!({ "instanceId": inst, "date": "2025-12-07", "type": "buy", "symbol": "VTI", "name": "Total market", "qty": "10", "price": "200" }))).unwrap();
        trade(&store, &trade_req(json!({ "instanceId": inst, "date": "2026-06-01", "type": "buy", "symbol": "VTI", "qty": "5", "price": "220" }))).unwrap();
        // (row id, acquired, term) of every Lots row, sorted by date.
        let terms = |store: &Store| {
            let data = PortfolioData::load(store, &inst).unwrap();
            let db = data.lots_db.as_ref().unwrap();
            let cols = LotCols::of(db);
            let mut out: Vec<(String, String, String)> =
                super::super::db::all_rows(store, db.id(), None)
                    .unwrap()
                    .iter()
                    .map(|r| {
                        let l = read_lot_row(&cols, r);
                        let acq = l.acquired.map(|d| d.to_string()).unwrap_or_default();
                        (acq, l.term, r.id.clone())
                    })
                    .collect();
            out.sort();
            out
        };
        let before = terms(&store);
        assert_eq!(
            before
                .iter()
                .map(|(a, t, _)| (a.as_str(), t.as_str()))
                .collect::<Vec<_>>(),
            vec![("2025-12-07", "Short"), ("2026-06-01", "Short")],
            "held exactly a year: still short-term"
        );
        assert_eq!(refresh_lot_terms(&store), 0, "nothing to change today");

        now.store(noon("2026-12-08"), Ordering::SeqCst);
        assert_eq!(terms(&store), before, "no write has happened yet");
        assert_eq!(refresh_lot_terms(&store), 1, "the day's upkeep");
        let after = terms(&store);
        assert_eq!(
            after
                .iter()
                .map(|(a, t, _)| (a.as_str(), t.as_str()))
                .collect::<Vec<_>>(),
            vec![("2025-12-07", "Long"), ("2026-06-01", "Short")],
            "a year and a day: long-term"
        );
        assert_eq!(
            after.iter().map(|(_, _, id)| id).collect::<Vec<_>>(),
            before.iter().map(|(_, _, id)| id).collect::<Vec<_>>(),
            "the same rows, changed in place"
        );
        assert!(
            !sync_lots(&store, &inst).unwrap(),
            "the refreshed rows are what the lots make them"
        );
        assert_eq!(refresh_lot_terms(&store), 0, "a second pass writes nothing");
    }
}
