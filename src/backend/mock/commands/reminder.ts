/**
 * Reminders (§11.3 "Reminders and jobs"): reminder_list / upsert / delete / snooze. A scheduler tick (every 15 s of
 * wall time) fires due reminders as `reminder:due` events, the way the Rust scheduler raises in-app toasts.
 * Life apps create reminders through `createReminder` (rituals, bills, habits, deadlines).
 *
 * 1.0, like Rust (`repo/reminders.rs`): an *anchored* reminder (`anchor`: the start of its row's date) moves with that
 * date and its text names the row's current title and date; reminders of pages or rows in Trash neither list nor fire,
 * and those of deleted targets go; `event` targets take a calendar event id; an upsert of a removed id re-creates it.
 * A reminder with a `repeat` rule goes on to its next time when it fires, one on a habit only fires while the habit is
 * open that day, one on a finished task is silent, and the next occurrence of a repeating task gets its own. An anchored
 * one on a repeating event rings before every time: it is armed for the next one that was not taken out (`seriesNext`).
 */
import { BackendError } from '../../errors';
import type { CellValue, DateValue, Id, Property, Reminder, ReminderRepeat, ReminderTargetKind } from '../../types';
import type { MockCtx, MockHandlers } from '../ctx';
import { vaultSettings } from '../lib/settings';
import type { DbApi } from './db';
import { SKIPPED } from '@/features/calendar/engine/props';
import { readSkipped, splitUntil } from '@/features/calendar/series';
import { nextOccurrence } from '@/features/lifeapps/engine/recurrence';
import { instancesTable } from '@/features/lifeapps/mock/env';
import { habitsView } from '@/features/lifeapps/mock/views';

export interface ReminderRecord extends Reminder {
  blockId?: string;
  /** Life-app instance that generated it (uninstall removes it). */
  instanceId?: Id;
  /** Recurring rule (life-app rituals); the scheduler re-arms the next occurrence after firing. */
  everyMs?: number;
  /** The life-app template that set it (Rust `source`): a tune-up whose answers drop the template removes it. */
  templateKey?: string;
  /** Its item in the template's list (a bill, a habit), as Rust keys it `<template>:<index>`: a tune-up finds it by it. */
  itemIndex?: number;
  /** Anchored: the row's date property it follows and the start it was last moved with. */
  anchorProp?: Id;
  anchorAt?: string;
  /** A repeating event: when it rings for `anchorAt`. A snooze moves `fireAt` only (Rust `Anchor.each`). */
  anchorEach?: number;
  createdAt: number;
}

/** The first time of a rule after `after` (its clock time stays what it is), or null when it has ended. */
export function nextTime(r: ReminderRepeat, after: number): number | null {
  const clock = r.dtstart.slice(10);
  let day: string | null = r.dtstart.slice(0, 10);
  for (let i = 0; day && i < 5_000; i++) {
    const at = new Date(`${day}${clock}`).getTime();
    if (at > after) return at;
    day = nextOccurrence(r.rrule, day);
  }
  return null;
}

export const reminders = (ctx: MockCtx) => ctx.db.table<ReminderRecord>('reminders');

const MAX_TEXT = 1024;

export function createReminder(
  ctx: MockCtx,
  input: { fireAt: number; targetKind: ReminderTargetKind; targetId: Id; text: string; blockId?: string; instanceId?: Id; everyMs?: number; templateKey?: string; itemIndex?: number },
): ReminderRecord {
  const rec: ReminderRecord = {
    id: ctx.id(),
    fireAt: input.fireAt,
    targetKind: input.targetKind,
    targetId: input.targetId,
    text: input.text.slice(0, MAX_TEXT),
    fired: false,
    createdAt: ctx.clock.now(),
  };
  if (input.blockId) rec.blockId = input.blockId;
  if (input.instanceId) rec.instanceId = input.instanceId;
  if (input.everyMs) rec.everyMs = input.everyMs;
  if (input.templateKey) rec.templateKey = input.templateKey;
  if (input.itemIndex !== undefined) rec.itemIndex = input.itemIndex;
  reminders(ctx).insert(rec);
  return rec;
}

interface RowLike {
  id: Id;
  databaseId: Id;
  values: Record<Id, CellValue>;
  deletedAt?: number;
}
const rowsT = (ctx: MockCtx) => ctx.db.table<RowLike>('db_rows');
const dbsT = (ctx: MockCtx) => ctx.db.table<{ id: Id; primaryPropId: Id; roles?: Record<string, Id>; appInstanceId?: Id }>('db_databases');
const propsT = (ctx: MockCtx) => ctx.db.table<Property & { databaseId: Id }>('db_properties');
const roleProp = (ctx: MockCtx, dbId: Id, role: string) => {
  const id = dbsT(ctx).get(dbId)?.roles?.[role];
  return (id ? propsT(ctx).get(id) : undefined) ?? propsT(ctx).find((p) => p.databaseId === dbId && p.role === role);
};

/** Whether a row is a task that is done. */
function isDone(ctx: MockCtx, row: RowLike): boolean {
  if (!dbsT(ctx).get(row.databaseId)?.appInstanceId) return false;
  const status = roleProp(ctx, row.databaseId, 'task.status');
  const v = status ? row.values[status.id] : undefined;
  if (!status || !v || (v.t !== 'status' && v.t !== 'select') || !v.v) return false;
  const o = ((status.config.options as { id: Id; name: string; group?: string }[] | undefined) ?? []).find((x) => x.id === v.v);
  return !!o && (o.id === 'done' || o.group === 'complete');
}

const dayIso = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** As Rust `habit_wants`: a habit's reminder has a point only on its own day, while the habit is due and not done. */
function habitWants(ctx: MockCtx, r: ReminderRecord): boolean {
  const row = r.targetKind === 'row' ? rowsT(ctx).get(r.targetId) : undefined;
  const inst = row ? instancesTable(ctx).get(dbsT(ctx).get(row.databaseId)?.appInstanceId ?? '') : undefined;
  const db = ctx.services.get<DbApi>('db.api');
  if (!row || !inst || !db || !roleProp(ctx, row.databaseId, 'habit.schedule')) return true;
  const today = dayIso(ctx.clock.now());
  if (dayIso(r.fireAt) !== today) return false;
  return habitsView(ctx, db, inst, today, 0).habits.some((h) => h.id === row.id && h.due && h.today?.status !== 'done');
}

/** As Rust `reminders_carry_over`: the next occurrence of a repeating task gets the reminders of the one just done. */
export function carryOver(ctx: MockCtx, from: Id, to: Id): void {
  const row = rowsT(ctx).get(to);
  for (const r of reminders(ctx).filter((x) => x.targetKind === 'row' && x.targetId === from && (!!x.anchorProp || !!x.repeat))) {
    const next: ReminderRecord = { ...r, id: ctx.id(), targetId: to, createdAt: ctx.clock.now() };
    if (r.anchorProp && r.anchorAt) {
      const cell = row?.values[r.anchorProp];
      const date = cell && cell.t === 'date' ? cell.v : null;
      if (!date) continue;
      next.fireAt = shiftedFireAt(r.fireAt, r.anchorAt, date.start);
      next.anchorAt = date.start;
    }
    next.fired = next.fireAt <= ctx.clock.now();
    reminders(ctx).insert(next);
  }
}

type TargetState = 'live' | 'trashed' | 'missing' | 'done';

function targetState(ctx: MockCtx, r: ReminderRecord): TargetState {
  if (r.targetKind === 'event') return 'live';
  const page = ctx.pages.get(r.targetId);
  if (page) return page.deletedAt ? 'trashed' : 'live';
  const row = rowsT(ctx).get(r.targetId);
  if (!row) return 'missing';
  if (row.deletedAt || ctx.pages.get(row.databaseId)?.deletedAt) return 'trashed';
  return isDone(ctx, row) ? 'done' : 'live';
}

const timed = (s: string) => s.length > 10;
const DAY = 86_400_000;
const localDay = (s: string): Date => {
  if (timed(s)) {
    const d = new Date(s);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
  }
  const [y, m, d] = s.slice(0, 10).split('-').map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1);
};

/** `fireAt` moved the way the start moved: exactly between two times, by whole days (same time of day) otherwise. */
export function shiftedFireAt(fireAt: number, from: string, to: string): number {
  if (timed(from) && timed(to)) {
    const a = Date.parse(from);
    const b = Date.parse(to);
    return Number.isFinite(a) && Number.isFinite(b) ? fireAt + (b - a) : fireAt;
  }
  const days = Math.round((localDay(to).getTime() - localDay(from).getTime()) / DAY);
  if (!Number.isFinite(days) || !days) return fireAt;
  const d = new Date(fireAt);
  d.setDate(d.getDate() + days);
  return d.getTime();
}

interface SeriesRow {
  rrule: string;
  skipped: string[];
}
/** How an event repeats: a row of a person's own table with a rule, and the days taken out. A task's rule is not one. */
function seriesOf(ctx: MockCtx, row: RowLike | undefined): SeriesRow | null {
  if (!row || dbsT(ctx).get(row.databaseId)?.appInstanceId) return null;
  const props = propsT(ctx).filter((p) => p.databaseId === row.databaseId);
  const rule = row.values[props.find((p) => p.type === 'recurrence')?.id ?? ''];
  if (!rule || rule.t !== 'recurrence' || !rule.v) return null;
  const days = props.find((p) => p.type === 'text' && p.name.toLowerCase() === SKIPPED.toLowerCase());
  return { rrule: rule.v.rrule, skipped: readSkipped(plain(row.values[days?.id ?? ''])) };
}

/** The first time of a repeating event whose reminder comes after `after`, as Rust `Series::next`; null when it is over. */
function seriesNext(s: SeriesRow, first: string, r: ReminderRecord, after: number): { fireAt: number; at: string } | null {
  const begins = dayIso(localDay(first).getTime());
  const rang = r.anchorEach ?? r.fireAt;
  const { rule, until } = splitUntil(s.rrule);
  let day: string | null = begins;
  for (let i = 0; day && i < 20_000 && (!until || day <= until || day === begins); i++) {
    const at = timed(first) ? new Date(`${day}T${clockOfDay(first)}`).toISOString() : day;
    const fireAt = shiftedFireAt(rang, r.anchorAt as string, at);
    if (fireAt > after && !s.skipped.includes(day)) return { fireAt, at };
    day = nextOccurrence(rule, day);
  }
  return null;
}
const clockOfDay = (iso: string) => new Date(iso).toTimeString().slice(0, 8);
const dateOf = (row: RowLike | undefined, prop: Id | undefined): DateValue | null => {
  const cell = row && prop ? row.values[prop] : undefined;
  return cell && cell.t === 'date' ? cell.v : null;
};
/** Where an anchored reminder on a repeating event goes after `after`. */
function nextOfSeries(ctx: MockCtx, r: ReminderRecord, after: number) {
  const row = r.targetKind === 'row' && r.anchorProp && r.anchorAt ? rowsT(ctx).get(r.targetId) : undefined;
  const [series, date] = [seriesOf(ctx, row), dateOf(row, r.anchorProp)];
  return series && date ? seriesNext(series, date.start, r, after) : null;
}

const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Sat, Dec 5, 10:00" in the vault's date order and clock (the words Rust uses). */
function whenText(ctx: MockCtx, d: DateValue): string {
  const vs = vaultSettings(ctx);
  const isTimed = d.time && timed(d.start);
  const at = isTimed ? new Date(d.start) : localDay(d.start);
  const y = at.getFullYear();
  const other = y !== new Date(ctx.clock.now()).getFullYear();
  const wd = WD[at.getDay()];
  const mon = MON[at.getMonth()];
  const iso = `${y}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
  const date =
    vs.dateFormat === 'dmy' ? `${wd} ${at.getDate()} ${mon}${other ? ` ${y}` : ''}` : vs.dateFormat === 'ymd' ? `${wd} ${iso}` : `${wd}, ${mon} ${at.getDate()}${other ? `, ${y}` : ''}`;
  if (!isTimed) return date;
  const h = at.getHours();
  const m = String(at.getMinutes()).padStart(2, '0');
  return vs.clock === 24 ? `${date}, ${String(h).padStart(2, '0')}:${m}` : `${date}, ${((h + 11) % 12) + 1}:${m} ${h < 12 ? 'AM' : 'PM'}`;
}

const plain = (c: CellValue | undefined): string => (c && c.t === 'text' ? c.v.map((x) => x.text).join('') : '');

/** Checks targets and follows anchors (unfired only when `follow`). Returns the reminders to show, with their text. */
function resolve(ctx: MockCtx, list: ReminderRecord[], follow: boolean): Reminder[] {
  const out: Reminder[] = [];
  for (const r of list) {
    const st = targetState(ctx, r);
    if (st === 'missing') {
      reminders(ctx).delete(r.id);
      continue;
    }
    if (st === 'trashed') continue;
    if (st === 'done') {
      // Nothing to remind of: its time passes without a word.
      const now = ctx.clock.now();
      if (follow && !r.fired && r.fireAt <= now) pass(ctx, r.id, now);
      continue;
    }
    let text = r.text;
    if (r.repeat && r.targetKind === 'row') {
      const row = rowsT(ctx).get(r.targetId);
      const db = row ? dbsT(ctx).get(row.databaseId) : undefined;
      text = ((db && row ? plain(row.values[db.primaryPropId]) : '').trim() || r.text).slice(0, MAX_TEXT);
    } else if (r.anchorProp && r.anchorAt) {
      const row = rowsT(ctx).get(r.targetId);
      const series = seriesOf(ctx, row);
      const first = dateOf(row, r.anchorProp);
      if (row && series && first) {
        // It rings for the next time there is, but one that is due or snoozed rings first.
        const now = ctx.clock.now();
        const rang = r.anchorEach ?? r.fireAt;
        if (follow && !r.fired && r.fireAt > now && r.fireAt === rang) {
          const next = seriesNext(series, first.start, r, now);
          if (!next) {
            reminders(ctx).update(r.id, (x) => void (x.fired = true));
            continue;
          }
          const to = { fireAt: next.fireAt, anchorAt: next.at, anchorEach: next.fireAt };
          reminders(ctx).update(r.id, (x) => void Object.assign(x, to));
          Object.assign(r, to);
        }
        const db = dbsT(ctx).get(row.databaseId);
        const title = (db ? plain(row.values[db.primaryPropId]) : '').trim() || r.text.trim() || 'Reminder';
        text = `${title} · ${whenText(ctx, { ...first, start: r.anchorAt })}`.slice(0, MAX_TEXT);
      } else if (row) {
        const cell = row.values[r.anchorProp];
        const date = cell && cell.t === 'date' ? cell.v : null;
        if (date && date.start !== r.anchorAt && follow && !r.fired) {
          const fireAt = shiftedFireAt(r.fireAt, r.anchorAt, date.start);
          reminders(ctx).update(r.id, (x) => {
            x.fireAt = fireAt;
            x.anchorAt = date.start;
            delete x.anchorEach;
          });
          r.fireAt = fireAt;
          r.anchorAt = date.start;
        }
        const db = dbsT(ctx).get(row.databaseId);
        const title = (db ? plain(row.values[db.primaryPropId]) : '').trim() || r.text.trim() || 'Reminder';
        text = (date ? `${title} · ${whenText(ctx, date)}` : title).slice(0, MAX_TEXT);
      }
    }
    out.push(toDto(r, text));
  }
  return out;
}

/** Its time has come (or passed without a word): on to the next one, or over. */
function pass(ctx: MockCtx, id: Id, now: number): void {
  reminders(ctx).update(id, (x) => {
    const next = x.repeat ? nextTime(x.repeat, now) : null;
    if (next !== null) x.fireAt = next;
    else x.fired = true;
  });
}

const toDto = (r: ReminderRecord, text = r.text): Reminder => ({
  id: r.id,
  fireAt: r.fireAt,
  targetKind: r.targetKind,
  targetId: r.targetId,
  text,
  fired: r.fired,
  ...(r.blockId ? { blockId: r.blockId } : {}),
  ...(r.everyMs || r.repeat ? { recurring: true } : {}),
  ...(r.repeat ? { repeat: r.repeat } : {}),
  ...(r.anchorAt ? { anchor: r.anchorAt } : {}),
});

/** As Rust (`rearm_moved`): fired anchored reminders of the last 30 days whose row's date moved since follow it, and
 *  are armed again when their new time is still ahead (an event dragged into the future reminds again). */
const REARM_LOOKBACK = 30 * DAY;
function rearmMoved(ctx: MockCtx): void {
  const now = ctx.clock.now();
  for (const r of reminders(ctx).filter((x) => x.fired && x.targetKind === 'row' && !!x.anchorProp && !!x.anchorAt && x.fireAt >= now - REARM_LOOKBACK)) {
    if (targetState(ctx, r) !== 'live') continue;
    if (seriesOf(ctx, rowsT(ctx).get(r.targetId))) {
      // It was over; it has times ahead again (its end was moved, or it began to repeat).
      const next = nextOfSeries(ctx, r, now);
      if (next) reminders(ctx).update(r.id, (x) => void Object.assign(x, { fireAt: next.fireAt, anchorAt: next.at, anchorEach: next.fireAt, fired: false }));
      continue;
    }
    const cell = rowsT(ctx).get(r.targetId)?.values[r.anchorProp as Id];
    const date = cell && cell.t === 'date' ? cell.v : null;
    if (!date || date.start === r.anchorAt) continue;
    const fireAt = shiftedFireAt(r.anchorEach ?? r.fireAt, r.anchorAt as string, date.start);
    reminders(ctx).update(r.id, (x) => {
      x.fireAt = fireAt;
      x.anchorAt = date.start;
      delete x.anchorEach;
      if (fireAt > now) x.fired = false;
    });
  }
}

const unfired = (ctx: MockCtx) => {
  rearmMoved(ctx);
  return resolve(ctx, reminders(ctx).filter((r) => !r.fired), true);
};

/** Fires the reminders due by now and re-arms the repeating ones (the preview's scheduler; tests call it directly). */
export function tick(ctx: MockCtx): void {
  if (!ctx.vault.isUnlocked()) return;
  const now = ctx.clock.now();
  const due = new Set(unfired(ctx).filter((r) => r.fireAt <= now).map((r) => r.id));
  const texts = new Map(unfired(ctx).map((r) => [r.id, r.text]));
  for (const r of reminders(ctx).all()) {
    if (!due.has(r.id)) continue;
    // Missed by more than a day (e.g. the app was closed): mark fired silently, like the Rust catch-up pass.
    const stale = now - r.fireAt > 86_400_000;
    if (r.repeat) {
      const wanted = habitWants(ctx, r);
      pass(ctx, r.id, now);
      if (wanted && !stale) ctx.emit('reminder:due', { id: r.id, text: texts.get(r.id) ?? r.text });
      continue;
    }
    const again = nextOfSeries(ctx, r, now);
    reminders(ctx).update(r.id, (x) => {
      if (again) Object.assign(x, { fireAt: again.fireAt, anchorAt: again.at, anchorEach: again.fireAt });
      else if (x.everyMs) {
        let next = x.fireAt;
        while (next <= now) next += x.everyMs;
        x.fireAt = next;
      } else x.fired = true;
    });
    if (!stale) ctx.emit('reminder:due', { id: r.id, text: texts.get(r.id) ?? r.text });
  }
}

export function setup(ctx: MockCtx): void {
  ctx.every(15_000, () => tick(ctx));
}

export const handlers: MockHandlers = {
  reminder_list: (req, ctx) => {
    if (!Number.isFinite(req.from) || !Number.isFinite(req.to) || req.to < req.from) throw new BackendError('INVALID', 'Choose a valid time range');
    // As Rust `reminder_list_in`: one workspace's pages and rows, plus calendar events (shared).
    const here = (r: Reminder) => {
      if (!req.workspaceId || r.targetKind === 'event') return true;
      const page = ctx.pages.get(r.targetId) ?? ctx.pages.get(rowsT(ctx).get(r.targetId)?.databaseId ?? '');
      return page?.workspaceId === req.workspaceId;
    };
    const inRange = (r: Reminder) => r.fireAt >= req.from && r.fireAt <= req.to && here(r);
    return [...unfired(ctx).filter(inRange), ...resolve(ctx, reminders(ctx).filter((r) => r.fired && inRange(r)), false)]
      .sort((a, b) => a.fireAt - b.fireAt || a.id.localeCompare(b.id))
      .slice(0, 1000);
  },
  reminder_upsert: (req, ctx) => {
    if (!Number.isFinite(req.fireAt)) throw new BackendError('INVALID', 'Pick a time', { field: 'fireAt' });
    const text = (req.text ?? '').trim();
    if (!text) throw new BackendError('INVALID', 'Add a note for the reminder', { field: 'text' });
    if (text.length > MAX_TEXT) throw new BackendError('INVALID', 'That note is too long', { field: 'text' });
    if (req.repeat && (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(req.repeat.dtstart) || !/FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)/i.test(req.repeat.rrule) || nextTime(req.repeat, req.fireAt - 1) === null))
      throw new BackendError('INVALID', 'That repeat can’t be read', { field: 'repeat' });
    const repeat = req.repeat ? { rrule: req.repeat.rrule, dtstart: req.repeat.dtstart } : undefined;
    if (req.targetKind === 'event' ? !req.targetId || req.targetId.length > 512 : !req.targetId) throw new BackendError('INVALID', 'Invalid target', { field: 'targetId' });
    // The row's date property it follows: the one starting at the anchor (or the only dated one).
    let anchorProp: Id | undefined;
    let anchorAt: string | undefined;
    let anchorEach: number | undefined;
    if (req.anchor && req.targetKind === 'row' && !repeat) {
      const row = rowsT(ctx).get(req.targetId);
      const dated = Object.entries(row?.values ?? {}).flatMap(([k, c]) => (c.t === 'date' && c.v ? [[k, c.v] as const] : []));
      const same = (a: string, b: string) => a === b || (timed(a) && timed(b) && Date.parse(a) === Date.parse(b)) || (!timed(a) && !timed(b) && a.slice(0, 10) === b.slice(0, 10));
      const hit = dated.find(([, v]) => same(v.start, req.anchor as string)) ?? (dated.length === 1 ? dated[0] : undefined);
      // A repeating event: the time it was set on, which may be a later one.
      const series = !!seriesOf(ctx, row);
      if (hit) [anchorProp, anchorAt, anchorEach] = [hit[0], series ? req.anchor : hit[1].start, series ? req.fireAt : undefined];
    }
    if (req.id && reminders(ctx).get(req.id)) {
      reminders(ctx).update(req.id, (r) => {
        r.fireAt = req.fireAt;
        r.targetKind = req.targetKind;
        r.targetId = req.targetId;
        r.text = text;
        r.fired = false;
        r.anchorProp = anchorProp;
        r.anchorAt = anchorAt;
        r.anchorEach = anchorEach;
        r.repeat = repeat;
        if (req.blockId) r.blockId = req.blockId;
      });
      return { id: req.id };
    }
    const rec = createReminder(ctx, { fireAt: req.fireAt, targetKind: req.targetKind, targetId: req.targetId, text, blockId: req.blockId });
    if (req.id) {
      // Undo of a removal: back under its old id.
      reminders(ctx).delete(rec.id);
      reminders(ctx).insert({ ...rec, id: req.id, ...(anchorProp ? { anchorProp, anchorAt, anchorEach } : {}), ...(repeat ? { repeat } : {}) });
      return { id: req.id };
    }
    if (anchorProp) reminders(ctx).update(rec.id, (r) => Object.assign(r, { anchorProp, anchorAt, anchorEach }));
    if (repeat) reminders(ctx).update(rec.id, (r) => void (r.repeat = repeat));
    return { id: rec.id };
  },
  reminder_delete: (req, ctx) => {
    if (!reminders(ctx).delete(req.id)) throw new BackendError('NOT_FOUND', 'Reminder not found');
  },
  reminder_snooze: (req, ctx) => {
    if (![5, 15, 60, 1440].includes(req.minutes)) throw new BackendError('INVALID', 'Snooze for 5, 15, 60 or 1,440 minutes');
    reminders(ctx).update(req.id, (r) => {
      r.fireAt = ctx.clock.now() + req.minutes * 60_000;
      r.fired = false;
    });
  },
};
