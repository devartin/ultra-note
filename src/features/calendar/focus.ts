/**
 * "Show it on the calendar" (1.0): search and other screens ask the Calendar to open on a day and, optionally, to
 * open one event's details. The request waits here until the Calendar takes it (on mount, or at once when open).
 */
export interface CalendarFocus {
  /** `YYYY-MM-DD`. */
  day: string;
  /** `CalendarEvent.id` to open. */
  eventId?: string;
}

let pending: CalendarFocus | null = null;
const subs = new Set<() => void>();

export function focusCalendar(f: CalendarFocus): void {
  pending = f;
  for (const s of subs) s();
}

export function takeCalendarFocus(): CalendarFocus | null {
  const p = pending;
  pending = null;
  return p;
}

export function onCalendarFocus(fn: () => void): () => void {
  subs.add(fn);
  return () => {
    subs.delete(fn);
  };
}

/** Something asked of the Calendar by name (the palette, a shortcut); it waits here until the Calendar takes it. */
export type CalendarIntent =
  | { kind: "new"; day?: string; repeat?: true }
  | { kind: "view"; view: "month" | "week" | "agenda" }
  /** `goto`: the small month, to pick a day; `calendars` and `reminders`: those lists; `table`: your own events as a table. */
  | { kind: "today" | "goto" | "calendars" | "reminders" | "import" | "export" | "sync" | "table" }
  /** `plan`: the week with the tasks to place beside it; `bills`: that calendar on. */
  | { kind: "plan" | "bills" };

let intent: CalendarIntent | null = null;

/** Ask, then open the Calendar (`navigate({ t: "calendar" })`): `askCalendar({ kind: "new" })` opens New event. */
export function askCalendar(i: CalendarIntent): void {
  intent = i;
  for (const s of subs) s();
}

export function takeCalendarIntent(): CalendarIntent | null {
  const i = intent;
  intent = null;
  return i;
}

/** The `CalendarEvent.id` inside a search hit id (`ev:<calendarId>|<eventId>`). */
export function eventIdOfHit(hitId: string): string | undefined {
  if (!hitId.startsWith("ev:")) return undefined;
  const i = hitId.indexOf("|");
  return i < 0 ? undefined : hitId.slice(i + 1);
}

/** The local day of an event start (`YYYY-MM-DD` stays as is). */
export function dayOfStart(start: string): string {
  if (start.length <= 10) return start.slice(0, 10);
  const d = new Date(start);
  if (Number.isNaN(d.getTime())) return start.slice(0, 10);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** The event whose details were last opened on the Calendar (for "Remind me about this…" in the palette). */
export interface CalendarSelection {
  kind: "row" | "event";
  id: string;
  title: string;
  start: string;
  allDay: boolean;
}

let selection: CalendarSelection | null = null;

export function setCalendarSelection(s: CalendarSelection | null): void {
  selection = s;
}

export function calendarSelection(): CalendarSelection | null {
  return selection;
}
