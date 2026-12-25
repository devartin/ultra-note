import { describe, expect, test } from 'vitest';
import type { CalendarEvent } from '@/backend/types';
import { busyDays, currentOf, dayRows, markOf, isDayTask, nextPlan, page, rowTime, shiftMonth, weekOf, weeksOf } from './model';

const at = (day: string, t: string) => new Date(`${day}T${t}:00`).toISOString();
const event = (e: Partial<CalendarEvent>): CalendarEvent => ({ id: e.title ?? 'e', source: 'google', calendarId: 'work', title: 'Event', start: at('2026-11-26', '10:00'), end: at('2026-11-26', '11:00'), allDay: false, color: 'purple', recurring: false, ...e }) as CalendarEvent;
const D = '2026-11-26';

describe('days', () => {
  test('a week starts where the person’s week starts', () => {
    expect(weekOf(D, 1)[0]).toBe('2026-11-23');
    expect(weekOf(D, 0)[0]).toBe('2026-11-22');
    expect(weeksOf(D, 1)).toHaveLength(6);
  });
  test('a month on, the last day of a shorter month', () => {
    expect(shiftMonth('2026-01-31', 1)).toBe('2026-02-28');
    expect(page(D, 1, 'week', D)).toBe('2026-12-03');
    expect(page('2026-12-10', -1, 'month', D)).toBe(D);
  });
});

describe('one day as rows', () => {
  const now = Date.parse(at(D, '10:30'));
  const over = event({ id: 'over', start: at(D, '08:00'), end: at(D, '09:00') });
  const live = event({ id: 'live' });
  const longer = event({ id: 'longer', start: at(D, '09:30'), end: at(D, '12:00') });
  const later = event({ id: 'later', start: at(D, '15:30'), end: at(D, '16:00') });
  test('what is over folds away today, not on another day', () => {
    const r = dayRows([later, live, over], D, { now, today: D });
    expect(r.earlier.map((e) => e.id)).toEqual(['over']);
    expect(r.timed.map((e) => e.id)).toEqual(['live', 'later']);
    expect(dayRows([over], D, { now, today: '2026-11-27' }).earlier).toEqual([]);
  });
  test('one row stands out: of what is on, what ends first', () => {
    expect(currentOf([longer, live], now)?.id).toBe('live');
    expect(currentOf([later], now)).toBeNull();
  });
  test('the time beside a row: when it starts, or until when', () => {
    expect(rowTime(later, D, now)).toBe('3:30 PM');
    expect(rowTime(live, D, now)).toBe('until 11:00');
  });
  test('a public holiday stands beside the date, not in the list', () => {
    const holiday = event({ id: 'h', title: 'Thanksgiving Day', allDay: true, start: D, end: D, calendarId: 'en.usa#holiday@group.v.calendar.google.com' });
    const r = dayRows([holiday, live], D, { now, today: D });
    expect(r.holiday).toBe('Thanksgiving Day');
    expect(r.named).toEqual([]);
  });
  test('more than two all-day things are one row', () => {
    const many = Array.from({ length: 5 }, (_, i) => event({ id: `t${i}`, title: `Task ${i}`, allDay: true, start: D, end: D, source: 'db', calendarId: 'tasks', color: 'blue' }));
    const r = dayRows(many, D, { now, today: D });
    expect([r.named.length, r.folded.length]).toEqual([0, 5]);
  });
});

test('dots are for plans, not for tasks that are due', () => {
  const task = event({ id: 't', allDay: true, start: D, end: D, source: 'db', calendarId: 'tasks', color: 'blue' });
  expect([...busyDays([task], '2026-11-01', '2026-11-30')]).toEqual([]);
  expect([...busyDays([event({})], '2026-11-01', '2026-11-30')]).toEqual([D]);
  expect(nextPlan([event({})], '2026-11-20')?.day).toBe(D);
  expect(nextPlan([event({})], '2026-10-01')).toBeNull();
  // A day that only holds a task gets a quiet mark, and is what comes next.
  expect(isDayTask(task)).toBe(true);
  expect(isDayTask(event({}))).toBe(false);
  expect(isDayTask({ ...task, end: '2026-12-20' })).toBe(false);
  expect(nextPlan([task], '2026-11-20')?.day).toBe(D);
});

test('a calendar’s colour is the same here as on the strip and on the Mac', () => {
  expect(markOf('blue')).toBe('blue');
  expect(markOf('nothing')).toBe('slate');
});
