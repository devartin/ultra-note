//! Dropdown lists on cells: what may be typed, how they move with their cells, and Excel files both ways.

use emp_sheets::io::ImportOptions;
use emp_sheets::io::xlsx_export::export_xlsx;
use emp_sheets::io::xlsx_import::import_xlsx;
use emp_sheets::workbook::lists::ListSpec;
use emp_sheets::{
    Axis, CacheHost, CellEdit, ClearWhat, FillMode, PasteMode, Rect, Value, Workbook,
};
use std::sync::Arc;

fn spec(values: &[&str], strict: bool) -> ListSpec {
    ListSpec {
        rect: Rect::default(),
        values: Some(values.iter().map(|v| (*v).to_string()).collect()),
        range: None,
        strict,
    }
}

fn from(range: &str) -> ListSpec {
    ListSpec {
        rect: Rect::default(),
        values: None,
        range: Some(range.into()),
        strict: true,
    }
}

fn book() -> (Workbook, u16) {
    let wb = Workbook::new();
    let s = wb.sheets()[0].id;
    (wb, s)
}

fn choices(wb: &Workbook, s: u16, r: u32, c: u32) -> Vec<String> {
    wb.sheet(s)
        .and_then(|sh| sh.list_at(r, c))
        .map(|l| wb.list_values(l))
        .unwrap_or_default()
}

fn typed(wb: &mut Workbook, s: u16, r: u32, c: u32, text: &str) -> Option<String> {
    wb.set_cells(
        s,
        &[CellEdit {
            row: r,
            col: c,
            input: Some(text.into()),
        }],
        None,
    )
    .unwrap()
    .errors
    .first()
    .map(|e| e.message.clone())
}

#[test]
fn a_strict_list_refuses_and_writes_the_choice_its_own_way() {
    let (mut wb, s) = book();
    wb.set_list(
        s,
        &[Rect::new(1, 0, 9, 0)],
        Some(&spec(&["Food", "Rent", "Fun"], true)),
    )
    .unwrap();
    assert_eq!(typed(&mut wb, s, 1, 0, "food "), None);
    assert_eq!(wb.value(s, 1, 0), Value::text("Food"));
    let no = typed(&mut wb, s, 2, 0, "Grocries").unwrap();
    assert_eq!(no, "Choose one of: Food, Rent, Fun.");
    assert_eq!(wb.value(s, 2, 0), Value::Empty);
    // Formulas, other cells and emptying are free.
    assert_eq!(typed(&mut wb, s, 2, 0, "=\"x\"&1"), None);
    assert_eq!(typed(&mut wb, s, 2, 1, "Grocries"), None);
    assert_eq!(typed(&mut wb, s, 1, 0, ""), None);
    // Not strict: anything goes, a known choice still gets its spelling.
    wb.set_list(s, &[Rect::new(1, 0, 9, 0)], Some(&spec(&["Food"], false)))
        .unwrap();
    assert_eq!(typed(&mut wb, s, 3, 0, "Travel"), None);
    assert_eq!(typed(&mut wb, s, 4, 0, "FOOD"), None);
    assert_eq!(wb.value(s, 4, 0), Value::text("Food"));
}

#[test]
fn numbers_and_dates_match_by_value() {
    let (mut wb, s) = book();
    wb.set_list(
        s,
        &[Rect::cell(0, 0)],
        Some(&spec(&["5", "10", "1,000"], true)),
    )
    .unwrap();
    assert_eq!(typed(&mut wb, s, 0, 0, "10"), None);
    assert_eq!(wb.value(s, 0, 0), Value::Number(10.0));
    assert_eq!(typed(&mut wb, s, 0, 0, "1000"), None);
    assert!(typed(&mut wb, s, 0, 0, "7").is_some());
}

#[test]
fn choices_from_cells_stay_live_and_follow_the_cells() {
    let (mut wb, s) = book();
    let l = wb.add_sheet(Some("My lists"), None).unwrap();
    for (r, t) in ["Food", "Rent", "", "rent", "Fun"].iter().enumerate() {
        wb.set_input(l, r as u32 + 1, 0, t).unwrap();
    }
    wb.set_list(
        s,
        &[Rect::new(1, 1, 5, 1)],
        Some(&from("'My lists'!$A$2:$A$6")),
    )
    .unwrap();
    assert_eq!(choices(&wb, s, 1, 1), ["Food", "Rent", "Fun"]);
    wb.set_input(l, 3, 0, "Travel").unwrap();
    assert_eq!(choices(&wb, s, 1, 1), ["Food", "Rent", "Travel", "Fun"]);
    // Rows put in above the choices, a new name for their sheet, rows put in above the cells.
    wb.insert_span(l, Axis::Rows, 0, 2).unwrap();
    wb.update_sheet(l, Some("Choices"), None, None).unwrap();
    wb.insert_span(s, Axis::Rows, 0, 1).unwrap();
    assert!(choices(&wb, s, 1, 1).is_empty());
    assert_eq!(choices(&wb, s, 6, 1).len(), 4);
    let sent = &wb.list_specs(s)[0];
    assert_eq!(sent.range.as_deref(), Some("Choices!$A$4:$A$8"));
    wb.undo();
    wb.undo();
    wb.undo();
    assert_eq!(
        wb.list_specs(s)[0].range.as_deref(),
        Some("'My lists'!$A$2:$A$6")
    );
    // The cells of the choices are gone: the list no longer locks its cells.
    wb.delete_span(l, Axis::Cols, 0, 1).unwrap();
    assert_eq!(typed(&mut wb, s, 1, 1, "Anything"), None);
    wb.undo();
    wb.undo();
    assert_eq!(choices(&wb, s, 1, 1).len(), 4);
}

#[test]
fn copy_fill_cut_and_undo_carry_the_list() {
    let (mut wb, s) = book();
    wb.set_list(s, &[Rect::cell(0, 0)], Some(&spec(&["Yes", "No"], true)))
        .unwrap();
    wb.set_input(s, 0, 0, "Yes").unwrap();
    wb.fill(s, Rect::cell(0, 0), Rect::new(0, 0, 4, 0), FillMode::Copy)
        .unwrap();
    assert_eq!(choices(&wb, s, 4, 0), ["Yes", "No"]);
    assert_eq!(wb.list_specs(s).len(), 1, "one list, not five");
    wb.undo();
    assert!(choices(&wb, s, 4, 0).is_empty());
    let clip = wb.copy_range(s, Rect::cell(0, 0)).unwrap();
    wb.paste(s, (0, 3), Some(&clip.clip), None, PasteMode::All, None)
        .unwrap();
    assert_eq!(choices(&wb, s, 0, 3), ["Yes", "No"]);
    // Values only leave the lists of the target alone.
    wb.paste(s, (0, 5), Some(&clip.clip), None, PasteMode::Values, None)
        .unwrap();
    assert!(choices(&wb, s, 0, 5).is_empty());
    let other = wb.add_sheet(None, None).unwrap();
    wb.move_range(s, Rect::cell(0, 3), other, (7, 7)).unwrap();
    assert!(choices(&wb, s, 0, 3).is_empty());
    assert_eq!(choices(&wb, other, 7, 7), ["Yes", "No"]);
    // Taken away in the middle of a block, and by clearing nothing else is touched.
    wb.set_list(s, &[Rect::new(0, 0, 9, 0)], Some(&spec(&["a", "b"], true)))
        .unwrap();
    wb.set_list(s, &[Rect::new(3, 0, 4, 0)], None).unwrap();
    assert!(choices(&wb, s, 3, 0).is_empty());
    assert_eq!(choices(&wb, s, 9, 0), ["a", "b"]);
    wb.clear(s, &[Rect::new(0, 0, 9, 0)], ClearWhat::Contents)
        .unwrap();
    assert_eq!(choices(&wb, s, 9, 0), ["a", "b"]);
}

#[test]
fn saved_and_opened_again() {
    let (mut wb, s) = book();
    wb.set_list(s, &[Rect::new(0, 0, 99, 0)], Some(&from("C1:C3")))
        .unwrap();
    wb.set_input(s, 0, 2, "One").unwrap();
    let back = Workbook::from_json(&wb.to_json().unwrap(), Arc::new(CacheHost::default())).unwrap();
    assert_eq!(back.list_specs(s), wb.list_specs(s));
    assert_eq!(choices(&back, s, 50, 0), ["One"]);
}

#[test]
fn excel_files_both_ways() {
    let (mut wb, s) = book();
    let l = wb.add_sheet(Some("Lists"), None).unwrap();
    wb.set_input(l, 0, 0, "North").unwrap();
    wb.set_input(l, 1, 0, "South").unwrap();
    let long: Vec<String> = (0..60).map(|i| format!("Choice number {i}")).collect();
    let long: Vec<&str> = long.iter().map(String::as_str).collect();
    wb.set_list(
        s,
        &[Rect::new(1, 0, 20, 0)],
        Some(&spec(&["Food", "Rent & bills"], true)),
    )
    .unwrap();
    wb.set_list(s, &[Rect::new(1, 1, 20, 1)], Some(&from("Lists!$A$1:$A$2")))
        .unwrap();
    wb.set_list(s, &[Rect::new(1, 2, 20, 2)], Some(&spec(&long, false)))
        .unwrap();
    wb.set_list(
        s,
        &[Rect::new(1, 3, 20, 3)],
        Some(&spec(&["Smith, Ann", "Jones"], true)),
    )
    .unwrap();
    let bytes = export_xlsx(&wb).unwrap();
    let back = import_xlsx(
        &bytes,
        Arc::new(CacheHost::default()),
        &ImportOptions::default(),
    )
    .unwrap();
    assert!(back.warnings.is_empty(), "{:?}", back.warnings);
    let b = &back.workbook;
    let first = b.sheets()[0].id;
    assert_eq!(choices(b, first, 5, 0), ["Food", "Rent & bills"]);
    assert_eq!(choices(b, first, 5, 1), ["North", "South"]);
    assert_eq!(choices(b, first, 5, 2).len(), 60);
    assert_eq!(choices(b, first, 5, 3), ["Smith, Ann", "Jones"]);
    let strict: Vec<bool> = (0..4)
        .map(|c| b.sheet(first).unwrap().list_at(3, c).unwrap().strict)
        .collect();
    assert_eq!(strict, [true, true, false, true]);
}

/// A file as Excel writes it: a list on another sheet lives in the extension part, a link in a relationship.
#[test]
fn excels_own_lists_links_and_what_is_left_out() {
    use std::io::Write;
    let mut z = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let o = zip::write::SimpleFileOptions::default();
    let head = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#;
    let main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
    let rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    let mut put = |name: &str, body: String| {
        z.start_file(name, o).unwrap();
        z.write_all(format!("{head}{body}").as_bytes()).unwrap();
    };
    put("[Content_Types].xml", r#"<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>"#.into());
    put(
        "_rels/.rels",
        format!(
            r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>"#
        ),
    );
    put(
        "xl/workbook.xml",
        format!(
            r#"<workbook xmlns="{main}" xmlns:r="{rel}"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/><sheet name="Sheet 2" sheetId="2" r:id="rId2"/></sheets></workbook>"#
        ),
    );
    put(
        "xl/_rels/workbook.xml.rels",
        format!(
            r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{rel}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="{rel}/worksheet" Target="worksheets/sheet2.xml"/></Relationships>"#
        ),
    );
    put(
        "xl/worksheets/sheet1.xml",
        format!(
            r#"<worksheet xmlns="{main}" xmlns:r="{rel}"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Site</t></is></c><c r="B1"><v>1</v></c></row></sheetData><dataValidations count="3"><dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="C2:C9 E2"><formula1>"Open, Done,Tom &amp; Ann"</formula1></dataValidation><dataValidation type="whole" sqref="D1"><formula1>1</formula1><formula2>5</formula2></dataValidation><dataValidation type="list" sqref="F1"><formula1>INDIRECT("A"&amp;1)</formula1></dataValidation></dataValidations><hyperlinks><hyperlink ref="A1" r:id="rId9"/><hyperlink ref="B1" location="'Sheet 2'!A1"/></hyperlinks><extLst><ext xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"><x14:dataValidations xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main" count="1"><x14:dataValidation type="list" showErrorMessage="1"><x14:formula1><xm:f>'Sheet 2'!$A$1:$A$2</xm:f></x14:formula1><xm:sqref>G1:G5</xm:sqref></x14:dataValidation></x14:dataValidations></ext></extLst></worksheet>"#
        ),
    );
    put(
        "xl/worksheets/_rels/sheet1.xml.rels",
        format!(
            r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId9" Type="{rel}/hyperlink" Target="https://example.com/?a=1&amp;b=2" TargetMode="External"/></Relationships>"#
        ),
    );
    put(
        "xl/worksheets/sheet2.xml",
        format!(
            r#"<worksheet xmlns="{main}"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>North</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>South</t></is></c></row></sheetData></worksheet>"#
        ),
    );
    let bytes = z.finish().unwrap().into_inner();
    let got = import_xlsx(
        &bytes,
        Arc::new(CacheHost::default()),
        &ImportOptions::default(),
    )
    .unwrap();
    let wb = &got.workbook;
    let s = wb.sheets()[0].id;
    assert_eq!(choices(wb, s, 1, 2), ["Open", "Done", "Tom & Ann"]);
    assert_eq!(choices(wb, s, 1, 4), ["Open", "Done", "Tom & Ann"]);
    assert_eq!(choices(wb, s, 4, 6), ["North", "South"]);
    assert_eq!(wb.display(s, 0, 0), "Site");
    assert_eq!(
        wb.cell_info(s, 0, 0).input,
        "=HYPERLINK(\"https://example.com/?a=1&b=2\",\"Site\")"
    );
    assert_eq!(
        got.warnings,
        ["Data: left out 2 rules for what may be typed and 1 link (its text stays)."]
    );
}
