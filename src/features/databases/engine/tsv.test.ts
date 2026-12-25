import { describe, expect, test } from 'vitest';
import { linesForSelection, parseTsv, toTsv } from './tsv';

test('a copied table comes back as it was', () => {
  const rows = [['Name', 'Note'], ['Ann', 'two\nlines'], ['"quoted" title', 'a\tb'], ['', 'plain "inside"']];
  expect(parseTsv(toTsv(rows))).toEqual(rows);
});

test('text from spreadsheets and lists', () => {
  expect(parseTsv('a\tb\r\nc\td\r\n')).toEqual([['a', 'b'], ['c', 'd']]);
  expect(parseTsv('one\ntwo\n\nfour')).toEqual([['one'], ['two'], [''], ['four']]);
  expect(parseTsv('"5" disk\n6')).toEqual([['"5" disk'], ['6']]);
  expect(parseTsv('')).toEqual([['']]);
});

describe('pasting into selected rows', () => {
  const plan = (h: number, w: number, rows: number) => {
    const p = linesForSelection(h, w, rows);
    return [Array.from({ length: p.used }, (_, i) => p.line(i)), p.leftOut];
  };
  test('one value fills every selected row', () => expect(plan(1, 1, 5)).toEqual([[0, 0, 0, 0, 0], 0]));
  test('a line for each row', () => expect(plan(5, 2, 5)).toEqual([[0, 1, 2, 3, 4], 0]));
  test('fewer lines than rows start at the first', () => expect(plan(3, 1, 5)).toEqual([[0, 1, 2], 0]));
  test('more lines than rows are left out, never added', () => expect(plan(7, 1, 5)).toEqual([[0, 1, 2, 3, 4], 2]));
  test('one line of several values goes to the first row only', () => expect(plan(1, 3, 5)).toEqual([[0], 0]));
});
