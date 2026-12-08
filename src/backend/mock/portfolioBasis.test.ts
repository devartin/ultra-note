/**
 * Mock ↔ desktop parity of Portfolio's cost-basis method (r3-fin-basis).
 *
 * Runs `crates/emp-finance/tests/fixtures/parity/portfolio-basis.json` — Portfolio set up with Average cost and three
 * accounts, one of which says FIFO in its own "Basis method", then buys and partial sales — through the browser mock's
 * install, trade and read commands, and compares every figure with the fixture's `expect`: each account's method, the
 * year's realised gains, each security's remaining cost basis and the open lots. The desktop side runs the same fixture
 * through the app's command path (`src-tauri/src/commands/portfolio.rs`, `basis_fixture_matches_the_mock`) against
 * the same `expect`.
 */
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { mockApi } from '@/test/helpers';
import type { CostBasisMethod, Id, RowDTO } from '@/backend/types';

const DIR = new URL('../../../crates/emp-finance/tests/fixtures/parity/', import.meta.url);

interface Fixture {
  year: number;
  answers: Record<string, unknown>;
  accounts: { name: string; type: string; taxTreatment: string; basis?: CostBasisMethod }[];
  trades: { account: string; date: string; type: 'buy' | 'sell'; symbol: string; qty: string; price: string }[];
  expect: {
    basisDefault: CostBasisMethod;
    basisMethods: Record<string, CostBasisMethod>;
    realized: { short: string; long: string };
    realizedLots: { account: string; symbol: string; acquired: string; qty: string; basis: string; gain: string; term: string }[];
    costBasis: Record<string, string>;
    lots: { account: string; symbol: string; acquired: string; qty: string; basis: string }[];
  };
}

const fx = JSON.parse(readFileSync(new URL('portfolio-basis.json', DIR), 'utf8')) as Fixture;
const m2 = (s: string | number) => (Math.round(Number(s) * 100) / 100).toFixed(2);
const tick = (k: string) => k.split(':')[0];

async function setUp() {
  const { api } = await mockApi({ seed: 'empty' });
  await api.vault.create({ profile: 'standard', autoLock: { idleMinutes: 15, onSleep: true, onScreenLock: true, onBlurMinutes: null, maxSessionHours: null } });
  const [ws] = await api.workspace.list();
  const answers = { ...fx.answers, accounts: fx.accounts.map((a) => ({ name: a.name, broker: '', currency: 'USD', type: a.type, taxTreatment: a.taxTreatment })) };
  const { instanceId } = await (await api.lifeapp.install({ appId: 'portfolio', answers, mode: 'quick', disabledKeys: [], workspaceId: ws.id, sampleData: false })).result;
  return { api, instanceId, answers };
}

type Api = Awaited<ReturnType<typeof mockApi>>['api'];

/** The Lots database of a Portfolio: its rows, their count, and each as "VTI · 2026-01-05 750.00" (sorted). */
async function lotsReader(api: Api, instanceId: Id) {
  const [ws] = await api.workspace.list();
  const lotsId = (await api.workspace.open({ id: ws.id })).pages.find((p) => p.title === 'Lots' && p.appInstanceId === instanceId)!.id;
  const schema = await api.db.getSchema({ id: lotsId });
  const basisCol = schema.properties.find((p) => p.role === 'lot.basis')!.id;
  const rows = async () => {
    const r = await api.db.query({ databaseId: lotsId, window: { offset: 0, limit: 1000 }, reqId: 1 });
    if (!('rows' in r)) throw new Error('no rows');
    return r.rows as RowDTO[];
  };
  const lots = async () =>
    (await rows())
      .map((row) => {
        const title = row.values[schema.database.primaryPropId];
        const basis = row.values[basisCol];
        return `${title?.t === 'text' ? title.v.map((x) => x.text).join('') : ''} ${basis?.t === 'money' ? m2(basis.v ?? '0') : '?'}`;
      })
      .sort();
  return { lotsId, basisCol, rows, lots, count: async () => (await rows()).length };
}

/** Reads until the value is `want` (or passes `want`), as desktop upkeep follows a write within a moment; 2 s at most. */
async function until<T>(read: () => Promise<T>, want: T | ((v: T) => boolean)): Promise<T> {
  const ok = (v: T) => (typeof want === 'function' ? (want as (v: T) => boolean)(v) : JSON.stringify(v) === JSON.stringify(want));
  const end = Date.now() + 2000;
  let v = await read();
  while (!ok(v) && Date.now() < end) {
    await new Promise((r) => setTimeout(r, 10));
    v = await read();
  }
  return v;
}

describe('Portfolio cost-basis method (mock ↔ desktop parity)', () => {
  it('matches portfolio-basis.json', async () => {
    const { api, instanceId } = await setUp();
    const book0 = await api.portfolio.book({ instanceId });
    // The accounts listed in setup are made at install, as on desktop.
    expect(book0.accounts.map((a) => a.name).sort()).toEqual(fx.accounts.map((a) => a.name).sort());
    const idOf = new Map(book0.accounts.map((a) => [a.name, a.id]));
    const nameOf = new Map(book0.accounts.map((a) => [a.id, a.name]));
    // An account's own "Basis method".
    const schema = await api.db.getSchema({ id: book0.dbs.accounts! });
    const prop = schema.properties.find((p) => p.role === 'iacct.basis');
    expect(prop, 'Investment accounts has a Basis method').toBeTruthy();
    const options = ((prop!.config as { options?: { id: string; name: string }[] }).options ?? []);
    for (const a of fx.accounts.filter((x) => x.basis)) {
      const opt = options.find((o) => o.id === a.basis || o.name.toLowerCase().startsWith(a.basis!));
      await api.db.rowsUpdate({ updates: [{ id: idOf.get(a.name)!, values: { [prop!.id]: { t: 'select', v: opt!.id } } }] });
    }
    for (const t of fx.trades) await api.portfolio.trade({ instanceId, date: t.date, type: t.type, symbol: t.symbol, qty: t.qty, price: t.price, accountId: idOf.get(t.account) as Id });

    const book = await api.portfolio.book({ instanceId });
    expect(book.basisDefault).toBe(fx.expect.basisDefault);
    expect(Object.fromEntries(Object.entries(book.basisMethods ?? {}).map(([id, m]) => [nameOf.get(id), m]))).toEqual(fx.expect.basisMethods);

    const r = await api.portfolio.realized({ instanceId, year: fx.year });
    expect({ short: m2(r.totals.short), long: m2(r.totals.long) }).toEqual({ short: m2(fx.expect.realized.short), long: m2(fx.expect.realized.long) });
    expect(r.lots.map((l) => ({ account: nameOf.get(l.accountId ?? ''), symbol: tick(l.symbol), acquired: l.acquired, qty: l.qty, basis: m2(l.basis), gain: m2(l.gain), term: l.term }))).toEqual(fx.expect.realizedLots);
    expect(r.methods).toEqual(['average', 'fifo']);

    const sum = await api.portfolio.summary({ instanceId });
    expect(Object.fromEntries(sum.holdings.map((h) => [tick(h.symbol), m2(h.costBasis.amount)]))).toEqual(fx.expect.costBasis);

    const lots = book.lots
      .map((l) => ({ account: nameOf.get(l.accountId), symbol: tick(l.symbol), acquired: l.acquired, qty: l.qty, basis: m2(l.basis) }))
      .sort((a, b) => (a.account! < b.account! ? -1 : a.account! > b.account! ? 1 : a.acquired < b.acquired ? -1 : 1));
    expect(lots).toEqual(fx.expect.lots);
  });

  it('follows a tune-up of the setup answer, and an account with a method of its own keeps it', async () => {
    const { api, instanceId, answers } = await setUp();
    const book0 = await api.portfolio.book({ instanceId });
    const acct = book0.accounts.find((a) => a.name === 'Brokerage')!.id;
    for (const [date, type, qty, price] of [['2026-01-05', 'buy', '10', '100'], ['2026-02-05', 'buy', '10', '200'], ['2026-03-05', 'sell', '5', '300']] as const) {
      await api.portfolio.trade({ instanceId, date, type, symbol: 'VTI', qty, price, accountId: acct });
    }
    const gain = async () => (await api.portfolio.realized({ instanceId, year: 2026 })).lots.filter((l) => l.accountId === acct).reduce((s, l) => s + Number(l.gain), 0);
    expect(await gain()).toBeCloseTo(750, 2);
    // The review names what the new method changes (review#2: it read "No changes yet"), as desktop's does.
    const lotsLine = (d: { update: { key: string; fields: string[] }[]; keep: string[] }) => d.update.filter((u) => u.key === 'lots');
    const same = await api.lifeapp.tuneupPreview({ instanceId, answers });
    expect(lotsLine(same)).toEqual([]);
    const diff = await api.lifeapp.tuneupPreview({ instanceId, answers: { ...answers, basis: 'fifo' } });
    expect(lotsLine(diff)).toEqual([{ key: 'lots', fields: ['basis'], conflict: false }]);
    expect(diff.keep).not.toContain('lots');
    await (await api.lifeapp.tuneupApply({ instanceId, answers: { ...answers, basis: 'fifo' }, acceptConflicts: [] })).result;
    expect((await api.portfolio.book({ instanceId })).basisDefault).toBe('fifo');
    expect(await gain()).toBeCloseTo(1000, 2);
  });

  it('lists no Lots change when every account with transactions has a method of its own', async () => {
    const { api, instanceId, answers } = await setUp();
    const book0 = await api.portfolio.book({ instanceId });
    const acct = book0.accounts.find((a) => a.name === 'Brokerage')!.id;
    await api.portfolio.trade({ instanceId, date: '2026-01-05', type: 'buy', symbol: 'VTI', qty: '10', price: '100', accountId: acct });
    const acctSchema = await api.db.getSchema({ id: book0.dbs.accounts! });
    const prop = acctSchema.properties.find((p) => p.role === 'iacct.basis')!;
    const own = ((prop.config as { options?: { id: string; name: string }[] }).options ?? []).find((o) => o.name === 'Average cost')!;
    await api.db.rowsUpdate({ updates: [{ id: acct, values: { [prop.id]: { t: 'select', v: own.id } } }] });
    const diff = await api.lifeapp.tuneupPreview({ instanceId, answers: { ...answers, basis: 'fifo' } });
    expect(diff.update.filter((u) => u.key === 'lots')).toEqual([]);
  });

  it('keeps the Lots database in step with the method, as desktop app upkeep does', async () => {
    const { api, instanceId, answers } = await setUp();
    const book0 = await api.portfolio.book({ instanceId });
    const acct = book0.accounts.find((a) => a.name === 'Brokerage')!.id;
    for (const [date, type, qty, price] of [['2026-01-05', 'buy', '10', '100'], ['2026-02-05', 'buy', '10', '200'], ['2026-03-05', 'sell', '5', '300']] as const) {
      await api.portfolio.trade({ instanceId, date, type, symbol: 'VTI', qty, price, accountId: acct });
    }
    const { lots } = await lotsReader(api, instanceId);
    expect(await lots()).toEqual(['VTI · 2026-01-05 750.00', 'VTI · 2026-02-05 1500.00']);
    // The account's own "Basis method" → FIFO, set in its table: no trade needed.
    const acctSchema = await api.db.getSchema({ id: book0.dbs.accounts! });
    const prop = acctSchema.properties.find((p) => p.role === 'iacct.basis')!;
    const fifo = ((prop.config as { options?: { id: string; name: string }[] }).options ?? []).find((o) => o.name === 'FIFO')!;
    await api.db.rowsUpdate({ updates: [{ id: acct, values: { [prop.id]: { t: 'select', v: fifo.id } } }] });
    expect(await until(lots, ['VTI · 2026-01-05 500.00', 'VTI · 2026-02-05 2000.00'])).toEqual(['VTI · 2026-01-05 500.00', 'VTI · 2026-02-05 2000.00']);
    // Cleared again, then a tune-up to FIFO: the Lots database follows the setup's method with no Investments read
    // in between (review#1: the mock caught up only when portfolio_book ran).
    await api.db.rowsUpdate({ updates: [{ id: acct, values: { [prop.id]: null } }] });
    expect(await until(lots, ['VTI · 2026-01-05 750.00', 'VTI · 2026-02-05 1500.00'])).toEqual(['VTI · 2026-01-05 750.00', 'VTI · 2026-02-05 1500.00']);
    await (await api.lifeapp.tuneupApply({ instanceId, answers: { ...answers, basis: 'fifo' }, acceptConflicts: [] })).result;
    expect(await until(lots, ['VTI · 2026-01-05 500.00', 'VTI · 2026-02-05 2000.00'])).toEqual(['VTI · 2026-01-05 500.00', 'VTI · 2026-02-05 2000.00']);
    // A Lots row changed by hand is put back by the next write to its inputs, as desktop's upkeep does (the Lots
    // database's own rows are not an input).
    const { rows, basisCol } = await lotsReader(api, instanceId);
    const first = (await rows())[0];
    await api.db.rowsUpdate({ updates: [{ id: first.id, values: { [basisCol]: { t: 'money', v: '1.00', cur: 'USD' } } }] });
    await api.portfolio.trade({ instanceId, date: '2026-04-05', type: 'buy', symbol: 'VTI', qty: '1', price: '400', accountId: acct });
    const want = ['VTI · 2026-01-05 500.00', 'VTI · 2026-02-05 2000.00', 'VTI · 2026-04-05 400.00'];
    expect(await until(lots, want)).toEqual(want);
  });

  it('fills the Lots database right after a sample-data setup, before anything reads Investments (review#1)', async () => {
    const { api } = await mockApi({ seed: 'empty' });
    await api.vault.create({ profile: 'standard', autoLock: { idleMinutes: 15, onSleep: true, onScreenLock: true, onBlurMinutes: null, maxSessionHours: null } });
    const [ws] = await api.workspace.list();
    const answers = { basis: 'average', accounts: [{ name: 'Brokerage', broker: '', currency: 'USD', type: 'taxable', taxTreatment: 'taxable' }] };
    const { instanceId } = await (await api.lifeapp.install({ appId: 'portfolio', answers, mode: 'quick', disabledKeys: [], workspaceId: ws.id, sampleData: true })).result;
    const { count } = await lotsReader(api, instanceId);
    const n = await until(count, (x) => x > 0);
    // What Investments shows: the same open lots, each at its account's (average) cost.
    const book = await api.portfolio.book({ instanceId });
    expect(n).toBe(book.lots.length);
    const { lots } = await lotsReader(api, instanceId);
    const want = book.lots.map((l) => `${tick(l.symbol)} · ${l.acquired} ${m2(l.basis)}`).sort();
    expect(await lots()).toEqual(want);
  });

  it('the demo starts with its Lots database filled, as desktop after setup', async () => {
    const { api } = await mockApi();
    const [ws] = await api.workspace.list();
    const inst = (await api.workspace.open({ id: ws.id })).pages.find((p) => p.title === 'Lots' && p.appInstanceId)!.appInstanceId!;
    // Read before Investments is ever opened (portfolio_book), and before any upkeep pass could run.
    const { count } = await lotsReader(api, inst);
    const n = await count();
    expect(n).toBeGreaterThan(0);
    expect(n).toBe((await api.portfolio.book({ instanceId: inst })).lots.length);
  });

  it('sample data keeps the setup\'s accounts and lets every account follow the setup\'s method', async () => {
    const { api } = await mockApi({ seed: 'empty' });
    await api.vault.create({ profile: 'standard', autoLock: { idleMinutes: 15, onSleep: true, onScreenLock: true, onBlurMinutes: null, maxSessionHours: null } });
    const [ws] = await api.workspace.list();
    const answers = { basis: 'average', accounts: [{ name: 'Brokerage', broker: '', currency: 'USD', type: 'taxable', taxTreatment: 'taxable' }, { name: 'Roth IRA', broker: '', currency: 'USD', type: 'roth_ira', taxTreatment: 'free' }] };
    const { instanceId } = await (await api.lifeapp.install({ appId: 'portfolio', answers, mode: 'quick', disabledKeys: [], workspaceId: ws.id, sampleData: true })).result;
    const book = await api.portfolio.book({ instanceId });
    const names = book.accounts.map((a) => a.name);
    expect(names).toContain('Brokerage');
    // A sample account of the same name stands for the answer's (no two "Roth IRA" rows).
    expect(names.filter((n) => n === 'Roth IRA')).toHaveLength(1);
    expect(book.basisDefault).toBe('average');
    expect(new Set(Object.values(book.basisMethods ?? {}))).toEqual(new Set(['average']));
    const r = await api.portfolio.realized({ instanceId, year: new Date().getFullYear() });
    expect(r.methods).toEqual(['average']);
  });
});
