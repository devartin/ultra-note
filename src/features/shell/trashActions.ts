/** Getting things out of Trash, pages and rows of databases: many at once, and a page whose own page was deleted too. */
import { api } from "@/backend";
import type { Id, PageMeta, TrashedRows } from "@/backend/types";
import { useTree } from "@/stores/tree";

/** `page_restore` takes at most this many pages at a time. */
const AT_ONCE = 500;
/** `db_rows_restore`, `db_rows_delete` and `trash_rows_purge` take at most this many rows at a time. */
const ROWS_AT_ONCE = 1_000;

/** One line of Trash: a page, or rows deleted from a database. */
export interface TrashThing {
  id: Id;
  /** When it was deleted. */
  at: number;
  page?: PageMeta;
  rows?: TrashedRows;
}

/** What is in Trash, newest first; with `databaseId` only the rows deleted from that database. */
export async function thingsOf(workspaceId: Id, q: string, databaseId?: Id): Promise<TrashThing[]> {
  const word = q.trim() || undefined;
  const [pages, rows] = await Promise.all([databaseId ? [] : api.trash.list({ workspaceId, q: word }), api.trash.rows({ workspaceId, databaseId, q: word })]);
  const out: TrashThing[] = [...pages.map((page) => ({ id: page.id, at: page.deletedAt ?? 0, page })), ...rows.map((r) => ({ id: r.ids[0], at: r.deletedAt, rows: r }))];
  // Both lists are in order already; the sort keeps that order among things of the same moment.
  return out.sort((a, b) => b.at - a.at);
}

export const nameOf = (t: TrashThing): string => (t.page?.title ?? t.rows?.title) || "Untitled";

/** "3 pages", "143 rows", "12 things" when they are mixed. */
export function wordFor(things: readonly TrashThing[]): string {
  const pages = things.filter((t) => t.page).length;
  const rows = things.reduce((n, t) => n + (t.rows?.count ?? 0), 0);
  const n = pages + rows;
  const word = rows === 0 ? "page" : pages === 0 ? "row" : "thing";
  return `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;
}

async function inParts(ids: readonly Id[], run: (part: Id[]) => Promise<unknown>): Promise<void> {
  for (let i = 0; i < ids.length; i += ROWS_AT_ONCE) await run(ids.slice(i, i + ROWS_AT_ONCE));
}
/** Puts rows back where they stood, with their notes, links and reminders. */
export const restoreRows = (ids: readonly Id[]): Promise<void> => inParts(ids, (part) => api.db.rowsRestore({ ids: part }));
export const purgeRows = (ids: readonly Id[]): Promise<void> => inParts(ids, (part) => api.trash.rowsPurge({ ids: part }));
/** Back into Trash (undo of a restore), one database at a time so they are one line again. */
export async function rowsAgain(rows: readonly TrashedRows[]): Promise<void> {
  for (const r of rows) await inParts(r.ids, (part) => api.db.rowsDelete({ ids: part }));
}

/** Brings pages back, however many. The backend puts the outer ones first, so pages nest again as they did. */
export async function restorePages(ids: readonly Id[]): Promise<PageMeta[]> {
  // Between two batches the order is ours to keep: a page listed later was deleted earlier, so it cannot hold one
  // that was deleted after it (it would have gone to Trash inside it).
  const out: PageMeta[] = [];
  for (let i = 0; i < ids.length; i += AT_ONCE) {
    const back = await api.page.restore({ ids: ids.slice(i, i + AT_ONCE) });
    useTree.getState().upsert(back);
    out.push(...back);
  }
  return out;
}

/**
 * The page it was inside, when that is in Trash as well, and the entry of Trash that brings it back (the page itself or
 * one it went with). Null when its place is still there, or gone for good.
 */
export async function trashedAbove(p: PageMeta): Promise<{ parent: PageMeta; root: PageMeta } | null> {
  if (!p.parentId || useTree.getState().byId.has(p.parentId)) return null;
  const read = async (id: Id) => (await api.page.getMeta({ ids: [id] }))[0];
  const parent = await read(p.parentId);
  if (!parent?.deletedAt) return null;
  let root = parent;
  for (let i = 0; i < 32 && root.parentId; i++) {
    const up = await read(root.parentId);
    // It went with the page above it only if both were deleted at the same moment.
    if (!up?.deletedAt || up.deletedAt !== root.deletedAt) break;
    root = up;
  }
  return { parent, root };
}

/** Trash with only the rows deleted from this database. */
export async function openDeletedRows(id: Id, title: string): Promise<void> {
  (await import("./TrashPage")).trashRequest.ask({ do: "rowsOf", id, title });
}
