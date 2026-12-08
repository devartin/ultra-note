/**
 * Reminders (§11.3 "Reminders and jobs"): reminder_list / upsert / delete / snooze. A scheduler tick (every 15 s of
 * wall time) fires due reminders as `reminder:due` events, the way the Rust scheduler raises in-app toasts.
 * Life apps create reminders through `createReminder` (rituals, bills, habits, deadlines).
 *
 * 1.0, like Rust (`repo/reminders.rs`): an *anchored* reminder (`anchor`: the start of its row's date) moves with that
 * date and its text names the row's current title and date; reminders of pages or rows in Trash neither list nor fire,
 * and those of deleted targets go; `event` targets take a calendar event id; an upsert of a removed id re-creates it.
 */
import { BackendError } from '../../errors';
import type { CellValue, DateValue, Id, Reminder, ReminderTargetKind } from '../../types';
import type { MockCtx, MockHandlers } from '../ctx';
import { vaultSettings } from '../lib/settings';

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
  createdAt: number;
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
const dbsT = (ctx: MockCtx) => ctx.db.table<{ id: Id; primaryPropId: Id }>('db_databases');

type TargetState = 'live' | 'trashed' | 'missing';

function targetState(ctx: MockCtx, r: ReminderRecord): TargetState {
  if (r.targetKind === 'event') return 'live';
  const page = ctx.pages.get(r.targetId);
  if (page) return page.deletedAt ? 'trashed' : 'live';
  const row = rowsT(ctx).get(r.targetId);
  if (!row) return 'missing';
  return row.deletedAt || ctx.pages.get(row.databaseId)?.deletedAt ? 'trashed' : 'live';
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
    let text = r.text;
    if (r.anchorProp && r.anchorAt) {
      const row = rowsT(ctx).get(r.targetId);
      if (row) {
        const cell = row.values[r.anchorProp];
        const date = cell && cell.t === 'date' ? cell.v : null;
        if (date && date.start !== r.anchorAt && follow && !r.fired) {
          const fireAt = shiftedFireAt(r.fireAt, r.anchorAt, date.start);
          reminders(ctx).update(r.id, (x) => {
            x.fireAt = fireAt;
            x.anchorAt = date.start;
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

const toDto = (r: ReminderRecord, text = r.text): Reminder => ({
  id: r.id,
  fireAt: r.fireAt,
  targetKind: r.targetKind,
  targetId: r.targetId,
  text,
  fired: r.fired,
  ...(r.blockId ? { blockId: r.blockId } : {}),
  ...(r.everyMs ? { recurring: true } : {}),
  ...(r.anchorAt ? { anchor: r.anchorAt } : {}),
});

/** As Rust (`rearm_moved`): fired anchored reminders of the last 30 days whose row's date moved since follow it, and
 *  are armed again when their new time is still ahead (an event dragged into the future reminds again). */
const REARM_LOOKBACK = 30 * DAY;
function rearmMoved(ctx: MockCtx): void {
  const now = ctx.clock.now();
  for (const r of reminders(ctx).filter((x) => x.fired && x.targetKind === 'row' && !!x.anchorProp && !!x.anchorAt && x.fireAt >= now - REARM_LOOKBACK)) {
    if (targetState(ctx, r) !== 'live') continue;
    const cell = rowsT(ctx).get(r.targetId)?.values[r.anchorProp as Id];
    const date = cell && cell.t === 'date' ? cell.v : null;
    if (!date || date.start === r.anchorAt) continue;
    const fireAt = shiftedFireAt(r.fireAt, r.anchorAt as string, date.start);
    reminders(ctx).update(r.id, (x) => {
      x.fireAt = fireAt;
      x.anchorAt = date.start;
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
    reminders(ctx).update(r.id, (x) => {
      if (x.everyMs) {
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
    const inRange = (r: Reminder) => r.fireAt >= req.from && r.fireAt <= req.to;
    return [...unfired(ctx).filter(inRange), ...resolve(ctx, reminders(ctx).filter((r) => r.fired && inRange(r)), false)]
      .sort((a, b) => a.fireAt - b.fireAt || a.id.localeCompare(b.id))
      .slice(0, 1000);
  },
  reminder_upsert: (req, ctx) => {
    if (!Number.isFinite(req.fireAt)) throw new BackendError('INVALID', 'Pick a time', { field: 'fireAt' });
    const text = (req.text ?? '').trim();
    if (!text) throw new BackendError('INVALID', 'Add a note for the reminder', { field: 'text' });
    if (text.length > MAX_TEXT) throw new BackendError('INVALID', 'That note is too long', { field: 'text' });
    if (req.targetKind === 'event' ? !req.targetId || req.targetId.length > 512 : !req.targetId) throw new BackendError('INVALID', 'Invalid target', { field: 'targetId' });
    // The row's date property it follows: the one starting at the anchor (or the only dated one).
    let anchorProp: Id | undefined;
    let anchorAt: string | undefined;
    if (req.anchor && req.targetKind === 'row') {
      const row = rowsT(ctx).get(req.targetId);
      const dated = Object.entries(row?.values ?? {}).flatMap(([k, c]) => (c.t === 'date' && c.v ? [[k, c.v] as const] : []));
      const same = (a: string, b: string) => a === b || (timed(a) && timed(b) && Date.parse(a) === Date.parse(b)) || (!timed(a) && !timed(b) && a.slice(0, 10) === b.slice(0, 10));
      const hit = dated.find(([, v]) => same(v.start, req.anchor as string)) ?? (dated.length === 1 ? dated[0] : undefined);
      if (hit) [anchorProp, anchorAt] = [hit[0], hit[1].start];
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
        if (req.blockId) r.blockId = req.blockId;
      });
      return { id: req.id };
    }
    const rec = createReminder(ctx, { fireAt: req.fireAt, targetKind: req.targetKind, targetId: req.targetId, text, blockId: req.blockId });
    if (req.id) {
      // Undo of a removal: back under its old id.
      reminders(ctx).delete(rec.id);
      reminders(ctx).insert({ ...rec, id: req.id, ...(anchorProp ? { anchorProp, anchorAt } : {}) });
      return { id: req.id };
    }
    if (anchorProp) reminders(ctx).update(rec.id, (r) => Object.assign(r, { anchorProp, anchorAt }));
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
