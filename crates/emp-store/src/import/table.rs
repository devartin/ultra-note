//! Tabular data ⇄ databases (SPEC §11.3 `db_import_preview` / `db_import_csv` / `db_export` / `sheet_import_file`
//! / `sheet_to_database`, §9.16 CSV / XLSX hardening).
//!
//! * CSV is decoded (UTF-8, UTF-16 with BOM, Windows-1252) and delimiter-sniffed by emp-sheets; XLSX goes through
//!   the hardened emp-sheets importer (zip pre-scan, cell cap, macros dropped). Values are always data: nothing is
//!   evaluated, so cells starting with `= + - @` stay text.
//! * Column types are inferred ([`infer_type`]); the first column becomes the title. Select options are created
//!   from distinct values (palette colours in order).
//! * Exports apply the view's filter and sorts, use display values, skip secrets, and protect against formula
//!   injection (a leading `'` on text starting with `= + - @ \t \r`).

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::Arc;

use emp_sheets::{CacheHost, CellEdit, Rect, Workbook};
use serde::{Deserialize, Serialize};
use serde_json::json;

use super::guard::{Guard, contain};
use super::{UndoLog, clean_title};
use crate::model::{Id, PageMeta, ids::new_id};
use crate::query::amount::{self, TextRules, column_currency, mark_of, region_decimal_comma};
use crate::query::cells::{self, parse_bool, parse_number, parse_number_mark, split_list};
use crate::query::compute::Evaluator;
use crate::query::config::HasConfig;
use crate::query::engine::{self, QuerySpec};
use crate::query::model::{
    CellValue, DbCreate, PropType, Property, PropertyPatch, PropertySpec, SelectOption,
};
use crate::repo::databases::{OPTION_PALETTE, load_world_cached};
use crate::repo::views::load_view;
use crate::{Progress, Result, Store, StoreError};

/// Rows sampled for type inference and previews.
pub const SAMPLE_ROWS: usize = 1_000;
/// Distinct values above which a column is not a select.
pub const MAX_SELECT_DISTINCT: usize = 50;
/// Most options one import adds to a select, status or tags column (new or existing).
pub const MAX_NEW_OPTIONS: usize = 200;
/// Maximum columns imported.
pub const MAX_COLUMNS: usize = 200;
/// Rows written per transaction.
pub const CHUNK: usize = 1_000;
/// One exported row: `(rowId, display cells)`.
pub type ExportRow = (String, Vec<String>);

/// Largest CSV accepted (§9.16; the app asks for confirmation above [`CSV_CONFIRM_BYTES`]).
pub const MAX_CSV_BYTES: usize = 1 << 30;
/// CSV size above which the app asks the user to confirm the import (§9.16).
pub const CSV_CONFIRM_BYTES: usize = 100 << 20;

/// One previewed column.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct ColumnPreview {
    /// Header.
    pub name: String,
    /// Inferred type.
    pub inferred: PropType,
    /// First values.
    pub sample: Vec<String>,
}

/// `db_import_preview` result.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct ImportPreview {
    /// Columns.
    pub columns: Vec<ColumnPreview>,
    /// Data rows.
    pub rows: usize,
    /// Delimiter (CSV).
    pub delimiter: String,
    /// Encoding (CSV) or `xlsx`.
    pub encoding: String,
    /// Sheet names (XLSX).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sheets: Option<Vec<String>>,
}

/// `db_import_csv.target`.
#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(untagged)]
pub enum TableTarget {
    /// Append to an existing database: column name → property id, `"new"` or `"skip"`.
    #[serde(rename_all = "camelCase")]
    Existing {
        /// Database.
        database_id: Id,
        /// Mapping.
        mapping: BTreeMap<String, String>,
        /// Rows that show the same value in this property are updated instead of added.
        #[serde(default)]
        match_by: Option<Id>,
    },
    /// Create a database.
    #[serde(rename_all = "camelCase")]
    New {
        /// Workspace.
        workspace_id: Id,
        /// Parent page.
        parent_id: Option<Id>,
        /// Title.
        title: String,
    },
}

/// Result of a table import.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TableImportResult {
    /// Database.
    pub database_id: Id,
    /// Rows inserted.
    pub inserted: usize,
    /// Rows that were there and got new values.
    pub updated: usize,
    /// Rows that were there and already said the same.
    pub unchanged: usize,
    /// Import id (for `import_undo`).
    pub import_id: Id,
    /// Warnings.
    pub warnings: Vec<String>,
}

/// A parsed table: header and rows of strings.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Table {
    /// Header.
    pub header: Vec<String>,
    /// Rows.
    pub rows: Vec<Vec<String>>,
    /// Delimiter.
    pub delimiter: String,
    /// Encoding.
    pub encoding: String,
    /// Sheets (XLSX).
    pub sheets: Option<Vec<String>>,
}

fn is_xlsx(name: &str, bytes: &[u8]) -> bool {
    let l = name.to_ascii_lowercase();
    emp_sheets::io::legacy_import::detect_legacy(name, bytes).is_none()
        && (l.ends_with(".xlsx")
            || l.ends_with(".xlsm")
            || (bytes.starts_with(b"PK\x03\x04") && !l.ends_with(".csv")))
}

/// Parses a spreadsheet file (xlsx, xls, ods) or, failing that, CSV into a workbook.
fn parse_workbook(
    name: &str,
    bytes: &[u8],
    host: Arc<dyn emp_sheets::Host>,
    opts: &emp_sheets::io::ImportOptions,
) -> std::result::Result<emp_sheets::io::xlsx_import::ImportResult, emp_sheets::SheetError> {
    if let Some(f) = emp_sheets::io::legacy_import::detect_legacy(name, bytes) {
        emp_sheets::io::legacy_import::import_legacy(bytes, f, host, opts)
    } else if is_xlsx(name, bytes) {
        emp_sheets::io::xlsx_import::import_xlsx(bytes, host, opts)
    } else {
        emp_sheets::io::csv::import_csv(bytes, "Sheet1", host, opts)
    }
}

fn sheet_err(e: emp_sheets::SheetError) -> StoreError {
    crate::repo::workbooks::sheet_err(e)
}

/// Rows of a workbook sheet as display strings.
///
/// At most `max_rows` rows are materialised, and the materialised area is capped at
/// [`MAX_TABLE_CELLS`]: a sheet whose used area spans the grid (two corner cells are enough)
/// would otherwise build hundreds of millions of display strings up front.
pub(crate) fn sheet_table(
    wb: &Workbook,
    sheet: emp_sheets::SheetId,
    rect: Option<Rect>,
    max_rows: usize,
) -> Result<Vec<Vec<String>>> {
    let Some(s) = wb.sheet(sheet) else {
        return Ok(Vec::new());
    };
    let (rows, cols) = s.extent();
    if rows == 0 || cols == 0 {
        return Ok(Vec::new());
    }
    let rect = rect.unwrap_or(Rect {
        r0: 0,
        c0: 0,
        r1: rows - 1,
        c1: cols - 1,
    });
    let limit = u32::try_from(max_rows.saturating_sub(1)).unwrap_or(u32::MAX);
    let r1 = rect
        .r1
        .min(rows.saturating_sub(1))
        .min(rect.r0.saturating_add(limit));
    let c1 = rect
        .c1
        .min(cols.saturating_sub(1))
        .min(rect.c0.saturating_add(MAX_COLUMNS as u32));
    if max_rows == 0 || rect.r0 > r1 || rect.c0 > c1 {
        return Ok(Vec::new());
    }
    let area = u64::from(r1 - rect.r0 + 1) * u64::from(c1 - rect.c0 + 1);
    if area > MAX_TABLE_CELLS {
        return Err(StoreError::TooLarge(
            "the sheet range is larger than 5,000,000 cells",
        ));
    }
    Ok((rect.r0..=r1)
        .map(|r| (rect.c0..=c1).map(|c| wb.display(sheet, r, c)).collect())
        .collect())
}

/// Largest sheet area (rows × columns, empty cells included) turned into a table (§9.16).
pub const MAX_TABLE_CELLS: u64 = 5_000_000;

/// Parses CSV or XLSX bytes into a table (first row = header). `sheet` picks an XLSX sheet by name.
pub fn read_table(name: &str, bytes: &[u8], sheet: Option<&str>, max_rows: usize) -> Result<Table> {
    contain(|| {
        if is_xlsx(name, bytes)
            || emp_sheets::io::legacy_import::detect_legacy(name, bytes).is_some()
        {
            let res = parse_workbook(
                name,
                bytes,
                Arc::new(CacheHost::new()),
                &emp_sheets::io::ImportOptions::default(),
            )
            .map_err(sheet_err)?;
            let wb = res.workbook;
            let names: Vec<String> = wb.sheets().iter().map(|s| s.name.clone()).collect();
            let sid = match sheet {
                Some(n) => wb
                    .sheet_by_name(n)
                    .map(|s| s.id)
                    .ok_or(StoreError::NotFound("sheet"))?,
                None => wb
                    .sheets()
                    .first()
                    .map(|s| s.id)
                    .ok_or(StoreError::NotFound("sheet"))?,
            };
            let mut rows = sheet_table(&wb, sid, None, max_rows.saturating_add(1))?;
            let header = if rows.is_empty() {
                Vec::new()
            } else {
                rows.remove(0)
            };
            return Ok(Table {
                header,
                rows,
                delimiter: String::new(),
                encoding: "xlsx".into(),
                sheets: Some(names),
            });
        }
        if bytes.len() > MAX_CSV_BYTES {
            return Err(StoreError::TooLarge("CSV file (1 GiB at most)"));
        }
        let (sniff, mut rows) =
            emp_sheets::io::csv::read_rows(bytes, max_rows.saturating_add(1)).map_err(sheet_err)?;
        let header = if rows.is_empty() {
            Vec::new()
        } else {
            rows.remove(0)
        };
        Ok(Table {
            header,
            rows,
            delimiter: sniff.delimiter.to_string(),
            encoding: sniff.encoding,
            sheets: None,
        })
    })
}

/// How a table's text is read before its columns are looked at: the workspace's region and currency.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TableRules {
    /// Day/month order, decimal mark and clock of the workspace.
    pub text: TextRules,
    /// The workspace's currency: what `$`, `¥` and `kr` mean, and amounts without a sign.
    pub currency: String,
}

impl Default for TableRules {
    fn default() -> Self {
        Self {
            text: TextRules::default(),
            currency: "USD".into(),
        }
    }
}

impl TableRules {
    /// The rules for numbers written by a program, whose decimal mark is a point wherever the person lives (cells of
    /// a spreadsheet file, a Notion export).
    #[must_use]
    pub fn with_decimal_point(mut self) -> Self {
        self.text.decimal_comma = false;
        self
    }

    pub(crate) fn for_file(self, t: &Table) -> Self {
        if t.sheets.is_some() {
            self.with_decimal_point()
        } else {
            self
        }
    }
}

/// Reads the text of one column into one property: a table import, and a text property changing to another type.
pub(crate) struct ColumnReader<'p> {
    prop: &'p Property,
    text: TextRules,
    /// A money column's currency and the usual ones that settle `$`, `¥` and `kr`, most telling first.
    usual: Vec<String>,
}

/// What became of one text.
pub(crate) enum Read {
    /// Nothing to store.
    Blank,
    /// The value; with `false` some of it was left out.
    Value(CellValue, bool),
    /// It doesn't fit the property.
    Lost,
}

impl<'p> ColumnReader<'p> {
    /// A reader for `prop` over a column's `values`. `own` says the column had its currency before the file came
    /// (else the file gave it, in the workspace's terms).
    pub(crate) fn new<'a>(
        prop: &'p Property,
        values: impl Iterator<Item = &'a str>,
        rules: &TableRules,
        own: bool,
    ) -> Self {
        let mut usual = vec![rules.currency.clone()];
        if own && let Some(c) = prop.money().currency {
            usual.insert(0, c);
        }
        Self {
            prop,
            text: rules.text.of_column(values),
            usual,
        }
    }

    pub(crate) fn read(&self, text: &str) -> Read {
        let p = self.prop;
        if text.trim().is_empty() {
            return Read::Blank;
        }
        let Some(mut v) = cells::from_text_rules(p, text, &self.text) else {
            return Read::Lost;
        };
        // An amount names its own currency. A column that holds one currency can't take another one's: stored, it
        // would be a different amount of money.
        if let CellValue::Money { cur, .. } = &mut v
            && let Some(m) = mark_of(text).filter(|m| *m != amount::Mark::Other)
        {
            let usual: Vec<&str> = self.usual.iter().map(String::as_str).collect();
            match m.currency(&usual) {
                Some(c) if c.eq_ignore_ascii_case(cur) => {}
                Some(c) if p.money().per_row_currency => *cur = c,
                _ => return Read::Lost,
            }
        }
        match cells::validate(p, v) {
            Ok(Some(v)) => {
                // A list of tags of which some have no option (past the most a column takes).
                let whole = match &v {
                    CellValue::Multi { .. } if p.kind == PropType::MultiSelect => {
                        cells::tags_in(text, p).1 == 0
                    }
                    _ => true,
                };
                Read::Value(v, whole)
            }
            Ok(None) => Read::Blank,
            Err(_) => Read::Lost,
        }
    }
}

/// Infers a property type from sample values (Notion-compatible rules, SPEC §17.4) as an American workspace reads
/// them; [`infer_column`] takes the workspace's own rules.
#[must_use]
pub fn infer_type(values: &[&str]) -> PropType {
    infer_column(values, &TableRules::default())
}

/// The property type that keeps every one of the values. A number column has numbers in one decimal mark (the
/// column's own, see [`TextRules::of_column`]) and no codes (`02134`); amounts that name their currency make it money.
#[must_use]
pub fn infer_column(values: &[&str], rules: &TableRules) -> PropType {
    let text = rules.text.of_column(values.iter().copied());
    let vals: Vec<&str> = values
        .iter()
        .map(|v| v.trim())
        .filter(|v| !v.is_empty())
        .collect();
    if vals.is_empty() {
        return PropType::Text;
    }
    let all = |f: &dyn Fn(&str) -> bool| vals.iter().all(|v| f(v));
    if all(&|v| {
        matches!(
            v.to_ascii_lowercase().as_str(),
            "yes" | "no" | "true" | "false"
        )
    }) {
        return PropType::Checkbox;
    }
    if all(&|v| parse_number_mark(v, text.decimal_comma).is_some())
        && !vals.iter().any(|v| amount::is_code(v))
    {
        match column_currency(vals.iter().copied(), &[&rules.currency]) {
            Ok(Some(_)) => return PropType::Money,
            Ok(None) => return PropType::Number,
            // "100 kr" where no krone is the workspace's own: the text keeps what a number would lose.
            Err(()) => {}
        }
    }
    // A date in either day/month order ("25/12/2026" too); the values are read in the column's order on import.
    if all(&|v| cells::parse_date_text_rules(v, &text).is_some()) {
        return PropType::Date;
    }
    if all(&|v| cells::url_allowed(v) && !v.contains(' ')) {
        return PropType::Url;
    }
    if all(&|v| {
        v.contains('@') && v.split('@').nth(1).is_some_and(|d| d.contains('.')) && !v.contains(' ')
    }) {
        return PropType::Email;
    }
    let distinct: HashSet<String> = vals.iter().map(|v| v.to_lowercase()).collect();
    let items: HashSet<String> = vals
        .iter()
        .flat_map(|v| split_list(v))
        .map(str::to_lowercase)
        .collect();
    let long = vals.iter().any(|v| v.chars().count() > 80);
    if !long && vals.len() >= 2 {
        if vals.iter().any(|v| v.contains(','))
            && items.len() <= MAX_SELECT_DISTINCT
            && items.len() < vals.len() * 2
        {
            return PropType::MultiSelect;
        }
        if distinct.len() <= MAX_SELECT_DISTINCT
            && distinct.len() < vals.len()
            && vals.iter().all(|v| v.chars().count() <= 40)
        {
            return PropType::Select;
        }
    }
    PropType::Text
}

/// Preview (`db_import_preview`) with the workspace's rules.
pub fn preview(name: &str, bytes: &[u8], rules: &TableRules) -> Result<ImportPreview> {
    let full = read_table(name, bytes, None, crate::repo::rows::MAX_ROWS)?;
    let rules = &rules.clone().for_file(&full);
    let columns = full
        .header
        .iter()
        .take(MAX_COLUMNS)
        .enumerate()
        .map(|(i, h)| {
            let vals: Vec<&str> = full
                .rows
                .iter()
                .take(SAMPLE_ROWS)
                .map(|r| r.get(i).map_or("", String::as_str))
                .collect();
            ColumnPreview {
                name: h.clone(),
                inferred: if i == 0 {
                    PropType::Title
                } else {
                    infer_column(&vals, rules)
                },
                sample: vals
                    .iter()
                    .filter(|v| !v.is_empty())
                    .take(5)
                    .map(|v| (*v).to_owned())
                    .collect(),
            }
        })
        .collect();
    Ok(ImportPreview {
        columns,
        rows: full.rows.len(),
        delimiter: full.delimiter,
        encoding: full.encoding,
        sheets: full.sheets,
    })
}

/// Property specs (with options) for a table's columns.
pub(crate) fn specs_for(
    header: &[String],
    rows: &[Vec<String>],
    types: &[PropType],
    rules: &TableRules,
) -> Vec<PropertySpec> {
    let mut seen: Vec<String> = Vec::new();
    header
        .iter()
        .enumerate()
        .take(MAX_COLUMNS)
        .map(|(i, h)| {
            let mut name = clean_title(h);
            if name == "Untitled" && i > 0 {
                name = format!("Column {}", i + 1);
            }
            let base = name.clone();
            let mut n = 2;
            while seen.iter().any(|s| s.eq_ignore_ascii_case(&name)) {
                name = format!("{base} {n}");
                n += 1;
            }
            seen.push(name.clone());
            let kind = types.get(i).copied().unwrap_or(PropType::Text);
            let spec = PropertySpec::new(&name, kind);
            match kind {
                PropType::Select | PropType::MultiSelect => {
                    let mut opts: Vec<String> = Vec::new();
                    for r in rows {
                        let v = r.get(i).map_or("", String::as_str);
                        let items: Vec<&str> = if kind == PropType::MultiSelect { split_list(v).collect() } else { vec![v.trim()] };
                        for it in items {
                            if !it.is_empty() && !opts.iter().any(|o| o.eq_ignore_ascii_case(it)) && opts.len() < MAX_NEW_OPTIONS {
                                opts.push(it.to_owned());
                            }
                        }
                    }
                    let options: Vec<serde_json::Value> = opts
                        .iter()
                        .enumerate()
                        .map(|(j, o)| json!({"name": o, "color": OPTION_PALETTE[j % OPTION_PALETTE.len()]}))
                        .collect();
                    spec.with_config(json!({ "options": options }))
                }
                PropType::Money => {
                    let vals = rows.iter().map(|r| r.get(i).map_or("", String::as_str));
                    let c = column_currency(vals, &[&rules.currency]).ok().flatten();
                    spec.with_config(json!({
                        "currency": c.as_ref().map_or(&rules.currency, |c| &c.code),
                        "perRowCurrency": c.as_ref().is_some_and(|c| c.mixed),
                    }))
                }
                _ => spec,
            }
        })
        .collect()
}

/// Display text of a cell for exports (relations by title, secrets excluded).
fn export_text(ev: &Evaluator<'_>, p: &Property, v: Option<&CellValue>) -> String {
    let Some(v) = v else { return String::new() };
    match v {
        CellValue::Secret { .. } => String::new(),
        CellValue::Relation { v: ids } => ids
            .iter()
            .filter_map(|id| {
                ev.world()
                    .locate(id)
                    .map(|(d, r)| ev.world().at(d).row_title(r))
            })
            .collect::<Vec<_>>()
            .join(", "),
        CellValue::Check { v } => if *v { "Yes" } else { "No" }.into(),
        other => cells::display(other, p),
    }
}

fn dangerous(s: &str) -> bool {
    matches!(s.chars().next(), Some('=' | '+' | '-' | '@' | '\t' | '\r')) && !numberish(s)
}

/// Negative numbers and phone numbers (`-3.5`, `+1 555 0100`, `-$1,200.00`): digits and number punctuation only,
/// so a spreadsheet can at most read them as arithmetic, never as a function call. They are exported as is.
fn numberish(s: &str) -> bool {
    s.chars().any(|c| c.is_ascii_digit())
        && s.chars().all(|c| {
            c.is_ascii_digit()
                || matches!(
                    c,
                    ' ' | '.'
                        | ','
                        | '('
                        | ')'
                        | '+'
                        | '-'
                        | '%'
                        | '$'
                        | '€'
                        | '£'
                        | '¥'
                        | '\u{a0}'
                )
        })
}

/// What two values are compared by: `Ann@Example.com ` and `ann@example.com`, `1,204` and `1204` are the same.
fn match_key(s: &str) -> String {
    let t = s.trim().to_lowercase();
    match t.replace(',', "").parse::<f64>() {
        // (`007` stays a code of its own.)
        Ok(n) if n.is_finite() && !t.starts_with('0') => n.to_string(),
        _ => t,
    }
}

type Known<'a> = Vec<(Id, &'a Vec<String>)>;

/// The rows of a file that are in the database already, by the value in column `at`, and the others. When the file says
/// the same thing twice, its last line counts.
fn split_known<'a>(
    rows: &'a [Vec<String>],
    at: usize,
    here: &HashMap<String, Id>,
) -> (Known<'a>, Vec<&'a Vec<String>>) {
    let keys: Vec<String> = rows
        .iter()
        .map(|r| match_key(r.get(at).map_or("", String::as_str)))
        .collect();
    let last: HashMap<&str, usize> = keys
        .iter()
        .enumerate()
        .map(|(i, k)| (k.as_str(), i))
        .collect();
    let (mut known, mut fresh) = (Vec::new(), Vec::new());
    for (i, r) in rows.iter().enumerate() {
        let k = keys[i].as_str();
        if k.is_empty() {
            fresh.push(r);
        } else if last.get(k) == Some(&i) {
            match here.get(k) {
                Some(id) => known.push((id.clone(), r)),
                None => fresh.push(r),
            }
        }
    }
    (known, fresh)
}

impl Store {
    /// `db_import_preview`.
    pub fn db_import_preview(&self, name: &str, bytes: &[u8]) -> Result<ImportPreview> {
        self.session()?;
        preview(name, bytes, &self.table_rules()?)
    }

    /// The workspace's rules for reading a table.
    pub(crate) fn table_rules(&self) -> Result<TableRules> {
        let v = self.vault_settings()?;
        Ok(TableRules {
            text: TextRules {
                day_first: v.day_first(),
                decimal_comma: region_decimal_comma(&v.locale),
                tz: v.timezone.parse().ok(),
            },
            currency: v.base_currency.to_ascii_uppercase(),
        })
    }

    /// `db_import_csv` (job): CSV / XLSX into a new or an existing database.
    pub fn db_import_table(
        &self,
        name: &str,
        bytes: &[u8],
        target: TableTarget,
        sheet: Option<&str>,
        progress: &dyn Progress,
    ) -> Result<TableImportResult> {
        contain(|| {
            let guard = Guard::new(progress, super::guard::DEFAULT_BUDGET);
            let t = read_table(name, bytes, sheet, crate::repo::rows::MAX_ROWS)?;
            guard.step(0, t.rows.len() as u64, "parse")?;
            if t.header.is_empty() {
                return Err(StoreError::invalid("the file has no header row"));
            }
            let rules = self.table_rules()?.for_file(&t);
            self.import_rows(&t.header, &t.rows, target, &rules, &guard)
        })
    }

    /// The rows of a database by what they show in `prop` (the first of several with the same value).
    fn rows_by_key(&self, database_id: &str, prop: &str) -> Result<HashMap<String, Id>> {
        let schema = self.db_get_schema(database_id)?;
        let name = schema
            .property(prop)
            .map(|p| p.name.clone())
            .ok_or_else(|| StoreError::invalid_field("matchBy", "unknown property"))?;
        let (header, rows) = self.db_export_rows(database_id, None)?;
        let at = header.iter().position(|h| *h == name);
        let mut out = HashMap::new();
        for (id, cells) in rows {
            let key = at.and_then(|i| cells.get(i)).map(|c| match_key(c));
            if let Some(k) = key.filter(|k| !k.is_empty()) {
                out.entry(k).or_insert(id);
            }
        }
        Ok(out)
    }

    /// `db_import_preview.match`: for each property a column goes into that can tell rows apart, how many rows of the
    /// file are in the database already.
    pub fn db_import_matches(
        &self,
        name: &str,
        bytes: &[u8],
        database_id: &str,
        mapping: &BTreeMap<String, String>,
    ) -> Result<BTreeMap<Id, usize>> {
        let t = read_table(name, bytes, None, crate::repo::rows::MAX_ROWS)?;
        let schema = self.db_get_schema(database_id)?;
        let mut out = BTreeMap::new();
        for (i, h) in t.header.iter().enumerate() {
            let Some(p) = mapping.get(h).and_then(|id| schema.property(id)) else {
                continue;
            };
            if !matches!(
                p.kind,
                PropType::Title
                    | PropType::Text
                    | PropType::Email
                    | PropType::Phone
                    | PropType::Url
                    | PropType::Number
            ) {
                continue;
            }
            let here = self.rows_by_key(database_id, &p.id)?;
            let n = split_known(&t.rows, i, &here).0.len();
            if n > 0 {
                out.insert(p.id.clone(), n);
            }
        }
        Ok(out)
    }

    /// Makes an existing column hold what a file brings: a select, status or tags column gains the options it is
    /// missing (at most [`MAX_NEW_OPTIONS`], palette colours in order), and a person's own money column starts to keep
    /// each row's currency when the file has another one. An app's money column stays as the app needs it: amounts in
    /// another currency are left out and counted ([`ColumnReader::read`]).
    fn fit_property<'a>(
        &self,
        p: &Property,
        values: impl Iterator<Item = &'a str>,
        rules: &TableRules,
    ) -> Result<()> {
        match p.kind {
            PropType::Select | PropType::Status | PropType::MultiSelect => {
                let mut known: HashSet<String> = p
                    .select_options()
                    .iter()
                    .map(|o| o.name.to_ascii_lowercase())
                    .collect();
                let mut missing: Vec<String> = Vec::new();
                for v in values {
                    let names: Vec<&str> = if p.kind == PropType::MultiSelect {
                        split_list(v).collect()
                    } else {
                        vec![v.trim()]
                    };
                    for n in names {
                        if missing.len() < MAX_NEW_OPTIONS
                            && !n.is_empty()
                            && crate::model::validate_title(n).is_ok()
                            && known.insert(n.to_ascii_lowercase())
                        {
                            missing.push(n.to_owned());
                        }
                    }
                }
                self.db_select_options_add(&p.id, missing)
            }
            PropType::Money if p.role.is_none() && !p.money().per_row_currency => {
                let own = p
                    .money()
                    .currency
                    .unwrap_or_else(|| rules.currency.clone())
                    .to_ascii_uppercase();
                let other = column_currency(values, &[&own, &rules.currency])
                    .ok()
                    .flatten()
                    .is_some_and(|c| c.mixed || c.code != own);
                if other {
                    let mut config = serde_json::Map::new();
                    config.insert("perRowCurrency".into(), json!(true));
                    config.insert("currency".into(), json!(own));
                    self.db_property_update(
                        &p.id,
                        PropertyPatch {
                            config: Some(config),
                            ..PropertyPatch::default()
                        },
                    )?;
                }
                Ok(())
            }
            _ => Ok(()),
        }
    }

    /// Inserts parsed rows into a new / existing database (shared by CSV, XLSX, sheets and Notion).
    pub(crate) fn import_rows(
        &self,
        header: &[String],
        rows: &[Vec<String>],
        target: TableTarget,
        rules: &TableRules,
        guard: &Guard<'_>,
    ) -> Result<TableImportResult> {
        self.import_rows_as(header, rows, target, &[], rules, guard)
    }

    /// [`Self::import_rows`] of a table whose columns are `known` (our own export says what they were): only the others
    /// are told by what is in them.
    pub(crate) fn import_rows_as(
        &self,
        header: &[String],
        rows: &[Vec<String>],
        target: TableTarget,
        known: &[PropertySpec],
        rules: &TableRules,
        guard: &Guard<'_>,
    ) -> Result<TableImportResult> {
        let known = |name: &str| {
            known
                .iter()
                .find(|k| k.name == name && k.kind != PropType::Title)
        };
        let import_id = new_id();
        let mut log = UndoLog::default();
        let mut warnings = Vec::new();
        let existing = matches!(target, TableTarget::Existing { .. });
        let match_by = match &target {
            TableTarget::Existing { match_by, .. } => match_by.clone(),
            TableTarget::New { .. } => None,
        };
        let (db_id, col_props): (String, Vec<Option<String>>) = match target {
            TableTarget::New {
                workspace_id,
                parent_id,
                title,
            } => {
                let types: Vec<PropType> = (0..header.len())
                    .map(|i| {
                        if i == 0 {
                            PropType::Title
                        } else if let Some(k) = known(&header[i]) {
                            k.kind
                        } else {
                            let vals: Vec<&str> = rows
                                .iter()
                                .take(SAMPLE_ROWS)
                                .map(|r| r.get(i).map_or("", String::as_str))
                                .collect();
                            infer_column(&vals, rules)
                        }
                    })
                    .collect();
                let mut specs = specs_for(header, rows, &types, rules);
                for s in specs.iter_mut().skip(1) {
                    if let Some(k) = known(&s.name).filter(|k| k.kind == s.kind) {
                        s.config.clone_from(&k.config);
                    }
                }
                let created = self.db_create(
                    DbCreate::new(&workspace_id, parent_id.as_deref(), &clean_title(&title))
                        .with_properties(specs.clone()),
                )?;
                log.pages.push(created.page.id.clone());
                self.import_log_save(&import_id, &log)?;
                let props: Vec<Option<String>> = specs
                    .iter()
                    .map(|s| created.schema.property_named(&s.name).map(|p| p.id.clone()))
                    .collect();
                if header.len() > MAX_COLUMNS {
                    warnings.push(format!(
                        "Only the first {MAX_COLUMNS} columns were imported."
                    ));
                }
                (created.page.id, props)
            }
            TableTarget::Existing {
                database_id,
                mapping,
                ..
            } => {
                let schema = self.db_get_schema(&database_id)?;
                let mut props = Vec::new();
                for h in header {
                    let m = mapping.get(h).map(String::as_str).unwrap_or("skip");
                    props.push(match m {
                        "skip" => None,
                        "new" => {
                            let vals: Vec<&str> = rows
                                .iter()
                                .take(SAMPLE_ROWS)
                                .map(|r| r.get(props.len()).map_or("", String::as_str))
                                .collect();
                            let ty = infer_column(&vals, rules);
                            let col = props.len();
                            let specs = specs_for(
                                std::slice::from_ref(h),
                                &rows
                                    .iter()
                                    .map(|r| vec![r.get(col).cloned().unwrap_or_default()])
                                    .collect::<Vec<_>>(),
                                &[ty],
                                rules,
                            );
                            let p = self.db_property_create(
                                &database_id,
                                &specs[0].name,
                                ty,
                                specs[0].config.clone(),
                                None,
                            )?;
                            // New columns show up in the table views right away.
                            self.db_show_in_table_views(&database_id, &p.id)?;
                            Some(p.id)
                        }
                        id => {
                            let Some(p) = schema.property(id) else {
                                return Err(StoreError::invalid_field(
                                    "mapping",
                                    "unknown property",
                                ));
                            };
                            let i = props.len();
                            let vals = rows.iter().map(|r| r.get(i).map_or("", String::as_str));
                            self.fit_property(p, vals, rules)?;
                            Some(id.to_owned())
                        }
                    });
                }
                (database_id, props)
            }
        };
        let schema = self.db_get_schema(&db_id)?;
        // Each column is read by its own evidence, then the workspace's region ("1.234", "3/12/2026").
        let columns: Vec<Option<ColumnReader<'_>>> = col_props
            .iter()
            .enumerate()
            .map(|(i, pid)| {
                let p = schema.property(pid.as_deref()?)?;
                if p.kind.is_read_only() || p.kind == PropType::Secret {
                    return None;
                }
                let vals = rows.iter().map(|r| r.get(i).map_or("", String::as_str));
                Some(ColumnReader::new(p, vals, rules, existing))
            })
            .collect();
        let mut inserted = 0usize;
        let mut skipped_values = 0usize;
        let mut read_row = |r: &[String]| {
            let mut values = BTreeMap::new();
            for (i, column) in columns.iter().enumerate() {
                let (Some(column), Some(text)) = (column, r.get(i)) else {
                    continue;
                };
                match column.read(text) {
                    Read::Blank => {}
                    Read::Value(v, whole) => {
                        skipped_values += usize::from(!whole);
                        values.insert(column.prop.id.clone(), v);
                    }
                    Read::Lost => skipped_values += 1,
                }
            }
            values
        };
        // The rows that are there already get the new values; an empty cell in the file takes nothing away.
        let (mut updated, mut unchanged) = (0usize, 0usize);
        let mut new_rows: Vec<&Vec<String>> = rows.iter().collect();
        if let Some(by) = &match_by {
            let at = col_props
                .iter()
                .position(|p| p.as_ref() == Some(by))
                .ok_or_else(|| {
                    StoreError::invalid_field("matchBy", "no column of the file goes there")
                })?;
            let here = self.rows_by_key(&db_id, by)?;
            let was: HashMap<String, BTreeMap<Id, CellValue>> = self
                .db_query_all(&db_id, None)?
                .into_iter()
                .map(|r| (r.id, r.values))
                .collect();
            let (known, fresh) = split_known(rows, at, &here);
            new_rows = fresh;
            for (ci, chunk) in known.chunks(CHUNK).enumerate() {
                guard.step((ci * CHUNK) as u64, rows.len() as u64, "rows")?;
                let mut updates = Vec::new();
                for (id, r) in chunk {
                    let old = was.get(id);
                    let values: BTreeMap<Id, Option<CellValue>> = read_row(r)
                        .into_iter()
                        .filter(|(p, v)| old.and_then(|o| o.get(p)) != Some(v))
                        .map(|(p, v)| (p, Some(v)))
                        .collect();
                    if values.is_empty() {
                        unchanged += 1;
                        continue;
                    }
                    let before: BTreeMap<&Id, Option<&CellValue>> = values
                        .keys()
                        .map(|p| (p, old.and_then(|o| o.get(p))))
                        .collect();
                    log.updated
                        .push((id.clone(), serde_json::to_value(before)?));
                    updates.push(crate::query::model::RowUpdate {
                        id: id.clone(),
                        values,
                        base_rev: None,
                    });
                }
                // What was there is written down before it is replaced.
                self.import_log_save(&import_id, &log)?;
                updated += updates.len();
                for part in updates.chunks(crate::repo::rows::MAX_BATCH) {
                    self.db_rows_update(part.to_vec())?;
                }
            }
        }
        for (ci, chunk) in new_rows.chunks(CHUNK).enumerate() {
            guard.step((ci * CHUNK) as u64, rows.len() as u64, "rows")?;
            let batch: Vec<_> = chunk.iter().map(|r| read_row(r)).collect();
            let ids = self.db_rows_insert_bulk(&db_id, batch, None)?;
            inserted += ids.len();
            if log.pages.is_empty() {
                log.rows.extend(ids);
                self.import_log_save(&import_id, &log)?;
            }
        }
        if skipped_values > 0 {
            warnings.push(if skipped_values == 1 {
                "1 value couldn’t be converted and was left empty.".to_owned()
            } else {
                format!("{skipped_values} values couldn’t be converted and were left empty.")
            });
        }
        self.import_log_save(&import_id, &log)?;
        guard.step(rows.len() as u64, rows.len() as u64, "done")?;
        Ok(TableImportResult {
            database_id: db_id,
            inserted,
            updated,
            unchanged,
            import_id,
            warnings,
        })
    }

    /// Rows of a view as a table of display strings (header first): the view's filter and sorts, its visible
    /// properties (all when none are set), secrets left out.
    pub fn db_export_table(
        &self,
        database_id: &str,
        view_id: Option<&str>,
    ) -> Result<Vec<Vec<String>>> {
        let (header, rows) = self.db_export_rows(database_id, view_id)?;
        let mut table = Vec::with_capacity(rows.len() + 1);
        table.push(header);
        table.extend(rows.into_iter().map(|(_, r)| r));
        Ok(table)
    }

    /// [`Self::db_export_table`] with each row's id: `(header, [(rowId, cells)])`.
    pub fn db_export_rows(
        &self,
        database_id: &str,
        view_id: Option<&str>,
    ) -> Result<(Vec<String>, Vec<ExportRow>)> {
        let s = self.session()?;
        let ctx = self.date_ctx()?;
        let world = self.read(|c| load_world_cached(c, &s, database_id))?;
        let view = match view_id {
            Some(v) => Some(self.read(|c| load_view(c, &s.codec, database_id, v))?),
            None => None,
        };
        let ord = world
            .ord(database_id)
            .ok_or(StoreError::NotFound("database"))?;
        let d = world.at(ord);
        let props: Vec<Property> = match view
            .as_ref()
            .map(|v| &v.visible_props)
            .filter(|v| !v.is_empty())
        {
            Some(vp) => {
                let mut ps: Vec<Property> =
                    vp.iter().filter_map(|id| d.prop(id).cloned()).collect();
                if let Some(t) = d.title_prop()
                    && !ps.iter().any(|p| p.id == t.id)
                {
                    ps.insert(0, t.clone());
                }
                ps
            }
            None => d.props.clone(),
        };
        let props: Vec<Property> = props
            .into_iter()
            .filter(|p| p.kind != PropType::Secret)
            .collect();
        let spec = QuerySpec {
            filter: view.as_ref().and_then(|v| v.filter.clone()),
            sorts: view.as_ref().map(|v| v.sorts.clone()).unwrap_or_default(),
            ..Default::default()
        };
        let ev = Evaluator::new(&world, ctx);
        let out = engine::run(&ev, ord, &spec);
        let header = props.iter().map(|p| p.name.clone()).collect::<Vec<_>>();
        let mut rows = Vec::with_capacity(out.rows.len());
        for r in out.rows {
            rows.push((
                d.rows[r].id.clone(),
                props
                    .iter()
                    .map(|p| export_text(&ev, p, ev.value(ord, r, p).as_ref()))
                    .collect(),
            ));
        }
        Ok((header, rows))
    }

    /// `db_export` (job): CSV or XLSX bytes and the number of rows.
    pub fn db_export(
        &self,
        database_id: &str,
        view_id: Option<&str>,
        format: &str,
        progress: &dyn Progress,
    ) -> Result<(Vec<u8>, usize)> {
        progress.progress(0, 1, "export");
        let table = self.db_export_table(database_id, view_id)?;
        let rows = table.len().saturating_sub(1);
        let bytes = match format {
            "csv" => {
                let mut w = csv::WriterBuilder::new().from_writer(Vec::new());
                for r in &table {
                    let rec: Vec<String> = r
                        .iter()
                        .map(|t| {
                            if dangerous(t) {
                                format!("'{t}")
                            } else {
                                t.clone()
                            }
                        })
                        .collect();
                    w.write_record(&rec)
                        .map_err(|e| StoreError::invalid(e.to_string()))?;
                }
                let mut out = vec![0xEF, 0xBB, 0xBF];
                out.extend(
                    w.into_inner()
                        .map_err(|e| StoreError::invalid(e.to_string()))?,
                );
                out
            }
            "xlsx" => {
                let mut wb = Workbook::empty(Arc::new(CacheHost::new()));
                let page = self.page_payload(database_id)?;
                let name: String = page
                    .title
                    .chars()
                    .filter(|c| !matches!(c, ':' | '\\' | '/' | '?' | '*' | '[' | ']'))
                    .take(31)
                    .collect();
                let sid = wb
                    .add_sheet(
                        Some(if name.trim().is_empty() {
                            "Database"
                        } else {
                            name.trim()
                        }),
                        None,
                    )
                    .or_else(|_| wb.add_sheet(Some("Database"), None))
                    .map_err(sheet_err)?;
                let mut edits = Vec::new();
                for (r, row) in table.iter().enumerate() {
                    for (c, t) in row.iter().enumerate() {
                        if t.is_empty() {
                            continue;
                        }
                        let input = if r > 0
                            && parse_number(t).is_some()
                            && !t.contains(',')
                            && !dangerous(t)
                            || r > 0 && t.starts_with('-') && t[1..].parse::<f64>().is_ok()
                        {
                            t.clone()
                        } else {
                            format!("'{t}")
                        };
                        edits.push(CellEdit {
                            row: u32::try_from(r).unwrap_or(u32::MAX),
                            col: u32::try_from(c).unwrap_or(u32::MAX),
                            input: Some(input),
                        });
                    }
                }
                wb.set_cells(sid, &edits, None).map_err(sheet_err)?;
                emp_sheets::io::xlsx_export::export_xlsx(&wb).map_err(sheet_err)?
            }
            _ => return Err(StoreError::invalid_field("format", "csv or xlsx")),
        };
        progress.progress(1, 1, "export");
        Ok((bytes, rows))
    }

    /// `sheet_to_database`: a sheet range (first row as header when `has_header`) into a new database.
    pub fn sheet_to_database(
        &self,
        sheet_id: &str,
        rect: Rect,
        has_header: bool,
        workspace_id: &str,
        parent_id: Option<&str>,
    ) -> Result<PageMeta> {
        let wb = self.workbook_of(sheet_id)?;
        let mut rows = self.sheet_read(&wb, |e| {
            sheet_table(
                &e.wb,
                e.engine_id(sheet_id)?,
                Some(rect),
                crate::repo::rows::MAX_ROWS.saturating_add(1),
            )
        })?;
        let meta = self.sheet_meta(sheet_id)?;
        let header: Vec<String> = if has_header && !rows.is_empty() {
            rows.remove(0)
        } else {
            (0..rows.first().map_or(1, Vec::len))
                .map(|i| format!("Column {}", i + 1))
                .collect()
        };
        let guard = Guard::new(&crate::NoProgress, super::guard::DEFAULT_BUDGET);
        let res = self.import_rows(
            &header,
            &rows,
            TableTarget::New {
                workspace_id: workspace_id.to_owned(),
                parent_id: parent_id.map(str::to_owned),
                title: meta.name,
            },
            &self.table_rules()?.with_decimal_point(),
            &guard,
        )?;
        self.page_get(&res.database_id).map(|g| g.meta)
    }

    /// `sheet_import_file` (job): an xlsx / csv file as a workbook (or, with `as_database`, a database).
    pub fn sheet_import_file(
        &self,
        name: &str,
        bytes: &[u8],
        workspace_id: &str,
        parent_id: Option<&str>,
        as_database: bool,
        progress: &dyn Progress,
    ) -> Result<(PageMeta, Vec<String>)> {
        let title = clean_title(super::zipfs::strip_ext(
            name.rsplit(['/', '\\']).next().unwrap_or(name),
        ));
        if as_database {
            let r = self.db_import_table(
                name,
                bytes,
                TableTarget::New {
                    workspace_id: workspace_id.to_owned(),
                    parent_id: parent_id.map(str::to_owned),
                    title,
                },
                None,
                progress,
            )?;
            return Ok((self.page_get(&r.database_id)?.meta, r.warnings));
        }
        let (wb, warnings) = contain(|| {
            progress.progress(0, 1, "parse");
            let opts = emp_sheets::io::ImportOptions {
                day_first: self.vault_settings().is_ok_and(|v| v.day_first()),
                ..Default::default()
            };
            let host: Arc<dyn emp_sheets::Host> = Arc::new(CacheHost::new());
            let r = parse_workbook(name, bytes, host, &opts).map_err(sheet_err)?;
            Ok((r.workbook, r.warnings))
        })?;
        let created = self.sheet_workbook_create_from(workspace_id, parent_id, &title, wb)?;
        let import_id = new_id();
        self.import_log_save(
            &import_id,
            &UndoLog {
                pages: vec![created.page.id.clone()],
                ..Default::default()
            },
        )?;
        progress.progress(1, 1, "done");
        Ok((created.page, warnings))
    }
}

/// Parses a Notion / CSV checkbox cell.
#[must_use]
pub fn checkbox_text(s: &str) -> Option<bool> {
    parse_bool(s)
}

/// Marks unused option colours as used (helper for callers building options by hand).
#[must_use]
pub fn palette_option(i: usize, name: &str) -> SelectOption {
    SelectOption {
        id: new_id(),
        name: name.to_owned(),
        color: OPTION_PALETTE[i % OPTION_PALETTE.len()],
        group: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inference() {
        assert_eq!(infer_type(&["1", "2.5", ""]), PropType::Number);
        assert_eq!(infer_type(&["$1", "$2.5"]), PropType::Money);
        assert_eq!(infer_type(&["Yes", "No"]), PropType::Checkbox);
        assert_eq!(
            infer_type(&["2026-01-01", "November 26, 2026"]),
            PropType::Date
        );
        assert_eq!(infer_type(&["a, b", "b", "c, a"]), PropType::MultiSelect);
        assert_eq!(infer_type(&["red", "blue", "red", "red"]), PropType::Select);
        assert_eq!(infer_type(&["x@y.io", "z@w.com"]), PropType::Email);
        assert_eq!(infer_type(&["https://a.io", "http://b.io"]), PropType::Url);
        assert_eq!(
            infer_type(&["hello world", "something else"]),
            PropType::Text
        );
        assert_eq!(infer_type(&[]), PropType::Text);
    }

    #[test]
    fn csv_tables() {
        let t = read_table("x.csv", b"Name;Amount\nA;1\nB;=cmd()\n", None, 10).unwrap();
        assert_eq!(t.header, vec!["Name", "Amount"]);
        assert_eq!(t.rows.len(), 2);
        assert_eq!(t.delimiter, ";");
        let p = preview(
            "x.csv",
            b"Name,Count,Tag\nA,1,x\nB,2,x\nC,3,y\nD,4,x\n",
            &TableRules::default(),
        )
        .unwrap();
        assert_eq!(p.rows, 4);
        assert_eq!(p.columns[0].inferred, PropType::Title);
        assert_eq!(p.columns[1].inferred, PropType::Number);
        assert_eq!(p.columns[2].inferred, PropType::Select);
    }

    #[test]
    fn sparse_xlsx_sheets_are_bounded() {
        // Two corner cells make the used area the whole grid: materialising it as a table
        // (a million rows of 201 display strings) used to exhaust memory.
        let mut wb = Workbook::empty(Arc::new(CacheHost::new()));
        let s = wb.add_sheet(Some("S"), None).unwrap();
        wb.set_input(s, 0, 0, "Name").unwrap();
        wb.set_input(s, 1_048_575, 16_383, "far").unwrap();
        let bytes = emp_sheets::io::xlsx_export::export_xlsx(&wb).unwrap();
        let r = read_table("x.xlsx", &bytes, None, crate::repo::rows::MAX_ROWS);
        assert!(matches!(r, Err(StoreError::TooLarge(_))), "{r:?}");
        // A small sheet still reads, and `max_rows` bounds what is materialised.
        let mut wb = Workbook::empty(Arc::new(CacheHost::new()));
        let s = wb.add_sheet(Some("S"), None).unwrap();
        for r in 0..50 {
            wb.set_input(s, r, 0, &format!("v{r}")).unwrap();
        }
        let rows = sheet_table(&wb, s, None, 10).unwrap();
        assert_eq!(rows.len(), 10);
        let far = Rect {
            r0: 0,
            c0: u32::MAX - 1,
            r1: 5,
            c1: u32::MAX,
        };
        assert!(sheet_table(&wb, s, Some(far), 10).unwrap().is_empty());
    }
}
