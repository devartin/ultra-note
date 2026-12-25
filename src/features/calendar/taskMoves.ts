/**
 * What the Calendar does with a task: tick it, give it an hour, take the hour away, and the list of tasks that wait for
 * one ("Tasks to place"). Each change is one Undo, by the rules of the Tasks app (lifeapps/tasks.ts).
 */
import { api } from "@/backend";
import type { CalendarEvent, CellValue, DbQueryOverride, Id, RowDTO } from "@/backend/types";
import { dayOf, optIs, optionFor, read, write } from "@/features/lifeapps/cells";
import { appDbOf, type AppDb } from "@/features/lifeapps/data";
import { cellsBefore, dayCells, planCells, planMinutes } from "@/features/lifeapps/tasks";
import { setTaskStatus } from "@/features/lifeapps/views";
import { zonedDay } from "@/lib/dates";
import { undoable } from "@/stores/undo";

type Cells = Record<Id, CellValue | null>;

export const tasksDb = async (databaseId: Id): Promise<AppDb> => appDbOf(await api.db.getSchema({ id: databaseId }));
const rowOf = async (id: Id): Promise<RowDTO> => (await api.db.rowGet({ id })).row;

async function write1(row: RowDTO, cells: Cells, label: string, toast: string): Promise<void> {
  const back = cellsBefore(row, cells);
  const put = async (values: Cells) => {
    await api.db.rowsUpdate({ updates: [{ id: row.id, values }] });
  };
  await undoable({ label, do: () => put(cells), undo: () => put(back) }, { toast });
}

/** Ticks a task on the Calendar, or takes the tick away. A repeating one makes its next occurrence, as in Tasks. */
export async function tickTask(e: Pick<CalendarEvent, "calendarId" | "link" | "title">, done: boolean): Promise<void> {
  if (e.link?.t !== "row") return;
  const id = e.link.id;
  const [db, row] = await Promise.all([tasksDb(e.calendarId), rowOf(id)]);
  const status = db.p("task.status");
  const was = read.opt(row, status);
  if (!status || optIs(was, "done") === done) return;
  const today = zonedDay();
  const finished = optionFor(status, "done");
  // Taken back from here, it is a task with a day again.
  const open = done ? (was?.id ?? null) : (optionFor(status, "scheduled") ?? optionFor(status, "next"));
  const set = (on: boolean) => setTaskStatus(db, id, on ? finished : open, on, today);
  const repeats = !!row.values[db.p("task.recurrence")?.id ?? ""];
  await undoable({ label: done ? "Complete task" : "Reopen task", do: () => set(done), undo: () => set(!done) }, { toast: !done ? `“${e.title}” is open again` : repeats ? "Next one is scheduled" : "Task completed" });
}

/** Gives a task an hour (its plan), or with no minute only a day. */
export async function placeTask(databaseId: Id, rowId: Id, at: { day: string; minute?: number; minutes?: number }, words: (start: Date) => string): Promise<void> {
  const [db, row] = await Promise.all([tasksDb(databaseId), rowOf(rowId)]);
  if (at.minute === undefined) {
    const start = new Date(`${at.day}T12:00:00`);
    return write1(row, dayCells(row, db, at.day), "Move task", words(start));
  }
  const start = new Date(`${at.day}T00:00:00`);
  start.setMinutes(at.minute);
  return write1(row, planCells(row, db, start, new Date(start.getTime() + (at.minutes ?? planMinutes(row, db)) * 60_000)), "Plan task", words(start));
}

/** The same with the two times known (typed in "Pick a day and time"). */
export async function planTask(databaseId: Id, rowId: Id, start: Date, end: Date, toast: string): Promise<void> {
  const [db, row] = await Promise.all([tasksDb(databaseId), rowOf(rowId)]);
  await write1(row, planCells(row, db, start, end), "Plan task", toast);
}

/** Takes the hour away: the task stays on its day. */
export async function unplanTask(e: Pick<CalendarEvent, "calendarId" | "link" | "description">, toast: string): Promise<void> {
  if (e.link?.t !== "row") return;
  const [db, row] = await Promise.all([tasksDb(e.calendarId), rowOf(e.link.id)]);
  const prop = db.p(e.description === "Due" ? "task.due" : "task.scheduled");
  const day = dayOf(read.date(row, prop));
  if (prop && day) await write1(row, { [prop.id]: write.date(day) }, "Move task", toast);
}

// ───────────────────────────────────────────────────────────────────────────── the tasks that wait for an hour

export interface Waiting {
  id: Id;
  title: string;
  /** Its day, when it has one. */
  day?: string;
  late: boolean;
  /** How long it will take, when that is known. */
  minutes?: number;
}

/** At most this many are listed. */
export const MOST = 20;

/**
 * Late first, then what is planned or due in these days without a time, then Next: open tasks that could be given an hour
 * in the week on screen. `total` counts them all.
 */
export async function waitingTasks(db: AppDb, from: string, to: string, today: string): Promise<{ list: Waiting[]; total: number }> {
  const [status, due, planned] = [db.p("task.status"), db.p("task.due"), db.p("task.scheduled")];
  const done = optionFor(status, "done");
  const next = optionFor(status, "next");
  if (!status || !due || !done) return { list: [], total: 0 };
  const open = { prop: status.id, op: "neq" as const, value: done };
  const ask = async (filter: DbQueryOverride["filter"]) => {
    const res = await api.db.query({ databaseId: db.id, override: { filter, sorts: [{ prop: due.id, dir: "asc" }] }, window: { offset: 0, limit: 200 }, reqId: 0 });
    return "notModified" in res ? [] : res.rows;
  };
  const days = (prop: Id) => ({ and: [open, { prop, op: "on_or_after" as const, value: from }, { prop, op: "on_or_before" as const, value: to }] });
  const groups = await Promise.all([
    ask({ and: [open, { prop: due.id, op: "before", value: today }] }),
    ask(days(due.id)),
    planned ? ask(days(planned.id)) : [],
    next ? ask({ and: [{ prop: status.id, op: "eq", value: next }, { prop: due.id, op: "empty" }] }) : [],
  ]);
  const seen = new Set<Id>();
  const list: Waiting[] = [];
  for (const r of groups.flat()) {
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    const [d, p] = [read.date(r, due), read.date(r, planned)];
    // It has its hour already (an old plan that slipped does not count).
    if ((p?.time && (dayOf(p) ?? "") >= today) || (!p && d?.time && (dayOf(d) ?? "") >= today)) continue;
    const day = dayOf(p) ?? dayOf(d);
    const est = read.num(r, db.p("task.estimate"));
    list.push({ id: r.id, title: read.text(r, db.p("task.title")) || "Untitled", day, late: !!d && (dayOf(d) ?? today) < today, minutes: est && est > 0 ? est : undefined });
  }
  return { list: list.slice(0, MOST), total: list.length };
}

/** A waiting task as the event that is dragged. */
export const asEvent = (t: Waiting, databaseId: Id): CalendarEvent => ({ id: t.id, source: "db", calendarId: databaseId, title: t.title, start: t.day ?? "", end: t.day ?? "", allDay: true, color: "blue", recurring: false, link: { t: "row", id: t.id } });

