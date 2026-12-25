/**
 * The rules of the Tasks app without its screens: what each list shows and in which order, how a task's day is said and
 * moved, and the cells a typed task becomes. Pure (tasks.test.ts), shared by the task lists, quick add and the row menu.
 */
import type { CellValue, DateValue, DbQueryOverride, Id, RowDTO } from "@/backend/types";
import { clockText } from "@/features/calendar/clock";
import { dayText } from "@/lib/dates";
import { matchName } from "@/lib/matchName";
import { repeatMode, toRrule, type NlpResult } from "@/lib/nlp";
import { dayOf, keyOf, localDay, optionFor, read, write } from "./cells";
import type { AppDb } from "./data";

/** The task lists in order: Today (a question, not a status), then the statuses by option key. */
export const LANES = [
  { key: "today", label: "Today", about: "Due or planned for today, and anything late." },
  { key: "inbox", label: "Inbox", about: "What you jot down waits here until you give it a day or a list." },
  { key: "next", label: "Next", about: "Things you could start now." },
  { key: "scheduled", label: "Scheduled", about: "Tasks with a day." },
  { key: "waiting", label: "Waiting", about: "What someone else has to do first." },
  { key: "someday", label: "Someday", about: "Ideas, no date yet." },
  { key: "done", label: "Done", about: "What you finished, newest first." },
] as const;
export type LaneKey = (typeof LANES)[number]["key"];
export type StatusKey = Exclude<LaneKey, "today">;
export const STATUS_KEYS = ["inbox", "next", "scheduled", "waiting", "someday", "done"] as const satisfies readonly StatusKey[];
/** The lists a task can be moved to by hand. */
export const MOVE_KEYS = ["inbox", "next", "waiting", "someday"] as const satisfies readonly StatusKey[];

/** The lists that always stand above the tasks; the others are behind More until you use one. */
export const FRONT_LANES = ["today", "inbox", "next", "scheduled"] as const satisfies readonly LaneKey[];
export const BACK_LANES = ["waiting", "someday", "done"] as const satisfies readonly LaneKey[];
/** From this many late tasks on, Today keeps them in a section of their own: a bad week is not a wall of red. */
export const LATE_FOLD = 6;

export const laneLabel = (key: LaneKey): string => LANES.find((l) => l.key === key)?.label ?? "";
export const isLane = (v: string | undefined): v is LaneKey => LANES.some((l) => l.key === v);

export const statusCell = (p: { type: string }, id: Id | null): CellValue => (p.type === "select" ? write.select(id) : write.status(id));

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00`);
  d.setDate(d.getDate() + n);
  return localDay(d);
}

/** Monday of next week. */
export function nextMonday(today: string): string {
  const dow = (new Date(`${today}T12:00:00`).getDay() + 6) % 7;
  return addDays(today, 7 - dow);
}

// ───────────────────────────────────────────────────────────────────────────── queries

/**
 * What a task list asks the database for. Today is the rule Rust's `lifeos_today` and Home follow: open, and in the
 * Top 3, due by today, or planned for today or before. `null` until the database is there.
 */
export function laneQuery(db: AppDb | undefined, lane: LaneKey, today: string): DbQueryOverride | null {
  const status = db?.p("task.status");
  if (!db || !status) return null;
  const due = db.p("task.due");
  const planned = db.p("task.scheduled");
  const top3 = db.p("task.top3");
  const newest = { prop: "$created", dir: "desc" as const };
  if (lane === "today") {
    const done = optionFor(status, "done");
    const by = [due, planned].filter((p) => !!p).map((p) => ({ prop: p.id, op: "on_or_before" as const, value: today }));
    return {
      filter: { and: [...(done ? [{ prop: status.id, op: "neq" as const, value: done }] : []), { or: [...by, ...(top3 ? [{ prop: top3.id, op: "checked" as const }] : [])] }] },
      sorts: [...(top3 ? [{ prop: top3.id, dir: "desc" as const }] : []), ...(due ? [{ prop: due.id, dir: "asc" as const }] : []), ...(planned ? [{ prop: planned.id, dir: "asc" as const }] : []), newest],
    };
  }
  const id = optionFor(status, lane);
  if (!id) return null;
  const completed = db.p("task.completed");
  const byDue = due ? [{ prop: due.id, dir: "asc" as const }] : [];
  const prio = db.p("task.priority");
  // Next goes by day, then by priority: the order says what the weight of the circle does.
  const byPrio = prio && lane === "next" ? [{ prop: prio.id, dir: "asc" as const }] : [];
  return {
    filter: { prop: status.id, op: "eq", value: id },
    // The Inbox shows the newest first (what you just captured is at the top), Done what you just finished; the other
    // lists go by due date, then newest first.
    sorts: lane === "inbox" ? [newest] : lane === "done" ? [...(completed ? [{ prop: completed.id, dir: "desc" as const }] : []), { prop: "$updated", dir: "desc" }] : [...byDue, ...byPrio, newest],
  };
}

/** Today in two parts, for a day with many late tasks: the late ones (not the Top 3), and everything else. */
export function todayParts(db: AppDb | undefined, today: string): { late: DbQueryOverride; rest: DbQueryOverride } | null {
  const all = laneQuery(db, "today", today);
  const due = db?.p("task.due");
  if (!db || !all?.filter || !due) return null;
  const top3 = db.p("task.top3");
  const planned = db.p("task.scheduled");
  const done = optionFor(db.p("task.status"), "done");
  const open = done ? [{ prop: db.p("task.status")!.id, op: "neq" as const, value: done }] : [];
  const late = { prop: due.id, op: "before" as const, value: today };
  const starred = top3 ? [{ prop: top3.id, op: "checked" as const }] : [];
  return {
    late: { filter: { and: [...open, late, ...(top3 ? [{ prop: top3.id, op: "unchecked" as const }] : [])] }, sorts: all.sorts },
    rest: {
      filter: {
        and: [
          ...open,
          {
            or: [
              ...starred,
              { and: [{ prop: due.id, op: "on_or_after" as const, value: today }, { prop: due.id, op: "on_or_before" as const, value: today }] },
              // Two groups rather than one inside another: Rust takes at most three levels of and / or.
              ...(planned
                ? [
                    { and: [{ prop: planned.id, op: "on_or_before" as const, value: today }, { prop: due.id, op: "empty" as const }] },
                    { and: [{ prop: planned.id, op: "on_or_before" as const, value: today }, { prop: due.id, op: "on_or_after" as const, value: today }] },
                  ]
                : []),
            ],
          },
        ],
      },
      sorts: all.sorts,
    },
  };
}

/** The tasks filed in one list (`task.project`), open or done. */
export function listQuery(db: AppDb | undefined, listId: Id, done: boolean): DbQueryOverride | null {
  const status = db?.p("task.status");
  const project = db?.p("task.project");
  const id = optionFor(status, "done");
  if (!db || !status || !project || !id) return null;
  const due = db.p("task.due");
  const completed = db.p("task.completed");
  return {
    filter: { and: [{ prop: project.id, op: "contains", value: [listId] }, { prop: status.id, op: done ? "eq" : "neq", value: id }] },
    sorts: done ? [...(completed ? [{ prop: completed.id, dir: "desc" as const }] : []), { prop: "$updated", dir: "desc" }] : [...(due ? [{ prop: due.id, dir: "asc" as const }] : []), { prop: "$created", dir: "desc" }],
  };
}

const whenKey = (v: DateValue | null): string | null => {
  const day = dayOf(v);
  if (!day || !v) return null;
  const at = v.time ? new Date(v.start) : null;
  // A time before "any time that day".
  return `${day}|${at && !Number.isNaN(at.getTime()) ? `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}` : "99"}`;
};

/**
 * Rows by the day they show: the earlier of Scheduled and Due (a database sort can only take one column, and puts the
 * rows without it last). Rows without either keep their order at the end.
 */
export function byWhen(db: AppDb, rows: readonly RowDTO[]): RowDTO[] {
  const due = db.p("task.due");
  const planned = db.p("task.scheduled");
  const key = (r: RowDTO) => [whenKey(read.date(r, planned)), whenKey(read.date(r, due))].filter((k): k is string => !!k).sort()[0] ?? "~";
  return rows.map((r, i) => ({ r, i, k: key(r) })).sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : a.i - b.i)).map((x) => x.r);
}

// ───────────────────────────────────────────────────────────────────────────── a task's day

export interface DayLabel {
  text: string;
  tone?: "late" | "today";
}

const daysAgo = (day: string, today: string) => Math.round((new Date(`${today}T12:00:00`).getTime() - new Date(`${day}T12:00:00`).getTime()) / 86_400_000);

/** "Today", "Tomorrow", "2 days ago", "Sat, Nov 28": a day as the rows say it. */
export function dayLabel(day: string, today: string): string {
  const ago = daysAgo(day, today);
  if (ago === 0) return "Today";
  if (ago === 1) return "Yesterday";
  if (ago === -1) return "Tomorrow";
  if (ago > 0 && ago < 14) return `${ago} days ago`;
  const year = day.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" as const };
  return dayText(`${day}T12:00:00`, { weekday: "short", month: "short", day: "numeric", ...year });
}

/** "1 day late", "5 days late": a due day that has passed. */
export const lateLabel = (day: string, today: string): string => {
  const n = daysAgo(day, today);
  return `${n} ${n === 1 ? "day" : "days"} late`;
};

/**
 * What a row says about time, at most two things: the day (and time) it is planned for, else due; and the due day when
 * it is another one. In Today (`lane`) the day goes without saying, so only the hour is left. A done task says when it
 * was done.
 */
export function whenLabels(row: RowDTO, db: AppDb, today: string, lane?: LaneKey): DayLabel[] {
  if (keyOf(read.opt(row, db.p("task.status")), STATUS_KEYS) === "done") {
    const day = dayOf(read.date(row, db.p("task.completed")));
    return day ? [{ text: dayLabel(day, today) }] : [];
  }
  const due = read.date(row, db.p("task.due"));
  const planned = read.date(row, db.p("task.scheduled"));
  const dueDay = dayOf(due);
  const plannedDay = dayOf(planned);
  const at = (v: DateValue | null) => (v?.time && v.start ? ` · ${clockText(v.start)}` : "");
  if (lane === "today") {
    if (dueDay && dueDay < today) return [{ text: lateLabel(dueDay, today), tone: "late" }];
    const v = plannedDay === today ? planned : dueDay === today ? due : null;
    if (v) return v.time && v.start ? [{ text: clockText(v.start) }] : [];
    // A plan that slipped: quiet, nothing was due.
    return plannedDay && plannedDay < today ? [{ text: dayLabel(plannedDay, today) }] : [];
  }
  const late = !!dueDay && dueDay < today;
  const tone = (day: string): DayLabel["tone"] => (day < today ? "late" : day === today ? "today" : undefined);
  const out: DayLabel[] = [];
  // A plan that slipped is not late (nothing was due), so it is said without the late colour.
  if (late && dueDay) return [{ text: lateLabel(dueDay, today), tone: "late" }];
  if (plannedDay) out.push({ text: `${dayLabel(plannedDay, today)}${at(planned)}`, tone: dueDay === plannedDay ? tone(plannedDay) : plannedDay === today ? "today" : undefined });
  if (dueDay && dueDay !== plannedDay) out.push({ text: `${plannedDay ? "due " : ""}${plannedDay ? dayLabel(dueDay, today).replace(/^(Today|Tomorrow|Yesterday)$/, (w) => w.toLowerCase()) : dayLabel(dueDay, today)}${at(due)}`, tone: tone(dueDay) });
  return out;
}

/** `v` on another day, at the same time of day and as long as before; a new all-day date when there was none. */
export function onDay(v: DateValue | null | undefined, day: string): CellValue {
  const from = dayOf(v);
  if (!v || !from || !v.time) return write.date(day);
  const n = Math.round((new Date(`${day}T12:00:00`).getTime() - new Date(`${from}T12:00:00`).getTime()) / 86_400_000);
  const move = (s: string) => {
    // A time written without a zone keeps its form; an instant keeps its clock time across a change of the clocks.
    if (!/(?:z|[+-]\d{2}:?\d{2})$/i.test(s)) return addDays(s.slice(0, 10), n) + s.slice(10);
    const d = new Date(s);
    d.setDate(d.getDate() + n);
    return d.toISOString();
  };
  return { t: "date", v: { ...v, start: move(v.start), ...(v.end ? { end: move(v.end) } : {}) } };
}

/**
 * The cells that put a task on `day`: its due date, or the plan of a task that only has one (with both, the plan moves
 * too, so it cannot stay behind). A task from the Inbox or Someday becomes Scheduled.
 */
export function dayCells(row: RowDTO, db: AppDb, day: string): Record<Id, CellValue | null> {
  const out: Record<Id, CellValue | null> = {};
  const dueProp = db.p("task.due");
  const plannedProp = db.p("task.scheduled");
  const due = read.date(row, dueProp);
  const planned = read.date(row, plannedProp);
  if (plannedProp && planned) out[plannedProp.id] = onDay(planned, day);
  if (dueProp && (due || !planned)) out[dueProp.id] = onDay(due, day);
  const status = db.p("task.status");
  const key = keyOf(read.opt(row, status), STATUS_KEYS);
  const scheduled = optionFor(status, "scheduled");
  if (status && scheduled && (key === null || key === "inbox" || key === "someday")) out[status.id] = statusCell(status, scheduled);
  return out;
}

/** How long a task is planned for when nobody said: its estimate, else half an hour. */
export const planMinutes = (row: RowDTO, db: AppDb): number => {
  const n = read.num(row, db.p("task.estimate"));
  return n && n > 0 ? Math.min(n, 12 * 60) : 30;
};

/**
 * The cells that give a task a time (`start` to `end`): its plan. The day it is due stays, unless the plan is after it:
 * then it moves along, or the task would be late before you meant to do it. A task from the Inbox, Next or Someday
 * becomes Scheduled.
 */
export function planCells(row: RowDTO, db: AppDb, start: Date, end: Date): Record<Id, CellValue | null> {
  const plannedProp = db.p("task.scheduled");
  const dueProp = db.p("task.due");
  const out: Record<Id, CellValue | null> = {};
  const day = dayOf({ start: start.toISOString(), time: true }) as string;
  const cell = write.date(start.toISOString(), end > start ? end.toISOString() : undefined, true);
  if (plannedProp) out[plannedProp.id] = cell;
  else if (dueProp) out[dueProp.id] = cell;
  const due = read.date(row, dueProp);
  if (plannedProp && dueProp && due && (dayOf(due) ?? day) < day) out[dueProp.id] = onDay(due, day);
  const status = db.p("task.status");
  const key = keyOf(read.opt(row, status), STATUS_KEYS);
  const scheduled = optionFor(status, "scheduled");
  if (status && scheduled && (key === null || key === "inbox" || key === "someday" || key === "next")) out[status.id] = statusCell(status, scheduled);
  return out;
}

/** What a reminder on a task counts from: when it is planned, else when it is due. */
export const reminderDate = (row: RowDTO, db: AppDb): DateValue | null => read.date(row, db.p("task.scheduled")) ?? read.date(row, db.p("task.due"));

/** Every open task whose due day has passed. */
export function lateQuery(db: AppDb | undefined, today: string): DbQueryOverride | null {
  const status = db?.p("task.status");
  const due = db?.p("task.due");
  const done = optionFor(status, "done");
  if (!db || !status || !due || !done) return null;
  return { filter: { and: [{ prop: status.id, op: "neq", value: done }, { prop: due.id, op: "before", value: today }] }, sorts: [{ prop: due.id, dir: "asc" }] };
}

/** The cells that take a task's day away; a Scheduled task goes back to the Inbox (it has no day any more). */
export function noDayCells(row: RowDTO, db: AppDb): Record<Id, CellValue | null> {
  const out: Record<Id, CellValue | null> = {};
  for (const role of ["task.due", "task.scheduled"]) {
    const p = db.p(role);
    if (p && read.date(row, p)) out[p.id] = null;
  }
  const status = db.p("task.status");
  const inbox = optionFor(status, "inbox");
  if (status && inbox && keyOf(read.opt(row, status), STATUS_KEYS) === "scheduled") out[status.id] = statusCell(status, inbox);
  return out;
}

/** The values `cells` replaces, to put them back. */
export function cellsBefore(row: RowDTO, cells: Record<Id, CellValue | null>): Record<Id, CellValue | null> {
  return Object.fromEntries(Object.keys(cells).map((id) => [id, row.values[id] ?? null]));
}

// ───────────────────────────────────────────────────────────────────────────── a typed task

const PRIORITY = { high: "p1", med: "p2", low: "p4" } as const;

/**
 * The status a typed task gets: with a day it is scheduled; without one it goes to the list on screen (on Today it is
 * planned for today), else the Inbox.
 */
export function statusFor(parsed: Pick<NlpResult, "start">, lane: LaneKey | null): StatusKey {
  if (parsed.start || lane === "today") return "scheduled";
  return lane === "next" || lane === "waiting" || lane === "someday" ? lane : "inbox";
}

/** What a typed task's #words do: name one of the Tasks table's contexts, else stay in the title (nothing typed is lost). */
export function readTags(db: AppDb | undefined, tags: readonly string[]): { contexts: { id: Id; name: string }[]; words: string[] } {
  const options = (db?.p("task.context")?.config.options as { id: Id; name: string }[] | undefined) ?? [];
  const contexts: { id: Id; name: string }[] = [];
  const words: string[] = [];
  for (const t of tags) {
    const hit = matchName(options, t);
    if (!hit) words.push(`#${t}`);
    else if (!contexts.includes(hit)) contexts.push(hit);
  }
  return { contexts, words };
}

/** Whether a typed task shows in the list it was typed in. */
export function landsIn(parsed: Pick<NlpResult, "start">, lane: LaneKey, today: string): boolean {
  if (lane === "today") return !parsed.start || localDay(parsed.start) <= today;
  return statusFor(parsed, lane) === lane;
}

/** The title a typed task gets, with the #words that named nothing. */
export const typedTitle = (db: AppDb | undefined, parsed: Pick<NlpResult, "title" | "tags">): string => [parsed.title.trim(), ...readTags(db, parsed.tags).words].filter(Boolean).join(" ");

/** The cells of a task typed into a quick-add field: title, status, day, repeat, priority, length, context and list. */
export function typedTaskCells(db: AppDb, parsed: NlpResult, opts: { lane?: LaneKey | null; listId?: Id | null; today?: string } = {}): Record<Id, CellValue> {
  const values: Record<Id, CellValue> = {};
  const set = (role: string, v: CellValue | null | undefined) => {
    const p = db.p(role);
    if (p && v) values[p.id] = v;
  };
  set("task.title", write.text(typedTitle(db, parsed)));
  const { contexts } = readTags(db, parsed.tags);
  if (contexts.length) set("task.context", { t: "multi", v: contexts.map((c) => c.id) });
  const status = db.p("task.status");
  const st = optionFor(status, statusFor(parsed, opts.lane ?? null));
  if (status && st) set("task.status", statusCell(status, st));
  if (parsed.start) set("task.due", parsed.hasTime ? write.date(parsed.start.toISOString(), parsed.end?.toISOString(), true) : write.date(localDay(parsed.start)));
  // Typed on Today without a day: planned for today, not due, so tomorrow it is still there and never late.
  else if (opts.lane === "today") set("task.scheduled", write.date(opts.today ?? localDay()));
  if (parsed.recurrence) set("task.recurrence", { t: "recurrence", v: { rrule: toRrule(parsed.recurrence), dtstart: localDay(parsed.start ?? new Date()), mode: repeatMode(parsed.recurrence) } });
  const prio = parsed.priority ? optionFor(db.p("task.priority"), PRIORITY[parsed.priority]) : null;
  if (prio) set("task.priority", write.select(prio));
  if (opts.listId) set("task.project", write.rel([opts.listId]));
  // Source is a text column on desktop and a select in older browser-preview data.
  const src = db.p("task.source");
  const quick = src?.type === "text" ? write.text("Quick add") : ((id) => (id ? write.select(id) : null))(optionFor(src, "quick_add"));
  set("task.source", quick);
  if (parsed.durationMinutes) set("task.estimate", write.num(parsed.durationMinutes));
  return values;
}
