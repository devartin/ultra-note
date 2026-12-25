//! Workspaces (SPEC §10.2 `workspaces`, §11.3 Workspaces).

use std::sync::Arc;

use emp_crypto::TableTag;
use rusqlite::{Connection, OptionalExtension, params};

use crate::codec::{Codec, RecordLoc};
use crate::model::sort_key::key_between;
use crate::model::{
    Icon, Workspace, WorkspaceDefaults, WorkspaceOpen, WorkspacePatch, WorkspacePayload,
    ids::new_id, validate_title,
};
use crate::vault::StoreEvent;
use crate::{Result, Store, StoreError};

/// Recents kept per workspace.
pub const MAX_RECENTS: usize = 50;
/// Favourites kept per workspace.
pub const MAX_FAVORITES: usize = 500;
/// A visit to the page that is already the most recent one is written again only after this long (ms).
const RECENT_REWRITE_MS: i64 = 60_000;

/// A decoded workspace row.
#[derive(Debug, Clone)]
pub(crate) struct WsRow {
    pub id: String,
    pub rev: i64,
    pub payload: WorkspacePayload,
}

pub(crate) fn load_ws(conn: &Connection, codec: &Codec, id: &str) -> Result<Option<WsRow>> {
    let raw: Option<(i64, i64, Vec<u8>)> = conn
        .prepare_cached("SELECT rev, enc, payload FROM workspaces WHERE id = ?1")?
        .query_row([id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .optional()?;
    raw.map(|(rev, enc, payload)| {
        let loc = RecordLoc::row(TableTag::Workspaces, id, u64::try_from(rev).unwrap_or(0));
        Ok(WsRow {
            id: id.to_owned(),
            rev,
            payload: codec.decode(&loc, enc, &payload)?,
        })
    })
    .transpose()
}

pub(crate) fn save_ws(conn: &Connection, codec: &Codec, row: &WsRow, now: i64) -> Result<()> {
    let loc = RecordLoc::row(
        TableTag::Workspaces,
        &row.id,
        u64::try_from(row.rev).unwrap_or(0),
    );
    let e = codec.encode(&loc, &row.payload)?;
    conn.prepare_cached(
        "UPDATE workspaces SET rev = ?2, updated_at = ?3, enc = ?4, payload = ?5 WHERE id = ?1",
    )?
    .execute(params![row.id, row.rev, now, e.enc, e.payload])?;
    Ok(())
}

fn to_dto(row: &WsRow) -> Workspace {
    Workspace {
        id: row.id.clone(),
        name: row.payload.name.clone(),
        icon: row.payload.icon.clone(),
        favorites: row.payload.favorites.clone(),
        defaults: row.payload.defaults.clone(),
        daily_template_id: row.payload.daily_template_id.clone(),
    }
}

impl Store {
    /// `workspace_list`, in sidebar order.
    pub fn workspace_list(&self) -> Result<Vec<Workspace>> {
        let s = self.session()?;
        self.read(|c| {
            let ids: Vec<String> = {
                let mut st = c.prepare_cached("SELECT id FROM workspaces ORDER BY sort_key, id")?;
                let rows = st.query_map([], |r| r.get(0))?;
                rows.collect::<rusqlite::Result<_>>()?
            };
            let mut out = Vec::with_capacity(ids.len());
            for id in ids {
                if let Some(row) = load_ws(c, &s.codec, &id)? {
                    out.push(to_dto(&row));
                }
            }
            Ok(out)
        })
    }

    /// One workspace.
    pub fn workspace_get(&self, id: &str) -> Result<Workspace> {
        let s = self.session()?;
        self.read(|c| load_ws(c, &s.codec, id))?
            .map(|r| to_dto(&r))
            .ok_or(StoreError::NotFound("workspace"))
    }

    /// `workspace_create`.
    pub fn workspace_create(&self, name: &str, icon: Option<Icon>) -> Result<Workspace> {
        validate_title(name)?;
        let s = self.session()?;
        let id = new_id();
        let now = self.now();
        let payload = WorkspacePayload {
            v: 1,
            name: name.to_owned(),
            icon,
            favorites: Vec::new(),
            recents: Vec::new(),
            recent_at: std::collections::BTreeMap::new(),
            defaults: WorkspaceDefaults::default(),
            daily_template_id: None,
        };
        let row = WsRow {
            id: id.clone(),
            rev: 1,
            payload,
        };
        let e = s
            .codec
            .encode(&RecordLoc::row(TableTag::Workspaces, &id, 1), &row.payload)?;
        let dto = to_dto(&row);
        self.write(move |tx| {
            let last: Option<String> = tx
                .query_row("SELECT max(sort_key) FROM workspaces", [], |r| r.get(0))
                .optional()?
                .flatten();
            let key = key_between(last.as_deref(), None)?;
            tx.prepare_cached(
                "INSERT INTO workspaces (id, sort_key, created_at, updated_at, rev, enc, payload) VALUES (?1, ?2, ?3, ?3, 1, ?4, ?5)",
            )?
            .execute(params![id, key, now, e.enc, e.payload])?;
            Ok(())
        })?;
        Ok(dto)
    }

    /// `workspace_update`.
    pub fn workspace_update(&self, id: &str, patch: WorkspacePatch) -> Result<Workspace> {
        if let Some(n) = &patch.name {
            validate_title(n)?;
        }
        if patch
            .favorites
            .as_ref()
            .is_some_and(|f| f.len() > MAX_FAVORITES)
        {
            return Err(StoreError::TooLarge("favorites"));
        }
        let s = self.session()?;
        let now = self.now();
        let id = id.to_owned();
        self.write(move |tx| {
            let mut row = load_ws(tx, &s.codec, &id)?.ok_or(StoreError::NotFound("workspace"))?;
            if let Some(n) = patch.name {
                row.payload.name = n;
            }
            if let Some(i) = patch.icon {
                row.payload.icon = i;
            }
            if let Some(f) = patch.favorites {
                // Only live pages of this workspace, each once: a page that went to Trash (or another workspace)
                // must not come back because a client wrote back a list it still had in memory.
                let mut live = tx.prepare_cached(
                    "SELECT 1 FROM pages WHERE id = ?1 AND workspace_id = ?2 AND deleted_at IS NULL",
                )?;
                let mut seen = std::collections::HashSet::new();
                let mut kept = Vec::with_capacity(f.len());
                for page in f {
                    if seen.contains(&page) || !live.exists(params![page, id])? {
                        continue;
                    }
                    seen.insert(page.clone());
                    kept.push(page);
                }
                row.payload.favorites = kept;
            }
            if let Some(d) = patch.defaults {
                row.payload.defaults = d;
            }
            if let Some(t) = patch.daily_template_id {
                row.payload.daily_template_id = t;
            }
            row.rev += 1;
            save_ws(tx, &s.codec, &row, now)?;
            Ok(to_dto(&row))
        })
    }

    /// `workspace_delete`: deletes a workspace for good, with everything in it: pages (Trash too), databases and their
    /// rows, spreadsheets, files, installed apps and reminders. The last workspace can't be deleted.
    pub fn workspace_delete(&self, id: &str) -> Result<()> {
        let s = self.session()?;
        let sess = Arc::clone(&s);
        let ws = id.to_owned();
        let (pages, instances, blobs) = self.write(move |tx| {
            load_ws(tx, &sess.codec, &ws)?.ok_or(StoreError::NotFound("workspace"))?;
            let n: i64 = tx.query_row("SELECT count(*) FROM workspaces", [], |r| r.get(0))?;
            if n <= 1 {
                return Err(StoreError::invalid(
                    "This is your only workspace, so it can’t be deleted.",
                ));
            }
            let list = |sql: &str| -> Result<Vec<String>> {
                let mut st = tx.prepare(sql)?;
                let rows = st.query_map([&ws], |r| r.get(0))?;
                Ok(rows.collect::<rusqlite::Result<_>>()?)
            };
            let pages = list("SELECT id FROM pages WHERE workspace_id = ?1")?;
            let instances = list("SELECT id FROM lifeapp_instances WHERE workspace_id = ?1")?;
            let blobs = list(
                "SELECT DISTINCT blob_name FROM assets WHERE workspace_id = ?1 AND blob_name NOT IN \
                 (SELECT blob_name FROM assets WHERE workspace_id <> ?1)",
            )?;
            crate::repo::rows::delete_row_secrets(tx, &sess.codec, &pages)?;
            tx.execute("DELETE FROM workspaces WHERE id = ?1", [&ws])?;
            Ok((pages, instances, blobs))
        })?;
        for b in &blobs {
            let _ = std::fs::remove_file(self.blob_file(b));
        }
        for i in &instances {
            self.invalidate_metrics(i);
        }
        crate::repo::workbooks::forget_engines(&s, &pages);
        self.search_drop_snapshot(&s);
        {
            let mut idx = s.search.write();
            let mut links = s.links.write();
            for row in idx.remove_rows_of(&pages.iter().map(String::as_str).collect()) {
                links.remove(&row);
            }
            for p in &pages {
                idx.remove(p);
                links.remove(p);
            }
        }
        // Reminders whose page or row is gone go with it.
        self.reminder_list(0, 0)?;
        self.emit(StoreEvent::TreeChanged {
            workspace_id: id.to_owned(),
            upserted: Vec::new(),
            removed: pages,
        });
        Ok(())
    }

    /// Records a page visit in the workspace's recents (most recent first) with the time it was opened.
    pub fn workspace_touch_recent(&self, workspace_id: &str, page_id: &str) -> Result<()> {
        let s = self.session()?;
        let now = self.now();
        let (ws, page) = (workspace_id.to_owned(), page_id.to_owned());
        self.write(move |tx| {
            let mut row = load_ws(tx, &s.codec, &ws)?.ok_or(StoreError::NotFound("workspace"))?;
            let p = &mut row.payload;
            // Opening the page that is already first within a minute changes nothing worth a write.
            let fresh = p
                .recent_at
                .get(&page)
                .is_some_and(|t| now - t < RECENT_REWRITE_MS);
            if p.recents.first() == Some(&page) && fresh {
                return Ok(());
            }
            p.recents.retain(|r| *r != page);
            p.recents.insert(0, page.clone());
            p.recents.truncate(MAX_RECENTS);
            p.recent_at.insert(page, now);
            let kept: std::collections::HashSet<&String> = p.recents.iter().collect();
            p.recent_at.retain(|id, _| kept.contains(id));
            row.rev += 1;
            save_ws(tx, &s.codec, &row, now)
        })
    }

    /// `workspace_touch_recent({ pageId })`: the person opened a page, spreadsheet or database (the shell calls it on
    /// every route to one). Background reads (`page_get` from previews, Home's checklist) are not visits. Templates
    /// and pages in Trash are not recorded.
    pub fn page_visited(&self, page_id: &str) -> Result<()> {
        let s = self.session()?;
        let meta = crate::repo::pages::session_meta(self, &s, page_id)?
            .ok_or(StoreError::NotFound("page"))?;
        if meta.deleted_at.is_some() || meta.flags.template == Some(true) {
            return Ok(());
        }
        let workspace_id = meta.workspace_id;
        self.workspace_touch_recent(&workspace_id, page_id)
    }

    /// `workspace_open`: the workspace, its live page tree and recents, those in Trash included (the app adds
    /// `lifeapps` / `lastRoute`).
    ///
    /// The vault-open upgrade of older app installs (which renames and moves app pages) runs first, so the tree the
    /// app loads already has the new names and places.
    pub fn workspace_open(&self, id: &str) -> Result<WorkspaceOpen> {
        let s = self.session()?;
        self.lifeapp_ensure_upgraded();
        let row = self
            .read(|c| load_ws(c, &s.codec, id))?
            .ok_or(StoreError::NotFound("workspace"))?;
        let pages = self.page_tree(id)?;
        let live: std::collections::HashSet<&str> = pages.iter().map(|p| p.id.as_str()).collect();
        // Pages in Trash keep their place, as they do in the open app's list: Home and the pickers show only pages of
        // the loaded tree, so a page restored after a relaunch is back in Recent where it was, here and after the
        // next relaunch alike. Only ids whose page is gone for good are left out.
        let recents: Vec<String> = self.read(|c| {
            let mut trashed = c.prepare_cached(
                "SELECT 1 FROM pages WHERE id = ?1 AND workspace_id = ?2 AND deleted_at IS NOT NULL",
            )?;
            let mut out = Vec::with_capacity(row.payload.recents.len());
            for r in &row.payload.recents {
                if live.contains(r.as_str()) || trashed.exists(params![r, id])? {
                    out.push(r.clone());
                }
            }
            Ok(out)
        })?;
        let recent_at = recents
            .iter()
            .filter_map(|r| row.payload.recent_at.get(r).map(|t| (r.clone(), *t)))
            .collect();
        let lifeapps = self.lifeapp_instances(id)?;
        // Favourites saved before pages left (older versions kept them) are not shown.
        let mut workspace = to_dto(&row);
        workspace.favorites.retain(|f| live.contains(f.as_str()));
        Ok(WorkspaceOpen {
            workspace,
            pages,
            recents,
            recent_at,
            lifeapps,
        })
    }
}
