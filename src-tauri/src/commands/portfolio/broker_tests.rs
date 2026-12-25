//! Broker files, splits and prices set by hand on a real store; every figure is worked out by hand in the comments.

use super::*;
use emp_finance::portfolio::lots::Term;

fn d(s: &str) -> NaiveDate {
    s.parse().unwrap()
}

fn store() -> (tempfile::TempDir, Store, String) {
    let (dir, store) = super::super::super::finance::test_support::temp_store();
    let ws = store.workspace_list().unwrap().remove(0).id;
    let req: emp_store::LifeappInstall = serde_json::from_value(json!({
        "appId": "portfolio", "answers": {}, "mode": "quick", "disabledKeys": [], "workspaceId": ws, "sampleData": false
    }))
    .unwrap();
    let inst = store
        .lifeapp_install(&req, &emp_store::NoProgress)
        .unwrap()
        .instance_id;
    (dir, store, inst)
}

fn add(store: &Store, inst: &str, mut v: Value) -> ApiResult<TradeDto> {
    v["instanceId"] = json!(inst);
    trade(store, &serde_json::from_value(v).unwrap())
}

fn dec(s: &str) -> Decimal {
    s.parse().unwrap()
}

/// Holdings as `(ticker, shares, value, cost)`.
fn holdings(
    store: &Store,
    inst: &str,
    prices: &[(&str, &str)],
) -> Vec<(String, String, String, String)> {
    let data = PortfolioData::load(store, inst).unwrap();
    let today = local_today(store);
    let prices = prices
        .iter()
        .map(|(k, p)| {
            (
                symbol_key(k).unwrap(),
                PriceQuote {
                    price: dec(p),
                    prev_close: None,
                    as_of: today,
                },
            )
        })
        .collect();
    let s = summarize(&data, &data.book(), &prices, today, 0);
    s.holdings
        .iter()
        .map(|h| {
            (
                h.symbol.split(':').next().unwrap().to_owned(),
                h.qty.clone(),
                h.value.amount.clone(),
                h.cost_basis.amount.clone(),
            )
        })
        .collect()
}

fn row(a: &str, b: &str, c: &str, e: &str) -> (String, String, String, String) {
    (a.into(), b.into(), c.into(), e.into())
}

/// 10 shares at 1,200 cost 12,000. Split 10 for 1: 100 shares, still 12,000. At 120 they are worth 12,000: no loss.
/// Sell 50 at 130 (6,500): they cost 6,000, so 500 gained, on shares bought in January 2025.
#[test]
fn a_split_changes_the_shares_and_nothing_else() {
    let (_dir, store, inst) = store();
    let buy = json!({ "date": "2025-01-10", "type": "buy", "symbol": "NVDA", "qty": "10", "price": "1200" });
    let acct = add(&store, &inst, buy).unwrap().account_id;
    let cash = |store: &Store| {
        emp_finance::portfolio::cash::replay(&PortfolioData::load(store, &inst).unwrap().txns)
            .total()
    };
    let before = cash(&store);
    let split = json!({ "date": "2026-06-10", "type": "split", "symbol": "NVDA", "qty": "10", "oldShares": "1" });
    let made = add(&store, &inst, split.clone()).unwrap();
    assert_eq!(made.account_id, "");
    assert_eq!(cash(&store), before, "no cash moves");
    assert_eq!(
        holdings(&store, &inst, &[("NVDA", "120")]),
        [row("NVDA", "100", "12000", "12000")]
    );
    // The value before the split is today's shares at the adjusted close: 100 × 118, not 10 × 118.
    let data = PortfolioData::load(&store, &inst).unwrap();
    let pos = positions_by_day(&data.txns, &[d("2025-06-01"), d("2026-07-01")]);
    assert_eq!(pos[0]["NVDA:XNAS"], dec("100"));
    assert_eq!(pos[1]["NVDA:XNAS"], dec("100"));
    // The same split twice, a day in the future, and a security never held are refused with a reason.
    assert!(
        add(&store, &inst, split)
            .unwrap_err()
            .message
            .contains("already recorded")
    );
    let mut later = json!({ "date": "2999-01-01", "type": "split", "symbol": "NVDA", "qty": "2" });
    assert!(add(&store, &inst, later.clone()).is_err());
    later["date"] = json!("2024-01-01");
    assert!(
        add(&store, &inst, later)
            .unwrap_err()
            .message
            .contains("held no NVDA")
    );
    add(&store, &inst, json!({ "date": "2026-07-01", "type": "sell", "symbol": "NVDA", "qty": "50", "price": "130", "accountId": acct })).unwrap();
    let book = PortfolioData::load(&store, &inst).unwrap().book();
    let sold = &book.realized[0];
    assert_eq!(
        (sold.basis, sold.proceeds, sold.gain),
        (dec("6000"), dec("6500"), dec("500"))
    );
    assert_eq!((sold.acquired, sold.term), (d("2025-01-10"), Term::Long));
    // The sale needs the split: taking it away is refused, and changing it to 2 for 1 too.
    assert!(trade_delete(&store, &inst, &made.id).is_err());
    let two = json!({ "id": made.id, "date": "2026-06-10", "type": "split", "symbol": "NVDA", "qty": "2" });
    assert!(add(&store, &inst, two).is_err());
}

/// 30 shares, 1 new for every 3: exactly 10, and all 10 can be sold.
#[test]
fn a_reverse_split_leaves_whole_shares() {
    let (_dir, store, inst) = store();
    add(
        &store,
        &inst,
        json!({ "date": "2026-01-10", "type": "buy", "symbol": "XYZ", "qty": "30", "price": "2" }),
    )
    .unwrap();
    add(&store, &inst, json!({ "date": "2026-02-10", "type": "split", "symbol": "XYZ", "qty": "1", "oldShares": "3" })).unwrap();
    assert_eq!(
        holdings(&store, &inst, &[("XYZ", "7")]),
        [row("XYZ", "10", "70", "60")]
    );
    add(
        &store,
        &inst,
        json!({ "date": "2026-03-10", "type": "sell", "symbol": "XYZ", "qty": "10", "price": "7" }),
    )
    .unwrap();
    assert!(holdings(&store, &inst, &[]).is_empty());
}

/// A plan fund: 100 shares at 40 cost 4,000. Price set to 45 on March 31: worth 4,500. A market price wins over it.
#[test]
fn a_price_set_by_hand_values_a_fund_without_one() {
    let (_dir, store, inst) = store();
    let own = json!({ "date": "2026-01-02", "type": "opening", "symbol": "PLAN500", "name": "Plan 500 fund", "qty": "100", "price": "40" });
    add(&store, &inst, own).unwrap();
    assert_eq!(
        holdings(&store, &inst, &[]),
        [row("PLAN500", "100", "4000", "4000")]
    );
    let set = |day: &str, price: &str| {
        add(
            &store,
            &inst,
            json!({ "date": day, "type": "price", "symbol": "PLAN500", "price": price }),
        )
    };
    set("2026-02-27", "42").unwrap();
    let first = set("2026-03-31", "44").unwrap();
    // The same day again corrects it.
    assert_eq!(set("2026-03-31", "45").unwrap().id, first.id);
    assert!(set("2026-03-31", "0").is_err());
    assert_eq!(
        holdings(&store, &inst, &[]),
        [row("PLAN500", "100", "4500", "4000")]
    );
    assert_eq!(
        holdings(&store, &inst, &[("PLAN500", "50")]),
        [row("PLAN500", "100", "5000", "4000")]
    );
    let data = PortfolioData::load(&store, &inst).unwrap();
    let today = local_today(&store);
    let s = summarize(&data, &data.book(), &HashMap::new(), today, 0);
    assert_eq!(s.holdings[0].own_price_on.as_deref(), Some("2026-03-31"));
    assert_eq!(s.holdings[0].gain.amount, "500");
    // The chart: at cost until the first price, then 4,200, then 4,500.
    let mut closes = HashMap::new();
    let days = chart_days(&data, &mut closes, d("2026-01-02"), today);
    assert_eq!(
        days,
        [d("2026-01-02"), d("2026-02-27"), d("2026-03-31"), today]
    );
    let cash = emp_finance::portfolio::cash::replay(&data.txns);
    let values = values_by_day(&data, &cash, &closes, &days);
    let worth: Vec<f64> = values.iter().map(|v| v.1).collect();
    assert_eq!(worth, [4000.0, 4200.0, 4500.0, 4500.0]);
    // 500 on 4,000 is 12.5%, on the chart as on the overview.
    let twr = emp_finance::portfolio::perf::twr(&values, &cash.daily_flows());
    assert!(
        (twr.twr.last().unwrap() - 0.125).abs() < 1e-9,
        "{:?}",
        twr.twr
    );
    // Split 3 for 1 later: 300 shares, and the price set before it is a third.
    add(
        &store,
        &inst,
        json!({ "date": "2026-04-15", "type": "split", "symbol": "PLAN500", "qty": "3" }),
    )
    .unwrap();
    assert_eq!(
        holdings(&store, &inst, &[]),
        [row("PLAN500", "300", "4500", "4000")]
    );
    // The list of entries has the prices too; one can be deleted like any other.
    let view = book_view(&PortfolioData::load(&store, &inst).unwrap());
    assert_eq!(view.txns.iter().filter(|t| t.kind == "price").count(), 2);
    trade_delete(&store, &inst, &first.id).unwrap();
    // 42 a share before the split is 14 after it: 300 × 14 = 4,200.
    assert_eq!(
        holdings(&store, &inst, &[]),
        [row("PLAN500", "300", "4200", "4000")]
    );
}

const SCHWAB: &str = "\"Date\",\"Action\",\"Symbol\",\"Description\",\"Quantity\",\"Price\",\"Fees & Comm\",\"Amount\"\n\
    \"08/08/2025\",\"Sell\",\"NVDA\",\"NVIDIA CORP\",\"40\",\"$130.00\",\"$0.20\",\"$5,199.80\"\n\
    \"06/20/2025\",\"Reinvest Shares\",\"SCHD\",\"SCHWAB US DIVIDEND EQUITY ETF\",\"0.5\",\"$80.00\",\"\",\"-$40.00\"\n\
    \"06/20/2025\",\"Reinvest Dividend\",\"SCHD\",\"SCHWAB US DIVIDEND EQUITY ETF\",\"\",\"\",\"\",\"$40.00\"\n\
    \"06/10/2025\",\"Stock Split\",\"NVDA\",\"NVIDIA CORP\",\"90\",\"\",\"\",\"\"\n\
    \"03/03/2025\",\"Buy\",\"SCHD\",\"SCHWAB US DIVIDEND EQUITY ETF\",\"100\",\"$78.00\",\"\",\"-$7,800.00\"\n\
    \"02/03/2025\",\"Sell\",\"AAPL\",\"APPLE INC\",\"5\",\"$200.00\",\"\",\"$1,000.00\"\n\
    \"01/10/2025\",\"Buy\",\"NVDA\",\"NVIDIA CORP\",\"10\",\"$1,200.00\",\"$4.95\",\"-$12,004.95\"\n\
    \"01/02/2025\",\"MoneyLink Transfer\",\"\",\"Tfr BANK\",\"\",\"\",\"\",\"$20,000.00\"\n";

fn commit_req(v: Value) -> ImportCommitReq {
    serde_json::from_value(v).unwrap()
}

/// By hand: 20,000.00 in; 12,004.95 and 7,800.00 out leaves 195.05; the dividend of 40 buys half a share; the sale
/// brings 5,199.80: 5,394.85 in cash. NVDA: 10 become 100, 40 are sold, 60 are left and cost 12,004.95 × 0.6 = 7,202.97;
/// the sale gained 5,199.80 − 4,801.98 = 397.82. SCHD: 100.5 shares cost 7,840.
#[test]
fn a_broker_file_is_checked_added_once_and_undone_at_once() {
    let (_dir, store, inst) = store();
    let id = read_file(&store, &inst, "schwab.csv", SCHWAB.as_bytes()).unwrap();
    let p = preview(&store, &id, &[]).unwrap();
    assert_eq!(p.broker, Broker::Schwab);
    assert_eq!((p.new_count, p.duplicates, p.problems), (7, 0, 1));
    let apple = p
        .rows
        .iter()
        .find(|r| r.symbol.as_deref() == Some("AAPL"))
        .unwrap();
    assert_eq!(apple.status, "problem");
    assert!(apple.note.as_deref().unwrap().contains("More shares"));
    let split = p
        .rows
        .iter()
        .find(|r| r.kind == Some(BrokerKind::Split))
        .unwrap();
    assert_eq!(split.qty.as_deref(), Some("10"));
    // Nothing is written by looking.
    assert!(PortfolioData::load(&store, &inst).unwrap().txns.is_empty());

    let made = commit(&store, &commit_req(json!({ "importId": id, "accounts": [{ "name": "", "newName": "My Schwab" }], "classes": { "SCHD": "us_equity" } }))).unwrap();
    assert_eq!(
        (
            made.ids.len(),
            made.security_ids.len(),
            made.account_ids.len()
        ),
        (7, 2, 1)
    );
    let data = PortfolioData::load(&store, &inst).unwrap();
    assert_eq!(
        data.accounts
            .iter()
            .find(|a| a.id == made.account_ids[0])
            .unwrap()
            .name,
        "My Schwab"
    );
    let cash = emp_finance::portfolio::cash::replay(&data.txns);
    assert_eq!(cash.total(), dec("5394.85"));
    let book = data.book();
    assert_eq!(book.realized[0].gain, dec("397.82"));
    // 100.5 × 81 = 8,140.50 and 60 × 130 = 7,800.
    assert_eq!(
        holdings(&store, &inst, &[("NVDA", "130"), ("SCHD", "81")]),
        [
            row("SCHD", "100.5", "8140.5", "7840"),
            row("NVDA", "60", "7800", "7202.97")
        ]
    );
    assert_eq!(
        book.income.iter().map(|i| i.amount).sum::<Decimal>(),
        dec("40")
    );

    // The same file again: everything is there already.
    let again = read_file(&store, &inst, "schwab.csv", SCHWAB.as_bytes()).unwrap();
    let choice: Vec<AccountChoice> =
        serde_json::from_value(json!([{ "name": "", "accountId": made.account_ids[0] }])).unwrap();
    let p = preview(&store, &again, &choice).unwrap();
    assert_eq!((p.new_count, p.duplicates, p.problems), (0, 7, 1));
    assert!(commit(&store, &commit_req(json!({ "importId": again, "accounts": [{ "name": "", "accountId": made.account_ids[0] }] }))).is_err());

    // One undo takes back the entries, the two securities and the account.
    undo(
        &store,
        &inst,
        &serde_json::from_value(json!({ "instanceId": inst, "ids": made.ids, "securityIds": made.security_ids, "accountIds": made.account_ids })).unwrap(),
    )
    .unwrap();
    let data = PortfolioData::load(&store, &inst).unwrap();
    assert!(data.txns.is_empty() && data.securities.is_empty());
    assert!(!data.accounts.iter().any(|a| a.name == "My Schwab"));
}

/// Two accounts in one file, one of them known by its last four digits, and a buy left out by hand.
#[test]
fn accounts_of_a_file_are_matched_and_rows_can_be_left_out() {
    let (_dir, store, inst) = store();
    let (_, dbs) = load_instance(&store, &inst).unwrap();
    let ira = create_account(&store, &dbs, "Roth 6789", "roth_ira").unwrap();
    let text = "Run Date,Account,Action,Symbol,Description,Quantity,Price ($),Amount ($)\n\
        03/01/2026,Individual X12,YOU BOUGHT VANGUARD (VTI),VTI,VANGUARD TOTAL,2,300,-600\n\
        02/01/2026,Roth IRA 123456789,YOU BOUGHT VANGUARD (BND),BND,VANGUARD BOND,10,72,-720\n\
        02/01/2026,Roth IRA 123456789,YOU BOUGHT VANGUARD (BND),BND,VANGUARD BOND,10,72,-720\n";
    let id = read_file(&store, &inst, "f.csv", text.as_bytes()).unwrap();
    let p = preview(&store, &id, &[]).unwrap();
    // Two equal rows of one file are two purchases.
    assert_eq!(p.new_count, 3);
    let to = |n: &str| {
        p.accounts
            .iter()
            .find(|a| a.name.starts_with(n))
            .unwrap()
            .account_id
            .clone()
    };
    assert_eq!(to("Roth"), Some(ira.clone()));
    assert_eq!(to("Individual"), None);
    let vti = p
        .rows
        .iter()
        .find(|r| r.symbol.as_deref() == Some("VTI"))
        .unwrap()
        .idx;
    let made = commit(
        &store,
        &commit_req(json!({ "importId": id, "skip": [vti] })),
    )
    .unwrap();
    assert_eq!((made.ids.len(), made.account_ids.len()), (2, 0));
    assert_eq!(
        holdings(&store, &inst, &[]),
        [row("BND", "20", "1440", "1440")]
    );
    assert!(
        commit(&store, &commit_req(json!({ "importId": id }))).is_err(),
        "an import is used once"
    );
}

/// The same fund in Money: net worth counts the price set by hand (100 × 45 = 4,500 instead of the 4,000 it cost), and
/// the day before that price was set still counts the one before it.
#[test]
fn net_worth_follows_a_price_set_by_hand() {
    let (_dir, store, inst) = store();
    let ws = store.workspace_list().unwrap().remove(0).id;
    let req: emp_store::LifeappInstall = serde_json::from_value(json!({
        "appId": "money-hq", "answers": {}, "mode": "quick", "disabledKeys": [], "workspaceId": ws, "sampleData": false
    }))
    .unwrap();
    let money = store
        .lifeapp_install(&req, &emp_store::NoProgress)
        .unwrap()
        .instance_id;
    add(&store, &inst, json!({ "date": "2026-01-02", "type": "opening", "symbol": "PLAN500", "qty": "100", "price": "40" })).unwrap();
    let worth = |on: &str| {
        let today = local_today(&store);
        super::super::super::finance::portfolio_marks_cached(
            &store,
            None,
            &money,
            today,
            Some(d("2026-01-01")),
        )
        .unwrap()
        .unwrap()
        .0
        .value_at(if on == "today" { today } else { d(on) })
    };
    assert_eq!(worth("today"), dec("4000"));
    for (day, price) in [("2026-02-27", "42"), ("2026-03-31", "45")] {
        add(
            &store,
            &inst,
            json!({ "date": day, "type": "price", "symbol": "PLAN500", "price": price }),
        )
        .unwrap();
    }
    assert_eq!(worth("today"), dec("4500"));
    assert_eq!(worth("2026-03-15"), dec("4200"));
    assert_eq!(worth("2026-02-01"), dec("4000"));
}

/// Years of history: more rows than one call to the store may delete. 1,200 buys of 1 share at 10 cost 12,000.
#[test]
fn a_long_history_goes_in_and_out_in_one_step() {
    let (_dir, store, inst) = store();
    let mut text = "Date,Action,Symbol,Quantity,Price,Amount\n".to_owned();
    for i in 0..1_200 {
        let day = d("2020-01-01") + chrono::Duration::days(i);
        text.push_str(&format!("{day},Buy,VTI,1,10,-10\n"));
    }
    let id = read_file(&store, &inst, "long.csv", text.as_bytes()).unwrap();
    let made = commit(&store, &commit_req(json!({ "importId": id }))).unwrap();
    assert_eq!(made.ids.len(), 1_200);
    assert_eq!(
        holdings(&store, &inst, &[]),
        [row("VTI", "1200", "12000", "12000")]
    );
    let back = json!({ "instanceId": inst, "ids": made.ids, "securityIds": made.security_ids, "accountIds": made.account_ids });
    undo(&store, &inst, &serde_json::from_value(back).unwrap()).unwrap();
    assert!(PortfolioData::load(&store, &inst).unwrap().txns.is_empty());
}

/// 100 shares priced at 81, then split 3 for 1 the same day: 300 shares at 27 are still 8,100, not 24,300. A price set
/// after the split is for the new shares.
#[test]
fn a_price_and_a_split_of_one_day_count_in_the_order_recorded() {
    let (_dir, store, inst) = store();
    let own = json!({ "date": "2026-01-02", "type": "opening", "symbol": "PLAN500", "qty": "100", "price": "78" });
    add(&store, &inst, own).unwrap();
    let price =
        |p: &str| json!({ "date": "2026-06-10", "type": "price", "symbol": "PLAN500", "price": p });
    add(&store, &inst, price("81")).unwrap();
    let split = json!({ "date": "2026-06-10", "type": "split", "symbol": "PLAN500", "qty": "3" });
    let split = add(&store, &inst, split).unwrap();
    assert_eq!(
        holdings(&store, &inst, &[]),
        [row("PLAN500", "300", "8100", "7800")]
    );
    trade_delete(&store, &inst, &split.id).unwrap();
    assert_eq!(
        holdings(&store, &inst, &[]),
        [row("PLAN500", "100", "8100", "7800")]
    );
}
