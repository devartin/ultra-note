//! Files as nine banks and apps really write them, through the same path as the import dialog: staged, previewed, written
//! to a real workspace, read back from the ledger.

use super::*;

struct World {
    _dir: tempfile::TempDir,
    store: Store,
    inst: String,
}

fn world(accounts: &[(&str, &str)]) -> (World, Vec<String>) {
    let (dir, store) = super::parity::store_at("2026-12-24");
    let ws = store.workspace_list().unwrap().remove(0).id;
    let req: emp_store::LifeappInstall = serde_json::from_value(json!({
        "appId": "money-hq", "answers": {}, "mode": "quick", "disabledKeys": [], "workspaceId": ws, "sampleData": false
    }))
    .unwrap();
    let inst = store
        .lifeapp_install(&req, &emp_store::NoProgress)
        .unwrap()
        .instance_id;
    let ids = accounts
        .iter()
        .map(|(name, kind)| {
            account_create(
                &store,
                &serde_json::from_value(json!({ "instanceId": inst, "name": name, "type": kind }))
                    .unwrap(),
            )
            .unwrap()
        })
        .collect();
    (
        World {
            _dir: dir,
            store,
            inst,
        },
        ids,
    )
}

fn bank(name: &str) -> Vec<u8> {
    std::fs::read(format!(
        "{}/tests/fixtures/banks/{name}",
        env!("CARGO_MANIFEST_DIR")
    ))
    .unwrap()
}

fn stage(w: &World, name: &str, bytes: Vec<u8>) -> (String, ImportMapping) {
    let opts = ImportOptions {
        confirmed_large: true,
        ..ImportOptions::default()
    };
    let st = emp_finance::import::start(&bytes, Some(name), &opts).unwrap();
    let id = emp_store::model::ids::new_id();
    IMPORTS.lock().insert(
        id.clone(),
        StagedImport {
            instance_id: w.inst.clone(),
            name: name.to_owned(),
            bytes: Arc::new(bytes),
            format: st.format,
            fingerprint: st.header_fingerprint,
            expires: Instant::now() + IMPORT_TTL,
        },
    );
    (id, st.mapping_guess)
}

fn commit(w: &World, id: &str, m: &ImportMapping, account: &str, picks: &AccountPicks) -> Value {
    commit_import_for(
        &w.store,
        &crate::jobs::JobCtx::detached(),
        id,
        m,
        account,
        picks,
        &[],
        &HashMap::new(),
        Some("layout"),
    )
    .unwrap()
    .1
}

/// `(date, payee, amount)` of every row in the ledger, oldest first.
fn written(w: &World) -> Vec<(String, String, String)> {
    let l = Ledger::load(&w.store, &w.inst).unwrap();
    let mut v: Vec<_> = l
        .txns
        .iter()
        .map(|t| (t.date.to_string(), t.payee.clone(), m2(t.amount)))
        .collect();
    v.sort();
    v
}

fn row(d: &str, p: &str, a: &str) -> (String, String, String) {
    (d.into(), p.into(), a.into())
}

#[test]
fn six_banks_import_with_the_right_days_names_and_signs() {
    type Row = (&'static str, &'static str, &'static str);
    let cases: &[(&str, &str, &[Row])] = &[
        (
            "chase_checking.csv",
            "checking",
            &[
                ("2026-11-03", "Zelle payment to Dana 18822", "-40.00"),
                ("2026-11-21", "Verizon", "-85.00"),
                ("2026-11-27", "Acme Corp Payroll", "2600.00"),
                ("2026-11-28", "Netflix", "-17.99"),
            ],
        ),
        (
            "chase_card.csv",
            "credit_card",
            &[
                ("2026-11-18", "Payment Thank You-Mobile", "500.00"),
                ("2026-11-19", "Amazon", "19.99"),
                ("2026-11-20", "CVS", "-12.30"),
                ("2026-11-21", "MTA", "-2.90"),
                ("2026-11-22", "Blue Bottle", "-6.50"),
                ("2026-11-25", "Shell", "-38.40"),
                ("2026-11-26", "Amazon", "-19.99"),
                ("2026-11-27", "DoorDash", "-24.75"),
                ("2026-11-28", "Trader Joe's", "-61.12"),
            ],
        ),
        (
            "mint.csv",
            "checking",
            &[
                ("2026-11-26", "Target", "15.00"),
                ("2026-11-27", "Paycheck", "2600.00"),
                ("2026-11-28", "Whole Foods", "-45.20"),
            ],
        ),
        (
            "lloyds.csv",
            "checking",
            &[
                ("2026-11-03", "Octopus Energy", "-96.40"),
                ("2026-11-25", "Acme Ltd Salary", "2100.00"),
                ("2026-11-28", "Tesco", "-42.10"),
            ],
        ),
        (
            "ing_nl.csv",
            "checking",
            &[
                ("2026-11-03", "Albert Heijn", "-23.45"),
                ("2026-11-25", "Werkgever Bv", "2850.00"),
                ("2026-11-26", "Vattenfall", "-1104.10"),
            ],
        ),
        (
            "sparkasse.csv",
            "checking",
            &[
                ("2026-11-02", "Rewe", "-37.08"),
                ("2026-11-26", "Muster GmbH", "3214.56"),
                ("2026-11-27", "Hausverwaltung Nord", "-1150.00"),
            ],
        ),
    ];
    for (file, kind, want) in cases {
        let (w, ids) = world(&[("Everyday", kind)]);
        let (id, m) = stage(&w, file, bank(file));
        let r = commit(&w, &id, &m, &ids[0], &AccountPicks::new());
        assert_eq!(r["inserted"], want.len(), "{file}");
        let want: Vec<_> = want.iter().map(|(d, p, a)| row(d, p, a)).collect();
        assert_eq!(written(&w), want, "{file}");
        // The same file again adds nothing, although the names shown are not the bank's.
        let (id, m) = stage(&w, file, bank(file));
        let r = commit(&w, &id, &m, &ids[0], &AccountPicks::new());
        assert_eq!(
            (&r["inserted"], &r["skipped"]),
            (&json!(0), &json!(want.len())),
            "{file}"
        );
    }
}

#[test]
fn a_total_line_and_the_lines_above_the_header_are_no_transactions() {
    let (w, ids) = world(&[("Card", "credit_card")]);
    let (id, mut m) = stage(&w, "total_line.csv", bank("total_line.csv"));
    assert_eq!(m.date_format, Some(emp_finance::import::DateFormat::Mdy));
    // The dialog turns the signs of such a card file round.
    m.invert = true;
    let pv = run_preview(&w.store, &id, &m, &ids[0]).unwrap().1;
    let unread = pv.unread.unwrap();
    assert_eq!(
        (unread.count, unread.lines),
        (1, vec!["Total 952.49".to_owned()])
    );
    commit(&w, &id, &m, &ids[0], &AccountPicks::new());
    assert_eq!(
        written(&w),
        [
            row("2026-11-02", "Spotify", "-11.99"),
            row("2026-11-14", "Delta Air Lines", "-1240.50"),
            row("2026-11-20", "Online Payment - Thank You", "300.00"),
        ]
    );
}

#[test]
fn a_file_with_several_accounts_goes_to_each_of_them_once() {
    let (w, mut ids) = world(&[("Rainy day", "savings")]);
    // A new Money has a Checking account already.
    let checking = Ledger::load(&w.store, &w.inst)
        .unwrap()
        .accounts
        .iter()
        .find(|a| a.name == "Checking")
        .unwrap()
        .id
        .clone();
    ids.insert(0, checking);
    let (id, m) = stage(&w, "ynab.csv", bank("ynab.csv"));
    assert_eq!(m.account, Some(0));
    // "Checking" is found by its name; nobody said yet where "Savings" goes, so its rows wait.
    let pv = run_preview(&w.store, &id, &m, &ids[0]).unwrap().1;
    let found: Vec<_> = pv
        .file_accounts
        .iter()
        .map(|f| (f.name.as_str(), f.rows, f.account_id.as_deref()))
        .collect();
    assert_eq!(
        found,
        [("Checking", 4, Some(ids[0].as_str())), ("Savings", 2, None)]
    );
    assert_eq!(pv.rows.len(), 4);
    assert_eq!(pv.unknown_categories, ["Pottery"]);
    let picks = AccountPicks::from([("Savings".to_owned(), Some(ids[1].clone()))]);
    let r = commit(&w, &id, &m, &ids[0], &picks);
    assert_eq!(
        (&r["inserted"], &r["transfersLinked"]),
        (&json!(6), &json!(1))
    );
    let l = Ledger::load(&w.store, &w.inst).unwrap();
    let today = NaiveDate::from_ymd_opt(2026, 12, 24).unwrap();
    let balance =
        |i: usize| m2(l.balance(l.accounts.iter().find(|a| a.id == ids[i]).unwrap(), today));
    assert_eq!(
        (balance(0), balance(1)),
        ("2083.88".into(), "404.18".into())
    );
    let interest = l.txns.iter().find(|t| m2(t.amount) == "4.18").unwrap();
    let category = l
        .categories
        .iter()
        .find(|c| Some(&c.id) == interest.category_id.as_ref());
    assert_eq!(
        category.map(|c| c.name.as_str()),
        Some("Other income"),
        "interest is no paycheck, although YNAB says \"Ready to Assign\" for both"
    );
    // Both halves of the transfer point at each other.
    let out = l.txns.iter().find(|t| m2(t.amount) == "-400.00").unwrap();
    let inn = l.txns.iter().find(|t| m2(t.amount) == "400.00").unwrap();
    assert_eq!(out.transfer_id.as_ref(), Some(&inn.id));
    assert_eq!(inn.transfer_id.as_ref(), Some(&out.id));
    // The next export goes to the same places by itself, and adds nothing.
    let (id, m) = stage(&w, "ynab.csv", bank("ynab.csv"));
    let pv = run_preview(&w.store, &id, &m, &ids[0]).unwrap().1;
    assert_eq!((pv.rows.len(), pv.new_count), (6, 0));
    // An account left out stays out.
    let (w, ids) = world(&[("Joint Checking", "checking")]);
    let (id, m) = stage(&w, "monarch.csv", bank("monarch.csv"));
    let r = commit(
        &w,
        &id,
        &m,
        &ids[0],
        &AccountPicks::from([("Sapphire Card".to_owned(), None)]),
    );
    assert_eq!(r["inserted"], 3);
    let l = Ledger::load(&w.store, &w.inst).unwrap();
    let name = |t: &Txn| {
        l.categories
            .iter()
            .find(|c| Some(&c.id) == t.category_id.as_ref())
            .map(|c| c.name.clone())
    };
    let of = |amount: &str| name(l.txns.iter().find(|t| m2(t.amount) == amount).unwrap());
    assert_eq!(of("2600.00").as_deref(), Some("Paycheck"));
    assert_eq!(of("-142.18").as_deref(), Some("Utilities"));
}

#[test]
fn the_first_import_sorts_itself_and_the_person_can_change_the_list() {
    let (w, ids) = world(&[("Card", "credit_card")]);
    let (id, mut m) = stage(&w, "chase_card.csv", bank("chase_card.csv"));
    m.category = None;
    let names = |pv: &PreviewDto| -> Vec<(String, Option<String>, bool)> {
        let l = Ledger::load(&w.store, &w.inst).unwrap();
        pv.rows
            .iter()
            .map(|r| {
                (
                    r.payee.clone(),
                    r.category_id.as_ref().and_then(|c| {
                        l.categories
                            .iter()
                            .find(|x| &x.id == c)
                            .map(|c| c.name.clone())
                    }),
                    r.confidence == emp_finance::import::preview::Confidence::Suggested,
                )
            })
            .collect()
    };
    let pv = run_preview(&w.store, &id, &m, &ids[0]).unwrap().1;
    assert_eq!((pv.suggested, pv.categorized), (8, 8));
    let got = names(&pv);
    let cat = |got: &[(String, Option<String>, bool)], p: &str| {
        got.iter()
            .find(|x| x.0 == p)
            .unwrap()
            .1
            .clone()
            .unwrap_or_default()
    };
    assert_eq!(cat(&got, "Trader Joe's"), "Groceries");
    assert_eq!(cat(&got, "Shell"), "Transportation");
    assert_eq!(cat(&got, "DoorDash"), "Dining out");
    assert_eq!(cat(&got, "CVS"), "Medical");
    // Its own category for one of them, and none for another.
    w.store
        .kv_set_any(
            "ui.money",
            &format!("merchants:{}", w.inst),
            json!({ "doordash": "Groceries", "shell oil": null }),
            None,
        )
        .unwrap();
    let got = names(&run_preview(&w.store, &id, &m, &ids[0]).unwrap().1);
    assert_eq!(cat(&got, "DoorDash"), "Groceries");
    assert_eq!(cat(&got, "Shell"), "");
    // Imported rows wait in "To review": nothing suggested counts as confirmed.
    commit(&w, &id, &m, &ids[0], &AccountPicks::new());
    let l = Ledger::load(&w.store, &w.inst).unwrap();
    assert!(l.txn_meta.values().all(|x| x.reviewed == Some(false)));
}

#[test]
fn a_payee_renamed_everywhere_stays_renamed_and_one_undo_takes_it_back() {
    let (w, ids) = world(&[("Checking", "checking")]);
    let file = |from: u32, to: u32| {
        let mut s = "Date,Description,Amount\n".to_owned();
        for m in from..=to {
            s += &format!("2026-{m:02}-05,QWIK STREAM 866-579-7172 CA,-9.99\n");
        }
        s.into_bytes()
    };
    let (id, m) = stage(&w, "a.csv", file(1, 11));
    commit(&w, &id, &m, &ids[0], &AccountPicks::new());
    let called = |name: &str| written(&w).iter().filter(|r| r.1 == name).count();
    assert_eq!(called("Qwik Stream"), 11);
    let r = payee_rename_for(&w, "Qwik Stream", "Streaming");
    assert_eq!(r.renamed, 11);
    assert_eq!(called("Streaming"), 11);
    let (id, m) = stage(&w, "b.csv", file(12, 12));
    commit(&w, &id, &m, &ids[0], &AccountPicks::new());
    assert_eq!(called("Streaming"), 12, "the next file is named by itself");
    let back = r
        .undo
        .into_iter()
        .map(|c| RowUpdate {
            id: c.id,
            values: c.values,
            base_rev: None,
        })
        .collect::<Vec<_>>();
    w.store.db_rows_update(back).unwrap();
    assert_eq!((called("Qwik Stream"), called("Streaming")), (11, 1));
    let l = Ledger::load(&w.store, &w.inst).unwrap();
    assert!(
        aliases_of(&l)
            .resolve("QWIK STREAM 866-579-7172 CA")
            .is_none()
    );
}

fn payee_rename_for(w: &World, from: &str, to: &str) -> payees::PayeeRenamedDto {
    payees::payee_rename(
        &w.store,
        &serde_json::from_value(json!({ "instanceId": w.inst, "from": from, "to": to })).unwrap(),
    )
    .unwrap()
}

#[test]
fn pay_twice_a_month_is_planned_on_its_two_days() {
    let (w, ids) = world(&[("Checking", "checking")]);
    let mut s = "Date,Description,Amount\n".to_owned();
    for m in 1..=11 {
        let last = if m == 2 { 28 } else { 30 };
        s += &format!(
            "2026-{m:02}-15,ACME CORP PAYROLL,2600.00\n2026-{m:02}-{last},ACME CORP PAYROLL,2600.00\n"
        );
    }
    s += "2026-12-15,ACME CORP PAYROLL,2600.00\n";
    let (id, m) = stage(&w, "pay.csv", s.into_bytes());
    commit(&w, &id, &m, &ids[0], &AccountPicks::new());
    let l = Ledger::load(&w.store, &w.inst).unwrap();
    let txns: Vec<_> = l
        .txns
        .iter()
        .map(|t| emp_finance::recurring::RecurringTxn {
            id: t.id.clone(),
            date: t.date,
            amount: t.amount,
            payee: t.payee.clone(),
        })
        .collect();
    let today = NaiveDate::from_ymd_opt(2026, 12, 24).unwrap();
    let found =
        emp_finance::recurring::detect(&txns, &HolidayCalendar::weekends_only(), Some(today));
    let days = found[0].days.unwrap();
    let rule = cadence_rule("semimonthly", Some(&[days.0, days.1])).unwrap();
    assert_eq!(per_month(&rule) * Decimal::from(2600), Decimal::from(5200));
    let rv = RecurrenceValue {
        rrule: rule,
        dtstart: found[0].next_due.to_string(),
        tz: None,
        mode: RecurrenceMode::Schedule,
    };
    let paid = due_days(&rv, today, today + chrono::Duration::days(90)).unwrap();
    assert_eq!(paid.len(), 6, "{paid:?}");
    assert!(cadence_rule("semimonthly", Some(&[15, 15])).is_err());
    assert!(cadence_rule("semimonthly", None).is_err());
}

#[test]
fn one_category_over_time_adds_up() {
    let (w, ids) = world(&[("Checking", "checking")]);
    let csv = "Date,Description,Category,Amount\n\
               2026-09-05,A,Groceries,-100.00\n2026-10-05,A,Groceries,-200.00\n2026-10-20,B,Dining out,-30.00\n\
               2026-11-05,A,Groceries,-300.00\n2026-11-08,A,Groceries,50.00\n2026-12-05,A,Groceries,-40.00\n2026-12-06,Odd,,-7.00\n";
    let (id, m) = stage(&w, "h.csv", csv.as_bytes().to_vec());
    commit(&w, &id, &m, &ids[0], &AccountPicks::new());
    let l = Ledger::load(&w.store, &w.inst).unwrap();
    let today = NaiveDate::from_ymd_opt(2026, 12, 24).unwrap();
    let h = serde_json::to_value(history::category_history(
        &l,
        YearMonth::new(2026, 12).unwrap(),
        12,
        today,
    ))
    .unwrap();
    assert_eq!(h["months"].as_array().unwrap().len(), 12);
    assert_eq!(
        (&h["months"][0], &h["months"][11]),
        (&json!("2026-01"), &json!("2026-12"))
    );
    let g = h["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["name"] == "Groceries")
        .unwrap();
    assert_eq!(g["amounts"][10], "250.00");
    assert_eq!(
        (&g["total"], &g["average"]),
        (&json!("590.00"), &json!("183.33"))
    );
    assert_eq!(
        h["averageOver"], 3,
        "September to November: December is still running"
    );
    assert_eq!(h["totals"][11], "47.00");
    assert_eq!(
        h["rows"].as_array().unwrap().last().unwrap()["name"],
        "No category yet"
    );
}

#[test]
fn a_receipt_stays_with_its_transaction() {
    let (w, ids) = world(&[("Checking", "checking")]);
    let id = txn_create(
        &w.store,
        &serde_json::from_value(json!({ "instanceId": w.inst, "date": "2026-12-01", "payee": "Desk", "amount": "-240.00", "accountId": ids[0] })).unwrap(),
    )
    .unwrap();
    let asset = "0123456789abcdef0123456789abcdef";
    let patch: Vec<TxnPatch> = serde_json::from_value(
        json!([{ "id": id, "receipts": [{ "assetId": asset, "name": "desk.pdf" }] }]),
    )
    .unwrap();
    txns_update(&w.store, &w.inst, &patch).unwrap();
    let l = Ledger::load(&w.store, &w.inst).unwrap();
    let q: TxnsQueryReq = serde_json::from_value(
        json!({ "instanceId": w.inst, "filter": "receipt", "offset": 0, "limit": 10 }),
    )
    .unwrap();
    let page = serde_json::to_value(txns_query(&l, &q).unwrap()).unwrap();
    assert_eq!(page["total"], 1);
    assert_eq!(page["rows"][0]["receipts"][0]["name"], "desk.pdf");
}
