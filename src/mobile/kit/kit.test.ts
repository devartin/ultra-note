/** The kit's arithmetic: which rows a list renders, and what an amount field makes of what is typed. */
import { describe, expect, test } from 'vitest';
import { parseAmountText } from './Fields';
import { windowFor } from './VirtualList';
import { Velocity } from './drag';

describe('windowFor', () => {
  test('never more than 40 rows, always the visible ones, for any place in 20,000', () => {
    for (const [view, row] of [
      [667, 48],
      [932, 48],
      [852, 62],
      [932, 93],
    ])
      for (let top = 0; top < 20_000 * row; top += 7919) {
        const { first, last } = windowFor(top, view, row, 20_000);
        expect(last - first + 1).toBeLessThanOrEqual(40);
        expect(first).toBeLessThanOrEqual(Math.floor(top / row));
        expect(last).toBeGreaterThanOrEqual(Math.min(19_999, Math.floor((top + view) / row)));
      }
  });
  test('short and empty lists', () => {
    expect(windowFor(0, 800, 48, 0)).toEqual({ first: 0, last: -1 });
    expect(windowFor(0, 800, 48, 1)).toEqual({ first: 0, last: 0 });
    expect(windowFor(-60, 800, 48, 5)).toEqual({ first: 0, last: 4 });
  });
});

describe('amounts', () => {
  const us = (s: string) => parseAmountText(s, 2, '.')?.value;
  const de = (s: string) => parseAmountText(s, 2, ',')?.value;
  test('either separator, whatever the region', () => {
    expect(us('12.50')).toBe('12.50');
    expect(us('12,50')).toBe('12.50');
    expect(us('1,234.5')).toBe('1234.5');
    expect(us('1,234')).toBe('1234');
    expect(de('1.234,5')).toBe('1234.5');
    expect(de('1.234')).toBe('1234');
    expect(de('12,5')).toBe('12.5');
  });
  test('on the way to a number it keeps what was typed', () => {
    expect(parseAmountText('12,', 2, ',')).toEqual({ text: '12,', value: '12' });
    expect(parseAmountText('', 2, '.')).toEqual({ text: '', value: '' });
    expect(parseAmountText('.5', 2, '.')).toEqual({ text: '.5', value: '0.5' });
    expect(parseAmountText('007', 2, '.')?.value).toBe('7');
  });
  test('no more digits than the currency has, and nothing that is not a number', () => {
    expect(us('9.999')).toBe('9.99');
    expect(parseAmountText('150.5', 0, '.')?.value).toBe('150');
    expect(us('−$4.50')).toBe('-4.50');
    expect(us('4.5a')).toBeUndefined();
  });
});

test('a finger that rested before it lifted has no speed', () => {
  const v = new Velocity();
  for (let i = 0; i < 10; i++) v.add(i * 10, i * 16);
  expect(v.at(150)).toBeCloseTo(10 / 16, 2);
  expect(v.at(400)).toBe(0);
});
