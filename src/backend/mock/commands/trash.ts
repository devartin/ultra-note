/**
 * trash_list / trash_empty: deleted pages (their roots) and trash_rows / trash_rows_purge: rows deleted from databases.
 * Both are kept for `trashRetentionDays` (default 30, D-24). The rules for rows are those of `emp-store/repo/trash.rs`.
 */
import { BackendError } from '../../errors';
import type { CellValue, Id, PageMeta, TrashedRows } from '../../types';
import type { MockCtx, MockHandlers, PageRecord } from '../ctx';
import { compareKeys } from '@/lib/fractional-index';
import { fold } from '../lib/search';
import { vaultSettings } from '../lib/settings';
import type { DbRecord, PropRecord, RowRecord } from './db';

/** More rows than this deleted from one database in one go are one line (Rust `TOGETHER`). */
const TOGETHER = 20;
/** A split's part names its transaction here; parts replaced by a new split are not offered. */
const SPLIT_PARENT = 'txn.split_parent';
/** The record of a habit's tick: unticking deletes it, and nobody looks for it in Trash. */
const HABIT_TICK = 'log.habit';

const DAY = 86_400_000;

/** Purge trash roots older than the retention window. */
export function purgeExpired(ctx: MockCtx, workspaceId?: Id): number {
  const keepMs = vaultSettings(ctx).trashRetentionDays * DAY;
  const cutoff = ctx.clock.now() - keepMs;
  const expired = ctx.pages
    .table()
    .filter((p) => !!p.trashRoot && !!p.deletedAt && p.deletedAt < cutoff && (!workspaceId || p.workspaceId === workspaceId));
  if (expired.length) ctx.pages.purge(expired.map((p) => p.id));
  const rows = goneRows(ctx, workspaceId).filter((r) => r.deletedAt! < cutoff);
  if (rows.length) purgeRows(ctx, rows.map((r) => r.id));
  return expired.length + rows.length;
}

// ───────────────────────────────────────────────────────────────────────────── rows

const rowsOf = (ctx: MockCtx) => ctx.db.table<RowRecord>('db_rows');

/** Deleted rows of the databases that are not in Trash themselves. */
function goneRows(ctx: MockCtx, workspaceId?: Id): RowRecord[] {
  const live = new Map<Id, boolean>();
  const listed = (db: Id) => {
    if (!live.has(db)) {
      const page = ctx.pages.get(db);
      live.set(db, !!page && !page.deletedAt && (!workspaceId || page.workspaceId === workspaceId));
    }
    return live.get(db)!;
  };
  return rowsOf(ctx).filter((r) => !!r.deletedAt && listed(r.databaseId));
}

/** Rows leave with their notes, versions, secrets and reminders. */
function purgeRows(ctx: MockCtx, ids: Id[]): void {
  const gone = new Set(ids);
  for (const id of ids) {
    rowsOf(ctx).delete(id);
    ctx.docs.delete(id);
  }
  ctx.db.table<{ id: Id; targetId: Id }>('versions').deleteWhere((v) => gone.has(v.targetId));
  ctx.db.table<{ id: string }>('db_secrets').deleteWhere((x) => gone.has(x.id.split(':')[1]));
  ctx.db.table<{ id: Id; targetKind: string; targetId: Id }>('reminders').deleteWhere((r) => r.targetKind === 'row' && gone.has(r.targetId));
}

const textOf = (v: CellValue | undefined): string => (v?.t === 'text' ? v.v.map((r) => r.text).join('') : '');
const linksOf = (v: CellValue | undefined): Id[] => (v?.t === 'relation' ? v.v : []);

interface Gone {
  row: RowRecord;
  up?: Id;
  part: boolean;
  /** Added and left as it was, without a name or a note. */
  blank: boolean;
}

/** One entry per row a person deleted, with the rows that went inside it (a split's parts, sub-tasks). */
function nest(rows: Gone[]): { row: RowRecord; ids: Id[] }[] {
  const byId = new Map(rows.map((g) => [g.row.id, g]));
  const top = (g: Gone): Id => {
    let cur = g;
    for (let i = 0; i < 64 && cur.up; i++) {
      if (cur.up === g.row.id) return g.row.id;
      cur = byId.get(cur.up)!;
    }
    return cur.row.id;
  };
  const inside = new Map<Id, Id[]>();
  for (const g of rows) {
    const t = top(g);
    if (t !== g.row.id) inside.set(t, [...(inside.get(t) ?? []), g.row.id]);
  }
  return rows.filter((g) => top(g) === g.row.id && !g.blank && !(g.part && !g.up)).map((g) => ({ row: g.row, ids: [g.row.id, ...(inside.get(g.row.id) ?? [])] }));
}

function trashedRows(ctx: MockCtx, req: { workspaceId: Id; databaseId?: Id; q?: string }): TrashedRows[] {
  const q = req.q ? fold(req.q.trim()) : '';
  const gos = new Map<string, RowRecord[]>();
  const rows = goneRows(ctx, req.workspaceId)
    .filter((r) => !req.databaseId || r.databaseId === req.databaseId)
    .sort((a, b) => b.deletedAt! - a.deletedAt! || compareKeys(a.sortKey, b.sortKey));
  for (const r of rows) {
    const key = `${r.deletedAt}:${r.databaseId}`;
    gos.set(key, [...(gos.get(key) ?? []), r]);
  }
  const out: TrashedRows[] = [];
  for (const go of gos.values()) {
    const db = go[0].databaseId;
    if (ctx.db.table<PropRecord>('db_properties').find((p) => p.databaseId === db && !p.deletedAt && p.role === HABIT_TICK)) continue;
    const page = ctx.pages.toMeta(ctx.pages.get(db)!);
    const primary = ctx.db.table<DbRecord>('db_databases').get(db)?.primaryPropId ?? '';
    const own = ctx.db.table<PropRecord>('db_properties').filter((p) => p.databaseId === db && !p.deletedAt && p.type === 'relation' && p.config.targetDatabaseId === db);
    const split = own.find((p) => p.role === SPLIT_PARENT);
    const ups = own.filter((p) => p.config.limit === 'one' || p.role?.endsWith('parent'));
    const here = new Set(go.map((r) => r.id));
    const lines = nest(
      go.map((row) => {
        const of = split ? linksOf(row.values[split.id]) : [];
        const all = of.length ? of : ups.flatMap((p) => linksOf(row.values[p.id]));
        const blank = !textOf(row.values[primary]).trim() && !ctx.docs.get(row.id) && row.updatedAt === row.createdAt;
        return { row, up: all.find((id) => here.has(id) && id !== row.id), part: of.length > 0, blank };
      }),
    );
    const base = {
      databaseId: db,
      databaseTitle: page.title,
      ...(page.icon ? { databaseIcon: page.icon } : {}),
      ...(page.appInstanceId ? { appInstanceId: page.appInstanceId } : {}),
      deletedAt: go[0].deletedAt!,
    };
    const named = !!q && fold(page.title).includes(q);
    if (lines.length > TOGETHER && (!q || named)) {
      out.push({ ids: lines.flatMap((l) => l.ids), count: lines.length, title: page.title, ...base });
      continue;
    }
    for (const { row, ids } of lines) {
      const title = textOf(row.values[primary]);
      if (!q || named || fold(title).includes(q)) out.push({ ids, count: 1, title, ...(row.icon ? { icon: row.icon } : {}), ...base });
    }
  }
  return out;
}

function roots(ctx: MockCtx, workspaceId: Id): PageRecord[] {
  return ctx.pages.table().filter((p) => p.workspaceId === workspaceId && !!p.deletedAt && !!p.trashRoot);
}

export const handlers: MockHandlers = {
  trash_list: (req, ctx) => {
    purgeExpired(ctx, req.workspaceId);
    const q = req.q ? fold(req.q.trim()) : '';
    return roots(ctx, req.workspaceId)
      .filter((p) => !q || fold(p.title).includes(q))
      .sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0))
      // As Rust: a root's `hasChildren` says whether sub-pages went to Trash with it (they aren't listed themselves).
      .map((p): PageMeta => ({ ...ctx.pages.toMeta(p), hasChildren: !!ctx.pages.table().find((c) => c.parentId === p.id && !!c.deletedAt && !c.trashRoot) }));
  },
  trash_rows: (req, ctx) => {
    purgeExpired(ctx, req.workspaceId);
    return trashedRows(ctx, req);
  },
  trash_rows_purge: (req, ctx) => {
    if (req.ids.length > 1000) throw new BackendError('TOO_LARGE', 'too many rows');
    if (req.ids.some((id) => rowsOf(ctx).get(id) && !rowsOf(ctx).get(id)!.deletedAt)) throw new BackendError('INVALID', 'the row is not in Trash', { field: 'ids' });
    purgeRows(ctx, req.ids);
  },
  trash_empty: async (req, ctx) => {
    const list = roots(ctx, req.workspaceId);
    const rows = goneRows(ctx, req.workspaceId).map((r) => r.id);
    let n = 0;
    for (const p of list) {
      ctx.checkCancelled();
      ctx.pages.purge([p.id]);
      n++;
      ctx.progress(n, list.length + rows.length, 'Emptying Trash');
      if (list.length > 20 && n % 20 === 0) await ctx.sleep(0);
    }
    purgeRows(ctx, rows);
    return { purged: n + rows.length };
  },
};
