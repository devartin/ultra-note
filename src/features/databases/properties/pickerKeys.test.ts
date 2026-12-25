import { describe, expect, test } from 'vitest';
import { enterOn, startLine } from './pickerKeys';

const ids = ['lead', 'won', 'lost'];
/** Enter opens the picker, Enter again: what happens. */
const twice = (value: string[], several: boolean) => enterOn(ids[startLine(ids, value, { several, typed: false })], value, several);

describe('Enter twice on a cell with a picker', () => {
  test('leaves a cell that has a value as it is', () => {
    expect(twice(['won'], false)).toBe('close');
    expect(twice(['lead'], false)).toBe('close');
    expect(twice(['won', 'lost'], true)).toBe('close');
  });
  test('picks the first option when the cell is empty', () => {
    expect(startLine(ids, [], { several: false, typed: false })).toBe(0);
    expect(twice([], false)).toBe('pick');
  });
  test('typed text goes to the first match', () => {
    expect(startLine(['won'], ['lead'], { several: false, typed: true })).toBe(0);
    expect(enterOn('won', ['lead'], false)).toBe('pick');
    expect(enterOn('won', ['lead'], true)).toBe('pick');
  });
  test('a value whose option is gone does not jump past the list', () => {
    expect(startLine(ids, ['deleted'], { several: false, typed: false })).toBe(0);
  });
});
