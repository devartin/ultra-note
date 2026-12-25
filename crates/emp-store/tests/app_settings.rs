//! Changing an app's settings after setup: accounts follow the currency, reminders nobody asked for start when they are
//! asked for, a detached app falls silent, and rows made by 0.3.0 are still known as the app's own.

mod common;

use std::collections::BTreeMap;

use common::{Env, T0, env};
use emp_store::NoProgress;
use emp_store::lifeapps::answers::Mode;
use emp_store::query::cells::plain_text;
use emp_store::query::engine::fnv64;
use emp_store::query::model::{CellValue, RowCreate, RowUpdate};
use emp_store::repo::lifeapps::LifeappInstall;
use serde_json::{Map, Value, json};

const DAY: i64 = 86_400_000;

fn obj(v: Value) -> Map<String, Value> {
    v.as_object().cloned().unwrap_or_default()
}

fn install(e: &Env, app: &str, answers: Value, off: &[&str]) -> String {
    e.store
        .lifeapp_install_in(
            &LifeappInstall {
                app_id: app.into(),
                answers: obj(answers),
                mode: Mode::Quick,
                disabled_keys: off.iter().map(|k| (*k).to_owned()).collect(),
                workspace_id: e.workspace(),
                sample_data: false,
            },
            None,
            &NoProgress,
        )
        .unwrap()
        .instance_id
}

fn texts(e: &Env) -> Vec<String> {
    let mut t: Vec<String> = e
        .store
        .reminder_list(T0 - DAY, T0 + 60 * DAY)
        .unwrap()
        .into_iter()
        .map(|r| r.text)
        .collect();
    t.sort();
    t
}

fn currency(code: &str) -> Value {
    json!({"code": code, "numberFormat": "en-US", "monthStartDay": 1})
}

fn money(e: &Env) -> (String, Map<String, Value>) {
    let a = obj(json!({
        "currency": currency("USD"),
        "accounts": [
            {"name": "Checking", "type": "checking", "balance": 1000, "onBudget": true},
            {"name": "Savings", "type": "savings", "balance": 50, "onBudget": true}
        ],
        "bills": [{"name": "Internet", "amount": 60}]
    }));
    (install(e, "money-hq", Value::Object(a.clone()), &[]), a)
}

/// An account you edited or added yourself goes to the new currency with the rest: one left in the old currency is not
/// in net worth. An account in a third currency stays in it.
#[test]
fn every_account_follows_the_currency() {
    let e = env(false);
    let (inst, mut a) = money(&e);
    let k = e.store.lifeapp_key_map(&inst).unwrap();
    let p = |key: &str| k[&format!("accounts.prop:{key}")].clone();
    let by_title = |t: &str| {
        let titles = e.store.db_row_titles(&k["accounts"]).unwrap();
        titles.into_iter().find(|(_, x)| x == t).unwrap().0
    };
    let checking = by_title("Checking");
    // Yours: a new low-balance warning on Checking, a second account in dollars and one in yen.
    let warn = CellValue::Money {
        v: Some("250".into()),
        cur: "USD".into(),
    };
    e.store
        .db_rows_update(vec![RowUpdate::one(
            &checking,
            &p("low_threshold"),
            Some(warn),
        )])
        .unwrap();
    let add = |name: &str, cur: &str| {
        e.store
            .db_row_create(
                RowCreate::new(&k["accounts"])
                    .with(&p("name"), CellValue::text(name))
                    .with(&p("currency"), CellValue::text(cur)),
            )
            .unwrap()
            .id
    };
    let (cash, yen) = (add("Cash", "USD"), add("Tokyo", "JPY"));
    a.insert("currency".into(), currency("EUR"));
    // Your edit of Checking is kept (nothing accepted).
    e.store
        .lifeapp_tuneup_apply(&inst, &a, &[], &NoProgress)
        .unwrap();
    let cell = |row: &str, key: &str| {
        let r = e.store.db_row_get(row).unwrap().row;
        r.values[&p(key)].clone()
    };
    for (row, want) in [
        (&checking, "EUR"),
        (&by_title("Savings"), "EUR"),
        (&cash, "EUR"),
        (&yen, "JPY"),
    ] {
        assert_eq!(plain_text(&cell(row, "currency")), want);
    }
    assert_eq!(
        serde_json::to_value(cell(&checking, "low_threshold")).unwrap(),
        json!({"t": "money", "v": "250", "cur": "EUR"})
    );
    // Nothing is left to change.
    let again = e.store.lifeapp_tuneup_preview(&inst, &a).unwrap();
    assert!(again.update.iter().all(|u| !u.conflict), "{again:?}");
}

/// First run sets up Tasks without its repeating reminders; giving one a time later starts that one and no other.
#[test]
fn a_reminder_left_out_at_setup_starts_when_it_is_given_a_time() {
    let e = env(false);
    let off = ["daily_plan", "shutdown", "weekly_ritual", "monthly_reset"];
    let inst = install(&e, "life-os", json!({}), &off);
    assert_eq!(texts(&e), Vec::<String>::new());
    // Something else changes: they stay off.
    let mut a = e.store.lifeapp_answers(&inst).unwrap();
    let d = e.store.lifeapp_tuneup_preview(&inst, &a).unwrap();
    assert!(d.add.is_empty(), "{:?}", d.add);
    let rituals = e
        .store
        .lifeapp_manifest("life-os")
        .unwrap()
        .steps
        .iter()
        .find(|s| s.id == "rituals")
        .and_then(|s| s.default.clone())
        .unwrap();
    // The settings sheet sends every answer, at their defaults too: still nothing new.
    a.insert("rituals".into(), rituals.clone());
    let d = e.store.lifeapp_tuneup_preview(&inst, &a).unwrap();
    assert!(d.add.is_empty(), "{:?}", d.add);
    let mut later = rituals;
    later["shutdown"]["time"] = json!("18:45");
    a.insert("rituals".into(), later);
    let d = e.store.lifeapp_tuneup_preview(&inst, &a).unwrap();
    let kinds: Vec<&str> = d.add.iter().map(|i| i.kind.as_str()).collect();
    assert!(kinds.contains(&"reminder"), "{:?}", d.add);
    e.store
        .lifeapp_tuneup_apply(&inst, &a, &[], &NoProgress)
        .unwrap();
    assert_eq!(texts(&e).len(), 1, "{:?}", texts(&e));
    // It stays on with the next change of something else.
    let d = e.store.lifeapp_tuneup_preview(&inst, &a).unwrap();
    assert!(d.add.is_empty() && d.remove.is_empty(), "{d:?}");
}

#[test]
fn a_detached_app_falls_silent() {
    let e = env(false);
    let inst = install(&e, "life-os", json!({}), &[]);
    assert!(!texts(&e).is_empty());
    e.store.lifeapp_detach(&inst).unwrap();
    assert_eq!(texts(&e), Vec::<String>::new());
    e.advance(40 * DAY);
    e.store.lifeapp_rearm_reminders().unwrap();
    let after = e
        .store
        .reminder_list(T0 - DAY, T0 + 365 * DAY)
        .unwrap()
        .len();
    assert_eq!(after, 0);
}

fn instance_payload(e: &Env, id: &str) -> Value {
    let raw: Vec<u8> = e
        .db()
        .query_row(
            "SELECT payload FROM lifeapp_instances WHERE id = ?1",
            [id],
            |r| r.get(0),
        )
        .unwrap();
    serde_json::from_slice(&raw).unwrap()
}

/// 0.3.0 counted a money cell's currency in a row's fingerprint. Opened in 1.0, a row nobody touched is still the
/// app's: the same answers list nothing, a new balance is an update, and a bill you drop goes.
#[test]
fn rows_from_0_3_0_are_still_the_apps_own() {
    let mut e = env(false);
    let (inst, mut a) = money(&e);
    let k = e.store.lifeapp_key_map(&inst).unwrap();
    let mut p = instance_payload(&e, &inst);
    let mut legacy = 0;
    for db in ["accounts", "categories", "recurring"] {
        for r in e.store.db_query_all(&k[db], None).unwrap() {
            let own: BTreeMap<&String, &CellValue> = r
                .values
                .iter()
                .filter(|(_, v)| !matches!(v, CellValue::Computed { .. }))
                .collect();
            let hash = format!("{:016x}", fnv64(&[&serde_json::to_vec(&own).unwrap()]));
            if let Some(held) = p["fingerprints"].get_mut(&r.id) {
                legacy += usize::from(held["values"] != json!(hash));
                held["values"] = json!(hash);
            }
        }
    }
    assert!(legacy > 0, "no row with a money cell to test with");
    p.as_object_mut().unwrap().remove("upgraded");
    e.db()
        .execute(
            "UPDATE lifeapp_instances SET payload = ?2 WHERE id = ?1",
            rusqlite::params![inst, serde_json::to_vec(&p).unwrap()],
        )
        .unwrap();
    e.reopen();
    e.store.unlock_device().unwrap();
    e.store.workspace_open(&e.workspace()).unwrap();

    let same = e.store.lifeapp_tuneup_preview(&inst, &a).unwrap();
    assert!(
        same.add.is_empty() && same.update.is_empty() && same.remove.is_empty(),
        "{same:?}"
    );
    a["accounts"][0]["balance"] = json!(1500);
    let d = e.store.lifeapp_tuneup_preview(&inst, &a).unwrap();
    assert!(
        d.update
            .iter()
            .any(|u| u.key == "accounts.row:Checking" && !u.conflict),
        "{d:?}"
    );
    a["bills"].as_array_mut().unwrap().pop();
    let d = e.store.lifeapp_tuneup_preview(&inst, &a).unwrap();
    assert!(
        d.remove
            .iter()
            .any(|i| i.key == "recurring.row:bill:Internet"),
        "{d:?}"
    );
}

/// A weekly task at 9 PM in New York is stored as the next day in UTC. The next one is still on its own weekday, at the
/// same time on the clock, also when the clocks change in between.
#[test]
fn a_repeating_evening_task_stays_on_its_day() {
    let e = env(false);
    e.store
        .settings_set_vault(&json!({ "timezone": "America/New_York" }))
        .unwrap();
    let inst = install(&e, "life-os", json!({}), &[]);
    let k = e.store.lifeapp_key_map(&inst).unwrap();
    let p = |key: &str| k[&format!("tasks.prop:{key}")].clone();
    // Monday 26 October 2026, 9 PM (still summer time); the next one is on 2 November (winter time).
    let now = chrono::DateTime::parse_from_rfc3339("2026-10-27T01:30:00Z").unwrap();
    e.clock
        .0
        .store(now.timestamp_millis(), std::sync::atomic::Ordering::SeqCst);
    let when = |s: &str| CellValue::Date {
        v: Some(emp_store::query::model::DateValue {
            start: s.into(),
            end: None,
            time: true,
            tz: None,
        }),
    };
    let rule: CellValue = serde_json::from_value(json!({"t": "recurrence", "v": {
        "rrule": "FREQ=WEEKLY;BYDAY=MO", "dtstart": "2026-10-26", "mode": "schedule"
    }}))
    .unwrap();
    let task = e
        .store
        .db_row_create(
            RowCreate::new(&k["tasks"])
                .with(&p("title"), CellValue::text("Put the bins out"))
                .with(&p("due"), when("2026-10-27T01:00:00Z"))
                .with(&p("scheduled"), when("2026-10-27T00:00:00Z"))
                .with(&p("recurrence"), rule),
        )
        .unwrap()
        .id;
    let done = CellValue::Status {
        v: Some("done".into()),
    };
    e.store
        .db_rows_update(vec![RowUpdate::one(&task, &p("status"), Some(done))])
        .unwrap();
    e.store.lifeapp_upkeep_all().unwrap();
    let next = e
        .store
        .db_query_all(&k["tasks"], None)
        .unwrap()
        .into_iter()
        .find(|r| r.id != task && r.values.contains_key(&p("recurrence")))
        .expect("no next occurrence");
    let start = |key: &str| match &next.values[&p(key)] {
        CellValue::Date { v: Some(d) } => d.start.clone(),
        other => panic!("{other:?}"),
    };
    assert_eq!(start("due"), "2026-11-03T02:00:00Z");
    assert_eq!(start("scheduled"), "2026-11-03T01:00:00Z");
}
