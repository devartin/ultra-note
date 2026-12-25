/**
 * What the Calendar remembers (kv `ui.calendar` / `prefs`), and which calendar an event belongs to. Home and the top bar
 * read the same record: keep the keys (`hidden` holds `sourceKey`s, not bare ids), and import nothing heavy here.
 */
import type { CalendarEvent, Id } from "@/backend/types";

export type CalendarView = "month" | "week" | "agenda";
export const isView = (v: unknown): v is CalendarView => v === "month" || v === "week" || v === "agenda";

export interface CalPrefs {
  /** The database your own events are in (the first workspace that made one). */
  eventsDb?: Id;
  /** The same per workspace: a second workspace keeps its own events. */
  eventsDbs?: Record<Id, Id>;
  /** Calendars that are switched off, by `sourceKey`. */
  hidden?: string[];
  /** The view you used last. */
  view?: CalendarView;
  /** Colours you chose, by `sourceKey`. */
  colors?: Record<string, string>;
  /** `false`: the calendars are not kept beside the grid (they open from the "Calendars" key instead). */
  rail?: boolean;
  /** Calendars that are off until you switch them on (Money's income and transfers), by `sourceKey`. */
  shown?: string[];
  /** Finished tasks are left out. */
  hideDone?: boolean;
  /** "Tasks to place" beside the week is open. */
  place?: boolean;
}

/** Income and transfers of Money: off until asked for. Their calendar id is the table's id with this behind it. */
const INCOME = "#income";
const isQuiet = (key: string) => key.endsWith(INCOME);
export const incomeOf = (databaseId: Id) => `${databaseId}${INCOME}`;
/** The table (or calendar) an event is from. */
export const databaseOf = (calendarId: string): Id => calendarId.replace(INCOME, "");

/** Whether a calendar is off. */
export const isHidden = (prefs: CalPrefs, key: string): boolean => !!prefs.hidden?.includes(key) || (isQuiet(key) && !prefs.shown?.includes(key));

/** The record with a calendar switched on or off. */
export function withShown(prefs: CalPrefs, key: string, on: boolean): CalPrefs {
  const without = (l: string[] | undefined) => (l ?? []).filter((k) => k !== key);
  if (isQuiet(key)) return { ...prefs, shown: on ? [...without(prefs.shown), key] : without(prefs.shown) };
  return { ...prefs, hidden: on ? without(prefs.hidden) : [...without(prefs.hidden), key] };
}

export function sourceKey(e: Pick<CalendarEvent, "source" | "calendarId">): string {
  return `${e.source}:${e.calendarId}`;
}

export type EventKind = "own" | "google" | "ics" | "task" | "deadline" | "bill" | "database";

/** What an event is, from its source (both backends colour tasks blue, tax deadlines yellow and Money's bills purple). */
export function kindOf(e: CalendarEvent, eventsDb?: Id): EventKind {
  if (e.source !== "db") return e.source;
  if (e.calendarId === eventsDb) return "own";
  return e.color === "blue" ? "task" : e.color === "yellow" ? "deadline" : e.color === "purple" ? "bill" : "database";
}

/** The Events database of the open workspace, if it (still) has one. `has`: the page is in that workspace's tree. */
export function eventsDbOf(prefs: CalPrefs, workspaceId: Id | undefined, has: (id: Id) => boolean): Id | undefined {
  const own = workspaceId ? prefs.eventsDbs?.[workspaceId] : undefined;
  return [own, prefs.eventsDb].find((id): id is Id => !!id && has(id));
}

export function withEventsDb(prefs: CalPrefs, workspaceId: Id, id: Id): CalPrefs {
  return { ...prefs, eventsDb: prefs.eventsDb ?? id, eventsDbs: { ...prefs.eventsDbs, [workspaceId]: id } };
}

/** The colours a calendar can have: the seven content colours (LOOK.md §2) by the name each is stored under, once each. */
export const CALENDAR_COLORS = ["blue", "purple", "green", "yellow", "red", "pink", "gray"] as const;
/** Your databases take these in turn: first the two that calendars rarely have, so they are not mistaken for one. */
const DATABASE_COLORS = ["pink", "gray", "yellow", "purple"] as const;

function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}

/** A colour for each of your databases: always the same one for the same set, and different ones while there are enough. */
export function databaseTints(ids: Id[]): Map<Id, string> {
  return new Map([...ids].sort().map((id, i) => [id, DATABASE_COLORS[i % DATABASE_COLORS.length]]));
}

/** Google's calendars of public holidays ("en.usa#holiday@group.v.calendar.google.com"). */
const isHolidays = (e: Pick<CalendarEvent, "source" | "calendarId">) => e.source === "google" && e.calendarId.includes("#holiday@");

export interface Tints {
  /** Chosen by you, by `sourceKey`. */
  colors?: Record<string, string>;
  /** `databaseTints` of the databases that are on the calendar. */
  databases?: ReadonlyMap<Id, string>;
}

/**
 * The colour an event is drawn in: the one you chose, else green for your own events and a steady one per database.
 * Both backends send grey for all of those; Google, imported, task and deadline colours are already their own. Public
 * holidays are quiet unless you chose otherwise: the red Google gives them is the colour of what is late (LOOK.md §2).
 */
export function tintOf(e: Pick<CalendarEvent, "source" | "calendarId" | "color">, tints: Tints, eventsDb?: Id): string {
  const chosen = tints.colors?.[sourceKey(e)];
  if (chosen) return chosen;
  if (isHolidays(e)) return "gray";
  const kind = kindOf(e as CalendarEvent, eventsDb);
  if (kind === "own") return "green";
  if (kind === "bill" && isQuiet(e.calendarId)) return "gray";
  if (kind !== "database") return e.color;
  return tints.databases?.get(e.calendarId) ?? DATABASE_COLORS[hash(e.calendarId) % DATABASE_COLORS.length];
}
