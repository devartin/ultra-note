import { describe, expect, test } from 'vitest';
import { editMovesRow, findRow, groupedRows, groupStarts } from './tableRows';

const groups = [
  { key: 'lead', ids: ['a', 'b'] },
  { key: 'won', ids: ['c', 'd'] },
  { key: 'lost', ids: ['a', 'e'] },
];

describe('the rows of a grouped table', () => {
  test('a folded group and a hidden group draw nothing, so row 0 is the first row on screen', () => {
    expect(groupedRows(groups, ['lead'])[0]).toEqual({ id: 'c', group: 'won' });
    expect(groupedRows(groups, ['h:lead'])[0]).toEqual({ id: 'c', group: 'won' });
    expect(groupedRows(groups, []).map((r) => r.id)).toEqual(['a', 'b', 'c', 'd', 'a', 'e']);
  });

  test('each open group starts where its first row is drawn', () => {
    expect([...groupStarts(groupedRows(groups, ['won']))]).toEqual([['lead', 0], ['lost', 2]]);
  });
});

describe('the cursor follows its row', () => {
  const rows = groupedRows(groups, []);
  test('a row in two groups is found in the one it was picked in', () => {
    expect(findRow(rows, { id: 'a', group: 'lost', index: 0 })).toBe(4);
    expect(findRow(rows, { id: 'a', group: 'lead', index: 4 })).toBe(0);
  });
  test('a row that changed group is found there', () => {
    expect(findRow(rows, { id: 'd', group: 'lead', index: 1 })).toBe(3);
  });
  test('a row that is not drawn is nowhere, never the row at its old place', () => {
    expect(findRow(groupedRows(groups, ['won']), { id: 'c', group: 'won', index: 2 })).toBe(-1);
    expect(findRow(rows, { id: null, index: 2 })).toBe(-1);
  });
});

test('which edits can move a row', () => {
  const view = { sorts: [{ prop: 'value', dir: 'desc' as const }], filter: { and: [{ prop: 'stage', op: 'neq' as const, value: 'x' }] }, groupBy: { prop: 'owner' } };
  expect(['value', 'stage', 'owner', 'notes'].map((p) => editMovesRow(view, p))).toEqual([true, true, true, false]);
  expect(editMovesRow({ sorts: [{ prop: '$updated', dir: 'desc' }] }, 'notes')).toBe(true);
});
