/**
 * Fix round 1 (finance lane), browser mock: the same rules as Rust.
 *   - walk-enc#2: a transaction's payee, amount, date and account are edited in place, and the edit undone; a new
 *     spelling of a payee (capitals only) shows on all of its transactions (fix1 review).
 *   - walk-enc#7: Home's glance names nothing "over budget" while nothing is assigned.
 *   - K7: market search falls back to the securities already in Investments, offline too, in the portfolio's
 *     currency, and validates its limit as Rust does (fix1 review).
 */
import { describe, expect, it } from 'vitest';
import { mockApi } from '@/test/helpers';

describe('fix1 finance (mock backend)', () => {
  it('edits a transaction in place and puts it back', async () => {
    const { api, backend } = await mockApi();
    const inst = backend.ctx.seedRefs.get('finance.instance.moneyHq')!;
    const l = await api.finance.ledger({ instanceId: inst });
    const checking = l.accounts.find((a) => a.type === 'checking')!;
    const other = l.accounts.find((a) => a.id !== checking.id && a.currency === checking.currency && !a.closed)!;
    const bal = async (id: string) => Number((await api.finance.ledger({ instanceId: inst })).accounts.find((a) => a.id === id)!.balance);
    const [c0, o0] = [await bal(checking.id), await bal(other.id)];
    const { id } = await api.finance.txnCreate({ instanceId: inst, date: '2026-11-20', payee: 'pingo doce', amount: '-42.80', accountId: checking.id });
    expect(await bal(checking.id)).toBeCloseTo(c0 - 42.8, 2);

    await api.finance.txnsUpdate({ instanceId: inst, updates: [{ id, payee: '  Pingo Doce ', amount: '-24.80', date: '2026-11-19', accountId: other.id }] });
    const row = async () => (await api.finance.txnsQuery({ instanceId: inst, search: 'Pingo', offset: 0, limit: 10 })).rows.find((t) => t.id === id)!;
    const t = await row();
    expect([t.payee, Number(t.amount), t.date, t.accountId]).toEqual(['Pingo Doce', -24.8, '2026-11-19', other.id]);
    expect(await bal(checking.id)).toBeCloseTo(c0, 2);
    expect(await bal(other.id)).toBeCloseTo(o0 - 24.8, 2);

    // The undo is the inverse patch.
    await api.finance.txnsUpdate({ instanceId: inst, updates: [{ id, payee: 'pingo doce', amount: '-42.80', date: '2026-11-20', accountId: checking.id }] });
    const back = await row();
    expect([back.payee, Number(back.amount), back.date, back.accountId]).toEqual(['pingo doce', -42.8, '2026-11-20', checking.id]);
    expect(await bal(other.id)).toBeCloseTo(o0, 2);

    // A new spelling of the same payee (capitals only) shows, on every transaction of that payee, as in Rust (fix1
    // review: Rust kept showing the Payees row's old spelling).
    const { id: second } = await api.finance.txnCreate({ instanceId: inst, date: '2026-11-18', payee: 'Pingo Doce', amount: '-5', accountId: checking.id });
    const named0 = (await api.finance.txnsQuery({ instanceId: inst, search: 'pingo', offset: 0, limit: 10 })).rows.find((t) => t.id === second)!.payee;
    expect(named0, 'a known payee keeps its spelling, as in Rust').toBe('pingo doce');
    await api.finance.txnsUpdate({ instanceId: inst, updates: [{ id, payee: 'PINGO DOCE' }] });
    const named = async (tid: string) => (await api.finance.txnsQuery({ instanceId: inst, search: 'pingo', offset: 0, limit: 10 })).rows.find((t) => t.id === tid)!.payee;
    expect([await named(id), await named(second)]).toEqual(['PINGO DOCE', 'PINGO DOCE']);
    await api.finance.txnsUpdate({ instanceId: inst, updates: [{ id, payee: 'pingo doce' }] });
    expect(await named(id)).toBe('pingo doce');
    await api.finance.txnsDelete({ instanceId: inst, ids: [second] });

    await expect(api.finance.txnsUpdate({ instanceId: inst, updates: [{ id, payee: '   ' }] })).rejects.toThrow();
    await expect(api.finance.txnsUpdate({ instanceId: inst, updates: [{ id, accountId: 'nope' }] })).rejects.toThrow(/account/);
  });

  it('calls nothing over budget while nothing is assigned', async () => {
    const { api, backend } = await mockApi();
    const inst = backend.ctx.seedRefs.get('finance.instance.moneyHq')!;
    const month = (await api.finance.glance({ instanceId: inst })).month;
    const o = await api.finance.overview({ instanceId: inst, month });
    // Clear every assignment this month, then overspend a category.
    const assigned = o.budget.filter((b) => Number(b.assigned.amount) !== 0);
    if (assigned.length) await api.finance.budgetAssignMany({ instanceId: inst, month, items: assigned.map((b) => ({ categoryId: b.categoryId, amount: '0' })) });
    const l = await api.finance.ledger({ instanceId: inst });
    const cat = l.categories.find((c) => c.group !== 'Income' && !/sav/i.test(c.group))!;
    const acct = l.accounts.find((a) => a.type === 'checking')!;
    await api.finance.txnCreate({ instanceId: inst, date: `${month}-02`, payee: 'Corner Cafe', amount: '-12.50', accountId: acct.id, categoryId: cat.id });
    const g = await api.finance.glance({ instanceId: inst });
    expect(g.left).toBeUndefined();
    expect(g.alert?.kind).not.toBe('over');
  });

  it('finds the securities already in Investments when the market list has no match, and offline', async () => {
    const { api, backend } = await mockApi();
    const pf = backend.ctx.seedRefs.get('finance.instance.portfolio')!;
    const { id: accountId } = await api.portfolio.accountCreate({ instanceId: pf, name: 'Search test', type: 'taxable' });
    await api.portfolio.trade({ instanceId: pf, date: '2026-02-02', type: 'buy', symbol: 'ZQXFUND', name: 'Zq Example Fund', qty: '3', price: '10', accountId });
    const byTicker = await api.market.search({ q: 'zqx', limit: 10, reqId: 1 });
    expect(byTicker.results.map((r) => r.symbol.split(':')[0])).toContain('ZQXFUND');
    const byName = await api.market.search({ q: 'example fund', limit: 10, reqId: 2 });
    expect(byName.results.some((r) => r.symbol.startsWith('ZQXFUND'))).toBe(true);

    await api.network.setOffline({ offline: true });
    const offline = await api.market.search({ q: 'ZQX', limit: 10, reqId: 3 });
    expect(offline.results.map((r) => r.symbol.split(':')[0])).toEqual(['ZQXFUND']);
    await expect(api.market.search({ q: 'nothing-like-this', limit: 10, reqId: 4 })).rejects.toThrow();
    // As Rust: each result in the portfolio's currency (the workspace's base currency), and a limit outside 1–50 is
    // refused, not clamped (fix1 review).
    await api.settings.setVault({ patch: { baseCurrency: 'EUR' } });
    expect((await api.market.search({ q: 'ZQX', limit: 10, reqId: 5 })).results[0].currency).toBe('EUR');
    await api.network.setOffline({ offline: false });
    await expect(api.market.search({ q: 'ZQX', limit: 0, reqId: 6 })).rejects.toThrow(/1–50/);
    await expect(api.market.search({ q: 'ZQX', limit: 51, reqId: 7 })).rejects.toThrow(/1–50/);
    await expect(api.market.search({ q: 'x'.repeat(513), limit: 5, reqId: 8 })).rejects.toThrow(/512/);
  });
});
