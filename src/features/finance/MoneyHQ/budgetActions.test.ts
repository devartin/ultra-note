/** Budget's buttons fill what is short; they never undo what you did (P1). */
import { describe, expect, it } from 'vitest';
import { savingsBar, toCover, toEmpty, toTargets, undoOf, type BudgetRow } from './budgetActions';
import type { GoalRow } from './ledger';

const row = (id: string, p: Partial<BudgetRow>): BudgetRow => ({ id, name: id, target: 0, rollover: false, assigned: 0, activity: 0, available: 0, carry: 0, ...p });

describe('budget actions', () => {
  it('raise to the target, and leave more than the target alone', () => {
    const rows = [row('utilities', { target: 160, assigned: 162.37 }), row('dining', { target: 320, assigned: 300 }), row('gym', { assigned: 0 }), row('rent', { target: 2150, assigned: 2150 })];
    expect(toTargets(rows)).toEqual([{ categoryId: 'dining', amount: '320.00' }]);
  });

  it('covering overspending and then filling targets do not fight', () => {
    const utilities = row('utilities', { target: 160, assigned: 160, activity: -162.37, available: -2.37 });
    const cover = toCover([utilities]);
    expect(cover).toEqual([{ categoryId: 'utilities', amount: '162.37' }]);
    expect(toTargets([{ ...utilities, assigned: 162.37, available: 0 }])).toEqual([]);
  });

  it('copy amounts only into categories without one, and undo puts back what was there', () => {
    const rows = [row('rent', { assigned: 2000 }), row('food', {})];
    const items = toEmpty(rows, new Map([['rent', 1900], ['food', 412.337], ['gone', 5]]));
    expect(items).toEqual([{ categoryId: 'food', amount: '412.34' }]);
    expect(undoOf(rows, [...items, { categoryId: 'rent', amount: '1.00' }])).toEqual([{ categoryId: 'food', amount: '0.00' }, { categoryId: 'rent', amount: '2000.00' }]);
  });

  it('a savings row shows a bar only when it means something', () => {
    const goals = [{ name: 'Car replacement', target: 9000, saved: 2150, accountId: null } as GoalRow];
    const saved = (g: GoalRow) => g.saved;
    expect(savingsBar(row('Investing', { assigned: 500, activity: -500 }), goals, saved)).toEqual({ spent: 500, budget: 500, kind: 'paid' });
    expect(savingsBar(row('car replacement', { assigned: 150, available: 2150 }), goals, saved)).toEqual({ spent: 2150, budget: 9000, kind: 'goal' });
    expect(savingsBar(row('Emergency fund', { assigned: 25, available: 25 }), goals, saved)).toBeNull();
  });
});
