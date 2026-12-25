/**
 * Reminders on the phone. The rules (presets, wording, what follows a moved event) are the desktop's
 * `features/calendar/reminders`; that file also holds the desktop's menus, so it loads when a reminder is first needed.
 *
 *   askReminder(target)             the choices, from the bottom: set, move or remove the reminder of a thing
 *   snooze(id) · done(r)            the two answers to a reminder that has come (the banner, Today's notice line)
 */
import { createElement, lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { api } from '@/backend';
import type { Id, Reminder } from '@/backend/types';
import type { RemindTarget } from '@/features/calendar/reminders';
import { isoDay } from '@/lib/dates';
import { notify } from '@/stores/toasts';
import { actionSheet, openSheet } from '../kit/overlays';
import { haptic } from '../native';

type Module = typeof import('@/features/calendar/reminders');
let ready: Module | null = null;
export const rules = async (): Promise<Module> => (ready ??= await import('@/features/calendar/reminders'));

const AHEAD_MS = 400 * 86_400_000;

/** The reminder of a thing that is still to come. A repeating one of an app is not it: that belongs to the app. */
export async function reminderOf(id: Id): Promise<Reminder | null> {
  const now = Date.now();
  const list = await api.reminder.list({ from: now, to: now + AHEAD_MS });
  return list.filter((r) => r.targetId === id && !r.fired && (!r.recurring || !!r.repeat)).sort((a, b) => a.fireAt - b.fireAt)[0] ?? null;
}

/** "Today · 1:45 PM" and the reminder itself; undefined while it is looked up, null without one. */
export function useReminder(id: Id | undefined): { reminder: Reminder; when: string } | null | undefined {
  const [state, setState] = useState<{ reminder: Reminder; when: string } | null | undefined>(undefined);
  const load = useCallback(async () => {
    if (!id) return setState(null);
    try {
      const [m, reminder] = await Promise.all([rules(), reminderOf(id)]);
      setState(reminder ? { reminder, when: m.formatWhen(reminder.fireAt) } : null);
    } catch {
      setState(null);
    }
  }, [id]);
  useEffect(() => {
    let off: (() => void) | null = null;
    let live = true;
    void load();
    void rules().then((m) => {
      if (!live) return;
      window.addEventListener(m.REMINDERS_CHANGED, load);
      off = () => window.removeEventListener(m.REMINDERS_CHANGED, load);
    });
    return () => {
      live = false;
      off?.();
    };
  }, [load]);
  return state;
}

/** A choice before the thing exists (a new event): `key` is worked out again from the start it is saved with. */
export interface ReminderChoice {
  key: string;
  at: Date;
  anchored: boolean;
  /** "10 minutes before", or a time in words. */
  label: string;
}

/** The choices for a target, and "Another time". `current` gives the way to remove it. */
export async function chooseReminder(target: RemindTarget, o: { current?: { when: string; onRemove(): void }; onChoose(c: ReminderChoice): void }): Promise<void> {
  const m = await rules();
  const presets = m.reminderPresets(target.start, target.allDay);
  const start = presets[0]?.at.getTime() ?? Date.now() + 3_600_000;
  actionSheet({
    title: o.current ? `Reminder: ${o.current.when}` : 'Remind me',
    actions: [
      ...presets.map((p) => ({ label: p.label, onPress: () => o.onChoose({ key: p.key, at: p.at, anchored: p.anchored, label: p.label }) })),
      { label: 'Another time', onPress: () => pickTime(start, (at) => o.onChoose({ key: 'at', at, anchored: target.kind === 'row' && !!target.start, label: m.formatWhen(at.getTime()) })) },
      ...(o.current ? [{ label: 'Remove reminder', destructive: true, onPress: o.current.onRemove }] : []),
    ],
  });
}

const PickTime = lazy(() => import('./ReminderField').then((m) => ({ default: m.PickTime })));
const pickTime = (start: number, onPick: (at: Date) => void) => openSheet((onClose) => createElement(Suspense, { fallback: null }, createElement(PickTime, { start, onPick, onClose })));

/** Set, move or remove the reminder of something that exists. */
export async function askReminder(target: RemindTarget): Promise<void> {
  try {
    const [m, existing] = await Promise.all([rules(), reminderOf(target.id)]);
    await chooseReminder(target, {
      current: existing ? { when: m.formatWhen(existing.fireAt), onRemove: () => void m.removeReminder(existing).catch((e) => notify.fromError(e, 'Couldn’t remove the reminder')) } : undefined,
      onChoose: (c) => void m.setReminder(target, c.at, existing, c.anchored).then(() => haptic('success'), (e) => notify.fromError(e, 'Couldn’t set the reminder')),
    });
  } catch (e) {
    notify.fromError(e, 'Couldn’t open the reminder');
  }
}

const SNOOZE = [
  { minutes: 5, label: '5 minutes' },
  { minutes: 15, label: '15 minutes' },
  { minutes: 60, label: '1 hour' },
  { minutes: 1440, label: 'Until tomorrow' },
] as const;

/** Snooze, then for how long. `after` runs once it is snoozed. */
export function snooze(id: Id, after?: () => void): void {
  actionSheet({
    title: 'Snooze',
    actions: SNOOZE.map((s) => ({
      label: s.label,
      onPress: () =>
        void rules()
          .then((m) => m.snoozeReminder(id, s.minutes))
          .then(() => {
            haptic('success');
            after?.();
          })
          .catch((e) => notify.fromError(e, 'Couldn’t snooze')),
    })),
  });
}

/** Done with a reminder that has come. A repeating one has already moved on to its next time: nothing to remove. */
export async function done(r: Pick<Reminder, 'id' | 'recurring'>): Promise<void> {
  haptic('tick');
  if (r.recurring) return;
  try {
    await (await rules()).dismissReminder(r.id);
  } catch (e) {
    notify.fromError(e, 'Couldn’t finish the reminder');
  }
}

/** Open what a reminder is about. A calendar event opens in its own sheet. */
export async function openReminded(r: Reminder): Promise<void> {
  const m = await rules();
  if (r.targetKind !== 'event') return m.openReminderTarget(r);
  // It fires on the day of the event or before it.
  const { openEventOn } = await import('./openEvent');
  await openEventOn(isoDay(r.fireAt), r.targetId, 31);
}
