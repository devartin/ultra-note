//! Per-connection settings (SPEC §10.1).

use rusqlite::Connection;
use rusqlite::config::DbConfig;
use rusqlite::limits::Limit;

use crate::Result;

/// `SQLITE_LIMIT_LENGTH`: 64 MiB.
pub const LIMIT_LENGTH: i32 = 64 * 1024 * 1024;
/// `SQLITE_LIMIT_SQL_LENGTH`: 1 MiB.
pub const LIMIT_SQL_LENGTH: i32 = 1024 * 1024;
/// `SQLITE_LIMIT_ATTACHED`: 1.
pub const LIMIT_ATTACHED: i32 = 1;

/// Pragmas run on every connection. `journal_mode` is set separately because it returns a row.
const PRAGMAS: &[(&str, &str)] = &[
    ("synchronous", "NORMAL"),
    ("foreign_keys", "ON"),
    ("secure_delete", "ON"),
    ("temp_store", "MEMORY"),
    ("trusted_schema", "OFF"),
    ("cell_size_check", "ON"),
    ("mmap_size", "268435456"),
    ("cache_size", "-32768"),
    ("busy_timeout", "5000"),
    ("wal_autocheckpoint", "1000"),
    // On a Mac a plain fsync may leave data in the drive's own cache (other systems ignore this one).
    ("checkpoint_fullfsync", "ON"),
];

/// Connection-level hardening: `DEFENSIVE`, limits, no extension loading (never enabled in this build).
pub fn harden(conn: &Connection) -> Result<()> {
    conn.set_db_config(DbConfig::SQLITE_DBCONFIG_DEFENSIVE, true)?;
    conn.set_db_config(DbConfig::SQLITE_DBCONFIG_TRUSTED_SCHEMA, false)?;
    conn.set_limit(Limit::SQLITE_LIMIT_LENGTH, LIMIT_LENGTH)?;
    conn.set_limit(Limit::SQLITE_LIMIT_SQL_LENGTH, LIMIT_SQL_LENGTH)?;
    conn.set_limit(Limit::SQLITE_LIMIT_ATTACHED, LIMIT_ATTACHED)?;
    Ok(())
}

/// Applies the §10.1 pragmas (and WAL mode when `wal` is set; read-only connections skip it).
pub fn apply(conn: &Connection, wal: bool) -> Result<()> {
    if wal {
        let mode: String = conn.query_row("PRAGMA journal_mode = WAL", [], |r| r.get(0))?;
        if !mode.eq_ignore_ascii_case("wal") {
            return Err(crate::StoreError::Internal(format!(
                "could not enable WAL (got {mode})"
            )));
        }
    }
    for (name, value) in PRAGMAS {
        conn.pragma_update(None, name, value)?;
    }
    Ok(())
}

/// Page cache of a reader connection (KiB, negative = size): reads are mostly served from the 256 MiB memory map,
/// so the four readers keep a small cache each and the writer keeps the 32 MiB one (SPEC §10.1 sizes).
pub const READER_CACHE: &str = "-8192";

/// Settings of a read-only reader connection: the §10.1 pragmas with a smaller page cache ([`READER_CACHE`]).
pub fn apply_reader(conn: &Connection) -> Result<()> {
    apply(conn, false)?;
    conn.pragma_update(None, "cache_size", READER_CACHE)?;
    Ok(())
}

/// Refreshes the planner statistics (`sqlite_stat1`) where SQLite thinks they help. `first` is the call right after
/// a connection opened (`0x10002`: also look at tables never analysed); later calls (idle, before close) use the
/// default mask. `analysis_limit` bounds the work to a few milliseconds even on large vaults.
pub fn optimize(conn: &Connection, first: bool) -> Result<()> {
    conn.execute_batch(if first {
        "PRAGMA analysis_limit=400; PRAGMA optimize=0x10002;"
    } else {
        "PRAGMA analysis_limit=400; PRAGMA optimize;"
    })?;
    Ok(())
}

/// Pragmas applied once, before the first table is created.
pub fn apply_creation(conn: &Connection) -> Result<()> {
    conn.pragma_update(None, "page_size", 4096)?;
    conn.pragma_update(None, "auto_vacuum", "INCREMENTAL")?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pragmas_apply_on_memory_db() {
        let c = Connection::open_in_memory().unwrap();
        harden(&c).unwrap();
        apply(&c, false).unwrap();
        let fk: i64 = c
            .query_row("PRAGMA foreign_keys", [], |r| r.get(0))
            .unwrap();
        assert_eq!(fk, 1);
        let sd: i64 = c
            .query_row("PRAGMA secure_delete", [], |r| r.get(0))
            .unwrap();
        assert_eq!(sd, 1);
        assert_eq!(c.limit(Limit::SQLITE_LIMIT_ATTACHED).unwrap(), 1);
    }

    #[test]
    fn readers_keep_a_smaller_cache() {
        let c = Connection::open_in_memory().unwrap();
        apply_reader(&c).unwrap();
        let size: i64 = c.query_row("PRAGMA cache_size", [], |r| r.get(0)).unwrap();
        assert_eq!(size, -8192);
    }

    #[test]
    fn optimize_runs_on_a_hardened_connection_and_writes_statistics() {
        let c = Connection::open_in_memory().unwrap();
        harden(&c).unwrap();
        apply(&c, false).unwrap();
        c.execute_batch(
            "CREATE TABLE t (a INTEGER, b TEXT); CREATE INDEX t_a ON t(a);\
             WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 500) \
             INSERT INTO t SELECT i % 7, 'x' FROM n;",
        )
        .unwrap();
        optimize(&c, true).unwrap();
        optimize(&c, false).unwrap();
        let stats: i64 = c
            .query_row(
                "SELECT count(*) FROM sqlite_master WHERE name = 'sqlite_stat1'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(stats, 1);
    }
}
