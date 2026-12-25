/**
 * Mock-only twins of the Rust read models (crates/emp-store/src/lifeapps/views.rs): `lifeos_today`, `lifeos_lists`
 * and `habits_view`. Same shapes, same rules (Home's to-do order, list progress, habit heat codes); streaks and 30-day
 * rates come from engine/habitMath `habitColumns`, the twin of Rust's `metrics::habit_column_at` (it also writes the
 * mock's habit streak columns).
 */
import type { HabitLogStatus, HabitScheduleKey, HabitsView, HabitTimeKey, HabitTypeKey, HabitView, Id, LifeOsList, LifeOsToday, LifeOsTodo, Property, RowDTO } from '@/backend/types';
import type { MockCtx } from '@/backend/mock/ctx';
import type { DbApi } from '@/backend/mock/commands/db';
import { dayOf, keyOf, read } from '../cells';
import { addDays, habitColumns, isExpected, type HabitColumnsInput, type HabitDef } from '../engine/habitMath';
import type { InstanceRecord } from './env';

const TASK_KEYS = ['inbox', 'next', 'scheduled', 'waiting', 'someday', 'done'] as const;
const TYPES: HabitTypeKey[] = ['yes_no', 'count', 'duration', 'quantity', 'avoid'];
const SCHEDULES: HabitScheduleKey[] = ['daily', 'x_per_week', 'weekdays', 'every_n_days'];
const TIMES: HabitTimeKey[] = ['morning', 'afternoon', 'evening', 'anytime'];
const LOG: HabitLogStatus[] = ['done', 'partial', 'skipped', 'missed', 'frozen'];
const MAX_TODOS = 20;

interface Tbl {
  id: Id;
  rows: RowDTO[];
  p: (role: string) => Property | undefined;
}

/** The instance database carrying `role` (mock keys differ from Rust's; roles are the same). */
function byRole(ctx: MockCtx, db: DbApi, inst: InstanceRecord, role: string): Tbl | null {
  for (const id of Object.values(inst.keyMap)) {
    let s;
    try {
      s = db.schema(ctx, id);
    } catch {
      continue;
    }
    const roles = new Map<string, Property>();
    for (const p of s.properties) if (p.role) roles.set(p.role, p);
    for (const [r, pid] of Object.entries(s.database.roles ?? {})) {
      const p = s.properties.find((x) => x.id === pid);
      if (p && !roles.has(r)) roles.set(r, p);
    }
    if (roles.has(role)) return { id, rows: db.rows(ctx, id), p: (r) => roles.get(r) };
  }
  return null;
}

const day10 = (s: string | undefined | null) => (s ? s.slice(0, 10) : undefined);
/** Monday of the week of `d` ('YYYY-MM-DD'). */
const mondayOf = (d: string) => addDays(d, -((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7));
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);

export function lifeosToday(ctx: MockCtx, db: DbApi, inst: InstanceRecord, today: string): LifeOsToday {
  const out: LifeOsToday = { tasksDatabaseId: null, open: 0, dueToday: 0, overdue: 0, inbox: 0, byStatus: {}, todos: [], todosTotal: 0, doneByArea: [], dailyNoteId: null };
  const t = byRole(ctx, db, inst, 'task.status');
  if (!t) return out;
  out.tasksDatabaseId = t.id;
  const lists = byRole(ctx, db, inst, 'project.name');
  const areas = byRole(ctx, db, inst, 'area.name');
  const listName = new Map((lists?.rows ?? []).map((r) => [r.id, read.text(r, lists?.p('project.name'))] as const));
  const areaName = new Map((areas?.rows ?? []).map((r) => [r.id, read.text(r, areas?.p('area.name'))] as const));
  const weekFrom = addDays(today, -6);
  const byArea = new Map<string, number>();
  const picked: { rank: number; at: number; due: string; todo: LifeOsTodo }[] = [];
  for (const r of t.rows) {
    const st = keyOf(read.opt(r, t.p('task.status')), TASK_KEYS);
    out.byStatus[st ?? 'none'] = (out.byStatus[st ?? 'none'] ?? 0) + 1;
    if (st === 'done') {
      const c = dayOf(read.date(r, t.p('task.completed')));
      if (c && c >= weekFrom) {
        const a = areaName.get(read.rel(r, t.p('task.area'))[0] ?? '') || 'No area';
        byArea.set(a, (byArea.get(a) ?? 0) + 1);
      }
      continue;
    }
    out.open += 1;
    const due = read.date(r, t.p('task.due'));
    // Timed values count on their day in the Settings time zone, as in Rust.
    const dueDay = dayOf(due);
    const sched = read.date(r, t.p('task.scheduled'));
    const schedDay = dayOf(sched);
    // Planned for today, or for a day that passed without the task being done (Rust `for_today`).
    const planned = !!schedDay && schedDay <= today;
    const late = !!dueDay && dueDay < today;
    if (late) out.overdue += 1;
    else if (dueDay === today || planned) out.dueToday += 1;
    if (st === 'inbox') out.inbox += 1;
    const top3 = read.bool(r, t.p('task.top3'));
    const schedToday = schedDay === today;
    if (!(top3 || (!!dueDay && dueDay <= today) || planned)) continue;
    const at = sched?.time && schedToday ? sched.start : due?.time ? due.start : null;
    const rec = r.values[t.p('task.recurrence')?.id ?? ''];
    picked.push({
      rank: top3 ? 0 : late ? 1 : 2,
      at: at ? Date.parse(at) || Number.MAX_SAFE_INTEGER : Number.MAX_SAFE_INTEGER,
      due: dueDay ?? '9999',
      todo: {
        id: r.id,
        title: read.text(r, t.p('task.title')),
        status: st,
        due: dueDay ?? null,
        at,
        late,
        daysLate: late && dueDay ? daysBetween(dueDay, today) : 0,
        top3,
        listName: listName.get(read.rel(r, t.p('task.project'))[0] ?? '') || null,
        repeats: !!rec && !(rec.t === 'recurrence' && !rec.v),
      },
    });
  }
  picked.sort((a, b) => a.rank - b.rank || a.at - b.at || a.due.localeCompare(b.due));
  out.todosTotal = picked.length;
  out.todos = picked.slice(0, MAX_TODOS).map((x) => x.todo);
  out.doneByArea = [...byArea.entries()].map(([area, done]) => ({ area, done })).sort((a, b) => b.done - a.done || a.area.localeCompare(b.area));
  const daily = byRole(ctx, db, inst, 'daily.date');
  out.dailyNoteId = daily?.rows.find((r) => dayOf(read.date(r, daily.p('daily.date'))) === today)?.id ?? null;
  return out;
}

export function lifeosLists(ctx: MockCtx, db: DbApi, inst: InstanceRecord): LifeOsList[] {
  const p = byRole(ctx, db, inst, 'project.name');
  if (!p) return [];
  const t = byRole(ctx, db, inst, 'task.status');
  const areas = byRole(ctx, db, inst, 'area.name');
  const areaName = new Map((areas?.rows ?? []).map((r) => [r.id, read.text(r, areas?.p('area.name'))] as const));
  const per = new Map<Id, { done: number; total: number; next: { id: Id; title: string } | null }>();
  for (const r of t?.rows ?? []) {
    const st = keyOf(read.opt(r, t?.p('task.status')), TASK_KEYS);
    for (const l of read.rel(r, t?.p('task.project'))) {
      const e = per.get(l) ?? { done: 0, total: 0, next: null };
      e.total += 1;
      if (st === 'done') e.done += 1;
      else if (!e.next && (st === 'next' || st === 'scheduled')) e.next = { id: r.id, title: read.text(r, t?.p('task.title')) };
      per.set(l, e);
    }
  }
  return p.rows.map((r) => {
    const e = per.get(r.id) ?? { done: 0, total: 0, next: null };
    const st = read.opt(r, p.p('project.status'));
    return {
      id: r.id,
      name: read.text(r, p.p('project.name')),
      ...(r.icon ? { icon: r.icon } : {}),
      status: st ? { id: st.id, name: st.name, color: st.color ?? 'gray' } : null,
      outcome: read.text(r, p.p('project.outcome')),
      deadline: dayOf(read.date(r, p.p('project.deadline'))) ?? null,
      areaName: areaName.get(read.rel(r, p.p('project.area'))[0] ?? '') || null,
      done: e.done,
      total: e.total,
      next: e.next,
    };
  });
}

const RANK: Record<HabitLogStatus, number> = { done: 5, partial: 4, frozen: 3, skipped: 2, missed: 1 };

export function habitsView(ctx: MockCtx, db: DbApi, inst: InstanceRecord, today: string, heatDays: number): HabitsView {
  const out: HabitsView = { habitsDatabaseId: null, logDatabaseId: null, due: 0, done: 0, week: null, grace: 'never_miss_twice', monthCheckins: 0, weekly: [], habits: [] };
  const h = byRole(ctx, db, inst, 'habit.name');
  if (!h) return out;
  const log = byRole(ctx, db, inst, 'log.date');
  out.habitsDatabaseId = h.id;
  out.logDatabaseId = log?.id ?? null;
  const grace: HabitsView['grace'] = inst.answers.grace === 'strict' || inst.answers.grace === 'skip_days' ? inst.answers.grace : 'never_miss_twice';
  out.grace = grace;
  // habit → day → best check-in
  type Day = { status: HabitLogStatus; rowId: Id; value: number | null };
  const days = new Map<Id, Map<string, Day>>();
  const month = today.slice(0, 7);
  const logOf = new Map<Id, { date: string; status: string }[]>();
  for (const r of log?.rows ?? []) {
    const d = day10(read.date(r, log?.p('log.date'))?.start);
    if (!d) continue;
    const st = (keyOf(read.opt(r, log?.p('log.status')), LOG) ?? 'done') as HabitLogStatus;
    for (const hid of read.rel(r, log?.p('log.habit'))) {
      const all = logOf.get(hid) ?? [];
      all.push({ date: d, status: st });
      logOf.set(hid, all);
    }
    if ((st === 'done' || st === 'partial') && d.startsWith(month)) out.monthCheckins += 1;
    for (const hid of read.rel(r, log?.p('log.habit'))) {
      const m = days.get(hid) ?? new Map<string, Day>();
      const prev = m.get(d);
      if (!prev || RANK[st] > RANK[prev.status]) m.set(d, { status: st, rowId: r.id, value: read.num(r, log?.p('log.value')) });
      days.set(hid, m);
    }
  }
  const defs = h.rows
    .filter((r) => read.bool(r, h.p('habit.active')))
    .map((r) => {
      const schedule = (keyOf(read.opt(r, h.p('habit.schedule')), SCHEDULES) ?? 'daily') as HabitScheduleKey;
      const everyN = read.num(r, h.p('habit.every_n'));
      // Its start date, moved back to its first check-in when the log goes back further (as Rust's habit_started);
      // "every N days" keeps its anchor (Rust: the Started date, else today).
      const startedCell = day10(read.date(r, h.p('habit.started'))?.start) ?? null;
      const set = startedCell ?? new Date(r.createdAt).toISOString().slice(0, 10);
      const first = [...(days.get(r.id)?.keys() ?? [])].reduce((a, d) => (d < a ? d : a), set);
      const perWeekCell = read.num(r, h.p('habit.per_week'));
      const def: HabitDef = {
        id: r.id,
        name: read.text(r, h.p('habit.name')),
        schedule,
        ...(everyN ? { everyN } : {}),
        perWeek: Math.trunc(Math.min(7, Math.max(1, perWeekCell ?? 3))),
        active: true,
        started: schedule === 'every_n_days' ? startedCell ?? today : first,
      };
      // What Rust's streak columns read (metrics::habit_column_at): the cells as stored.
      const cols: HabitColumnsInput = { schedule, perWeek: perWeekCell, everyN, started: startedCell };
      return { r, def, cols };
    });
  const got = (id: Id, d: string) => {
    const e = days.get(id)?.get(d);
    return !e ? 0 : e.status === 'done' ? 1 : e.status === 'partial' ? 0.5 : 0;
  };
  const rests = (id: Id, d: string) => {
    const st = days.get(id)?.get(d)?.status;
    return st === 'skipped' || st === 'frozen';
  };
  const monday = mondayOf(today);
  const weekDone = (id: Id) => {
    let n = 0;
    for (let d = monday; d <= today; d = addDays(d, 1)) if (got(id, d) > 0) n += 1;
    return n;
  };
  const dueToday = (def: HabitDef) => isExpected(def, today) && !rests(def.id, today) && (def.schedule !== 'x_per_week' || got(def.id, today) > 0 || weekDone(def.id) < def.perWeek);
  for (const { def } of defs) {
    if (!dueToday(def)) continue;
    out.due += 1;
    if (got(def.id, today) >= 1) out.done += 1;
  }
  // [done, expected] of one habit in the week that starts on `mon`, up to today. What can still be done (the rest of
  // today, a weekly target with days left) is not expected yet, so it is never counted as missed (views.rs `week_of`).
  const weekOf = (def: HabitDef, mon: string): [number, number] => {
    const from = mon > def.started ? mon : def.started;
    const sunday = addDays(mon, 6);
    const to = sunday < today ? sunday : today;
    let sum = 0;
    if (from > to) return [0, 0];
    if (def.schedule === 'x_per_week') {
      const target = Math.min(def.perWeek, daysBetween(from, sunday) + 1);
      for (let d = from; d <= to; d = addDays(d, 1)) sum += got(def.id, d);
      sum = Math.min(sum, target);
      const next = got(def.id, today) > 0 || rests(def.id, today) ? addDays(today, 1) : today;
      const left = Math.max(0, daysBetween(next, sunday) + 1);
      return [sum, sum + Math.max(0, target - sum - left)];
    }
    let exp = 0;
    for (let d = from; d <= to; d = addDays(d, 1)) {
      if (!isExpected(def, d)) continue;
      const c = got(def.id, d);
      sum += c;
      exp += d === today ? c : grace === 'skip_days' && rests(def.id, d) ? 0 : 1;
    }
    return [sum, exp];
  };
  const share = (mon: string): number | null => {
    let sum = 0;
    let exp = 0;
    for (const { def } of defs) {
      const [g, e] = weekOf(def, mon);
      sum += g;
      exp += e;
    }
    return exp > 0 ? sum / exp : null;
  };
  out.week = share(monday);
  if (heatDays > 0)
    for (let w = 11; w >= 0; w--) {
      const mon = addDays(monday, -w * 7);
      const p = share(mon);
      if (p !== null) out.weekly.push({ week: mon, pct: Math.round(p * 1000) / 10 });
    }
  for (const { r, def, cols } of defs) {
    const m = days.get(def.id) ?? new Map<string, Day>();
    // Every check-in of the habit (not only the best one of each day): the rate's start date reads them all.
    const s = habitColumns(cols, logOf.get(def.id) ?? [], today, grace);
    // Weekly targets: an unchecked day is a miss only in a finished week that fell short of the target.
    const weekly = def.schedule === 'x_per_week';
    const perWeek = new Map<string, number>();
    if (weekly) for (const [d, e] of m) if (e.status === 'done' || e.status === 'partial') perWeek.set(mondayOf(d), (perWeek.get(mondayOf(d)) ?? 0) + 1);
    const heat: number[] = [];
    for (let i = heatDays - 1; i >= 0; i--) {
      const d = addDays(today, -i);
      const e = m.get(d);
      if (e) heat.push(RANK[e.status]);
      else if (d < def.started) heat.push(6); // before the habit started (Rust: its own state, not "not scheduled")
      else if (!isExpected(def, d)) heat.push(0);
      else if (weekly) heat.push(addDays(mondayOf(d), 6) < today && (perWeek.get(mondayOf(d)) ?? 0) < def.perWeek ? 1 : 0);
      else heat.push(1);
    }
    const t = m.get(today);
    const view: HabitView = {
      id: r.id,
      name: def.name,
      ...(r.icon ? { icon: r.icon } : {}),
      type: (keyOf(read.opt(r, h.p('habit.type')), TYPES) ?? 'yes_no') as HabitTypeKey,
      schedule: def.schedule,
      perWeek: def.perWeek,
      everyN: def.everyN ?? null,
      time: (keyOf(read.opt(r, h.p('habit.time')), TIMES) ?? 'anytime') as HabitTimeKey,
      target: read.num(r, h.p('habit.target')),
      unit: read.text(r, h.p('habit.unit')),
      cue: read.text(r, h.p('habit.cue')),
      due: dueToday(def),
      weekDone: weekDone(def.id),
      today: t ? { rowId: t.rowId, status: t.status, value: t.value } : null,
      streak: s.current,
      best: s.best,
      rate30: Math.round(s.rate30 * 1000) / 1000,
      heat,
    };
    out.habits.push(view);
  }
  return out;
}
