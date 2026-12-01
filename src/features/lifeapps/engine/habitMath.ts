/**
 * Habit streak maths (§15.8 `habits::streak` / `completion_rate`), shared by the browser mock and the Habits
 * dashboard. Grace modes:
 *   strict            any expected day without a check-in breaks the streak
 *   never_miss_twice  one miss is forgiven; two consecutive misses break it
 *   skip_days         skipped / frozen days are neutral; misses break it
 * A day that is still in progress (today, not yet done) never counts as a miss.
 */

export type HabitSchedule = 'daily' | 'weekdays' | 'x_per_week' | 'every_n_days';
export type GraceMode = 'strict' | 'never_miss_twice' | 'skip_days';

export interface HabitDef {
  id: string;
  name: string;
  schedule: HabitSchedule;
  perWeek: number;
  everyN?: number;
  active: boolean;
  /** 'YYYY-MM-DD' */
  started: string;
}

export interface HabitLogEntry {
  habitId: string;
  date: string;
  status: 'done' | 'partial' | 'skipped' | 'missed' | 'frozen';
  value: number | null;
}

export interface StreakStats {
  current: number;
  best: number;
  /** done ÷ expected over the last 30 days (0..1). */
  rate30: number;
  rate7: number;
  doneToday: boolean;
  /** The streak grew today (for the flame pop). */
  incrementedToday: boolean;
  /** Last 28 days, oldest first: 1 done · .5 partial · 0 missed · −1 neutral / not expected. */
  last28: number[];
}

const DAY = 86_400_000;
const toMs = (d: string) => Date.parse(`${d}T00:00:00Z`);
const toIso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function addDays(day: string, n: number): string {
  return toIso(toMs(day) + n * DAY);
}

export function isExpected(def: Pick<HabitDef, 'schedule' | 'started' | 'everyN'>, day: string): boolean {
  if (day < def.started) return false;
  const dow = new Date(toMs(day)).getUTCDay();
  switch (def.schedule) {
    case 'weekdays':
      return dow !== 0 && dow !== 6;
    case 'every_n_days': {
      const n = Math.max(1, def.everyN ?? 2);
      return Math.round((toMs(day) - toMs(def.started)) / DAY) % n === 0;
    }
    case 'x_per_week':
      // Flexible: every day is a candidate; completion is judged per week.
      return true;
    default:
      return true;
  }
}

type Mark = 'done' | 'partial' | 'neutral' | 'miss';

function markFor(status: HabitLogEntry['status'] | undefined, grace: GraceMode): Mark {
  if (status === 'done') return 'done';
  if (status === 'partial') return 'partial';
  if (status === 'frozen') return 'neutral';
  if (status === 'skipped') return grace === 'strict' ? 'miss' : 'neutral';
  return 'miss';
}

/** ISO week key (Monday-based) for weekly targets. */
function weekKey(day: string): string {
  const ms = toMs(day);
  const dow = (new Date(ms).getUTCDay() + 6) % 7;
  return toIso(ms - dow * DAY);
}

/**
 * Streaks with the extras the mock's insights read (rate7, today, the last 28 days). Current, best and the 30-day
 * rate are Rust's (`habitColumns`), so the mock's streak columns and insights agree with the desktop app.
 */
export function streakStats(def: HabitDef, entries: HabitLogEntry[], today: string, grace: GraceMode): StreakStats {
  const s = streakStatsOwn(def, entries, today, grace);
  const cols = habitColumns({ schedule: def.schedule, perWeek: def.perWeek, everyN: def.everyN, started: def.started }, entries, today, grace);
  const doneBefore = s.doneToday ? habitColumns({ schedule: def.schedule, perWeek: def.perWeek, everyN: def.everyN, started: def.started }, entries.filter((e) => e.date !== today), today, grace).current : cols.current;
  return { ...s, current: cols.current, best: cols.best, rate30: cols.rate30, incrementedToday: s.doneToday && cols.current > doneBefore };
}

function streakStatsOwn(def: HabitDef, entries: HabitLogEntry[], today: string, grace: GraceMode): StreakStats {
  const byDay = new Map<string, HabitLogEntry['status']>();
  for (const e of entries) {
    const prev = byDay.get(e.date);
    // keep the "best" status if several entries exist for a day
    if (!prev || prev === 'missed' || (prev === 'partial' && e.status === 'done')) byDay.set(e.date, e.status);
  }
  const doneToday = byDay.get(today) === 'done' || byDay.get(today) === 'partial';

  if (def.schedule === 'x_per_week') return weeklyStats(def, byDay, today, doneToday);

  // forward pass for best + current
  let best = 0;
  let run = 0;
  let lastMiss = false;
  const start = def.started < addDays(today, -730) ? addDays(today, -730) : def.started;
  for (let d = start; d <= today; d = addDays(d, 1)) {
    if (!isExpected(def, d)) continue;
    const isToday = d === today;
    const m = markFor(byDay.get(d), grace);
    if (m === 'done' || m === 'partial') {
      run += 1;
      lastMiss = false;
    } else if (m === 'neutral') {
      /* streak frozen */
    } else if (isToday) {
      /* in progress */
    } else if (grace === 'never_miss_twice' && !lastMiss) {
      lastMiss = true;
    } else {
      run = 0;
      lastMiss = false;
    }
    best = Math.max(best, run);
  }
  const current = run;
  const prevRun = (() => {
    if (!doneToday) return current;
    return current - 1;
  })();

  const rate = (days: number) => {
    let exp = 0;
    let got = 0;
    for (let i = 0; i < days; i++) {
      const d = addDays(today, -i);
      if (!isExpected(def, d)) continue;
      const m = markFor(byDay.get(d), grace);
      if (d === today && m === 'miss') continue;
      if (m === 'neutral') continue;
      exp += 1;
      got += m === 'done' ? 1 : m === 'partial' ? 0.5 : 0;
    }
    return exp ? got / exp : 0;
  };

  const last28: number[] = [];
  for (let i = 27; i >= 0; i--) {
    const d = addDays(today, -i);
    if (!isExpected(def, d)) {
      last28.push(-1);
      continue;
    }
    const m = markFor(byDay.get(d), grace);
    last28.push(m === 'done' ? 1 : m === 'partial' ? 0.5 : m === 'neutral' || (d === today && m === 'miss') ? -1 : 0);
  }

  return { current, best, rate30: rate(30), rate7: rate(7), doneToday, incrementedToday: doneToday && current > prevRun, last28 };
}

function weeklyStats(def: HabitDef, byDay: Map<string, HabitLogEntry['status']>, today: string, doneToday: boolean): StreakStats {
  const target = Math.max(1, Math.min(7, def.perWeek || 3));
  const rateOver = (days: number) => {
    let got = 0;
    for (let i = 0; i < days; i++) {
      const s = byDay.get(addDays(today, -i));
      if (s === 'done') got += 1;
      else if (s === 'partial') got += 0.5;
    }
    return Math.min(1, got / ((target * days) / 7));
  };
  const last28: number[] = [];
  for (let i = 27; i >= 0; i--) {
    const s = byDay.get(addDays(today, -i));
    last28.push(s === 'done' ? 1 : s === 'partial' ? 0.5 : -1);
  }
  // Streaks (weeks that met the target) come from habitColumns in streakStats.
  return { current: 0, best: 0, rate30: rateOver(30), rate7: rateOver(7), doneToday, incrementedToday: doneToday, last28 };
}

// ───────────────────────────────────────────────────────────────────────────── Rust's streak columns

/** A habit as Rust's streak columns read it (crates/emp-store/src/lifeapps/metrics.rs `schedule_of`). */
export interface HabitColumnsInput {
  schedule: HabitSchedule;
  /** The `Per week` cell as stored (3 when empty). */
  perWeek: number | null | undefined;
  /** The `Every N days` cell as stored (2 when empty). */
  everyN: number | null | undefined;
  /** The `Started` cell ('YYYY-MM-DD'), when set. */
  started: string | null | undefined;
}

/** `Current streak` / `Best streak` (due days, or weeks for weekly targets) and the 30-day rate (0..1). */
export interface HabitColumns {
  current: number;
  best: number;
  rate30: number;
}

const weekdayOf = (day: string) => new Date(toMs(day)).getUTCDay();

/**
 * The habit's streak columns exactly as Rust computes them (`metrics::habit_column_at`, with
 * `life::habits::streak` and `completion_rate`), so the browser preview shows the same numbers as the desktop app:
 *  - a done, partial or status-less check-in counts as done; frozen and skipped days are neutral only with
 *    `skip_days` grace;
 *  - the streak walks due days (weekly targets: Monday weeks that met the target) from the first done day to today;
 *    today, or this week, never breaks it while still open; `never_miss_twice` forgives one miss in a row;
 *  - the 30-day rate is done ÷ due over the last 30 days counted from the start date (moved back to the first
 *    check-in), today included; weekly targets expect `perWeek` × days ÷ 7.
 */
export function habitColumns(h: HabitColumnsInput, entries: readonly { date: string; status?: string | null }[], today: string, graceIn: string): HabitColumns {
  const grace = graceIn === 'strict' || graceIn === 'skip_days' ? graceIn : 'never_miss_twice';
  const done = new Set<string>();
  const frozen = new Set<string>();
  let firstLog: string | null = null;
  for (const e of entries) {
    const st = e.status ?? '';
    if (st === 'done' || st === 'partial' || st === '') done.add(e.date);
    else if (st === 'frozen' || st === 'skipped') frozen.add(e.date);
    if (firstLog === null || e.date < firstLog) firstLog = e.date;
  }
  const times = Math.trunc(Math.max(1, h.perWeek ?? 3));
  const n = Math.trunc(Math.max(1, h.everyN ?? 2));
  const anchor = h.started ?? today;
  const due = (d: string): boolean => {
    switch (h.schedule) {
      case 'weekdays': {
        const w = weekdayOf(d);
        return w !== 0 && w !== 6;
      }
      case 'every_n_days': {
        const diff = Math.round((toMs(d) - toMs(anchor)) / DAY);
        return diff >= 0 && diff % n === 0;
      }
      default:
        return true;
    }
  };
  let current = 0;
  let best = 0;
  const first = [...done].sort()[0];
  if (first !== undefined) {
    // (done, neutral, still open), oldest first
    const periods: [boolean, boolean, boolean][] = [];
    if (h.schedule === 'x_per_week') {
      const cur = weekKey(today);
      for (let w = weekKey(first); w <= cur; w = addDays(w, 7)) {
        let got = 0;
        let allFrozen = true;
        for (let i = 0; i < 7; i++) {
          const d = addDays(w, i);
          if (done.has(d)) got += 1;
          if (!frozen.has(d)) allFrozen = false;
        }
        periods.push([got >= times, grace === 'skip_days' && allFrozen, w === cur]);
      }
    } else {
      for (let d = first; d <= today; d = addDays(d, 1)) if (due(d)) periods.push([done.has(d), grace === 'skip_days' && frozen.has(d), d === today]);
    }
    let run = 0;
    let misses = 0;
    for (const [ok, neutral, open] of periods) {
      if (ok) {
        run += 1;
        misses = 0;
      } else if (!neutral && !open) {
        misses += 1;
        if (grace !== 'never_miss_twice' || misses >= 2) run = 0;
      }
      best = Math.max(best, run);
    }
    current = run;
  }
  // From the start date (moved back to the first check-in), at most 30 days back; without a start date, 30 days.
  const floor = addDays(today, -29);
  const started = h.started ? (firstLog !== null && firstLog < h.started ? firstLog : h.started) : null;
  const from = started && started > floor ? started : floor;
  let rate30 = 0;
  if (from <= today) {
    let expected = 0;
    let got = 0;
    if (h.schedule === 'x_per_week') {
      expected = (times * (Math.round((toMs(today) - toMs(from)) / DAY) + 1)) / 7;
      for (const d of done) if (d >= from && d <= today) got += 1;
    } else {
      for (let d = from; d <= today; d = addDays(d, 1)) {
        if (!due(d)) continue;
        expected += 1;
        if (done.has(d)) got += 1;
      }
    }
    rate30 = expected > 0 ? Math.min(1, got / expected) : 0;
  }
  return { current, best, rate30 };
}

/** The 12×12 heatmap grid (144 days ending today), oldest first, Monday-aligned columns are left to the renderer. */
export function heatCells(def: HabitDef, entries: HabitLogEntry[], today: string, days = 144): { date: string; level: number; expected: boolean; status?: HabitLogEntry['status'] }[] {
  const byDay = new Map(entries.map((e) => [e.date, e] as const));
  const out: { date: string; level: number; expected: boolean; status?: HabitLogEntry['status'] }[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = addDays(today, -i);
    const e = byDay.get(d);
    const expected = isExpected(def, d);
    const level = !e ? 0 : e.status === 'done' ? 1 : e.status === 'partial' ? 0.55 : e.status === 'frozen' || e.status === 'skipped' ? 0.18 : 0;
    out.push({ date: d, level, expected, status: e?.status });
  }
  return out;
}
