/**
 * Reminder labels (fix1 e2e-a#10): the day and the time never run together ("Fri, Dec 4 4 PM"); minutes always show,
 * in the date order and clock chosen in Settings.
 */
import { beforeEach, describe, expect, test } from 'vitest';
import type { VaultSettings } from '@/backend/types';
import { useSettings } from '@/stores/settings';
import { absoluteWhen, formatWhen, presetWhen, reminderPresets, reminderSentence } from './reminders';

const prefs = (p: Partial<VaultSettings>) => useSettings.setState({ vault: { ...(useSettings.getState().vault ?? {}), ...p } as VaultSettings });

describe('formatWhen', () => {
  const now = new Date(2026, 11, 2, 10, 0); // Wed, Dec 2 2026
  beforeEach(() => prefs({ clock: 12, dateFormat: 'full' }));

  test('today and tomorrow, with a separator and minutes', () => {
    expect(formatWhen(new Date(2026, 11, 2, 13, 45).getTime(), now)).toBe('Today · 1:45 PM');
    expect(formatWhen(new Date(2026, 11, 3, 9, 0).getTime(), now)).toBe('Tomorrow · 9:00 AM');
  });

  test('another day reads as a date, then the time', () => {
    expect(formatWhen(new Date(2026, 11, 4, 16, 0).getTime(), now)).toBe('Fri, Dec 4 · 4:00 PM');
    expect(formatWhen(new Date(2027, 0, 1, 9, 0).getTime(), now)).toBe('Fri, Jan 1, 2027 · 9:00 AM');
  });

  test('day-first dates and a 24-hour clock follow Settings', () => {
    prefs({ clock: 24, dateFormat: 'dmy' });
    expect(formatWhen(new Date(2026, 11, 4, 16, 0).getTime(), now)).toBe('Fri 4 Dec · 16:00');
    expect(absoluteWhen('2026-12-05T10:00:00', false, now)).toBe('Sat 5 Dec, 10:00');
  });
});

describe('the choices in "Remind me"', () => {
  const now = new Date(2026, 10, 26, 10, 30); // Thu, Nov 26 2026
  beforeEach(() => prefs({ clock: 12, dateFormat: 'full' }));
  const list = (start: string | undefined, allDay?: boolean) => reminderPresets(start, allDay, now).map((p) => [p.label, presetWhen(p, start, allDay)]);

  test('say when, without repeating the label or crowding it out', () => {
    expect(list(new Date(2026, 10, 28, 10, 0).toISOString())).toEqual([
      ['When it starts', '10:00 AM'],
      ['10 minutes before', '9:50 AM'],
      ['1 hour before', '9:00 AM'],
      ['1 day before', 'Fri 10:00 AM'],
    ]);
    expect(list('2026-11-28', true)).toEqual([
      ['On the day at 9 AM', 'Sat, Nov 28'],
      ['The day before at 9 AM', 'Fri, Nov 27'],
    ]);
    expect(list(undefined)).toEqual([
      ['In 1 hour', '11:30 AM'],
      ['Tomorrow at 9 AM', ''],
    ]);
  });
});

test('what a new reminder will do is one plain sentence (new-plain 5)', () => {
  prefs({ clock: 12, dateFormat: 'full' });
  const now = new Date(2026, 11, 24, 20, 0);
  expect(reminderSentence(new Date(2026, 11, 24, 20, 49), {}, now)).toBe('You will be reminded today at 8:49 PM, if Ultranote is open.');
  expect(reminderSentence(new Date(2026, 11, 25, 9, 0), {}, now)).toBe('You will be reminded tomorrow at 9:00 AM, if Ultranote is open.');
  expect(reminderSentence(new Date(2027, 2, 11, 9, 40), {}, now)).toBe('You will be reminded on Thursday, March 11, 2027 at 9:40 AM, if Ultranote is open.');
  expect(reminderSentence(new Date(2026, 11, 28, 9, 0), { repeat: { rrule: 'FREQ=WEEKLY;BYDAY=MO', dtstart: '2026-12-28T09:00' } }, now)).toBe('You will be reminded every week, first on Monday, December 28 at 9:00 AM, if Ultranote is open.');
  expect(reminderSentence(now, { every: true }, now)).toBe('You will be reminded before every one, if Ultranote is open.');
});
