/**
 * Mock ↔ desktop budget parity: `crates/emp-finance/tests/fixtures/parity/budget.json` (three months of history, a budget
 * from December, a card payment, a loan payment, an off-budget row and one without a category) through the browser mock.
 * The desktop runs the same file through its command bodies (`src-tauri/src/commands/finance/edit.rs`, `budget_parity`).
 */
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { mockApi } from '@/test/helpers';
import type { Id } from '@/backend/types';
import { provisionMoneyHq } from './seed/finance';

interface Fixture {
  today: string;
  accounts: { name: string; type: string; opening: string }[];
  transactions: { date: string; account: string; amount: string; payee: string; category?: string; transferTo?: string }[];
  assignments: { month: string; category: string; amount: string }[];
  expect: Record<string, { toBeAssigned: string; uncategorizedOut: string; available: Record<string, string> }>;
}

const fx = JSON.parse(readFileSync(new URL('../../../crates/emp-finance/tests/fixtures/parity/budget.json', import.meta.url), 'utf8')) as Fixture;
const m2 = (s: string | undefined) => Number(s ?? '0').toFixed(2);

describe('budget parity with the desktop', () => {
  it('gives the figures worked out by hand', async () => {
    const { api, backend } = await mockApi({ freeze: Date.parse(`${fx.today}T15:30:00Z`) });
    const instanceId = 'budget-parity';
    provisionMoneyHq(backend.ctx, { instanceId, parentId: null, sample: false, workspaceId: backend.ctx.workspaceId() });
    const acct = new Map<string, Id>();
    for (const a of fx.accounts) acct.set(a.name, (await api.finance.accountCreate({ instanceId, ...a })).id);
    const cats = new Map((await api.finance.ledger({ instanceId })).categories.map((c) => [c.name, c.id]));
    for (const t of fx.transactions) {
      const { id } = await api.finance.txnCreate({ instanceId, date: t.date, payee: t.payee, amount: t.amount, accountId: acct.get(t.account)!, categoryId: t.category ? cats.get(t.category) : undefined });
      if (t.transferTo) expect(await api.finance.txnLinkTransfer({ instanceId, id, accountId: acct.get(t.transferTo)! })).toMatchObject({ created: true });
    }
    for (const a of fx.assignments) await api.finance.budgetAssignMany({ instanceId, month: a.month, items: [{ categoryId: cats.get(a.category)!, amount: a.amount }] });
    const got: Fixture['expect'] = {};
    for (const [month, want] of Object.entries(fx.expect)) {
      const b = await api.finance.budgetMonth({ instanceId, month });
      const available = Object.fromEntries(Object.keys(want.available).map((n) => [n, m2(b.categories.find((c) => c.categoryId === cats.get(n))?.available)]));
      got[month] = { toBeAssigned: m2(b.toBeAssigned), uncategorizedOut: m2(b.uncategorizedOut), available };
    }
    expect(got).toEqual(fx.expect);
  });

  it('has nothing to assign in the plans that don’t give every dollar a job, as desktop', async () => {
    const { api, backend } = await mockApi({ freeze: Date.parse('2026-12-24T15:30:00Z') });
    const instanceId = 'budget-503020';
    provisionMoneyHq(backend.ctx, { instanceId, parentId: null, sample: false, workspaceId: backend.ctx.workspaceId() }).method = 'fifty_thirty_twenty';
    const accountId = (await api.finance.accountCreate({ instanceId, name: 'Main', type: 'checking', opening: '5000' })).id;
    await api.finance.txnCreate({ instanceId, date: '2026-12-01', payee: 'Employer', amount: '3000', accountId });
    const b = await api.finance.budgetMonth({ instanceId, month: '2026-12' });
    expect(b.method).toBe('fifty_thirty_twenty');
    expect(m2(b.toBeAssigned)).toBe('0.00');
  });
});
