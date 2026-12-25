/**
 * The geometry of the day strip (docs/design/LOOK.md §6): from a day and its events to fractions of the strip's width. Pure
 * and width-independent: everything is a fraction (0 to 1) of the hours shown, so the same strip works at 340px on a phone
 * and 1100px on a Mac without measuring anything.
 */
export const MINUTES = 1440;
/** The strip shows at least these hours: 7 AM to 10 PM. */
const FROM = 7 * 60;
const TO = 22 * 60;

export interface DaySpan {
  id: string;
  title: string;
  /** Instants, ms (end exclusive). For an all-day event only `allDay` counts. */
  start: number;
  end: number;
  /** The calendar's colour: a stored name ("green") or any CSS colour. Default: blue. */
  color?: string;
  /** Covers the whole day: a thin line along the top instead of a block. */
  allDay?: boolean;
}

/** The hours shown, minutes of the day. */
export interface BandRange {
  from: number;
  to: number;
}

/** Local midnight of 'YYYY-MM-DD', ms. */
export function dayStart(day: string): number {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d).getTime();
}

/** Minutes of the day by the clock (right on the two days a year it changes); before the day is 0, after it 1440. */
export function minuteOf(day: string, at: number): number {
  const [y, m, d] = day.split("-").map(Number);
  if (at <= new Date(y, m - 1, d).getTime()) return 0;
  if (at >= new Date(y, m - 1, d + 1).getTime()) return MINUTES;
  const t = new Date(at);
  return t.getHours() * 60 + t.getMinutes() + t.getSeconds() / 60;
}

/** 7 AM to 10 PM, widened to whole hours for anything outside: an early flight, a late shift, you up at 2 AM. */
export function bandRange(day: string, now: number | null, events: readonly DaySpan[]): BandRange {
  let from = FROM;
  let to = TO;
  const cover = (a: number, b = a) => {
    if (a < from) from = Math.floor(a / 60) * 60;
    if (b > to) to = Math.min(MINUTES, Math.ceil(b / 60) * 60);
  };
  for (const e of events) if (!e.allDay) cover(minuteOf(day, e.start), minuteOf(day, e.end));
  if (now !== null) cover(minuteOf(day, now));
  return { from, to };
}

/** Where a minute of the day falls, 0 to 1. */
export function fraction(r: BandRange, minute: number): number {
  return Math.min(1, Math.max(0, (minute - r.from) / (r.to - r.from)));
}

// ───────────────────────────────────────────────────────────────────────────── events

export interface BandBlock {
  id: string;
  /** Fractions of the width. */
  x: number;
  w: number;
  /** Overlapping events share the height: this block's row, and how many rows its group has. */
  lane: number;
  lanes: number;
  state: "past" | "now" | "next";
}

/** More rows than this are not told apart at this size: the rest are drawn in the last one. */
export const MAX_LANES = 3;

/** The timed events of the day as blocks, in time order. Events that do not touch the day are left out. */
export function blocks(day: string, r: BandRange, events: readonly DaySpan[], now: number | null): BandBlock[] {
  const spans = events
    .filter((e) => !e.allDay)
    .map((e) => ({ e, a: minuteOf(day, e.start), b: minuteOf(day, Math.max(e.end, e.start)) }))
    .filter(({ a, b }) => a < MINUTES && b > 0)
    .sort((p, q) => p.a - q.a || q.b - p.b);
  const out: BandBlock[] = [];
  let group: BandBlock[] = [];
  let ends: number[] = [];
  const close = () => {
    for (const g of group) g.lanes = Math.min(MAX_LANES, ends.length);
    out.push(...group);
    group = [];
    ends = [];
  };
  for (const { e, a, b } of spans) {
    if (group.length && ends.every((t) => t <= a)) close();
    let lane = ends.findIndex((t) => t <= a);
    if (lane < 0) lane = ends.push(b) - 1;
    else ends[lane] = b;
    const x = fraction(r, a);
    group.push({
      id: e.id,
      x,
      w: fraction(r, b) - x,
      lane: Math.min(lane, MAX_LANES - 1),
      lanes: 1,
      state: now === null || e.start > now ? "next" : e.end > now ? "now" : "past",
    });
  }
  close();
  return out;
}

/**
 * The event at `x` (0 to 1), or the nearest within `slack` of it: a five-minute event is easy to point at. `y` (0 to 1 of the
 * height the rows share) tells overlapping ones apart.
 */
export function blockAt(list: readonly BandBlock[], x: number, slack: number, y?: number): BandBlock | null {
  let best: BandBlock | null = null;
  let near = slack;
  let row = Infinity;
  for (const b of list) {
    const d = x < b.x ? b.x - x : x > b.x + b.w ? x - b.x - b.w : 0;
    if (d > slack) continue;
    const off = y === undefined ? 0 : Math.max(0, b.lane / b.lanes - y, y - (b.lane + 1) / b.lanes);
    // Nearest in time first, then in the row pointed at; of two that tie, the later and shorter one, which would else be lost.
    if (d < near || (d === near && off <= row)) {
      best = b;
      near = d;
      row = off;
    }
  }
  return best;
}

// ───────────────────────────────────────────────────────────────────────────── hours

export interface HourMark {
  hour: number;
  x: number;
  /** How close the time of the now line stands: 1 leaves on a middling width, 2 only on a phone's. */
  near?: 1 | 2;
}

/** Whole hours to name under the strip: every third one, away from the edges and from the time under the now line. */
export function hourMarks(r: BandRange, now: number | null): HourMark[] {
  const out: HourMark[] = [];
  for (let h = Math.ceil(r.from / 180) * 3; h * 60 < r.to; h += 3) {
    const x = fraction(r, h * 60);
    if (x < 0.04 || x > 0.96) continue;
    const d = now === null ? 1 : Math.abs(x - now);
    if (d < 0.045) continue;
    out.push(d < 0.07 ? { hour: h, x, near: 1 } : d < 0.135 ? { hour: h, x, near: 2 } : { hour: h, x });
  }
  return out;
}

/** Something finished today (Home keeps when it was ticked). */
export interface DoneThing {
  /** When, ms. */
  at: number;
  title: string;
  /** False when only the day is known. */
  exact: boolean;
}
