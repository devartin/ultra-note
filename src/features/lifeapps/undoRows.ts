/**
 * Rows made or changed from a screen, on the app's undo stack: a change that is missing from it makes ⌘Z take back
 * something older instead, out of sight (stores/undo.ts). Undoing an addition puts the row in the Trash; redoing brings
 * the same row back, so what points at it still does.
 */
import { api } from "@/backend";
import type { CellValue, Id } from "@/backend/types";
import { undoable } from "@/stores/undo";

type Cells = Record<Id, CellValue | null>;

/** Adds a row; `label` names it in Undo ("Add task"). Returns its id. */
export async function addRow(databaseId: Id, values: Record<Id, CellValue>, label: string, opts?: { toast?: string }): Promise<Id> {
  let id: Id | null = null;
  return undoable(
    {
      label,
      do: async () => {
        if (id) await api.db.rowsRestore({ ids: [id] });
        else id = (await api.db.rowCreate({ databaseId, values })).id;
        return id;
      },
      undo: async () => {
        if (id) await api.db.rowsDelete({ ids: [id] });
      },
    },
    opts,
  );
}

/** One write can take this many rows. */
const MAX_ROWS = 1000;

/** Changes cells of many rows in one go, with one Undo that puts back exactly what was in them. */
export async function changeRows(updates: { id: Id; values: Cells; before: Cells }[], label: string, opts?: { toast?: string }): Promise<void> {
  if (!updates.length) return;
  const put = async (pick: (u: (typeof updates)[number]) => Cells) => {
    const all = updates.map((u) => ({ id: u.id, values: pick(u) }));
    for (let i = 0; i < all.length; i += MAX_ROWS) await api.db.rowsUpdate({ updates: all.slice(i, i + MAX_ROWS) });
  };
  await undoable({ label, do: () => put((u) => u.values), undo: () => put((u) => u.before) }, opts);
}

/** Something that belongs to the same change (a habit's reminder), done and taken back with it. */
export interface Along {
  do: () => Promise<unknown>;
  undo: () => Promise<unknown>;
}

/** Changes cells of a row; Undo puts back exactly what was in them. */
export async function changeRow(id: Id, values: Cells, label: string, opts?: { toast?: string; along?: Along }): Promise<void> {
  const old = (await api.db.rowGet({ id })).row.values;
  const back: Cells = Object.fromEntries(Object.keys(values).map((k) => [k, old[k] ?? null]));
  const put = async (v: Cells) => {
    await api.db.rowsUpdate({ updates: [{ id, values: v }] });
  };
  const { along, ...say } = opts ?? {};
  await undoable(
    {
      label,
      do: async () => {
        await put(values);
        await along?.do();
      },
      undo: async () => {
        await put(back);
        await along?.undo();
      },
    },
    say,
  );
}
