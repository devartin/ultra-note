/**
 * Where events go in the month, the week and the agenda, with no React in it. Four rules:
 *   - an event of several days is one labelled bar per week, never one mark per day;
 *   - in a day, what you planned comes before what merely runs in the background (projects of other databases), and those
 *     are thin lines, never the loudest thing on the page (decision D8);
 *   - a day of the month shows at most three things at rest, the ones that make it different first;
 *   - nothing is dropped silently: what does not fit is counted for that day's "N more".
 */
import type { CalendarEvent, Id } from "@/backend/types";
import { dayText } from "@/lib/dates";
import { kindOf, type EventKind } from "./prefs";
import { dayOf, daysBetween, isBar, parseDay, spanOf, timeRange } from "./when";

export interface LayoutOptions {
  /** The database your own events are in. */
  eventsDb?: Id;
  /** An event that must be in sight (the one just added), in its own place in the day. */
  pinned?: Id | null;
}

const RANK: Record<EventKind, number> = { own: 0, google: 0, ics: 0, task: 2, deadline: 2, bill: 2, database: 3 };
/** Holidays, trips and your own all-day events, then meetings by time, then tasks, then rows of other databases. */
const rank = (e: CalendarEvent, o: LayoutOptions) => (e.done && e.allDay ? 4 : e.allDay ? RANK[kindOf(e, o.eventsDb)] : 1);
const byRank = (o: LayoutOptions) => (a: CalendarEvent, b: CalendarEvent) =>
  rank(a, o) - rank(b, o) || Date.parse(a.start) - Date.parse(b.start) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id);

export interface WeekSpan {
  e: CalendarEvent;
  /** First column (0–6) and the number of columns. */
  col: number;
  span: number;
  lane: number;
  /** It started before this week / goes on after it. */
  contL: boolean;
  contR: boolean;
}

/** A line of a day: a 20px row or bar and its gap; and the thin line of a background project with its name on it. */
export const LINE = 22;
export const THIN = 17;
/** Projects of your other databases that run over several days: they are drawn thin and quiet. */
const isBackground = (e: CalendarEvent, o: LayoutOptions) => {
  const { first, last } = spanOf(e);
  return first !== last && kindOf(e, o.eventsDb) === "database";
};

export interface Bar extends WeekSpan {
  thin: boolean;
  /** Distance (px) from the top of the first bar. */
  y: number;
}

export interface Bars {
  bars: Bar[];
  /** Height (px) the bars take above each column. */
  top: number[];
  /** Full bars above each column (they count as lines of the day; thin ones do not). */
  lines: number[];
  /** Bars that found no place, per column. */
  hidden: CalendarEvent[][];
}

export interface Spans {
  spans: WeekSpan[];
  /** Lanes taken above each column. */
  top: number[];
  /** Bars without a lane, per column. */
  hidden: CalendarEvent[][];
}

/** Lays bars over the seven (or fewer) days in at most `maxLanes` lanes. */
export function packSpans(days: string[], events: CalendarEvent[], o: LayoutOptions & { maxLanes: number }): Spans {
  const from = days[0];
  const to = days[days.length - 1];
  const list = events
    .map((e) => ({ e, ...spanOf(e) }))
    .filter((x) => x.first <= to && x.last >= from)
    .sort((a, b) => RANK[kindOf(a.e, o.eventsDb)] - RANK[kindOf(b.e, o.eventsDb)] || a.first.localeCompare(b.first) || b.last.localeCompare(a.last) || a.e.id.localeCompare(b.e.id));
  const pinned = list.findIndex((x) => x.e.id === o.pinned);
  if (pinned > 0) list.unshift(...list.splice(pinned, 1));
  const taken: boolean[][] = [];
  const out: Spans = { spans: [], top: days.map(() => 0), hidden: days.map(() => []) };
  for (const { e, first, last } of list) {
    const col = Math.max(0, daysBetween(from, first));
    const end = Math.min(days.length - 1, daysBetween(from, last));
    let lane = 0;
    while (lane < o.maxLanes && taken[lane]?.slice(col, end + 1).some(Boolean)) lane++;
    for (let c = col; c <= end; c++) {
      if (lane >= o.maxLanes) out.hidden[c].push(e);
      else {
        (taken[lane] ??= days.map(() => false))[c] = true;
        out.top[c] = Math.max(out.top[c], lane + 1);
      }
    }
    if (lane < o.maxLanes) out.spans.push({ e, col, span: end - col + 1, lane, contL: first < from, contR: last > to });
  }
  return out;
}

/** Your own bars in full, then the projects of other databases as thin lines under them. */
export function packBars(days: string[], events: CalendarEvent[], o: LayoutOptions & { maxLanes: number; maxThin: number }): Bars {
  const full = packSpans(days, events.filter((e) => !isBackground(e, o)), o);
  const thin = packSpans(days, events.filter((e) => isBackground(e, o)), { ...o, maxLanes: o.maxThin });
  const under = Math.max(...full.top, 0) * LINE;
  return {
    bars: [...full.spans.map((s) => ({ ...s, thin: false, y: s.lane * LINE })), ...thin.spans.map((s) => ({ ...s, thin: true, y: under + s.lane * THIN }))],
    top: days.map((_, c) => (thin.top[c] ? under + thin.top[c] * THIN : full.top[c] * LINE)),
    lines: full.top,
    hidden: days.map((_, c) => [...full.hidden[c], ...thin.hidden[c]]),
  };
}

export interface DayCell {
  /** The rows that fit, in order. */
  rows: CalendarEvent[];
  /** Everything of that day that is not in sight. */
  hidden: number;
}

/** What a day of the month says at rest (decision D8); "N more", a line of its own, says the rest. */
export const MAX_LINES = 3;
const MORE = 18;

/** The same title at the same time on four days of a week or more: a stand-up says nothing about one day. */
function routineOf(events: CalendarEvent[], days: string[]): (e: CalendarEvent) => boolean {
  const key = (e: CalendarEvent) => {
    const d = new Date(e.start);
    return `${e.calendarId}|${e.title}|${d.getHours()}:${d.getMinutes()}`;
  };
  const on = new Map<string, Set<string>>();
  for (const e of events) {
    if (isBar(e)) continue;
    const day = spanOf(e).first;
    if (days.includes(day)) on.set(key(e), (on.get(key(e)) ?? new Set()).add(day));
  }
  return (e) => !isBar(e) && (on.get(key(e))?.size ?? 0) >= 4;
}

/**
 * The `room` things a full day keeps in sight, in the day's own order. What makes the day different stays: holidays and
 * your own all-day events, meetings, tasks; then what is routine, then rows of other databases, then what is over.
 */
function fit(list: CalendarEvent[], room: number, o: LayoutOptions & { now?: number }, routine: (e: CalendarEvent) => boolean): CalendarEvent[] {
  const over = (e: CalendarEvent) => o.now !== undefined && !e.allDay && Math.max(Date.parse(e.end), Date.parse(e.start)) <= o.now && dayOf(new Date(e.start)) === dayOf(new Date(o.now));
  const weight = (e: CalendarEvent) => (e.id === o.pinned ? -1 : e.done ? 10 : over(e) ? 9 : kindOf(e, o.eventsDb) === "bill" ? 3 : routine(e) ? 4 : rank(e, o) === 3 ? 5 : rank(e, o));
  const keep = new Set(
    list
      .map((e, i) => ({ e, i, w: weight(e) }))
      .sort((a, b) => a.w - b.w || a.i - b.i)
      .slice(0, Math.max(0, room))
      .map((x) => x.e),
  );
  return list.filter((e) => keep.has(e));
}

export interface WeekLayout {
  bars: Bar[];
  top: number[];
  cells: DayCell[];
}

/**
 * A week of the month view. `slots` is how many 22px lines (and parts of one) a day has room for under its number: bars, rows and "N more"
 * share them. Two full lanes and two thin ones, or fewer when they would take a line away from a day that needs it.
 * `now`: what is over today gives way first.
 */
export function packWeek(days: string[], events: CalendarEvent[], o: LayoutOptions & { slots: number; maxLines?: number; now?: number }): WeekLayout {
  const long: CalendarEvent[] = [];
  const singles = new Map<string, CalendarEvent[]>(days.map((d) => [d, []]));
  for (const e of events) {
    const { first, last } = spanOf(e);
    // An evening that ends after midnight belongs to the day it starts.
    if (first !== last && isBar(e)) long.push(e);
    else singles.get(first)?.push(e);
  }
  const lists = days.map((d) => (singles.get(d) ?? []).sort(byRank(o)));
  const routine = routineOf(events, days);
  const most = o.maxLines ?? MAX_LINES;
  const layout = (maxLanes: number, maxThin: number): WeekLayout & { cramped: boolean } => {
    const { bars, top, lines, hidden } = packBars(days, long, { ...o, maxLanes, maxThin });
    let cramped = false;
    const cells = lists.map((list, c): DayCell => {
      const room = o.slots * LINE - top[c];
      const rest = Math.max(0, most - lines[c]);
      // "1 more" where the one would fit says less than the thing itself.
      if (!hidden[c].length && list.length <= Math.min(Math.floor(room / LINE), rest + 1)) return { rows: list, hidden: 0 };
      const rows = fit(list, Math.min(Math.floor((room - MORE) / LINE), rest), o, routine);
      if (rows.length < Math.min(list.length, rest)) cramped = true;
      return { rows, hidden: list.length - rows.length + hidden[c].length };
    });
    return { bars, top, cells, cramped };
  };
  const tries = [[2, 2], [2, 1], [1, 1]];
  for (const [i, [full, thin]] of tries.entries()) {
    const { cramped, ...w } = layout(full, thin);
    if (!cramped || i === tries.length - 1) return w;
  }
  return layout(1, 1);
}

const place = (e: CalendarEvent, o: LayoutOptions) => (kindOf(e, o.eventsDb) === "database" ? 2 : isBar(e) ? 0 : 1);
/** Everything on a day, for its list: the whole day first, then by time, then what merely runs through it. */
export function dayItems(events: CalendarEvent[], day: string, o: LayoutOptions = {}): CalendarEvent[] {
  return events
    .filter((e) => {
      const { first, last } = spanOf(e);
      return first <= day && last >= day;
    })
    .sort((a, b) => place(a, o) - place(b, o) || byRank(o)(a, b));
}

export interface Block {
  e: CalendarEvent;
  /** Minutes from midnight on this day. */
  from: number;
  to: number;
  /** It started the day before / goes on the next day. */
  contTop: boolean;
  contBottom: boolean;
  /** Side by side with the events it overlaps. */
  lane: number;
  lanes: number;
}

/** Minutes from midnight at which the shortest block still reads. */
const MIN_BLOCK = 20;

/**
 * Where a block stands in its column (%). Events at the same time share the width, but each reaches over its neighbour:
 * they rarely start together, so the later one lies over the earlier one's body and both titles can be read.
 */
export function blockPlace(b: Pick<Block, "lane" | "lanes">): { left: number; width: number } {
  const left = (b.lane / b.lanes) * 100;
  return { left, width: Math.min(100 - left, (b.lanes > 1 ? 1.7 : 1) * (100 / b.lanes)) };
}

/** The blocks of a day in the week view: each event drawn on every day it touches, from its start to its end. */
export function blocksOn(events: CalendarEvent[], day: string): Block[] {
  const minutes = (iso: string) => {
    const d = new Date(iso);
    return d.getHours() * 60 + d.getMinutes();
  };
  const list: Block[] = [];
  for (const e of events) {
    if (isBar(e)) continue;
    const { first, last } = spanOf(e);
    if (first > day || last < day) continue;
    const contTop = first < day;
    const contBottom = last > day;
    const from = contTop ? 0 : minutes(e.start);
    const end = contBottom || dayOf(new Date(e.end)) > day ? 24 * 60 : minutes(e.end);
    list.push({ e, from, to: Math.max(end, from), contTop, contBottom, lane: 0, lanes: 1 });
  }
  list.sort((a, b) => a.from - b.from || b.to - a.to || a.e.id.localeCompare(b.e.id));
  let cluster: Block[] = [];
  let ends: number[] = [];
  let clusterEnd = -1;
  const flush = () => {
    for (const b of cluster) b.lanes = Math.max(1, ends.length);
    cluster = [];
    ends = [];
  };
  for (const b of list) {
    const to = Math.max(b.to, b.from + MIN_BLOCK);
    if (b.from >= clusterEnd) flush();
    let l = ends.findIndex((x) => x <= b.from);
    if (l < 0) l = ends.push(to) - 1;
    else ends[l] = to;
    b.lane = l;
    cluster.push(b);
    clusterEnd = Math.max(clusterEnd, to);
  }
  flush();
  return list;
}

/** Projects of other databases that were already running when the list begins: said once, above it. */
export function ongoing(from: string, events: CalendarEvent[], o: LayoutOptions = {}): CalendarEvent[] {
  return events
    .filter((e) => {
      const { first, last } = spanOf(e);
      return isBackground(e, o) && first < from && last > from;
    })
    .sort((a, b) => spanOf(a).last.localeCompare(spanOf(b).last) || a.title.localeCompare(b.title));
}

export interface AgendaDay {
  day: string;
  items: CalendarEvent[];
}

/** The days that have something, each event once: one of several days on its first day in view. */
export function agendaDays(days: string[], events: CalendarEvent[], o: LayoutOptions = {}): AgendaDay[] {
  if (!days.length) return [];
  const map = new Map<string, CalendarEvent[]>(days.map((d) => [d, []]));
  const before = new Set(ongoing(days[0], events, o));
  for (const e of events) {
    const { first, last } = spanOf(e);
    if (last < days[0] || before.has(e)) continue;
    map.get(first < days[0] ? days[0] : first)?.push(e);
  }
  return [...map].filter(([, l]) => l.length).map(([day, l]) => ({ day, items: l.sort(byRank(o)) }));
}

/** The time of an agenda row on its day: "10:30 – 11:15 AM", "All day", or "until Dec 17". */
export function agendaTime(e: CalendarEvent, day: string): string {
  const { last } = spanOf(e);
  if (isBar(e) && last > day) return `until ${dayText(parseDay(last), { month: "short", day: "numeric" })}`;
  return e.allDay ? "All day" : timeRange(e);
}
