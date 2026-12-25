import { describe, expect, test } from 'vitest';
import type { ListItem } from '@/features/home/today';
import { rowCap, rowsAtRest } from './rowCap';

const all = { scale: 1, habits: true, money: true, notice: false };
/** The screen between the safe areas and the tab bar. */
const height = { se: 667 - 50, normal: 852 - 59 - 84, max: 932 - 59 - 84 };

describe('rows of Today at rest', () => {
  test('the habits are in the first screenful on every iPhone', () => {
    expect(rowCap({ ...all, height: height.se })).toBe(4);
    expect(rowCap({ ...all, height: height.normal })).toBe(5);
    expect(rowCap({ ...all, height: height.max })).toBe(6);
  });
  test('without habits and money there is room for seven, never more', () => {
    expect(rowCap({ ...all, habits: false, money: false, height: height.max })).toBe(7);
    expect(rowCap({ ...all, habits: false, money: false, height: 2000 })).toBe(7);
  });
  test('a message and larger text take rows, down to three', () => {
    expect(rowCap({ ...all, notice: true, height: height.normal })).toBe(4);
    expect(rowCap({ ...all, scale: 1.5, height: height.se })).toBe(3);
  });
});

test('the event the sentence names is in sight, however short the list is', () => {
  const event = (key: string, at: number, added = false): ListItem => ({ key, kind: 'event', at, added });
  const late = (key: string): ListItem => ({ key, kind: 'task', at: null, late: true });
  const all = [event('on now', 10, true), event('3:30', 15), event('4:00', 16), event('6:30', 18), late('dentist'), late('invoice'), { key: 'bill', kind: 'task', at: null } as ListItem];
  for (const cap of [3, 4, 5, 6]) {
    const { rows, more } = rowsAtRest(all, new Set(), cap);
    const keys = rows.map((r) => r.key);
    expect(keys, `cap ${cap}`).toEqual(expect.arrayContaining(['on now', '3:30', 'dentist']));
    expect(rows.length, `cap ${cap}`).toBeLessThanOrEqual(Math.max(4, cap));
    expect(rows.length + more).toBe(all.length);
  }
});
