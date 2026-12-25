//! A metric provider's values (the desktop app's Money figures) and the metric cache: a provider that names what its
//! values read (`cache_key`) is asked only when that key or the instance's data changes, so a warm
//! `lifeapp_metrics` / `lifeapp_insights` never recomputes them; one without a key is asked on every pass and never
//! served stale. Its own test binary: the provider is process-wide.

mod common;

use std::collections::BTreeMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};

use common::env;
use emp_store::dbmodel::{CellValue, DateValue, RowCreate};
use emp_store::lifeapps::answers::Mode;
use emp_store::lifeapps::metrics::MetricData;
use emp_store::repo::lifeapps::LifeappInstall;
use emp_store::{MetricProvider, MetricValue, NoProgress, Store};
use parking_lot::Mutex;
use serde_json::{Map, Value, json};

struct Counting {
    instance: Mutex<String>,
    calls: AtomicUsize,
    key: Mutex<Option<String>>,
    value: Mutex<i64>,
}

impl MetricProvider for Counting {
    fn overrides(&self, _store: &Store, data: &MetricData) -> BTreeMap<String, MetricValue> {
        if data.instance_id != *self.instance.lock() {
            return BTreeMap::new();
        }
        self.calls.fetch_add(1, Ordering::SeqCst);
        let v = *self.value.lock();
        BTreeMap::from([(
            "habits.active_count".to_owned(),
            MetricValue {
                value: json!(v),
                display: v.to_string(),
                math: vec![],
                as_of: 0,
            },
        )])
    }

    fn cache_key(&self, _store: &Store, data: &MetricData) -> Option<String> {
        if data.instance_id != *self.instance.lock() {
            return None;
        }
        self.key.lock().clone()
    }
}

fn obj(v: Value) -> Map<String, Value> {
    v.as_object().cloned().unwrap_or_default()
}

#[test]
fn a_keyed_provider_is_asked_only_when_its_key_or_the_data_changes() {
    let e = env(false);
    let inst = e
        .store
        .lifeapp_install_in(
            &LifeappInstall {
                app_id: "habits".into(),
                answers: obj(
                    json!({"pick": [{"name": "Walk", "type": "yes_no", "schedule": "daily"}]}),
                ),
                mode: Mode::Quick,
                disabled_keys: vec![],
                workspace_id: e.workspace(),
                sample_data: false,
            },
            None,
            &NoProgress,
        )
        .expect("install")
        .instance_id;
    let p = Arc::new(Counting {
        instance: Mutex::new(inst.clone()),
        calls: AtomicUsize::new(0),
        key: Mutex::new(Some("prices:1".into())),
        value: Mutex::new(42),
    });
    e.store
        .lifeapps_set_metric_provider(Some(Arc::clone(&p) as Arc<dyn MetricProvider>));
    let calls = || p.calls.load(Ordering::SeqCst);
    let active = |m: &BTreeMap<String, MetricValue>| m.get("active_count").map(|v| v.value.clone());

    // Keyed: the first pass asks the provider, warm passes (metrics and insights) do not.
    let m1 = e.store.lifeapp_metrics(&inst, &[]).expect("metrics");
    assert_eq!(active(&m1), Some(json!(42)), "the provider's value wins");
    assert_eq!(calls(), 1);
    assert_eq!(e.store.lifeapp_metrics(&inst, &[]).expect("metrics"), m1);
    e.store.lifeapp_insights(Some(&inst)).expect("insights");
    e.store.lifeapp_insights(None).expect("insights");
    assert_eq!(calls(), 1, "warm passes do not call the provider");

    // A new key (e.g. new prices) asks again and serves the new values.
    *p.value.lock() = 43;
    *p.key.lock() = Some("prices:2".into());
    let m2 = e.store.lifeapp_metrics(&inst, &[]).expect("metrics");
    assert_eq!(active(&m2), Some(json!(43)));
    assert_eq!(calls(), 2);
    assert_eq!(e.store.lifeapp_metrics(&inst, &[]).expect("metrics"), m2);
    assert_eq!(calls(), 2);

    // A write to the instance's databases asks again (same key).
    let k = e.store.lifeapp_key_map(&inst).expect("key map");
    e.store
        .db_row_create(RowCreate {
            database_id: k["log"].clone(),
            values: Some(
                [(
                    k["log.prop:date"].clone(),
                    CellValue::Date {
                        v: Some(DateValue {
                            start: "2026-11-30".into(),
                            end: None,
                            time: false,
                            tz: None,
                        }),
                    },
                )]
                .into_iter()
                .collect(),
            ),
            ..RowCreate::default()
        })
        .expect("row");
    e.store.lifeapp_metrics(&inst, &[]).expect("metrics");
    assert_eq!(calls(), 3, "a data change asks the provider again");
    e.store.lifeapp_metrics(&inst, &[]).expect("metrics");
    assert_eq!(calls(), 3);

    // Without a key the provider is asked on every pass, and a changed value is never served stale.
    *p.key.lock() = None;
    e.store.lifeapp_metrics(&inst, &[]).expect("metrics");
    *p.value.lock() = 44;
    let m3 = e.store.lifeapp_metrics(&inst, &[]).expect("metrics");
    assert_eq!(active(&m3), Some(json!(44)));
    assert_eq!(calls(), 5);
    e.store.lifeapps_set_metric_provider(None);
}
