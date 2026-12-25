/** Opening a repeat and pressing Save changes nothing nobody changed (power-day#1). */
import { describe, expect, test } from 'vitest';
import { readRepeat, writeRepeat } from './repeatRule';

describe('the repeat editor', () => {
  test.each([
    'FREQ=DAILY;INTERVAL=2;UNTIL=20270301',
    'FREQ=MONTHLY;BYDAY=-1FR',
    'FREQ=MONTHLY;BYMONTHDAY=1,15',
    'FREQ=MONTHLY;INTERVAL=3;BYMONTHDAY=-1;UNTIL=20271231',
    'FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH',
    'FREQ=WEEKLY;BYDAY=MO;COUNT=10',
    'FREQ=YEARLY',
  ])('%s is saved as it was', (rule) => {
    expect(writeRepeat(readRepeat(rule))).toBe(rule);
  });
  test('another frequency leaves the days of the old one behind, and the end stays', () => {
    const f = readRepeat('FREQ=MONTHLY;BYDAY=-1FR;UNTIL=20270301');
    expect(writeRepeat({ ...f, freq: 'DAILY' }, f.freq)).toBe('FREQ=DAILY;UNTIL=20270301');
    expect(writeRepeat({ ...f, until: '' })).toBe('FREQ=MONTHLY;BYDAY=-1FR');
  });
  test('nothing yet: weekly', () => {
    expect(readRepeat(undefined)).toEqual({ freq: 'WEEKLY', interval: 1, byDay: [], until: '', kept: '' });
  });
});
