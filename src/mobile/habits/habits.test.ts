import { describe, expect, test } from 'vitest';
import type { HabitView } from '@/backend/types';
import { inDayOrder, markOf, partOf, streakLine, streakWords, weekMarks } from './data';
import { stepOf } from './HabitAmountSheet';
import { habitGlyph, habitHue } from './tint';

const habit = (h: Partial<HabitView>): HabitView => ({ id: 'h', name: 'Read', type: 'yes_no', schedule: 'daily', perWeek: 3, everyN: null, time: 'anytime', target: null, unit: '', cue: '', due: true, weekDone: 0, today: null, streak: 0, best: 0, rate30: 0, heat: [], ...h });

describe('the week under a habit', () => {
  // Thursday, November 26; the week starts on Monday: Mon done, Tue missed, Wed not scheduled, today open.
  const h = habit({ heat: [5, 5, 5, 1, 0, 1] });
  test('seven days from the first day of the week; days to come are only a dot', () => {
    expect(weekMarks(h, '2026-11-26', 1)).toEqual(['done', 'missed', 'off', 'open', 'ahead', 'ahead', 'ahead']);
  });
  test('today follows the tick, not the strip that is a moment behind', () => {
    const now = habit({ heat: [5, 1], today: { rowId: 'r', status: 'done', value: null } });
    expect(markOf(now, 1)).toBe('done');
    expect(markOf({ ...now, today: null, heat: [5, 5] }, 1)).toBe('open');
    expect(markOf({ ...now, today: { rowId: 'r', status: 'partial', value: 2 } }, 1)).toBe('part');
  });
});

test('a missed day that did not end the streak is not drawn as a hole', () => {
  const h = habit({ heat: [5, 5, 1, 5, 1, 1], streak: 3 });
  const grace = 'never_miss_twice' as const;
  expect(markOf(h, 2, grace)).toBe('forgiven');
  // Yesterday, with today still open: the streak runs on.
  expect(markOf(h, 4, grace)).toBe('forgiven');
  expect(markOf({ ...h, streak: 0 }, 4, grace)).toBe('missed');
  expect(markOf(h, 2, 'strict')).toBe('missed');
  expect(markOf(habit({ heat: [5, 1, 1, 5], streak: 1 }), 1, grace)).toBe('missed');
});

test('streaks in words', () => {
  expect(streakLine(habit({ streak: 12 }))).toBe('12 day streak');
  expect(streakLine(habit({ streak: 3, schedule: 'x_per_week' }))).toBe('3 week streak');
  expect(streakLine(habit({ streak: 4, schedule: 'weekdays' }))).toBe('4 in a row');
  expect(streakLine(habit({}))).toBe('');
  expect(streakWords(habit({ streak: 1 }))).toBe('1 day');
  expect(streakWords(habit({ streak: 12 }))).toBe('12 days');
  expect(streakWords(habit({ streak: 3, schedule: 'x_per_week' }))).toBe('3 weeks');
  expect(streakWords(habit({ streak: 4, schedule: 'weekdays' }))).toBe('4 in a row');
  expect(streakWords(habit({}))).toBe('');
});

test('one press adds a glass, five minutes, or a round number of steps', () => {
  expect(stepOf(habit({ type: 'quantity', target: 8 }))).toBe(1);
  expect(stepOf(habit({ type: 'duration', target: 20 }))).toBe(5);
  expect(stepOf(habit({ type: 'count', target: 8000 }))).toBe(500);
  expect(stepOf(habit({ type: 'count', target: 10000 }))).toBe(1000);
  expect(stepOf(habit({ type: 'quantity', target: null }))).toBe(1);
});

test('the list follows the day, and keeps the app’s order inside a part of it', () => {
  const list = [habit({ id: 'a', time: 'evening' }), habit({ id: 'b', time: 'morning' }), habit({ id: 'c', time: 'anytime' }), habit({ id: 'd', time: 'morning' })];
  expect(inDayOrder(list).map((h) => h.id)).toEqual(['b', 'd', 'a', 'c']);
});

test('a habit keeps its colour: the one chosen, else its icon’s, else a steady one', () => {
  expect(habitHue(habit({ icon: { t: 'lucide', v: 'book-open', color: 'red' } as HabitView['icon'] }))).toBe('coral');
  expect(habitHue(habit({ icon: { t: 'lucide', v: 'book-open' } as HabitView['icon'] }))).toBe('green');
  expect(habitHue(habit({ name: 'Water' }))).toBe('blue');
  expect(habitHue(habit({ id: 'x', name: 'Call Mum' }))).toBe(habitHue(habit({ id: 'x', name: 'Other' })));
});

test('two glasses of eight is begun, not done', () => {
  expect(partOf(habit({ target: 8, today: { rowId: 'r', status: 'partial', value: 2 } }))).toBe('2 of 8');
  expect(partOf(habit({ target: 8, today: { rowId: 'r', status: 'done', value: 8 } }))).toBeUndefined();
  expect(partOf(habit({}))).toBeUndefined();
});

test('a habit without an icon takes the one its name suggests, else its first letter', () => {
  expect(habitGlyph(habit({ name: 'Water' }))).toBe('droplet');
  expect(habitGlyph(habit({ name: 'Read in bed' }))).toBe('book-open');
  expect(habitGlyph(habit({ name: 'Journal before bed' }))).toBe('pen-line');
  expect(habitGlyph(habit({ name: 'Call Mum' }))).toBeUndefined();
  expect(habitGlyph(habit({ name: 'Water', icon: { t: 'lucide', v: 'sprout' } as HabitView['icon'] }))).toBe('sprout');
});
