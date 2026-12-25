//! What a person sees belongs to where they are: search and reminders of one workspace show nothing of another, a
//! deleted workspace leaves nothing behind, rows are found by their fields, and a column that changes type takes its
//! view filters with it.

mod common;

use std::collections::BTreeMap;

use common::{Env, T0, env};
use emp_store::NoProgress;
use emp_store::lifeapps::answers::Mode;
use emp_store::query::config::HasConfig;
use emp_store::query::model::*;
use emp_store::repo::lifeapps::LifeappInstall;
use emp_store::repo::reminders::{ReminderTarget, ReminderUpsert};
use serde_json::json;

const DAY: i64 = 86_400_000;

fn found(e: &Env, ws: Option<&str>, q: &str) -> Vec<String> {
    let hits = e.store.search_query_in(ws, q, None, 50, 1).unwrap().hits;
    let mut t: Vec<String> = hits.into_iter().map(|h| h.title).collect();
    t.sort();
    t
}

fn remind(e: &Env, kind: ReminderTarget, target: &str, text: &str) {
    e.store
        .reminder_upsert(ReminderUpsert {
            id: None,
            fire_at: T0 + DAY,
            target_kind: kind,
            target_id: target.into(),
            block_id: None,
            text: text.into(),
            anchor: None,
            repeat: None,
        })
        .unwrap();
}

fn reminders(e: &Env, ws: Option<&str>) -> Vec<String> {
    e.store
        .reminder_list_in(ws, T0, T0 + 7 * DAY)
        .unwrap()
        .into_iter()
        .map(|r| r.text)
        .collect()
}

/// A page, a database and a row about websites in `ws`: `(page, database, row)`.
fn furnish(e: &Env, ws: &str, tag: &str) -> (String, String, String) {
    let page = e
        .store
        .page_create(emp_store::model::PageCreate::new(
            ws,
            None,
            emp_store::model::PageKind::Doc,
            &format!("{tag} website"),
        ))
        .unwrap()
        .meta
        .id;
    let db = e
        .store
        .db_create(
            DbCreate::new(ws, None, &format!("{tag} tasks website")).with_properties(vec![
                PropertySpec::new("Name", PropType::Title),
                PropertySpec::new("Key", PropType::Secret),
            ]),
        )
        .unwrap();
    let title = db.schema.database.primary_prop_id.clone();
    let row = e
        .store
        .db_row_create(
            RowCreate::new(&db.page.id)
                .with(&title, CellValue::text(&format!("{tag} row website"))),
        )
        .unwrap()
        .id;
    let key = db.schema.property_named("Key").unwrap().id.clone();
    e.store
        .db_row_secret_set(
            &row,
            &key,
            &emp_crypto::SecretString::from(format!("{tag}-key")),
        )
        .unwrap();
    (page, db.page.id, row)
}

fn count(e: &Env, sql: &str) -> i64 {
    e.db().query_row(sql, [], |r| r.get(0)).unwrap()
}

#[test]
fn a_workspace_shows_only_its_own() {
    let e = env(true);
    let home = e.workspace();
    let work = e.store.workspace_create("Work", None).unwrap().id;
    let (hp, _, hr) = furnish(&e, &home, "Home");
    let (wp, _, wr) = furnish(&e, &work, "Work");
    e.store.search_reindex(&NoProgress).unwrap();
    e.store.db_index_rows().unwrap();

    let own = |t: &str| {
        vec![
            format!("{t} row website"),
            format!("{t} tasks website"),
            format!("{t} website"),
        ]
    };
    assert_eq!(found(&e, Some(&home), "website"), own("Home"));
    assert_eq!(found(&e, Some(&work), "website"), own("Work"));
    // Without a workspace everything is searched, as before.
    assert_eq!(found(&e, None, "website").len(), 6);

    remind(&e, ReminderTarget::Page, &hp, "home page");
    remind(&e, ReminderTarget::Row, &hr, "home row");
    remind(&e, ReminderTarget::Page, &wp, "work page");
    remind(&e, ReminderTarget::Row, &wr, "work row");
    remind(&e, ReminderTarget::Event, "uid@ics", "shared event");
    let mut got = reminders(&e, Some(&work));
    got.sort();
    assert_eq!(got, ["shared event", "work page", "work row"]);
    let mut got = reminders(&e, Some(&home));
    got.sort();
    assert_eq!(got, ["home page", "home row", "shared event"]);
    assert_eq!(reminders(&e, None).len(), 5);
}

#[test]
fn a_deleted_workspace_leaves_nothing_behind() {
    let e = env(true);
    let home = e.workspace();
    assert!(
        e.store.workspace_delete(&home).is_err(),
        "the only workspace stays"
    );
    let work = e.store.workspace_create("Work", None).unwrap().id;
    let (hp, ..) = furnish(&e, &home, "Home");
    let (wp, _, wr) = furnish(&e, &work, "Work");
    e.store
        .lifeapp_install_in(
            &LifeappInstall {
                app_id: "habits".into(),
                answers: serde_json::Map::new(),
                mode: Mode::Quick,
                disabled_keys: vec![],
                workspace_id: work.clone(),
                sample_data: false,
            },
            None,
            &NoProgress,
        )
        .unwrap();
    // The same picture in both workspaces is stored once; one is only in Work.
    let shared = b"\x89PNG\r\n\x1a\nshared";
    let blobs = || {
        walk(&e.vault_dir())
            .iter()
            .filter(|p| p.components().any(|c| c.as_os_str() == "assets"))
            .count()
    };
    let before = blobs();
    for ws in [&home, &work] {
        e.store
            .asset_import_bytes(ws, "a.png", "image/png", shared)
            .unwrap();
    }
    e.store
        .asset_import_bytes(&work, "b.png", "image/png", b"\x89PNG\r\n\x1a\nwork")
        .unwrap();
    assert_eq!(blobs(), before + 2);
    e.store.search_reindex(&NoProgress).unwrap();
    e.store.db_index_rows().unwrap();
    remind(&e, ReminderTarget::Page, &hp, "home page");
    remind(&e, ReminderTarget::Page, &wp, "work page");
    remind(&e, ReminderTarget::Row, &wr, "work row");
    assert_eq!(count(&e, "SELECT count(*) FROM secrets"), 2);

    e.store.workspace_delete(&work).unwrap();
    let names: Vec<String> = e
        .store
        .workspace_list()
        .unwrap()
        .into_iter()
        .map(|w| w.id)
        .collect();
    assert_eq!(names, std::slice::from_ref(&home));
    assert!(e.store.workspace_open(&work).is_err());
    assert!(e.store.workspace_delete(&work).is_err());
    assert_eq!(
        found(&e, None, "website"),
        ["Home row website", "Home tasks website", "Home website"]
    );
    assert_eq!(reminders(&e, None), ["home page"]);
    assert_eq!(count(&e, "SELECT count(*) FROM secrets"), 1);
    assert_eq!(count(&e, "SELECT count(*) FROM lifeapp_instances"), 0);
    assert_eq!(count(&e, "SELECT count(*) FROM reminders"), 1);
    assert_eq!(count(&e, "SELECT count(*) FROM assets"), 1);
    assert_eq!(
        count(
            &e,
            "SELECT count(*) FROM db_rows WHERE database_id NOT IN (SELECT id FROM pages)"
        ),
        0
    );
    assert_eq!(
        blobs(),
        before + 1,
        "the shared picture stays, the other goes"
    );
    // What stays still opens.
    assert_eq!(e.store.page_get(&hp).unwrap().meta.title, "Home website");
}

fn walk(dir: &std::path::Path) -> Vec<std::path::PathBuf> {
    let mut out = Vec::new();
    for f in std::fs::read_dir(dir).unwrap() {
        let p = f.unwrap().path();
        if p.is_dir() {
            out.extend(walk(&p));
        } else {
            out.push(p);
        }
    }
    out
}

/// A contact is found by its e-mail, a book by its tag; hidden columns and secrets stay out, and a database in Trash
/// takes its rows with it.
#[test]
fn rows_are_found_by_their_fields() {
    let e = env(true);
    let db = e
        .store
        .db_create(
            DbCreate::new(&e.workspace(), None, "People").with_properties(vec![
                PropertySpec::new("Name", PropType::Title),
                PropertySpec::new("Mail", PropType::Email),
                PropertySpec::new("Notes", PropType::Text),
                PropertySpec::new("Tags", PropType::MultiSelect).with_config(
                    json!({"options": [{"name": "Gardener", "color": "gray"}, {"name": "Climber", "color": "red"}]}),
                ),
                PropertySpec::new("Import", PropType::Text),
                PropertySpec::new("Pin", PropType::Secret),
            ]),
        )
        .unwrap();
    let id = |n: &str| db.schema.property_named(n).unwrap().id.clone();
    let tag = db.schema.property_named("Tags").unwrap().select_options()[0]
        .id
        .clone();
    e.store
        .db_property_update(
            &id("Import"),
            PropertyPatch {
                hidden: Some(true),
                ..PropertyPatch::default()
            },
        )
        .unwrap();
    let ada = e
        .store
        .db_row_create(
            RowCreate::new(&db.page.id)
                .with(&id("Name"), CellValue::text("Ada"))
                .with(
                    &id("Mail"),
                    CellValue::Email {
                        v: Some("ada@analytical.example".into()),
                    },
                )
                .with(
                    &id("Notes"),
                    CellValue::text("Met at the conversation class"),
                )
                .with(&id("Tags"), CellValue::Multi { v: vec![tag] })
                .with(&id("Import"), CellValue::text("zzimportid")),
        )
        .unwrap()
        .id;
    e.store
        .db_row_secret_set(
            &ada,
            &id("Pin"),
            &emp_crypto::SecretString::from("hushhush".to_owned()),
        )
        .unwrap();
    e.store.search_reindex(&NoProgress).unwrap();
    e.store.db_index_rows().unwrap();
    for q in ["analytical", "conversation", "gardener", "ada"] {
        assert_eq!(found(&e, None, q), ["Ada"], "{q}");
    }
    for q in ["climber", "zzimportid", "hushhush"] {
        assert_eq!(found(&e, None, q), Vec::<String>::new(), "{q}");
    }
    let hit = e
        .store
        .search_query("conversation", None, 5, 1)
        .unwrap()
        .hits
        .remove(0);
    assert_eq!(hit.block_id, None);
    assert!(hit.snippet.is_some());
    // An edit is searchable at once.
    e.store
        .db_rows_update(vec![RowUpdate {
            id: ada.clone(),
            values: BTreeMap::from([(id("Notes"), Some(CellValue::text("Plays the cello")))]),
            base_rev: None,
        }])
        .unwrap();
    assert_eq!(found(&e, None, "cello"), ["Ada"]);
    assert_eq!(found(&e, None, "conversation"), Vec::<String>::new());
    e.store
        .page_delete(std::slice::from_ref(&db.page.id))
        .unwrap();
    assert_eq!(found(&e, None, "cello"), Vec::<String>::new());
    e.store
        .page_restore(std::slice::from_ref(&db.page.id))
        .unwrap();
    assert_eq!(found(&e, None, "cello"), ["Ada"]);
    e.store
        .page_delete(std::slice::from_ref(&db.page.id))
        .unwrap();
    e.store
        .page_purge(std::slice::from_ref(&db.page.id))
        .unwrap();
    assert_eq!(found(&e, None, "cello"), Vec::<String>::new());
    assert_eq!(count(&e, "SELECT count(*) FROM secrets"), 0);
}

// ───────────────────────────────────────────────────────────────────────────── views and types

struct Stages {
    db: String,
    stage: Property,
    view: String,
}

fn stages(e: &Env, kind: PropType) -> Stages {
    let group = |g: &str| (kind == PropType::Status).then(|| g.to_owned());
    let db = e
        .store
        .db_create(
            DbCreate::new(&e.workspace(), None, "Deals").with_properties(vec![
                PropertySpec::new("Name", PropType::Title),
                PropertySpec::new("Stage", kind).with_config(json!({"options": [
                    {"name": "Lead", "color": "gray", "group": group("todo")},
                    {"name": "Won", "color": "green", "group": group("complete")},
                    {"name": "Lost", "color": "red", "group": group("complete")},
                ]})),
            ]),
        )
        .unwrap();
    let stage = db.schema.property_named("Stage").unwrap().clone();
    let title = db.schema.database.primary_prop_id.clone();
    for o in stage.select_options() {
        let v = match kind {
            PropType::Status => CellValue::Status {
                v: Some(o.id.clone()),
            },
            PropType::MultiSelect => CellValue::Multi {
                v: vec![o.id.clone()],
            },
            _ => CellValue::Select {
                v: Some(o.id.clone()),
            },
        };
        e.store
            .db_row_create(
                RowCreate::new(&db.page.id)
                    .with(&title, CellValue::text(&o.name))
                    .with(&stage.id, v),
            )
            .unwrap();
    }
    Stages {
        view: db.schema.views[0].id.clone(),
        db: db.page.id,
        stage,
    }
}

fn shown(e: &Env, s: &Stages) -> Vec<String> {
    let q = QueryRequest::new(&s.db, Some(&s.view), 50);
    let QueryResponse::Rows(page) = e.store.db_query(q).unwrap() else {
        panic!("unexpected notModified");
    };
    let title = &e
        .store
        .db_get_schema(&s.db)
        .unwrap()
        .database
        .primary_prop_id;
    page.rows
        .iter()
        .map(|r| emp_store::query::cells::plain_text(&r.values[title]))
        .collect()
}

fn filter_of(e: &Env, s: &Stages) -> Option<Filter> {
    e.store.db_get_schema(&s.db).unwrap().views[0]
        .filter
        .clone()
}

fn set_filter(e: &Env, s: &Stages, f: Filter) {
    e.store
        .db_view_update(
            &s.view,
            ViewPatch {
                filter: Some(Some(f)),
                ..ViewPatch::default()
            },
        )
        .unwrap();
}

/// "Stage is not Lost" shows the same deals after Stage becomes text, and again after the change is undone.
#[test]
fn filters_follow_a_column_that_changes_type() {
    for (kind, op, pick, want) in [
        (
            PropType::Select,
            FilterOp::Neq,
            &["Lost"][..],
            &["Lead", "Won"][..],
        ),
        (PropType::Select, FilterOp::Eq, &["Won"], &["Won"]),
        (
            PropType::Select,
            FilterOp::AnyOf,
            &["Won", "Lost"],
            &["Won", "Lost"],
        ),
        (
            PropType::Select,
            FilterOp::NoneOf,
            &["Won", "Lost"],
            &["Lead"],
        ),
        (
            PropType::MultiSelect,
            FilterOp::AnyOf,
            &["Won", "Lead"],
            &["Lead", "Won"],
        ),
        (
            PropType::MultiSelect,
            FilterOp::NoneOf,
            &["Won"],
            &["Lead", "Lost"],
        ),
    ] {
        let e = env(false);
        let s = stages(&e, kind);
        let ids: Vec<String> = pick
            .iter()
            .map(|n| {
                let o = s.stage.select_options();
                o.iter().find(|o| o.name == *n).unwrap().id.clone()
            })
            .collect();
        let value = if matches!(op, FilterOp::Eq | FilterOp::Neq) {
            json!(ids[0])
        } else {
            json!(ids)
        };
        // Beside another condition, two groups deep.
        let keep = Filter::cond("$created", FilterOp::NotEmpty, None);
        let cond = Filter::cond(&s.stage.id, op, Some(value));
        set_filter(
            &e,
            &s,
            Filter::And {
                and: vec![keep, cond],
            },
        );
        let before = filter_of(&e, &s);
        assert_eq!(shown(&e, &s), want, "{kind:?} {op:?}");
        e.store
            .db_property_convert(&s.stage.id, PropType::Text, None, &NoProgress)
            .unwrap();
        assert_eq!(shown(&e, &s), want, "{kind:?} {op:?} as text");
        let text = serde_json::to_string(&filter_of(&e, &s)).unwrap();
        assert!(ids.iter().all(|i| !text.contains(i.as_str())), "{text}");
        // Undo: the version made before the change.
        let v = e
            .store
            .version_list(&s.db, emp_store::model::VersionTargetKind::DbSchema)
            .unwrap()
            .remove(0);
        e.store.version_restore(&v.id).unwrap();
        assert_eq!(filter_of(&e, &s), before);
        assert_eq!(shown(&e, &s), want, "{kind:?} {op:?} undone");
    }
}

#[test]
fn a_status_group_filter_survives_and_text_finds_its_options_again() {
    let e = env(false);
    let s = stages(&e, PropType::Status);
    set_filter(
        &e,
        &s,
        Filter::cond(&s.stage.id, FilterOp::GroupEq, Some(json!("complete"))),
    );
    assert_eq!(shown(&e, &s), ["Won", "Lost"]);
    e.store
        .db_property_convert(&s.stage.id, PropType::Select, None, &NoProgress)
        .unwrap();
    assert_eq!(shown(&e, &s), ["Won", "Lost"]);
    e.store
        .db_property_convert(&s.stage.id, PropType::Text, None, &NoProgress)
        .unwrap();
    assert_eq!(shown(&e, &s), ["Won", "Lost"]);
    // "Stage contains os" has no meaning for a select: it goes, "is won" finds the new option.
    set_filter(
        &e,
        &s,
        Filter::And {
            and: vec![
                Filter::cond(&s.stage.id, FilterOp::Eq, Some(json!("won"))),
                Filter::cond(&s.stage.id, FilterOp::NotContains, Some(json!("zz"))),
            ],
        },
    );
    assert_eq!(shown(&e, &s), ["Won"]);
    let to = e
        .store
        .db_property_convert(&s.stage.id, PropType::Select, None, &NoProgress)
        .unwrap();
    assert_eq!(shown(&e, &s), ["Won"]);
    let won = to.select_options()[1].id.clone();
    assert_eq!(
        filter_of(&e, &s),
        Some(Filter::And {
            and: vec![Filter::cond(&to.id, FilterOp::Eq, Some(json!(won)))]
        })
    );
}

/// A table turned into a board or a calendar shows its rows at once.
#[test]
fn a_new_layout_comes_with_what_it_needs() {
    let e = env(false);
    let db = e
        .store
        .db_create(
            DbCreate::new(&e.workspace(), None, "Plan").with_properties(vec![
                PropertySpec::new("Name", PropType::Title),
                PropertySpec::new("Kind", PropType::Select),
                PropertySpec::new("State", PropType::Status),
                PropertySpec::new("Day", PropType::Date),
                PropertySpec::new("End", PropType::Date),
            ]),
        )
        .unwrap();
    let id = |n: &str| db.schema.property_named(n).unwrap().id.clone();
    let view = db.schema.views[0].id.clone();
    let to = |layout, patch: ViewPatch| {
        e.store
            .db_view_update(
                &view,
                ViewPatch {
                    layout: Some(layout),
                    ..patch
                },
            )
            .unwrap()
    };
    let v = to(Layout::Board, ViewPatch::default());
    assert_eq!(v.group_by.unwrap().prop, id("State"));
    let v = to(Layout::Calendar, ViewPatch::default());
    assert_eq!(v.calendar.unwrap().date_prop, id("Day"));
    // A choice made earlier, or in the same step, is kept.
    let own = CalendarSettings {
        date_prop: id("End"),
        show_weekends: false,
    };
    let patch = ViewPatch {
        calendar: Some(Some(own.clone())),
        ..ViewPatch::default()
    };
    to(Layout::Table, ViewPatch::default());
    assert_eq!(to(Layout::Calendar, patch).calendar, Some(own.clone()));
    to(Layout::Table, ViewPatch::default());
    assert_eq!(
        to(Layout::Calendar, ViewPatch::default()).calendar,
        Some(own)
    );
    let bare = e
        .store
        .db_create(
            DbCreate::new(&e.workspace(), None, "Bare").with_properties(vec![
                PropertySpec::new("Name", PropType::Title),
                PropertySpec::new("Done", PropType::Checkbox),
            ]),
        )
        .unwrap();
    let v = e
        .store
        .db_view_create(&bare.page.id, "Board", Layout::Board, None)
        .unwrap();
    assert_eq!(
        v.group_by.unwrap().prop,
        bare.schema.property_named("Done").unwrap().id
    );
}

/// The columns an app reads keep their types while the app has them.
#[test]
fn an_apps_columns_keep_their_type() {
    let e = env(false);
    let inst = e
        .store
        .lifeapp_install_in(
            &LifeappInstall {
                app_id: "life-os".into(),
                answers: serde_json::Map::new(),
                mode: Mode::Quick,
                disabled_keys: vec![],
                workspace_id: e.workspace(),
                sample_data: false,
            },
            None,
            &NoProgress,
        )
        .unwrap()
        .instance_id;
    let (db, status) = e
        .store
        .db_list(&e.workspace())
        .unwrap()
        .into_iter()
        .find_map(|m| {
            let s = e.store.db_get_schema(&m.id).unwrap();
            let p = s
                .properties
                .iter()
                .find(|p| p.role.as_deref() == Some("task.status"))?
                .clone();
            Some((m.id, p))
        })
        .unwrap();
    let err = e
        .store
        .db_property_convert(&status.id, PropType::Text, None, &NoProgress)
        .unwrap_err();
    assert!(err.to_string().contains("uses this"), "{err}");
    assert!(e.store.db_property_delete(&status.id, false).is_err());
    // A person's own column in the same database is theirs.
    let mine = e
        .store
        .db_property_create(&db, "Mine", PropType::Text, None, None)
        .unwrap();
    e.store
        .db_property_convert(&mine.id, PropType::Number, None, &NoProgress)
        .unwrap();
    e.store.db_property_delete(&mine.id, false).unwrap();
    // Without the app, so are the app's.
    e.store.lifeapp_uninstall(&inst, true).unwrap();
    e.store
        .db_property_convert(&status.id, PropType::Text, None, &NoProgress)
        .unwrap();
}

/// Money is in the workspace's currency until someone says otherwise; changing a column's currency takes its amounts
/// along.
#[test]
fn a_money_columns_currency() {
    let e = env(false);
    e.store
        .settings_set_vault(&json!({ "baseCurrency": "EUR" }))
        .unwrap();
    let db = e
        .store
        .db_create(
            DbCreate::new(&e.workspace(), None, "Costs").with_properties(vec![
                PropertySpec::new("Name", PropType::Title),
                PropertySpec::new("Cost", PropType::Money),
            ]),
        )
        .unwrap();
    let cost = db.schema.property_named("Cost").unwrap().clone();
    assert_eq!(cost.config["currency"], "EUR");
    let later = e
        .store
        .db_property_create(&db.page.id, "Later", PropType::Money, None, None)
        .unwrap();
    assert_eq!(later.config["currency"], "EUR");
    let row = e
        .store
        .db_row_create(RowCreate::new(&db.page.id).with(
            &cost.id,
            CellValue::Money {
                v: Some("5.00".into()),
                cur: "EUR".into(),
            },
        ))
        .unwrap();
    let set = |cfg: serde_json::Value| {
        e.store
            .db_property_update(
                &cost.id,
                PropertyPatch {
                    config: cfg.as_object().cloned(),
                    ..PropertyPatch::default()
                },
            )
            .map(|p| p.config["currency"].clone())
    };
    let cell = || {
        let r = e.store.db_row_get(&row.id).unwrap().row;
        serde_json::to_value(&r.values[&cost.id]).unwrap()
    };
    assert_eq!(set(json!({"currency": "gbp"})).unwrap(), "GBP");
    assert_eq!(cell(), json!({"t": "money", "v": "5.00", "cur": "GBP"}));
    assert!(set(json!({"currency": "£"})).is_err());
    // Where each row has its own currency, the column's is only the default for new ones.
    set(json!({"currency": "USD", "perRowCurrency": true})).unwrap();
    assert_eq!(cell()["cur"], "GBP");
}

/// Links past the first thousand rows are named by asking for them.
#[test]
fn linked_rows_are_named_by_id() {
    let e = env(false);
    let make = |t: &str, more: Vec<PropertySpec>| {
        let mut p = vec![PropertySpec::new("Name", PropType::Title)];
        p.extend(more);
        e.store
            .db_create(DbCreate::new(&e.workspace(), None, t).with_properties(p))
            .unwrap()
    };
    let people = make("People", vec![]);
    let title = people.schema.database.primary_prop_id.clone();
    let rows: Vec<BTreeMap<String, CellValue>> = (0..1_200)
        .map(|i| BTreeMap::from([(title.clone(), CellValue::text(&format!("Person {i}")))]))
        .collect();
    let mut ids = Vec::new();
    for c in rows.chunks(1_000) {
        ids.extend(
            e.store
                .db_rows_insert_bulk(&people.page.id, c.to_vec(), None)
                .unwrap(),
        );
    }
    let visits = make(
        "Visits",
        vec![
            PropertySpec::new("Who", PropType::Relation)
                .with_config(json!({"targetDatabaseId": people.page.id})),
        ],
    );
    let who = visits.schema.property_named("Who").unwrap().id.clone();
    let first = e.store.db_relation_options(&who, "", 1_000).unwrap();
    assert_eq!(first.len(), 1_000);
    let ask = [ids[1_199].clone(), "gone".to_owned(), ids[5].clone()];
    let mut got: Vec<String> = e
        .store
        .db_relation_titles(&who, &ask)
        .unwrap()
        .into_iter()
        .map(|o| o.title)
        .collect();
    got.sort();
    assert_eq!(got, ["Person 1199", "Person 5"]);
    let many = vec![String::new(); 501];
    assert!(e.store.db_relation_titles(&who, &many).is_err());
}

/// "edited:today" starts at the person's midnight: at 9 PM in New York it is already tomorrow in UTC.
#[test]
fn edited_today_is_the_persons_day() {
    let e = env(false);
    e.store
        .settings_set_vault(&json!({ "timezone": "America/New_York" }))
        .unwrap();
    let at = |s: &str| {
        let ms = chrono::DateTime::parse_from_rfc3339(s)
            .unwrap()
            .timestamp_millis();
        e.clock.0.store(ms, std::sync::atomic::Ordering::SeqCst);
    };
    at("2026-12-24T02:00:00Z"); // 9 PM on the 23rd
    e.page(None, "Plan yesterday");
    at("2026-12-24T15:00:00Z"); // 10 AM on the 24th
    e.page(None, "Plan today");
    e.store.search_reindex(&NoProgress).unwrap();
    at("2026-12-25T02:00:00Z"); // 9 PM on the 24th
    assert_eq!(found(&e, None, "plan edited:today"), ["Plan today"]);
    assert_eq!(found(&e, None, "plan edited:yesterday"), ["Plan yesterday"]);
    assert_eq!(
        found(&e, None, "plan edited:2026-12-23"),
        ["Plan yesterday"]
    );
    assert_eq!(found(&e, None, "plan edited:2d").len(), 2);
}
