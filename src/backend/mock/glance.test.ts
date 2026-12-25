/**
 * Mock `finance_glance` and the decimal totals the backend now sums (3c perf M2, P2-13): the same figures Home and
 * the Money screens used to compute in TypeScript, from the demo seed.
 */
import { describe, expect, it } from 'vitest';
import { mockApi } from '@/test/helpers';
import { isIncomeGroup, isSavingGroup } from '../figures';

const NOW = Date.parse('2026-11-26T15:30:00Z');

describe('finance_glance (mock)', () => {
  it('matches the overview it is made from', async () => {
    const { api, backend } = await mockApi({ freeze: NOW });
    const hq = backend.ctx.seedRefs.get('finance.instance.moneyHq')!;
    const g = await api.finance.glance({ instanceId: hq });
    const o = await api.finance.overview({ instanceId: hq, month: '2026-11' });
    expect(g.stale).toBe(false);
    expect(g.month).toBe('2026-11');
    expect(g.currency).toBe(o.netWorth.currency);
    let assigned = 0;
    let spent = 0;
    for (const b of o.budget) {
      if (isIncomeGroup(b.group) || isSavingGroup(b.group)) continue;
      assigned += Math.round(Number(b.assigned.amount) * 100);
      spent -= Math.round(Number(b.activity.amount) * 100);
    }
    // Spending without a category is spent too.
    const uncategorized = Math.round(Number(o.uncategorizedOut?.amount) * 100);
    expect(uncategorized).toBeGreaterThan(0);
    if (assigned > 0) expect(Math.round(Number(g.left) * 100)).toBe(assigned - spent - uncategorized);
    else expect(g.left).toBeUndefined();
    // Home's bar is what went out of a budget that is `left + spent` (Rust `glance_spent`).
    if (assigned > 0) expect(Math.round((Number(g.left) + Number(g.spent)) * 100)).toBe(assigned);
    expect(['review', 'categorise']).toContain(g.reviewKind);
    expect(g.toReview).toBeGreaterThanOrEqual(0);
    if (g.alert) expect(Number(g.alert.amount)).toBeGreaterThan(0);
  });

  it('sums budget, recurring, goal and holding totals in cents', async () => {
    const { api, backend } = await mockApi({ freeze: NOW });
    const hq = backend.ctx.seedRefs.get('finance.instance.moneyHq')!;
    const bm = await api.finance.budgetMonth({ instanceId: hq, month: '2026-11' });
    const cents = (s: string | undefined) => Math.round(Number(s ?? 0) * 100);
    const lines = bm.categories.reduce((a, c) => a + cents(c.assigned), 0);
    expect(cents(bm.totals?.assigned)).toBe(lines);
    expect((bm.groups ?? []).reduce((a, g) => a + cents(g.assigned), 0)).toBe(lines);
    const l = await api.finance.ledger({ instanceId: hq });
    expect(l.totals).toBeDefined();
    expect(cents(l.totals?.goalsTarget)).toBe(l.goals.reduce((a, g) => a + cents(g.target), 0));
    expect(cents(l.totals?.goalsSaved)).toBeLessThanOrEqual(cents(l.totals?.goalsTarget));
    const pf = backend.ctx.seedRefs.get('finance.instance.portfolio')!;
    const s = await api.portfolio.summary({ instanceId: pf });
    expect(cents(s.totalCost?.amount)).toBe(s.holdings.reduce((a, h) => a + cents(h.costBasis.amount), 0));
  });
});
