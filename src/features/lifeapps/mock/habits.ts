/**
 * Mock-only: Habits generator (§16.7) — Habits + Habit log databases, the dashboard, weekly review and reminders —
 * plus the streak maths (§15.8 grace modes) shared by metrics and the computed Habits columns.
 */
import type { CellValue, Id, RowDTO } from '@/backend/types';
import type { MockCtx } from '@/backend/mock/ctx';
import type { DbApi, RowRecord } from '@/backend/mock/commands/db';
import { HABIT_LIBRARY } from '../engine/manifests';
import { habitColumns, type HabitDef, type HabitLogEntry } from '../engine/habitMath';
import { md } from './content';
import { ritualReminders, ritualsFor, templateReminders } from './rituals';
import { c, DAY, F, isoDay, lucide, P, prng, sel, cellNum, cellOpt, cellText, cellBool, cellDate, cellRel, type DbHandle, type Env, type InstanceRecord, type SelRef } from './env';

interface PickItem {
  name?: string;
  type?: string;
  schedule?: string;
  perWeek?: number;
  target?: number;
  unit?: string;
  twoMinute?: string;
  cue?: string;
  timeOfDay?: string;
  /** A daily reminder time ('HH:MM'); none, no reminder (habits.json `habit_reminders`). */
  reminder?: string;
}

const TYPE_LABEL: Record<string, string> = { yes_no: 'Yes/no', count: 'Count', duration: 'Duration', quantity: 'Quantity', avoid: 'Avoid' };
const SCHED_LABEL: Record<string, string> = { daily: 'Daily', x_per_week: 'X per week', weekdays: 'Weekdays', every_n_days: 'Every N days' };
const TOD_LABEL: Record<string, string> = { morning: 'Morning', afternoon: 'Afternoon', evening: 'Evening', anytime: 'Anytime' };

const LIB_DEFAULTS: Record<string, PickItem & { icon: string }> = {
  sleep: { name: 'Sleep 7–9 h', type: 'duration', schedule: 'daily', target: 7.5, unit: 'h', twoMinute: 'Lights out by 11', cue: 'After brushing teeth', timeOfDay: 'evening', icon: 'moon' },
  walk: { name: 'Walk 8k steps', type: 'count', schedule: 'daily', target: 8000, unit: 'steps', twoMinute: 'Walk around the block', cue: 'After lunch', timeOfDay: 'afternoon', icon: 'footprints' },
  strength: { name: 'Strength train', type: 'yes_no', schedule: 'x_per_week', perWeek: 3, twoMinute: 'Ten push-ups', cue: 'After work', timeOfDay: 'evening', icon: 'dumbbell' },
  water: { name: 'Water', type: 'quantity', schedule: 'daily', target: 8, unit: 'glasses', twoMinute: 'One glass with breakfast', cue: 'With every meal', timeOfDay: 'anytime', icon: 'droplet' },
  read: { name: 'Read 20 min', type: 'duration', schedule: 'daily', target: 20, unit: 'min', twoMinute: 'Read one page', cue: 'After dinner', timeOfDay: 'evening', icon: 'book-open' },
  meditate: { name: 'Meditate', type: 'duration', schedule: 'daily', target: 10, unit: 'min', twoMinute: 'Three slow breaths', cue: 'After morning coffee', timeOfDay: 'morning', icon: 'flower-2' },
  journal: { name: 'Journal', type: 'yes_no', schedule: 'daily', twoMinute: 'One sentence', cue: 'Before bed', timeOfDay: 'evening', icon: 'pen-line' },
  nophone: { name: 'No phone first hour', type: 'avoid', schedule: 'daily', twoMinute: 'Phone stays in the hall', cue: 'When I wake up', timeOfDay: 'morning', icon: 'phone-off' },
  inbox: { name: 'Inbox zero', type: 'yes_no', schedule: 'weekdays', twoMinute: 'Archive five emails', cue: 'At 4:30 PM', timeOfDay: 'afternoon', icon: 'inbox' },
  language: { name: 'Language practice', type: 'duration', schedule: 'daily', target: 15, unit: 'min', twoMinute: 'One lesson', cue: 'On the commute', timeOfDay: 'morning', icon: 'languages' },
  floss: { name: 'Floss', type: 'yes_no', schedule: 'daily', twoMinute: 'One tooth', cue: 'After brushing', timeOfDay: 'evening', icon: 'smile' },
  budget: { name: 'Budget check-in', type: 'yes_no', schedule: 'x_per_week', perWeek: 1, twoMinute: 'Open Money HQ', cue: 'Sunday coffee', timeOfDay: 'morning', icon: 'piggy-bank' },
  stretch: { name: 'Stretch', type: 'duration', schedule: 'daily', target: 5, unit: 'min', twoMinute: 'One stretch', cue: 'After standing up from work', timeOfDay: 'afternoon', icon: 'activity' },
};

function iconFor(name: string): string {
  const lib = HABIT_LIBRARY.find((l) => l.label.toLowerCase() === name.toLowerCase());
  if (lib) return lib.icon;
  const n = name.toLowerCase();
  if (/run|walk|step/.test(n)) return 'footprints';
  if (/read|book/.test(n)) return 'book-open';
  if (/water|drink/.test(n)) return 'droplet';
  if (/sleep|bed/.test(n)) return 'moon';
  if (/medit|breath/.test(n)) return 'flower-2';
  if (/gym|lift|strength|push/.test(n)) return 'dumbbell';
  return 'circle-dot';
}

export function habitItems(answers: Record<string, unknown>): (PickItem & { icon: string })[] {
  const raw = Array.isArray(answers.pick) ? (answers.pick as unknown[]) : [];
  const out: (PickItem & { icon: string })[] = [];
  for (const x of raw) {
    if (typeof x === 'string') {
      // A library pick by its name (habits.json's option values, "Read 20 min") or its short id.
      const lib = LIB_DEFAULTS[x] ?? Object.values(LIB_DEFAULTS).find((l) => l.name?.toLowerCase() === x.trim().toLowerCase());
      out.push(lib ? { ...lib } : { name: x, type: 'yes_no', schedule: 'daily', timeOfDay: 'anytime', icon: iconFor(x) });
    } else if (x && typeof x === 'object') {
      const it = x as PickItem;
      const name = String(it.name ?? '').trim();
      if (!name) continue;
      const lib = Object.values(LIB_DEFAULTS).find((l) => l.name === name);
      out.push({ ...(lib ?? {}), ...it, name, icon: lib?.icon ?? iconFor(name) });
    }
  }
  return out.slice(0, 30);
}

/** A habit's area, as setup files it. */
function areaOf(name: string): string {
  return /walk|run|sleep|water|strength|stretch|floss/i.test(name) ? 'Health' : /read|language/i.test(name) ? 'Learning' : /budget/i.test(name) ? 'Money' : /inbox/i.test(name) ? 'Work' : 'Mind';
}

/**
 * The values habits.json writes for habit `it` on the Habits table (its `habits` rows): name, type, schedule, times
 * per week, target, unit, two-minute version, cue, time of day, area, active and started today, with the habit's icon.
 */
export function habitRowValues(ctx: MockCtx, db: DbApi, habitsId: Id, it: PickItem & { icon: string }, today: string): { values: RowDTO['values']; icon: string } {
  const props = db.schema(ctx, habitsId).properties;
  const by = (name: string) => props.find((p) => p.name === name);
  const opt = (name: string, label: string | undefined) => ((by(name)?.config.options as { id: Id; name: string }[] | undefined) ?? []).find((o) => o.name === label)?.id;
  const name = it.name ?? 'Habit';
  const values: RowDTO['values'] = {};
  const set = (prop: string, v: RowDTO['values'][string] | null | undefined) => {
    const p = by(prop);
    if (p && v) values[p.id] = v;
  };
  const choose = (prop: string, label: string | undefined) => {
    const id = opt(prop, label);
    if (id) set(prop, { t: 'select', v: id });
  };
  set('Name', c.text(name));
  choose('Type', TYPE_LABEL[it.type ?? 'yes_no'] ?? 'Yes/no');
  choose('Schedule', SCHED_LABEL[it.schedule ?? 'daily'] ?? 'Daily');
  set('Per week', c.num(it.schedule === 'x_per_week' ? (it.perWeek ?? 3) : null));
  set('Target', c.num(it.target ?? null));
  set('Unit', c.text(it.unit));
  set('Two-minute version', c.text(it.twoMinute));
  set('Cue', c.text(it.cue));
  choose('Time of day', TOD_LABEL[it.timeOfDay ?? 'anytime'] ?? 'Anytime');
  choose('Area', areaOf(name));
  set('Active', c.check(true));
  set('Started', c.date(today));
  return { values, icon: it.icon };
}

/** Writes Habits rows for `items` (a tune-up's new habits) with the values setup gives them ({@link habitRowValues}). */
export function addHabitRows(ctx: MockCtx, db: DbApi, habitsId: Id, items: (PickItem & { icon: string })[], today: string): Id[] {
  return items.map((it) => {
    const v = habitRowValues(ctx, db, habitsId, it, today);
    return db.createRow(ctx, habitsId, { values: v.values, icon: lucide(v.icon), silent: true }).id;
  });
}

export async function installHabits(env: Env): Promise<void> {
  const { ctx, answers } = env;
  const items = habitItems(answers);

  await env.step('Building your habit dashboard');
  await env.step('Writing “How habits stick”');
  env.page('guide', { title: 'How habits stick', icon: lucide('puzzle'), blocks: md(guideText(String(answers.grace ?? 'never_miss_twice'))) });

  await env.step('Creating the Habits database');
  const habits = env.database('habits', {
    title: 'Habits',
    icon: lucide('sprout'),
    props: [
      P.title('Name', 'habit.name'),
      P.select('Type', Object.values(TYPE_LABEL), 'habit.type'),
      P.select('Schedule', Object.values(SCHED_LABEL), 'habit.schedule'),
      P.num('Per week', 'habit.per_week'),
      P.num('Target', 'habit.target'),
      P.text('Unit', 'habit.unit'),
      P.text('Two-minute version', 'habit.two_min'),
      P.text('Cue', 'habit.cue'),
      P.select('Time of day', Object.values(TOD_LABEL), 'habit.time'),
      P.select('Area', ['Health', 'Mind', 'Learning', 'Home', 'Money', 'Work']),
      P.check('Active', 'habit.active'),
      P.date('Started', 'habit.started'),
      P.num('Current streak', 'habit.streak'),
      P.num('Best streak', 'habit.best'),
      P.num('30-day rate', 'habit.rate30', 'percent'),
    ],
    firstView: { name: 'Active habits', layout: 'table' },
  });
  setFilter(ctx, habits, 'Active habits', { prop: habits.props.Active.id, op: 'checked' });
  env.view(habits, 'By time of day', 'board', { groupBy: { prop: habits.props['Time of day'].id } });

  await env.step('Creating the Habit log');
  const log = env.database('log', {
    title: 'Habit log',
    icon: lucide('notebook'),
    props: [
      P.title('Entry'),
      P.date('Date', 'log.date'),
      P.rel('Habit', habits.id, 'log.habit', 'one'),
      P.num('Value', 'log.value'),
      P.select('Status', [{ name: 'Done', color: 'green' }, { name: 'Partial', color: 'yellow' }, { name: 'Skipped', color: 'gray' }, { name: 'Missed', color: 'red' }, { name: 'Frozen', color: 'blue' }], 'log.status'),
      P.text('Note', 'log.note'),
      P.rating('Mood', 'log.mood'),
    ],
    firstView: { name: 'Recent', layout: 'table' },
  });
  setSort(ctx, log, 'Recent', [F.sort(log, 'Date', 'desc')]);
  env.view(log, 'Calendar', 'calendar', { calendar: { dateProp: log.props.Date.id, showWeekends: true } });

  const habitIds: { id: Id; item: PickItem & { icon: string } }[] = [];
  // The demo seed's habits have months of history (a lived-in preview, see {@link demoHistory}); a setup's habits start
  // today, with or without sample data, as on desktop (sample habits sit next to them, see {@link sampleHabits}).
  const demo = isDemo(env);
  const started = env.today;
  items.forEach((it, i) => {
    const id = env.row(
      habits,
      {
        Name: c.text(it.name ?? 'Habit'),
        Type: sel(TYPE_LABEL[it.type ?? 'yes_no'] ?? 'Yes/no'),
        Schedule: sel(SCHED_LABEL[it.schedule ?? 'daily'] ?? 'Daily'),
        'Per week': c.num(it.schedule === 'x_per_week' ? (it.perWeek ?? 3) : null),
        Target: c.num(it.target ?? null),
        Unit: c.text(it.unit),
        'Two-minute version': c.text(it.twoMinute),
        Cue: c.text(it.cue),
        'Time of day': sel(TOD_LABEL[it.timeOfDay ?? 'anytime'] ?? 'Anytime'),
        Area: sel(areaOf(it.name ?? '')),
        Active: c.check(true),
        Started: c.date(demo ? isoDay(env.now - (150 - i * 18) * DAY) : started),
      },
      { icon: lucide(it.icon), sample: false },
    );
    habitIds.push({ id, item: it });
  });

  if (env.on('weekly')) {
    await env.step('Writing the weekly reflection');
    env.page('weekly', {
      title: 'Weekly habit review',
      icon: lucide('scan-face'),
      blocks: md(`> [!tip] Five minutes every Sunday. Be curious, not critical.
${typeof answers.identity === 'string' && answers.identity.trim() ? `> I’m becoming someone who ${answers.identity.trim().replace(/^who\s+/i, '')}\n` : ''}
## What went well?
-
## What got in the way?
-
## One tweak for next week
- [ ] Make one habit smaller, or attach it to a stronger cue
- [ ] Decide which day you will plan to skip (and freeze it)
## Score
How would you rate the week out of 5?`),
    });
  }

  // As habits.json: a daily reminder for each habit given a reminder time, opening the Habits dashboard, and the
  // weekly reflection on Sunday at 6 PM (local time).
  // habits.json `habit_reminders`: one daily reminder per habit given a time, on the dashboard.
  if (templateReminders(env, 'habit_reminders', env.inst.rootPageId)) await env.step('Setting gentle reminders');
  ritualReminders(env, ritualsFor('habits', env.inst.keyMap, env.inst.rootPageId, env.now));

  if (demo) {
    await env.step('Adding 5 months of check-ins');
    demoHistory(env, log, habitIds);
  } else if (env.sample) {
    await env.step('Adding sample habits and check-ins');
    sampleHabits(env, habits, log, habitIds);
  }
  refreshHabitStats(ctx, env.db, env.inst, { habits, log });
  if (!ctx.seeding) {
    env.db.emitChanged(ctx, habits.id);
    env.db.emitChanged(ctx, log.id);
  }
  void lucide;
}

/** habits.json `guide`, with the line for the chosen streak rule. */
function guideText(grace: string): string {
  const rule =
    grace === 'strict'
      ? 'You chose strict streaks: any miss resets the count.'
      : grace === 'skip_days'
        ? 'You chose skip days: mark rest or sick days as frozen and they will not break the streak.'
        : 'Your streaks forgive a single miss but not two in a row.';
  return `## Make it obvious
Tie each habit to a **cue** you already have: *After I pour my coffee, I will meditate for one minute.* Put the trigger where you will see it.

## Make it easy
Every habit has a **two-minute version**: the smallest step that still counts. On a bad day, do that. Showing up matters more than intensity.

## Never miss twice
Missing once is an accident; missing twice is the start of a new habit. ${rule}

## Adjust, do not quit
If a habit stays under 40% for three weeks, make it smaller. If it stays above 90% for three weeks, raise the target. The advisor flags both.

## Fewer, better
More than five or six new habits at once tend to fail together. Add a new one when the last one feels automatic.`;
}

function setFilter(ctx: MockCtx, h: DbHandle, view: string, filter: unknown) {
  const id = h.views[view];
  if (id) ctx.db.table<{ id: Id; filter?: unknown }>('db_views').update(id, (v) => void (v.filter = filter));
}
function setSort(ctx: MockCtx, h: DbHandle, view: string, sorts: unknown[]) {
  const id = h.views[view];
  if (id) ctx.db.table<{ id: Id; sorts: unknown[] }>('db_views').update(id, (v) => void (v.sorts = sorts));
}

/**
 * The demo seed's install (src/backend/mock/seed/lifeapps.ts, browser preview only): its habits get months of history
 * so the demo looks lived-in. A setup in the wizard, with sample data or not, never does (r4 review: desktop writes your
 * habits as your answers say and puts its sample habits next to them).
 */
function isDemo(env: Env): boolean {
  return env.sample && env.ctx.seeding && env.ctx.seedKind === 'demo';
}

/**
 * Rust's sample generator (crates/emp-store/src/lifeapps/sample.rs `habits`, the same seed and random numbers), so a
 * setup with sample data makes on both what desktop makes: the sample habits "Walk 8k steps", "Read 20 min" and
 * "Floss" (started 40 days ago, as sample rows) next to your habits, except one your answers already pick by name, and
 * 40 days of sample check-ins: Walk most days but not today or yesterday, Read one day in five, Floss every day. A
 * picked habit's check-ins go to your habit of that name; your habits keep the values your answers give them (started
 * today), so "Remove sample data" leaves exactly them, as on desktop.
 */
export function sampleHabits(env: Env, habits: DbHandle, log: DbHandle, mine: { id: Id; item: PickItem & { icon: string } }[]): void {
  const picked = pickedNames(env.answers);
  const start = addDays(env.today, -40);
  const yours = (name: string) => mine.find((h) => (h.item.name ?? '').trim().toLowerCase() === name.toLowerCase())?.id;
  const habit = (name: string, values: Record<string, CellValue | SelRef | null>): Id | undefined => {
    if (picked.includes(name.toLowerCase())) return yours(name);
    return env.row(habits, { Name: c.text(name), ...values, Active: c.check(true), Started: c.date(start) }, { sample: true });
  };
  const walk = habit('Walk 8k steps', { Type: sel(TYPE_LABEL.count), Schedule: sel(SCHED_LABEL.daily), Target: c.num(8000), Unit: c.text('steps'), 'Two-minute version': c.text('Walk to the corner') });
  const read = habit('Read 20 min', { Type: sel(TYPE_LABEL.duration), Schedule: sel(SCHED_LABEL.daily), Target: c.num(20), Unit: c.text('min'), 'Two-minute version': c.text('Read one page') });
  const floss = habit('Floss', { Type: sel(TYPE_LABEL.yes_no), Schedule: sel(SCHED_LABEL.daily) });
  const rng = new SampleRng(HABITS_SAMPLE_SEED);
  const entry = (name: string, day: string, id: Id | undefined, value: number | null) =>
    env.row(log, { Entry: c.text(name), Date: c.date(day), Habit: c.rel([id]), Status: sel('Done'), Value: c.num(value) }, { sample: true });
  for (let back = 0; back < 40; back++) {
    const day = addDays(env.today, -back);
    // Rust draws for Walk only from two days back (`back != 1 && back != 0 && rng.below(10) < 8`).
    if (back !== 1 && back !== 0 && rng.below(10) < 8) entry('Walk', day, walk, 8000 + rng.below(3000));
    if (back % 5 === 2) entry('Read', day, read, 20);
    entry('Floss', day, floss, null);
  }
}

/** habits.json `sample.seed`: the seed Rust's sample generator starts from. */
const HABITS_SAMPLE_SEED = 20261201n;
const MASK64 = (1n << 64n) - 1n;

/** Rust's sample `Rng` (SplitMix64), number for number, so the preview's sample check-ins are desktop's. */
class SampleRng {
  private s: bigint;
  constructor(seed: bigint) {
    this.s = (seed ^ 0x9e3779b97f4a7c15n) & MASK64;
  }
  private next(): bigint {
    this.s = (this.s + 0x9e3779b97f4a7c15n) & MASK64;
    let z = this.s;
    z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & MASK64;
    z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & MASK64;
    return z ^ (z >> 31n);
  }
  /** Uniform integer in [0, n). */
  below(n: number): number {
    return n <= 0 ? 0 : Number(this.next() % BigInt(n));
  }
}

/** The names the answers pick, lower-cased, as Rust's `picked_habits` reads them (a name, or an item's name). */
function pickedNames(answers: Record<string, unknown>): string[] {
  const raw = Array.isArray(answers.pick) ? (answers.pick as unknown[]) : [];
  return raw
    .map((h) => (typeof h === 'string' ? h : h && typeof h === 'object' && typeof (h as { name?: unknown }).name === 'string' ? (h as { name: string }).name : ''))
    .map((n) => n.trim().toLowerCase())
    .filter((n) => !!n);
}

/** 'YYYY-MM-DD' `n` calendar days after `day`. */
function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** The demo's history: consistency profiles make its heatmaps look lived-in (strong, building, wobbly, recent). */
function demoHistory(env: Env, log: DbHandle, habits: { id: Id; item: PickItem & { icon: string } }[]) {
  const rnd = prng(42);
  const profiles = [0.9, 0.78, 0.62, 0.84, 0.55, 0.7];
  habits.forEach(({ id, item }, hi) => {
    const base = profiles[hi % profiles.length];
    const startOffset = 150 - hi * 18;
    for (let d = startOffset; d >= 0; d--) {
      if (d === 0 && hi % 2 === 1) continue; // today: half the habits still to do
      const date = new Date(env.now - d * DAY);
      const dow = date.getUTCDay();
      if (item.schedule === 'weekdays' && (dow === 0 || dow === 6)) continue;
      if (item.schedule === 'x_per_week' && ![1, 3, 5].includes(dow) && rnd() > 0.15) continue;
      // improving over time + a wobble around week 6
      const trend = Math.min(0.97, base + (startOffset - d) / 900 - (d > 40 && d < 52 ? 0.25 : 0));
      const r = rnd();
      if (d === 1 && hi === 2) continue; // a miss yesterday → "don't miss twice"
      let status: string | null = null;
      if (r < trend) status = 'Done';
      else if (r < trend + 0.06) status = 'Partial';
      else if (r < trend + 0.09) status = 'Skipped';
      if (!status) continue;
      const target = item.target ?? 1;
      const value = item.type === 'yes_no' || item.type === 'avoid' ? null : status === 'Partial' ? Math.round(target * (0.4 + rnd() * 0.4) * 10) / 10 : Math.round(target * (0.95 + rnd() * 0.35) * 10) / 10;
      env.row(log, {
        Entry: c.text(`${item.name} · ${isoDay(date.getTime())}`),
        Date: c.date(isoDay(date.getTime())),
        Habit: c.rel([id]),
        Value: c.num(value),
        Status: sel(status),
        Mood: d % 4 === 0 ? c.rating(3 + Math.round(rnd() * 2)) : null,
      });
    }
  });
}

// ───────────────────────────────────────────────────────────────────────────── stats (computed Habits columns)

export interface HabitsDbs {
  habits: { id: Id; props: Record<string, { id: Id }> };
  log: { id: Id; props: Record<string, { id: Id }> };
}

export function readHabits(ctx: MockCtx, db: DbApi, inst: InstanceRecord): { defs: HabitDef[]; entries: HabitLogEntry[]; rows: RowDTO[] } | null {
  const hid = inst.keyMap.habits;
  const lid = inst.keyMap.log;
  if (!hid || !lid) return null;
  let hs, ls;
  try {
    hs = db.schema(ctx, hid);
    ls = db.schema(ctx, lid);
  } catch {
    return null;
  }
  const hp = Object.fromEntries(hs.properties.map((p) => [p.role ?? p.name, p]));
  const lp = Object.fromEntries(ls.properties.map((p) => [p.role ?? p.name, p]));
  const rows = db.rows(ctx, hid);
  const defs: HabitDef[] = rows.map((r) => ({
    id: r.id,
    name: cellText(r, hp['habit.name']),
    schedule: ((): HabitDef['schedule'] => {
      const s = cellOpt(r, hp['habit.schedule']);
      return s === 'X per week' ? 'x_per_week' : s === 'Weekdays' ? 'weekdays' : s === 'Every N days' ? 'every_n_days' : 'daily';
    })(),
    perWeek: cellNum(r, hp['habit.per_week']) ?? 3,
    active: cellBool(r, hp['habit.active']),
    started: cellDate(r, hp['habit.started'])?.start ?? isoDay(r.createdAt),
  }));
  const entries: HabitLogEntry[] = [];
  for (const r of db.rows(ctx, lid)) {
    const d = cellDate(r, lp['log.date'])?.start;
    const habit = cellRel(r, lp['log.habit'])[0];
    if (!d || !habit) continue;
    const st = (cellOpt(r, lp['log.status']) ?? 'Done').toLowerCase() as HabitLogEntry['status'];
    entries.push({ habitId: habit, date: d.slice(0, 10), status: st, value: cellNum(r, lp['log.value']) });
  }
  return { defs, entries, rows };
}

export function refreshHabitStats(ctx: MockCtx, db: DbApi, inst: InstanceRecord, _h?: unknown): void {
  const data = readHabits(ctx, db, inst);
  if (!data) return;
  const grace = (String(inst.answers.grace ?? 'never_miss_twice') as 'strict' | 'never_miss_twice' | 'skip_days');
  const today = isoDay(ctx.clock.now());
  const hs = db.schema(ctx, inst.keyMap.habits);
  const byRole = Object.fromEntries(hs.properties.map((p) => [p.role ?? p.name, p]));
  const updates: { id: Id; values: Record<Id, { t: 'number'; v: number }> }[] = [];
  for (const def of data.defs) {
    const row = data.rows.find((r) => r.id === def.id);
    if (!row) continue;
    // The cells as Rust's streak columns read them (metrics::habit_column_at): the same numbers as the desktop app.
    const s = habitColumns(
      { schedule: def.schedule, perWeek: cellNum(row, byRole['habit.per_week']), everyN: cellNum(row, byRole['habit.every_n']), started: cellDate(row, byRole['habit.started'])?.start?.slice(0, 10) ?? null },
      data.entries.filter((e) => e.habitId === def.id),
      today,
      grace,
    );
    const want = { streak: s.current, best: s.best, rate: Math.round(s.rate30 * 1000) / 1000 };
    const have = { streak: cellNum(row, byRole['habit.streak']), best: cellNum(row, byRole['habit.best']), rate: cellNum(row, byRole['habit.rate30']) };
    if (have.streak === want.streak && have.best === want.best && have.rate === want.rate) continue;
    updates.push({ id: def.id, values: { [byRole['habit.streak'].id]: { t: 'number', v: want.streak }, [byRole['habit.best'].id]: { t: 'number', v: want.best }, [byRole['habit.rate30'].id]: { t: 'number', v: want.rate } } });
  }
  if (!updates.length) return;
  // Upkeep is not your edit: a sample habit stays sample data, as Rust writes the streak columns without touching a
  // row's sample flag (an edit of yours through the table makes it yours; this write is the app's).
  const table = ctx.db.table<RowRecord>('db_rows');
  const sample = updates.map((u) => u.id).filter((id) => !!table.get(id)?.sample);
  db.updateRows(ctx, updates);
  for (const id of sample) table.update(id, (x) => void (x.sample = true));
}
