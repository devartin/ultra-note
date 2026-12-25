//! Adding and removing an app's sample data tells the open screens (`db:changed`), as any other write does: without it
//! "Add sample data" changed nothing in sight until the person left the screen and came back.

mod common;

use std::collections::BTreeSet;
use std::sync::Arc;
use std::sync::atomic::AtomicI64;

use common::{ManualClock, T0, options};
use emp_crypto::KdfParams;
use emp_store::lifeapps::answers::Mode;
use emp_store::model::AutoLock;
use emp_store::repo::lifeapps::LifeappInstall;
use emp_store::{CreateOptions, EventSink, NoProgress, Store, StoreEvent};
use parking_lot::Mutex;

#[derive(Default)]
struct Recorder(Mutex<Vec<StoreEvent>>);

impl EventSink for Recorder {
    fn emit(&self, event: StoreEvent) {
        self.0.lock().push(event);
    }
}

impl Recorder {
    /// The databases named by `DbChanged` since the last call.
    fn changed(&self) -> BTreeSet<String> {
        std::mem::take(&mut *self.0.lock())
            .into_iter()
            .filter_map(|e| match e {
                StoreEvent::DbChanged { database_id, .. } => Some(database_id),
                _ => None,
            })
            .collect()
    }
}

#[test]
fn sample_data_tells_the_databases_it_changes() {
    let dir = tempfile::tempdir().unwrap();
    let clock = Arc::new(ManualClock(AtomicI64::new(T0)));
    let events = Arc::new(Recorder::default());
    let mut opts = options(dir.path(), &clock);
    opts.events = events.clone();
    let store = Store::create(
        dir.path(),
        CreateOptions {
            password: None,
            kdf: KdfParams::INSECURE_TEST,
            auto_lock: AutoLock::default(),
            workspace_name: Some("Personal".into()),
        },
        opts,
    )
    .unwrap()
    .store;
    let ws = store.workspace_list().unwrap().remove(0).id;
    let id = store
        .lifeapp_install_in(
            &LifeappInstall {
                app_id: "habits".into(),
                answers: serde_json::Map::new(),
                mode: Mode::Quick,
                disabled_keys: vec![],
                workspace_id: ws,
                sample_data: false,
            },
            None,
            &NoProgress,
        )
        .unwrap()
        .instance_id;
    let view = store
        .habits_view(&id, "2026-09-21".parse().unwrap(), 0)
        .unwrap();
    let both: BTreeSet<String> = [view.habits_database_id, view.log_database_id]
        .into_iter()
        .flatten()
        .collect();
    assert_eq!(both.len(), 2);

    events.changed();
    assert!(store.lifeapp_sample_data(&id, true).unwrap().rows > 0);
    assert!(events.changed().is_superset(&both), "adding");

    // Asked for again, nothing is written and nothing is said.
    assert_eq!(store.lifeapp_sample_data(&id, true).unwrap().rows, 0);
    assert!(events.changed().is_empty());

    assert!(store.lifeapp_sample_data(&id, false).unwrap().rows > 0);
    assert!(events.changed().is_superset(&both), "removing");
}
