//! The function table the browser mock follows: every function's argument count and argument kinds, written to
//! `tests/fixtures/function-table.json`. The mock (`src/features/sheets/engine/functions.ts`) checks its own table
//! against that file (`engine.test.ts`), so a formula the desktop refuses at entry (`ROUND takes 2 arguments`) or
//! spreads over a range is refused or spread the same way in the browser demo.
//!
//! The file is compared, not rewritten: after changing a function, run with `UPDATE_FUNCTION_TABLE=1` to write it.

use emp_sheets::functions::{ArgKind, all_functions};
use std::fmt::Write as _;
use std::path::PathBuf;

/// `{"NAME":[min,max,"kinds"],…}` sorted by name, one function per line. Kinds are `V` (a value: arrays are spread
/// over it) or `R` (passed as is), with `@n` when the repeating tail starts at `n` instead of the last kind.
fn table() -> String {
    let mut out = String::from("{\n");
    let all = all_functions();
    for (i, f) in all.iter().enumerate() {
        let mut kinds: String = f
            .arg_kinds
            .iter()
            .map(|k| match k {
                ArgKind::Value => 'V',
                ArgKind::Range => 'R',
            })
            .collect();
        if f.repeat_from != usize::MAX
            && !f.arg_kinds.is_empty()
            && f.repeat_from < f.arg_kinds.len() - 1
        {
            let _ = write!(kinds, "@{}", f.repeat_from);
        }
        let sep = if i + 1 < all.len() { "," } else { "" };
        let _ = writeln!(
            out,
            "  \"{}\": [{}, {}, \"{}\"]{sep}",
            f.name, f.min_args, f.max_args, kinds
        );
    }
    out.push_str("}\n");
    out
}

#[test]
fn function_table_fixture_is_current() {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/function-table.json");
    let now = table();
    if std::env::var_os("UPDATE_FUNCTION_TABLE").is_some() {
        std::fs::write(&path, &now).expect("write the function table");
        return;
    }
    let saved = std::fs::read_to_string(&path).unwrap_or_default();
    assert!(
        saved == now,
        "tests/fixtures/function-table.json is out of date: run `UPDATE_FUNCTION_TABLE=1 cargo test -p emp-sheets --test arity`, then update the mock's table in src/features/sheets/engine/functions.ts until engine.test.ts passes"
    );
}
