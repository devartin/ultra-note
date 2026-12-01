//! Start and shell (1.0): `workspace_open` hands the app a page tree that already has the 1.0 app names (the
//! vault-open upgrade runs before the tree is read, so nothing needs announcing again later), and the stored
//! favourites only ever hold live pages of their workspace, each once.

mod common;

use common::env;
use emp_store::lifeapps::answers::Mode;
use emp_store::model::WorkspacePatch;
use emp_store::repo::lifeapps::LifeappInstall;
use serde_json::{Value, json};

fn patch(conn: &rusqlite::Connection, table: &str, id: &str, f: impl FnOnce(&mut Value)) {
    let raw: Vec<u8> = conn
        .query_row(
            &format!("SELECT payload FROM {table} WHERE id = ?1"),
            [id],
            |r| r.get(0),
        )
        .unwrap();
    let mut v: Value = serde_json::from_slice(&raw).unwrap();
    f(&mut v);
    conn.execute(
        &format!("UPDATE {table} SET payload = ?2 WHERE id = ?1"),
        rusqlite::params![id, serde_json::to_vec(&v).unwrap()],
    )
    .unwrap();
}

#[test]
fn workspace_open_returns_the_tree_after_the_app_upgrade() {
    let e = env(false);
    let ws = e.workspace();
    let r = e
        .store
        .lifeapp_install_in(
            &LifeappInstall {
                app_id: "life-os".into(),
                answers: serde_json::Map::new(),
                mode: Mode::Quick,
                disabled_keys: vec![],
                workspace_id: ws.clone(),
                sample_data: false,
            },
            None,
            &emp_store::NoProgress,
        )
        .unwrap();
    // Make the hub look like a 0.3 install that was never upgraded: titled "Life OS" as generated.
    let hub = r.root_page_id.clone();
    let conn = e.db();
    patch(&conn, "pages", &hub, |v| v["title"] = json!("Life OS"));
    patch(&conn, "lifeapp_instances", &r.instance_id, |v| {
        v.as_object_mut().unwrap().remove("upgraded");
        v["fingerprints"][&hub]["title"] =
            json!(emp_store::lifeapps::build::fp::page("Life OS", None)["title"]);
    });
    drop(conn);

    // The first thing the app does after unlocking: the tree it gets already says "Tasks".
    let open = e.store.workspace_open(&ws).unwrap();
    let title = open
        .pages
        .iter()
        .find(|p| p.id == hub)
        .map(|p| p.title.clone());
    assert_eq!(title.as_deref(), Some("Tasks"));
    assert!(open.pages.iter().all(|p| p.title != "Life OS"));
    // Nothing is left for the explicit upgrade afterwards.
    assert_eq!(e.store.lifeapp_upgrade_all().unwrap(), 0);
}

#[test]
fn workspace_update_keeps_only_live_favourites_once() {
    let e = env(false);
    let ws = e.workspace();
    let a = e.page(None, "A");
    let b = e.page(None, "B");
    e.store.page_delete(std::slice::from_ref(&b)).unwrap();
    // A client writing back a list it still had in memory (with the page now in Trash, and a duplicate).
    e.store
        .workspace_update(
            &ws,
            WorkspacePatch {
                favorites: Some(vec![a.clone(), b.clone(), a.clone(), "no-such-page".into()]),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(
        e.store.workspace_get(&ws).unwrap().favorites,
        vec![a.clone()]
    );
    // Restoring the page doesn't bring the favourite back by itself; adding it again does.
    e.store.page_restore(std::slice::from_ref(&b)).unwrap();
    assert_eq!(
        e.store.workspace_open(&ws).unwrap().workspace.favorites,
        vec![a.clone()]
    );
    e.store
        .workspace_update(
            &ws,
            WorkspacePatch {
                favorites: Some(vec![b.clone(), a.clone()]),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(e.store.workspace_get(&ws).unwrap().favorites, vec![b, a]);
}
