/** Searching looks everywhere, and an empty list says what was looked for (P1: "Rent" answered "Nothing to review"). */
import { describe, expect, it } from 'vitest';
import { emptyText, monthDays, shownFilter, type TxnScope } from './txnView';

const scope = (p: Partial<TxnScope>): TxnScope => ({ filter: 'review', search: '', month: null, categoryId: null, ...p });

describe('the transactions list', () => {
  it('leaves the lane while something is looked for, and comes back to it', () => {
    expect(shownFilter(scope({}))).toBe('review');
    expect(shownFilter(scope({ search: 'Rent' }))).toBe('all');
    expect(shownFilter(scope({ filter: 'uncategorized', categoryId: 'c1' }))).toBe('all');
    // "Uncategorised in November" is a question a figure asks: a month alone keeps the lane.
    expect(shownFilter(scope({ filter: 'uncategorized', month: '2026-11' }))).toBe('uncategorized');
    // A filter that says what kind of money is a question of its own: income named "Acme" stays income.
    expect(shownFilter(scope({ filter: 'income', search: 'Acme' }))).toBe('income');
  });
  it('names the search before the lane', () => {
    expect(emptyText(scope({ search: 'Rent' }), undefined)).toEqual({ title: 'No transactions match “Rent”', clear: true });
    expect(emptyText(scope({ search: 'Rent', month: '2026-10' }), 'Groceries').title).toBe('No transactions match “Rent” in Groceries in Oct 2026');
    expect(emptyText(scope({ month: '2026-10', categoryId: 'c' }), 'Groceries')).toEqual({ title: 'No transactions in Groceries in Oct 2026', clear: true });
    expect(emptyText(scope({}), undefined)).toEqual({ title: 'Nothing to review', clear: false });
  });
  it('covers whole months', () => {
    expect(monthDays('2028-02')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(monthDays('2026-12')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
  });
});
