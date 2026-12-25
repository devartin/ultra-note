/**
 * Many tasks moved at once: the rows of a selection, or everything that is late (the Late heading, the app's "…" menu, the
 * palette). One write and one Undo, whatever the number.
 */
import { api } from "@/backend";
import type { CellValue, Id, RowDTO } from "@/backend/types";
import { zonedDay } from "@/lib/dates";
import { notify } from "@/stores/toasts";
import { useTree } from "@/stores/tree";
import { useWorkspace } from "@/stores/workspace";
import { markUserEdit } from "@/ui/motion/RollingNumber";
import { appDbOf, type AppDb } from "./data";
import { cellsBefore, dayCells, dayLabel, lateQuery, noDayCells } from "./tasks";
import { everyRow } from "./taskWindow";
import { changeRows } from "./undoRows";

type Cells = Record<Id, CellValue | null>;

export const countTasks = (n: number) => `${n.toLocaleString()} ${n === 1 ? "task" : "tasks"}`;
/** "today", "tomorrow", "Mon, Dec 28": a day inside a sentence. */
export const dayInWords = (day: string, today: string) => dayLabel(day, today).replace(/^(Today|Tomorrow|Yesterday)$/, (w) => w.toLowerCase());

/** Writes `cells` of every row that changes; says `toast`. Resolves to how many did. */
export async function changeTasks(rows: readonly RowDTO[], cells: (row: RowDTO) => Cells, toast: string): Promise<number> {
  const updates = rows.map((r) => ({ id: r.id, values: cells(r), before: {} as Cells, r })).filter((u) => Object.keys(u.values).length);
  if (!updates.length) return 0;
  markUserEdit();
  try {
    await changeRows(
      updates.map(({ r, ...u }) => ({ ...u, before: cellsBefore(r, u.values) })),
      updates.length === 1 ? "Change task" : "Change tasks",
      { toast },
    );
    return updates.length;
  } catch (e) {
    notify.fromError(e, updates.length === 1 ? "Couldn’t update the task" : "Couldn’t update the tasks");
    return 0;
  }
}

/** To a day, or to none. */
export function moveTasks(rows: readonly RowDTO[], db: AppDb, day: string | null, today: string): Promise<number> {
  const what = rows.length === 1 ? (day ? "Moved" : "Day removed") : day ? `${countTasks(rows.length)} moved` : `${countTasks(rows.length)} without a day now`;
  return changeTasks(rows, (r) => (day ? dayCells(r, db, day) : noDayCells(r, db)), day ? `${what} to ${dayInWords(day, today)}` : what);
}

/** Everything late to `day` (or to no day). */
export async function moveLate(db: AppDb, day: string | null, today: string): Promise<number> {
  const query = lateQuery(db, today);
  const rows = query ? await everyRow(db.id, query) : [];
  return moveTasks(rows, db, day, today);
}

/** The table of the installed Tasks app, read now (for a command, away from its screen). */
export async function tasksDbNow(): Promise<AppDb | null> {
  const app = useWorkspace.getState().lifeapps.find((i) => i.appId === "life-os" && !i.detached);
  if (!app) return null;
  for (const p of useTree.getState().byId.values()) {
    if (p.kind !== "database" || p.appInstanceId !== app.id || p.deletedAt) continue;
    const db = appDbOf(await api.db.getSchema({ id: p.id }));
    if (db.p("task.status")) return db;
  }
  return null;
}

/** "Move all late tasks to today", from anywhere. */
export async function moveLateToToday(): Promise<void> {
  try {
    const db = await tasksDbNow();
    const today = zonedDay();
    if (db && !(await moveLate(db, today, today))) notify.info("Nothing is late");
  } catch (e) {
    notify.fromError(e, "Couldn’t update the tasks");
  }
}
