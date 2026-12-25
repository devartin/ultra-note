/** The mock imports real bank layouts, plans pay and names payees as the desktop does (Rust: commands/finance/bank_tests.rs, on the same files). */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { Id } from '@/backend/types';
import { mockApi } from '@/test/helpers';
import { priceLevel, twiceAMonth } from '@/backend/mock/commands/finance';

vi.setConfig({ testTimeout: 30_000 });

const bank = (name: string) => readFileSync(new URL(`../../../src-tauri/tests/fixtures/banks/${name}`, import.meta.url), 'utf8');

async function world() {
  const { api, backend } = await mockApi();
  const inst = backend.ctx.seedRefs.get('finance.instance.moneyHq')! as Id;
  const start = (name: string, text = bank(name)) => api.finance.importStart({ instanceId: inst, grantId: backend.ctx.grants.register(new File([text], name, { type: 'text/csv' }), 'import').grantId });
  const account = async (name: string, type: string) => (await api.finance.accountCreate({ instanceId: inst, name, type })).id;
  return { api, inst, start, account };
}

describe('bank files in the mock', () => {
  it.each([
    ['chase_checking.csv', ['-17.99', '2600.00', '-85.00', '-40.00'], '2026-11-28', 'Netflix'],
    ['mint.csv', ['-45.20', '2600.00', '15.00'], '2026-11-28', 'Whole Foods'],
    ['lloyds.csv', ['-42.10', '2100.00', '-96.40'], '2026-11-28', 'Tesco'],
    ['ing_nl.csv', ['-23.45', '2850.00', '-1104.10'], '2026-11-03', 'Albert Heijn'],
  ])('%s', async (file, amounts, day, payee) => {
    const { api, start, account } = await world();
    const s = await start(file);
    const pv = await api.finance.importPreview({ importId: s.importId, mapping: s.mappingGuess, accountId: await account('Test', 'checking') });
    expect(pv.rows.map((r) => r.amount)).toEqual(amounts);
    expect([pv.rows[0].date, pv.rows[0].payee]).toEqual([day, payee]);
  });

  it('reads a card file whose dates are out of order, and says which line is no transaction', async () => {
    const { api, start, account } = await world();
    const card = await start('chase_card.csv');
    expect(card.mappingGuess).toMatchObject({ dateFormat: 'MM/DD/YYYY', amount: 5 });
    expect(card.mappingGuess.kind).toBeUndefined();
    const s = await start('total_line.csv');
    const pv = await api.finance.importPreview({ importId: s.importId, mapping: { ...s.mappingGuess, invert: true }, accountId: await account('Card', 'credit_card') });
    expect(pv.unread).toEqual({ count: 1, lines: ['Total 952.49'] });
    expect(pv.rows.map((r) => r.amount)).toEqual(['-11.99', '-1240.50', '300.00']);
  });

  it('puts each account of a YNAB file in its place, with the transfer between them', async () => {
    const { api, inst, start, account } = await world();
    const checking = await account('Checking', 'checking');
    const rainy = await account('Rainy day', 'savings');
    const s = await start('ynab.csv');
    expect(s.fileAccounts).toEqual(['Checking', 'Savings']);
    const ask = { importId: s.importId, mapping: s.mappingGuess, accountId: checking };
    const first = await api.finance.importPreview(ask);
    expect(first.fileAccounts?.map((f) => [f.name, f.rows, f.accountId])).toEqual([['Checking', 4, checking], ['Savings', 2, undefined]]);
    expect(first.rows).toHaveLength(4);
    expect(first.unknownCategories).toEqual(['Pottery']);
    const accounts = { Savings: rainy };
    const job = await api.finance.importCommit({ ...ask, accounts, skip: [], overrides: {} });
    expect(await job.result).toMatchObject({ inserted: 6, transfersLinked: 1 });
    // Added up from the rows: the demo's clock stands before some of them.
    const sum = async (accountId: Id) => (await api.finance.txnsQuery({ instanceId: inst, accountId, offset: 0, limit: 100 })).rows.reduce((a, r) => a + Math.round(Number(r.amount) * 100), 0) / 100;
    expect([await sum(checking), await sum(rainy)]).toEqual([2083.88, 404.18]);
    // One undo takes the whole file back, from both accounts.
    expect(await api.import.undo({ importJobId: job.jobId })).toEqual({ removed: 6 });
    expect([await sum(checking), await sum(rainy)]).toEqual([0, 0]);
  });

  it('asks which date it is when both readings fit', async () => {
    const { start } = await world();
    const s = await start('amb.csv', 'Date,Description,Amount\n01/02/2026,A,-1.00\n02/03/2026,B,-2.00\n03/04/2026,C,-3.00\n');
    expect(s.dateAmbiguity).toEqual(['MM/DD/YYYY', 'DD/MM/YYYY']);
  });
});

describe('pay and prices in the mock', () => {
  it('knows twice a month from every two weeks', () => {
    const twice = Array.from({ length: 11 }, (_, i) => i + 1).flatMap((m) => [`2026-${String(m).padStart(2, '0')}-15`, `2026-${String(m).padStart(2, '0')}-${m === 2 ? 28 : 30}`]);
    expect(twiceAMonth(twice)).toEqual([15, 30]);
    const day = (n: number) => new Date(Date.UTC(2026, 0, 2 + n)).toISOString().slice(0, 10);
    expect(twiceAMonth(Array.from({ length: 26 }, (_, i) => day(14 * i)))).toBeNull();
  });
  it('takes a raised price as the price', () => {
    const rows = Array.from({ length: 12 }, (_, i) => ({ date: `2026-${String(i + 1).padStart(2, '0')}-03`, amount: i < 6 ? -1549 : -1799 }));
    expect(priceLevel(rows)).toEqual({ amount: -1799, change: { from: -1549, to: -1799 } });
  });
  it('saves twice a month with its two days', async () => {
    const { api, inst } = await world();
    const { id } = await api.finance.recurringUpsert({ instanceId: inst, name: 'Pay', amount: '2600', kind: 'income', cadence: 'semimonthly', monthDays: [15, 31], nextDue: '2026-12-31' });
    const l = await api.finance.ledger({ instanceId: inst });
    expect(l.recurring.find((r) => r.id === id)?.rrule).toBe('FREQ=MONTHLY;BYMONTHDAY=15,-1');
    await expect(api.finance.recurringUpsert({ instanceId: inst, name: 'Pay', amount: '1', cadence: 'semimonthly', monthDays: [15], nextDue: '2026-12-31' })).rejects.toThrow();
  });
});

describe('a payee renamed everywhere', () => {
  it('reaches the next import, and one undo takes it back', async () => {
    const { api, inst, start, account } = await world();
    const into = await account('Test', 'checking');
    const file = (m: number) => `Date,Description,Amount\n2026-${String(m).padStart(2, '0')}-05,QWIK STREAM 866-579-7172 CA,-9.99\n`;
    const bring = async (m: number) => {
      const s = await start(`${m}.csv`, file(m));
      await (await api.finance.importCommit({ importId: s.importId, mapping: s.mappingGuess, accountId: into, skip: [], overrides: {} })).result;
    };
    const called = async (name: string) => (await api.finance.txnsQuery({ instanceId: inst, accountId: into, offset: 0, limit: 100 })).rows.filter((r) => r.payee === name).length;
    await bring(9);
    await bring(10);
    expect(await called('Qwik Stream')).toBe(2);
    const r = await api.finance.payeeRename({ instanceId: inst, from: 'Qwik Stream', to: 'Streaming' });
    expect(r.renamed).toBe(2);
    await bring(11);
    expect(await called('Streaming')).toBe(3);
    await api.db.rowsUpdate({ updates: r.undo });
    expect(await called('Qwik Stream')).toBe(2);
  });
});

describe('one category over time', () => {
  it('agrees with the month by month breakdown', async () => {
    const { api, inst } = await world();
    const l = await api.finance.ledger({ instanceId: inst });
    const groceries = l.categories.find((c) => c.name === 'Groceries')!.id;
    const today = l.recent[0].date.slice(0, 7);
    const h = await api.finance.categoryHistory({ instanceId: inst, month: today, months: 3 });
    const row = h.rows.find((r) => r.categoryId === groceries)!;
    for (const [i, m] of h.months.entries()) {
      const last = new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0).getDate();
      const month = await api.finance.spendingBreakdown({ instanceId: inst, from: `${m}-01`, to: `${m}-${last}`, by: 'category' });
      expect(row.amounts[i]).toBe(month.find((x) => x.key === groceries)?.amount ?? '0.00');
    }
  });
});
