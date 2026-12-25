import { describe, expect, test } from 'vitest';
import type { CellValue, Property, RowDTO } from '@/backend/types';
import { selectionTotals } from './selectionTotals';

const prop = (id: string, type: Property['type'], config = {}) => ({ id, name: id, type, config }) as Property;
const row = (id: string, values: Record<string, CellValue>) => ({ id, values, rev: 1, sortKey: id, createdAt: 0, updatedAt: 0, hasBody: false }) as RowDTO;
const money = (v: string, cur = 'USD'): CellValue => ({ t: 'money', v, cur });
const props = [prop('deal', 'money', { currency: 'USD', decimals: 0 }), prop('hours', 'number'), prop('note', 'text')];
const rows = [
  row('a', { deal: money('210000'), hours: { t: 'number', v: 2 } }),
  row('b', { deal: money('180000'), hours: { t: 'number', v: 4 } }),
  row('c', { deal: money('0.1'), hours: { t: 'number', v: null } }),
];

describe('the totals of the selected rows', () => {
  test('a column keeps its own calculation', () => expect(selectionTotals(rows, props, { hours: 'avg' }).hours).toEqual({ fn: 'avg', text: '3' }));
  test('numbers and money without one show their sum, other columns nothing', () => {
    const t = selectionTotals(rows.slice(0, 2), props, {});
    expect(t.deal).toEqual({ fn: 'sum', text: '$390,000' });
    expect(t.hours).toEqual({ fn: 'sum', text: '6' });
    expect(t.note).toBeUndefined();
  });
  test('several currencies are never added up', () => expect(selectionTotals([...rows, row('d', { deal: money('5', 'EUR') })], props, { deal: 'sum' }).deal.text).toBe('Mixed currencies'));
});
