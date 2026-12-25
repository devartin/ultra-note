/**
 * What the Calendar shows, with no React in it: the weeks of a month, which days are busy, and one day as rows.
 * Days are `YYYY-MM-DD`; which day an event is on comes from the desktop's rules (features/calendar/when.ts).
 */
import type { CalendarEvent, Id } from '@/backend/types';
import { dayItems } from '@/features/calendar/layout';
import { kindOf } from '@/features/calendar/prefs';
import { addDays, dayOf, daysBetween, daysIn, isBar, parseDay, shiftDay, spanOf } from '@/features/calendar/when';
import { hueOf } from '@/charts/hue';
import { timeWord } from '@/features/home/status';
import { formatTime, monthGrid } from '@/lib/dates';
import type { ContentColor } from '../kit/Check';

export type WeekStart = 0 | 1 | 6;

/** The seven days around `day`. */
export function weekOf(day: string, start: WeekStart): string[] {
  const d = parseDay(day);
  const first = addDays(d, -((d.getDay() - start + 7) % 7));
  return Array.from({ length: 7 }, (_, i) => dayOf(addDays(first, i)));
}

/** The weeks that have a day of `day`'s month: four to six. */
export function weeksOf(day: string, start: WeekStart): string[][] {
  const month = day.slice(0, 7);
  const days = monthGrid(parseDay(day), start).map(dayOf);
  return Array.from({ length: 6 }, (_, w) => days.slice(w * 7, w * 7 + 7)).filter((week) => week.some((d) => d.startsWith(month)));
}

/** The same date `n` months on; the last day where that month is shorter. */
export function shiftMonth(day: string, n: number): string {
  const d = parseDay(day);
  const last = new Date(d.getFullYear(), d.getMonth() + n + 1, 0, 12).getDate();
  return dayOf(new Date(d.getFullYear(), d.getMonth() + n, Math.min(d.getDate(), last), 12));
}

/** Where a swipe of the strip lands: a week or a month on, and on today when today is in that month. */
export function page(day: string, dir: -1 | 1, unit: 'week' | 'month', today: string): string {
  if (unit === 'week') return shiftDay(day, 7 * dir);
  const to = shiftMonth(day, dir);
  return to.slice(0, 7) === today.slice(0, 7) ? today : to;
}

/** What is asked for around a day: its month and one on each side, so a swipe has its dots already. */
export function windowOf(day: string): { from: string; to: string } {
  const d = parseDay(day);
  return { from: dayOf(new Date(d.getFullYear(), d.getMonth() - 1, 1 - 7, 12)), to: dayOf(new Date(d.getFullYear(), d.getMonth() + 2, 7, 12)) };
}

/** Something you planned: a time of day, or a day of your own calendars. Tasks due and long projects are not. */
export function isPlan(e: CalendarEvent, eventsDb?: Id): boolean {
  const kind = kindOf(e, eventsDb);
  return !isBar(e) || kind === 'own' || kind === 'google' || kind === 'ics';
}

/** A task of one day: it fills no hours, but the day is not empty. Long projects stay out. */
export function isDayTask(e: CalendarEvent, eventsDb?: Id): boolean {
  if (isPlan(e, eventsDb) || e.source !== 'db') return false;
  const { first, last } = spanOf(e);
  return first === last;
}

/** The days that get a dot. */
export function busyDays(events: readonly CalendarEvent[], from: string, to: string, eventsDb?: Id): Set<string> {
  const out = new Set<string>();
  for (const e of events) if (isPlan(e, eventsDb)) for (const d of daysIn(e, from, to)) out.add(d);
  return out;
}

/** The public holidays Google offers ("en.usa#holiday@group.v.calendar.google.com"). */
const HOLIDAY = /#holiday@/;

export interface DayRows {
  /** The day's holiday: said beside the date, not in the list. */
  holiday: string | null;
  /** All-day things with a row of their own. */
  named: CalendarEvent[];
  /** The other all-day things, behind one row. */
  folded: CalendarEvent[];
  /** Over by now (today only). */
  earlier: CalendarEvent[];
  /** Everything with a time, in order. */
  timed: CalendarEvent[];
}

/** One or two all-day things are named; so is a plan of your own among many. The rest is one row. */
const NAMED = 2;

export function dayRows(events: readonly CalendarEvent[], day: string, o: { eventsDb?: Id; now?: number; today?: string } = {}): DayRows {
  const items = dayItems([...events], day, { eventsDb: o.eventsDb });
  const holiday = items.find((e) => e.allDay && e.source === 'google' && HOLIDAY.test(e.calendarId)) ?? null;
  const allDay = items.filter((e) => isBar(e) && e !== holiday);
  const timed = items.filter((e) => !isBar(e));
  const named = allDay.length <= NAMED ? allDay : allDay.filter((e) => isPlan(e, o.eventsDb)).slice(0, NAMED);
  const past = day === o.today && o.now !== undefined ? timed.filter((e) => isOver(e, o.now!)) : [];
  return {
    holiday: holiday?.title ?? null,
    named,
    folded: allDay.filter((e) => !named.includes(e)),
    earlier: past,
    timed: past.length ? timed.filter((e) => !past.includes(e)) : timed,
  };
}

const end = (e: CalendarEvent) => Math.max(Date.parse(e.end), Date.parse(e.start));
export const isOver = (e: CalendarEvent, now: number): boolean => !isBar(e) && end(e) <= now && end(e) > Date.parse(e.start);
export const isNow = (e: CalendarEvent, now: number): boolean => !isBar(e) && Date.parse(e.start) <= now && end(e) > now;

/** Of what is going on now, what ends first: the one row that stands out. */
export const currentOf = (events: readonly CalendarEvent[], now: number): CalendarEvent | null => events.filter((e) => isNow(e, now)).reduce<CalendarEvent | null>((a, b) => (a && end(a) <= end(b) ? a : b), null);

/** The one time beside a row: when it starts, or when it ends once it is going on (or came over from the day before). */
export function rowTime(e: CalendarEvent, day: string, now: number): string {
  if (isBar(e)) return 'All day';
  if (isNow(e, now) || spanOf(e).first < day) return `until ${timeWord(Date.parse(e.end), now)}`;
  return clock(e.start);
}

/** "3:00 PM" in a column of times, as on Today: always with its minutes. */
export function clock(iso: string): string {
  const t = formatTime(iso);
  return /^\d{1,2} \S+$/.test(t) ? t.replace(' ', ':00 ') : t;
}

/** The next plan or task after a day that has none, if it is loaded. */
export function nextPlan(events: readonly CalendarEvent[], day: string, eventsDb?: Id): { e: CalendarEvent; day: string } | null {
  let best: { e: CalendarEvent; day: string } | null = null;
  for (const e of events) {
    const { first } = spanOf(e);
    if (first <= day || !(isPlan(e, eventsDb) || isDayTask(e, eventsDb))) continue;
    if (!best || first < best.day || (first === best.day && e.start < best.e.start)) best = { e, day: first };
  }
  return best && daysBetween(day, best.day) <= 31 ? best : null;
}

/** The content colour of a stored colour name (`charts/hue`, the one mapping the whole app uses). */
export const markOf = (color: string): ContentColor => hueOf(color) ?? 'slate';
