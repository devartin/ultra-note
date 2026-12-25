/**
 * Habits on the phone: the desktop's read model (`habits_view`) and its rules and writes (`lifeapps/habits`,
 * `useCheckins`), with what a press on a key means. Nothing here reads the check-in log.
 */
import { useCallback, useMemo } from 'react';
import type { HabitsView, HabitView, Id } from '@/backend/types';
import { useAppDatabases, type AppDb } from '@/features/lifeapps/data';
import { checkedIn, isDone, isRest, statusFor, TIMES, wantsAmount, type HabitEntry } from '@/features/lifeapps/habits';
import { useCheckins } from '@/features/lifeapps/useCheckins';
import { useHabitsView, useToday } from '@/features/lifeapps/views';
import { useWorkspace } from '@/stores/workspace';

/** Days of the heat strip read for a screen: the last thirty, today included. */
export const DAYS = 30;

export interface Habits {
  today: string;
  view: HabitsView | null;
  /** The Habits table, for a new habit and for its settings. */
  db: AppDb | undefined;
  /** Its databases are gone. */
  missing: boolean;
  /** Ticks `day` for a habit, or takes it back. A partly done amount becomes the target: a tick says "I did it". */
  toggle(h: HabitView, day: string, entry: HabitEntry): void;
  logAmount(h: HabitView, day: string, value: number): void;
  skip(h: HabitView): void;
}

export const useHabitsApp = (): Id | undefined => useWorkspace((s) => s.lifeapps.find((a) => a.appId === 'habits' && !a.detached)?.id);

export function useHabits(instanceId: Id | undefined, days = DAYS): Habits {
  const today = useToday();
  const { view, setView, refresh } = useHabitsView(instanceId, today, days);
  const { byRole, dbs } = useAppDatabases(instanceId);
  const db = byRole('habit.name');
  const log = byRole('log.date');
  const { set } = useCheckins({ log, today, setView, refresh });
  const toggle = useCallback(
    (h: HabitView, day: string, entry: HabitEntry) => {
      if (isDone(entry)) void set(h, day, null);
      else void set(h, day, { status: 'done', ...(checkedIn(entry) && wantsAmount(h) ? { value: h.target } : isRest(entry) ? { value: null } : {}) });
    },
    [set],
  );
  const logAmount = useCallback((h: HabitView, day: string, value: number) => void set(h, day, value > 0 ? { status: statusFor(h, value), value } : null), [set]);
  const skip = useCallback((h: HabitView) => void set(h, today, isRest(h.today) ? null : { status: 'skipped', value: null }), [set, today]);
  const missing = !!dbs && (!db || !log);
  return useMemo(() => ({ today, view, db, missing, toggle, logAmount, skip }), [today, view, db, missing, toggle, logAmount, skip]);
}

/** "2 of 8" for a habit that is begun and not done; nothing otherwise. */
export function partOf(h: Pick<HabitView, 'today' | 'target'>): string | undefined {
  if (h.today?.status !== 'partial') return undefined;
  const v = h.today.value;
  return v === null ? 'begun' : h.target ? `${v.toLocaleString()} of ${h.target.toLocaleString()}` : v.toLocaleString();
}

/** In the order of the day; within a part of it, the app's own order. */
export const inDayOrder = (list: readonly HabitView[]): HabitView[] => list.map((h, i) => ({ h, i })).sort((a, b) => TIMES.indexOf(a.h.time) - TIMES.indexOf(b.h.time) || a.i - b.i).map((x) => x.h);

/** "12 days", "3 weeks", "5 in a row"; nothing without a streak. */
export function streakWords(h: Pick<HabitView, 'streak' | 'schedule'>, n = h.streak): string {
  if (!n) return '';
  if (h.schedule === 'x_per_week') return n === 1 ? '1 week' : `${n} weeks`;
  if (h.schedule === 'daily') return n === 1 ? '1 day' : `${n} days`;
  return `${n} in a row`;
}

/** The streak where nothing beside it says what the number is: "12 day streak". */
export function streakLine(h: Pick<HabitView, 'streak' | 'schedule'>): string {
  if (!h.streak || h.schedule === 'x_per_week' || h.schedule === 'daily') return h.streak ? `${h.streak} ${h.schedule === 'daily' ? 'day' : 'week'} streak` : '';
  return streakWords(h);
}

export type DayMark = 'done' | 'part' | 'missed' | 'forgiven' | 'rest' | 'off' | 'open' | 'ahead';

/** What a day was, for its mark (the codes of `HabitView.heat`). */
export function markOf(h: Pick<HabitView, 'heat' | 'today'> & Partial<Pick<HabitView, 'streak' | 'schedule'>>, i: number, grace?: HabitsView['grace']): DayMark {
  const last = h.heat.length - 1;
  if (i > last) return 'ahead';
  // Today shows the tick at once; the strip follows with the next answer.
  if (i === last) return isDone(h.today) ? 'done' : checkedIn(h.today) ? 'part' : isRest(h.today) ? 'rest' : h.heat[i] === 0 || h.heat[i] === 6 ? 'off' : 'open';
  if (h.heat[i] === 1 && grace === 'never_miss_twice' && h.schedule !== 'x_per_week' && forgiven(h, i)) return 'forgiven';
  return ({ 0: 'off', 1: 'missed', 2: 'rest', 3: 'rest', 4: 'part', 5: 'done' } as Record<number, DayMark>)[h.heat[i] ?? 6] ?? 'off';
}

/** One missed day between two that were kept, or yesterday while the streak still runs: it did not end the streak. */
function forgiven(h: Pick<HabitView, 'heat'> & Partial<Pick<HabitView, 'streak'>>, i: number): boolean {
  const last = h.heat.length - 1;
  const kept = (step: 1 | -1): boolean => {
    let j = i + step;
    while (h.heat[j] === 0) j += step;
    if (j === last && h.heat[j] === 1) return (h.streak ?? 0) > 0;
    const c = h.heat[j];
    return c !== undefined && c !== 1 && c !== 6;
  };
  return kept(-1) && kept(1);
}

/** This week's seven days, from the person's first day of the week. */
export function weekMarks(h: Parameters<typeof markOf>[0], today: string, weekStart: number, grace?: HabitsView['grace']): DayMark[] {
  const at = (new Date(`${today}T12:00:00`).getDay() - weekStart + 7) % 7;
  return Array.from({ length: 7 }, (_, n) => markOf(h, h.heat.length - 1 + n - at, grace));
}
