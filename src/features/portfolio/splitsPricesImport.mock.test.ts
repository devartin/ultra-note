/**
 * Stock splits, prices set by hand and broker files in the preview, with the figures of the desktop's own tests
 * (`src-tauri/src/commands/portfolio/broker_tests.rs`), worked out by hand there.
 */
import { describe, expect, it } from 'vitest';
import { mockApi } from '@/test/helpers';

async function fresh() {
  const { api, backend } = await mockApi({ seed: 'empty' });
  await api.vault.create({ profile: 'standard', autoLock: { idleMinutes: 15, onSleep: true, onScreenLock: true, onBlurMinutes: null, maxSessionHours: null } });
  const [ws] = await api.workspace.list();
  const { instanceId } = await (await api.lifeapp.install({ appId: 'portfolio', answers: {}, mode: 'quick', disabledKeys: [], workspaceId: ws.id, sampleData: false })).result;
  const trade = (t: Omit<Parameters<typeof api.portfolio.trade>[0], 'instanceId'>) => api.portfolio.trade({ instanceId, ...t });
  const holding = async (ticker: string) => {
    const h = (await api.portfolio.summary({ instanceId })).holdings.find((x) => x.symbol.startsWith(ticker));
    return h ? { qty: h.qty, value: h.value.amount, cost: h.costBasis.amount, on: h.ownPriceOn } : null;
  };
  return { api, backend, instanceId, trade, holding };
}

describe('a stock split', () => {
  it('changes the shares and keeps the cost and the day bought', async () => {
    const f = await fresh();
    const { accountId } = await f.trade({ type: 'buy', date: '2025-01-10', symbol: 'ZZZQ', qty: '10', price: '1200' });
    const split = await f.trade({ type: 'split', date: '2026-06-10', symbol: 'ZZZQ', qty: '10', oldShares: '1' });
    expect(await f.holding('ZZZQ')).toMatchObject({ qty: '100', cost: '12000.00' });
    await expect(f.trade({ type: 'split', date: '2026-06-10', symbol: 'ZZZQ', qty: '10' })).rejects.toThrow(/already recorded/);
    await expect(f.trade({ type: 'split', date: '2024-01-01', symbol: 'ZZZQ', qty: '2' })).rejects.toThrow(/held no ZZZQ/);
    await f.trade({ type: 'sell', date: '2026-07-01', symbol: 'ZZZQ', qty: '50', price: '130', accountId });
    const sold = (await f.api.portfolio.realized({ instanceId: f.instanceId, year: 2026 })).lots[0];
    expect(sold).toMatchObject({ basis: '6000.00', proceeds: '6500.00', gain: '500.00', acquired: '2025-01-10', term: 'long' });
    await expect(f.api.portfolio.tradeDelete({ instanceId: f.instanceId, id: split.id })).rejects.toThrow(/more than that/);
  });
  it('one new share for every three leaves whole shares', async () => {
    const f = await fresh();
    await f.trade({ type: 'buy', date: '2026-01-10', symbol: 'ZZZQ', qty: '30', price: '2' });
    await f.trade({ type: 'split', date: '2026-02-10', symbol: 'ZZZQ', qty: '1', oldShares: '3' });
    expect(await f.holding('ZZZQ')).toMatchObject({ qty: '10', cost: '60.00' });
    await f.trade({ type: 'sell', date: '2026-03-10', symbol: 'ZZZQ', qty: '10', price: '7' });
    expect(await f.holding('ZZZQ')).toBeNull();
  });
});

describe('a price set by hand', () => {
  it('values a fund the market has no price of, and a later split counts for it', async () => {
    const f = await fresh();
    await f.trade({ type: 'opening', date: '2026-01-02', symbol: 'PLAN500', name: 'Plan 500 fund', qty: '100', price: '40' });
    expect(await f.holding('PLAN500')).toEqual({ qty: '100', value: '4000.00', cost: '4000.00', on: undefined });
    await f.trade({ type: 'price', date: '2026-02-27', symbol: 'PLAN500', price: '42' });
    const first = await f.trade({ type: 'price', date: '2026-03-31', symbol: 'PLAN500', price: '44' });
    expect((await f.trade({ type: 'price', date: '2026-03-31', symbol: 'PLAN500', price: '45' })).id).toBe(first.id);
    expect(await f.holding('PLAN500')).toEqual({ qty: '100', value: '4500.00', cost: '4000.00', on: '2026-03-31' });
    await f.trade({ type: 'split', date: '2026-04-15', symbol: 'PLAN500', qty: '3' });
    expect(await f.holding('PLAN500')).toMatchObject({ qty: '300', value: '4500.00', cost: '4000.00' });
    await f.api.portfolio.tradeDelete({ instanceId: f.instanceId, id: first.id });
    expect(await f.holding('PLAN500')).toMatchObject({ value: '4200.00', on: '2026-02-27' });
  });
});

it("a price and a split of one day count in the order recorded", async () => {
  const f = await fresh();
  await f.trade({ type: 'opening', date: '2026-01-02', symbol: 'PLAN500', qty: '100', price: '78' });
  await f.trade({ type: 'price', date: '2026-06-10', symbol: 'PLAN500', price: '81' });
  await f.trade({ type: 'split', date: '2026-06-10', symbol: 'PLAN500', qty: '3' });
  expect(await f.holding('PLAN500')).toMatchObject({ qty: '300', value: '8100.00', cost: '7800.00' });
});

const SCHWAB = `"Date","Action","Symbol","Description","Quantity","Price","Fees & Comm","Amount"
"08/08/2025","Sell","NVDA","NVIDIA CORP","40","$130.00","$0.20","$5,199.80"
"06/20/2025","Reinvest Shares","SCHD","SCHWAB US DIVIDEND EQUITY ETF","0.5","$80.00","","-$40.00"
"06/20/2025","Reinvest Dividend","SCHD","SCHWAB US DIVIDEND EQUITY ETF","","","","$40.00"
"06/10/2025","Stock Split","NVDA","NVIDIA CORP","90","","",""
"03/03/2025","Buy","SCHD","SCHWAB US DIVIDEND EQUITY ETF","100","$78.00","","-$7,800.00"
"02/03/2025","Sell","AAPL","APPLE INC","5","$200.00","","$1,000.00"
"01/10/2025","Buy","NVDA","NVIDIA CORP","10","$1,200.00","$4.95","-$12,004.95"
"01/02/2025","MoneyLink Transfer","","Tfr BANK","","","","$20,000.00"
`;

describe('a broker file', () => {
  it('is checked, added once and undone at once', async () => {
    const f = await fresh();
    const grant = () => f.backend.ctx.grants.register(new File([SCHWAB], 'schwab.csv'), 'import').grantId;
    const p = await f.api.portfolio.importPreview({ instanceId: f.instanceId, grantId: grant() });
    expect([p.broker, p.newCount, p.duplicates, p.problems]).toEqual(['schwab', 7, 0, 1]);
    expect(p.rows.find((r) => r.symbol === 'AAPL')).toMatchObject({ status: 'problem', note: expect.stringContaining('More shares') });
    expect(p.rows.find((r) => r.type === 'split')?.qty).toBe('10');
    const made = await f.api.portfolio.importCommit({ importId: p.importId, accounts: [{ name: '', newName: 'My Schwab' }] });
    expect([made.ids.length, made.securityIds.length, made.accountIds.length]).toEqual([7, 2, 1]);
    const s = await f.api.portfolio.summary({ instanceId: f.instanceId });
    expect(s.cash?.amount).toBe('5394.85');
    expect(await f.holding('NVDA')).toMatchObject({ qty: '60', cost: '7202.97' });
    expect(await f.holding('SCHD')).toMatchObject({ qty: '100.5', cost: '7840.00' });
    expect((await f.api.portfolio.realized({ instanceId: f.instanceId, year: 2025 })).lots[0].gain).toBe('397.82');
    const accounts = [{ name: '', accountId: made.accountIds[0] }];
    const again = await f.api.portfolio.importPreview({ instanceId: f.instanceId, grantId: grant(), accounts });
    expect([again.newCount, again.duplicates, again.problems]).toEqual([0, 7, 1]);
    await expect(f.api.portfolio.importCommit({ importId: again.importId, accounts })).rejects.toThrow(/nothing left/);
    await f.api.portfolio.importUndo({ instanceId: f.instanceId, ...made });
    const after = await f.api.portfolio.book({ instanceId: f.instanceId });
    expect([after.txns.length, after.securities.length, after.accounts.some((a) => a.name === 'My Schwab')]).toEqual([0, 0, false]);
  });
});
