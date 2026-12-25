/**
 * What can be done with a task on the phone, from a row's swipe and hold menu and from its sheet: tick, move to a day,
 * star, delete. Every one is an ordinary row write through the desktop's rules (`lifeapps/tasks.ts`), is on the undo stack
 * and says so in one toast with Undo.
 */
import { api } from '@/backend';
import type { CellValue, DbSchema, Id, Property, RowDTO } from '@/backend/types';
import { dayOf, localDay, optIs, optionFor, read, write } from '@/features/lifeapps/cells';
import type { AppDb } from '@/features/lifeapps/data';
import { addDays, cellsBefore, dayCells, noDayCells, statusCell } from '@/features/lifeapps/tasks';
import { notify } from '@/stores/toasts';
import { useUndo, type UndoCommand } from '@/stores/undo';
import { haptic } from '../native';
import { dayLabel } from './dayWords';
import { offer } from './offer';

export type Cells = Record<Id, CellValue | null>;

/** A database schema with its properties by role, as the desktop's lists use it. */
export function dbOf(schema: DbSchema): AppDb {
  const byRole = new Map<string, Property>();
  for (const p of schema.properties) if (p.role) byRole.set(p.role, p);
  for (const [role, id] of Object.entries(schema.database.roles ?? {})) {
    const p = schema.properties.find((x) => x.id === id);
    if (p && !byRole.has(role)) byRole.set(role, p);
  }
  const byName = new Map(schema.properties.map((p) => [p.name, p] as const));
  return { id: schema.database.id, title: schema.database.title, schema, p: (k) => byRole.get(k) ?? byName.get(k) };
}

export async function loadTask(rowId: Id): Promise<{ row: RowDTO; db: AppDb }> {
  const { row, databaseId } = await api.db.rowGet({ id: rowId });
  return { row, db: dbOf(await api.db.getSchema({ id: databaseId })) };
}

/** Writes cells and records how to put back what was there. */
export async function writeCells(row: RowDTO, cells: Cells, label: string, said?: string): Promise<void> {
  if (!Object.keys(cells).length) return;
  const before = cellsBefore(row, cells);
  const put = (values: Cells) => api.db.rowsUpdate({ updates: [{ id: row.id, values }] });
  await put(cells);
  const cmd: UndoCommand = { label, do: () => put(cells), undo: () => put(before) };
  useUndo.getState().push(cmd);
  if (said) offer(said, cmd);
}

export const isDone = (row: RowDTO, db: AppDb): boolean => optIs(read.opt(row, db.p('task.status')), 'done');
export const repeats = (row: RowDTO, db: AppDb): boolean => {
  const c = row.values[db.p('task.recurrence')?.id ?? ''];
  return c?.t === 'recurrence' && !!c.v;
};
/** The day and time a task shows: when it is due, else when it is planned. */
export const whenOf = (row: RowDTO, db: AppDb) => read.date(row, slotOf(row, db));
/**
 * The date a task goes by: Due, else the day it is planned for. Due on a day and planned for an hour of the same day: the
 * plan, which says more.
 */
export function slotOf(row: RowDTO, db: AppDb): Property | undefined {
  const dueProp = db.p('task.due');
  const planProp = db.p('task.scheduled');
  const due = read.date(row, dueProp);
  const plan = read.date(row, planProp);
  if (!due) return plan ? planProp : (dueProp ?? planProp);
  return !due.time && plan?.time && dayOf(plan) === dayOf(due) ? planProp : dueProp;
}

/** The cells that finish a task, or take it back to the list it came from. */
export function doneCells(row: RowDTO, db: AppDb, done: boolean): Cells {
  const status = db.p('task.status');
  if (!status) return {};
  const back = whenOf(row, db) ? 'scheduled' : 'inbox';
  const out: Cells = { [status.id]: statusCell(status, optionFor(status, done ? 'done' : back)) };
  const completed = db.p('task.completed');
  if (completed) out[completed.id] = done ? write.date(localDay()) : null;
  return out;
}

export async function tickTask(row: RowDTO, db: AppDb, done: boolean): Promise<void> {
  try {
    await writeCells(row, doneCells(row, db, done), done ? 'Complete task' : 'Reopen task', !done ? 'Not done after all' : repeats(row, db) ? 'Done. The next one is scheduled' : 'Done');
  } catch (e) {
    notify.fromError(e, 'Couldn’t update the task');
    throw e;
  }
}

/** To a day, or no day (null). */
export async function moveTask(row: RowDTO, db: AppDb, day: string | null, today: string): Promise<void> {
  try {
    await writeCells(row, day ? dayCells(row, db, day) : noDayCells(row, db), 'Move task', day ? `Moved to ${lower(dayLabel(day, today))}` : 'No date any more');
    haptic('tick');
  } catch (e) {
    notify.fromError(e, 'Couldn’t move the task');
  }
}
const lower = (s: string) => (/^(Today|Tomorrow|Yesterday)$/.test(s) ? s.toLowerCase() : s);

export const moveToTomorrow = (row: RowDTO, db: AppDb, today: string): Promise<void> => moveTask(row, db, addDays(today, 1), today);

/** A week from today, as "next week" typed in a task. */
export const moveToNextWeek = (row: RowDTO, db: AppDb, today: string): Promise<void> => moveTask(row, db, addDays(today, 7), today);

export async function starTask(row: RowDTO, db: AppDb, on: boolean): Promise<void> {
  const star = db.p('task.top3');
  if (!star) return;
  try {
    await writeCells(row, { [star.id]: write.check(on) }, on ? 'Star task' : 'Take the star off', on ? 'Starred for today' : 'Star taken off');
  } catch (e) {
    notify.fromError(e, 'Couldn’t star the task');
  }
}

export async function deleteTask(id: Id): Promise<boolean> {
  const cmd: UndoCommand = { label: 'Delete task', do: () => api.db.rowsDelete({ ids: [id] }), undo: () => api.db.rowsRestore({ ids: [id] }) };
  try {
    await cmd.do();
    haptic('warning');
    offer('Task deleted', cmd);
    return true;
  } catch (e) {
    notify.fromError(e, 'Couldn’t delete the task');
    return false;
  }
}
