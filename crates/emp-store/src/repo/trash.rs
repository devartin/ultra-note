//! Rows in Trash (SPEC §11.3 `trash_rows` / `trash_rows_purge`): what a person deleted from a database (a task, a
//! transaction, a contact) waits here as pages do and comes back whole with `db_rows_restore`.
//!
//! Deleting a row only stamps `deleted_at`, so its values, notes, links, reminders and place stay as they were. Rows
//! deleted in one go share that stamp:
//! * a row that belongs to another row of the same go (a split's part, a sub-task) is listed with it, as one line;
//! * more than [`TOGETHER`] rows of one database are one line ("Transactions, 143 rows"), unless a search names them.
//!
//! Rows of a database that is in Trash itself are not listed: they come back with it. Nor is what nobody would look for:
//! the tick of a habit that was taken back, and a new row that was left without a name. All of it still leaves with the
//! rest of Trash.

use std::collections::{HashMap, HashSet};

use rusqlite::params;
use serde::Serialize;

use crate::model::{Icon, Id};
use crate::query::cells;
use crate::query::model::{PropType, Property};
use crate::repo::databases::live_properties;
use crate::repo::pages::load_meta;
use crate::repo::rows::{MAX_BATCH, load_row};
use crate::search::tokenize::normalize_term;
use crate::{Result, Store, StoreError};

/// More rows than this deleted from one database in one go are one line of Trash.
pub const TOGETHER: usize = 20;

/// The column a part of a split transaction names its transaction in. Splitting anew replaces the parts; the replaced
/// ones are not something a person deleted, so they are not offered (they still leave with the rest of Trash).
const SPLIT_PARENT: &str = "txn.split_parent";

/// A column only the record of a habit's tick has: unticking deletes the record.
const HABIT_TICK: &str = "log.habit";

/// One line of Trash that stands for rows of a database.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashedRows {
    /// Every row this line brings back, in the order they stood in.
    pub ids: Vec<Id>,
    /// How many rows a person sees go (parts and sub-tasks are not counted).
    pub count: usize,
    /// The row's title; the database's title when the line stands for many rows.
    pub title: String,
    /// The row's own icon.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<Icon>,
    /// Its database.
    pub database_id: Id,
    /// The database's title.
    pub database_title: String,
    /// The database's icon.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub database_icon: Option<Icon>,
    /// The app the database belongs to.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub app_instance_id: Option<Id>,
    /// When they were deleted.
    pub deleted_at: i64,
}

/// A deleted row, as far as Trash needs it.
struct Gone {
    id: Id,
    title: String,
    icon: Option<Icon>,
    /// Rows of the same database it belongs to.
    parents: Vec<Id>,
    /// A part whose transaction it names.
    part: bool,
    /// Added and left as it was, without a name or a note.
    blank: bool,
}

impl Store {
    /// Ids of deleted rows of `workspace_id` (every one of them; `before` keeps only those deleted earlier), without
    /// those of a database that is in Trash itself.
    fn trashed_row_ids(
        &self,
        workspace_id: Option<&str>,
        before: Option<i64>,
    ) -> Result<Vec<String>> {
        self.read(|c| {
            let mut st = c.prepare_cached(
                "SELECT r.id FROM db_rows r JOIN pages p ON p.id = r.database_id \
                 WHERE r.deleted_at IS NOT NULL AND (?1 IS NULL OR p.workspace_id = ?1) \
                 AND (?2 IS NULL OR r.deleted_at < ?2) AND p.deleted_at IS NULL",
            )?;
            let rows = st.query_map(params![workspace_id, before], |r| r.get(0))?;
            Ok(rows.collect::<rusqlite::Result<_>>()?)
        })
    }

    /// `trash_rows`: deleted rows of a workspace (or of one database), newest first, optionally only those whose title
    /// or database is called like `q`.
    pub fn trash_rows(
        &self,
        workspace_id: &str,
        database_id: Option<&str>,
        q: Option<&str>,
    ) -> Result<Vec<TrashedRows>> {
        let s = self.session()?;
        let needle = q.map(normalize_term).filter(|n| !n.is_empty());
        self.read(|c| {
            // Which rows, before any is opened: `(database, moment)` in the order Trash shows them.
            let mut gos: Vec<((Id, i64), Vec<Id>)> = Vec::new();
            let mut at: HashMap<(Id, i64), usize> = HashMap::new();
            {
                let mut st = c.prepare_cached(
                    "SELECT r.id, r.database_id, r.deleted_at FROM db_rows r JOIN pages p ON p.id = r.database_id \
                     WHERE r.deleted_at IS NOT NULL AND p.workspace_id = ?1 AND p.deleted_at IS NULL \
                     AND (?2 IS NULL OR r.database_id = ?2) ORDER BY r.deleted_at DESC, r.sort_key",
                )?;
                let mut rows = st.query(params![workspace_id, database_id])?;
                while let Some(r) = rows.next()? {
                    let key: (Id, i64) = (r.get(1)?, r.get(2)?);
                    let i = *at.entry(key.clone()).or_insert_with(|| {
                        gos.push((key, Vec::new()));
                        gos.len() - 1
                    });
                    gos[i].1.push(r.get(0)?);
                }
            }
            let mut dbs = HashMap::new();
            let mut out = Vec::new();
            for ((db, deleted_at), ids) in gos {
                if !dbs.contains_key(&db) {
                    let Some(meta) = load_meta(c, &s.codec, &db)? else {
                        continue;
                    };
                    dbs.insert(db.clone(), (meta, live_properties(c, &s.codec, &db)?));
                }
                let (meta, props) = &dbs[&db];
                if props.iter().any(|p| p.role.as_deref() == Some(HABIT_TICK)) {
                    continue;
                }
                let title_id = props
                    .iter()
                    .find(|p| p.kind == PropType::Title)
                    .map(|p| p.id.as_str());
                let own: Vec<&Property> = props
                    .iter()
                    .filter(|p| {
                        p.kind == PropType::Relation
                            && p.config.get("targetDatabaseId").and_then(|v| v.as_str())
                                == Some(db.as_str())
                    })
                    .collect();
                let mut rows = Vec::with_capacity(ids.len());
                for id in ids {
                    let Some((r, _, _)) = load_row(c, &s.codec, &id)? else {
                        continue;
                    };
                    let part = own
                        .iter()
                        .find(|p| p.role.as_deref() == Some(SPLIT_PARENT));
                    let part_of = part.map(|p| cells::ids(r.payload.values.get(&p.id)));
                    let parents = match part_of {
                        Some(of) if !of.is_empty() => of,
                        _ => own
                            .iter()
                            .filter(|p| is_parent(p))
                            .flat_map(|p| cells::ids(r.payload.values.get(&p.id)))
                            .collect(),
                    };
                    let title = title_id
                        .and_then(|t| r.payload.values.get(t))
                        .map(cells::plain_text)
                        .unwrap_or_default();
                    rows.push(Gone {
                        part: part
                            .is_some_and(|p| !cells::ids(r.payload.values.get(&p.id)).is_empty()),
                        blank: title.trim().is_empty()
                            && !r.has_body
                            && r.updated_at == r.created_at,
                        title,
                        icon: r.payload.icon,
                        id: r.id,
                        parents,
                    });
                }
                let matches = |t: &str| {
                    needle
                        .as_ref()
                        .is_none_or(|n| normalize_term(t).contains(n.as_str()))
                };
                let base = TrashedRows {
                    ids: Vec::new(),
                    count: 1,
                    title: String::new(),
                    icon: None,
                    database_id: db.clone(),
                    database_title: meta.title.clone(),
                    database_icon: meta.icon.clone(),
                    app_instance_id: meta.app_instance_id.clone(),
                    deleted_at,
                };
                let lines = nest(rows);
                let named = needle.is_some() && matches(&meta.title);
                if lines.len() > TOGETHER && (needle.is_none() || named) {
                    out.push(TrashedRows {
                        count: lines.len(),
                        title: meta.title.clone(),
                        ids: lines.into_iter().flat_map(|(_, ids)| ids).collect(),
                        ..base
                    });
                    continue;
                }
                for (row, ids) in lines {
                    if named || matches(&row.title) {
                        out.push(TrashedRows {
                            ids,
                            title: row.title,
                            icon: row.icon,
                            ..base.clone()
                        });
                    }
                }
            }
            Ok(out)
        })
    }

    /// `trash_rows_purge`: deletes rows forever, with their notes, versions, secrets and reminders. Only rows that are
    /// in Trash go: an id of a live row is refused, so nothing skips Trash.
    pub fn trash_rows_purge(&self, ids: &[String]) -> Result<()> {
        if ids.len() > MAX_BATCH {
            return Err(StoreError::TooLarge("too many rows"));
        }
        self.read(|c| {
            let mut live = c.prepare_cached(
                "SELECT EXISTS(SELECT 1 FROM db_rows WHERE id = ?1 AND deleted_at IS NULL)",
            )?;
            for id in ids {
                if live.query_row([id], |r| r.get::<_, bool>(0))? {
                    return Err(StoreError::invalid_field("ids", "the row is not in Trash"));
                }
            }
            Ok(())
        })?;
        self.db_rows_purge(ids)
    }

    /// Every deleted row of a workspace, for Empty Trash.
    pub(crate) fn trash_rows_all(&self, workspace_id: &str) -> Result<Vec<String>> {
        self.trashed_row_ids(Some(workspace_id), None)
    }

    /// Deletes rows forever that have been in Trash since before `cutoff` (maintenance).
    pub(crate) fn trash_rows_purge_before(&self, cutoff: i64) -> Result<usize> {
        let ids = self.trashed_row_ids(None, Some(cutoff))?;
        for chunk in ids.chunks(MAX_BATCH) {
            self.trash_rows_purge(chunk)?;
        }
        Ok(ids.len())
    }
}

/// A self relation that names the row above: the side that holds one row ("Parent task"), not the list of sub-tasks.
fn is_parent(p: &Property) -> bool {
    p.config.get("limit").and_then(|v| v.as_str()) == Some("one")
        || p.role.as_deref().is_some_and(|r| r.ends_with("parent"))
}

/// One entry per row a person deleted, each with the ids of the rows that went inside it. Order is kept.
fn nest(rows: Vec<Gone>) -> Vec<(Gone, Vec<Id>)> {
    let here: HashSet<Id> = rows.iter().map(|r| r.id.clone()).collect();
    let up: HashMap<Id, Id> = rows
        .iter()
        .filter_map(|r| {
            let p = r
                .parents
                .iter()
                .find(|p| here.contains(*p) && **p != r.id)?;
            Some((r.id.clone(), p.clone()))
        })
        .collect();
    let top = |id: &Id| {
        let mut cur = id.clone();
        // Two rows that name each other end the walk where it began.
        for _ in 0..64 {
            match up.get(&cur) {
                Some(p) if p != id => cur = p.clone(),
                Some(_) => return id.clone(),
                None => break,
            }
        }
        cur
    };
    let roots: HashMap<Id, Id> = here.iter().map(|id| (id.clone(), top(id))).collect();
    let mut inside: HashMap<Id, Vec<Id>> = HashMap::new();
    for r in &rows {
        if roots[&r.id] != r.id {
            inside
                .entry(roots[&r.id].clone())
                .or_default()
                .push(r.id.clone());
        }
    }
    rows.into_iter()
        // A part whose transaction is still there was replaced, not deleted.
        .filter(|r| roots[&r.id] == r.id && !r.blank && !(r.part && !up.contains_key(&r.id)))
        .map(|r| {
            let mut ids = vec![r.id.clone()];
            ids.extend(inside.remove(&r.id).unwrap_or_default());
            (r, ids)
        })
        .collect()
}
