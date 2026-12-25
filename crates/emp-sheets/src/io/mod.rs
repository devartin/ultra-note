//! xlsx and csv import/export (SPEC §14.5) with the import hardening of §9.16.
//!
//! * [`xlsx_import::import_xlsx`]: values, formulas (with cached results), merges, sheet visibility,
//!   defined names, number formats, bold/italic/underline, fills, column widths, row heights, freeze panes,
//!   the 1904 date system.
//! * [`xlsx_export::export_xlsx`]: values and formulas with cached results, styles and number formats,
//!   sizes, merges, freeze panes, defined names, conditional formats (cell rules and data bars), the sheet's
//!   filter (autofilter) and its charts.
//! * Import also keeps a sheet's autofilter (lists of values) and the charts that read cells of their own sheet.
//! * [`legacy_import::import_legacy`]: `.xls` and `.ods` values (and xls formulas) through calamine.
//! * [`csv`]: delimiter and encoding sniffing, streaming import, export with formula-injection protection.

pub(crate) mod biff;
pub mod csv;
pub mod legacy_import;
pub mod xlsx_export;
pub mod xlsx_import;
pub(crate) mod xlsx_objects;
pub(crate) mod xlsx_rules;
pub mod xlsx_styles;
pub(crate) mod xlsx_tables;

use crate::limits::IMPORT_CELL_CAP;
use crate::value::ErrorKind;
use crate::workbook::SheetError;
use std::io::{Read, Seek};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

/// Options shared by importers.
#[derive(Clone, Debug)]
pub struct ImportOptions {
    /// Maximum number of cells (default 5,000,000; above that the UI asks for confirmation).
    pub max_cells: usize,
    /// CSV: cells starting with `= + - @` become formulas instead of text.
    pub csv_formulas: bool,
    /// CSV: `3/4/2026` is 3 April (the person's date setting), unless the column itself shows the other order.
    pub day_first: bool,
    /// Cancellation flag.
    pub cancel: Option<Arc<AtomicBool>>,
}

impl Default for ImportOptions {
    fn default() -> Self {
        ImportOptions {
            max_cells: IMPORT_CELL_CAP,
            csv_formulas: false,
            day_first: false,
            cancel: None,
        }
    }
}

impl ImportOptions {
    pub(crate) fn check_cancel(&self) -> Result<(), SheetError> {
        if self
            .cancel
            .as_ref()
            .is_some_and(|c| c.load(Ordering::Relaxed))
        {
            return Err(SheetError::Io("cancelled".into()));
        }
        Ok(())
    }
}

/// Most bytes of formula text (xlsx) or formula tokens (xls) an import expands shared formulas to. A shared formula is
/// stored once and repeated for every cell that uses it, so a small file could otherwise ask for many gigabytes.
pub(crate) const MAX_SHARED_FORMULA_BYTES: usize = 128 * 1024 * 1024;

/// The refusal for a file above [`MAX_SHARED_FORMULA_BYTES`].
pub(crate) fn shared_formulas_too_large() -> SheetError {
    SheetError::TooLarge("the file’s shared formulas expand to more than 128 MiB".into())
}

/// The error for a file whose reader panicked: the importers run in `catch_unwind`, since a damaged or crafted file
/// can still trip a reader (calamine 0.40 on a short `MergeCells` record). It is the file's fault, not the app's.
pub(crate) fn damaged_file() -> SheetError {
    SheetError::Io("could not read the spreadsheet: the file is damaged".into())
}

/// The error value of a cell read by calamine. Error values Excel has and Ultranote does not (and an OpenDocument
/// error in the author's language) stay errors: `#VALUE!`, or `#FETCH!` for a value that was still loading.
pub(crate) fn error_kind(e: &calamine::CellErrorType) -> ErrorKind {
    use calamine::CellErrorType as E;
    match e {
        E::Div0 => ErrorKind::Div0,
        E::NA => ErrorKind::NA,
        E::Name => ErrorKind::Name,
        E::Null => ErrorKind::Null,
        E::Num => ErrorKind::Num,
        E::Ref => ErrorKind::Ref,
        E::Spill => ErrorKind::Spill,
        E::Calc => ErrorKind::Calc,
        E::GettingData | E::Busy => ErrorKind::Fetch,
        _ => ErrorKind::Value,
    }
}

/// Zip pre-scan limits (§9.16).
pub const ZIP_MAX_ENTRIES: usize = 10_000;
/// Total uncompressed size limit.
pub const ZIP_MAX_TOTAL: u64 = 512 * 1024 * 1024;
/// Per-entry compression ratio limit.
pub const ZIP_MAX_RATIO: u64 = 100;

/// Pre-scan a zip archive before anything is decompressed: entry count, total size, compression ratio,
/// encryption, path traversal and symlinks.
pub fn prescan_zip<R: Read + Seek>(reader: R) -> Result<(), SheetError> {
    let mut z = zip::ZipArchive::new(reader)
        .map_err(|e| SheetError::Io(format!("not a valid xlsx file: {e}")))?;
    if z.len() > ZIP_MAX_ENTRIES {
        return Err(SheetError::TooLarge(format!(
            "archive has more than {ZIP_MAX_ENTRIES} entries"
        )));
    }
    let mut total: u64 = 0;
    for i in 0..z.len() {
        let f = z
            .by_index_raw(i)
            .map_err(|e| SheetError::Io(e.to_string()))?;
        let name = f
            .name()
            .map_err(|e| SheetError::Invalid(format!("unreadable archive entry name: {e}")))?
            .into_owned();
        if f.encrypted() {
            return Err(SheetError::Invalid(
                "encrypted archive entries are not supported".into(),
            ));
        }
        if name.contains("..")
            || name.starts_with('/')
            || name.starts_with('\\')
            || name.contains(':')
            || f.is_symlink()
        {
            return Err(SheetError::Invalid(format!("unsafe archive entry: {name}")));
        }
        let size = f.size();
        let csize = f.compressed_size().max(1);
        if size / csize > ZIP_MAX_RATIO && size > 1024 * 1024 {
            return Err(SheetError::TooLarge(format!(
                "entry {name} is compressed more than {ZIP_MAX_RATIO}:1"
            )));
        }
        total = total.saturating_add(size);
        if total > ZIP_MAX_TOTAL {
            return Err(SheetError::TooLarge(
                "archive expands to more than 512 MiB".into(),
            ));
        }
    }
    // The checks above trust the sizes declared in the central directory, but the decompressor
    // does not stop at the declared size, and calamine reads entries itself. Inflate every entry
    // once (into a sink) and refuse any that produces more than it declared, so a lying header
    // cannot smuggle a deflate bomb past the size and ratio limits.
    for i in 0..z.len() {
        let f = z.by_index(i).map_err(|e| SheetError::Io(e.to_string()))?;
        let declared = f.size();
        let mut limited = f.take(declared.saturating_add(1));
        let actual = std::io::copy(&mut limited, &mut std::io::sink())
            .map_err(|e| SheetError::Io(format!("damaged archive entry: {e}")))?;
        if actual > declared {
            return Err(SheetError::TooLarge(
                "an archive entry is larger than its declared size".into(),
            ));
        }
    }
    Ok(())
}

/// Read a zip entry fully, bounded by its declared size (and the global limit).
pub(crate) fn read_entry<R: Read + Seek>(
    z: &mut zip::ZipArchive<R>,
    name: &str,
) -> Option<Vec<u8>> {
    let f = z.by_name(name).ok()?;
    let limit = f.size().min(ZIP_MAX_TOTAL);
    let mut out = Vec::with_capacity(limit.min(64 * 1024 * 1024) as usize);
    f.take(limit + 1).read_to_end(&mut out).ok()?;
    if out.len() as u64 > limit {
        return None;
    }
    Some(out)
}
