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

/// Records every store event, in order.
#[derive(Default)]
struct Recorder(parking_lot::Mutex<Vec<emp_store::StoreEvent>>);

impl emp_store::EventSink for Recorder {
    fn emit(&self, event: emp_store::StoreEvent) {
        self.0.lock().push(event);
    }
}

/// Recent pages (fix round 1, walk-plain#4 / walk-enc#6): a visit puts the page first with the time it was opened, for
/// any kind of page; `workspace_open` returns those times; opening the first page again within a minute writes
/// nothing; visits to pages in Trash and templates are not recorded; a page in Trash keeps its place until it is
/// purged; an unknown page is `NOT_FOUND`.
#[test]
fn visits_are_recorded_with_the_time_they_were_opened() {
    use emp_store::model::{PageFlags, PageMetaPatch};
    let e = env(false);
    let ws = e.workspace();
    let a = e.page(None, "Plan");
    let b = e.page(None, "Budget");
    let t = e.page(None, "Weekly template");
    e.store
        .page_update_meta(
            &t,
            PageMetaPatch {
                flags: Some(PageFlags {
                    template: Some(true),
                    ..Default::default()
                }),
                ..Default::default()
            },
        )
        .unwrap();
    e.advance(1_000);
    e.store.page_visited(&a).unwrap();
    e.advance(5_000);
    e.store.page_visited(&b).unwrap();
    e.store.page_visited(&t).unwrap();
    let open = e.store.workspace_open(&ws).unwrap();
    assert_eq!(&open.recents[..2], &[b.clone(), a.clone()]);
    assert!(
        !open.recents.contains(&t),
        "a template is not a recent page"
    );
    assert_eq!(open.recent_at.get(&b), Some(&(common::T0 + 6_000)));
    assert_eq!(open.recent_at.get(&a), Some(&(common::T0 + 1_000)));

    // The first page again within a minute: unchanged. Later: the time moves on.
    e.advance(10_000);
    e.store.page_visited(&b).unwrap();
    assert_eq!(
        e.store.workspace_open(&ws).unwrap().recent_at.get(&b),
        Some(&(common::T0 + 6_000))
    );
    e.advance(60_000);
    e.store.page_visited(&b).unwrap();
    assert_eq!(
        e.store.workspace_open(&ws).unwrap().recent_at.get(&b),
        Some(&(common::T0 + 76_000))
    );
    // Opening `a` again brings it back to the front.
    e.store.page_visited(&a).unwrap();
    assert_eq!(
        &e.store.workspace_open(&ws).unwrap().recents[..2],
        &[a.clone(), b.clone()]
    );

    // Trash: the page leaves the tree (Home and the pickers list only pages of the tree) but keeps its place and time
    // in the recents, as the open app's list does (review fix1-shell r2 #1: restored after a relaunch, it was missing
    // from Recent until the next one); a visit to it is not recorded.
    e.store.page_delete(std::slice::from_ref(&a)).unwrap();
    e.advance(5_000);
    e.store.page_visited(&a).unwrap();
    let open = e.store.workspace_open(&ws).unwrap();
    assert!(
        open.pages.iter().all(|p| p.id != a),
        "a page in Trash is not in the tree"
    );
    assert_eq!(&open.recents[..2], &[a.clone(), b.clone()]);
    assert_eq!(open.recent_at.get(&a), Some(&(common::T0 + 76_000)));

    // Restored (review fix1-shell #5), in this session or after a relaunch alike: back in its place with the time it
    // was last opened.
    e.store.page_restore(std::slice::from_ref(&a)).unwrap();
    let open = e.store.workspace_open(&ws).unwrap();
    assert_eq!(&open.recents[..2], &[a.clone(), b.clone()]);
    assert_eq!(open.recent_at.get(&a), Some(&(common::T0 + 76_000)));

    // Purged: gone for good, even if a page with that id came back.
    e.store.page_delete(std::slice::from_ref(&a)).unwrap();
    e.store.page_purge(std::slice::from_ref(&a)).unwrap();
    let open = e.store.workspace_open(&ws).unwrap();
    assert!(!open.recents.contains(&a));
    assert_eq!(open.recents.first(), Some(&b));
    assert_eq!(e.store.page_visited(&a).unwrap_err().code(), "NOT_FOUND");

    let err = e.store.page_visited("no-such-page").unwrap_err();
    assert_eq!(err.code(), "NOT_FOUND");
}

/// A spreadsheet edit moves the workbook page's edited time, and the tree hears it (review fix1-shell #2): project
/// contents, the top bar and Home's Recent show the time of the edit, as they do after a document save.
#[test]
fn a_spreadsheet_edit_sends_the_new_edited_time_to_the_tree() {
    use std::sync::Arc;
    use std::sync::atomic::AtomicI64;

    use emp_sheets::{CellEdit, Rect};
    use emp_store::model::AutoLock;
    use emp_store::{CreateOptions, Store, StoreEvent};

    let dir = tempfile::tempdir().unwrap();
    let clock = Arc::new(common::ManualClock(AtomicI64::new(common::T0)));
    let events = Arc::new(Recorder::default());
    let mut opts = common::options(dir.path(), &clock);
    opts.events = events.clone();
    let store = Store::create(
        dir.path(),
        CreateOptions {
            password: None,
            kdf: emp_crypto::KdfParams::INSECURE_TEST,
            auto_lock: AutoLock::default(),
            workspace_name: Some("Personal".into()),
        },
        opts,
    )
    .unwrap()
    .store;
    let ws = store.workspace_list().unwrap().remove(0).id;
    let wb = store
        .sheet_workbook_create(&ws, None, "Plot costs", None)
        .unwrap();
    let before = store.page_get(&wb.page.id).unwrap().meta.updated_at;
    events.0.lock().clear();
    let visible = Rect {
        r0: 0,
        c0: 0,
        r1: 20,
        c1: 5,
    };
    store
        .sheet_set_cells(
            &wb.sheets[0].id,
            vec![CellEdit {
                row: 0,
                col: 0,
                input: Some("12".into()),
            }],
            visible,
            None,
        )
        .unwrap();
    let after = store.page_get(&wb.page.id).unwrap().meta.updated_at;
    let seen = std::mem::take(&mut *events.0.lock());
    let sent = seen.iter().find_map(|e| match e {
        StoreEvent::TreeChanged {
            workspace_id,
            upserted,
            removed,
        } if *workspace_id == ws && removed.is_empty() => upserted
            .iter()
            .find(|m| m.id == wb.page.id)
            .map(|m| m.updated_at),
        _ => None,
    });
    assert_eq!(
        sent,
        Some(after),
        "no TreeChanged with the workbook's new edited time: {seen:?}"
    );
    assert!(after >= before);
}

/// A change to a database's rows or columns moves the database page's edited time, and the tree hears it (review
/// fix1-shell r2 #2: after a new row the project's Contents still said "Edited 2m ago"), as a document save or a
/// spreadsheet edit does. How it is shown (a view's sort) is not an edit.
#[test]
fn a_database_row_or_column_change_sends_the_new_edited_time_to_the_tree() {
    use std::sync::Arc;
    use std::sync::atomic::{AtomicI64, Ordering};

    use emp_store::model::AutoLock;
    use emp_store::query::model::{
        CellValue, DbCreate, PropType, RowCreate, RowUpdate, Sort, SortDir, ViewPatch,
    };
    use emp_store::{CreateOptions, Store, StoreEvent};

    let dir = tempfile::tempdir().unwrap();
    let clock = Arc::new(common::ManualClock(AtomicI64::new(common::T0)));
    let events = Arc::new(Recorder::default());
    let mut opts = common::options(dir.path(), &clock);
    opts.events = events.clone();
    let store = Store::create(
        dir.path(),
        CreateOptions {
            password: None,
            kdf: emp_crypto::KdfParams::INSECURE_TEST,
            auto_lock: AutoLock::default(),
            workspace_name: Some("Personal".into()),
        },
        opts,
    )
    .unwrap()
    .store;
    let ws = store.workspace_list().unwrap().remove(0).id;
    let created = store
        .db_create(DbCreate::new(&ws, None, "Seed tracker"))
        .unwrap();
    let db = created.page.id.clone();
    let title = created
        .schema
        .properties
        .iter()
        .find(|p| p.kind == PropType::Title)
        .unwrap()
        .id
        .clone();
    let edited = || store.page_get(&db).unwrap().meta.updated_at;
    // The `TreeChanged` time this database's page was sent with since the last call, if any.
    let sent = || {
        let seen = std::mem::take(&mut *events.0.lock());
        seen.iter().rev().find_map(|e| match e {
            StoreEvent::TreeChanged {
                workspace_id,
                upserted,
                ..
            } if *workspace_id == ws => upserted.iter().find(|m| m.id == db).map(|m| m.updated_at),
            _ => None,
        })
    };
    let tick = |ms: i64| clock.0.fetch_add(ms, Ordering::SeqCst) + ms;

    // A new row.
    let now = tick(120_000);
    events.0.lock().clear();
    let row = store
        .db_row_create(RowCreate::new(&db).with(&title, CellValue::text("Tomato seeds")))
        .unwrap();
    assert_eq!(edited(), now, "a new row moves the edited time");
    assert_eq!(sent(), Some(now), "the tree hears of the new row");

    // An edited value.
    let now = tick(60_000);
    let mut values = std::collections::BTreeMap::new();
    values.insert(title.clone(), Some(CellValue::text("Tomato seeds, early")));
    store
        .db_rows_update(vec![RowUpdate {
            id: row.id.clone(),
            values,
            base_rev: None,
        }])
        .unwrap();
    assert_eq!(edited(), now);
    assert_eq!(sent(), Some(now));

    // A new column.
    let now = tick(60_000);
    store
        .db_property_create(&db, "Sown", PropType::Date, None, None)
        .unwrap();
    assert_eq!(edited(), now);
    assert_eq!(sent(), Some(now));

    // A deleted and a restored row.
    let now = tick(60_000);
    store.db_rows_delete(std::slice::from_ref(&row.id)).unwrap();
    assert_eq!((edited(), sent()), (now, Some(now)));
    let now = tick(60_000);
    store
        .db_rows_restore(std::slice::from_ref(&row.id))
        .unwrap();
    assert_eq!((edited(), sent()), (now, Some(now)));

    // Sorting a view changes how it shows, not what it holds.
    tick(60_000);
    let view = store.db_get_schema(&db).unwrap().views[0].id.clone();
    store
        .db_view_update(
            &view,
            ViewPatch {
                sorts: Some(vec![Sort {
                    prop: title.clone(),
                    dir: SortDir::Asc,
                }]),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(edited(), now, "a view change is not an edit");
    assert_eq!(sent(), None);
}

/// A document save moves the page's edited time, and the tree hears it (fix round 1, walk-plain#5 / walk-enc#16): the
/// save sends `TreeChanged` with the page's new meta before `PageChanged`.
#[test]
fn a_document_save_sends_the_new_edited_time_to_the_tree_first() {
    use std::sync::Arc;
    use std::sync::atomic::AtomicI64;

    use emp_store::model::{AutoLock, DocOwnerKind};
    use emp_store::{CreateOptions, Store, StoreEvent};

    let dir = tempfile::tempdir().unwrap();
    let clock = Arc::new(common::ManualClock(AtomicI64::new(common::T0)));
    let events = Arc::new(Recorder::default());
    let mut opts = common::options(dir.path(), &clock);
    opts.events = events.clone();
    let store = Store::create(
        dir.path(),
        CreateOptions {
            password: None,
            kdf: emp_crypto::KdfParams::INSECURE_TEST,
            auto_lock: AutoLock::default(),
            workspace_name: Some("Personal".into()),
        },
        opts,
    )
    .unwrap()
    .store;
    let ws = store.workspace_list().unwrap().remove(0).id;
    let page = store
        .page_create(emp_store::model::PageCreate::new(
            &ws,
            None,
            emp_store::model::PageKind::Doc,
            "Seed list",
        ))
        .unwrap()
        .meta;
    clock
        .0
        .fetch_add(90_000, std::sync::atomic::Ordering::SeqCst);
    events.0.lock().clear();
    let rev = store.page_get(&page.id).unwrap().doc_rev;
    store
        .page_save_doc(
            &page.id,
            DocOwnerKind::Page,
            common::doc_of(&["Tomatoes"]),
            rev,
        )
        .unwrap();
    let seen = std::mem::take(&mut *events.0.lock());
    let tree = seen.iter().position(|e| {
        matches!(e, StoreEvent::TreeChanged { upserted, .. }
            if upserted.iter().any(|m| m.id == page.id && m.updated_at == common::T0 + 90_000))
    });
    let changed = seen.iter().position(
        |e| matches!(e, StoreEvent::PageChanged { id, doc_rev: Some(_), .. } if *id == page.id),
    );
    let (Some(tree), Some(changed)) = (tree, changed) else {
        panic!("no TreeChanged with the new edited time, or no PageChanged: {seen:?}");
    };
    assert!(tree < changed, "TreeChanged must come before PageChanged");
}

/// Getting Started ticking an item the person did elsewhere (review fix1-shell r4 #2: after a lock, or a heading added
/// with `/` in another page, Getting Started jumped to the top of Home's Recent with "just now") ticks the to-do but
/// keeps the page's edited time: Home orders Recent by the later of opened and edited, and the person neither opened
/// nor edited it. The page still hears of the new document (`PageChanged` with its rev); the tree hears nothing,
/// because no time moved. A save by the person still moves the time.
#[test]
fn a_getting_started_tick_keeps_the_page_edited_time() {
    use std::sync::Arc;
    use std::sync::atomic::{AtomicI64, Ordering};

    use emp_store::model::{AutoLock, DocOwnerKind};
    use emp_store::{CreateOptions, Store, StoreEvent};

    let dir = tempfile::tempdir().unwrap();
    let clock = Arc::new(common::ManualClock(AtomicI64::new(common::T0)));
    let events = Arc::new(Recorder::default());
    let mut opts = common::options(dir.path(), &clock);
    opts.events = events.clone();
    opts.starter_tour = true;
    let store = Store::create(
        dir.path(),
        CreateOptions {
            password: None,
            kdf: emp_crypto::KdfParams::INSECURE_TEST,
            auto_lock: AutoLock::default(),
            workspace_name: Some("Personal".into()),
        },
        opts,
    )
    .unwrap()
    .store;
    let ws = store.workspace_list().unwrap().remove(0).id;
    let gs = store.getting_started_state().unwrap().unwrap().page_id;
    let checked = |store: &Store| {
        let doc = store.page_get(&gs).unwrap().doc.unwrap();
        let mut out = Vec::new();
        emp_store::doc::walk::for_each_block(&doc, &mut |b| {
            if b.content.kind == "todoItem" {
                out.push(b.content.attr("checked") == Some(&json!(true)));
            }
        });
        out
    };
    let before = store.page_get(&gs).unwrap();
    assert!(checked(&store).iter().all(|c| !c));

    // Two minutes later the person writes a document elsewhere ("Write a document" ticks) and adds a block with `/`
    // there ("Add a heading, list or table" ticks).
    clock.0.fetch_add(120_000, Ordering::SeqCst);
    events.0.lock().clear();
    store
        .page_create(emp_store::model::PageCreate::new(
            &ws,
            None,
            emp_store::model::PageKind::Doc,
            "Note 4",
        ))
        .unwrap();
    store
        .kv_set("ui.editor", "slashRecent", json!(["heading"]))
        .unwrap();
    let after = store.page_get(&gs).unwrap();
    assert_eq!(&checked(&store)[..2], &[true, true], "both items ticked");
    assert!(after.doc_rev > before.doc_rev, "the document changed");
    assert_eq!(
        after.meta.updated_at, before.meta.updated_at,
        "a tick by the app is not an edit by the person"
    );
    let tree_meta = store
        .workspace_open(&ws)
        .unwrap()
        .pages
        .into_iter()
        .find(|p| p.id == gs)
        .unwrap();
    assert_eq!(tree_meta.updated_at, before.meta.updated_at);
    let seen = std::mem::take(&mut *events.0.lock());
    assert!(
        seen.iter()
            .any(|e| matches!(e, StoreEvent::PageTicked { id, .. } if *id == gs)),
        "an open Getting Started page hears of the tick: {seen:?}"
    );
    assert!(
        !seen
            .iter()
            .any(|e| matches!(e, StoreEvent::TreeChanged { upserted, .. }
            if upserted.iter().any(|m| m.id == gs))),
        "nothing moved for the tree: {seen:?}"
    );

    // The person's own save of Getting Started is an edit.
    clock.0.fetch_add(60_000, Ordering::SeqCst);
    let rev = store.page_get(&gs).unwrap().doc_rev;
    store
        .page_save_doc(&gs, DocOwnerKind::Page, common::doc_of(&["Mine now"]), rev)
        .unwrap();
    assert_eq!(
        store.page_get(&gs).unwrap().meta.updated_at,
        common::T0 + 180_000
    );
}

/// r4-sh-gsconflict: a newcomer does what Getting Started says on the page itself (type `/` on an empty line, pick
/// Heading 1, keep typing). The slash pick ticks "Add a heading, list or table" while the editor still holds unsaved
/// typing based on the rev before the tick. That save must not fail with a conflict: it is saved on top of the tick,
/// with the to-do ticked in it, and the tick's event names the to-do and the rev it was made on. A save based on a rev
/// that something other than a tick changed is still a conflict.
#[test]
fn a_getting_started_tick_never_conflicts_with_typing_on_the_page() {
    use std::sync::Arc;
    use std::sync::atomic::AtomicI64;

    use emp_store::model::{AutoLock, DocOwnerKind, TipTapDoc, TipTapNode};
    use emp_store::{CreateOptions, Store, StoreError, StoreEvent};

    let dir = tempfile::tempdir().unwrap();
    let clock = Arc::new(common::ManualClock(AtomicI64::new(common::T0)));
    let events = Arc::new(Recorder::default());
    let mut opts = common::options(dir.path(), &clock);
    opts.events = events.clone();
    opts.starter_tour = true;
    let store = Store::create(
        dir.path(),
        CreateOptions {
            password: None,
            kdf: emp_crypto::KdfParams::INSECURE_TEST,
            auto_lock: AutoLock::default(),
            workspace_name: Some("Personal".into()),
        },
        opts,
    )
    .unwrap()
    .store;
    let tour = store.getting_started_state().unwrap().unwrap();
    let gs = tour.page_id.clone();
    let slash_todo = tour.items["try_slash"].clone();
    let palette_todo = tour.items["open_palette"].clone();
    let is_checked = |doc: &TipTapDoc, block: &str| {
        let mut out = None;
        emp_store::doc::walk::for_each_block(doc, &mut |b| {
            if b.id == block {
                out = Some(b.content.attr("checked") == Some(&json!(true)));
            }
        });
        out
    };
    let text_of = |doc: &TipTapDoc| serde_json::to_string(doc).unwrap();
    // The editor's copy: the page as opened, plus a heading the person is typing (not saved yet).
    let typed = |base: &TipTapDoc, text: &str| {
        let mut doc = base.clone();
        let heading = TipTapNode::new("heading")
            .with_attr("level", json!(1))
            .with_content(vec![TipTapNode::text(text)]);
        let block = emp_store::doc::schema::container(heading, None).unwrap();
        doc.content[0]
            .content
            .get_or_insert_with(Vec::new)
            .push(block);
        doc
    };

    let opened = store.page_get(&gs).unwrap();
    let base = opened.doc_rev;
    let draft = typed(opened.doc.as_ref().unwrap(), "My plan");
    events.0.lock().clear();

    // The slash pick ticks the to-do while the draft is unsaved.
    store
        .kv_set("ui.editor", "slashRecent", json!(["heading"]))
        .unwrap();
    let ticked = store.page_get(&gs).unwrap();
    assert_eq!(ticked.doc_rev, base + 1, "the tick saved the page");
    let seen = std::mem::take(&mut *events.0.lock());
    assert!(
        seen.iter().any(
            |e| matches!(e, StoreEvent::PageTicked { id, base_rev, doc_rev, ticked }
            if *id == gs && *base_rev == base && *doc_rev == base + 1 && *ticked == slash_todo)
        ),
        "the tick's event names the to-do and the rev it was made on: {seen:?}"
    );
    assert!(
        !seen
            .iter()
            .any(|e| matches!(e, StoreEvent::PageChanged { id, .. } if *id == gs)),
        "one event for the tick: {seen:?}"
    );

    // The editor saves its draft on the rev it had: saved on top of the tick, typing kept, to-do ticked.
    let rev = store
        .page_save_doc(&gs, DocOwnerKind::Page, draft.clone(), base)
        .expect("a save behind only a tick is not a conflict");
    assert_eq!(rev, base + 2);
    let saved = store.page_get(&gs).unwrap();
    assert_eq!(saved.doc_rev, base + 2);
    let saved_doc = saved.doc.unwrap();
    assert!(
        text_of(&saved_doc).contains("My plan"),
        "the typing is saved"
    );
    assert_eq!(
        is_checked(&saved_doc, &slash_todo),
        Some(true),
        "the to-do stays ticked"
    );
    let seen = std::mem::take(&mut *events.0.lock());
    assert!(
        seen.iter().any(
            |e| matches!(e, StoreEvent::PageChanged { id, doc_rev: Some(r), .. } if *id == gs && *r == base + 2)
        ),
        "the person's save is a normal change: {seen:?}"
    );

    // Two more: Ctrl+K ticks "Find anything" while the next draft (based on the saved rev) is unsaved.
    let draft2 = typed(&saved_doc, "and keep typing");
    store
        .kv_set("ui.gettingStarted", "open_palette", json!(true))
        .unwrap();
    let rev2 = store
        .page_save_doc(&gs, DocOwnerKind::Page, draft2, base + 2)
        .expect("behind only a tick again");
    assert_eq!(rev2, base + 4);
    let doc2 = store.page_get(&gs).unwrap().doc.unwrap();
    assert!(text_of(&doc2).contains("and keep typing"));
    assert_eq!(is_checked(&doc2, &slash_todo), Some(true));
    assert_eq!(is_checked(&doc2, &palette_todo), Some(true));

    // Another window saved the page: a save based on the rev before that is a real conflict, tick or not.
    store
        .page_save_doc(
            &gs,
            DocOwnerKind::Page,
            common::doc_of(&["Elsewhere"]),
            rev2,
        )
        .unwrap();
    let err = store
        .page_save_doc(&gs, DocOwnerKind::Page, typed(&doc2, "late"), rev2)
        .unwrap_err();
    assert!(
        matches!(err, StoreError::Conflict { current_rev } if current_rev == rev2 + 1),
        "{err:?}"
    );
    // A save from before both the tick and the person's own save is a conflict too.
    let err = store
        .page_save_doc(&gs, DocOwnerKind::Page, draft, base)
        .unwrap_err();
    assert!(matches!(err, StoreError::Conflict { .. }), "{err:?}");
}
