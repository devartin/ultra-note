/**
 * Fix round 2C, finance (mock backend, the same behaviour the Rust tests in `src-tauri/src/commands/{finance,market}.rs`
 * pin down):
 *   - MO-15: Home's glance reads the same "left" as Overview and Budget, or none without income and a plan.
 *   - MO-12: offline search finds watchlist and built-in symbols, not only securities in Investments.
 *   - MO-16: a QIF file's split lines are previewed and imported as split parts.
 *   - MO-17: a saved import layout remembers its account.
 *   - MO-N06: a CSV "Category" column categorises rows.
 *   - MO-31: "some answers are guesses" gives the estimate a likely range.
 */
import { describe, expect, it } from 'vitest';
import { mockApi } from '@/test/helpers';
import type { FileGrant } from '@/backend/types';
import { readLedger, resolveSet } from '@/backend/mock/commands/finance';

const QIF = [
  '!Type:Bank',
  "D11/02'26",
  'T3,100.00',
  'PACME CORP PAYROLL',
  'LIncome:Salary',
  '^',
  "D11/07'26",
  'T-82.17',
  'PWhole Foods',
  'SGroceries',
  '$-70.17',
  'SPet supplies',
  'EDog food',
  '$-12.00',
  '^',
  "D11/09'26",
  'T-20.00',
  'PCorner Shop',
  'SGroceries',
  '$-14.00',
  'SHousehold',
  '$-6.00',
  '^',
].join('\n');

describe('fix round 2C finance (mock backend)', () => {
  it('finds watchlist and built-in symbols offline, as Rust `known_symbols` (MO-12)', async () => {
    const { api } = await mockApi({ seed: 'empty' });
    await api.vault.create({ profile: 'standard', autoLock: { idleMinutes: 15, onSleep: true, onScreenLock: true, onBlurMinutes: null, maxSessionHours: null } });
    await api.network.setOffline({ offline: true });
    let reqId = 0;
    const names = async (q: string) => (await api.market.search({ q, limit: 10, reqId: ++reqId })).results.map((r) => [r.symbol, r.name, r.currency]);
    expect(await names('app')).toEqual([['AAPL:XNAS', 'Apple Inc.', 'USD']]);
    expect((await names('bitcoin'))[0][0]).toBe('BTC:CRYPTO');
    expect((await names('$msft'))[0][0]).toBe('MSFT:XNAS');
    // Ticker prefix first, then names containing the text, each by symbol.
    expect((await names('s')).map((h) => h[0])).toEqual(['SPY:ARCX', 'EURUSD:FX', 'MSFT:XNAS', 'QQQ:XNAS']);
    expect((await api.market.search({ q: 'euro', limit: 5, reqId: ++reqId })).results[0].type).toBe('fx');
    // A saved watchlist's own symbols are found too, in the venue's currency; the built-ins stay findable by name.
    await api.watchlist.save({ name: 'Mine', symbols: [{ key: 'VOD:XLON' }] });
    expect(await names('vod')).toEqual([['VOD:XLON', 'VOD', 'GBX']]);
    expect((await names('apple'))[0][0]).toBe('AAPL:XNAS');
    await expect(api.market.search({ q: 'zzz', limit: 10, reqId: ++reqId })).rejects.toThrow();
    expect((await api.market.search({ q: '  ', limit: 10, reqId: ++reqId })).results).toEqual([]);
  });

  it('previews and imports QIF split lines as split parts (MO-16)', async () => {
    const { api, backend } = await mockApi();
    const inst = backend.ctx.seedRefs.get('finance.instance.moneyHq')!;
    const grant: FileGrant = backend.ctx.grants.register(new File([QIF], 'register.qif', { type: 'application/qif' }), 'import');
    const start = await api.finance.importStart({ instanceId: inst, grantId: grant.grantId });
    expect(start.format).toBe('qif');
    const accountId = start.accountGuess!;
    const pv = await api.finance.importPreview({ importId: start.importId, mapping: start.mappingGuess, accountId });
    expect(pv.unsplit ?? 0).toBe(0);
    const wf = pv.rows.find((r) => r.rawPayee === 'Whole Foods')!;
    expect(wf.categoryId).toBeUndefined();
    expect(wf.splits?.map((s) => [s.label, s.amount, s.memo ?? null])).toEqual([
      ['Groceries', '-70.17', null],
      ['Pet supplies', '-12', 'Dog food'],
    ]);
    expect(wf.splits?.[0].categoryId).toBeDefined();
    expect(wf.splits?.[1].categoryId).toBeUndefined();
    expect(pv.rows.find((r) => r.rawPayee === 'ACME CORP PAYROLL')?.splits).toBeUndefined();

    const ledger = () => readLedger(backend.ctx, resolveSet(backend.ctx, inst));
    const before = ledger().txns.length;
    const job = await api.finance.importCommit({ importId: start.importId, mapping: start.mappingGuess, accountId, skip: [], overrides: {} });
    expect((await job.result).inserted).toBe(3);
    const l = ledger();
    // Three rows and four parts.
    expect(l.txns.length - before).toBe(7);
    const shop = l.txns.find((t) => t.raw === 'Corner Shop' && !t.splitParent)!;
    expect(l.txns.filter((t) => t.splitParent === shop.id).map((p) => l.categories.find((c) => c.id === p.categoryId)?.name).sort()).toEqual(['Groceries', 'Household']);
    const parent = l.txns.find((t) => t.raw === 'Whole Foods' && !t.splitParent)!;
    expect(parent.categoryId ?? null).toBeNull();
    const parts = l.txns.filter((t) => t.splitParent === parent.id).sort((a, b) => Number(a.amount) - Number(b.amount));
    expect(parts.map((p) => p.amount)).toEqual([-7017, -1200]);
    expect(parts[1].categoryId ?? null).toBeNull();
    expect(parts[1].memo).toBe('Pet supplies · Dog food');
    expect(parts.every((p) => p.date === parent.date && p.accountId === accountId)).toBe(true);
  });

  it('keeps a QIF row whole when its split lines do not add up, and says so (MO-16)', async () => {
    const { api, backend } = await mockApi();
    const inst = backend.ctx.seedRefs.get('finance.instance.moneyHq')!;
    const bad = QIF.replace('$-12.00', '$-11.00');
    const grant: FileGrant = backend.ctx.grants.register(new File([bad], 'register.qif'), 'import');
    const start = await api.finance.importStart({ instanceId: inst, grantId: grant.grantId });
    const pv = await api.finance.importPreview({ importId: start.importId, mapping: start.mappingGuess, accountId: start.accountGuess! });
    expect(pv.unsplit).toBe(1);
    expect(pv.rows.find((r) => r.rawPayee === 'Whole Foods')?.splits).toBeUndefined();
  });

  it('a saved import layout remembers its account (MO-17)', async () => {
    const { api, backend } = await mockApi();
    const inst = backend.ctx.seedRefs.get('finance.instance.moneyHq')!;
    const csv = (n: number) => ['Posted,Payee,Amount', `11/${10 + n}/2026,TEST SHOP ${n},-1${n}.00`].join('\n');
    const first = await api.finance.importStart({ instanceId: inst, grantId: backend.ctx.grants.register(new File([csv(1)], 'a.csv'), 'import').grantId });
    const accounts = (await api.finance.ledger({ instanceId: inst })).accounts.filter((a) => !a.closed);
    const other = accounts.find((a) => a.id !== first.accountGuess)!;
    const job = await api.finance.importCommit({ importId: first.importId, mapping: first.mappingGuess, accountId: other.id, skip: [], overrides: {}, saveProfileAs: 'Test bank' });
    await job.result;
    const second = await api.finance.importStart({ instanceId: inst, grantId: backend.ctx.grants.register(new File([csv(2)], 'b.csv'), 'import').grantId });
    expect(second.profileMatch?.name).toBe('Test bank');
    expect(second.accountGuess).toBe(other.id);
  });

  it('a CSV Category column categorises rows (MO-N06)', async () => {
    const { api, backend } = await mockApi();
    const inst = backend.ctx.seedRefs.get('finance.instance.moneyHq')!;
    const csv = ['Date,Description,Category,Amount', '11/20/2026,PLAYHOUSE 12,Entertainment,-15.49', '11/21/2026,ROADSIDE 5741,Fuel,-41.20', '11/22/2026,BISTRO 9,Restaurants,-23.99'].join('\n');
    const start = await api.finance.importStart({ instanceId: inst, grantId: backend.ctx.grants.register(new File([csv], 'card.csv'), 'import').grantId });
    expect(start.mappingGuess.category).toBe(2);
    const pv = await api.finance.importPreview({ importId: start.importId, mapping: start.mappingGuess, accountId: start.accountGuess! });
    const l = await api.finance.ledger({ instanceId: inst });
    const name = (id?: string | null) => l.categories.find((c) => c.id === id)?.name;
    expect(pv.rows.map((r) => name(r.categoryId))).toEqual(['Entertainment', 'Fuel', 'Dining out']);
  });

  it('says what was spent while there is neither income nor a plan, on Home, Overview and Budget (MO-15)', async () => {
    const { api, backend } = await mockApi({ seed: 'empty' });
    await api.vault.create({ profile: 'standard', autoLock: { idleMinutes: 15, onSleep: true, onScreenLock: true, onBlurMinutes: null, maxSessionHours: null } });
    const [ws] = await api.workspace.list();
    const { instanceId: inst } = await (await api.lifeapp.install({ appId: 'money-hq', answers: { method: 'track_only' }, mode: 'quick', disabledKeys: [], workspaceId: ws.id, sampleData: false })).result;
    // The mock keeps its budget method on the set (Rust reads the wizard's answer). Track only: its categories have no
    // Needs and Wants groups for 50/30/20 to count (the Rust test covers 50/30/20); the glance rule is the same.
    const set = resolveSet(backend.ctx, inst);
    set.method = 'track_only';
    const today = backend.ctx.clock.today();
    const month = today.slice(0, 7);
    // Nothing counts yet: Home shows its first steps.
    expect((await api.finance.glance({ instanceId: inst, fresh: true })).left).toBeUndefined();
    const l = await api.finance.ledger({ instanceId: inst });
    const acct = l.accounts.find((a) => !a.closed) ?? { id: (await api.finance.accountCreate({ instanceId: inst, name: 'Checking', type: 'checking', opening: '0' })).id };
    const spend = ['Rent / Mortgage', 'Groceries'].map((n) => l.categories.find((c) => c.name === n)!);
    // Rent on the 1st, pay on the 15th: no income yet this month.
    await api.finance.txnCreate({ instanceId: inst, date: today, payee: 'Rent', amount: '-1400.00', accountId: acct.id, categoryId: spend[0].id });
    await api.finance.txnCreate({ instanceId: inst, date: today, payee: 'Market', amount: '-60.00', accountId: acct.id, categoryId: spend[1].id });
    const ov = await api.finance.overview({ instanceId: inst, month });
    const bm = await api.finance.budgetMonth({ instanceId: inst, month });
    const g = await api.finance.glance({ instanceId: inst, fresh: true });
    // No income and no plan: nothing to be over, only what was spent, on every screen.
    expect([ov.leftToSpend, bm.leftToSpend]).toEqual([undefined, undefined]);
    expect([g.left, g.spent]).toEqual([undefined, '1460']);
    expect(g.alert).toBeUndefined();
    // Zero-based with nothing assigned this month: no budget yet, so no figure on Home.
    set.method = 'zero_based';
    expect((await api.finance.glance({ instanceId: inst, fresh: true })).left).toBeUndefined();
  });

  it('gives a likely range when some answers are guesses (MO-31)', async () => {
    const { api } = await mockApi();
    const input = { packId: 'us-federal-2026', year: 2026, filingStatus: 'single' as const, dependents: 0, incomes: [{ kind: 'wages' as const, amount: '90000' }], adjustments: [], deductions: 'auto' as const, credits: [], withheld: '9000', estimatedPaid: '0' };
    expect((await api.tax.estimate(input)).range).toBeUndefined();
    const est = await api.tax.estimate({ ...input, incomplete: true });
    expect(Number(est.range?.low)).toBeLessThan(Number(est.balance));
    expect(Number(est.range?.high)).toBeGreaterThan(Number(est.balance));
  });
});
