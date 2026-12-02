/**
 * The reminders an app's answers make, as Rust's `build::reminders` makes them for a `reminder` template
 * (crates/emp-store/src/lifeapps/build.rs): one per item of the template's `forEach` list that passes its `when`, whose
 * first firing is still ahead. The wizard's counts line (`plan.ts`) counts these and the browser preview's installers
 * create exactly these, so "10 reminders" in the preview is what both backends make.
 *
 * Times are local wall-clock times, as Rust reads them in the Settings time zone: "09:00 three days before" is 9 AM
 * local three calendar days earlier.
 */
import { nextOccurrence } from './recurrence';
import { flattenAnswers } from './expr';

export interface PlannedReminder {
  /** Index in the template's `forEach` list (Rust keys the reminder `<template>:<index>`). */
  index: number;
  /** The list item it was made for. */
  item: Record<string, unknown>;
  text: string;
  /** First firing (ms). */
  fireAt: number;
  /** The rule it repeats on, for repeating reminders. */
  rrule?: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const listOf = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isObj) : isObj(v) && Array.isArray(v.items) ? (v.items as unknown[]).filter(isObj) : []);
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^(\d{1,2}):(\d{2})$/;

/** Local 'YYYY-MM-DD' of a timestamp. */
export function localDay(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Local wall-clock ms of `day` at `time` ('HH:MM'), `daysBefore` calendar days earlier; NaN for a bad day. */
export function localAt(day: string, time: string, daysBefore = 0): number {
  if (!DAY_RE.test(day)) return Number.NaN;
  const [y, m, d] = day.split('-').map(Number);
  const t = TIME_RE.exec(time);
  const hh = t ? Math.min(23, Number(t[1])) : 9;
  const mm = t ? Math.min(59, Number(t[2])) : 0;
  return new Date(y, m - 1, d - daysBefore, hh, mm, 0, 0).getTime();
}

/**
 * The next local firing of `rrule` at `time` that is at least `daysBefore` days ahead, minus those days (Rust: the
 * first occurrence after now + daysBefore, fired daysBefore days early). Null when the rule has no occurrence.
 */
export function nextRuleFiring(rrule: string, time: string, now: number, daysBefore = 0): number | null {
  const after = now + daysBefore * 86_400_000;
  // Today counts when its time is still ahead (nextOccurrence returns days strictly after its argument).
  let day = nextOccurrence(rrule, localDay(after - 86_400_000));
  for (let i = 0; day && i < 3; i++) {
    if (localAt(day, time) >= after) return localAt(day, time, daysBefore);
    day = nextOccurrence(rrule, day);
  }
  return null;
}

// ───────────────────────────────────────────────────────────────────────────── Taxes

/** The US federal pack's deadlines (crates/emp-finance/packs/tax/us-federal-2026.json `deadlines`). */
export const US_TAX_DEADLINES: { name: string; date: string }[] = [
  { name: 'Employers furnish Form W-2', date: '2027-01-31' },
  { name: 'Brokers furnish Form 1099-B', date: '2027-02-15' },
  { name: 'Federal return due', date: '2027-04-15' },
  { name: 'Last day for 2026 IRA and HSA contributions', date: '2027-04-15' },
  { name: 'Extended return due', date: '2027-10-15' },
];
/** Its estimated-payment periods (`estimated.periods`). */
export const US_ESTIMATED_PERIODS: { id: string; due: string }[] = [
  { id: 'Q1', due: '2026-04-15' },
  { id: 'Q2', due: '2026-06-15' },
  { id: 'Q3', due: '2026-09-15' },
  { id: 'Q4', due: '2027-01-15' },
];

/** The pack's lists for a jurisdiction answer: the US pack, or the generic pack (no deadlines, no periods). */
export function taxPack(answers: Record<string, unknown>): { deadlines: { name: string; date: string }[]; periods: { id: string; due: string }[] } {
  const j = isObj(answers.jurisdiction) ? answers.jurisdiction : {};
  const country = String(j.country ?? 'US').toUpperCase();
  return country === 'US' ? { deadlines: US_TAX_DEADLINES, periods: US_ESTIMATED_PERIODS } : { deadlines: [], periods: [] };
}

/** "Remind me N days before" (`answers.reminders`: { first: 14, second: 3 }). */
export function taxReminderDays(answers: Record<string, unknown>): { first: number; second: number } {
  const r = isObj(answers.reminders) ? answers.reminders : {};
  const clamp = (v: unknown, d: number) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) && v !== null && v !== '' ? Math.min(365, Math.max(0, n)) : d;
  };
  return { first: clamp(r.first, 14), second: clamp(r.second, 3) };
}

function datedReminders(list: { item: Record<string, unknown>; date: string; text: string }[], daysBefore: number, now: number): PlannedReminder[] {
  const out: PlannedReminder[] = [];
  list.forEach((x, index) => {
    const fireAt = localAt(x.date, '09:00', daysBefore);
    if (Number.isFinite(fireAt) && fireAt > now) out.push({ index, item: x.item, text: x.text, fireAt });
  });
  return out;
}

// ───────────────────────────────────────────────────────────────────────────── per app

/**
 * The reminders a `reminder` template makes for these answers, or null when `key` is not one of the apps' reminder
 * templates (its `count` then stands).
 */
export function plannedReminders(appId: string, key: string, answers: Record<string, unknown>, now: number): PlannedReminder[] | null {
  if (appId === 'tax-organizer' && (key === 'deadline_first' || key === 'deadline_second' || key === 'estimate_reminders')) {
    const pack = taxPack(answers);
    const days = taxReminderDays(answers);
    if (key === 'estimate_reminders') {
      // `when`: self-employment income, or estimated payments expected.
      const flat = flattenAnswers(answers);
      if (!flat.income_self_employment && !flat.payments_expectEstimated && !flat.payments_expectestimated) return [];
      return datedReminders(pack.periods.map((p) => ({ item: p, date: p.due, text: `Estimated tax payment ${p.id} is due in ${days.first} days` })), days.first, now);
    }
    const n = key === 'deadline_first' ? days.first : days.second;
    return datedReminders(pack.deadlines.map((d) => ({ item: d, date: d.date, text: `${d.name} in ${n} days` })), n, now);
  }
  if (appId === 'money-hq' && key === 'bill_reminders') {
    const rituals = isObj(answers.rituals) ? answers.rituals : {};
    const billDays = Math.min(365, Math.max(0, Math.round(Number(rituals.billDays ?? 3)) || 0));
    const out: PlannedReminder[] = [];
    listOf(answers.bills).forEach((b, index) => {
      // A bill without a schedule has nothing to fire on (Rust skips it the same way).
      const rrule = typeof b.schedule === 'string' ? b.schedule.trim() : isObj(b.schedule) && typeof b.schedule.rrule === 'string' ? b.schedule.rrule.trim() : '';
      if (!rrule) return;
      const fireAt = nextRuleFiring(rrule, '09:00', now, billDays);
      if (fireAt !== null) out.push({ index, item: b, text: `${String(b.name ?? 'Bill')} is due in ${billDays} days`, fireAt, rrule });
    });
    return out;
  }
  if (appId === 'habits' && key === 'habit_reminders') {
    const out: PlannedReminder[] = [];
    listOf(answers.pick).forEach((h, index) => {
      // `when: "${item.reminder}" != ""`: only habits given a reminder time.
      const time = typeof h.reminder === 'string' ? h.reminder.trim() : '';
      if (!TIME_RE.test(time)) return;
      const fireAt = nextRuleFiring('FREQ=DAILY', time, now);
      const two = typeof h.twoMinute === 'string' ? h.twoMinute : '';
      if (fireAt !== null) out.push({ index, item: h, text: `${String(h.name ?? 'Habit')}: ${two}`, fireAt, rrule: 'FREQ=DAILY' });
    });
    return out;
  }
  return null;
}
