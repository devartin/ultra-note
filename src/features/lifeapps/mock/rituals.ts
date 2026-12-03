/**
 * Ritual reminders in the browser preview, as Rust makes them (`build::reminders` for a `recurring` item): one
 * reminder per ritual item the user kept, firing at the ritual's time on the next day its rule names (today when that
 * time is still ahead), with the item's own text, on the item's target page.
 */
import type { Id } from '@/backend/types';
import { createReminder } from '@/backend/mock/commands/reminder';
import { localAt, nextRuleFiring, plannedReminders } from '../engine/reminderPlan';
import { DAY, type Env } from './env';

export interface Ritual {
  /** The recurring item's template key (`weekly_ritual`): only kept items are made. */
  key: string;
  /** The ritual's answer key in the rituals step (`answers.rituals.<ritual>`). */
  ritual: string;
  text: string;
  /** The page it opens; none when that page was left out, and then (as on desktop) no reminder is made. */
  targetId: Id | undefined;
  /** The step's default, for answers without a rule or time. */
  fallback: { rrule: string; time: string };
  /** A first day (Rust `at`, e.g. `@today+1y`): the reminder first fires that day at the ritual's time. */
  firstDay?: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** How often the preview's reminder repeats (it has no rule engine): the rule's frequency and interval. */
export function repeatMs(rrule: string): number {
  const freq = /FREQ=(\w+)/i.exec(rrule)?.[1]?.toUpperCase() ?? 'DAILY';
  const interval = Math.max(1, Number(/INTERVAL=(\d+)/i.exec(rrule)?.[1] ?? 1) || 1);
  const days = freq === 'WEEKLY' ? 7 : freq === 'MONTHLY' ? 30 : freq === 'YEARLY' ? 365 : 1;
  return days * interval * DAY;
}

export function ritualReminders(env: Env, rituals: Ritual[]): void {
  const answers = isObj(env.answers.rituals) ? env.answers.rituals : {};
  for (const r of rituals) {
    if (!env.on(r.key) || !r.targetId) continue;
    const v = answers[r.ritual];
    const a: Record<string, unknown> = isObj(v) ? v : {};
    const rrule = typeof a.rrule === 'string' && a.rrule.trim() ? a.rrule : r.fallback.rrule;
    const time = typeof a.time === 'string' && /^\d{2}:\d{2}$/.test(a.time) ? a.time : r.fallback.time;
    // Local wall-clock time, as Rust reads the ritual's time in the Settings time zone (never UTC).
    const fireAt = r.firstDay ? localAt(r.firstDay, time) : nextRuleFiring(rrule, time, env.now);
    if (fireAt === null || !Number.isFinite(fireAt) || fireAt <= env.now) continue;
    createReminder(env.ctx, { fireAt, targetKind: 'page', targetId: r.targetId, text: r.text, instanceId: env.inst.id, everyMs: repeatMs(rrule) });
  }
}

/**
 * A `reminder` template's reminders (bills, tax deadlines, habits), on the page Rust targets: exactly the ones the
 * wizard counted (engine/reminderPlan.ts), so "10 reminders" in the preview is what gets made. None when the item was
 * left out or its page was not made.
 */
export function templateReminders(env: Env, key: string, targetId: Id | undefined): number {
  if (!env.on(key) || !targetId) return 0;
  const planned = plannedReminders(env.manifest.id, key, env.answers, env.now) ?? [];
  for (const r of planned) createReminder(env.ctx, { fireAt: r.fireAt, targetKind: 'page', targetId, text: r.text, instanceId: env.inst.id, templateKey: key, ...(r.rrule ? { everyMs: repeatMs(r.rrule) } : {}) });
  return planned.length;
}
