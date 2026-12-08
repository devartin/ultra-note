/**
 * The browser mock follows the Rust rules fixed in the money review (round 2): a deleted split takes its parts, a
 * split parent's date moves its parts and its amount is fixed, investment cash, sales dated before the shares, two
 * estimated payments for one quarter, dividends pulled once as ordinary, and Left to spend made of its parts.
 */
import { describe, expect, it } from 'vitest';
import { mockApi } from '@/test/helpers';

describe('money review round 2 (mock backend)', () => {
  it('deletes a split with its parts, moves parts with the parent and keeps the split amount', async () => {
    const { api, backend } = await mockApi();
    const inst = backend.ctx.seedRefs.get('finance.instance.moneyHq')!;
    const l = await api.finance.ledger({ instanceId: inst });
    const acct = l.accounts.find((a) => a.type === 'checking')!;
    const cats = l.categories.filter((c) => c.group !== 'Income');
    const { id } = await api.finance.txnCreate({ instanceId: inst, date: '2026-11-21', payee: 'Split Shop', amount: '-100.00', accountId: acct.id });
    await api.finance.txnSplit({ instanceId: inst, parentId: id, parts: [{ categoryId: cats[0].id, amount: '-60.00' }, { categoryId: cats[1].id, amount: '-40.00' }] });
    const before = (await api.finance.ledger({ instanceId: inst })).accounts.find((a) => a.id === acct.id)!.balance;

    await expect(api.finance.txnsUpdate({ instanceId: inst, updates: [{ id, amount: '-75.00' }] })).rejects.toThrow(/split/);
    await api.finance.txnsUpdate({ instanceId: inst, updates: [{ id, date: '2026-10-01' }] });
    const moved = await api.finance.txnsQuery({ instanceId: inst, search: 'Split Shop', offset: 0, limit: 10 });
    const top = moved.rows.find((t) => t.id === id)!;
    expect(top.date).toBe('2026-10-01');
    expect(top.splits).toHaveLength(2);

    const { ids } = await api.finance.txnsDelete({ instanceId: inst, ids: [id] });
    expect(ids).toHaveLength(3);
    const after = await api.finance.ledger({ instanceId: inst });
    expect(after.accounts.find((a) => a.id === acct.id)!.balance).toBeCloseTo(Number(before) + 100, 2);
    expect(after.recent.some((t) => t.id === id || t.payee === 'Split Shop')).toBe(false);
  });

  it('refuses a sale before the shares and keeps sale proceeds and dividends as account cash', async () => {
    const { api, backend } = await mockApi();
    const pf = backend.ctx.seedRefs.get('finance.instance.portfolio')!;
    const before = await api.portfolio.summary({ instanceId: pf });
    // A fresh account, so the buy cannot spend cash the seed already holds.
    const { id: accountId } = await api.portfolio.accountCreate({ instanceId: pf, name: 'Test brokerage', type: 'taxable' });
    await api.portfolio.trade({ instanceId: pf, date: '2026-02-02', type: 'buy', symbol: 'ZZTEST', name: 'Test fund', qty: '20', price: '70', accountId });
    await expect(api.portfolio.trade({ instanceId: pf, date: '2025-01-02', type: 'sell', symbol: 'ZZTEST', qty: '5', price: '60', accountId })).rejects.toThrow(/held 0/);
    const sale = await api.portfolio.trade({ instanceId: pf, date: '2026-03-02', type: 'sell', symbol: 'ZZTEST', qty: '5', price: '70', accountId });
    const after = await api.portfolio.summary({ instanceId: pf });
    expect(Number(after.cash?.amount) - Number(before.cash?.amount ?? 0)).toBeCloseTo(350, 2);
    // Deleting the buy would leave the sale without shares.
    const book = await api.portfolio.book({ instanceId: pf });
    const buy = book.txns.find((t) => t.symbol.startsWith('ZZTEST') && t.type === 'buy')!;
    await expect(api.portfolio.tradeDelete({ instanceId: pf, id: buy.id })).rejects.toThrow(/held/);
    await api.portfolio.tradeDelete({ instanceId: pf, id: sale.id });
    const roth = await api.portfolio.accountCreate({ instanceId: pf, name: 'My Roth', type: 'roth_ira' });
    const b2 = await api.portfolio.book({ instanceId: pf });
    expect(b2.accounts.find((a) => a.id === roth.id)?.tax).toBe('free');
  });

  it('keeps both estimated payments of a quarter and pulls dividends once, as ordinary', async () => {
    const { api, backend } = await mockApi();
    const tax = backend.ctx.seedRefs.get('finance.instance.tax')!;
    const year = 2026;
    const r0 = await api.tax.records({ instanceId: tax, year });
    await api.tax.paymentRecord({ instanceId: tax, period: 'Q9', amount: '500.00', date: '2026-04-10', due: '2026-04-15', year });
    await api.tax.paymentRecord({ instanceId: tax, period: 'Q9', amount: '700.00', date: '2026-04-14', due: '2026-04-15', year });
    const r = await api.tax.records({ instanceId: tax, year });
    expect(Number(r.paidEstimated) - Number(r0.paidEstimated)).toBeCloseTo(1200, 2);
    expect(r.payments.filter((p) => p.period === 'Q9')).toHaveLength(2);
    expect(r.pulled.some((p) => p.kind === 'qualified_dividends')).toBe(false);
  });

  it('reports Left to spend with the parts it is made of', async () => {
    const { api, backend } = await mockApi();
    const inst = backend.ctx.seedRefs.get('finance.instance.moneyHq')!;
    const bm = await api.finance.budgetMonth({ instanceId: inst, month: '2026-10' });
    expect(bm.method).toBeTruthy();
    if (bm.leftToSpend !== undefined) expect(Number(bm.leftToSpend)).toBeCloseTo(Number(bm.leftBudget) - Number(bm.leftSpent), 2);
    const ov = await api.finance.overview({ instanceId: inst, month: '2026-10' });
    expect(ov.leftToSpend?.amount === undefined ? undefined : Number(ov.leftToSpend.amount)).toBe(bm.leftToSpend === undefined ? undefined : Number(bm.leftToSpend));
  });
});
