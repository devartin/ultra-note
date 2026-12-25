//! Workbooks: engine persistence in sheets / bands, tile reads, edits, undo and structural commands.

mod common;

use common::{PASSWORD, contains, env, pw};
use emp_sheets::{Axis, CellEdit, ClearWhat, Rect};
use emp_store::StoreError;

fn edit(row: u32, col: u32, input: &str) -> CellEdit {
    CellEdit {
        row,
        col,
        input: Some(input.into()),
    }
}

fn rect(r0: u32, c0: u32, r1: u32, c1: u32) -> Rect {
    Rect { r0, c0, r1, c1 }
}

fn display_at(cells: &emp_sheets::PackedCells, r: u32, c: u32) -> Option<String> {
    (0..cells.len())
        .find(|&i| cells.r[i] == r && cells.c[i] == c)
        .map(|i| cells.d[i].clone())
}

#[test]
fn edits_persist_across_lock_and_tiles_read_bands() {
    let e = env(true);
    let ws = e.workspace();
    let wb = e
        .store
        .sheet_workbook_create(&ws, None, "Budget", None)
        .unwrap();
    assert_eq!(wb.sheets.len(), 1);
    let sheet = wb.sheets[0].id.clone();
    let r = e
        .store
        .sheet_set_cells(
            &sheet,
            vec![
                edit(0, 0, "10"),
                edit(1, 0, "32"),
                edit(2, 0, "=SUM(A1:A2)"),
                edit(300, 1, "far away"),
                edit(3, 0, "=SUM("),
            ],
            rect(0, 0, 50, 10),
            None,
        )
        .unwrap();
    assert_eq!(display_at(&r.changed, 2, 0).as_deref(), Some("42"));
    assert_eq!(r.errors.as_ref().map(Vec::len), Some(1));
    let rev1 = r.rev;
    let r = e
        .store
        .sheet_set_cells(&sheet, vec![edit(0, 0, "20")], rect(0, 0, 50, 10), None)
        .unwrap();
    assert!(r.rev > rev1);
    assert_eq!(display_at(&r.changed, 2, 0).as_deref(), Some("52"));
    // Two bands on disk, encrypted.
    let conn = e.db();
    let n: i64 = conn
        .query_row(
            "SELECT count(*) FROM sheet_bands WHERE sheet_id = ?1",
            [&sheet],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(n, 2);
    let raw: Vec<u8> = conn
        .query_row(
            "SELECT payload FROM sheet_bands WHERE sheet_id = ?1 AND band = 1",
            [&sheet],
            |r| r.get(0),
        )
        .unwrap();
    assert!(!contains(&raw, b"far away"));
    // Lock + unlock: a fresh engine loads from disk.
    e.store.lock().unwrap();
    e.store.unlock(&pw(PASSWORD)).unwrap();
    let t = e.store.sheet_get_range(&sheet, rect(0, 0, 400, 5)).unwrap();
    assert_eq!(display_at(&t.data.cells, 2, 0).as_deref(), Some("52"));
    assert_eq!(
        display_at(&t.data.cells, 300, 1).as_deref(),
        Some("far away")
    );
    let cell = e.store.sheet_get_cell(&sheet, 2, 0).unwrap();
    assert_eq!(cell.input, "=SUM(A1:A2)");
    // Undo after reload works within the new session's engine; undo the next edit.
    e.store
        .sheet_set_cells(&sheet, vec![edit(1, 0, "0")], rect(0, 0, 10, 10), None)
        .unwrap();
    assert_eq!(e.store.sheet_get_cell(&sheet, 2, 0).unwrap().display, "20");
    let changed = e.store.sheet_undo(&wb.page.id).unwrap();
    assert_eq!(changed, vec![sheet.clone()]);
    assert_eq!(e.store.sheet_get_cell(&sheet, 2, 0).unwrap().display, "52");
    e.store.sheet_redo(&wb.page.id).unwrap();
    assert_eq!(e.store.sheet_get_cell(&sheet, 2, 0).unwrap().display, "20");
    // Clearing the far band deletes its row.
    e.store
        .sheet_clear(&sheet, vec![rect(300, 1, 300, 1)], ClearWhat::All)
        .unwrap();
    let conn = e.db();
    let n: i64 = conn
        .query_row(
            "SELECT count(*) FROM sheet_bands WHERE sheet_id = ?1",
            [&sheet],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(n, 1);
}

#[test]
fn sheets_structure_and_exports() {
    let e = env(false);
    let ws = e.workspace();
    let wb = e
        .store
        .sheet_workbook_create(&ws, None, "Model", None)
        .unwrap();
    let id = wb.page.id.clone();
    let s1 = wb.sheets[0].id.clone();
    let s2 = e.store.sheet_add(&id, Some("Inputs"), None, None).unwrap();
    e.store
        .sheet_set_cells(&s2.id, vec![edit(0, 0, "5")], rect(0, 0, 5, 5), None)
        .unwrap();
    e.store
        .sheet_set_cells(
            &s1,
            vec![edit(0, 0, "=Inputs!A1*2")],
            rect(0, 0, 5, 5),
            None,
        )
        .unwrap();
    assert_eq!(e.store.sheet_get_cell(&s1, 0, 0).unwrap().display, "10");
    // A change on another sheet shows up as a dirty rect.
    let r = e
        .store
        .sheet_set_cells(&s2.id, vec![edit(0, 0, "7")], rect(0, 0, 5, 5), None)
        .unwrap();
    assert!(r.dirty_rects.iter().any(|d| d.sheet_id == s1));
    // Reorder, rename, named ranges.
    let m = e.store.sheet_reorder(&s2.id, Some(&s1), None).unwrap();
    let info = e.store.sheet_workbook_get(&id).unwrap();
    assert_eq!(info.sheets[0].id, s2.id);
    assert_eq!(info.sheets[0].sort_key, m.sort_key);
    e.store
        .sheet_update(
            &s2.id,
            emp_store::repo::sheets::SheetPatch {
                name: Some("Assumptions".into()),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(
        e.store.sheet_get_cell(&s1, 0, 0).unwrap().input,
        "=Assumptions!A1*2"
    );
    e.store
        .sheet_named_range_set(&id, "Rate", Some("Assumptions!$A$1"))
        .unwrap();
    assert_eq!(
        e.store.sheet_workbook_get(&id).unwrap().named_ranges.len(),
        1
    );
    // Insert a row above: references move.
    e.store.sheet_insert(&s2.id, Axis::Rows, 0, 1).unwrap();
    assert_eq!(
        e.store.sheet_get_cell(&s1, 0, 0).unwrap().input,
        "=Assumptions!A2*2"
    );
    // Find, eval, lint, export.
    let hits = e.store.sheet_find(&id, "7", false, true, false).unwrap();
    assert_eq!(hits.len(), 1);
    assert_eq!(
        e.store
            .sheet_eval(Some(&id), Some(&s1), "=A1+1")
            .unwrap()
            .display,
        "15"
    );
    assert_eq!(e.store.sheet_eval(None, None, "=1+2").unwrap().display, "3");
    let _ = e.store.sheet_lint(&id).unwrap();
    let xlsx = e.store.sheet_export(&id, "xlsx", None).unwrap();
    assert!(xlsx.starts_with(b"PK"));
    let csv = e.store.sheet_export(&id, "csv", Some(&s1)).unwrap();
    assert!(String::from_utf8(csv).unwrap().starts_with("14"));
    // Remove a sheet: rows go away.
    e.store.sheet_remove(&s2.id).unwrap();
    let conn = e.db();
    let n: i64 = conn
        .query_row(
            "SELECT count(*) FROM sheets WHERE workbook_id = ?1",
            [&id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(n, 1);
    assert!(e.store.sheet_remove(&s1).is_err());
    // Reopen the vault from disk: still consistent.
    let mut e = e;
    e.reopen();
    e.store.unlock_device().unwrap();
    let info = e.store.sheet_workbook_get(&id).unwrap();
    assert_eq!(info.sheets.len(), 1);
    assert_eq!(e.store.sheet_get_cell(&s1, 0, 0).unwrap().display, "#REF!");
}

/// Round 2A-2 x1: purging a workbook drops its cached engine, so the workbook reads as gone everywhere (before, the
/// engine kept answering `sheet_workbook_get` while `sheet_get_range` found no sheet). Trash keeps it readable.
#[test]
fn purging_a_workbook_drops_its_cached_engine() {
    let e = env(false);
    let ws = e.workspace();
    let wb = e
        .store
        .sheet_workbook_create(&ws, None, "Purged", None)
        .unwrap();
    let id = wb.page.id.clone();
    let sheet = wb.sheets[0].id.clone();
    e.store
        .sheet_set_cells(&sheet, vec![edit(0, 0, "7")], rect(0, 0, 10, 10), None)
        .unwrap();
    // A second workbook stays cached and readable throughout.
    let other = e
        .store
        .sheet_workbook_create(&ws, None, "Kept", None)
        .unwrap();
    assert!(e.store.sheet_workbook_get(&other.page.id).is_ok());
    // In Trash: still readable (Trash previews it; restoring brings it back unchanged).
    e.store.page_delete(std::slice::from_ref(&id)).unwrap();
    assert_eq!(e.store.sheet_workbook_get(&id).unwrap().sheets.len(), 1);
    assert_eq!(e.store.sheet_get_cell(&sheet, 0, 0).unwrap().display, "7");
    // Purged: gone for every command, not served from memory.
    e.store.page_purge(std::slice::from_ref(&id)).unwrap();
    assert!(e.store.sheet_workbook_get(&id).is_err());
    assert!(e.store.sheet_get_range(&sheet, rect(0, 0, 5, 5)).is_err());
    assert!(
        e.store
            .sheet_set_cells(&sheet, vec![edit(1, 0, "8")], rect(0, 0, 10, 10), None)
            .is_err()
    );
    assert!(e.store.sheet_undo(&id).is_err());
    assert_eq!(
        e.store
            .sheet_workbook_get(&other.page.id)
            .unwrap()
            .sheets
            .len(),
        1
    );
}

/// `sheet_chart_move` writes new cells for one or more charts in one undo step, kept across a lock, and refuses a
/// chart that is gone (fix round 2B: every move in the webview goes through it, so a move never brings back a chart
/// deleted in another window).
#[test]
fn charts_move_together_in_one_undo_step() {
    let e = env(true);
    let ws = e.workspace();
    let wb = e
        .store
        .sheet_workbook_create(&ws, None, "Stacked", None)
        .unwrap();
    let id = wb.page.id.clone();
    let sheet = wb.sheets[0].id.clone();
    e.store
        .sheet_set_cells(
            &sheet,
            vec![
                edit(0, 0, "Region"),
                edit(0, 1, "Amount"),
                edit(1, 0, "North"),
                edit(1, 1, "5"),
            ],
            rect(0, 0, 10, 10),
            None,
        )
        .unwrap();
    for (cid, r0) in [("top", 1), ("under", 14)] {
        e.store
            .sheet_chart_set(
                &sheet,
                serde_json::json!({ "id": cid, "spec": { "type": "bar", "range": "A1:B2" }, "anchor": { "r0": r0, "c0": 3, "r1": r0 + 11, "c1": 7 } }),
            )
            .unwrap();
    }
    let anchors = |e: &common::Env| -> Vec<Rect> {
        let info = e.store.sheet_workbook_get(&id).unwrap();
        info.sheets[0].charts.iter().map(|c| c.anchor).collect()
    };
    let moves = || -> Vec<emp_store::repo::sheets::ChartMove> {
        serde_json::from_value(serde_json::json!([
            { "id": "top", "anchor": { "r0": 11, "c0": 3, "r1": 22, "c1": 7 } },
            { "id": "under", "anchor": { "r0": 23, "c0": 3, "r1": 34, "c1": 7 } },
        ]))
        .unwrap()
    };
    let moved = vec![rect(11, 3, 22, 7), rect(23, 3, 34, 7)];
    let placed = vec![rect(1, 3, 12, 7), rect(14, 3, 25, 7)];
    e.store.sheet_chart_move(&sheet, moves()).unwrap();
    assert_eq!(anchors(&e), moved);
    e.store.sheet_undo(&id).unwrap();
    assert_eq!(anchors(&e), placed, "one undo puts both back");
    e.store.sheet_chart_move(&sheet, moves()).unwrap();
    e.store.lock().unwrap();
    e.store.unlock(&pw(PASSWORD)).unwrap();
    assert_eq!(anchors(&e), moved, "kept across a lock");
    e.store
        .sheet_chart_move(
            &sheet,
            serde_json::from_value(serde_json::json!([
                { "id": "top", "anchor": { "r0": 1, "c0": 3, "r1": 12, "c1": 7 } },
                { "id": "under", "anchor": { "r0": 14, "c0": 3, "r1": 25, "c1": 7 } },
            ]))
            .unwrap(),
        )
        .unwrap();
    assert_eq!(anchors(&e), placed);
    // Refused as a whole: an unknown chart, or one named twice.
    for bad in [
        serde_json::json!([{ "id": "top", "anchor": { "r0": 40, "c0": 3, "r1": 51, "c1": 7 } }, { "id": "nope", "anchor": { "r0": 1, "c0": 1, "r1": 5, "c1": 3 } }]),
        serde_json::json!([{ "id": "top", "anchor": { "r0": 40, "c0": 3, "r1": 51, "c1": 7 } }, { "id": "top", "anchor": { "r0": 1, "c0": 1, "r1": 5, "c1": 3 } }]),
    ] {
        let moves = serde_json::from_value(bad).unwrap();
        assert!(e.store.sheet_chart_move(&sheet, moves).is_err());
        assert_eq!(anchors(&e), placed);
    }
    // A chart that is gone (deleted in another window) is named as such, not as a missing sheet (as the mock says).
    let gone = serde_json::from_value(
        serde_json::json!([{ "id": "nope", "anchor": { "r0": 1, "c0": 1, "r1": 5, "c1": 3 } }]),
    )
    .unwrap();
    let err = e.store.sheet_chart_move(&sheet, gone).unwrap_err();
    assert!(matches!(err, StoreError::NotFound("chart")), "{err:?}");
    assert_eq!(err.to_string(), "chart not found");
    // No filter on the sheet: the filter is what is missing.
    let err = e.store.sheet_filter_values(&sheet, 0).unwrap_err();
    assert!(matches!(err, StoreError::NotFound("filter")), "{err:?}");
    // An unknown sheet is still a missing sheet.
    let err = e.store.sheet_chart_move("sh_nope", moves()).unwrap_err();
    assert!(matches!(err, StoreError::NotFound(_)), "{err:?}");
}

/// `sheet_chart_set` with `update: true` (the chart settings popover) changes a chart that is there and refuses one
/// that is gone with `NOT_FOUND` "chart not found", as moves do, instead of bringing it back (docs-sheets r3).
#[test]
fn a_chart_changed_after_it_was_deleted_elsewhere_stays_deleted() {
    let e = env(false);
    let ws = e.workspace();
    let wb = e
        .store
        .sheet_workbook_create(&ws, None, "Popover", None)
        .unwrap();
    let id = wb.page.id.clone();
    let sheet = wb.sheets[0].id.clone();
    e.store
        .sheet_set_cells(
            &sheet,
            vec![
                edit(0, 0, "Region"),
                edit(0, 1, "Amount"),
                edit(1, 0, "North"),
                edit(1, 1, "5"),
            ],
            rect(0, 0, 10, 10),
            None,
        )
        .unwrap();
    let chart = |kind: &str, update: bool| {
        let mut v = serde_json::json!({ "id": "c1", "spec": { "type": kind, "range": "A1:B2" }, "anchor": { "r0": 1, "c0": 3, "r1": 12, "c1": 7 } });
        if update {
            v["update"] = serde_json::json!(true);
        }
        v
    };
    let kinds = |e: &common::Env| -> Vec<String> {
        let info = e.store.sheet_workbook_get(&id).unwrap();
        info.sheets[0]
            .charts
            .iter()
            .map(|c| {
                serde_json::to_value(&c.spec).unwrap()["type"]
                    .as_str()
                    .unwrap_or("")
                    .to_owned()
            })
            .collect()
    };
    // Changing a chart that is not there is refused, and nothing is added.
    let err = e
        .store
        .sheet_chart_set(&sheet, chart("bar", true))
        .unwrap_err();
    assert!(matches!(err, StoreError::NotFound("chart")), "{err:?}");
    assert_eq!(err.to_string(), "chart not found");
    assert!(kinds(&e).is_empty());
    e.store
        .sheet_chart_set(&sheet, chart("bar", false))
        .unwrap();
    e.store
        .sheet_chart_set(&sheet, chart("line", true))
        .unwrap();
    assert_eq!(kinds(&e), vec!["line"]);
    // Deleted in another window, then changed in this one: it stays deleted.
    e.store
        .sheet_chart_set(&sheet, serde_json::json!({ "id": "c1", "delete": true }))
        .unwrap();
    let err = e
        .store
        .sheet_chart_set(&sheet, chart("pie", true))
        .unwrap_err();
    assert!(matches!(err, StoreError::NotFound("chart")), "{err:?}");
    assert!(kinds(&e).is_empty(), "not brought back");
    // A change needs the chart's id.
    let err = e
        .store
        .sheet_chart_set(
            &sheet,
            serde_json::json!({ "spec": { "type": "bar", "range": "A1:B2" }, "anchor": { "r0": 1, "c0": 3, "r1": 12, "c1": 7 }, "update": true }),
        )
        .unwrap_err();
    assert!(matches!(err, StoreError::Invalid { .. }), "{err:?}");
}

/// Lists survive a restart, are refused with words, and a filled sheet is one undo step.
#[test]
fn dropdown_lists_and_filled_sheets_are_saved() {
    use emp_sheets::workbook::lists::ListSpec;
    use emp_sheets::workbook::ops::{ContentCell, SheetContent};
    let e = env(true);
    let ws = e.workspace();
    let made = e
        .store
        .sheet_workbook_create(&ws, None, "Tracker", None)
        .unwrap();
    let (wb, sheet) = (made.page.id.clone(), made.sheets[0].id.clone());
    let list = ListSpec {
        rect: rect(0, 0, 0, 0),
        values: Some(vec!["Open".into(), "Done".into()]),
        range: None,
        strict: true,
    };
    e.store
        .sheet_list_set(&sheet, &[rect(1, 0, 9, 0)], Some(&list))
        .unwrap();
    let r = e
        .store
        .sheet_set_cells(&sheet, vec![edit(1, 0, "Opne")], rect(0, 0, 9, 9), None)
        .unwrap();
    assert_eq!(r.errors.unwrap()[0].message, "Choose one of: Open, Done.");
    let content = SheetContent {
        cells: vec![ContentCell {
            row: 0,
            col: 0,
            input: "=COUNTA(Sheet1!A2:A10)".into(),
            style: None,
        }],
        col_widths: vec![(0, 200.0)],
        frozen: (1, 0),
    };
    let s2 = e
        .store
        .sheet_add(&wb, Some("Summary"), Some(&sheet), Some(content))
        .unwrap();
    assert_eq!((s2.name.as_str(), s2.frozen.rows), ("Summary", 1));
    // Read back from the disk. `sheets_drop_cache` would also empty the spreadsheets of the tests beside this one.
    e.store.lock().unwrap();
    e.store.unlock(&pw(PASSWORD)).unwrap();
    let v = e.store.sheet_list_values(&sheet, 5, 0).unwrap().unwrap();
    assert_eq!((v.values.len(), v.strict), (2, true));
    assert!(e.store.sheet_list_values(&sheet, 0, 0).unwrap().is_none());
    let got = e.store.sheet_get_range(&sheet, rect(0, 0, 0, 0)).unwrap();
    assert_eq!(got.lists.len(), 1);
}
