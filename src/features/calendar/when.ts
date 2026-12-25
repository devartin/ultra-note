/**
 * Days and times of events, and the New / Edit event form's rules, with no React in them. Everything here works on the
 * person's own calendar days (`YYYY-MM-DD`): an event's days, moving it, and turning the form's fields into the date
 * that is stored. The rule for the form: a field that was not touched is not written, and an event never gets shorter
 * by itself.
 */
import type { CalendarEvent, DateValue, Id } from "@/backend/types";
import { dayText, formatTime, isoDay } from "@/lib/dates";
import { repeatOf, type EventRepeat, type Scope } from "./series";

export const pad = (n: number) => String(n).padStart(2, "0");
export const dayOf = (d: Date) => isoDay(d);
export const addDays = (d: Date, n: number) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};
/** Noon of a day, so adding days never trips over a clock change. */
export const parseDay = (s: string) => new Date(`${s.slice(0, 10)}T12:00:00`);
export const shiftDay = (day: string, n: number) => dayOf(addDays(parseDay(day), n));
const dayNumber = (s: string) => Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10))) / 86_400_000;
/** Whole calendar days from `a` to `b`. */
export const daysBetween = (a: string, b: string) => Math.round(dayNumber(b) - dayNumber(a));

/** The first and last day an event covers (both included). A timed event that ends at midnight ends the day before. */
export function spanOf(e: Pick<CalendarEvent, "start" | "end" | "allDay">): { first: string; last: string } {
  const first = e.allDay ? e.start.slice(0, 10) : dayOf(new Date(e.start));
  const last = e.allDay ? (e.end || e.start).slice(0, 10) : dayOf(new Date(Date.parse(e.end || e.start) - 1));
  return { first, last: last > first ? last : first };
}

/** The days from `from` to `to` that an event covers. */
export function daysIn(e: Pick<CalendarEvent, "start" | "end" | "allDay">, from: string, to: string): string[] {
  const { first, last } = spanOf(e);
  const out: string[] = [];
  for (let d = first > from ? first : from; d <= last && d <= to; d = shiftDay(d, 1)) out.push(d);
  return out;
}

const DAY_MS = 86_400_000;
/** Drawn as a bar over the days it covers (not at an hour): all-day events, and timed ones of a day or longer. */
export const isBar = (e: Pick<CalendarEvent, "start" | "end" | "allDay">) => e.allDay || Date.parse(e.end) - Date.parse(e.start) >= DAY_MS;

/** "10:30 – 11:15 AM", "11 AM – 1 PM", or just "5 PM" for a moment (a task due at 17:00 has no end). */
export function timeRange(e: Pick<CalendarEvent, "start" | "end">): string {
  const a = formatTime(e.start);
  if (!(Date.parse(e.end) > Date.parse(e.start))) return a;
  const b = formatTime(e.end);
  const half = / [AP]M$/i;
  const same = half.test(a) && a.slice(-3) === b.slice(-3) && dayOf(new Date(e.start)) === dayOf(new Date(e.end));
  return `${same ? a.replace(half, "") : a} – ${b}`;
}

const SHORT: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric" };
export const LONG: Intl.DateTimeFormatOptions = { weekday: "long", month: "long", day: "numeric" };
/** "Thu, Nov 26" */
export const shortDay = (day: string) => dayText(parseDay(day), SHORT);
/** "Thursday, November 26" */
export const longDay = (day: string) => dayText(parseDay(day), LONG);

/** When an event is, in words: "Tuesday, November 24 · 9 – 10 AM", or both ends when it covers several days. */
export function whenText(e: Pick<CalendarEvent, "start" | "end" | "allDay">): string {
  const { first, last } = spanOf(e);
  if (e.allDay) return first === last ? longDay(first) : `${shortDay(first)} – ${shortDay(last)}`;
  if (first === last) return `${longDay(first)} · ${timeRange(e)}`;
  return `${shortDay(first)}, ${formatTime(e.start)} – ${shortDay(dayOf(new Date(e.end)))}, ${formatTime(e.end)}`;
}

/** The start and end after moving an event by whole days and minutes (its length does not change). */
export function shiftEvent(e: Pick<CalendarEvent, "start" | "end" | "allDay">, days: number, minutes = 0): { start: string; end: string } {
  if (e.allDay) {
    const { first, last } = spanOf(e);
    return { start: shiftDay(first, days), end: shiftDay(last, days) };
  }
  const s = new Date(e.start);
  const moved = new Date(s.getFullYear(), s.getMonth(), s.getDate() + days, s.getHours(), s.getMinutes() + minutes, s.getSeconds());
  return { start: moved.toISOString(), end: new Date(moved.getTime() + Math.max(0, Date.parse(e.end) - s.getTime())).toISOString() };
}

/** What is stored for a start and an end: no end for a single day or a moment. */
export function dateValue(start: string, end: string, allDay: boolean, tz?: string): DateValue {
  if (allDay) return { start: start.slice(0, 10), ...(end.slice(0, 10) > start.slice(0, 10) ? { end: end.slice(0, 10) } : {}), time: false };
  return { start, ...(Date.parse(end) > Date.parse(start) ? { end } : {}), time: true, ...(tz ? { tz } : {}) };
}

// ───────────────────────────────────────────────────────────────────────────── the New / Edit event form

export interface Draft {
  title: string;
  /** First day, `YYYY-MM-DD` ("" while a date is half typed). */
  day: string;
  /** Last day: the day the end time is on, or the last day an all-day event covers. */
  endDay: string;
  allDay: boolean;
  /** `HH:MM`. */
  start: string;
  end: string;
  /** Minutes from start to end: kept when the start moves. */
  length: number;
  /** The end day was set by an end time earlier than the start ("10 PM to 1 AM"), not by hand. */
  overnight: boolean;
  location: string;
  notes: string;
  target: "events" | "task";
  /** Editing this row of the Events database (else a new event). */
  rowId?: Id;
  tz?: string;
  repeat: EventRepeat;
  /** The last day it repeats on; "" for no end. */
  until: string;
  /** Editing one day of a repeating event: the rule and first day of the series, the day it is about, and how much of it. */
  series?: { rrule: string; first: string; day: string };
  scope: Exclude<Scope, "later">;
  /** New: which reminder it gets, by the key of its choice ("10m"); none without it. */
  remind?: string;
}

const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(parseDay(s).getTime());
const isTime = (s: string) => /^\d{2}:\d{2}$/.test(s);
const minutesOf = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const timeOf = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
/** Minutes since day 0 on the clock's own scale, or null while a field is half typed. */
const at = (day: string, time: string) => (isDay(day) && isTime(time) ? dayNumber(day) * 1440 + minutesOf(time) : null);
const measured = (d: Draft): Draft => {
  const a = at(d.day, d.start);
  const b = at(d.endDay, d.end);
  return a !== null && b !== null ? { ...d, length: b - a } : d;
};

/** An empty form for a day: an hour at `start`, or all day without one. */
export function newDraft(day: string, start?: string, end?: string): Draft {
  const from = start ?? "10:00";
  const d = setStart({ title: "", day, endDay: day, allDay: !start, start: from, end: from, length: 60, overnight: false, location: "", notes: "", target: "events", repeat: "never", until: "", scope: "all" }, { start: from });
  return end ? setEnd(d, { end }) : d;
}

/** What the form knows about the series an event belongs to: at first, an edit is for the one day you opened. */
function seriesOf(e: CalendarEvent, day: string): Pick<Draft, "repeat" | "until" | "series" | "scope"> {
  if (!e.series) return { repeat: "never", until: "", scope: "all" };
  const { rrule, start } = e.series;
  const first = start.length > 10 ? dayOf(new Date(start)) : start;
  return { ...repeatOf(rrule, first), series: { rrule, first, day }, scope: "one" };
}

/** The form for an existing event, holding exactly what is stored. */
export function draftOf(e: CalendarEvent): Draft {
  const { first, last } = spanOf(e);
  const time = (iso: string) => {
    const x = new Date(iso);
    return `${pad(x.getHours())}:${pad(x.getMinutes())}`;
  };
  const base = { title: e.title, location: e.location ?? "", notes: e.description ?? "", target: "events" as const, overnight: false, length: 60, ...(e.link?.t === "row" ? { rowId: e.link.id } : {}), ...(e.tz ? { tz: e.tz } : {}), ...seriesOf(e, first) };
  if (e.allDay) return measured({ ...base, day: first, endDay: last, allDay: true, start: "10:00", end: "11:00" });
  const end = new Date(e.end);
  const endDay = dayOf(end) > first ? dayOf(end) : first;
  const d = measured({ ...base, day: first, endDay, allDay: false, start: time(e.start), end: Date.parse(e.end) >= Date.parse(e.start) ? time(e.end) : time(e.start) });
  return { ...d, overnight: daysBetween(d.day, d.endDay) === 1 && d.length < 1440 };
}

/** Changes the first day or the start time; the end follows, so the event keeps its length. */
export function setStart(d: Draft, next: { day?: string; start?: string }): Draft {
  const out = { ...d, ...next };
  const a = at(out.day, out.start);
  if (a === null) return out;
  const end = a + Math.max(0, d.length);
  const endDay = shiftDay(out.day, Math.floor(end / 1440) - Math.floor(a / 1440));
  return { ...out, endDay, end: timeOf(((end % 1440) + 1440) % 1440), length: Math.max(0, d.length), overnight: endDay > out.day && d.length < 1440 };
}

/** Changes the end time or the last day. An end time earlier than the start means the next day. */
export function setEnd(d: Draft, next: { endDay?: string; end?: string }): Draft {
  const out = { ...d, ...next };
  if (next.endDay !== undefined) return measured({ ...out, overnight: false });
  if (!out.allDay && isDay(out.day) && isTime(out.start) && isTime(out.end) && (d.endDay === d.day || d.overnight)) {
    const overnight = out.end < out.start;
    return measured({ ...out, overnight, endDay: overnight ? shiftDay(out.day, 1) : out.day });
  }
  return measured(out);
}

export function setAllDay(d: Draft, allDay: boolean): Draft {
  // An evening that ends at midnight covers one day, not two.
  if (allDay && d.end === "00:00" && d.endDay > d.day) return measured({ ...d, allDay, endDay: shiftDay(d.endDay, -1), end: "23:59", overnight: false });
  return { ...d, allDay };
}

/** Why the form cannot be saved yet, or null. "" = something is still missing (no message needed). */
export function draftError(d: Draft): string | null {
  if (!isDay(d.day) || !isDay(d.endDay)) return "";
  if (d.repeat !== "never" && d.until && d.until < d.day) return "Stops repeating before it starts";
  if (d.allDay) return d.endDay < d.day ? "Ends before it starts" : null;
  const a = at(d.day, d.start);
  const b = at(d.endDay, d.end);
  if (a === null || b === null) return "";
  return b < a ? "Ends before it starts" : null;
}

/** The date the form stands for. */
export function draftValue(d: Draft): DateValue {
  if (d.allDay) return dateValue(d.day, d.endDay, true);
  return dateValue(new Date(`${d.day}T${d.start}`).toISOString(), new Date(`${d.endDay}T${d.end}`).toISOString(), false, d.tz);
}

export interface DraftChanges {
  /** How it repeats, or for how much of the series, was changed. */
  repeat?: true;
  title?: string;
  date?: DateValue;
  location?: string;
  notes?: string;
}

/** Only what the person changed: an untouched date, place or note is never written back. */
export function draftChanges(before: Draft, after: Draft): DraftChanges {
  const out: DraftChanges = {};
  if (after.title.trim() !== before.title.trim()) out.title = after.title.trim();
  if (after.location.trim() !== before.location.trim()) out.location = after.location.trim();
  if (after.notes.trim() !== before.notes.trim()) out.notes = after.notes.trim();
  if (after.repeat !== before.repeat || after.until !== before.until) out.repeat = true;
  const days = after.day !== before.day || after.endDay !== before.endDay || after.allDay !== before.allDay;
  if (days || (!after.allDay && (after.start !== before.start || after.end !== before.end))) out.date = draftValue(after);
  return out;
}
