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
  /** A repeating reminder's local time and lead days: with `rrule`, its schedule (a tune-up compares schedules). */
  time?: string;
  daysBefore?: number;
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
  { name: 'Your wage statement (W-2) from your employer is due', date: '2027-01-31' },
  { name: 'Your sales statement (1099-B) from your broker is due', date: '2027-02-15' },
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

/**
 * The US pack's document groups (us-federal-2026.json `documents`): a group's forms are expected when its condition
 * matches an income (`income:`), event (`event:`) or deduction (`deduction:`) answer.
 */
const US_TAX_DOCUMENTS: { when: string; unless?: string; docs: string[] }[] = [
  { when: 'income:employment', docs: ['W-2'] },
  { when: 'income:interest', docs: ['1099-INT'] },
  // A broker sends one form for dividends and sales; an exchange its own.
  { when: 'income:dividends', unless: 'income:brokerage', docs: ['1099-DIV'] },
  { when: 'income:brokerage', docs: ['Consolidated 1099'] },
  { when: 'income:crypto', docs: ['1099-B'] },
  { when: 'income:self_employment', docs: ['1099-NEC', '1099-K'] },
  { when: 'event:bought_home|deduction:mortgage', docs: ['1098'] },
  { when: 'event:education', docs: ['1098-T'] },
  { when: 'income:retirement', docs: ['1099-R'] },
  { when: 'income:social_security', docs: ['SSA-1099'] },
  { when: 'income:unemployment|event:job_loss', docs: ['1099-G'] },
  { when: 'income:k1', docs: ['Schedule K-1'] },
  { when: 'hsa', docs: ['1099-SA', '5498-SA'] },
  { when: 'marketplace_insurance', docs: ['1095-A'] },
  { when: 'event:sold_home', docs: ['1099-S'] },
];

/** When each form usually arrives (us-federal-2026.json `expectedBy`, month-day of the following year). */
const US_EXPECTED_BY: Record<string, string> = {
  'W-2': '01-31',
  '1099-INT': '01-31',
  '1099-DIV': '01-31',
  '1099-NEC': '01-31',
  '1099-K': '01-31',
  '1098': '01-31',
  '1098-T': '01-31',
  '1099-R': '01-31',
  'SSA-1099': '01-31',
  '1099-G': '01-31',
  '1099-SA': '01-31',
  '1095-A': '01-31',
  '1099-B': '02-15',
  'Consolidated 1099': '02-15',
  '1099-S': '02-15',
  'Schedule K-1': '03-15',
  '5498-SA': '05-31',
};

/** A form's row key as Rust's `metrics::norm` writes it ("Schedule K-1" is `schedule_k_1`). */
function normKey(s: string): string {
  return s.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_+|_+$/g, '');
}

/** The pack the Taxes app is built with (Rust `repo::lifeapps::{pack_for, derive_pack}`). */
export interface TaxPack {
  /** `us-federal-2026`, or `generic` outside the US (no forms, deadlines or periods). */
  id: string;
  deadlines: { name: string; date: string }[];
  periods: { id: string; due: string }[];
  /**
   * The forms the income, event and deduction answers call for, each once, in the pack's order (`key`: Rust `norm`),
   * with the day each usually arrives (`expectedBy`, the pack's month-day in the year after the tax year).
   */
  selectedDocuments: { name: string; key: string; expectedBy?: string }[];
}

/** The pack's lists for a jurisdiction answer: the US pack, or the generic pack (no deadlines, no periods). */
export function taxPack(answers: Record<string, unknown>): TaxPack {
  const j = isObj(answers.jurisdiction) ? answers.jurisdiction : {};
  const country = String(j.country ?? 'US').toUpperCase();
  if (country !== 'US') return { id: 'generic', deadlines: [], periods: [], selectedDocuments: [] };
  const chips = (k: string) => new Set(Array.isArray(answers[k]) ? (answers[k] as unknown[]).filter((x): x is string => typeof x === 'string') : []);
  const income = chips('income');
  const events = chips('events');
  const deduction = typeof answers.deductions === 'string' ? answers.deductions : '';
  const matches = (cond: string) =>
    cond.split('|').some((c) => {
      const [kind, v] = c.split(':');
      if (v === undefined) return false;
      if (kind === 'income') return income.has(v);
      if (kind === 'event') return events.has(v);
      if (kind === 'deduction') return deduction === v;
      return false;
    });
  const seen = new Set<string>();
  const selectedDocuments: TaxPack['selectedDocuments'] = [];
  for (const g of US_TAX_DOCUMENTS) {
    if (!matches(g.when) || (g.unless && matches(g.unless))) continue;
    for (const name of g.docs) {
      if (seen.has(name)) continue;
      seen.add(name);
      const by = US_EXPECTED_BY[name];
      selectedDocuments.push({ name, key: normKey(name), ...(by ? { expectedBy: `2027-${by}` } : {}) });
    }
  }
  return { id: 'us-federal-2026', deadlines: US_TAX_DEADLINES, periods: US_ESTIMATED_PERIODS, selectedDocuments };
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

// ───────────────────────────────────────────────────────────────────────────── skipped items

/** The items of one reminder template that got no reminder (Rust `build::Skipped`). */
export interface Skipped {
  /** Dated items whose date has passed. */
  passed: number;
  /** Dated items still ahead but nearer than `daysBefore` days. */
  close: number;
  daysBefore: number;
  /** Items whose schedule is not a rule the app can read. */
  unreadable: number;
}

/**
 * One plain line per reason, naming the template, word for word as Rust's `Skipped::warnings` ("Deadline reminders:
 * 2 dates have already passed, so no reminders were set for them."). A date still ahead but inside "N days before" is
 * "less than N days away", never "passed".
 */
export function skippedWarnings(title: string, s: Skipped): string[] {
  const out: string[] = [];
  const tail = (n: number) => (n === 1 ? 'so no reminder was set for it' : 'so no reminders were set for them');
  if (s.passed > 0) out.push(`${title}: ${s.passed === 1 ? '1 date has already passed' : `${s.passed} dates have already passed`}, ${tail(s.passed)}.`);
  if (s.close > 0) {
    const days = `${s.daysBefore} ${s.daysBefore === 1 ? 'day' : 'days'}`;
    out.push(`${title}: ${s.close === 1 ? `1 date is less than ${days} away` : `${s.close} dates are less than ${days} away`}, ${tail(s.close)}.`);
  }
  if (s.unreadable > 0) out.push(`${title}: ${s.unreadable === 1 ? '1 schedule could not be read' : `${s.unreadable} schedules could not be read`}, ${tail(s.unreadable)}.`);
  return out;
}

/** Whether `rrule` is a rule the reminder engine reads (a FREQ the RFC 5545 parser accepts). */
function readableRule(rrule: string): boolean {
  return /(^|;)FREQ=(SECONDLY|MINUTELY|HOURLY|DAILY|WEEKLY|MONTHLY|YEARLY)(;|$)/i.test(rrule.replace(/^RRULE:/i, ''));
}

/** What a reminder template skipped for these answers (none for templates that are not the apps' reminders). */
export function skippedReminders(appId: string, key: string, answers: Record<string, unknown>, now: number): Skipped {
  const s: Skipped = { passed: 0, close: 0, daysBefore: 0, unreadable: 0 };
  const dated = (dates: string[], daysBefore: number) => {
    for (const date of dates) {
      const occ = localAt(date, '09:00');
      if (!Number.isFinite(occ)) continue;
      if (localAt(date, '09:00', daysBefore) > now) continue;
      if (occ <= now) s.passed += 1;
      else {
        s.close += 1;
        s.daysBefore = daysBefore;
      }
    }
  };
  if (appId === 'tax-organizer' && (key === 'deadline_first' || key === 'deadline_second' || key === 'estimate_reminders')) {
    const pack = taxPack(answers);
    const days = taxReminderDays(answers);
    if (key === 'estimate_reminders') {
      const flat = flattenAnswers(answers);
      if (flat.income_self_employment || flat.payments_expectestimated) dated(pack.periods.map((p) => p.due), days.first);
    } else dated(pack.deadlines.map((d) => d.date), key === 'deadline_first' ? days.first : days.second);
  }
  if (appId === 'money-hq' && key === 'bill_reminders') {
    for (const b of listOf(answers.bills)) {
      const rule = typeof b.schedule === 'string' ? b.schedule.trim() : isObj(b.schedule) && typeof b.schedule.rrule === 'string' ? b.schedule.rrule.trim() : '';
      if (rule && !readableRule(rule)) s.unreadable += 1;
    }
  }
  return s;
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
      if (!flat.income_self_employment && !flat.payments_expectestimated) return [];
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
      if (!rrule || !readableRule(rrule)) return;
      const fireAt = nextRuleFiring(rrule, '09:00', now, billDays);
      if (fireAt !== null) out.push({ index, item: b, text: `${String(b.name ?? 'Bill')} is due in ${billDays} days`, fireAt, rrule, time: '09:00', daysBefore: billDays });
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
      if (fireAt !== null) out.push({ index, item: h, text: `${String(h.name ?? 'Habit')}: ${two}`, fireAt, rrule: 'FREQ=DAILY', time, daysBefore: 0 });
    });
    return out;
  }
  return null;
}
