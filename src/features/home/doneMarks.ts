/**
 * When things were finished today, for the strokes in the day band (docs/design/ALMANAC.md §5). Tasks and habits keep
 * the day they were done, not the minute, so the minute of a tick made on Home (or on the iPhone's Today) is kept here:
 * one small value in the workspace (kv `ui.home/done`), today's only. Unticking takes the stroke back out.
 */
import { api } from "@/backend";
import type { HabitView } from "@/backend/types";
import type { DoneThing } from "@/ui/day";

/** Task, to-do or habit id → when it was ticked (ms) and what it was, so a stroke can say what it stands for. */
export type DoneMarks = Readonly<Record<string, { at: number; title: string }>>;

export const DONE_KEY = "done";
const NS = "ui.home";
/** A day has room for this many; more would be one solid block. */
const MAX = 200;

/** The marks stored for `day`; nothing for another day's or for anything unreadable. */
export function marksOf(raw: unknown, day: string): DoneMarks {
  const v = raw as { day?: unknown; at?: unknown; names?: unknown } | null | undefined;
  if (!v || v.day !== day || typeof v.at !== "object" || v.at === null) return {};
  const names = (typeof v.names === "object" && v.names !== null ? v.names : {}) as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries(v.at as Record<string, unknown>)
      .filter((e): e is [string, number] => typeof e[1] === "number" && Number.isFinite(e[1]))
      .slice(-MAX)
      .map(([key, at]) => [key, { at, title: typeof names[key] === "string" ? names[key] : "" }]),
  );
}

/** `marks` with `key` finished, or not finished (null). */
export function withMark(marks: DoneMarks, key: string, mark: DoneMarks[string] | null): DoneMarks {
  const { [key]: _gone, ...rest } = marks;
  return mark ? { ...rest, [key]: mark } : rest;
}

export function saveMarks(day: string, marks: DoneMarks): void {
  const part = <T>(of: (m: DoneMarks[string]) => T) => Object.fromEntries(Object.entries(marks).map(([key, m]) => [key, of(m)]));
  void api.kv.set({ ns: NS, key: DONE_KEY, value: { day, at: part((m) => m.at), names: part((m) => m.title) } }).catch(() => undefined);
}

/** Checked in today, fully or in part. */
export const habitDone = (h: HabitView): boolean => !!h.today && (h.today.status === "done" || h.today.status === "partial");

/** Where a habit checked in somewhere else is drawn: in its own part of the day, never later than now. */
const PART: Record<HabitView["time"], number> = { morning: 8, afternoon: 14, evening: 20, anytime: 12 };

/** Every finished thing, oldest first: the ticks made here, then habits checked in elsewhere (their time is not kept). */
export function doneThings(marks: DoneMarks, habits: readonly HabitView[], dayStart: number, now: number): DoneThing[] {
  const out: DoneThing[] = Object.values(marks).map((m) => ({ ...m, exact: true }));
  for (const h of habits) if (habitDone(h) && !(h.id in marks)) out.push({ at: Math.min(now, dayStart + PART[h.time] * 3_600_000), title: h.name, exact: false });
  return out.sort((a, b) => a.at - b.at);
}
