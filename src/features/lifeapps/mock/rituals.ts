/**
 * Ritual reminders in the browser preview, as Rust makes them (`build::reminders` for a `recurring` item): one
 * reminder per ritual item the user kept, firing at the ritual's time on the next day its rule names (today when that
 * time is still ahead), with the item's own text, on the item's target page.
 */
import type { Id } from '@/backend/types';
import type { MockCtx } from '@/backend/mock/ctx';
import { createReminder } from '@/backend/mock/commands/reminder';
import { localAt, localDay, nextRuleFiring, plannedReminders } from '../engine/reminderPlan';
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

/**
 * Every app's recurring items (the `recurring` templates of crates/emp-store/lifeapps/*.json): the ritual answer that
 * sets its rule and time, its text, the template whose page it opens (`root`: the app's hub; `or` when that page was
 * left out) and the step's default. Install and tune-up both make rituals from here, so a tune-up that turns one back on
 * makes the same reminder setup did (r3-apps#2).
 */
interface RitualDef {
  key: string;
  ritual: string;
  text: string;
  target: string;
  or?: string;
  fallback: { rrule: string; time: string };
  /** portfolio.json `review_ritual` (`at: @today+1y`): first a year from today. */
  inAYear?: boolean;
}

const WEEKDAYS = { rrule: 'FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR', time: '08:30' };
const RITUAL_DEFS: Record<string, RitualDef[]> = {
  'life-os': [
    { key: 'daily_plan', ritual: 'daily', text: "Plan your day: pick today’s top 3", target: 'root', fallback: WEEKDAYS },
    { key: 'shutdown', ritual: 'shutdown', text: "Shutdown: process the inbox and choose tomorrow’s top 3", target: 'root', fallback: { ...WEEKDAYS, time: '17:30' } },
    { key: 'weekly_ritual', ritual: 'weekly', text: 'Time for your weekly review', target: 'weekly', or: 'root', fallback: { rrule: 'FREQ=WEEKLY;BYDAY=FR', time: '16:00' } },
    { key: 'monthly_reset', ritual: 'monthly', text: 'Monthly reset: review areas and lists', target: 'projects', fallback: { rrule: 'FREQ=MONTHLY;BYMONTHDAY=1', time: '09:00' } },
  ],
  habits: [{ key: 'weekly_ritual', ritual: 'weekly', text: 'Time for your weekly habit reflection', target: 'weekly', fallback: { rrule: 'FREQ=WEEKLY;BYDAY=SU', time: '18:00' } }],
  'money-hq': [
    { key: 'weekly_ritual', ritual: 'weekly', text: 'Time for your 10-minute money check-in', target: 'weekly', fallback: { rrule: 'FREQ=WEEKLY;BYDAY=SU', time: '10:00' } },
    { key: 'monthly_ritual', ritual: 'monthly', text: 'Close the month: reconcile and plan the next budget', target: 'monthly', fallback: { rrule: 'FREQ=MONTHLY;BYDAY=1SA', time: '10:00' } },
  ],
  portfolio: [{ key: 'review_ritual', ritual: 'review', text: 'Time for your annual investing review', target: 'review', fallback: { rrule: 'FREQ=YEARLY', time: '10:00' }, inAYear: true }],
};

/** The app's rituals with their pages resolved from its key map (none when the app has no recurring items). */
export function ritualsFor(appId: string, keyMap: Record<string, Id>, rootId: Id, now: number): Ritual[] {
  const page = (key: string | undefined) => (key === 'root' ? rootId : key ? keyMap[key] : undefined);
  return (RITUAL_DEFS[appId] ?? []).map((d) => {
    const at = new Date(now);
    return {
      key: d.key,
      ritual: d.ritual,
      text: d.text,
      targetId: page(d.target) ?? page(d.or),
      fallback: d.fallback,
      ...(d.inAYear ? { firstDay: localDay(new Date(at.getFullYear() + 1, at.getMonth(), at.getDate()).getTime()) } : {}),
    };
  });
}

/**
 * Makes the reminders of `rituals` for `answers` (the rituals step's rule and time, else each one's default), tagged
 * with their template key as Rust keys them (`reminder:<key>`), so a tune-up that turns one off finds and removes it.
 * Returns how many it made.
 */
export function createRituals(ctx: MockCtx, instanceId: Id, answers: Record<string, unknown>, rituals: Ritual[], now: number): number {
  let made = 0;
  for (const r of rituals) {
    const at = ritualFiring(answers, r, now);
    if (!r.targetId || !at) continue;
    createReminder(ctx, { fireAt: at.fireAt, targetKind: 'page', targetId: r.targetId, text: r.text, instanceId, templateKey: r.key, everyMs: repeatMs(at.rrule) });
    made += 1;
  }
  return made;
}

/**
 * When ritual `r` first fires for `answers` (the rituals step's rule and time, else its default) and the rule it
 * repeats on; null when it has no firing ahead. Setup makes its reminder from this and a tune-up compares with it.
 */
export function ritualFiring(answers: Record<string, unknown>, r: Ritual, now: number): { fireAt: number; rrule: string; time: string } | null {
  const steps = isObj(answers.rituals) ? answers.rituals : {};
  const v = steps[r.ritual];
  const a: Record<string, unknown> = isObj(v) ? v : {};
  // An empty rule is a ritual that is off (Rust makes no reminder without one).
  if (typeof a.rrule === 'string' && !a.rrule.trim()) return null;
  const rrule = typeof a.rrule === 'string' ? a.rrule : r.fallback.rrule;
  const time = typeof a.time === 'string' && /^\d{2}:\d{2}$/.test(a.time) ? a.time : r.fallback.time;
  // Local wall-clock time, as Rust reads the ritual's time in the Settings time zone (never UTC).
  const fireAt = r.firstDay ? localAt(r.firstDay, time) : nextRuleFiring(rrule, time, now);
  return fireAt === null || !Number.isFinite(fireAt) || fireAt <= now ? null : { fireAt, rrule, time };
}

export function ritualReminders(env: Env, rituals: Ritual[]): void {
  createRituals(env.ctx, env.inst.id, env.answers, rituals.filter((r) => env.on(r.key)), env.now);
}

/**
 * A `reminder` template's reminders (bills, tax deadlines, habits), on the page Rust targets: exactly the ones the
 * wizard counted (engine/reminderPlan.ts), so "10 reminders" in the preview is what gets made. None when the item was
 * left out or its page was not made.
 */
export function templateReminders(env: Env, key: string, targetId: Id | undefined): number {
  if (!env.on(key) || !targetId) return 0;
  const planned = plannedReminders(env.manifest.id, key, env.answers, env.now) ?? [];
  for (const r of planned) createReminder(env.ctx, { fireAt: r.fireAt, targetKind: 'page', targetId, text: r.text, instanceId: env.inst.id, templateKey: key, itemIndex: r.index, ...(r.rrule ? { everyMs: repeatMs(r.rrule) } : {}) });
  return planned.length;
}
