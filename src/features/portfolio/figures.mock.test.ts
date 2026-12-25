/**
 * Investments' figures in the preview, held to what the desktop engine answers for the same book
 * (`crates/emp-finance/src/portfolio`, `src-tauri/src/commands/portfolio.rs`): the first days of a portfolio, a
 * holding without a price, reinvested dividends, positions already owned, one fund in two accounts, and a rebalance
 * that a workplace plan can carry out.
 */
import { describe, expect, it } from 'vitest';
import { mockApi } from '@/test/helpers';
import type { Id } from '@/backend/types';
import { priceIn } from './data';

const TODAY = '2026-11-26';

async function fresh(accounts: { name: string; type: string; taxTreatment: string }[] = [{ name: 'Brokerage', type: 'taxable', taxTreatment: 'taxable' }], answers: Record<string, unknown> = {}) {
  const { api, backend } = await mockApi({ seed: 'empty' });
  await api.vault.create({ profile: 'standard', autoLock: { idleMinutes: 15, onSleep: true, onScreenLock: true, onBlurMinutes: null, maxSessionHours: null } });
  const [ws] = await api.workspace.list();
  const { instanceId } = await (await api.lifeapp.install({ appId: 'portfolio', answers: { accounts: accounts.map((a) => ({ ...a, broker: '', currency: 'USD' })), ...answers }, mode: 'quick', disabledKeys: [], workspaceId: ws.id, sampleData: false })).result;
  const book = () => api.portfolio.book({ instanceId });
  const ids = Object.fromEntries((await book()).accounts.map((a) => [a.name, a.id])) as Record<string, Id>;
  const trade = (t: { date?: string; type: 'buy' | 'sell' | 'dividend' | 'reinvest' | 'deposit' | 'opening'; symbol?: string; qty?: string; price?: string; amount?: string; account?: string; assetClass?: string }) => {
    const { account = accounts[0].name, date = TODAY, ...rest } = t;
    return api.portfolio.trade({ instanceId, date, accountId: ids[account], ...rest });
  };
  const summary = () => api.portfolio.summary({ instanceId });
  const n = (m: { amount: string } | undefined) => Number(m?.amount ?? NaN);
  return { api, backend, instanceId, ids, book, trade, summary, n };
}

describe('the first days of a portfolio', () => {
  it('has no yearly return on the day of the first buy, and says when it began', async () => {
    const f = await fresh();
    expect((await f.summary()).since).toBeUndefined();
    await f.trade({ type: 'buy', symbol: 'EMPX', qty: '10', price: '200' });
    const s = await f.summary();
    expect(s.xirrAll, 'was +1000% a year').toBeUndefined();
    expect(s.xirrYtd).toBeUndefined();
    expect(s.since).toBe(TODAY);
    const perf = await f.api.portfolio.performance({ instanceId: f.instanceId, range: 'ytd' });
    expect(perf.xirr).toBeUndefined();
  });
  it('its chart starts with the first trade, whatever the range', async () => {
    const f = await fresh();
    await f.trade({ type: 'buy', symbol: 'EMPX', qty: '10', price: '200', date: '2026-11-12' });
    const perf = await f.api.portfolio.performance({ instanceId: f.instanceId, range: '1y' });
    expect(new Date(perf.t[0]).toISOString().slice(0, 10)).toBe('2026-11-12');
    expect(perf.value.every((v) => v > 0)).toBe(true);
  });
});

describe('a holding without a price', () => {
  it('is worth what it cost, on the summary and in the chart', async () => {
    const f = await fresh();
    await f.trade({ type: 'buy', symbol: 'EMPX', qty: '10', price: '200', date: '2026-11-02' });
    const before = f.n((await f.summary()).totalValue);
    await f.trade({ type: 'buy', symbol: 'ZZZQ', qty: '100', price: '12.5', date: '2026-11-10' });
    const s = await f.summary();
    expect(f.n(s.totalValue)).toBeCloseTo(before + 1250, 2);
    const h = s.holdings.find((x) => x.symbol.startsWith('ZZZQ'))!;
    expect(h).toMatchObject({ price: null, gainPct: 0 });
    expect([f.n(h.value), f.n(h.gain)]).toEqual([1250, 0]);
    const perf = await f.api.portfolio.performance({ instanceId: f.instanceId, range: '1m' });
    expect(perf.value.at(-1)).toBeCloseTo(f.n(s.totalValue), 2);
  });
});

describe('dividends', () => {
  it('a reinvested dividend is one dividend that moves no cash and adds no new money', async () => {
    const f = await fresh();
    await f.trade({ type: 'buy', symbol: 'AXIS', qty: '10', price: '200', date: '2026-01-05' });
    const before = await f.summary();
    await f.trade({ type: 'reinvest', symbol: 'AXIS', qty: '0.1', price: '250', date: '2026-09-24' });
    const s = await f.summary();
    expect(f.n(s.cash)).toBe(f.n(before.cash));
    expect(f.n(s.contributed)).toBe(2000);
    expect(f.n(s.divTtm)).toBe(25);
    const b = await f.book();
    expect(b.income).toMatchObject([{ amount: '25.00', reinvested: true }]);
    expect(b.lots.map((l) => l.qty)).toEqual(['10', '0.1']);
  });
  it('one fund in two accounts pays once a quarter: $0.50 on 200 shares is $400 a year', async () => {
    const f = await fresh([{ name: 'Brokerage', type: 'taxable', taxTreatment: 'taxable' }, { name: 'IRA', type: 'ira', taxTreatment: 'deferred' }]);
    for (const account of ['Brokerage', 'IRA']) {
      await f.trade({ type: 'buy', symbol: 'VTI', qty: '100', price: '200', date: '2025-06-01', account });
      for (const date of ['2025-12-20', '2026-03-20', '2026-06-20', '2026-09-20']) await f.trade({ type: 'dividend', symbol: 'VTI', amount: '50', date, account });
    }
    expect(f.n((await f.summary()).divFwd12m)).toBe(400);
    const months = await f.api.portfolio.dividends({ instanceId: f.instanceId, year: 2026 });
    expect(months.map((m) => Number(m.projected))).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 100]);
  });
  it('the demo’s 401(k) pays each dividend once', async () => {
    const { api, backend } = await mockApi();
    const instanceId = backend.ctx.seedRefs.get('finance.instance.portfolio')!;
    const b = await api.portfolio.book({ instanceId });
    const paid = b.income.filter((x) => x.kind === 'dividend' && x.symbol.startsWith('AXIS'));
    const once = new Set(paid.map((x) => `${x.accountId}|${x.date}`));
    expect(paid.length).toBe(once.size);
  });
});

describe('positions already owned', () => {
  it('are recorded with their cost: no cash is spent, and they count as money put in', async () => {
    const f = await fresh();
    await f.trade({ type: 'deposit', amount: '500', date: '2026-11-01' });
    await f.trade({ type: 'opening', symbol: 'EMPX', qty: '4', price: '150.25', date: '2026-11-20' });
    const s = await f.summary();
    expect(f.n(s.cash)).toBe(500);
    expect(f.n(s.contributed)).toBe(1101);
    expect(f.n(s.holdings[0].costBasis)).toBe(601);
    const b = await f.book();
    expect(b.txns[0]).toMatchObject({ type: 'transfer_in', qty: '4', amount: '601.00' });
    await expect(f.trade({ type: 'opening', symbol: 'EMPX', price: '1' })).rejects.toMatchObject({ code: 'INVALID' });
    await f.trade({ type: 'sell', symbol: 'EMPX', qty: '4', price: '160' });
  });
});

describe('a rebalance', () => {
  it('only buys what a workplace plan holds', async () => {
    const f = await fresh([{ name: 'Acme 401(k)', type: '401k', taxTreatment: 'deferred' }, { name: 'Coins', type: 'crypto', taxTreatment: 'taxable' }], { targets: [] });
    await f.trade({ type: 'opening', symbol: 'AXIS', qty: '100', price: '250', date: '2026-01-05', account: 'Acme 401(k)' });
    await f.trade({ type: 'opening', symbol: 'BTC:CRYPTO', qty: '0.001', price: '90000', date: '2026-01-05', account: 'Coins', assetClass: 'crypto' });
    const T = (await f.book()).dbs.targets!;
    const schema = await f.api.db.getSchema({ id: T });
    const col = (role: string) => schema.properties.find((p) => p.role === role)!.id;
    const q = await f.api.db.query({ databaseId: T, window: { offset: 0, limit: 50 }, reqId: 1 });
    if ('rows' in q) await f.api.db.rowsDelete({ ids: (q.rows as { id: Id }[]).map((r) => r.id) });
    for (const [cls, pct] of [['US equity', 60], ['Crypto', 40]] as const) await f.api.db.rowCreate({ databaseId: T, values: { [schema.database.primaryPropId]: { t: 'text', v: [{ text: cls }] }, [col('alloc.target')]: { t: 'number', v: pct } } });
    const plan = await f.api.portfolio.rebalancePlan({ instanceId: f.instanceId, newCash: '0', allowTaxableSells: false, minTrade: '50', fractional: true });
    expect(plan.trades, 'was: sell the fund and buy Bitcoin inside the 401(k)').toEqual([]);
    expect(plan.notes).toEqual(['Your 401(k) has no fund for Crypto, so that part is left for your other accounts']);
  });
  it('in the demo, every buy in the 401(k) is of a fund it holds', async () => {
    const { api, backend } = await mockApi();
    const instanceId = backend.ctx.seedRefs.get('finance.instance.portfolio')!;
    const b = await api.portfolio.book({ instanceId });
    const plan = await api.portfolio.rebalancePlan({ instanceId, newCash: '0', allowTaxableSells: false, minTrade: '50', fractional: true });
    const k401 = b.accounts.find((a) => a.type === '401k')!.id;
    const holds = new Set(b.lots.filter((l) => l.accountId === k401).map((l) => l.symbol));
    expect(plan.trades.filter((t) => t.accountId === k401 && t.side === 'buy').map((t) => t.symbol).filter((s) => !holds.has(s))).toEqual([]);
    const roth = b.accounts.find((a) => a.type === 'roth_ira')!.id;
    expect(plan.trades.filter((t) => t.accountId === roth && t.symbol.startsWith('BTC'))).toEqual([]);
  });
});

describe('the workspace currency', () => {
  it('is on every amount of the summary', async () => {
    const f = await fresh();
    await f.api.settings.setVault({ patch: { baseCurrency: 'EUR' } });
    await f.trade({ type: 'buy', symbol: 'EMPX', qty: '10', price: '200' });
    const s = await f.summary();
    const found = [...JSON.stringify(s).matchAll(/"currency":"(\w+)"/g)].map((m) => m[1]);
    expect(new Set(found)).toEqual(new Set(['EUR']));
    expect((await f.book()).currency).toBe('EUR');
    // EMPX trades in dollars: its price is converted, never read as euros one to one.
    const [q] = await f.api.market.quotes({ symbols: ['EMPX:XNAS'] });
    expect(q.currency).toBe('USD');
    expect(s.holdings[0].price).toBeCloseTo(q.price * 0.9187, 2);
    expect(f.n(s.holdings[0].value)).toBeCloseTo(q.price * 9.187, 0);
    expect(priceIn('EUR', q, s.holdings[0])).toBe(s.holdings[0].price);
  });
});
