/**
 * What a mention of a database row (a task, a client, a payment) and of a heading shows: the row's title now, its icon
 * and, where the database says what "done" means, whether it is ticked; the heading's words now. Read once per row or
 * page however often it is mentioned, and again when it changes.
 */
import { api, listen } from '@/backend';
import type { Icon, Id, OutlineItem } from '@/backend/types';
import { doneTarget, isDone } from '@/features/databases/views/doneCheck';
import { rowTitle } from '@/features/databases/engine/values';
import { useTree } from '@/stores/tree';

export interface RowInfo {
  id: Id;
  title: string;
  icon?: Icon;
  databaseId: Id;
  /** Ticked or not, for rows of a database that says what done means. */
  done?: boolean;
}

/** A little store: `read` answers at once when it knows, asks once when it does not, and tells its readers. */
function store<T>(load: (id: Id) => Promise<T | null>) {
  const known = new Map<Id, T | null>();
  const asking = new Set<Id>();
  const again = new Set<Id>();
  const readers = new Set<() => void>();
  const ask = (id: Id) => {
    if (asking.has(id)) return void again.add(id);
    asking.add(id);
    void load(id)
      .catch(() => null)
      .then((v) => {
        asking.delete(id);
        known.set(id, v);
        readers.forEach((f) => f());
        if (again.delete(id)) ask(id);
      });
  };
  return {
    known,
    readers,
    refresh: ask,
    /** Undefined while it is read, null when there is no such thing. */
    read(id: Id | null | undefined): T | null | undefined {
      if (!id) return null;
      if (known.has(id)) return known.get(id);
      if (!asking.has(id)) ask(id);
      return undefined;
    },
  };
}

const rows = store<RowInfo>(async (id) => {
  const { row, databaseId, deletedAt } = await api.db.rowGet({ id });
  const meta = useTree.getState().byId.get(databaseId) ?? (await api.page.getMeta({ ids: [databaseId] }))[0];
  // In Trash, itself or with its database: gone for whoever reads the page.
  if (deletedAt || !meta || meta.deletedAt) return null;
  const { database, properties } = await api.db.getSchema({ id: databaseId });
  const done = doneTarget(properties, properties.filter((p) => !p.hidden));
  return { id, title: rowTitle(row, database.primaryPropId), icon: row.icon ?? meta.icon, databaseId, ...(done ? { done: isDone(row, done) } : {}) };
});

const outlines = store<OutlineItem[]>((id) => api.page.outline({ id }));

export const rowInfo = rows.read;

let off: (() => void) | null = null;
/** Runs `fn` when a mentioned row or heading may read differently. */
export function subscribeRowInfo(fn: () => void): () => void {
  rows.readers.add(fn);
  outlines.readers.add(fn);
  if (!off) {
    const a = listen('db:changed', (e) => {
      for (const [id, r] of rows.known) if (e.rowIds ? e.rowIds.includes(id) : !r || r.databaseId === e.databaseId) rows.refresh(id);
    });
    const b = listen('tree:changed', (e) => {
      const moved = new Set([...e.removed, ...e.upserted.map((m) => m.id)]);
      for (const id of outlines.known.keys()) if (moved.has(id)) outlines.refresh(id);
      for (const [id, r] of rows.known) if (!r || moved.has(r.databaseId)) rows.refresh(id);
    });
    off = () => (a(), b());
  }
  return () => {
    rows.readers.delete(fn);
    outlines.readers.delete(fn);
    if (!rows.readers.size && off) {
      off();
      off = null;
      // Nobody watches for changes now: ask afresh next time.
      rows.known.clear();
      outlines.known.clear();
    }
  };
}

/** The words now of the heading a page mention names; what it was called then while they are read, or when it is gone. */
export function headingOf(attrs: { pageId?: unknown; blockId?: unknown; heading?: unknown }): string {
  const said = String(attrs.heading ?? '');
  const now = attrs.blockId && attrs.pageId ? outlines.read(String(attrs.pageId))?.find((h) => h.blockId === attrs.blockId)?.text : undefined;
  return now || said;
}

const same = (a: string, b: string) => a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();
/** The block to open the page at: the heading that was linked, or, for one named in imported text, the one called so. */
export async function headingBlock(attrs: { pageId?: unknown; blockId?: unknown; heading?: unknown }): Promise<string | undefined> {
  if (attrs.blockId) return String(attrs.blockId);
  if (!attrs.heading || !attrs.pageId) return undefined;
  const outline = await api.page.outline({ id: String(attrs.pageId) }).catch(() => []);
  return outline.find((h) => same(h.text, String(attrs.heading)))?.blockId;
}

/** "Lisbon#bud" → the page's words and the heading's; null without a "#". */
export function splitHeading(query: string): { page: string; heading: string } | null {
  const i = query.indexOf('#');
  return i < 0 ? null : { page: query.slice(0, i).trim(), heading: query.slice(i + 1).trim() };
}
