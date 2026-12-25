//! Spreadsheets have a history: a change first keeps what was there, at most once an hour, and any version can be looked
//! at and brought back.

mod common;

use common::env;
use emp_sheets::{CellEdit, Rect};
use emp_store::model::VersionTargetKind;
use std::sync::atomic::Ordering;

const HOUR: i64 = 3_600_000;

fn put(e: &common::Env, sheet: &str, row: u32, col: u32, text: &str) {
    let edit = CellEdit {
        row,
        col,
        input: Some(text.into()),
    };
    e.store
        .sheet_set_cells(sheet, vec![edit], Rect::new(0, 0, 9, 9), None)
        .unwrap();
}

#[test]
fn a_change_keeps_what_was_there_once_an_hour() {
    let e = env(true);
    let ws = e.workspace();
    let made = e
        .store
        .sheet_workbook_create(&ws, None, "Budget", None)
        .unwrap();
    let (wb, sheet) = (made.page.id.clone(), made.sheets[0].id.clone());
    let list = || {
        e.store
            .version_list(&wb, VersionTargetKind::Workbook)
            .unwrap()
    };
    // An empty sheet has nothing to bring back.
    put(&e, &sheet, 0, 0, "1200");
    assert!(list().is_empty());
    e.clock.0.fetch_add(HOUR, Ordering::SeqCst);
    put(&e, &sheet, 0, 0, "1");
    put(&e, &sheet, 0, 1, "$5.50");
    assert_eq!(list().len(), 1, "one an hour, not one for each change");
    assert_eq!(list()[0].reason, "auto");
    // The next day: the wrong value typed yesterday can be taken back.
    e.clock.0.fetch_add(24 * HOUR, Ordering::SeqCst);
    put(&e, &sheet, 5, 5, "x");
    let all = list();
    assert_eq!(all.len(), 2);
    let newest = e.store.sheet_version_preview(&all[0].id, 0).unwrap();
    assert_eq!(newest.cells.d, ["1", "$5.50"]);
    assert_eq!((newest.rows, newest.cols), (1, 2));
    assert!(newest.styles.values().any(|s| s.num_fmt.is_some()));
    let oldest = e.store.sheet_version_preview(&all[1].id, 0).unwrap();
    assert_eq!(oldest.cells.d, ["1200"]);
    e.store.version_restore(&all[1].id).unwrap();
    assert_eq!(
        e.store.sheet_get_cell(&sheet, 0, 0).unwrap().display,
        "1200"
    );
    assert_eq!(e.store.sheet_get_cell(&sheet, 5, 5).unwrap().display, "");
    // Restoring kept today's sheet as well.
    let before = list()
        .into_iter()
        .find(|v| v.reason == "pre_restore")
        .unwrap();
    let was = e.store.sheet_version_preview(&before.id, 7).unwrap();
    assert!(was.cells.d.contains(&"x".to_owned()));
    // A page's version is not a spreadsheet.
    let page = e
        .store
        .version_create(&wb, VersionTargetKind::Workbook, "Mine")
        .unwrap();
    assert_eq!(page.label.as_deref(), Some("Mine"));
    assert!(e.store.sheet_version_preview("nope", 0).is_err());
}

#[test]
fn a_named_version_counts_as_the_last_one() {
    let e = env(false);
    let ws = e.workspace();
    let made = e
        .store
        .sheet_workbook_create(&ws, None, "Plan", None)
        .unwrap();
    let (wb, sheet) = (made.page.id.clone(), made.sheets[0].id.clone());
    put(&e, &sheet, 0, 0, "a");
    e.clock.0.fetch_add(2 * HOUR, Ordering::SeqCst);
    e.store
        .version_create(&wb, VersionTargetKind::Workbook, "Before the trip")
        .unwrap();
    put(&e, &sheet, 0, 0, "b");
    let list = e
        .store
        .version_list(&wb, VersionTargetKind::Workbook)
        .unwrap();
    assert_eq!(list.len(), 1);
}
