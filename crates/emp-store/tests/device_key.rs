//! A workspace without a password whose key is gone or refused must never lock its owner out.

mod common;

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use common::Env;
use emp_crypto::{DeviceKey, VaultId};
use emp_store::repo::sync_links::SyncLink;
use emp_store::{DeviceKeyStore, FileDeviceKeyStore, Store, StoreError};
use serde_json::json;

fn plain() -> Env {
    let e = common::env(false);
    let page = e.page(None, "Letters to Ada");
    e.save_text(&page, &["Dear Ada"]);
    e.store
        .kv_set_any(
            "app.prefs",
            "openExternalHosts",
            json!(["example.com"]),
            None,
        )
        .unwrap();
    e.store
        .kv_set_any(
            "market.config",
            "watchlists",
            json!([{ "id": "w", "name": "Mine", "symbols": [] }]),
            None,
        )
        .unwrap();
    e.store
        .kv_set_any(
            "market.config",
            "providers",
            json!({ "x": { "enabled": true } }),
            None,
        )
        .unwrap();
    e.store
        .kv_set_any(
            "cal.ics",
            "events:c1:0",
            json!([{ "uid": "a" }, { "uid": "b" }]),
            None,
        )
        .unwrap();
    e.store
        .kv_set_any("cal.ics", "events:c1:1", json!([{ "uid": "c" }]), None)
        .unwrap();
    e.store
        .kv_set_any(
            "cal.ics",
            "index",
            json!([{ "id": "c1", "name": "School", "chunks": 2, "events": 3 }]),
            None,
        )
        .unwrap();
    e.store
        .kv_set("ui.home", "blocks", json!(["today"]))
        .unwrap();
    e.store
        .sync_link_upsert(
            "gcal",
            &page,
            SyncLink {
                id: String::new(),
                provider: "gcal".into(),
                local_id: page.clone(),
                remote_id: "event-1".into(),
                etag: None,
                account_id: None,
                last_synced_rev: 0,
                updated_at: 0,
            },
        )
        .unwrap();
    e
}

fn titles(store: &Store) -> Vec<String> {
    let ws = store.workspace_list().unwrap().remove(0).id;
    store
        .page_tree(&ws)
        .unwrap()
        .into_iter()
        .map(|p| p.title)
        .collect()
}

#[test]
fn a_lost_key_is_replaced_and_the_pages_are_still_there() {
    let mut e = plain();
    let before = titles(&e.store);
    e.reopen();
    std::fs::remove_file(e.dir.path().join("device.key")).unwrap();
    assert!(matches!(
        e.store.unlock_device(),
        Err(StoreError::NotFound("device key"))
    ));
    let st = e.store.recover_device_key().unwrap();
    assert!(!st.encrypted);
    assert!(e.store.is_unlocked());
    assert_eq!(titles(&e.store), before);
    assert!(before.contains(&"Letters to Ada".to_owned()));
    let kv = |ns: &str, k: &str| e.store.kv_get_any(ns, k).unwrap();
    assert_eq!(
        kv("app.prefs", "openExternalHosts"),
        Some(json!(["example.com"]))
    );
    assert!(kv("market.config", "watchlists").is_some());
    assert!(kv("market.config", "providers").is_none());
    assert_eq!(kv("cal.ics", "events:c1:1"), Some(json!([{ "uid": "c" }])));
    assert_eq!(
        kv("cal.ics", "events:c1:0")
            .unwrap()
            .as_array()
            .unwrap()
            .len(),
        2
    );
    assert!(kv("cal.ics", "index").is_some());
    assert_eq!(
        e.store.kv_get("ui.home", "blocks").unwrap(),
        Some(json!(["today"]))
    );
    assert!(
        e.store
            .sync_link_by_remote("gcal", "event-1")
            .unwrap()
            .is_some()
    );
    // The copy from before is there, and the vault verifies and opens by itself from now on.
    let copies = std::fs::read_dir(e.vault_dir().join("backups"))
        .unwrap()
        .filter(|f| {
            f.as_ref()
                .unwrap()
                .file_name()
                .to_string_lossy()
                .starts_with("before-new-key-")
        })
        .count();
    assert_eq!(copies, 1);
    e.reopen();
    e.store.unlock_device().unwrap();
    assert_eq!(titles(&e.store), before);
    let report = e.store.integrity_check(&emp_store::NoProgress).unwrap();
    assert!(report.ok, "{report:?}");
}

/// A keychain that answers "no" (denied, or still locked).
struct Refusing(FileDeviceKeyStore, AtomicBool);
impl DeviceKeyStore for Refusing {
    fn load(&self, id: &VaultId) -> emp_store::Result<Option<DeviceKey>> {
        if self.1.load(Ordering::SeqCst) {
            return Err(StoreError::DeviceKeyUnavailable);
        }
        self.0.load(id)
    }
    fn save(&self, id: &VaultId, k: &DeviceKey) -> emp_store::Result<()> {
        self.0.save(id, k)
    }
    fn delete(&self, id: &VaultId) -> emp_store::Result<()> {
        self.0.delete(id)
    }
}

#[test]
fn a_refused_key_changes_nothing_and_opens_once_it_is_allowed() {
    let e = plain();
    let dir = e.vault_dir();
    e.store.close().unwrap();
    let keys = Arc::new(Refusing(
        FileDeviceKeyStore::new(e.dir.path().join("device.key")),
        AtomicBool::new(true),
    ));
    let mut o = e.opts();
    o.device_keys = keys.clone();
    let s = Store::open(&dir, o).unwrap();
    let slot = |s: &Store| std::fs::read(s.paths().db()).unwrap();
    let before = slot(&s);
    assert!(matches!(
        s.unlock_device(),
        Err(StoreError::DeviceKeyUnavailable)
    ));
    assert_eq!(slot(&s), before);
    keys.1.store(false, Ordering::SeqCst);
    s.unlock_device().unwrap();
    assert!(titles(&s).contains(&"Letters to Ada".to_owned()));
}

#[test]
fn an_encrypted_workspace_is_never_recovered_this_way() {
    let mut e = common::env(true);
    e.page(None, "Private");
    e.reopen();
    // Someone edits the plaintext flag, then removes the password slot as well.
    e.db()
        .execute(
            "UPDATE vault_meta SET value = CAST('off' AS BLOB) WHERE key = 'encryption'",
            [],
        )
        .unwrap();
    assert!(matches!(
        e.store.recover_device_key(),
        Err(StoreError::Unsupported(_))
    ));
    e.db().execute("DELETE FROM keyslots", []).unwrap();
    assert!(matches!(
        e.store.recover_device_key(),
        Err(StoreError::Unsupported(_))
    ));
    e.db()
        .execute(
            "INSERT INTO keyslots (slot_id, kind, kdf, kdf_params, salt, nonce, wrapped_dek, key_epoch, created_at) VALUES (9, 'device', 'hkdf-sha256', x'', zeroblob(16), zeroblob(24), zeroblob(48), 1, 0)",
            [],
        )
        .unwrap();
    assert!(e.store.recover_device_key().is_err());
    assert!(!e.store.is_unlocked());
}
